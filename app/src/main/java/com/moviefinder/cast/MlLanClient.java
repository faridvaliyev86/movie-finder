package com.moviefinder.cast;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.wifi.WifiManager;
import android.util.Log;

import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Optional LAN-only client that discovers and pulls fresh personalized ML recommendations
 * from the user's own PC running ml/watch_and_serve.py (TCP 48293, UDP 48294).
 * Never runs unless the user explicitly enables ML sync in Settings.
 */
public final class MlLanClient {
    private static final String TAG = "MlLanClient";
    public static final int HTTP_PORT = 48293;
    public static final int UDP_PORT = 48294;
    private static final String DISCOVER_REQ = "MF_ML_DISCOVER";
    private static final String DISCOVER_RESP_PREFIX = "MF_ML_HERE|";
    private static final String PREFS = "mf_ml_sync";
    private static final String KEY_HOST = "ml_host";
    private static final String KEY_PC_NAME = "ml_pc_name";
    private static final int MAX_BYTES = 4 * 1024 * 1024;

    private MlLanClient() {}

    public static final class ServerInfo {
        public final String host;
        public final int port;
        public final String pcName;

        ServerInfo(String host, int port, String pcName) {
            this.host = host;
            this.port = port;
            this.pcName = pcName;
        }

        public String hostPort() {
            return host + ":" + port;
        }
    }

    public static String getSavedHost(Context ctx) {
        if (ctx == null) return "";
        return ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(KEY_HOST, "");
    }

    public static String getSavedPcName(Context ctx) {
        if (ctx == null) return "";
        return ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(KEY_PC_NAME, "");
    }

    public static void saveHost(Context ctx, String hostPort, String pcName) {
        if (ctx == null) return;
        SharedPreferences.Editor ed = ctx.getApplicationContext()
            .getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit();
        if (hostPort != null) ed.putString(KEY_HOST, hostPort.trim());
        if (pcName != null && !pcName.trim().isEmpty()) ed.putString(KEY_PC_NAME, pcName.trim());
        ed.apply();
    }

    public static void clearSavedHost(Context ctx) {
        if (ctx == null) return;
        ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit().remove(KEY_HOST).remove(KEY_PC_NAME).apply();
    }

    /**
     * Discovers the PC ML server on LAN (or uses manual/cached host) and fetches /ml_recs.json.
     * Always returns a valid JSON string describing the result.
     */
    public static String syncNow(Context ctx, String manualHost, String currentEtag) {
        JSONObject out = new JSONObject();
        try {
            ServerInfo server = resolveServer(ctx, manualHost);
            if (server == null) {
                out.put("ok", false);
                out.put("status", "offline");
                out.put("error", "PC ML server not found on Wi-Fi");
                return out.toString();
            }

            saveHost(ctx, server.hostPort(), server.pcName);

            URL url = new URL("http://" + server.host + ":" + server.port + "/ml_recs.json");
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(2500);
                conn.setReadTimeout(8000);
                if (currentEtag != null && !currentEtag.trim().isEmpty()) {
                    conn.setRequestProperty("If-None-Match", currentEtag.trim());
                }

                int code = conn.getResponseCode();
                String respEtag = conn.getHeaderField("ETag");
                if (code == HttpURLConnection.HTTP_NOT_MODIFIED) {
                    out.put("ok", true);
                    out.put("status", "unchanged");
                    out.put("host", server.hostPort());
                    out.put("pcName", server.pcName);
                    out.put("etag", respEtag != null ? respEtag : (currentEtag != null ? currentEtag : ""));
                    return out.toString();
                }

                if (code != HttpURLConnection.HTTP_OK) {
                    out.put("ok", false);
                    out.put("status", "error");
                    out.put("host", server.hostPort());
                    out.put("error", "HTTP " + code);
                    return out.toString();
                }

                String body = readStreamLimited(conn.getInputStream(), MAX_BYTES);
                JSONObject data = new JSONObject(body);

                out.put("ok", true);
                out.put("status", "updated");
                out.put("host", server.hostPort());
                out.put("pcName", server.pcName);
                out.put("etag", respEtag != null ? respEtag : "");
                out.put("data", data);
                return out.toString();
            } finally {
                if (conn != null) conn.disconnect();
            }
        } catch (Exception e) {
            Log.w(TAG, "syncNow failed: " + e.getMessage());
            try {
                out.put("ok", false);
                out.put("status", "offline");
                out.put("error", e.getMessage() != null ? e.getMessage() : "Connection failed");
            } catch (Exception ignored) {}
            return out.toString();
        }
    }

    private static ServerInfo resolveServer(Context ctx, String manualHost) {
        // 1. Explicit manual host if provided
        if (manualHost != null && !manualHost.trim().isEmpty()) {
            ServerInfo info = parseAndProbeHost(manualHost.trim());
            if (info != null) return info;
        }

        // 2. Cached host from SharedPreferences (fast ~50ms ping)
        String cached = getSavedHost(ctx);
        if (cached != null && !cached.isEmpty()) {
            ServerInfo info = parseAndProbeHost(cached);
            if (info != null) return info;
        }

        // 3. UDP LAN auto-discovery
        ServerInfo udpFound = discoverViaUdp(ctx);
        if (udpFound != null) return udpFound;

        // 4. Fast /24 LAN TCP scan fallback (handles routers that drop UDP broadcast)
        return scanLocalSubnet();
    }

    private static ServerInfo parseAndProbeHost(String raw) {
        String clean = raw.replaceFirst("^https?://", "").replaceAll("/.*$", "").trim();
        if (clean.isEmpty()) return null;
        String host = clean;
        int port = HTTP_PORT;
        int colon = clean.lastIndexOf(':');
        if (colon > 0 && colon < clean.length() - 1) {
            host = clean.substring(0, colon);
            try {
                port = Integer.parseInt(clean.substring(colon + 1));
            } catch (Exception ignored) {
                return null;
            }
        }
        if (port < 1 || port > 65535 || !TvSyncServer.isPrivateLanHost(host)) return null;
        return probePing(host, port, 1200);
    }

    private static ServerInfo probePing(String host, int port, int timeoutMs) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL("http://" + host + ":" + port + "/ping");
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(timeoutMs);
            conn.setReadTimeout(timeoutMs);
            if (conn.getResponseCode() == HttpURLConnection.HTTP_OK) {
                String body = readStreamLimited(conn.getInputStream(), 8192);
                JSONObject j = new JSONObject(body);
                if (j.optBoolean("ok", false)) {
                    String pcName = j.optString("host", host);
                    return new ServerInfo(host, port, pcName);
                }
            }
        } catch (Exception ignored) {
        } finally {
            if (conn != null) conn.disconnect();
        }
        return null;
    }

    private static ServerInfo discoverViaUdp(Context ctx) {
        WifiManager.MulticastLock lock = null;
        DatagramSocket sock = null;
        try {
            if (ctx != null) {
                WifiManager wm = (WifiManager) ctx.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wm != null) {
                    lock = wm.createMulticastLock("MovieFinder:MlDiscovery");
                    lock.setReferenceCounted(false);
                    lock.acquire();
                }
            }
            sock = new DatagramSocket();
            sock.setBroadcast(true);
            sock.setSoTimeout(1200);

            byte[] req = DISCOVER_REQ.getBytes(StandardCharsets.UTF_8);
            List<InetAddress> targets = new ArrayList<>();
            targets.add(InetAddress.getByName("255.255.255.255"));
            Enumeration<NetworkInterface> nis = NetworkInterface.getNetworkInterfaces();
            while (nis != null && nis.hasMoreElements()) {
                NetworkInterface ni = nis.nextElement();
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                    InetAddress bcast = ia.getBroadcast();
                    if (bcast instanceof Inet4Address && !targets.contains(bcast)) {
                        targets.add(bcast);
                    }
                }
            }

            for (InetAddress target : targets) {
                try {
                    sock.send(new DatagramPacket(req, req.length, target, UDP_PORT));
                } catch (Exception ignored) {}
            }

            byte[] buf = new byte[256];
            long deadline = System.currentTimeMillis() + 1400;
            while (System.currentTimeMillis() < deadline) {
                int rem = (int) Math.max(1L, deadline - System.currentTimeMillis());
                sock.setSoTimeout(rem);
                DatagramPacket pkt = new DatagramPacket(buf, buf.length);
                sock.receive(pkt);
                String msg = new String(pkt.getData(), 0, pkt.getLength(), StandardCharsets.UTF_8).trim();
                if (msg.startsWith(DISCOVER_RESP_PREFIX)) {
                    String[] parts = msg.split("\\|");
                    int port = HTTP_PORT;
                    if (parts.length >= 2) {
                        try { port = Integer.parseInt(parts[1].trim()); } catch (Exception ignored) {}
                    }
                    if (port < 1 || port > 65535) port = HTTP_PORT;
                    String addrStr = pkt.getAddress() != null ? pkt.getAddress().getHostAddress() : "";
                    if (!TvSyncServer.isPrivateLanHost(addrStr)) continue;
                    String pcName = parts.length >= 3 ? parts[2] : addrStr;
                    return new ServerInfo(addrStr, port, pcName);
                }
            }
        } catch (Exception ignored) {
        } finally {
            if (sock != null) try { sock.close(); } catch (Exception ignored) {}
            if (lock != null && lock.isHeld()) try { lock.release(); } catch (Exception ignored) {}
        }
        return null;
    }

    private static ServerInfo scanLocalSubnet() {
        String localIp = TvSyncServer.getLanIpAddress();
        if (localIp == null || localIp.isEmpty()) return null;
        int lastDot = localIp.lastIndexOf('.');
        if (lastDot < 0) return null;
        String prefix = localIp.substring(0, lastDot + 1);

        ExecutorService pool = Executors.newFixedThreadPool(32);
        AtomicReference<ServerInfo> found = new AtomicReference<>(null);
        List<Future<?>> futures = new ArrayList<>(254);
        try {
            for (int i = 1; i <= 254; i++) {
                final String ip = prefix + i;
                if (ip.equals(localIp)) continue;
                futures.add(pool.submit(() -> {
                    if (found.get() != null) return;
                    try (Socket s = new Socket()) {
                        s.connect(new InetSocketAddress(ip, HTTP_PORT), 220);
                    } catch (Exception e) {
                        return;
                    }
                    ServerInfo info = probePing(ip, HTTP_PORT, 900);
                    if (info != null) {
                        found.compareAndSet(null, info);
                    }
                }));
            }
            long deadline = System.currentTimeMillis() + 2600;
            for (Future<?> f : futures) {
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

    private static String readStreamLimited(InputStream in, int maxBytes) throws Exception {
        try (BufferedInputStream bis = new BufferedInputStream(in)) {
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int total = 0;
            int n;
            while ((n = bis.read(buf)) != -1) {
                total += n;
                if (total > maxBytes) throw new IllegalStateException("Response too large");
                baos.write(buf, 0, n);
            }
            return new String(baos.toByteArray(), StandardCharsets.UTF_8);
        }
    }
}
