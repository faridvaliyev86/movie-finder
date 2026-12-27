package com.moviefinder.cast;

import android.util.Base64;
import android.util.Log;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URI;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Lightweight local HTTP/1.1 proxy on the phone's Wi-Fi LAN IP.
 * Forwards Referer, Origin, User-Agent, Cookie and Range headers, adds CORS headers
 * required by Chromecast's Default Media Receiver, rewrites HLS (.m3u8) playlists,
 * and converts SRT subtitles to WebVTT on the fly.
 */
public final class LocalStreamProxy {
    private static final String TAG = "LocalStreamProxy";
    static final String DEFAULT_USER_AGENT =
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
    private static final Pattern HLS_URI_ATTR = Pattern.compile("URI=\"([^\"]+)\"");
    private static final Pattern SRT_TIME = Pattern.compile("(\\d{1,2}):(\\d{2}):(\\d{2}),(\\d{1,3})");
    private static final Pattern VTT_CUE_TIME = Pattern.compile(
        "(?:(\\d+):)?(\\d{2}):(\\d{2})\\.(\\d{1,3})(\\s*-->\\s*)(?:(\\d+):)?(\\d{2}):(\\d{2})\\.(\\d{1,3})"
    );
    private static final int CONNECT_TIMEOUT_MS = 12_000;
    private static final int READ_TIMEOUT_MS = 25_000;
    private static final int SEGMENT_CONNECT_TIMEOUT_MS = 7_000;
    private static final int SEGMENT_READ_TIMEOUT_MS = 20_000;
    private static final int MAX_PREFETCH_SEGMENTS = 8;
    static final int MAX_ALLOWED_SEGMENTS_PER_TOKEN = 32_768;
    private static final int MAX_PREFETCH_BYTES = 8 * 1024 * 1024;
    private static final int LOOKAHEAD_COUNT = 2;

    public static final class StreamConfig {
        public final String targetUrl;
        public final int preferredAudioIndex;
        public final String preferredAudioName;
        public final String referer;
        public final String origin;
        public final String userAgent;
        public final String cookie;
        public final String contentType;
        public final int subtitleOffsetMs;
        public final String captionUrl;
        public final boolean serveSubtitleAsSrt;
        public volatile long probedContentLength = -1L;

        public StreamConfig(String targetUrl, String referer, String userAgent, String cookie, String contentType) {
            this(targetUrl, referer, userAgent, cookie, contentType, 0, "", false);
        }

        public StreamConfig(String targetUrl, String referer, String userAgent, String cookie, String contentType, int subtitleOffsetMs) {
            this(targetUrl, referer, userAgent, cookie, contentType, subtitleOffsetMs, "", false);
        }

        public StreamConfig(
            String targetUrl, String referer, String userAgent, String cookie,
            String contentType, int subtitleOffsetMs, String captionUrl, boolean serveSubtitleAsSrt
        ) {
            this.preferredAudioIndex = parseFragmentIntParam(targetUrl, "mf_audio", -1);
            this.preferredAudioName = parseFragmentStringParam(targetUrl, "mf_audio_name");
            this.targetUrl = stripUrlFragment(targetUrl);
            this.referer = referer == null ? "" : referer;
            this.origin = extractOrigin(this.referer);
            this.userAgent = (userAgent == null || userAgent.isEmpty())
                ? DEFAULT_USER_AGENT
                : userAgent;
            this.cookie = cookie == null ? "" : cookie;
            this.contentType = contentType == null ? "" : contentType;
            this.subtitleOffsetMs = subtitleOffsetMs;
            this.captionUrl = captionUrl == null ? "" : captionUrl;
            this.serveSubtitleAsSrt = serveSubtitleAsSrt;
        }
    }

    private static final int MAX_SESSIONS = 64;
    private static final String DLNA_CONTENT_FEATURES = "DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000";
    private static final long DNS_CACHE_TTL_MS = 60_000L;
    private static volatile LocalStreamProxy instance;

    private static final class CachedDns {
        final boolean allowed;
        final long expiresAtMs;
        CachedDns(boolean allowed, long expiresAtMs) {
            this.allowed = allowed;
            this.expiresAtMs = expiresAtMs;
        }
    }

    private static final class PrefetchedSegment {
        final int statusCode;
        final String statusMessage;
        final String contentType;
        final byte[] data;
        PrefetchedSegment(int statusCode, String statusMessage, String contentType, byte[] data) {
            this.statusCode = statusCode;
            this.statusMessage = statusMessage;
            this.contentType = contentType;
            this.data = data;
        }
    }

    private static final class PrefetchTask implements Runnable {
        final String urlKey;
        final java.util.concurrent.CompletableFuture<PrefetchedSegment> future;
        final java.util.concurrent.atomic.AtomicBoolean cancelled = new java.util.concurrent.atomic.AtomicBoolean(false);
        final Runnable body;

        PrefetchTask(String urlKey, java.util.concurrent.CompletableFuture<PrefetchedSegment> future, Runnable body) {
            this.urlKey = urlKey;
            this.future = future;
            this.body = body;
        }

        @Override
        public void run() {
            if (cancelled.get()) {
                future.complete(null);
                return;
            }
            body.run();
        }
    }

    private final Map<String, CachedDns> dnsGuardCache = new java.util.concurrent.ConcurrentHashMap<>();
    private final Map<String, java.util.Set<String>> allowedSegmentUrls = new java.util.concurrent.ConcurrentHashMap<>();
    private final Map<String, Map<String, List<String>>> nextSegmentsByToken = new java.util.concurrent.ConcurrentHashMap<>();
    private final Map<String, java.util.concurrent.CompletableFuture<PrefetchedSegment>> prefetchCache =
        Collections.synchronizedMap(
            new LinkedHashMap<String, java.util.concurrent.CompletableFuture<PrefetchedSegment>>(8, 0.75f, true) {
                @Override
                protected boolean removeEldestEntry(Map.Entry<String, java.util.concurrent.CompletableFuture<PrefetchedSegment>> eldest) {
                    return size() > MAX_PREFETCH_SEGMENTS;
                }
            }
        );
    private final java.util.concurrent.ThreadPoolExecutor prefetchPool = createPrefetchPool();

    private java.util.concurrent.ThreadPoolExecutor createPrefetchPool() {
        java.util.concurrent.ThreadPoolExecutor pool = new java.util.concurrent.ThreadPoolExecutor(
            2, 2, 30L, java.util.concurrent.TimeUnit.SECONDS,
            new java.util.concurrent.LinkedBlockingQueue<>(8),
            (rejected, executor) -> {
                if (executor.isShutdown()) {
                    if (rejected instanceof PrefetchTask) {
                        PrefetchTask pt = (PrefetchTask) rejected;
                        prefetchCache.remove(pt.urlKey, pt.future);
                        pt.future.complete(null);
                    }
                    return;
                }
                Runnable oldest = executor.getQueue().poll();
                if (oldest instanceof PrefetchTask) {
                    PrefetchTask pt = (PrefetchTask) oldest;
                    pt.cancelled.set(true);
                    prefetchCache.remove(pt.urlKey, pt.future);
                    pt.future.complete(null);
                }
                if (!executor.getQueue().offer(rejected)) {
                    if (rejected instanceof PrefetchTask) {
                        PrefetchTask pt = (PrefetchTask) rejected;
                        pt.cancelled.set(true);
                        prefetchCache.remove(pt.urlKey, pt.future);
                        pt.future.complete(null);
                    }
                }
            }
        );
        pool.allowCoreThreadTimeOut(true);
        return pool;
    }

    private final Map<String, StreamConfig> sessions = Collections.synchronizedMap(
        new LinkedHashMap<String, StreamConfig>(32, 0.75f, true) {
            @Override
            protected boolean removeEldestEntry(Map.Entry<String, StreamConfig> eldest) {
                if (size() > MAX_SESSIONS) {
                    if (eldest != null && eldest.getKey() != null) {
                        allowedSegmentUrls.remove(eldest.getKey());
                        nextSegmentsByToken.remove(eldest.getKey());
                    }
                    return true;
                }
                return false;
            }
        }
    );
    private final ExecutorService workers = new java.util.concurrent.ThreadPoolExecutor(
        4, 32, 60L, java.util.concurrent.TimeUnit.SECONDS,
        new java.util.concurrent.LinkedBlockingQueue<>(64),
        new java.util.concurrent.ThreadPoolExecutor.AbortPolicy()
    );
    private final java.util.concurrent.atomic.AtomicInteger activeTransfers = new java.util.concurrent.atomic.AtomicInteger(0);
    private volatile File allowedLocalRoot;
    private volatile ServerSocket serverSocket;
    private volatile boolean running;
    private volatile int port;
    private volatile long lastClientRequestAtMs = 0L;

    public long getLastClientRequestAtMs() {
        return lastClientRequestAtMs;
    }

    public boolean isActivelyStreaming() {
        if (!isRunning()) return false;
        if (activeTransfers.get() > 0) return true;
        long last = lastClientRequestAtMs;
        return last > 0L && (System.currentTimeMillis() - last) < 90_000L;
    }

    private LocalStreamProxy() {}

    public void setAllowedLocalRoot(File root) {
        this.allowedLocalRoot = root;
    }

    static boolean isPrivateOrLocalHost(String host) {
        if (host == null || host.isEmpty()) return true;
        String h = host.toLowerCase(Locale.ROOT).trim();
        if (h.startsWith("[") && h.endsWith("]")) h = h.substring(1, h.length() - 1);
        int zone = h.indexOf('%');
        if (zone > 0) h = h.substring(0, zone);
        if ("localhost".equals(h) || h.endsWith(".localhost") || h.endsWith(".local")) {
            return true;
        }
        // IPv6 loopback, unspecified, link-local (fe80::/10), ULA (fc00::/7), IPv4-mapped (::ffff:...)
        if (h.contains(":")) {
            if ("::".equals(h) || "::1".equals(h) || "0:0:0:0:0:0:0:0".equals(h) || "0:0:0:0:0:0:0:1".equals(h)) {
                return true;
            }
            if (h.startsWith("fe8") || h.startsWith("fe9") || h.startsWith("fea") || h.startsWith("feb")
                || h.startsWith("fc") || h.startsWith("fd")) {
                return true;
            }
            if (h.startsWith("::ffff:")) {
                return isPrivateOrLocalHost(h.substring(7));
            }
        }
        // Numeric / hex / shorthand IPv4 literals (e.g. 2130706433, 0x7f000001, 127.1)
        if (h.matches("^[0-9]+$") || h.startsWith("0x")) {
            return true;
        }
        String[] octets = h.split("\\.");
        if (octets.length >= 2 && octets.length <= 4) {
            boolean allNum = true;
            for (String o : octets) {
                if (!o.matches("^[0-9]+$")) { allNum = false; break; }
            }
            if (allNum) {
                if (octets.length != 4) return true; // shorthand IPv4 like 127.1
                try {
                    int a = Integer.parseInt(octets[0]);
                    int b = Integer.parseInt(octets[1]);
                    int c = Integer.parseInt(octets[2]);
                    int d = Integer.parseInt(octets[3]);
                    if (a >= 0 && a <= 255 && b >= 0 && b <= 255 && c >= 0 && c <= 255 && d >= 0 && d <= 255) {
                        if (a == 0 || a == 10 || a == 127) return true;
                        if (a == 100 && b >= 64 && b <= 127) return true; // CGNAT
                        if (a == 169 && b == 254) return true;
                        if (a == 192 && b == 168) return true;
                        if (a == 172 && b >= 16 && b <= 31) return true;
                    }
                } catch (NumberFormatException ignored) {
                }
            }
        }
        return false;
    }

    static boolean isBlockedAddress(InetAddress addr) {
        if (addr == null) return true;
        if (addr.isLoopbackAddress() || addr.isSiteLocalAddress() || addr.isLinkLocalAddress()
            || addr.isAnyLocalAddress() || addr.isMulticastAddress()) {
            return true;
        }
        byte[] raw = addr.getAddress();
        if (raw.length == 4) {
            int a = raw[0] & 0xFF;
            int b = raw[1] & 0xFF;
            if (a == 0 || a == 10 || a == 127) return true;
            if (a == 100 && b >= 64 && b <= 127) return true;
            if (a == 169 && b == 254) return true;
            if (a == 192 && b == 168) return true;
            if (a == 172 && b >= 16 && b <= 31) return true;
        } else if (raw.length == 16) {
            int b0 = raw[0] & 0xFF;
            if ((b0 & 0xFE) == 0xFC) return true; // fc00::/7 ULA
        }
        return false;
    }

    static boolean isAllowedProxyTarget(boolean isSegmentEndpoint, String targetUrl) {
        if (targetUrl == null || targetUrl.isEmpty()) return false;
        if (targetUrl.startsWith("http://") || targetUrl.startsWith("https://")) {
            try {
                URL parsed = new URL(targetUrl);
                if (isPrivateOrLocalHost(parsed.getHost())) return false;
                return true;
            } catch (Exception e) {
                return false;
            }
        }
        return !isSegmentEndpoint && targetUrl.startsWith("file://");
    }

    static boolean isFileUnderRoot(File file, File root) {
        if (file == null || root == null) return false;
        try {
            String canonFile = file.getCanonicalPath();
            String canonRoot = root.getCanonicalPath();
            if (!canonRoot.endsWith(File.separator)) {
                canonRoot = canonRoot + File.separator;
            }
            return canonFile.startsWith(canonRoot);
        } catch (IOException e) {
            return false;
        }
    }

    static String sanitizeHeaderValue(String v) {
        if (v == null) return "";
        return v.replace('\r', ' ').replace('\n', ' ').trim();
    }

    private static boolean hostsShareDomain(String hostA, String hostB) {
        if (hostA == null || hostB == null || hostA.isEmpty() || hostB.isEmpty()) return false;
        String a = hostA.toLowerCase(Locale.ROOT);
        String b = hostB.toLowerCase(Locale.ROOT);
        return a.equals(b) || a.endsWith("." + b) || b.endsWith("." + a);
    }

    public static LocalStreamProxy getInstance() {
        if (instance == null) {
            synchronized (LocalStreamProxy.class) {
                if (instance == null) {
                    instance = new LocalStreamProxy();
                }
            }
        }
        return instance;
    }

    public synchronized void start() throws IOException {
        if (running && serverSocket != null && !serverSocket.isClosed()) {
            return;
        }
        serverSocket = new ServerSocket(0);
        port = serverSocket.getLocalPort();
        running = true;
        final ServerSocket bound = serverSocket;
        Thread acceptThread = new Thread(() -> acceptLoop(bound), "LocalStreamProxy-Accept");
        acceptThread.setDaemon(true);
        acceptThread.start();
        Log.i(TAG, "Proxy started on port " + port);
    }

    public synchronized void stop() {
        running = false;
        lastClientRequestAtMs = 0L;
        sessions.clear();
        allowedSegmentUrls.clear();
        nextSegmentsByToken.clear();
        synchronized (prefetchCache) {
            for (java.util.concurrent.CompletableFuture<PrefetchedSegment> fut : prefetchCache.values()) {
                if (fut != null) fut.complete(null);
            }
            prefetchCache.clear();
        }
        if (serverSocket != null) {
            try {
                serverSocket.close();
            } catch (IOException ignored) {
            }
            serverSocket = null;
        }
    }

    public boolean isRunning() {
        return running && serverSocket != null && !serverSocket.isClosed();
    }

    public String registerStream(StreamConfig config, String extensionHint) throws IOException {
        if (!isRunning()) {
            start();
        }
        String ip = getLanIpAddress();
        if (ip == null) {
            throw new IOException("Phone is not connected to Wi-Fi");
        }
        String token = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        sessions.put(token, config);
        String ext = extensionHint;
        if (ext == null || ext.isEmpty()) {
            ext = guessExtension(config.targetUrl, config.contentType);
        }
        return "http://" + ip + ":" + port + "/s/" + token + "/media" + ext;
    }

    private void acceptLoop(ServerSocket bound) {
        while (running && serverSocket == bound && !bound.isClosed()) {
            try {
                Socket client = bound.accept();
                try {
                    workers.execute(() -> handleClient(client));
                } catch (java.util.concurrent.RejectedExecutionException rex) {
                    try { client.close(); } catch (IOException ignored) {}
                }
            } catch (IOException e) {
                if (running && serverSocket == bound) {
                    Log.w(TAG, "Accept error: " + e.getMessage());
                }
            }
        }
    }

    private void handleClient(Socket client) {
        try (Socket socket = client) {
            socket.setSoTimeout(READ_TIMEOUT_MS);
            try {
                socket.setTcpNoDelay(true);
                socket.setSendBufferSize(256 * 1024);
            } catch (Exception ignored) {}
            BufferedInputStream in = new BufferedInputStream(socket.getInputStream());
            OutputStream out = socket.getOutputStream();

            String requestLine = readLine(in);
            if (requestLine == null || requestLine.isEmpty()) {
                return;
            }
            String[] parts = requestLine.split(" ");
            if (parts.length < 2) {
                sendSimpleError(out, 400, "Bad Request");
                return;
            }
            String method = parts[0].toUpperCase(Locale.ROOT);
            String rawPath = parts[1];

            Map<String, String> reqHeaders = new HashMap<>();
            String line;
            while ((line = readLine(in)) != null && !line.isEmpty()) {
                int colon = line.indexOf(':');
                if (colon > 0) {
                    reqHeaders.put(line.substring(0, colon).trim().toLowerCase(Locale.ROOT),
                        line.substring(colon + 1).trim());
                }
            }

            if ("OPTIONS".equals(method)) {
                String resp = "HTTP/1.1 204 No Content\r\n"
                    + "Access-Control-Allow-Origin: *\r\n"
                    + "Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n"
                    + "Access-Control-Allow-Headers: Range, Origin, Accept, Content-Type\r\n"
                    + "Access-Control-Max-Age: 86400\r\n"
                    + "Connection: close\r\n\r\n";
                out.write(resp.getBytes(StandardCharsets.US_ASCII));
                out.flush();
                return;
            }

            if (!"GET".equals(method) && !"HEAD".equals(method)) {
                sendSimpleError(out, 405, "Method Not Allowed");
                return;
            }

            String token = null;
            String targetUrl = null;
            boolean isSegmentEndpoint = false;
            if (rawPath.startsWith("/s/")) {
                String rest = rawPath.substring(3);
                int slash = rest.indexOf('/');
                token = slash > 0 ? rest.substring(0, slash) : rest;
                StreamConfig cfg = sessions.get(token);
                if (cfg != null) {
                    targetUrl = cfg.targetUrl;
                }
            } else if (rawPath.startsWith("/p?")) {
                isSegmentEndpoint = true;
                Map<String, String> query = parseQuery(rawPath.substring(3));
                token = query.get("t");
                String encodedUrl = query.get("u");
                if (encodedUrl != null) {
                    targetUrl = new String(Base64.decode(encodedUrl, Base64.URL_SAFE | Base64.NO_WRAP), StandardCharsets.UTF_8);
                }
            }

            StreamConfig cfg = token == null ? null : sessions.get(token);
            boolean validScheme = isAllowedProxyTarget(isSegmentEndpoint, targetUrl);
            if (cfg == null || !validScheme) {
                sendSimpleError(out, 404, "Stream Not Found");
                return;
            }
            if (isSegmentEndpoint) {
                java.util.Set<String> allowed = allowedSegmentUrls.get(token);
                if (allowed == null || !allowed.contains(targetUrl)) {
                    Log.w(TAG, "Blocked unallowed segment (allowed=" + (allowed == null ? 0 : allowed.size()) + ")");
                    sendSimpleError(out, 403, "Forbidden");
                    return;
                }
            }

            lastClientRequestAtMs = System.currentTimeMillis();
            if (targetUrl.startsWith("file://")) {
                serveLocalFile(method, targetUrl, cfg, reqHeaders, out);
            } else {
                proxyUpstream(method, targetUrl, token, cfg, isSegmentEndpoint, reqHeaders, out);
            }
        } catch (Exception e) {
            Log.d(TAG, "Client closed/error: " + e.getMessage());
        }
    }

    private void serveLocalFile(
        String method,
        String fileUrl,
        StreamConfig cfg,
        Map<String, String> clientHeaders,
        OutputStream out
    ) throws IOException {
        File file;
        try {
            file = new File(URI.create(fileUrl));
        } catch (Exception e) {
            sendSimpleError(out, 404, "Invalid File Path");
            return;
        }
        if (!file.exists() || !file.isFile() || !isFileUnderRoot(file, allowedLocalRoot)) {
            sendSimpleError(out, 404, "File Not Found");
            return;
        }
        String lowerName = file.getName().toLowerCase(Locale.ROOT);
        boolean isSub = cfg.serveSubtitleAsSrt
            || cfg.contentType.toLowerCase(Locale.ROOT).contains("vtt")
            || cfg.contentType.toLowerCase(Locale.ROOT).contains("srt")
            || lowerName.endsWith(".srt")
            || lowerName.endsWith(".vtt");

        if (isSub) {
            byte[] rawBytes;
            try (FileInputStream fis = new FileInputStream(file)) {
                rawBytes = readAllBytes(fis, 8 * 1024 * 1024);
            }
            String text = convertSrtToVtt(decodeSubtitleBytes(rawBytes));
            if (cfg.subtitleOffsetMs != 0) {
                text = shiftVttTimestamps(text, cfg.subtitleOffsetMs);
            }
            String outMime;
            if (cfg.serveSubtitleAsSrt) {
                text = convertVttToSrt(text);
                outMime = "text/srt; charset=utf-8";
            } else {
                outMime = "text/vtt; charset=utf-8";
            }
            byte[] outBytes = text.getBytes(StandardCharsets.UTF_8);
            String headers = "HTTP/1.1 200 OK\r\n"
                + "Content-Type: " + outMime + "\r\n"
                + "Content-Length: " + outBytes.length + "\r\n"
                + "transferMode.dlna.org: Background\r\n"
                + "Access-Control-Allow-Origin: *\r\n"
                + "Cache-Control: no-cache\r\n"
                + "Connection: close\r\n\r\n";
            out.write(headers.getBytes(StandardCharsets.US_ASCII));
            if (!"HEAD".equals(method)) {
                out.write(outBytes);
            }
            out.flush();
            return;
        }

        long fileLen = file.length();
        long start = 0L;
        long end = fileLen - 1L;
        boolean partial = false;
        boolean invalidRange = false;
        String rangeHeader = clientHeaders.get("range");
        if (rangeHeader != null && rangeHeader.startsWith("bytes=")) {
            String spec = rangeHeader.substring(6).trim();
            int comma = spec.indexOf(',');
            if (comma > 0) spec = spec.substring(0, comma);
            int dash = spec.indexOf('-');
            if (dash >= 0) {
                try {
                    String sPart = spec.substring(0, dash).trim();
                    String ePart = spec.substring(dash + 1).trim();
                    if (sPart.isEmpty() && ePart.isEmpty()) {
                        invalidRange = true;
                    } else if (!sPart.isEmpty()) {
                        start = Long.parseLong(sPart);
                        if (!ePart.isEmpty()) end = Long.parseLong(ePart);
                    } else {
                        long suffix = Long.parseLong(ePart);
                        if (suffix <= 0) invalidRange = true;
                        else start = Math.max(0L, fileLen - suffix);
                    }
                    if (!invalidRange) {
                        if (start < 0 || start >= fileLen || start > end) {
                            invalidRange = true;
                        } else {
                            if (end >= fileLen) end = fileLen - 1L;
                            partial = true;
                        }
                    }
                } catch (Exception ignored) {
                    invalidRange = true;
                }
            }
        }

        if (invalidRange) {
            String resp = "HTTP/1.1 416 Range Not Satisfiable\r\n"
                + "Content-Range: bytes */" + fileLen + "\r\n"
                + "Content-Length: 0\r\n"
                + "Access-Control-Allow-Origin: *\r\n"
                + "Connection: close\r\n\r\n";
            out.write(resp.getBytes(StandardCharsets.US_ASCII));
            out.flush();
            return;
        }

        long contentLen = Math.max(0L, end - start + 1L);
        String mime = !cfg.contentType.isEmpty() ? cfg.contentType : guessMimeType(file.getName());
        StringBuilder sb = new StringBuilder();
        sb.append(partial ? "HTTP/1.1 206 Partial Content\r\n" : "HTTP/1.1 200 OK\r\n");
        sb.append("Content-Type: ").append(mime).append("\r\n");
        sb.append("Content-Length: ").append(contentLen).append("\r\n");
        if (partial) {
            sb.append("Content-Range: bytes ").append(start).append('-').append(end).append('/').append(fileLen).append("\r\n");
        }
        sb.append("Accept-Ranges: bytes\r\n");
        sb.append("transferMode.dlna.org: Streaming\r\n");
        sb.append("contentFeatures.dlna.org: ").append(DLNA_CONTENT_FEATURES).append("\r\n");
        if (!cfg.captionUrl.isEmpty()) {
            sb.append("CaptionInfo.sec: ").append(sanitizeHeaderValue(cfg.captionUrl)).append("\r\n");
        }
        sb.append("Access-Control-Allow-Origin: *\r\n");
        sb.append("Access-Control-Expose-Headers: Content-Length, Content-Range\r\n");
        sb.append("Connection: close\r\n\r\n");
        out.write(sb.toString().getBytes(StandardCharsets.US_ASCII));

        if (!"HEAD".equals(method) && contentLen > 0) {
            activeTransfers.incrementAndGet();
            try (RandomAccessFile raf = new RandomAccessFile(file, "r")) {
                raf.seek(start);
                byte[] buf = new byte[128 * 1024];
                long remaining = contentLen;
                long lastTouch = System.currentTimeMillis();
                while (remaining > 0) {
                    int read = raf.read(buf, 0, (int) Math.min(buf.length, remaining));
                    if (read == -1) break;
                    out.write(buf, 0, read);
                    remaining -= read;
                    long now = System.currentTimeMillis();
                    if (now - lastTouch >= 5_000L) {
                        lastTouch = now;
                        lastClientRequestAtMs = now;
                    }
                }
            } finally {
                lastClientRequestAtMs = System.currentTimeMillis();
                activeTransfers.decrementAndGet();
            }
        }
        out.flush();
    }

    private static boolean isGenericContentType(String ct) {
        if (ct == null || ct.trim().isEmpty()) return true;
        String low = ct.toLowerCase(Locale.ROOT);
        return low.startsWith("application/octet-stream")
            || low.startsWith("binary/octet-stream")
            || low.startsWith("text/plain");
    }

    static long parseTotalFromContentRange(String cr) {
        if (cr == null) return -1L;
        int slash = cr.lastIndexOf('/');
        if (slash < 0 || slash + 1 >= cr.length()) return -1L;
        String tail = cr.substring(slash + 1).trim();
        if ("*".equals(tail)) return -1L;
        try { return Long.parseLong(tail); } catch (NumberFormatException e) { return -1L; }
    }

    public long probeContentLength(StreamConfig cfg) {
        if (cfg == null || cfg.targetUrl == null || cfg.targetUrl.isEmpty()) return -1L;
        if (cfg.targetUrl.startsWith("file://")) {
            try {
                File f = new File(URI.create(cfg.targetUrl));
                long len = (f.exists() && f.isFile() && isFileUnderRoot(f, allowedLocalRoot)) ? f.length() : -1L;
                cfg.probedContentLength = len;
                return len;
            } catch (Exception e) {
                return -1L;
            }
        }
        HttpURLConnection conn = null;
        try {
            Map<String, String> rangeOnly = new HashMap<>();
            rangeOnly.put("range", "bytes=0-0");
            conn = openWithRedirects(cfg.targetUrl, "GET", cfg, rangeOnly, 2500, 3000);
            int code = conn.getResponseCode();
            long len = -1L;
            if (code == 206) {
                long total = parseTotalFromContentRange(conn.getHeaderField("Content-Range"));
                len = total > 0 ? total : -1L;
            } else if (code >= 200 && code < 300) {
                len = conn.getContentLengthLong();
            }
            if (len > 0) cfg.probedContentLength = len;
            return len;
        } catch (Exception e) {
            Log.w(TAG, "Probe failed for " + cfg.targetUrl + ": " + e.getMessage());
            return -1L;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private void proxyUpstream(
        String method,
        String targetUrl,
        String token,
        StreamConfig cfg,
        boolean isSegmentEndpoint,
        Map<String, String> clientHeaders,
        OutputStream out
    ) throws IOException {
        boolean fastHeadPossible = "HEAD".equals(method)
            && !isSegmentEndpoint
            && cfg.probedContentLength > 0
            && !cfg.serveSubtitleAsSrt
            && targetUrl.equals(cfg.targetUrl)
            && !isHlsPlaylist(targetUrl, cfg.contentType);
        if (fastHeadPossible) {
            String fastMime = !cfg.contentType.isEmpty() ? cfg.contentType : guessMimeType(targetUrl);
            StringBuilder sb = new StringBuilder();
            sb.append("HTTP/1.1 200 OK\r\n");
            sb.append("Content-Type: ").append(sanitizeHeaderValue(fastMime)).append("\r\n");
            sb.append("Content-Length: ").append(cfg.probedContentLength).append("\r\n");
            sb.append("Accept-Ranges: bytes\r\n");
            sb.append("transferMode.dlna.org: Streaming\r\n");
            sb.append("contentFeatures.dlna.org: ").append(DLNA_CONTENT_FEATURES).append("\r\n");
            if (!cfg.captionUrl.isEmpty()) {
                sb.append("CaptionInfo.sec: ").append(sanitizeHeaderValue(cfg.captionUrl)).append("\r\n");
            }
            sb.append("Access-Control-Allow-Origin: *\r\n");
            sb.append("Access-Control-Expose-Headers: Content-Length, Content-Range\r\n");
            sb.append("Connection: close\r\n\r\n");
            out.write(sb.toString().getBytes(StandardCharsets.US_ASCII));
            out.flush();
            Log.i(TAG, "HEAD FAST-CACHE -> HTTP 200 (" + fastMime + ", len=" + cfg.probedContentLength + ")");
            return;
        }

        boolean preIsSub = !isSegmentEndpoint && (cfg.serveSubtitleAsSrt
            || cfg.contentType.toLowerCase(Locale.ROOT).contains("vtt")
            || cfg.contentType.toLowerCase(Locale.ROOT).contains("srt"))
            || targetUrl.toLowerCase(Locale.ROOT).contains(".srt")
            || targetUrl.toLowerCase(Locale.ROOT).contains(".vtt");
        boolean preIsHls = !preIsSub && isHlsPlaylist(targetUrl, isSegmentEndpoint ? "" : cfg.contentType);
        boolean isPrefetchableSegment = isSegmentEndpoint
            && "GET".equals(method)
            && !preIsSub
            && !preIsHls
            && !clientHeaders.containsKey("range");

        if (isPrefetchableSegment) {
            java.util.concurrent.CompletableFuture<PrefetchedSegment> cachedFut = prefetchCache.remove(targetUrl);
            scheduleLookaheadPrefetch(token, targetUrl, cfg);
            if (cachedFut != null) {
                try {
                    PrefetchedSegment seg = cachedFut.get(8L, java.util.concurrent.TimeUnit.SECONDS);
                    if (seg != null && seg.data != null && seg.data.length > 0) {
                        StringBuilder sb = new StringBuilder();
                        sb.append("HTTP/1.1 ").append(seg.statusCode).append(' ')
                            .append(sanitizeHeaderValue(seg.statusMessage)).append("\r\n");
                        sb.append("Content-Type: ").append(sanitizeHeaderValue(seg.contentType)).append("\r\n");
                        sb.append("Content-Length: ").append(seg.data.length).append("\r\n");
                        sb.append("Accept-Ranges: bytes\r\n");
                        sb.append("transferMode.dlna.org: Streaming\r\n");
                        sb.append("contentFeatures.dlna.org: ").append(DLNA_CONTENT_FEATURES).append("\r\n");
                        sb.append("Access-Control-Allow-Origin: *\r\n");
                        sb.append("Access-Control-Expose-Headers: Content-Length, Content-Range\r\n");
                        sb.append("Connection: close\r\n\r\n");
                        out.write(sb.toString().getBytes(StandardCharsets.US_ASCII));
                        out.write(seg.data);
                        out.flush();
                        lastClientRequestAtMs = System.currentTimeMillis();
                        return;
                    }
                } catch (Exception ignored) {
                    // Fall through to live upstream fetch
                }
            }
        }

        Map<String, String> upstreamHeaders = clientHeaders;
        if ((preIsSub || preIsHls) && clientHeaders.containsKey("range")) {
            upstreamHeaders = new HashMap<>(clientHeaders);
            upstreamHeaders.remove("range");
        }

        int connTimeout = isSegmentEndpoint ? SEGMENT_CONNECT_TIMEOUT_MS : CONNECT_TIMEOUT_MS;
        int readTimeout = isSegmentEndpoint ? SEGMENT_READ_TIMEOUT_MS : READ_TIMEOUT_MS;
        int maxAttempts = isSegmentEndpoint ? 3 : 2;
        HttpURLConnection conn = null;
        IOException connectErr = null;
        int code = 0;
        for (int attempt = 0; attempt < maxAttempts; attempt++) {
            try {
                conn = openWithRedirects(targetUrl, method, cfg, upstreamHeaders, connTimeout, readTimeout);
                code = conn.getResponseCode();
                if (isRetryableUpstreamStatus(code) && attempt + 1 < maxAttempts) {
                    conn.disconnect();
                    conn = null;
                    try { Thread.sleep(attempt == 0 ? 200L : 500L); } catch (InterruptedException ignored) { break; }
                    continue;
                }
                connectErr = null;
                break;
            } catch (IOException e) {
                if (conn != null) {
                    try { conn.disconnect(); } catch (Exception ignored) {}
                    conn = null;
                }
                connectErr = e;
                if (e.getMessage() != null && e.getMessage().contains("Blocked")) {
                    throw e;
                }
                if (attempt + 1 < maxAttempts) {
                    try { Thread.sleep(attempt == 0 ? 200L : 500L); } catch (InterruptedException ignored) { break; }
                }
            }
        }
        if (conn == null) {
            throw connectErr != null ? connectErr : new IOException("Upstream connection failed");
        }
        try {
            if (code == 0) code = conn.getResponseCode();
            String msg = conn.getResponseMessage();
            if (msg == null || msg.isEmpty()) msg = "OK";
            String contentLength = conn.getHeaderField("Content-Length");
            String contentRange = conn.getHeaderField("Content-Range");
            String acceptRanges = conn.getHeaderField("Accept-Ranges");
            String contentType = conn.getContentType();

            if ("HEAD".equals(method) && !isSegmentEndpoint && code >= 200 && code < 300 && contentLength != null) {
                try {
                    long parsedLen = Long.parseLong(contentLength.trim());
                    if (parsedLen > 0) cfg.probedContentLength = parsedLen;
                } catch (NumberFormatException ignored) {}
            }

            // Many streaming CDNs reject HEAD (405/403/501), which causes Samsung Tizen DLNA
            // to show "Unable to recognize this file". Fall back to GET Range: bytes=0-0.
            if ("HEAD".equals(method) && code >= 400) {
                conn.disconnect();
                Map<String, String> probeHeaders = new HashMap<>(clientHeaders);
                probeHeaders.put("range", "bytes=0-0");
                conn = openWithRedirects(targetUrl, "GET", cfg, probeHeaders, CONNECT_TIMEOUT_MS, READ_TIMEOUT_MS);
                int probeCode = conn.getResponseCode();
                if (probeCode >= 200 && probeCode < 300) {
                    code = 200;
                    msg = "OK";
                    contentType = conn.getContentType();
                    acceptRanges = "bytes";
                    if (probeCode == 206) {
                        long total = parseTotalFromContentRange(conn.getHeaderField("Content-Range"));
                        contentLength = total > 0 ? String.valueOf(total) : null;
                        if (total > 0 && !isSegmentEndpoint) cfg.probedContentLength = total;
                    } else {
                        contentLength = conn.getHeaderField("Content-Length");
                        if (contentLength != null && !isSegmentEndpoint) {
                            try {
                                long parsedLen = Long.parseLong(contentLength.trim());
                                if (parsedLen > 0) cfg.probedContentLength = parsedLen;
                            } catch (NumberFormatException ignored) {}
                        }
                    }
                    contentRange = null;
                } else {
                    code = probeCode;
                    msg = conn.getResponseMessage();
                    if (msg == null || msg.isEmpty()) msg = "Error";
                }
            }

            boolean isSub = (!isSegmentEndpoint && (cfg.serveSubtitleAsSrt
                || cfg.contentType.toLowerCase(Locale.ROOT).contains("vtt")
                || cfg.contentType.toLowerCase(Locale.ROOT).contains("srt")))
                || targetUrl.toLowerCase(Locale.ROOT).contains(".srt")
                || targetUrl.toLowerCase(Locale.ROOT).contains(".vtt")
                || (contentType != null && (contentType.toLowerCase(Locale.ROOT).contains("vtt")
                    || contentType.toLowerCase(Locale.ROOT).contains("subrip")));

            if (!isSub && isGenericContentType(contentType)) {
                contentType = (!isSegmentEndpoint && !cfg.contentType.isEmpty())
                    ? cfg.contentType
                    : guessMimeType(targetUrl);
            } else if (contentType == null || contentType.isEmpty()) {
                contentType = guessMimeType(targetUrl);
            }

            boolean isBinarySeg = targetUrl.toLowerCase(Locale.ROOT).matches(".*\\.(ts|m4s|mp4|aac|mp3|key)(?:\\?.*)?$");
            boolean isHls = !isSub && !isBinarySeg && isHlsPlaylist(targetUrl, contentType);
            Log.i(TAG, method + " " + (isSub ? "SUB" : (isHls ? "HLS" : "MEDIA")) + " -> HTTP " + code + " (" + contentType + ")");

            if ("GET".equals(method) && code >= 200 && code < 300 && (isHls || isSub)) {
                byte[] bodyBytes = readAllBytes(conn.getInputStream(), 8 * 1024 * 1024);
                byte[] outBytes;
                String outMime;
                if (isHls) {
                    String text = new String(bodyBytes, StandardCharsets.UTF_8);
                    if (text.trim().startsWith("#EXTM3U")) {
                        String filtered = !isSegmentEndpoint && (cfg.preferredAudioIndex >= 0 || !cfg.preferredAudioName.isEmpty())
                            ? filterHlsAudioTracks(text, cfg.preferredAudioIndex, cfg.preferredAudioName)
                            : text;
                        String rewritten = rewriteHlsPlaylist(filtered, conn.getURL().toString(), token);
                        outBytes = rewritten.getBytes(StandardCharsets.UTF_8);
                        outMime = "application/vnd.apple.mpegurl";
                    } else {
                        // Safety guard: binary payload (e.g. .ts or AES .key) must never be mangled as text
                        outBytes = bodyBytes;
                        outMime = guessMimeType(targetUrl);
                    }
                } else {
                    String vtt = convertSrtToVtt(decodeSubtitleBytes(bodyBytes));
                    if (cfg.subtitleOffsetMs != 0) {
                        vtt = shiftVttTimestamps(vtt, cfg.subtitleOffsetMs);
                    }
                    String rewritten;
                    if (cfg.serveSubtitleAsSrt) {
                        rewritten = convertVttToSrt(vtt);
                        outMime = "text/srt; charset=utf-8";
                    } else {
                        rewritten = vtt;
                        outMime = "text/vtt; charset=utf-8";
                    }
                    outBytes = rewritten.getBytes(StandardCharsets.UTF_8);
                }
                String headers = "HTTP/1.1 200 OK\r\n"
                    + "Content-Type: " + outMime + "\r\n"
                    + "Content-Length: " + outBytes.length + "\r\n"
                    + "transferMode.dlna.org: " + (isSub ? "Background" : "Streaming") + "\r\n"
                    + "Access-Control-Allow-Origin: *\r\n"
                    + "Access-Control-Expose-Headers: Content-Length, Content-Range\r\n"
                    + "Cache-Control: no-cache\r\n"
                    + "Connection: close\r\n\r\n";
                out.write(headers.getBytes(StandardCharsets.US_ASCII));
                out.write(outBytes);
                out.flush();
                return;
            }

            if (isSub) {
                contentType = cfg.serveSubtitleAsSrt ? "text/srt; charset=utf-8" : "text/vtt; charset=utf-8";
            }

            StringBuilder sb = new StringBuilder();
            sb.append("HTTP/1.1 ").append(code).append(' ').append(sanitizeHeaderValue(msg)).append("\r\n");
            sb.append("Content-Type: ").append(sanitizeHeaderValue(contentType)).append("\r\n");
            if (contentLength != null && !((isSub || isHls) && "HEAD".equals(method))) {
                sb.append("Content-Length: ").append(sanitizeHeaderValue(contentLength)).append("\r\n");
            }
            if (contentRange != null) {
                sb.append("Content-Range: ").append(sanitizeHeaderValue(contentRange)).append("\r\n");
            }
            sb.append("Accept-Ranges: ").append(acceptRanges != null ? sanitizeHeaderValue(acceptRanges) : "bytes").append("\r\n");
            sb.append("transferMode.dlna.org: ").append(isSub ? "Background" : "Streaming").append("\r\n");
            if (!isSub) {
                sb.append("contentFeatures.dlna.org: ").append(DLNA_CONTENT_FEATURES).append("\r\n");
                if (!cfg.captionUrl.isEmpty()) {
                    sb.append("CaptionInfo.sec: ").append(sanitizeHeaderValue(cfg.captionUrl)).append("\r\n");
                }
            }
            sb.append("Access-Control-Allow-Origin: *\r\n");
            sb.append("Access-Control-Expose-Headers: Content-Length, Content-Range\r\n");
            sb.append("Connection: close\r\n\r\n");
            out.write(sb.toString().getBytes(StandardCharsets.US_ASCII));

            if (!"HEAD".equals(method)) {
                InputStream upstream = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
                if (upstream != null) {
                    activeTransfers.incrementAndGet();
                    try (InputStream inStream = upstream) {
                        byte[] buffer = new byte[128 * 1024];
                        int read;
                        long lastTouch = System.currentTimeMillis();
                        while ((read = inStream.read(buffer)) != -1) {
                            out.write(buffer, 0, read);
                            long now = System.currentTimeMillis();
                            if (now - lastTouch >= 5_000L) {
                                lastTouch = now;
                                lastClientRequestAtMs = now;
                            }
                        }
                    } finally {
                        lastClientRequestAtMs = System.currentTimeMillis();
                        activeTransfers.decrementAndGet();
                    }
                }
            }
            out.flush();
        } finally {
            conn.disconnect();
        }
    }

    private HttpURLConnection openWithRedirects(
        String startUrl,
        String method,
        StreamConfig cfg,
        Map<String, String> clientHeaders,
        int connectTimeoutMs,
        int readTimeoutMs
    ) throws IOException {
        String current = startUrl;
        String initialHost = "";
        String refererHost = "";
        try { initialHost = new URL(cfg.targetUrl).getHost(); } catch (Exception ignored) {}
        try { if (!cfg.referer.isEmpty()) refererHost = new URL(cfg.referer).getHost(); } catch (Exception ignored) {}

        for (int hops = 0; hops < 6; hops++) {
            if (!isAllowedProxyTarget(true, current)) {
                throw new IOException("Blocked proxy target");
            }
            URL reqUrl = new URL(current);
            String reqHost = reqUrl.getHost();
            // DNS-level SSRF guard with 60s cache so rapid Range seeks avoid repeated DNS stalls
            String hostKey = reqHost == null ? "" : reqHost.toLowerCase(Locale.ROOT);
            long nowMs = System.currentTimeMillis();
            CachedDns cached = dnsGuardCache.get(hostKey);
            if (cached != null && nowMs < cached.expiresAtMs) {
                if (!cached.allowed) {
                    throw new IOException("Blocked private/loopback address for host: " + reqHost);
                }
            } else {
                boolean allowed = true;
                try {
                    for (InetAddress addr : InetAddress.getAllByName(reqHost)) {
                        if (isBlockedAddress(addr)) {
                            allowed = false;
                            break;
                        }
                    }
                    if (dnsGuardCache.size() > 128) dnsGuardCache.clear();
                    dnsGuardCache.put(hostKey, new CachedDns(allowed, nowMs + DNS_CACHE_TTL_MS));
                } catch (Exception ignored) {
                }
                if (!allowed) {
                    throw new IOException("Blocked private/loopback address for host: " + reqHost);
                }
            }
            HttpURLConnection conn = (HttpURLConnection) reqUrl.openConnection();
            try {
                conn.setRequestMethod(method);
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(connectTimeoutMs);
                conn.setReadTimeout(readTimeoutMs);
                conn.setRequestProperty("User-Agent", cfg.userAgent);
                conn.setRequestProperty("Accept", "*/*");
                conn.setRequestProperty("Accept-Encoding", "identity");
                if (!cfg.referer.isEmpty()) {
                    conn.setRequestProperty("Referer", cfg.referer);
                }
                if (!cfg.origin.isEmpty()) {
                    conn.setRequestProperty("Origin", cfg.origin);
                }
                if (!cfg.cookie.isEmpty() && (hostsShareDomain(reqHost, initialHost) || hostsShareDomain(reqHost, refererHost))) {
                    conn.setRequestProperty("Cookie", cfg.cookie);
                }
                String range = clientHeaders.get("range");
                if (range != null && !range.isEmpty()) {
                    conn.setRequestProperty("Range", range);
                }
                int code = conn.getResponseCode();
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    String location = conn.getHeaderField("Location");
                    conn.disconnect();
                    if (location == null || location.isEmpty()) {
                        throw new IOException("Redirect without Location header");
                    }
                    current = resolveUrl(current, location);
                    continue;
                }
                return conn;
            } catch (IOException e) {
                conn.disconnect();
                throw e;
            }
        }
        throw new IOException("Too many redirects");
    }

    static String stripUrlFragment(String url) {
        if (url == null) return "";
        int hash = url.indexOf('#');
        return hash >= 0 ? url.substring(0, hash) : url;
    }

    static int parseFragmentIntParam(String url, String key, int defaultValue) {
        if (url == null || key == null) return defaultValue;
        int hash = url.indexOf('#');
        if (hash < 0 || hash + 1 >= url.length()) return defaultValue;
        String frag = url.substring(hash + 1);
        for (String pair : frag.split("&")) {
            int eq = pair.indexOf('=');
            if (eq > 0 && key.equals(pair.substring(0, eq))) {
                try {
                    return Integer.parseInt(pair.substring(eq + 1).trim());
                } catch (NumberFormatException ignored) {
                    return defaultValue;
                }
            }
        }
        return defaultValue;
    }

    static String parseFragmentStringParam(String url, String key) {
        if (url == null || key == null) return "";
        int hash = url.indexOf('#');
        if (hash < 0 || hash + 1 >= url.length()) return "";
        String frag = url.substring(hash + 1);
        for (String pair : frag.split("&")) {
            int eq = pair.indexOf('=');
            if (eq > 0 && key.equals(pair.substring(0, eq))) {
                try {
                    return URLDecoder.decode(pair.substring(eq + 1).trim(), "UTF-8");
                } catch (Exception ignored) {
                    return pair.substring(eq + 1).trim();
                }
            }
        }
        return "";
    }

    /**
     * When a multi-audio master HLS playlist (e.g. KinoGo/Collaps) is requested with an
     * explicit preferred audio index (#mf_audio=N) and/or name (#mf_audio_name=...), keep only
     * the matching audio rendition per GROUP-ID and mark it DEFAULT=YES,AUTOSELECT=YES so
     * Cast/DLNA receivers always play the chosen dub or original track.
     */
    static String filterHlsAudioTracks(String playlist, int preferredAudioIndex) {
        return filterHlsAudioTracks(playlist, preferredAudioIndex, "");
    }

    static String filterHlsAudioTracks(String playlist, int preferredAudioIndex, String preferredAudioName) {
        String targetName = preferredAudioName == null ? "" : preferredAudioName.trim();
        if (playlist == null || (preferredAudioIndex < 0 && targetName.isEmpty())
            || !playlist.contains("#EXT-X-MEDIA:TYPE=AUDIO")) {
            return playlist;
        }
        String[] lines = playlist.split("\\r?\\n");
        Pattern groupPat = Pattern.compile("GROUP-ID=\"([^\"]+)\"");
        Pattern namePat = Pattern.compile("NAME=\"([^\"]+)\"");
        Pattern trailingDigits = Pattern.compile("(\\d+)$");

        Map<String, Integer> groupCounts = new HashMap<>();
        Map<String, Integer> groupMatchedLine = new HashMap<>();
        Map<String, Integer> groupMatchedPriority = new HashMap<>();
        for (int i = 0; i < lines.length; i++) {
            String trimmed = lines[i].trim();
            if (!trimmed.startsWith("#EXT-X-MEDIA:") || !trimmed.contains("TYPE=AUDIO")) continue;
            Matcher gm = groupPat.matcher(trimmed);
            String gid = gm.find() ? gm.group(1) : "";
            int seqIdx = groupCounts.containsKey(gid) ? groupCounts.get(gid) : 0;
            groupCounts.put(gid, seqIdx + 1);

            int priority = 0;
            Matcher nm = namePat.matcher(trimmed);
            String trackName = nm.find() ? nm.group(1).trim() : "";
            if (!targetName.isEmpty() && !trackName.isEmpty() && trackName.equalsIgnoreCase(targetName)) {
                priority = 3;
            } else if (preferredAudioIndex >= 0 && !trackName.isEmpty()) {
                Matcher dm = trailingDigits.matcher(trackName);
                if (dm.find()) {
                    try {
                        if (Integer.parseInt(dm.group(1)) == preferredAudioIndex) {
                            priority = 2;
                        }
                    } catch (NumberFormatException ignored) {}
                }
            }
            if (priority == 0 && preferredAudioIndex >= 0 && seqIdx == preferredAudioIndex) {
                priority = 1;
            }
            int prevPrio = groupMatchedPriority.containsKey(gid) ? groupMatchedPriority.get(gid) : 0;
            if (priority > prevPrio) {
                groupMatchedPriority.put(gid, priority);
                groupMatchedLine.put(gid, i);
            }
        }
        if (groupMatchedLine.isEmpty()) return playlist;

        StringBuilder out = new StringBuilder(playlist.length());
        for (int i = 0; i < lines.length; i++) {
            String raw = lines[i];
            String trimmed = raw.trim();
            if (trimmed.startsWith("#EXT-X-MEDIA:") && trimmed.contains("TYPE=AUDIO")) {
                Matcher gm = groupPat.matcher(trimmed);
                String gid = gm.find() ? gm.group(1) : "";
                Integer keepIdx = groupMatchedLine.get(gid);
                if (keepIdx != null) {
                    if (keepIdx != i) continue;
                    String promoted = raw
                        .replace("DEFAULT=NO", "DEFAULT=YES")
                        .replace("AUTOSELECT=NO", "AUTOSELECT=YES");
                    out.append(promoted).append('\n');
                    continue;
                }
            }
            out.append(raw).append('\n');
        }
        return out.toString();
    }

    static boolean isRetryableUpstreamStatus(int code) {
        return code == 429 || code == 500 || code == 502 || code == 503 || code == 504;
    }

    static List<String> extractMediaSegmentsFromPlaylist(String playlist, String baseUrl) {
        List<String> segs = new ArrayList<>();
        if (playlist == null || playlist.isEmpty()) return segs;
        if (playlist.contains("#EXT-X-STREAM-INF")) return segs; // master playlist, not media segments
        for (String rawLine : playlist.split("\\r?\\n")) {
            String trimmed = rawLine.trim();
            if (trimmed.isEmpty() || trimmed.startsWith("#")) continue;
            String resolved = resolveUrl(baseUrl, trimmed);
            String low = stripUrlFragment(resolved).toLowerCase(Locale.ROOT);
            if (!low.contains(".m3u8") && !low.endsWith(".key")) {
                segs.add(resolved);
            }
        }
        return segs;
    }

    private void scheduleLookaheadPrefetch(String token, String currentUrl, StreamConfig cfg) {
        if (token == null || currentUrl == null || cfg == null) return;
        Map<String, List<String>> nextMap = nextSegmentsByToken.get(token);
        if (nextMap == null || nextMap.isEmpty()) return;
        List<String> nextList = nextMap.get(currentUrl);
        if (nextList == null || nextList.isEmpty()) return;
        for (final String nextUrl : nextList) {
            synchronized (prefetchCache) {
                if (prefetchCache.containsKey(nextUrl)) continue;
                java.util.concurrent.CompletableFuture<PrefetchedSegment> fut = new java.util.concurrent.CompletableFuture<>();
                prefetchCache.put(nextUrl, fut);
                PrefetchTask task = new PrefetchTask(nextUrl, fut, () -> {
                    PrefetchedSegment result = fetchSegmentForPrefetch(nextUrl, cfg);
                    if (result == null) {
                        prefetchCache.remove(nextUrl, fut);
                    }
                    fut.complete(result);
                });
                prefetchPool.execute(task);
            }
        }
    }

    private PrefetchedSegment fetchSegmentForPrefetch(String segUrl, StreamConfig cfg) {
        if (!running) return null;
        HttpURLConnection conn = null;
        try {
            Map<String, String> emptyHeaders = Collections.emptyMap();
            int code = 0;
            for (int attempt = 0; attempt < 2; attempt++) {
                try {
                    conn = openWithRedirects(segUrl, "GET", cfg, emptyHeaders, SEGMENT_CONNECT_TIMEOUT_MS, SEGMENT_READ_TIMEOUT_MS);
                    code = conn.getResponseCode();
                    if (isRetryableUpstreamStatus(code) && attempt == 0) {
                        conn.disconnect();
                        conn = null;
                        Thread.sleep(200L);
                        continue;
                    }
                    break;
                } catch (Exception e) {
                    if (conn != null) {
                        try { conn.disconnect(); } catch (Exception ignored) {}
                        conn = null;
                    }
                    if (attempt == 1) return null;
                }
            }
            if (conn == null || code < 200 || code >= 300) return null;
            long len = conn.getContentLengthLong();
            if (len > MAX_PREFETCH_BYTES) return null;
            String ct = conn.getContentType();
            if (isGenericContentType(ct)) ct = guessMimeType(segUrl);
            ByteArrayOutputStream baos = new ByteArrayOutputStream(len > 0 ? (int) len : 256 * 1024);
            try (InputStream is = conn.getInputStream()) {
                byte[] buf = new byte[64 * 1024];
                int r;
                int total = 0;
                while ((r = is.read(buf)) != -1) {
                    if (!running) return null;
                    total += r;
                    if (total > MAX_PREFETCH_BYTES) return null;
                    baos.write(buf, 0, r);
                }
            }
            String msg = conn.getResponseMessage();
            return new PrefetchedSegment(code, (msg == null || msg.isEmpty()) ? "OK" : msg, ct, baos.toByteArray());
        } catch (Exception ignored) {
            return null;
        } finally {
            if (conn != null) {
                try { conn.disconnect(); } catch (Exception ignored) {}
            }
        }
    }

    static java.util.Set<String> newAllowedSegmentSet() {
        return Collections.synchronizedSet(Collections.newSetFromMap(new LinkedHashMap<String, Boolean>(64, 0.75f, true) {
            @Override
            protected boolean removeEldestEntry(Map.Entry<String, Boolean> eldest) {
                return size() > MAX_ALLOWED_SEGMENTS_PER_TOKEN;
            }
        }));
    }

    private String rewriteHlsPlaylist(String playlist, String baseUrl, String token) {
        String lanIp = getLanIpAddress();
        String proxyPrefix = "http://" + (lanIp != null ? lanIp : "127.0.0.1") + ":" + port + "/p?t=" + token + "&u=";
        java.util.Set<String> allowed = allowedSegmentUrls.computeIfAbsent(token, k -> newAllowedSegmentSet());
        List<String> mediaSegs = extractMediaSegmentsFromPlaylist(playlist, baseUrl);
        if (!mediaSegs.isEmpty()) {
            // Index per-segment lookahead so video & audio media playlists under the same token coexist cleanly
            Map<String, List<String>> nextMap = nextSegmentsByToken.computeIfAbsent(
                token, k -> new java.util.concurrent.ConcurrentHashMap<>()
            );
            for (int i = 0; i < mediaSegs.size(); i++) {
                int end = Math.min(mediaSegs.size(), i + 1 + LOOKAHEAD_COUNT);
                if (i + 1 < end) {
                    List<String> following = new ArrayList<>(end - (i + 1));
                    for (int j = i + 1; j < end; j++) {
                        following.add(mediaSegs.get(j));
                    }
                    nextMap.put(mediaSegs.get(i), following);
                }
            }
        }
        StringBuilder out = new StringBuilder(playlist.length() + 512);
        String[] lines = playlist.split("\\r?\\n");
        for (String rawLine : lines) {
            String trimmed = rawLine.trim();
            if (trimmed.isEmpty()) {
                out.append('\n');
                continue;
            }
            if (trimmed.startsWith("#")) {
                if (trimmed.contains("URI=\"")) {
                    Matcher m = HLS_URI_ATTR.matcher(rawLine);
                    StringBuffer sb = new StringBuffer();
                    while (m.find()) {
                        String resolved = resolveUrl(baseUrl, m.group(1));
                        allowed.add(resolved);
                        String encoded = Base64.encodeToString(resolved.getBytes(StandardCharsets.UTF_8), Base64.URL_SAFE | Base64.NO_WRAP);
                        m.appendReplacement(sb, Matcher.quoteReplacement("URI=\"" + proxyPrefix + encoded + "\""));
                    }
                    m.appendTail(sb);
                    out.append(sb).append('\n');
                } else {
                    out.append(rawLine).append('\n');
                }
            } else {
                String resolved = resolveUrl(baseUrl, trimmed);
                allowed.add(resolved);
                String encoded = Base64.encodeToString(resolved.getBytes(StandardCharsets.UTF_8), Base64.URL_SAFE | Base64.NO_WRAP);
                out.append(proxyPrefix).append(encoded).append('\n');
            }
        }
        return out.toString();
    }

    static String decodeSubtitleBytes(byte[] raw) {
        if (raw == null || raw.length == 0) return "";
        try {
            java.nio.charset.CharsetDecoder dec = StandardCharsets.UTF_8.newDecoder()
                .onMalformedInput(java.nio.charset.CodingErrorAction.REPORT)
                .onUnmappableCharacter(java.nio.charset.CodingErrorAction.REPORT);
            return dec.decode(java.nio.ByteBuffer.wrap(raw)).toString();
        } catch (Exception ignored) {
            try {
                return new String(raw, java.nio.charset.Charset.forName("windows-1251"));
            } catch (Exception ignored2) {
                return new String(raw, StandardCharsets.UTF_8);
            }
        }
    }

    static String convertSrtToVtt(String srt) {
        String clean = srt.replace("\uFEFF", "").replace("\r\n", "\n").replace('\r', '\n');
        if (clean.trim().startsWith("WEBVTT")) {
            return clean;
        }
        Matcher m = SRT_TIME.matcher(clean);
        StringBuffer sb = new StringBuffer();
        while (m.find()) {
            String h = m.group(1);
            if (h.length() == 1) h = "0" + h;
            String ms = m.group(4);
            while (ms.length() < 3) ms = ms + "0";
            m.appendReplacement(sb, h + ":" + m.group(2) + ":" + m.group(3) + "." + ms);
        }
        m.appendTail(sb);
        return "WEBVTT\n\n" + sb.toString();
    }

    static String convertVttToSrt(String vtt) {
        if (vtt == null) return "";
        String clean = vtt.replace("\uFEFF", "").replace("\r\n", "\n").replace('\r', '\n');
        String[] blocks = clean.split("\n[ \\t]*\n+");
        StringBuilder out = new StringBuilder(clean.length());
        int cueNum = 1;
        for (String block : blocks) {
            String trimmed = block.trim();
            if (trimmed.isEmpty() || trimmed.startsWith("WEBVTT") || trimmed.startsWith("NOTE")) continue;
            String[] lines = trimmed.split("\n");
            int timeIdx = -1;
            for (int i = 0; i < lines.length; i++) {
                if (lines[i].contains("-->")) { timeIdx = i; break; }
            }
            if (timeIdx < 0) continue;
            String timeLine = lines[timeIdx].trim();
            // Ensure HH:MM:SS,mmm format for Samsung DLNA SRT parser
            Matcher m = VTT_CUE_TIME.matcher(timeLine);
            if (m.find()) {
                long s = parseVttMs(m.group(1), m.group(2), m.group(3), m.group(4));
                long e = parseVttMs(m.group(6), m.group(7), m.group(8), m.group(9));
                timeLine = formatSrtMs(s) + " --> " + formatSrtMs(e);
            } else {
                timeLine = timeLine.replace('.', ',');
            }
            out.append(cueNum++).append("\r\n").append(timeLine).append("\r\n");
            for (int j = timeIdx + 1; j < lines.length; j++) {
                String txt = lines[j].replaceAll("<[^>]+>", "").trim();
                if (!txt.isEmpty()) out.append(txt).append("\r\n");
            }
            out.append("\r\n");
        }
        return out.toString();
    }

    private static String formatSrtMs(long totalMs) {
        long ms = totalMs % 1000L;
        long totalSec = totalMs / 1000L;
        long s = totalSec % 60L;
        long m = (totalSec / 60L) % 60L;
        long h = totalSec / 3600L;
        return String.format(Locale.US, "%02d:%02d:%02d,%03d", h, m, s, ms);
    }

    static String shiftVttTimestamps(String vtt, int offsetMs) {
        if (offsetMs == 0 || vtt == null) return vtt;
        Matcher m = VTT_CUE_TIME.matcher(vtt);
        StringBuffer sb = new StringBuffer();
        while (m.find()) {
            long start = Math.max(0L, parseVttMs(m.group(1), m.group(2), m.group(3), m.group(4)) + offsetMs);
            long end = Math.max(start + 100L, parseVttMs(m.group(6), m.group(7), m.group(8), m.group(9)) + offsetMs);
            String repl = formatVttMs(start) + m.group(5) + formatVttMs(end);
            m.appendReplacement(sb, Matcher.quoteReplacement(repl));
        }
        m.appendTail(sb);
        return sb.toString();
    }

    private static long parseVttMs(String h, String m, String s, String ms) {
        long hrs = (h == null || h.isEmpty()) ? 0L : Long.parseLong(h);
        long frac = Long.parseLong(ms);
        if (ms.length() == 1) frac *= 100L;
        else if (ms.length() == 2) frac *= 10L;
        return ((hrs * 3600L) + (Long.parseLong(m) * 60L) + Long.parseLong(s)) * 1000L + frac;
    }

    private static String formatVttMs(long totalMs) {
        long ms = totalMs % 1000L;
        long totalSec = totalMs / 1000L;
        long s = totalSec % 60L;
        long m = (totalSec / 60L) % 60L;
        long h = totalSec / 3600L;
        return String.format(Locale.US, "%02d:%02d:%02d.%03d", h, m, s, ms);
    }

    private static String resolveUrl(String baseUrl, String rel) {
        try {
            return URI.create(baseUrl).resolve(rel).toString();
        } catch (Exception e) {
            try {
                return new URL(new URL(baseUrl), rel).toString();
            } catch (Exception e2) {
                return rel;
            }
        }
    }

    private static boolean isHlsPlaylist(String url, String contentType) {
        String lowerUrl = url.toLowerCase(Locale.ROOT);
        String lowerCt = contentType.toLowerCase(Locale.ROOT);
        return lowerUrl.contains(".m3u8")
            || lowerCt.contains("mpegurl")
            || lowerCt.contains("x-mpegurl");
    }

    private static String guessExtension(String url, String contentType) {
        String lower = url.toLowerCase(Locale.ROOT);
        if (lower.contains(".m3u8") || contentType.contains("mpegurl")) return ".m3u8";
        if (lower.contains(".mp4") || contentType.contains("mp4")) return ".mp4";
        if (lower.contains(".webm")) return ".webm";
        if (lower.contains(".vtt") || lower.contains(".srt")) return ".vtt";
        return ".mp4";
    }

    private static String guessMimeType(String url) {
        String lower = url.toLowerCase(Locale.ROOT);
        if (lower.contains(".m3u8")) return "application/vnd.apple.mpegurl";
        if (lower.contains(".ts")) return "video/mp2t";
        if (lower.contains(".mp4") || lower.contains(".m4s")) return "video/mp4";
        if (lower.contains(".webm")) return "video/webm";
        if (lower.contains(".vtt") || lower.contains(".srt")) return "text/vtt; charset=utf-8";
        return "application/octet-stream";
    }

    private static String extractOrigin(String url) {
        if (url == null || url.isEmpty()) return "";
        try {
            URI u = URI.create(url);
            if (u.getScheme() == null || u.getHost() == null) return "";
            return u.getScheme() + "://" + u.getHost() + (u.getPort() > 0 ? ":" + u.getPort() : "");
        } catch (Exception e) {
            return "";
        }
    }

    private static Map<String, String> parseQuery(String qs) {
        Map<String, String> map = new HashMap<>();
        for (String pair : qs.split("&")) {
            int eq = pair.indexOf('=');
            if (eq > 0) {
                try {
                    String k = URLDecoder.decode(pair.substring(0, eq), "UTF-8");
                    String v = URLDecoder.decode(pair.substring(eq + 1), "UTF-8");
                    map.put(k, v);
                } catch (Exception ignored) {
                }
            }
        }
        return map;
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        int b;
        while ((b = in.read()) != -1) {
            if (b == '\n') break;
            if (b != '\r') buf.write(b);
            if (buf.size() > 8192) break;
        }
        if (b == -1 && buf.size() == 0) return null;
        return buf.toString("ISO-8859-1");
    }

    private static byte[] readAllBytes(InputStream in, int maxBytes) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[16 * 1024];
        int total = 0;
        int n;
        while ((n = in.read(buf)) != -1) {
            total += n;
            if (total > maxBytes) {
                throw new IOException("Playlist too large");
            }
            out.write(buf, 0, n);
        }
        in.close();
        return out.toByteArray();
    }

    private static void sendSimpleError(OutputStream out, int code, String text) throws IOException {
        byte[] body = text.getBytes(StandardCharsets.UTF_8);
        String resp = "HTTP/1.1 " + code + " " + text + "\r\n"
            + "Content-Type: text/plain; charset=utf-8\r\n"
            + "Content-Length: " + body.length + "\r\n"
            + "Access-Control-Allow-Origin: *\r\n"
            + "Connection: close\r\n\r\n";
        out.write(resp.getBytes(StandardCharsets.US_ASCII));
        out.write(body);
        out.flush();
    }

    public static String getLanIpAddress() {
        try {
            String fallback = null;
            Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
            if (interfaces == null) return null;
            for (NetworkInterface nif : Collections.list(interfaces)) {
                if (!nif.isUp() || nif.isLoopback() || nif.isVirtual()) continue;
                String name = nif.getName().toLowerCase(Locale.ROOT);
                if (name.startsWith("tun") || name.startsWith("tap") || name.startsWith("ppp")
                    || name.startsWith("rmnet") || name.contains("vpn")) continue;
                for (InetAddress addr : Collections.list(nif.getInetAddresses())) {
                    if (addr instanceof Inet4Address && !addr.isLoopbackAddress() && addr.isSiteLocalAddress()) {
                        String ip = addr.getHostAddress();
                        if (name.startsWith("wlan") || name.startsWith("eth") || name.startsWith("ap")) {
                            return ip;
                        }
                        if (fallback == null) {
                            fallback = ip;
                        }
                    }
                }
            }
            return fallback;
        } catch (Exception e) {
            return null;
        }
    }
}
