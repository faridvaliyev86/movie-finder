package com.moviefinder.cast;

import android.content.Context;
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
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Enumeration;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * LAN-only sync server for Google TV + 1-tap auto-discovery client for Phone.
 * - On Google TV: listens on TCP 48291 (POST /sync) and UDP 48292 (MF_TV_DISCOVER).
 * - On Phone: broadcasts MF_TV_DISCOVER on Wi-Fi, finds the TV automatically, and POSTs
 *   the backup JSON (ratings, watched, My List, history, lists) straight to the TV.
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
    }

    public interface PushCallback {
        void onResult(boolean ok, String message);
    }

    private final SyncListener listener;
    private final ExecutorService executor = Executors.newCachedThreadPool();
    private volatile boolean running = false;
    private ServerSocket serverSocket;
    private DatagramSocket udpSocket;

    public TvSyncServer(SyncListener listener) {
        this.listener = listener;
    }

    public synchronized void start() {
        if (running) return;
        running = true;
        executor.execute(this::runHttpLoop);
        executor.execute(this::runUdpLoop);
    }

    public synchronized void stop() {
        running = false;
        try { if (serverSocket != null) serverSocket.close(); } catch (Exception ignored) {}
        try { if (udpSocket != null) udpSocket.close(); } catch (Exception ignored) {}
        serverSocket = null;
        udpSocket = null;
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
            udpSocket = new DatagramSocket(UDP_PORT);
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
            serverSocket = new ServerSocket(HTTP_PORT);
            while (running && serverSocket != null && !serverSocket.isClosed()) {
                Socket client = serverSocket.accept();
                executor.execute(() -> handleClient(client));
            }
        } catch (Exception e) {
            if (running) Log.w(TAG, "HTTP sync server stopped: " + e.getMessage());
        }
    }

    private void handleClient(Socket client) {
        try (Socket s = client) {
            s.setSoTimeout(10_000);
            if (!isPrivateLanAddress(s.getInetAddress())) {
                writeResponse(s.getOutputStream(), 403, "Forbidden");
                return;
            }
            BufferedInputStream in = new BufferedInputStream(s.getInputStream());
            String reqLine = readLine(in);
            if (reqLine == null || reqLine.isEmpty()) return;
            String[] parts = reqLine.split(" ");
            if (parts.length < 2) {
                writeResponse(s.getOutputStream(), 400, "Bad Request");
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
                writeResponse(s.getOutputStream(), 200, "OK");
                return;
            }
            if (!"POST".equals(method) || !"/sync".equals(path)) {
                writeResponse(s.getOutputStream(), 404, "Not Found");
                return;
            }
            if (contentLength <= 0 || contentLength > MAX_PAYLOAD_BYTES) {
                writeResponse(s.getOutputStream(), 413, "Invalid payload size");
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
                writeResponse(s.getOutputStream(), 400, "Incomplete body");
                return;
            }
            String json = new String(body, StandardCharsets.UTF_8);
            if (listener != null) {
                listener.onSyncPayload(json);
            }
            writeResponse(s.getOutputStream(), 200, "SYNCED");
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

    private static void writeResponse(OutputStream out, int code, String body) throws Exception {
        byte[] b = body.getBytes(StandardCharsets.UTF_8);
        String header = "HTTP/1.1 " + code + " OK\r\n"
            + "Content-Type: text/plain; charset=utf-8\r\n"
            + "Content-Length: " + b.length + "\r\n"
            + "Connection: close\r\n\r\n";
        out.write(header.getBytes(StandardCharsets.US_ASCII));
        out.write(b);
        out.flush();
    }

    /** Phone-side helper: auto-discovers Movie Finder on Google TV over Wi-Fi and pushes backup JSON. */
    public static void discoverAndPushToTv(Context ctx, String backupJson, String manualHost, PushCallback cb) {
        if (backupJson == null || backupJson.isEmpty()) {
            cb.onResult(false, "Nothing to sync");
            return;
        }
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
        } else {
            WifiManager.MulticastLock lock = null;
            DatagramSocket sock = null;
            try {
                WifiManager wm = (WifiManager) ctx.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wm != null) {
                    lock = wm.createMulticastLock("MovieFinder:TvSync");
                    lock.setReferenceCounted(false);
                    lock.acquire();
                }
                sock = new DatagramSocket();
                sock.setBroadcast(true);
                sock.setSoTimeout(2500);
                byte[] req = DISCOVER_REQ.getBytes(StandardCharsets.UTF_8);
                DatagramPacket pkt = new DatagramPacket(req, req.length, InetAddress.getByName("255.255.255.255"), UDP_PORT);
                sock.send(pkt);
                // Send a second probe after 300ms for reliability
                try { Thread.sleep(300L); } catch (InterruptedException ignored) {}
                sock.send(pkt);

                byte[] buf = new byte[256];
                DatagramPacket resp = new DatagramPacket(buf, buf.length);
                sock.receive(resp);
                String reply = new String(resp.getData(), 0, resp.getLength(), StandardCharsets.UTF_8).trim();
                if (reply.startsWith(DISCOVER_RESP_PREFIX)) {
                    String[] parts = reply.substring(DISCOVER_RESP_PREFIX.length()).split("\\|");
                    if (parts.length >= 1 && !parts[0].isEmpty()) tvName = parts[0];
                    if (parts.length >= 2) {
                        try { targetPort = Integer.parseInt(parts[1]); } catch (Exception ignored) {}
                    }
                    targetHost = resp.getAddress().getHostAddress();
                }
            } catch (Exception ignored) {
            } finally {
                if (sock != null) sock.close();
                if (lock != null && lock.isHeld()) {
                    try { lock.release(); } catch (Exception ignored) {}
                }
            }
        }

        if (targetHost == null || targetHost.isEmpty()) {
            cb.onResult(false, "Movie Finder TV not found on Wi-Fi. Open Movie Finder on your Google TV first.");
            return;
        }

        HttpURLConnection conn = null;
        try {
            URL u = new URL("http://" + targetHost + ":" + targetPort + "/sync");
            conn = (HttpURLConnection) u.openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(5000);
            conn.setReadTimeout(10_000);
            conn.setDoOutput(true);
            byte[] payload = backupJson.getBytes(StandardCharsets.UTF_8);
            conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            conn.setFixedLengthStreamingMode(payload.length);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(payload);
                os.flush();
            }
            int code = conn.getResponseCode();
            if (code >= 200 && code < 300) {
                cb.onResult(true, "Synced to " + tvName);
            } else {
                cb.onResult(false, "TV rejected sync (HTTP " + code + ")");
            }
        } catch (Exception e) {
            cb.onResult(false, "Could not reach TV: " + e.getMessage());
        } finally {
            if (conn != null) conn.disconnect();
        }
    }
}
