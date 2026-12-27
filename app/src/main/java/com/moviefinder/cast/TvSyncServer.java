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
    public static final String ROLE_TV = "TV";
    public static final String ROLE_PHONE = "PHONE";
    private static final String DISCOVER_REQ = "MF_TV_DISCOVER";
    private static final String DISCOVER_RESP_PREFIX = "MF_TV_HERE|";
    private static final String PEER_DISCOVER_PREFIX = "MF_PEER_DISCOVER|";
    private static final String PEER_RESP_PREFIX = "MF_PEER_HERE|";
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
    private final boolean isTvServer;
    private final String serverRole;
    private volatile ExecutorService executor;
    private volatile boolean running = false;
    private volatile String latestLibraryJson = "{}";
    private volatile ServerSocket serverSocket;
    private volatile DatagramSocket udpSocket;
    private WifiManager.MulticastLock serverMulticastLock;

    public TvSyncServer(Context context, SyncListener listener) {
        this(context, listener, true);
    }

    public TvSyncServer(Context context, SyncListener listener, boolean isTvServer) {
        this.appContext = context != null ? context.getApplicationContext() : null;
        this.listener = listener;
        this.isTvServer = isTvServer;
        this.serverRole = isTvServer ? ROLE_TV : ROLE_PHONE;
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
                    org.json.JSONObject existingRow = prog.optJSONObject(mKey);
                    long existingTs = existingRow != null ? existingRow.optLong("ts", 0L) : 0L;
                    if (existingRow != null && existingTs > ts) continue;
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
        if (executor == null || executor.isShutdown()) {
            executor = Executors.newCachedThreadPool();
        }
        setDiscoveryLockHeld(true);
        executor.execute(this::runHttpLoop);
        executor.execute(this::runUdpLoop);
    }

    /** Release MulticastLock when Phone is backgrounded to avoid battery drain, while keeping HTTP reachable. */
    public synchronized void setDiscoveryLockHeld(boolean hold) {
        if (!running || appContext == null) return;
        try {
            if (hold) {
                if (serverMulticastLock == null) {
                    WifiManager wm = (WifiManager) appContext.getSystemService(Context.WIFI_SERVICE);
                    if (wm != null) {
                        serverMulticastLock = wm.createMulticastLock("MovieFinder:TvSyncServer");
                        serverMulticastLock.setReferenceCounted(false);
                    }
                }
                if (serverMulticastLock != null && !serverMulticastLock.isHeld()) {
                    serverMulticastLock.acquire();
                }
            } else if (serverMulticastLock != null && serverMulticastLock.isHeld()) {
                serverMulticastLock.release();
            }
        } catch (Exception ignored) {}
    }

    public synchronized void stop() {
        running = false;
        ServerSocket ss = serverSocket;
        DatagramSocket us = udpSocket;
        serverSocket = null;
        udpSocket = null;
        try { if (ss != null) ss.close(); } catch (Exception ignored) {}
        try { if (us != null) us.close(); } catch (Exception ignored) {}
        if (serverMulticastLock != null && serverMulticastLock.isHeld()) {
            try { serverMulticastLock.release(); } catch (Exception ignored) {}
        }
        serverMulticastLock = null;
        if (executor != null) {
            executor.shutdownNow();
            executor = null;
        }
    }

    public static String getLanIpAddress() {
        String fallback = "";
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            while (ifaces != null && ifaces.hasMoreElements()) {
                NetworkInterface iface = ifaces.nextElement();
                if (!iface.isUp() || iface.isLoopback() || iface.isVirtual()) continue;
                String name = iface.getName() != null ? iface.getName().toLowerCase(Locale.ROOT) : "";
                boolean isVpnOrCell = name.startsWith("tun") || name.startsWith("tap")
                    || name.startsWith("ppp") || name.startsWith("rmnet")
                    || name.startsWith("ccmni") || name.contains("vpn");
                boolean isPreferred = name.startsWith("wlan") || name.startsWith("eth") || name.startsWith("ap");
                Enumeration<InetAddress> addrs = iface.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress addr = addrs.nextElement();
                    if (addr instanceof Inet4Address && addr.isSiteLocalAddress()) {
                        String ip = addr.getHostAddress();
                        if (isPreferred) return ip;
                        if (!isVpnOrCell && fallback.isEmpty()) fallback = ip;
                    }
                }
            }
        } catch (Exception ignored) {}
        return fallback;
    }

    public static boolean isPrivateLanHost(String hostPort) {
        if (hostPort == null) return false;
        String clean = hostPort.trim().replaceFirst("^https?://", "");
        int slash = clean.indexOf('/');
        if (slash >= 0) clean = clean.substring(0, slash);
        int colon = clean.indexOf(':');
        String host = colon >= 0 ? clean.substring(0, colon) : clean;
        if (!host.matches("^\\d{1,3}(\\.\\d{1,3}){3}$")) return false;
        String[] parts = host.split("\\.");
        try {
            int a = Integer.parseInt(parts[0]);
            int b = Integer.parseInt(parts[1]);
            int c = Integer.parseInt(parts[2]);
            int d = Integer.parseInt(parts[3]);
            if (a > 255 || b > 255 || c > 255 || d > 255) return false;
            return a == 10 || (a == 172 && b >= 16 && b <= 31) || (a == 192 && b == 168);
        } catch (Exception ignored) {
            return false;
        }
    }

    public String getDisplayAddress() {
        String ip = getLanIpAddress();
        return ip.isEmpty() ? "" : (ip + ":" + HTTP_PORT);
    }

    private static boolean isPrivateLanAddress(InetAddress addr) {
        return addr != null && (addr.isSiteLocalAddress() || addr.isLoopbackAddress());
    }

    private void runUdpLoop() {
        while (running) {
            DatagramSocket sock = null;
            try {
                sock = new DatagramSocket(null);
                sock.setReuseAddress(true);
                sock.bind(new InetSocketAddress(UDP_PORT));
                sock.setBroadcast(true);
                udpSocket = sock;
                byte[] buf = new byte[256];
                while (running && !sock.isClosed()) {
                    try {
                        DatagramPacket pkt = new DatagramPacket(buf, buf.length);
                        sock.receive(pkt);
                        if (!isPrivateLanAddress(pkt.getAddress())) continue;
                        String msg = new String(pkt.getData(), 0, pkt.getLength(), StandardCharsets.UTF_8).trim();
                        String model = Build.MODEL != null ? Build.MODEL.replace("|", " ") : (isTvServer ? "Google TV" : "Phone");
                        if (isTvServer && DISCOVER_REQ.equals(msg)) {
                            String reply = DISCOVER_RESP_PREFIX + model + "|" + HTTP_PORT;
                            byte[] out = reply.getBytes(StandardCharsets.UTF_8);
                            DatagramPacket resp = new DatagramPacket(out, out.length, pkt.getAddress(), pkt.getPort());
                            sock.send(resp);
                        } else if ((PEER_DISCOVER_PREFIX + serverRole).equals(msg)) {
                            String reply = PEER_RESP_PREFIX + serverRole + "|" + model + "|" + HTTP_PORT;
                            byte[] out = reply.getBytes(StandardCharsets.UTF_8);
                            DatagramPacket resp = new DatagramPacket(out, out.length, pkt.getAddress(), pkt.getPort());
                            sock.send(resp);
                        }
                    } catch (Exception pktErr) {
                        if (!running || sock.isClosed()) break;
                        Log.w(TAG, "UDP packet error: " + pktErr.getMessage());
                    }
                }
            } catch (Exception e) {
                if (running) Log.w(TAG, "UDP discovery bind/loop error, retrying: " + e.getMessage());
            } finally {
                if (sock != null) {
                    try { sock.close(); } catch (Exception ignored) {}
                    if (udpSocket == sock) udpSocket = null;
                }
            }
            if (running) {
                try { Thread.sleep(1500L); } catch (InterruptedException ie) { break; }
            }
        }
    }

    private void runHttpLoop() {
        while (running) {
            ServerSocket ss = null;
            try {
                ss = new ServerSocket();
                ss.setReuseAddress(true);
                ss.bind(new InetSocketAddress(HTTP_PORT));
                serverSocket = ss;
                while (running && !ss.isClosed()) {
                    Socket client = null;
                    try {
                        client = ss.accept();
                        ExecutorService exec = executor;
                        if (exec == null || exec.isShutdown()) {
                            try { client.close(); } catch (Exception ignored) {}
                            break;
                        }
                        final Socket accepted = client;
                        exec.execute(() -> handleClient(accepted));
                    } catch (Exception acceptErr) {
                        if (client != null) {
                            try { client.close(); } catch (Exception ignored) {}
                        }
                        if (!running || ss.isClosed()) break;
                        Log.w(TAG, "HTTP accept error: " + acceptErr.getMessage());
                    }
                }
            } catch (Exception e) {
                if (running) Log.w(TAG, "HTTP sync server bind/loop error, retrying: " + e.getMessage());
            } finally {
                if (ss != null) {
                    try { ss.close(); } catch (Exception ignored) {}
                    if (serverSocket == ss) serverSocket = null;
                }
            }
            if (running) {
                try { Thread.sleep(1500L); } catch (InterruptedException ie) { break; }
            }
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
            String remoteIp = s.getInetAddress() != null ? s.getInetAddress().getHostAddress() : "";
            String peerRole = isTvServer ? ROLE_PHONE : ROLE_TV;
            if ("GET".equals(method) && "/ping".equals(path)) {
                String model = Build.MODEL != null ? Build.MODEL.replace("|", " ") : (isTvServer ? "Google TV" : "Phone");
                writeResponse(s.getOutputStream(), 200, "text/plain", "OK|" + serverRole + "|" + model);
                return;
            }
            if ("GET".equals(method) && "/library".equals(path)) {
                if (!remoteIp.isEmpty() && !"127.0.0.1".equals(remoteIp)) {
                    saveLastPeerIfUnknownName(appContext, peerRole, remoteIp, isTvServer ? "Phone" : "Google TV");
                }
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
            if (!remoteIp.isEmpty() && !"127.0.0.1".equals(remoteIp)) {
                saveLastPeerIfUnknownName(appContext, peerRole, remoteIp, isTvServer ? "Phone" : "Google TV");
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

    private static String hostKeyForRole(String role) {
        return ROLE_PHONE.equals(role) ? "last_phone_host" : KEY_LAST_HOST;
    }

    private static String nameKeyForRole(String role) {
        return ROLE_PHONE.equals(role) ? "last_phone_name" : KEY_LAST_NAME;
    }

    private static void saveLastPeerIfUnknownName(Context ctx, String role, String host, String fallbackName) {
        if (ctx == null || host == null || host.isEmpty()) return;
        try {
            SharedPreferences sp = ctx.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String prevHost = sp.getString(hostKeyForRole(role), "");
            String prevName = sp.getString(nameKeyForRole(role), "");
            String keepName = (host.equals(prevHost) && prevName != null && !prevName.isEmpty()) ? prevName : fallbackName;
            saveLastPeer(ctx, role, host, keepName);
        } catch (Exception ignored) {}
    }

    private static void saveLastPeer(Context ctx, String role, String host, String name) {
        if (ctx == null || host == null || host.isEmpty()) return;
        try {
            ctx.getApplicationContext()
                .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putString(hostKeyForRole(role), host)
                .putString(nameKeyForRole(role), (name != null && !name.isEmpty()) ? name : (ROLE_PHONE.equals(role) ? "Phone" : "Google TV"))
                .apply();
        } catch (Exception ignored) {}
    }

    private static String pingPeerHost(String host, int port, String expectedRole, int connectTimeoutMs) {
        if (host == null || host.isEmpty()) return null;
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL("http://" + host + ":" + port + "/ping").openConnection();
            conn.setConnectTimeout(connectTimeoutMs);
            conn.setReadTimeout(connectTimeoutMs);
            if (conn.getResponseCode() == 200) {
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                try (InputStream is = conn.getInputStream()) {
                    byte[] buf = new byte[256];
                    int total = 0;
                    while (total < buf.length) {
                        int n = is.read(buf, total, buf.length - total);
                        if (n <= 0) break;
                        total += n;
                    }
                    if (total > 0) baos.write(buf, 0, total);
                }
                String body = baos.toString(StandardCharsets.UTF_8.name()).trim();
                if ("OK".equals(body)) {
                    return ROLE_TV.equals(expectedRole) ? "Google TV" : null;
                }
                if (body.startsWith("OK|")) {
                    String[] p = body.split("\\|");
                    String gotRole = p.length >= 2 ? p[1].trim() : "";
                    if (expectedRole.equals(gotRole)) {
                        return (p.length >= 3 && !p[2].trim().isEmpty())
                            ? p[2].trim()
                            : (ROLE_PHONE.equals(expectedRole) ? "Phone" : "Google TV");
                    }
                }
            }
        } catch (Exception ignored) {
        } finally {
            if (conn != null) conn.disconnect();
        }
        return null;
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

    private static DiscoveredTv scanLanForPeer(String targetRole) {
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
                    if (found.get() == null) {
                        String peerName = pingPeerHost(candidate, HTTP_PORT, targetRole, 600);
                        if (peerName != null) {
                            found.compareAndSet(null, new DiscoveredTv(candidate, HTTP_PORT, peerName));
                        }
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

    private static DiscoveredTv discoverPeer(Context ctx, String targetRole, String manualHost, int timeoutMs) {
        String targetHost = manualHost == null ? "" : manualHost.trim();
        String peerName = ROLE_PHONE.equals(targetRole) ? "Phone" : "Google TV";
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
            if (targetHost.isEmpty() || !isPrivateLanHost(targetHost)) return null;
            DiscoveredTv manual = new DiscoveredTv(targetHost, targetPort, peerName);
            saveLastPeer(ctx, targetRole, manual.host, manual.name);
            return manual;
        }

        // 1. Fast path: try last known peer IP first (instant if peer app is open, bypasses multicast drops)
        if (ctx != null) {
            try {
                SharedPreferences sp = ctx.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                String lastHost = sp.getString(hostKeyForRole(targetRole), "");
                if (lastHost != null && !lastHost.isEmpty()) {
                    String liveName = pingPeerHost(lastHost, HTTP_PORT, targetRole, 550);
                    if (liveName != null) {
                        saveLastPeer(ctx, targetRole, lastHost, liveName);
                        return new DiscoveredTv(lastHost, HTTP_PORT, liveName);
                    }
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
            byte[] peerReq = (PEER_DISCOVER_PREFIX + targetRole).getBytes(StandardCharsets.UTF_8);
            byte[] legacyReq = ROLE_TV.equals(targetRole) ? DISCOVER_REQ.getBytes(StandardCharsets.UTF_8) : null;
            List<InetAddress> targets = getBroadcastAddresses();
            for (int wave = 0; wave < 2; wave++) {
                for (InetAddress addr : targets) {
                    try { sock.send(new DatagramPacket(peerReq, peerReq.length, addr, UDP_PORT)); } catch (Exception ignored) {}
                    if (legacyReq != null) {
                        try { sock.send(new DatagramPacket(legacyReq, legacyReq.length, addr, UDP_PORT)); } catch (Exception ignored) {}
                    }
                }
                if (wave == 0) {
                    try { Thread.sleep(180L); } catch (InterruptedException ignored) {}
                }
            }

            byte[] buf = new byte[256];
            long udpDeadline = System.currentTimeMillis() + Math.min(timeoutMs, 1200);
            while (System.currentTimeMillis() < udpDeadline) {
                int rem = (int) Math.max(80, udpDeadline - System.currentTimeMillis());
                sock.setSoTimeout(rem);
                DatagramPacket resp = new DatagramPacket(buf, buf.length);
                sock.receive(resp);
                String reply = new String(resp.getData(), 0, resp.getLength(), StandardCharsets.UTF_8).trim();
                if (reply.startsWith(PEER_RESP_PREFIX)) {
                    String[] parts = reply.substring(PEER_RESP_PREFIX.length()).split("\\|");
                    String gotRole = parts.length >= 1 ? parts[0].trim() : "";
                    if (!targetRole.equals(gotRole)) continue;
                    if (parts.length >= 2 && !parts[1].isEmpty()) peerName = parts[1];
                    if (parts.length >= 3) {
                        try { targetPort = Integer.parseInt(parts[2]); } catch (Exception ignored) {}
                    }
                    if (targetPort < 1 || targetPort > 65535 || !isPrivateLanHost(resp.getAddress().getHostAddress())) {
                        continue;
                    }
                    DiscoveredTv found = new DiscoveredTv(resp.getAddress().getHostAddress(), targetPort, peerName);
                    saveLastPeer(ctx, targetRole, found.host, found.name);
                    return found;
                } else if (ROLE_TV.equals(targetRole) && reply.startsWith(DISCOVER_RESP_PREFIX)) {
                    String[] parts = reply.substring(DISCOVER_RESP_PREFIX.length()).split("\\|");
                    if (parts.length >= 1 && !parts[0].isEmpty()) peerName = parts[0];
                    if (parts.length >= 2) {
                        try { targetPort = Integer.parseInt(parts[1]); } catch (Exception ignored) {}
                    }
                    if (targetPort < 1 || targetPort > 65535 || !isPrivateLanHost(resp.getAddress().getHostAddress())) {
                        continue;
                    }
                    DiscoveredTv found = new DiscoveredTv(resp.getAddress().getHostAddress(), targetPort, peerName);
                    saveLastPeer(ctx, targetRole, found.host, found.name);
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
        DiscoveredTv scanned = scanLanForPeer(targetRole);
        if (scanned != null) {
            saveLastPeer(ctx, targetRole, scanned.host, scanned.name);
            return scanned;
        }
        return null;
    }

    private static DiscoveredTv discoverTv(Context ctx, String manualHost, int timeoutMs) {
        return discoverPeer(ctx, ROLE_TV, manualHost, timeoutMs);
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
                        if (total > MAX_PAYLOAD_BYTES) return null;
                        out.write(buf, 0, n);
                    }
                }
                return out.toString(StandardCharsets.UTF_8.name());
            }
        } catch (Exception ignored) {
        } finally {
            if (conn != null) conn.disconnect();
        }
        return null;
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

    /** Symmetric two-way LAN sync: Phone <-> Google TV (no PC or cloud needed). */
    public static void twoWaySyncWithPeer(
        Context ctx, boolean isTvCaller, String localBackupJson, String manualHost, int discoverTimeoutMs, TwoWaySyncCallback cb
    ) {
        if (localBackupJson == null || localBackupJson.isEmpty()) {
            cb.onResult(false, "", "", "Nothing to sync");
            return;
        }
        String targetRole = isTvCaller ? ROLE_PHONE : ROLE_TV;
        DiscoveredTv peer = discoverPeer(ctx, targetRole, manualHost, discoverTimeoutMs);
        if (peer == null) {
            String msg = isTvCaller
                ? "Phone app not found on Wi-Fi."
                : "Movie Finder TV not found on Wi-Fi. Open Movie Finder on your Google TV first.";
            cb.onResult(false, "", "", msg);
            return;
        }
        String base = "http://" + peer.host + ":" + peer.port;
        String peerLib = httpGet(base + "/library");
        try {
            int code = httpPostJson(base + "/sync", localBackupJson);
            if (code >= 200 && code < 300) {
                if (peerLib == null) {
                    cb.onResult(false, peer.name, "", "Could not read peer library");
                } else {
                    cb.onResult(true, peer.name, peerLib, "");
                }
            } else {
                cb.onResult(false, peer.name, "", "Sync rejected (HTTP " + code + ")");
            }
        } catch (Exception e) {
            cb.onResult(false, peer.name, "", "Could not reach peer: " + e.getMessage());
        }
    }

    /** Phone-side two-way sync: pulls TV's library AND pushes phone's library to TV. */
    public static void twoWaySyncWithTv(Context ctx, String phoneBackupJson, String manualHost, int discoverTimeoutMs, TwoWaySyncCallback cb) {
        twoWaySyncWithPeer(ctx, false, phoneBackupJson, manualHost, discoverTimeoutMs, cb);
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
