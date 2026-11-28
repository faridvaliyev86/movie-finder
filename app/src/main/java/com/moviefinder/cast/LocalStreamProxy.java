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
import java.util.Collections;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.LinkedHashMap;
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
    private static final Pattern HLS_URI_ATTR = Pattern.compile("URI=\"([^\"]+)\"");
    private static final Pattern SRT_TIME = Pattern.compile("(\\d{2}:\\d{2}:\\d{2}),(\\d{3})");
    private static final Pattern VTT_CUE_TIME = Pattern.compile(
        "(?:(\\d+):)?(\\d{2}):(\\d{2})\\.(\\d{3})(\\s*-->\\s*)(?:(\\d+):)?(\\d{2}):(\\d{2})\\.(\\d{3})"
    );
    private static final int CONNECT_TIMEOUT_MS = 15_000;
    private static final int READ_TIMEOUT_MS = 30_000;

    public static final class StreamConfig {
        public final String targetUrl;
        public final String referer;
        public final String origin;
        public final String userAgent;
        public final String cookie;
        public final String contentType;
        public final int subtitleOffsetMs;

        public StreamConfig(String targetUrl, String referer, String userAgent, String cookie, String contentType) {
            this(targetUrl, referer, userAgent, cookie, contentType, 0);
        }

        public StreamConfig(String targetUrl, String referer, String userAgent, String cookie, String contentType, int subtitleOffsetMs) {
            this.targetUrl = targetUrl;
            this.referer = referer == null ? "" : referer;
            this.origin = extractOrigin(this.referer);
            this.userAgent = (userAgent == null || userAgent.isEmpty())
                ? "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
                : userAgent;
            this.cookie = cookie == null ? "" : cookie;
            this.contentType = contentType == null ? "" : contentType;
            this.subtitleOffsetMs = subtitleOffsetMs;
        }
    }

    private static final int MAX_SESSIONS = 64;
    private static volatile LocalStreamProxy instance;

    private final Map<String, StreamConfig> sessions = Collections.synchronizedMap(
        new LinkedHashMap<String, StreamConfig>(32, 0.75f, true) {
            @Override
            protected boolean removeEldestEntry(Map.Entry<String, StreamConfig> eldest) {
                return size() > MAX_SESSIONS;
            }
        }
    );
    private final ExecutorService workers = Executors.newCachedThreadPool();
    private final Map<String, java.util.Set<String>> allowedSegmentUrls = new java.util.concurrent.ConcurrentHashMap<>();
    private volatile File allowedLocalRoot;
    private volatile ServerSocket serverSocket;
    private volatile boolean running;
    private volatile int port;

    private LocalStreamProxy() {}

    public void setAllowedLocalRoot(File root) {
        this.allowedLocalRoot = root;
    }

    static boolean isPrivateOrLocalHost(String host) {
        if (host == null || host.isEmpty()) return true;
        String h = host.toLowerCase(Locale.ROOT);
        if (h.startsWith("[") && h.endsWith("]")) h = h.substring(1, h.length() - 1);
        if ("localhost".equals(h) || h.endsWith(".localhost") || h.endsWith(".local") || "::1".equals(h)) {
            return true;
        }
        // IPv4 literal check (loopback 127/8, 10/8, 172.16/12, 192.168/16, 169.254/16, 0/8)
        String[] octets = h.split("\\.");
        if (octets.length == 4) {
            try {
                int a = Integer.parseInt(octets[0]);
                int b = Integer.parseInt(octets[1]);
                int c = Integer.parseInt(octets[2]);
                int d = Integer.parseInt(octets[3]);
                if (a >= 0 && a <= 255 && b >= 0 && b <= 255 && c >= 0 && c <= 255 && d >= 0 && d <= 255) {
                    if (a == 0 || a == 10 || a == 127) return true;
                    if (a == 169 && b == 254) return true;
                    if (a == 192 && b == 168) return true;
                    if (a == 172 && b >= 16 && b <= 31) return true;
                }
            } catch (NumberFormatException ignored) {
            }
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
        workers.execute(() -> acceptLoop(bound));
        Log.i(TAG, "Proxy started on port " + port);
    }

    public synchronized void stop() {
        running = false;
        sessions.clear();
        allowedSegmentUrls.clear();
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
                workers.execute(() -> handleClient(client));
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
                    sendSimpleError(out, 403, "Forbidden");
                    return;
                }
            }

            if (targetUrl.startsWith("file://")) {
                serveLocalFile(method, targetUrl, cfg, reqHeaders, out);
            } else {
                proxyUpstream(method, targetUrl, token, cfg, reqHeaders, out);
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
        boolean isSub = cfg.contentType.toLowerCase(Locale.ROOT).contains("vtt")
            || lowerName.endsWith(".srt")
            || lowerName.endsWith(".vtt");

        if (isSub) {
            byte[] rawBytes;
            try (FileInputStream fis = new FileInputStream(file)) {
                rawBytes = readAllBytes(fis, 8 * 1024 * 1024);
            }
            String text = convertSrtToVtt(new String(rawBytes, StandardCharsets.UTF_8));
            if (cfg.subtitleOffsetMs != 0) {
                text = shiftVttTimestamps(text, cfg.subtitleOffsetMs);
            }
            byte[] outBytes = text.getBytes(StandardCharsets.UTF_8);
            String headers = "HTTP/1.1 200 OK\r\n"
                + "Content-Type: text/vtt; charset=utf-8\r\n"
                + "Content-Length: " + outBytes.length + "\r\n"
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
                    if (!sPart.isEmpty()) {
                        start = Long.parseLong(sPart);
                        if (!ePart.isEmpty()) end = Long.parseLong(ePart);
                    } else if (!ePart.isEmpty()) {
                        long suffix = Long.parseLong(ePart);
                        start = Math.max(0L, fileLen - suffix);
                    }
                    if (start < 0 || start >= fileLen || start > end) {
                        invalidRange = true;
                    } else {
                        if (end >= fileLen) end = fileLen - 1L;
                        partial = true;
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
        sb.append("Access-Control-Allow-Origin: *\r\n");
        sb.append("Access-Control-Expose-Headers: Content-Length, Content-Range\r\n");
        sb.append("Connection: close\r\n\r\n");
        out.write(sb.toString().getBytes(StandardCharsets.US_ASCII));

        if (!"HEAD".equals(method) && contentLen > 0) {
            try (RandomAccessFile raf = new RandomAccessFile(file, "r")) {
                raf.seek(start);
                byte[] buf = new byte[64 * 1024];
                long remaining = contentLen;
                while (remaining > 0) {
                    int read = raf.read(buf, 0, (int) Math.min(buf.length, remaining));
                    if (read == -1) break;
                    out.write(buf, 0, read);
                    remaining -= read;
                }
            }
        }
        out.flush();
    }

    private void proxyUpstream(
        String method,
        String targetUrl,
        String token,
        StreamConfig cfg,
        Map<String, String> clientHeaders,
        OutputStream out
    ) throws IOException {
        HttpURLConnection conn = openWithRedirects(targetUrl, method, cfg, clientHeaders);
        try {
            int code = conn.getResponseCode();
            String msg = conn.getResponseMessage();
            if (msg == null || msg.isEmpty()) msg = "OK";
            String contentType = conn.getContentType();
            if (contentType == null || contentType.isEmpty()) {
                contentType = guessMimeType(targetUrl);
            }

            boolean isHls = isHlsPlaylist(targetUrl, contentType);
            boolean isSub = cfg.contentType.toLowerCase(Locale.ROOT).contains("vtt")
                || targetUrl.toLowerCase(Locale.ROOT).contains(".srt")
                || targetUrl.toLowerCase(Locale.ROOT).contains(".vtt")
                || contentType.toLowerCase(Locale.ROOT).contains("vtt")
                || contentType.toLowerCase(Locale.ROOT).contains("subrip");

            if ("GET".equals(method) && code >= 200 && code < 300 && (isHls || isSub)) {
                byte[] bodyBytes = readAllBytes(conn.getInputStream(), 8 * 1024 * 1024);
                String text = new String(bodyBytes, StandardCharsets.UTF_8);
                String rewritten;
                String outMime;
                if (isHls) {
                    rewritten = rewriteHlsPlaylist(text, conn.getURL().toString(), token);
                    outMime = "application/vnd.apple.mpegurl";
                } else {
                    rewritten = convertSrtToVtt(text);
                    if (cfg.subtitleOffsetMs != 0) {
                        rewritten = shiftVttTimestamps(rewritten, cfg.subtitleOffsetMs);
                    }
                    outMime = "text/vtt; charset=utf-8";
                }
                byte[] outBytes = rewritten.getBytes(StandardCharsets.UTF_8);
                String headers = "HTTP/1.1 200 OK\r\n"
                    + "Content-Type: " + outMime + "\r\n"
                    + "Content-Length: " + outBytes.length + "\r\n"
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
                contentType = "text/vtt; charset=utf-8";
            }

            StringBuilder sb = new StringBuilder();
            sb.append("HTTP/1.1 ").append(code).append(' ').append(sanitizeHeaderValue(msg)).append("\r\n");
            sb.append("Content-Type: ").append(sanitizeHeaderValue(contentType)).append("\r\n");
            String contentLength = conn.getHeaderField("Content-Length");
            if (contentLength != null && !(isSub && "HEAD".equals(method))) {
                sb.append("Content-Length: ").append(sanitizeHeaderValue(contentLength)).append("\r\n");
            }
            String contentRange = conn.getHeaderField("Content-Range");
            if (contentRange != null) {
                sb.append("Content-Range: ").append(sanitizeHeaderValue(contentRange)).append("\r\n");
            }
            String acceptRanges = conn.getHeaderField("Accept-Ranges");
            sb.append("Accept-Ranges: ").append(acceptRanges != null ? sanitizeHeaderValue(acceptRanges) : "bytes").append("\r\n");
            sb.append("Access-Control-Allow-Origin: *\r\n");
            sb.append("Access-Control-Expose-Headers: Content-Length, Content-Range\r\n");
            sb.append("Connection: close\r\n\r\n");
            out.write(sb.toString().getBytes(StandardCharsets.US_ASCII));

            if (!"HEAD".equals(method)) {
                InputStream upstream = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
                if (upstream != null) {
                    byte[] buffer = new byte[64 * 1024];
                    int read;
                    while ((read = upstream.read(buffer)) != -1) {
                        out.write(buffer, 0, read);
                    }
                    upstream.close();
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
        Map<String, String> clientHeaders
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
            HttpURLConnection conn = (HttpURLConnection) reqUrl.openConnection();
            conn.setRequestMethod(method);
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(READ_TIMEOUT_MS);
            conn.setRequestProperty("User-Agent", cfg.userAgent);
            conn.setRequestProperty("Accept", "*/*");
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
        }
        throw new IOException("Too many redirects");
    }

    private String rewriteHlsPlaylist(String playlist, String baseUrl, String token) {
        String lanIp = getLanIpAddress();
        String proxyPrefix = "http://" + (lanIp != null ? lanIp : "127.0.0.1") + ":" + port + "/p?t=" + token + "&u=";
        java.util.Set<String> allowed = allowedSegmentUrls.computeIfAbsent(token, k -> java.util.concurrent.ConcurrentHashMap.newKeySet());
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

    static String convertSrtToVtt(String srt) {
        String clean = srt.replace("\uFEFF", "").replace("\r\n", "\n");
        if (clean.trim().startsWith("WEBVTT")) {
            return clean;
        }
        return "WEBVTT\n\n" + SRT_TIME.matcher(clean).replaceAll("$1.$2");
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
        return ((hrs * 3600L) + (Long.parseLong(m) * 60L) + Long.parseLong(s)) * 1000L + Long.parseLong(ms);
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
