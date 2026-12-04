package com.moviefinder.cast;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.util.Log;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicReference;

/**
 * LAN-only sync & handoff server for Google TV + auto-discovery client for Phone.
 * Endpoints on Google TV (TCP 48291, LAN private IPs only):
 *  - GET  /ping    -> "OK"
 *  - GET  /library -> returns TV's latest library backup JSON (for two-way sync to phone/MOVIES.md)
 *  - POST /sync    -> merges phone's library backup JSON into TV
 *  - POST /open    -> opens & plays a movie natively on the TV app (no casting/relay needed)
 */
public final class TvSyncServer {
    private static final String TAG = "TvSyncServer";
    public static final int HTTP_PORT = 48291;
    public static final int UDP_PORT = 48292;
    private static final String DISCOVER_REQ = "MF_TV_DISCOVER";
    private static final String DISCOVER_RESP_PREFIX = "MF_TV_HERE|";
    private static final int MAX_PAYLOAD_BYTES = 5 * 1024 * 1024;

    public interface SyncListener {
        void onSyncPayload(String jsonPayload);
        void onOpenMovie(String movieJson);
        void onSearchQuery(String queryText);
    }

    public interface PushCallback {
        void onResult(boolean ok, String message);
    }

    public interface TwoWaySyncCallback {
        void onResult(boolean ok, String tvName, String tvLibraryJson, String errorMessage);
    }

    private static final class DiscoveredTv {
        final String host;
        final int port;
        final String name;
        DiscoveredTv(String host, int port, String name) {
            this.host = host;
            this.port = port;
            this.name = name;
        }
    }

    private final Context appContext;
    private final SyncListener listener;
    private final ExecutorService executor = Executors.newCachedThreadPool();
    private volatile boolean running = false;
    private volatile String latestLibraryJson = "{}";
    private ServerSocket serverSocket;
    private DatagramSocket udpSocket;
    private WifiManager.MulticastLock serverMulticastLock;

    public TvSyncServer(Context context, SyncListener listener) {
        this.appContext = context != null ? context.getApplicationContext() : null;
        this.listener = listener;
    }

    public void setLatestLibraryJson(String json) {
        if (json != null && !json.isEmpty()) {
            this.latestLibraryJson = json;
        }
    }

    private String enrichLibraryWithLiveProgress(String baseJson) {
        if (appContext == null) return baseJson != null ? baseJson : "{}";
        try {
            org.json.JSONObject root = new org.json.JSONObject(
                (baseJson == null || baseJson.trim().isEmpty()) ? "{}" : baseJson
            );
            org.json.JSONObject prog = root.optJSONObject("playbackProgress");
            if (prog == null) prog = new org.json.JSONObject();
            SharedPreferences sp = appContext.getSharedPreferences(
                PhonePlayerActivity.PREFS_PROGRESS, Context.MODE_PRIVATE
            );
            java.util.Map<String, ?> all = sp.getAll();
            for (java.util.Map.Entry<String, ?> e : all.entrySet()) {
                String k = e.getKey();
                if (k != null && k.startsWith("pos_") && e.getValue() instanceof Number) {
                    String mKey = k.substring(4);
                    long pos = ((Number) e.getValue()).longValue();
                    Object durObj = all.get("dur_" + mKey);
                    long dur = durObj instanceof Number ? ((Number) durObj).longValue() : 0L;
                    Object tsObj = all.get("ts_" + mKey);
                    long ts = tsObj instanceof Number ? ((Number) tsObj).longValue() : 0L;
                    org.json.JSONObject row = new org.json.JSONObject();
                    row.put("pos", pos);
                    row.put("dur", dur);
                    row.put("ts", ts);
                    prog.put(mKey, row);
                }
            }
            root.put("playbackProgress", prog);
            return root.toString();
        } catch (Exception ignored) {
            return baseJson != null ? baseJson : "{}";
        }
    }

    public synchronized void start() {
        if (running) return;
        running = true;
        if (appContext != null) {
            try {
                WifiManager wm = (WifiManager) appContext.getSystemService(Context.WIFI_SERVICE);
                if (wm != null) {
                    serverMulticastLock = wm.createMulticastLock("MovieFinder:TvSyncServer");
                    serverMulticastLock.setReferenceCounted(false);
                    serverMulticastLock.acquire();
                }
            } catch (Exception ignored) {}
        }
        executor.execute(this::runHttpLoop);
        executor.execute(this::runUdpLoop);
    }

    public synchronized void stop() {
        running = false;
        try { if (serverSocket != null) serverSocket.close(); } catch (Exception ignored) {}
        try { if (udpSocket != null) udpSocket.close(); } catch (Exception ignored) {}
        serverSocket = null;
        udpSocket = null;
        if (serverMulticastLock != null && serverMulticastLock.isHeld()) {
            try { serverMulticastLock.release(); } catch (Exception ignored) {}
        }
        serverMulticastLock = null;
        executor.shutdownNow();
    }

    public static String getLanIpAddress() {
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            while (ifaces != null && ifaces.hasMoreElements()) {
                NetworkInterface iface = ifaces.nextElement();
                if (!iface.isUp() || iface.isLoopback() || iface.isVirtual()) continue;
                Enumeration<InetAddress> addrs = iface.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress addr = addrs.nextElement();
                    if (addr instanceof Inet4Address && addr.isSiteLocalAddress()) {
                        return addr.getHostAddress();
                    }
                }
            }
        } catch (Exception ignored) {}
        return "";
    }

    public String getDisplayAddress() {
        String ip = getLanIpAddress();
        return ip.isEmpty() ? "" : (ip + ":" + HTTP_PORT);
    }

    private static boolean isPrivateLanAddress(InetAddress addr) {
        return addr != null && (addr.isSiteLocalAddress() || addr.isLoopbackAddress());
    }

    private void runUdpLoop() {
        try {
            udpSocket = new DatagramSocket(null);
            udpSocket.setReuseAddress(true);
            udpSocket.bind(new InetSocketAddress(UDP_PORT));
            udpSocket.setBroadcast(true);
            byte[] buf = new byte[256];
            while (running && udpSocket != null && !udpSocket.isClosed()) {
                DatagramPacket pkt = new DatagramPacket(buf, buf.length);
                udpSocket.receive(pkt);
                if (!isPrivateLanAddress(pkt.getAddress())) continue;
                String msg = new String(pkt.getData(), 0, pkt.getLength(), StandardCharsets.UTF_8).trim();
                if (DISCOVER_REQ.equals(msg)) {
                    String model = Build.MODEL != null ? Build.MODEL.replace("|", " ") : "Google TV";
                    String reply = DISCOVER_RESP_PREFIX + model + "|" + HTTP_PORT;
                    byte[] out = reply.getBytes(StandardCharsets.UTF_8);
                    DatagramPacket resp = new DatagramPacket(out, out.length, pkt.getAddress(), pkt.getPort());
                    udpSocket.send(resp);
                }
            }
        } catch (Exception e) {
            if (running) Log.w(TAG, "UDP discovery stopped: " + e.getMessage());
        }
    }

    private void runHttpLoop() {
        try {
            serverSocket = new ServerSocket();
            serverSocket.setReuseAddress(true);
            serverSocket.bind(new InetSocketAddress(HTTP_PORT));
            while (running && serverSocket != null && !serverSocket.isClosed()) {
                Socket client = serverSocket.accept();
                try {
                    executor.execute(() -> handleClient(client));
                } catch (java.util.concurrent.RejectedExecutionException rex) {
                    try { client.close(); } catch (Exception ignored) {}
                }
            }
        } catch (Exception e) {
            if (running) Log.w(TAG, "HTTP sync server stopped: " + e.getMessage());
        }
    }

    private void handleClient(Socket client) {
        try (Socket s = client) {
            s.setSoTimeout(10_000);
            if (!isPrivateLanAddress(s.getInetAddress())) {
                writeResponse(s.getOutputStream(), 403, "text/plain", "Forbidden");
                return;
            }
            BufferedInputStream in = new BufferedInputStream(s.getInputStream());
            String reqLine = readLine(in);
            if (reqLine == null || reqLine.isEmpty()) return;
            String[] parts = reqLine.split(" ");
            if (parts.length < 2) {
                writeResponse(s.getOutputStream(), 400, "text/plain", "Bad Request");
                return;
            }
            String method = parts[0].toUpperCase(Locale.ROOT);
            String path = parts[1];
            int contentLength = 0;
            String line;
            while ((line = readLine(in)) != null && !line.isEmpty()) {
                int idx = line.indexOf(':');
                if (idx > 0) {
                    String k = line.substring(0, idx).trim().toLowerCase(Locale.ROOT);
                    String v = line.substring(idx + 1).trim();
                    if ("content-length".equals(k)) {
                        try { contentLength = Integer.parseInt(v); } catch (Exception ignored) {}
                    }
                }
            }
            if ("GET".equals(method) && "/ping".equals(path)) {
                writeResponse(s.getOutputStream(), 200, "text/plain", "OK");
                return;
            }
            if ("GET".equals(method) && "/library".equals(path)) {
                writeResponse(s.getOutputStream(), 200, "application/json", enrichLibraryWithLiveProgress(latestLibraryJson));
                return;
            }
            if (!"POST".equals(method) || (!"/sync".equals(path) && !"/open".equals(path) && !"/search".equals(path))) {
                writeResponse(s.getOutputStream(), 404, "text/plain", "Not Found");
                return;
            }
            if (contentLength <= 0 || contentLength > MAX_PAYLOAD_BYTES) {
                writeResponse(s.getOutputStream(), 413, "text/plain", "Invalid payload size");
                return;
            }
            byte[] body = new byte[contentLength];
            int offset = 0;
            while (offset < contentLength) {
                int n = in.read(body, offset, contentLength - offset);
                if (n < 0) break;
                offset += n;
            }
            if (offset != contentLength) {
                writeResponse(s.getOutputStream(), 400, "text/plain", "Incomplete body");
                return;
            }
            String json = new String(body, StandardCharsets.UTF_8);
            if (listener != null) {
                if ("/open".equals(path)) listener.onOpenMovie(json);
                else if ("/search".equals(path)) listener.onSearchQuery(json);
                else listener.onSyncPayload(json);
            }
            writeResponse(s.getOutputStream(), 200, "text/plain", "OK");
        } catch (Exception e) {
            Log.w(TAG, "Client sync error: " + e.getMessage());
        }
    }

    private static String readLine(InputStream in) throws Exception {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        int b;
        while ((b = in.read()) != -1) {
            if (b == '\n') break;
            if (b != '\r') buf.write(b);
            if (buf.size() > 8192) break;
        }
        if (b == -1 && buf.size() == 0) return null;
        return buf.toString(StandardCharsets.UTF_8.name());
    }

    private static void writeResponse(OutputStream out, int code, String contentType, String body) throws Exception {
        byte[] b = (body == null ? "" : body).getBytes(StandardCharsets.UTF_8);
        String header = "HTTP/1.1 " + code + " OK\r\n"
            + "Content-Type: " + contentType + "; charset=utf-8\r\n"
            + "Content-Length: " + b.length + "\r\n"
            + "Connection: close\r\n\r\n";
        out.write(header.getBytes(StandardCharsets.US_ASCII));
        out.write(b);
        out.flush();
    }

    private static final String PREFS_NAME = "mf_tv_sync_prefs";
    private static final String KEY_LAST_HOST = "last_tv_host";
    private static final String KEY_LAST_NAME = "last_tv_name";

    private static void saveLastTv(Context ctx, DiscoveredTv tv) {
        if (ctx == null || tv == null || tv.host == null || tv.host.isEmpty()) return;
        try {
            ctx.getApplicationContext()
                .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putString(KEY_LAST_HOST, tv.host)
                .putString(KEY_LAST_NAME, tv.name != null ? tv.name : "Google TV")
                .apply();
        } catch (Exception ignored) {}
    }

    private static boolean pingTvHost(String host, int port, int connectTimeoutMs) {
        if (host == null || host.isEmpty()) return false;
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL("http://" + host + ":" + port + "/ping").openConnection();
            conn.setConnectTimeout(connectTimeoutMs);
            conn.setReadTimeout(connectTimeoutMs);
            if (conn.getResponseCode() == 200) {
                return true;
            }
        } catch (Exception ignored) {
        } finally {
            if (conn != null) conn.disconnect();
        }
        return false;
    }

    private static List<InetAddress> getBroadcastAddresses() {
        List<InetAddress> out = new ArrayList<>();
        try {
            out.add(InetAddress.getByName("255.255.255.255"));
        } catch (Exception ignored) {}
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            while (ifaces != null && ifaces.hasMoreElements()) {
                NetworkInterface iface = ifaces.nextElement();
                if (!iface.isUp() || iface.isLoopback() || iface.isVirtual()) continue;
                for (InterfaceAddress ia : iface.getInterfaceAddresses()) {
                    InetAddress bcast = ia.getBroadcast();
                    if (bcast != null && !out.contains(bcast)) {
                        out.add(bcast);
                    }
                }
            }
        } catch (Exception ignored) {}
        return out;
    }

    private static DiscoveredTv scanLanForTv() {
        String myIp = getLanIpAddress();
        if (myIp == null || myIp.isEmpty()) return null;
        int lastDot = myIp.lastIndexOf('.');
        if (lastDot <= 0) return null;
        final String prefix = myIp.substring(0, lastDot + 1);
        final AtomicReference<DiscoveredTv> found = new AtomicReference<>(null);
        ExecutorService pool = Executors.newFixedThreadPool(64);
        List<Future<?>> tasks = new ArrayList<>();
        try {
            for (int i = 1; i <= 254; i++) {
                final String candidate = prefix + i;
                if (candidate.equals(myIp)) continue;
                tasks.add(pool.submit(() -> {
                    if (found.get() != null) return;
                    try (Socket s = new Socket()) {
                        s.connect(new InetSocketAddress(candidate, HTTP_PORT), 240);
                    } catch (Exception ignored) {
                        return;
                    }
                    if (found.get() == null && pingTvHost(candidate, HTTP_PORT, 600)) {
                        found.compareAndSet(null, new DiscoveredTv(candidate, HTTP_PORT, "Google TV"));
                    }
                }));
            }
            long deadline = System.currentTimeMillis() + 3000L;
            for (Future<?> f : tasks) {
                if (found.get() != null) break;
                long rem = deadline - System.currentTimeMillis();
                if (rem <= 0) break;
                try { f.get(rem, java.util.concurrent.TimeUnit.MILLISECONDS); } catch (Exception ignored) {}
            }
        } finally {
            pool.shutdownNow();
        }
        return found.get();
    }

    private static DiscoveredTv discoverTv(Context ctx, String manualHost, int timeoutMs) {
        String targetHost = manualHost == null ? "" : manualHost.trim();
        String tvName = "Google TV";
        int targetPort = HTTP_PORT;

        if (!targetHost.isEmpty()) {
            targetHost = targetHost.replace("http://", "").replace("https://", "");
            int slash = targetHost.indexOf('/');
            if (slash > 0) targetHost = targetHost.substring(0, slash);
            int colon = targetHost.indexOf(':');
            if (colon > 0) {
                try { targetPort = Integer.parseInt(targetHost.substring(colon + 1)); } catch (Exception ignored) {}
                targetHost = targetHost.substring(0, colon);
            }
            if (targetHost.isEmpty()) return null;
            DiscoveredTv manual = new DiscoveredTv(targetHost, targetPort, tvName);
            saveLastTv(ctx, manual);
            return manual;
        }

        // 1. Fast path: try last known TV IP first (instant if TV is open, bypasses UDP broadcast drops)
        if (ctx != null) {
            try {
                SharedPreferences sp = ctx.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                String lastHost = sp.getString(KEY_LAST_HOST, "");
                String lastName = sp.getString(KEY_LAST_NAME, "Google TV");
                if (lastHost != null && !lastHost.isEmpty() && pingTvHost(lastHost, HTTP_PORT, 550)) {
                    return new DiscoveredTv(lastHost, HTTP_PORT, lastName);
                }
            } catch (Exception ignored) {}
        }

        // 2. UDP discovery across both 255.255.255.255 and Wi-Fi subnet broadcast
        WifiManager.MulticastLock lock = null;
        DatagramSocket sock = null;
        try {
            WifiManager wm = ctx != null ? (WifiManager) ctx.getApplicationContext().getSystemService(Context.WIFI_SERVICE) : null;
            if (wm != null) {
                lock = wm.createMulticastLock("MovieFinder:TvSync");
                lock.setReferenceCounted(false);
                lock.acquire();
            }
            sock = new DatagramSocket();
            sock.setBroadcast(true);
            sock.setSoTimeout(Math.min(timeoutMs, 1100));
            byte[] req = DISCOVER_REQ.getBytes(StandardCharsets.UTF_8);
            List<InetAddress> targets = getBroadcastAddresses();
            for (InetAddress addr : targets) {
                try { sock.send(new DatagramPacket(req, req.length, addr, UDP_PORT)); } catch (Exception ignored) {}
            }
            try { Thread.sleep(200L); } catch (InterruptedException ignored) {}
            for (InetAddress addr : targets) {
                try { sock.send(new DatagramPacket(req, req.length, addr, UDP_PORT)); } catch (Exception ignored) {}
            }

            byte[] buf = new byte[256];
            long udpDeadline = System.currentTimeMillis() + Math.min(timeoutMs, 1200);
            while (System.currentTimeMillis() < udpDeadline) {
                int rem = (int) Math.max(80, udpDeadline - System.currentTimeMillis());
                sock.setSoTimeout(rem);
                DatagramPacket resp = new DatagramPacket(buf, buf.length);
                sock.receive(resp);
                String reply = new String(resp.getData(), 0, resp.getLength(), StandardCharsets.UTF_8).trim();
                if (reply.startsWith(DISCOVER_RESP_PREFIX)) {
                    String[] parts = reply.substring(DISCOVER_RESP_PREFIX.length()).split("\\|");
                    if (parts.length >= 1 && !parts[0].isEmpty()) tvName = parts[0];
                    if (parts.length >= 2) {
                        try { targetPort = Integer.parseInt(parts[1]); } catch (Exception ignored) {}
                    }
                    DiscoveredTv found = new DiscoveredTv(resp.getAddress().getHostAddress(), targetPort, tvName);
                    saveLastTv(ctx, found);
                    return found;
                }
            }
        } catch (Exception ignored) {
        } finally {
            if (sock != null) sock.close();
            if (lock != null && lock.isHeld()) {
                try { lock.release(); } catch (Exception ignored) {}
            }
        }

        // 3. Fallback: fast parallel /24 LAN TCP probe on port 48291 (works even when router blocks UDP broadcast!)
        DiscoveredTv scanned = scanLanForTv();
        if (scanned != null) {
            saveLastTv(ctx, scanned);
            return scanned;
        }
        return null;
    }

    private static String httpGet(String urlStr) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(urlStr).openConnection();
            conn.setConnectTimeout(4000);
            conn.setReadTimeout(8000);
            if (conn.getResponseCode() >= 200 && conn.getResponseCode() < 300) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                try (InputStream is = conn.getInputStream()) {
                    byte[] buf = new byte[8192];
                    int n;
                    int total = 0;
                    while ((n = is.read(buf)) != -1) {
                        total += n;
                        if (total > MAX_PAYLOAD_BYTES) break;
                        out.write(buf, 0, n);
                    }
                }
                return out.toString(StandardCharsets.UTF_8.name());
            }
        } catch (Exception ignored) {
        } finally {
            if (conn != null) conn.disconnect();
        }
        return "";
    }

    private static int httpPostJson(String urlStr, String json) throws Exception {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(urlStr).openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(5000);
            conn.setReadTimeout(10_000);
            conn.setDoOutput(true);
            byte[] payload = json.getBytes(StandardCharsets.UTF_8);
            conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            conn.setFixedLengthStreamingMode(payload.length);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(payload);
                os.flush();
            }
            return conn.getResponseCode();
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    /** Phone-side two-way sync: pulls TV's library AND pushes phone's library to TV. */
    public static void twoWaySyncWithTv(Context ctx, String phoneBackupJson, String manualHost, int discoverTimeoutMs, TwoWaySyncCallback cb) {
        if (phoneBackupJson == null || phoneBackupJson.isEmpty()) {
            cb.onResult(false, "", "", "Nothing to sync");
            return;
        }
        DiscoveredTv tv = discoverTv(ctx, manualHost, discoverTimeoutMs);
        if (tv == null) {
            cb.onResult(false, "", "", "Movie Finder TV not found on Wi-Fi. Open Movie Finder on your Google TV first.");
            return;
        }
        String base = "http://" + tv.host + ":" + tv.port;
        String tvLib = httpGet(base + "/library");
        try {
            int code = httpPostJson(base + "/sync", phoneBackupJson);
            if (code >= 200 && code < 300) {
                cb.onResult(true, tv.name, tvLib, "");
            } else {
                cb.onResult(false, tv.name, "", "TV rejected sync (HTTP " + code + ")");
            }
        } catch (Exception e) {
            cb.onResult(false, tv.name, "", "Could not reach TV: " + e.getMessage());
        }
    }

    /** Phone-side handoff: opens and plays a movie natively on Movie Finder Google TV app. */
    public static void openMovieOnTv(Context ctx, String movieJson, PushCallback cb) {
        if (movieJson == null || movieJson.isEmpty()) {
            cb.onResult(false, "No movie selected");
            return;
        }
        DiscoveredTv tv = discoverTv(ctx, "", 2200);
        if (tv == null) {
            cb.onResult(false, "Movie Finder TV not found on Wi-Fi. Open Movie Finder on your Google TV first.");
            return;
        }
        try {
            int code = httpPostJson("http://" + tv.host + ":" + tv.port + "/open", movieJson);
            if (code >= 200 && code < 300) {
                cb.onResult(true, "Opening on " + tv.name);
            } else {
                cb.onResult(false, "TV could not open movie (HTTP " + code + ")");
            }
        } catch (Exception e) {
            cb.onResult(false, "Could not reach TV: " + e.getMessage());
        }
    }

    /** Phone-side helper: sends a search query typed on the phone straight to the TV app. */
    public static void sendSearchToTv(Context ctx, String query, PushCallback cb) {
        String q = query == null ? "" : query.trim();
        if (q.isEmpty()) {
            cb.onResult(false, "Type a movie name first");
            return;
        }
        DiscoveredTv tv = discoverTv(ctx, "", 2200);
        if (tv == null) {
            cb.onResult(false, "Movie Finder TV not found on Wi-Fi. Open Movie Finder on your Google TV first.");
            return;
        }
        try {
            int code = httpPostJson("http://" + tv.host + ":" + tv.port + "/search", q);
            if (code >= 200 && code < 300) {
                cb.onResult(true, "Searching on " + tv.name);
            } else {
                cb.onResult(false, "TV could not search (HTTP " + code + ")");
            }
        } catch (Exception e) {
            cb.onResult(false, "Could not reach TV: " + e.getMessage());
        }
    }
}
