package com.moviefinder.cast;

import android.content.Context;
import android.net.wifi.WifiManager;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Pure-Java UPnP/DLNA controller (SSDP discovery + AVTransport & RenderingControl SOAP).
 * Works with Samsung Tizen, LG WebOS, Sony, Hisense, Kodi, and any DLNA MediaRenderer TV.
 */
public final class DlnaController {
    private static final String TAG = "DlnaController";
    private static final String AV_TRANSPORT_TYPE = "urn:schemas-upnp-org:service:AVTransport:1";
    private static final String RENDERING_CONTROL_TYPE = "urn:schemas-upnp-org:service:RenderingControl:1";

    public interface DiscoveryListener {
        void onDevicesFound(List<DlnaDevice> devices);
    }

    public static final class DlnaDevice {
        public final String udn;
        public final String friendlyName;
        public final String location;
        public final String avTransportControlUrl;
        public final String renderingControlUrl;

        public DlnaDevice(String udn, String friendlyName, String location, String avTransportControlUrl, String renderingControlUrl) {
            this.udn = udn;
            this.friendlyName = friendlyName;
            this.location = location;
            this.avTransportControlUrl = avTransportControlUrl;
            this.renderingControlUrl = renderingControlUrl;
        }
    }

    private final Context context;
    private final CastController.StateListener listener;
    private final ExecutorService workers = Executors.newFixedThreadPool(4);
    private final ExecutorService discoveryExecutor = Executors.newCachedThreadPool();
    private final ExecutorService controlExecutor = Executors.newSingleThreadExecutor();
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final java.util.concurrent.atomic.AtomicBoolean pollInFlight = new java.util.concurrent.atomic.AtomicBoolean(false);
    private final java.util.concurrent.atomic.AtomicInteger castGen = new java.util.concurrent.atomic.AtomicInteger(0);
    private final Map<String, Integer> cachedSeekMode = new java.util.concurrent.ConcurrentHashMap<>();
    private final Object seekLock = new Object();

    private static final String PREFS_TV_CACHE = "mf_tv_cache";
    private volatile DlnaDevice activeDevice;
    private volatile boolean polling;
    private volatile String playerState = "IDLE";
    private volatile double positionSec = 0.0;
    private volatile double durationSec = 0.0;
    private volatile long lastPosUpdateMs = 0L;
    private volatile long playRequestedAtMs = 0L;
    private volatile int consecutivePollFailures = 0;
    private final Map<String, DlnaDevice> knownDevices = new java.util.concurrent.ConcurrentHashMap<>();
    private volatile long seekGuardUntilMs = 0L;
    private volatile long playPauseGuardUntilMs = 0L;
    private volatile long volumeGuardUntilMs = 0L;
    private volatile double pendingSeekTargetSec = -1.0;
    private volatile int seekSeq = 0;
    private volatile int pollTick = 0;
    private volatile double volume = 0.5;
    private volatile boolean muted = false;
    private volatile String lastTitle = "";
    private volatile String lastSubtitle = "";
    private volatile String lastPosterUrl = "";
    private volatile String lastStreamUrl = "";
    private volatile boolean lastHasNext = false;
    private volatile String lastIdleReason = "";
    private Runnable pendingFlushSeek;

    private final Runnable pollTask = new Runnable() {
        @Override
        public void run() {
            if (!polling || activeDevice == null) return;
            if (pollInFlight.compareAndSet(false, true)) {
                safeExec(workers, () -> {
                    try {
                        pollDeviceState();
                        emitState();
                    } finally {
                        pollInFlight.set(false);
                    }
                });
            }
            handler.postDelayed(this, 2000L);
        }
    };

    public DlnaController(Context context, CastController.StateListener listener) {
        this.context = context.getApplicationContext();
        this.listener = listener;
    }

    public boolean isConnected() {
        return activeDevice != null;
    }

    public String getDeviceName() {
        DlnaDevice dev = activeDevice;
        return dev != null ? dev.friendlyName : "";
    }

    public void discoverDevices(DiscoveryListener callback) {
        safeExec(workers, () -> {
            Map<String, DlnaDevice> found = new LinkedHashMap<>();
            final Object foundLock = new Object();
            WifiManager.MulticastLock lock = null;
            DatagramSocket socket = null;
            try {
                WifiManager wm = (WifiManager) context.getSystemService(Context.WIFI_SERVICE);
                if (wm != null) {
                    lock = wm.createMulticastLock("MovieFinder:SSDP");
                    lock.setReferenceCounted(false);
                    lock.acquire();
                }

                socket = new DatagramSocket();
                socket.setReuseAddress(true);
                socket.setSoTimeout(450);

                String search = "M-SEARCH * HTTP/1.1\r\n"
                    + "HOST: 239.255.255.250:1900\r\n"
                    + "MAN: \"ssdp:discover\"\r\n"
                    + "MX: 1\r\n"
                    + "ST: " + AV_TRANSPORT_TYPE + "\r\n\r\n";
                byte[] reqBytes = search.getBytes(StandardCharsets.US_ASCII);
                InetAddress group = InetAddress.getByName("239.255.255.250");
                DatagramPacket packet = new DatagramPacket(reqBytes, reqBytes.length, group, 1900);
                socket.send(packet);
                socket.send(packet); // Send twice to handle UDP packet loss

                List<String> locations = new ArrayList<>();
                String cachedLoc = context.getSharedPreferences(PREFS_TV_CACHE, Context.MODE_PRIVATE)
                    .getString("last_dlna_location", "");
                if (cachedLoc != null && !cachedLoc.isEmpty()) {
                    locations.add(cachedLoc);
                }
                byte[] buf = new byte[4096];
                long deadline = System.currentTimeMillis() + 1600L;
                while (System.currentTimeMillis() < deadline) {
                    try {
                        DatagramPacket resp = new DatagramPacket(buf, buf.length);
                        socket.receive(resp);
                        String text = new String(resp.getData(), 0, resp.getLength(), StandardCharsets.UTF_8);
                        String loc = extractHeader(text, "LOCATION");
                        if (loc != null && !loc.isEmpty() && !locations.contains(loc)) {
                            locations.add(loc);
                        }
                    } catch (Exception ignored) {
                    }
                }

                if (!locations.isEmpty()) {
                    java.util.concurrent.CountDownLatch latch = new java.util.concurrent.CountDownLatch(locations.size());
                    for (String loc : locations) {
                        safeExec(discoveryExecutor, () -> {
                            try {
                                DlnaDevice dev = fetchDeviceDescription(loc);
                                if (dev != null) {
                                    synchronized (foundLock) {
                                        if (!found.containsKey(dev.udn)) {
                                            found.put(dev.udn, dev);
                                        }
                                    }
                                }
                            } finally {
                                latch.countDown();
                            }
                        });
                    }
                    latch.await(2200L, java.util.concurrent.TimeUnit.MILLISECONDS);
                }
            } catch (Exception e) {
                Log.w(TAG, "SSDP discovery error: " + e.getMessage());
            } finally {
                if (socket != null) socket.close();
                if (lock != null && lock.isHeld()) lock.release();
            }

            final List<DlnaDevice> result;
            synchronized (foundLock) {
                result = new ArrayList<>(found.values());
            }
            for (DlnaDevice d : result) {
                knownDevices.put(d.udn, d);
            }
            handler.post(() -> callback.onDevicesFound(result));
        });
    }

    public DlnaDevice getKnownDevice(String udn) {
        if (udn == null || udn.isEmpty()) return null;
        return knownDevices.get(udn);
    }

    public void quickConnectCachedLocation(String location, Runnable onConnected, Runnable onFailed) {
        if (location == null || location.isEmpty()) {
            if (onFailed != null) handler.post(onFailed);
            return;
        }
        safeExec(discoveryExecutor, () -> {
            DlnaDevice dev = fetchDeviceDescription(location);
            if (dev != null) {
                knownDevices.put(dev.udn, dev);
                handler.post(() -> {
                    connect(dev);
                    if (onConnected != null) onConnected.run();
                });
            } else if (onFailed != null) {
                handler.post(onFailed);
            }
        });
    }

    public void connect(DlnaDevice device) {
        activeDevice = device;
        knownDevices.put(device.udn, device);
        playerState = "IDLE";
        positionSec = 0;
        durationSec = 0;
        lastPosUpdateMs = 0L;
        playRequestedAtMs = 0L;
        consecutivePollFailures = 0;
        seekGuardUntilMs = 0L;
        pendingSeekTargetSec = -1.0;
        lastIdleReason = "";
        lastHasNext = false;
        muted = false;
        pollTick = 0;
        try {
            context.getSharedPreferences(PREFS_TV_CACHE, Context.MODE_PRIVATE)
                .edit()
                .putString("last_protocol", "dlna")
                .putString("last_name", device.friendlyName)
                .putString("last_dlna_udn", device.udn)
                .putString("last_dlna_location", device.location)
                .apply();
        } catch (Exception ignored) {}
        startPolling();
        listener.onCastEvent("connected", "Connected to " + device.friendlyName + " (DLNA)");
        emitState();
    }

    public void disconnect() {
        castGen.incrementAndGet();
        cancelPendingSeek();
        DlnaDevice dev = activeDevice;
        activeDevice = null;
        stopPolling();
        playerState = "IDLE";
        positionSec = 0;
        durationSec = 0;
        lastPosUpdateMs = 0L;
        seekGuardUntilMs = 0L;
        pendingSeekTargetSec = -1.0;
        lastTitle = "";
        lastSubtitle = "";
        lastPosterUrl = "";
        lastStreamUrl = "";
        lastIdleReason = "";
        lastHasNext = false;
        muted = false;
        if (dev != null) {
            safeExec(controlExecutor, () -> {
                try {
                    soapCall(dev.avTransportControlUrl, AV_TRANSPORT_TYPE, "Stop", "<InstanceID>0</InstanceID>");
                } catch (Exception ignored) {}
            });
        }
        StreamProxyService.stop(context);
        listener.onCastEvent("disconnected", "Disconnected from TV");
        emitState();
    }

    static String pickPreferredDlnaUrl(String primaryUrl, String mp4Url) {
        if (mp4Url != null && !mp4Url.isEmpty()) return mp4Url;
        return primaryUrl == null ? "" : primaryUrl;
    }

    public void castMedia(CastController.PendingCastRequest req) {
        DlnaDevice dev = activeDevice;
        if (dev == null) {
            listener.onCastEvent("error", "No DLNA TV connected.");
            return;
        }
        final int myGen = castGen.incrementAndGet();
        safeExec(workers, () -> {
            try {
                if (castGen.get() != myGen || activeDevice != dev) return;
                // Prefer direct MP4 on DLNA TVs (Samsung Tizen DLNA requires MP4 over UPnP AVTransport),
                // falling back to HLS if no MP4 URL exists.
                List<String> candidates = new ArrayList<>();
                String preferred = pickPreferredDlnaUrl(req.url, req.mp4Url);
                if (!preferred.isEmpty()) candidates.add(preferred);
                if (req.url != null && !req.url.isEmpty() && !candidates.contains(req.url)) {
                    candidates.add(req.url);
                }

                // Register active subtitle as .srt for Samsung Tizen DLNA (sec:CaptionInfoEx + CaptionInfo.sec)
                String subtitleUrl = "";
                if (req.activeSubtitleIndex >= 0 && req.subtitlesJson != null && !req.subtitlesJson.isEmpty()) {
                    try {
                        JSONArray arr = new JSONArray(req.subtitlesJson);
                        JSONObject sub = arr.optJSONObject(req.activeSubtitleIndex);
                        if (sub != null && !sub.optString("url", "").isEmpty()) {
                            String rawSub = sub.optString("url");
                            if (req.useProxy) {
                                StreamProxyService.start(context, req.title);
                                LocalStreamProxy.getInstance().start();
                                boolean externalSub = rawSub.contains("strem.io");
                                LocalStreamProxy.StreamConfig subCfg = new LocalStreamProxy.StreamConfig(
                                    rawSub, externalSub ? "" : req.referer, req.userAgent,
                                    externalSub ? "" : req.cookie, "text/srt", req.subtitleOffsetMs, "", true
                                );
                                subtitleUrl = LocalStreamProxy.getInstance().registerStream(subCfg, ".srt");
                            } else {
                                subtitleUrl = rawSub;
                            }
                        }
                    } catch (Exception ignored) {}
                }

                final String prevTransport = playerState;
                cancelPendingSeek();
                lastTitle = req.title == null ? "Movie" : req.title;
                lastSubtitle = req.subtitle == null ? "" : req.subtitle;
                lastPosterUrl = req.posterUrl == null ? "" : req.posterUrl;
                lastStreamUrl = req.url;
                lastHasNext = req.hasNext;
                lastIdleReason = "";
                positionSec = req.resumeSec > 5.0 ? req.resumeSec : 0.0;
                durationSec = req.durationSec > 0 ? req.durationSec : 0.0;
                lastPosUpdateMs = System.currentTimeMillis();
                seekGuardUntilMs = req.resumeSec > 5.0 ? (System.currentTimeMillis() + 5000L) : 0L;
                pendingSeekTargetSec = req.resumeSec > 5.0 ? req.resumeSec : -1.0;
                playerState = "LOADING";
                emitState();

                // Only send Stop when something was previously loaded, and run it in parallel with CDN size probe
                java.util.concurrent.Future<?> stopFuture = null;
                if (!"IDLE".equals(prevTransport)) {
                    stopFuture = safeSubmit(controlExecutor, () -> {
                        try {
                            soapCall(dev.avTransportControlUrl, AV_TRANSPORT_TYPE, "Stop", "<InstanceID>0</InstanceID>", 2000, 2500);
                        } catch (Exception ignored) {}
                    });
                }

                Exception lastErr = null;
                boolean loaded = false;
                for (int i = 0; i < candidates.size(); i++) {
                    if (castGen.get() != myGen || activeDevice != dev) return;
                    String rawTarget = candidates.get(i);
                    String lowerTarget = rawTarget.toLowerCase(Locale.ROOT);
                    // Only inherit req.contentType for the primary URL; alternate MP4 candidates must be detected by URL/extension
                    String hintMime = (rawTarget.equals(req.url) && req.contentType != null)
                        ? req.contentType.toLowerCase(Locale.ROOT) : "";
                    boolean isHlsTarget = lowerTarget.contains(".m3u8") || hintMime.contains("mpegurl");
                    boolean isTsTarget = !isHlsTarget && (lowerTarget.contains(".ts") || hintMime.contains("mp2t"));
                    boolean isWebmTarget = !isHlsTarget && !isTsTarget && (lowerTarget.contains(".webm") || hintMime.contains("webm"));
                    String mime = isHlsTarget ? "application/vnd.apple.mpegurl"
                        : (isTsTarget ? "video/mp2t" : (isWebmTarget ? "video/webm" : "video/mp4"));
                    String extHint = isHlsTarget ? ".m3u8" : (isTsTarget ? ".ts" : (isWebmTarget ? ".webm" : ".mp4"));
                    try {
                        String streamUrlToCast = rawTarget;
                        long mediaSize = -1L;
                        if (req.useProxy) {
                            StreamProxyService.start(context, req.title);
                            LocalStreamProxy proxy = LocalStreamProxy.getInstance();
                            proxy.start();
                            LocalStreamProxy.StreamConfig cfg = new LocalStreamProxy.StreamConfig(
                                rawTarget, req.referer, req.userAgent, req.cookie, mime, 0, subtitleUrl, false
                            );
                            if (!isHlsTarget) {
                                mediaSize = proxy.probeContentLength(cfg);
                                Log.i(TAG, "DLNA probe size=" + mediaSize + " for " + rawTarget);
                            }
                            streamUrlToCast = proxy.registerStream(cfg, extHint);
                        }

                        if (stopFuture != null) {
                            try { stopFuture.get(2500L, java.util.concurrent.TimeUnit.MILLISECONDS); } catch (Exception ignored) {}
                            stopFuture = null;
                        }
                        if (castGen.get() != myGen || activeDevice != dev) return;

                        long durSecLong = req.durationSec > 0 ? Math.round(req.durationSec) : -1L;
                        String didl = buildDidlLite(lastTitle, streamUrlToCast, mime, subtitleUrl, mediaSize, durSecLong);
                        String setUriArgs = "<InstanceID>0</InstanceID>"
                            + "<CurrentURI>" + xmlEscape(streamUrlToCast) + "</CurrentURI>"
                            + "<CurrentURIMetaData>" + xmlEscape(didl) + "</CurrentURIMetaData>";
                        Log.i(TAG, "DLNA SetAVTransportURI -> " + streamUrlToCast + " mime=" + mime + " size=" + mediaSize + " dur=" + durSecLong);
                        soapCall(dev.avTransportControlUrl, AV_TRANSPORT_TYPE, "SetAVTransportURI", setUriArgs, 3500, 6000);

                        String playArgs = "<InstanceID>0</InstanceID><Speed>1</Speed>";
                        soapCall(dev.avTransportControlUrl, AV_TRANSPORT_TYPE, "Play", playArgs, 3000, 5000);
                        loaded = true;
                        break;
                    } catch (Exception attemptErr) {
                        lastErr = attemptErr;
                        if (i + 1 < candidates.size()) {
                            Log.w(TAG, "DLNA attempt " + i + " failed, trying next: " + attemptErr.getMessage());
                        }
                    }
                }
                if (!loaded) {
                    throw lastErr != null ? lastErr : new Exception("No playable stream URL");
                }
                if (castGen.get() != myGen || activeDevice != dev) return;

                playerState = "PLAYING";
                long nowMs = System.currentTimeMillis();
                lastPosUpdateMs = nowMs;
                playRequestedAtMs = nowMs;
                consecutivePollFailures = 0;
                listener.onCastEvent("casting", "Playing on " + dev.friendlyName);
                emitState();

                if (req.resumeSec > 5.0) {
                    // Wait until Samsung reports PLAYING (up to 4.2s) instead of fixed blind sleep
                    long waitDeadline = System.currentTimeMillis() + 4200L;
                    while (System.currentTimeMillis() < waitDeadline) {
                        Thread.sleep(300L);
                        if (castGen.get() != myGen || activeDevice != dev) return;
                        try {
                            String tResp = soapCall(dev.avTransportControlUrl, AV_TRANSPORT_TYPE, "GetTransportInfo", "<InstanceID>0</InstanceID>", 1500, 2000);
                            if ("PLAYING".equalsIgnoreCase(extractXmlTag(tResp, "CurrentTransportState"))) {
                                break;
                            }
                        } catch (Exception ignored) {}
                    }
                    if (castGen.get() == myGen && activeDevice == dev) {
                        seekTo(req.resumeSec);
                    }
                }
            } catch (Exception e) {
                if (castGen.get() != myGen || activeDevice != dev) return;
                Log.e(TAG, "DLNA cast error", e);
                playerState = "IDLE";
                listener.onCastEvent("error", "DLNA TV failed to play stream: " + e.getMessage());
                emitState();
            }
        });
    }

    public void togglePlayPause() {
        DlnaDevice dev = activeDevice;
        if (dev == null) return;
        final boolean willPause = "PLAYING".equals(playerState);
        // Optimistic UI update so Play/Pause responds instantaneously
        positionSec = getEstimatedPositionSec();
        lastPosUpdateMs = System.currentTimeMillis();
        playerState = willPause ? "PAUSED" : "PLAYING";
        playPauseGuardUntilMs = System.currentTimeMillis() + 2500L;
        emitState();
        safeExec(controlExecutor, () -> {
            try {
                if (willPause) {
                    soapCall(dev.avTransportControlUrl, AV_TRANSPORT_TYPE, "Pause", "<InstanceID>0</InstanceID>");
                } else {
                    soapCall(dev.avTransportControlUrl, AV_TRANSPORT_TYPE, "Play", "<InstanceID>0</InstanceID><Speed>1</Speed>");
                }
            } catch (Exception e) {
                Log.w(TAG, "DLNA togglePlayPause failed: " + e.getMessage());
            }
        });
    }

    public void stopPlayback() {
        castGen.incrementAndGet();
        cancelPendingSeek();
        DlnaDevice dev = activeDevice;
        if (dev == null) return;
        playerState = "IDLE";
        positionSec = 0;
        lastPosUpdateMs = 0L;
        seekGuardUntilMs = 0L;
        pendingSeekTargetSec = -1.0;
        emitState();
        safeExec(controlExecutor, () -> {
            try {
                soapCall(dev.avTransportControlUrl, AV_TRANSPORT_TYPE, "Stop", "<InstanceID>0</InstanceID>");
            } catch (Exception ignored) {}
        });
    }

    private void cancelPendingSeek() {
        synchronized (seekLock) {
            seekSeq++;
            pendingSeekTargetSec = -1.0;
            if (pendingFlushSeek != null) {
                handler.removeCallbacks(pendingFlushSeek);
                pendingFlushSeek = null;
            }
        }
    }

    double getEstimatedPositionSec() {
        double base = positionSec;
        long updatedAt = lastPosUpdateMs;
        if ("PLAYING".equals(playerState) && updatedAt > 0 && System.currentTimeMillis() >= seekGuardUntilMs) {
            double elapsed = Math.max(0.0, (System.currentTimeMillis() - updatedAt) / 1000.0);
            base += Math.min(elapsed, 4.0);
        }
        if (durationSec > 0) base = Math.min(durationSec, base);
        return Math.max(0.0, base);
    }

    static double computeClampedSeekTarget(double currentSec, double deltaSec, double durationSec) {
        double target = Math.max(0.0, currentSec + deltaSec);
        if (durationSec > 0) {
            target = Math.min(Math.max(0.0, durationSec - 1.0), target);
        }
        return target;
    }

    public void seekTo(double seconds) {
        DlnaDevice dev = activeDevice;
        if (dev == null) return;
        final long targetSec;
        final int mySeq;
        synchronized (seekLock) {
            if (pendingFlushSeek != null) {
                handler.removeCallbacks(pendingFlushSeek);
                pendingFlushSeek = null;
            }
            double clamped = computeClampedSeekTarget(seconds, 0.0, durationSec);
            targetSec = Math.round(clamped);
            pendingSeekTargetSec = targetSec;
            positionSec = targetSec;
            lastPosUpdateMs = System.currentTimeMillis();
            seekGuardUntilMs = lastPosUpdateMs + 3500L;
            mySeq = ++seekSeq;
        }
        emitState();
        safeExec(controlExecutor, () -> executeSeekSoap(dev, targetSec, mySeq));
    }

    public void seekBy(double deltaSeconds) {
        DlnaDevice dev = activeDevice;
        if (dev == null) return;
        final long targetSec;
        final int mySeq;
        synchronized (seekLock) {
            double base = pendingSeekTargetSec >= 0 ? pendingSeekTargetSec : getEstimatedPositionSec();
            double clamped = computeClampedSeekTarget(base, deltaSeconds, durationSec);
            targetSec = Math.round(clamped);
            pendingSeekTargetSec = targetSec;
            positionSec = targetSec;
            lastPosUpdateMs = System.currentTimeMillis();
            seekGuardUntilMs = lastPosUpdateMs + 3500L;
            mySeq = ++seekSeq;
            if (pendingFlushSeek != null) {
                handler.removeCallbacks(pendingFlushSeek);
            }
            final DlnaDevice targetDev = dev;
            pendingFlushSeek = () -> safeExec(controlExecutor, () -> executeSeekSoap(targetDev, targetSec, mySeq));
            // Coalesce rapid +10/+30 taps into one clean SOAP Seek call
            handler.postDelayed(pendingFlushSeek, 180L);
        }
        emitState();
    }

    private void executeSeekSoap(DlnaDevice dev, long sec, int mySeq) {
        if (activeDevice != dev || mySeq != seekSeq) return;
        // Modes: 0 = REL_TIME HH:MM:SS, 1 = REL_TIME H:MM:SS, 2 = ABS_TIME HH:MM:SS, 3 = X_DLNA_REL_TIME HH:MM:SS
        int preferred = cachedSeekMode.containsKey(dev.udn) ? cachedSeekMode.get(dev.udn) : 0;
        int[] order = new int[]{ preferred, 0, 1, 2, 3 };
        boolean[] tried = new boolean[4];
        Exception lastErr = null;

        for (int mode : order) {
            if (mode < 0 || mode >= tried.length || tried[mode]) continue;
            tried[mode] = true;
            if (activeDevice != dev || mySeq != seekSeq) return;
            String unit;
            String target;
            if (mode == 1) {
                unit = "REL_TIME";
                target = formatDlnaTimeShort(sec);
            } else if (mode == 2) {
                unit = "ABS_TIME";
                target = formatDlnaTime(sec);
            } else if (mode == 3) {
                unit = "X_DLNA_REL_TIME";
                target = formatDlnaTime(sec);
            } else {
                unit = "REL_TIME";
                target = formatDlnaTime(sec);
            }
            try {
                String args = "<InstanceID>0</InstanceID><Unit>" + unit + "</Unit><Target>" + target + "</Target>";
                soapCall(dev.avTransportControlUrl, AV_TRANSPORT_TYPE, "Seek", args, 2500, 4500);
                cachedSeekMode.put(dev.udn, mode);
                synchronized (seekLock) {
                    if (mySeq == seekSeq) {
                        positionSec = sec;
                        lastPosUpdateMs = System.currentTimeMillis();
                        seekGuardUntilMs = lastPosUpdateMs + 2500L;
                        pendingSeekTargetSec = -1.0;
                    }
                }
                Log.i(TAG, "DLNA Seek ok (" + unit + " " + target + ")");
                return;
            } catch (Exception e) {
                lastErr = e;
                Log.w(TAG, "DLNA Seek mode=" + mode + " (" + unit + " " + target + ") failed: " + e.getMessage());
            }
        }

        // All seek modes rejected by TV; release guard so next poll resyncs actual TV position
        synchronized (seekLock) {
            if (mySeq == seekSeq) {
                pendingSeekTargetSec = -1.0;
                seekGuardUntilMs = 0L;
            }
        }
        Log.e(TAG, "DLNA Seek failed across all modes: " + (lastErr != null ? lastErr.getMessage() : "unknown"));
    }

    private static void safeExec(ExecutorService exec, Runnable task) {
        if (exec == null || exec.isShutdown()) return;
        try {
            exec.execute(task);
        } catch (java.util.concurrent.RejectedExecutionException ignored) {}
    }

    private static java.util.concurrent.Future<?> safeSubmit(ExecutorService exec, Runnable task) {
        if (exec == null || exec.isShutdown()) return null;
        try {
            return exec.submit(task);
        } catch (java.util.concurrent.RejectedExecutionException ignored) {
            return null;
        }
    }

    public void setVolume(double level) {
        DlnaDevice dev = activeDevice;
        if (dev == null || dev.renderingControlUrl.isEmpty()) return;
        double clamped = Math.max(0.0, Math.min(1.0, level));
        volume = clamped;
        volumeGuardUntilMs = System.currentTimeMillis() + 2500L;
        emitState();
        safeExec(controlExecutor, () -> {
            try {
                int vol100 = (int) Math.round(clamped * 100.0);
                String args = "<InstanceID>0</InstanceID><Channel>Master</Channel><DesiredVolume>" + vol100 + "</DesiredVolume>";
                soapCall(dev.renderingControlUrl, RENDERING_CONTROL_TYPE, "SetVolume", args);
            } catch (Exception ignored) {}
        });
    }

    public void adjustVolume(double delta) {
        DlnaDevice dev = activeDevice;
        if (dev == null || dev.renderingControlUrl.isEmpty()) return;
        if (muted) {
            muted = false;
            volumeGuardUntilMs = System.currentTimeMillis() + 2500L;
            safeExec(controlExecutor, () -> {
                try {
                    String args = "<InstanceID>0</InstanceID><Channel>Master</Channel><DesiredMute>0</DesiredMute>";
                    soapCall(dev.renderingControlUrl, RENDERING_CONTROL_TYPE, "SetMute", args);
                } catch (Exception ignored) {}
            });
        }
        setVolume(volume + delta);
    }

    public void toggleMute() {
        DlnaDevice dev = activeDevice;
        if (dev == null || dev.renderingControlUrl.isEmpty()) return;
        boolean next = !muted;
        muted = next;
        volumeGuardUntilMs = System.currentTimeMillis() + 2500L;
        emitState();
        safeExec(controlExecutor, () -> {
            try {
                String args = "<InstanceID>0</InstanceID><Channel>Master</Channel><DesiredMute>" + (next ? "1" : "0") + "</DesiredMute>";
                soapCall(dev.renderingControlUrl, RENDERING_CONTROL_TYPE, "SetMute", args);
            } catch (Exception ignored) {}
        });
    }

    public void onDestroy() {
        cancelPendingSeek();
        stopPolling();
        workers.shutdownNow();
        discoveryExecutor.shutdownNow();
        controlExecutor.shutdownNow();
    }

    public JSONObject buildStateJson() {
        JSONObject obj = new JSONObject();
        try {
            DlnaDevice dev = activeDevice;
            boolean connected = dev != null;
            boolean hasMedia = connected && !"IDLE".equals(playerState) && !lastTitle.isEmpty();
            obj.put("connected", connected);
            obj.put("deviceName", connected ? dev.friendlyName : "");
            obj.put("protocol", connected ? "dlna" : "");
            obj.put("playerState", hasMedia ? playerState : "IDLE");
            obj.put("positionSec", hasMedia ? getEstimatedPositionSec() : 0.0);
            obj.put("durationSec", hasMedia ? durationSec : 0.0);
            obj.put("volume", volume);
            obj.put("muted", muted);
            obj.put("title", hasMedia ? lastTitle : "");
            obj.put("subtitle", hasMedia ? lastSubtitle : "");
            obj.put("posterUrl", hasMedia ? lastPosterUrl : "");
            obj.put("streamUrl", connected ? lastStreamUrl : "");
            obj.put("tracks", new JSONArray());
            obj.put("activeTrackId", -1);
            obj.put("idleReason", connected ? lastIdleReason : "");
            obj.put("hasNext", connected && lastHasNext);
        } catch (Exception ignored) {}
        return obj;
    }

    private void pollDeviceState() {
        DlnaDevice dev = activeDevice;
        if (dev == null) return;
        final int myGen = castGen.get();
        int tick = pollTick++;

        boolean transportOk = false;
        try {
            String prevState = playerState;
            String tResp = soapCall(dev.avTransportControlUrl, AV_TRANSPORT_TYPE, "GetTransportInfo", "<InstanceID>0</InstanceID>");
            if (activeDevice != dev || castGen.get() != myGen) return;
            transportOk = true;
            consecutivePollFailures = 0;
            String st = extractXmlTag(tResp, "CurrentTransportState");
            long nowPoll = System.currentTimeMillis();
            boolean inPlayGrace = (nowPoll - playRequestedAtMs) < 4500L;
            boolean inToggleGuard = nowPoll < playPauseGuardUntilMs;
            if (!inToggleGuard) {
                if ("PLAYING".equalsIgnoreCase(st)) {
                    playerState = "PLAYING";
                    lastIdleReason = "";
                } else if ("PAUSED_PLAYBACK".equalsIgnoreCase(st)) {
                    if (!"LOADING".equals(playerState)) playerState = "PAUSED";
                } else if ("TRANSITIONING".equalsIgnoreCase(st)) {
                    if (!"LOADING".equals(playerState)) playerState = "BUFFERING";
                } else if ("STOPPED".equalsIgnoreCase(st) || "NO_MEDIA_PRESENT".equalsIgnoreCase(st)) {
                    if (!"LOADING".equals(playerState) && !inPlayGrace) {
                        if ("PLAYING".equals(prevState) && durationSec > 60 && positionSec >= durationSec - 15) {
                            lastIdleReason = "FINISHED";
                        }
                        playerState = "IDLE";
                    }
                }
            }
        } catch (Exception e) {
            if (activeDevice != dev) return;
            int fails = ++consecutivePollFailures;
            int maxFails = "PAUSED".equals(playerState) ? 20 : 5;
            if (fails >= maxFails) {
                Log.w(TAG, "DLNA TV unreachable after " + fails + " polls; auto-disconnecting " + dev.friendlyName);
                activeDevice = null;
                stopPolling();
                playerState = "IDLE";
                lastStreamUrl = "";
                lastIdleReason = "";
                lastHasNext = false;
                StreamProxyService.stop(context);
                listener.onCastEvent("disconnected", "Lost connection to " + dev.friendlyName);
                emitState();
            }
            return;
        }

        if (!transportOk || activeDevice != dev || castGen.get() != myGen) return;
        if (!"IDLE".equals(playerState)) {
            try {
                String pResp = soapCall(dev.avTransportControlUrl, AV_TRANSPORT_TYPE, "GetPositionInfo", "<InstanceID>0</InstanceID>");
                if (activeDevice != dev || castGen.get() != myGen) return;
                String rel = extractXmlTag(pResp, "RelTime");
                String abs = extractXmlTag(pResp, "AbsTime");
                String dur = extractXmlTag(pResp, "TrackDuration");
                double p = parseDlnaTime(rel);
                if (p < 0) p = parseDlnaTime(abs);
                double d = parseDlnaTime(dur);
                if (d > 0) durationSec = d;
                if (p >= 0) {
                    synchronized (seekLock) {
                        long now = System.currentTimeMillis();
                        boolean inGuard = now < seekGuardUntilMs;
                        boolean arrivedAtSeek = Math.abs(p - positionSec) <= 5.0;
                        if (!inGuard || arrivedAtSeek) {
                            positionSec = p;
                            lastPosUpdateMs = now;
                            if (arrivedAtSeek && inGuard) {
                                seekGuardUntilMs = 0L;
                            }
                        }
                    }
                }
            } catch (Exception ignored) {}
        }

        // Poll volume & mute only on connect and every 5th tick (~10s) to avoid throttling Samsung's UPnP daemon
        if (activeDevice == dev && castGen.get() == myGen && !dev.renderingControlUrl.isEmpty()
            && System.currentTimeMillis() >= volumeGuardUntilMs
            && (tick == 0 || tick % 5 == 0)) {
            try {
                String vResp = soapCall(dev.renderingControlUrl, RENDERING_CONTROL_TYPE, "GetVolume",
                    "<InstanceID>0</InstanceID><Channel>Master</Channel>");
                if (activeDevice != dev || castGen.get() != myGen || System.currentTimeMillis() < volumeGuardUntilMs) return;
                String volStr = extractXmlTag(vResp, "CurrentVolume");
                if (volStr != null && !volStr.isEmpty()) {
                    volume = Math.max(0.0, Math.min(1.0, Integer.parseInt(volStr.trim()) / 100.0));
                }
                String mResp = soapCall(dev.renderingControlUrl, RENDERING_CONTROL_TYPE, "GetMute",
                    "<InstanceID>0</InstanceID><Channel>Master</Channel>");
                if (activeDevice != dev || castGen.get() != myGen || System.currentTimeMillis() < volumeGuardUntilMs) return;
                String muteStr = extractXmlTag(mResp, "CurrentMute");
                if (muteStr != null && !muteStr.isEmpty()) {
                    String mLow = muteStr.trim().toLowerCase(Locale.ROOT);
                    muted = "1".equals(mLow) || "true".equals(mLow);
                }
            } catch (Exception ignored) {}
        }
    }

    private void startPolling() {
        if (polling) return;
        polling = true;
        handler.removeCallbacks(pollTask);
        handler.postDelayed(pollTask, 800L);
    }

    private void stopPolling() {
        polling = false;
        handler.removeCallbacks(pollTask);
    }

    private void emitState() {
        listener.onStateChanged(buildStateJson());
    }

    private static DlnaDevice fetchDeviceDescription(String location) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(location).openConnection();
            conn.setConnectTimeout(2500);
            conn.setReadTimeout(2500);
            if (conn.getResponseCode() != 200) return null;
            String xml = readStream(conn.getInputStream());
            String friendlyName = extractXmlTag(xml, "friendlyName");
            if (friendlyName == null || friendlyName.isEmpty()) return null;
            String udn = extractXmlTag(xml, "UDN");
            if (udn == null || udn.isEmpty()) udn = location;

            String avCtrl = findServiceControlUrl(xml, AV_TRANSPORT_TYPE, location);
            if (avCtrl == null || avCtrl.isEmpty()) return null;
            String rcCtrl = findServiceControlUrl(xml, RENDERING_CONTROL_TYPE, location);
            return new DlnaDevice(udn, friendlyName.trim(), location, avCtrl, rcCtrl == null ? "" : rcCtrl);
        } catch (Exception e) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static String findServiceControlUrl(String xml, String serviceType, String baseUrl) {
        Pattern p = Pattern.compile("<(?:[a-zA-Z0-9_-]+:)?service\\b[^>]*>(.*?)</(?:[a-zA-Z0-9_-]+:)?service>", Pattern.DOTALL | Pattern.CASE_INSENSITIVE);
        Matcher m = p.matcher(xml);
        while (m.find()) {
            String block = m.group(1);
            if (block != null && block.contains(serviceType)) {
                String ctrl = extractXmlTag(block, "controlURL");
                if (ctrl != null && !ctrl.isEmpty()) {
                    try {
                        return URI.create(baseUrl).resolve(ctrl.trim()).toString();
                    } catch (Exception e) {
                        return ctrl.trim();
                    }
                }
            }
        }
        return null;
    }

    private static String soapCall(String controlUrl, String serviceType, String action, String bodyInner) throws Exception {
        return soapCall(controlUrl, serviceType, action, bodyInner, 2500, 4000);
    }

    private static String soapCall(
        String controlUrl, String serviceType, String action, String bodyInner,
        int connectTimeoutMs, int readTimeoutMs
    ) throws Exception {
        String envelope = "<?xml version=\"1.0\" encoding=\"utf-8\"?>"
            + "<s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\" s:encodingStyle=\"http://schemas.xmlsoap.org/soap/encoding/\">"
            + "<s:Body><u:" + action + " xmlns:u=\"" + serviceType + "\">"
            + bodyInner
            + "</u:" + action + "></s:Body></s:Envelope>";
        byte[] bytes = envelope.getBytes(StandardCharsets.UTF_8);

        HttpURLConnection conn = (HttpURLConnection) new URL(controlUrl).openConnection();
        try {
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(connectTimeoutMs);
            conn.setReadTimeout(readTimeoutMs);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "text/xml; charset=\"utf-8\"");
            conn.setRequestProperty("SOAPACTION", "\"" + serviceType + "#" + action + "\"");
            conn.setFixedLengthStreamingMode(bytes.length);
            try (OutputStream out = conn.getOutputStream()) {
                out.write(bytes);
            }
            int code = conn.getResponseCode();
            InputStream in = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
            String resp = in != null ? readStream(in) : "";
            if (code >= 400) {
                String upnpCode = extractXmlTag(resp, "errorCode");
                String upnpDesc = extractXmlTag(resp, "errorDescription");
                String detail = (upnpCode != null && !upnpCode.isEmpty())
                    ? (" (" + upnpCode + (upnpDesc != null && !upnpDesc.isEmpty() ? ": " + upnpDesc : "") + ")")
                    : "";
                throw new Exception("SOAP HTTP " + code + detail);
            }
            return resp;
        } finally {
            conn.disconnect();
        }
    }

    static String buildDidlLite(String title, String url, String mime, String subtitleUrl) {
        return buildDidlLite(title, url, mime, subtitleUrl, -1L, -1L);
    }

    static String buildDidlLite(String title, String url, String mime, String subtitleUrl, long sizeBytes) {
        return buildDidlLite(title, url, mime, subtitleUrl, sizeBytes, -1L);
    }

    static String buildDidlLite(String title, String url, String mime, String subtitleUrl, long sizeBytes, long durationSec) {
        String proto = "http-get:*:" + mime + ":DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000";
        StringBuilder sb = new StringBuilder();
        sb.append("<DIDL-Lite xmlns=\"urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/\" ")
          .append("xmlns:dc=\"http://purl.org/dc/elements/1.1/\" ")
          .append("xmlns:upnp=\"urn:schemas-upnp-org:metadata-1-0/upnp/\" ")
          .append("xmlns:dlna=\"urn:schemas-dlna-org:metadata-1-0/\" ")
          .append("xmlns:sec=\"http://www.sec.co.kr/\">")
          .append("<item id=\"0\" parentID=\"-1\" restricted=\"1\">")
          .append("<dc:title>").append(xmlEscape(title)).append("</dc:title>")
          .append("<upnp:class>object.item.videoItem</upnp:class>")
          .append("<res protocolInfo=\"").append(xmlEscape(proto)).append("\"");
        if (sizeBytes > 0) {
            sb.append(" size=\"").append(sizeBytes).append("\"");
        }
        if (durationSec > 0) {
            sb.append(" duration=\"").append(formatDlnaTime(durationSec)).append("\"");
        }
        sb.append(">").append(xmlEscape(url)).append("</res>");
        if (subtitleUrl != null && !subtitleUrl.isEmpty()) {
            String subType = subtitleUrl.toLowerCase(Locale.ROOT).contains(".vtt") ? "vtt" : "srt";
            sb.append("<sec:CaptionInfoEx sec:type=\"").append(subType).append("\">").append(xmlEscape(subtitleUrl)).append("</sec:CaptionInfoEx>");
        }
        sb.append("</item></DIDL-Lite>");
        return sb.toString();
    }

    private static String extractHeader(String raw, String name) {
        for (String line : raw.split("\\r?\\n")) {
            int idx = line.indexOf(':');
            if (idx > 0 && line.substring(0, idx).trim().equalsIgnoreCase(name)) {
                return line.substring(idx + 1).trim();
            }
        }
        return null;
    }

    static String extractXmlTag(String xml, String tag) {
        if (xml == null) return null;
        Pattern p = Pattern.compile("<(?:[a-zA-Z0-9_-]+:)?" + tag + "\\b[^>]*>(.*?)</(?:[a-zA-Z0-9_-]+:)?" + tag + ">",
            Pattern.DOTALL | Pattern.CASE_INSENSITIVE);
        Matcher m = p.matcher(xml);
        if (!m.find()) return null;
        return m.group(1).trim()
            .replace("&amp;", "&")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&quot;", "\"")
            .replace("&apos;", "'");
    }

    static String formatDlnaTime(long totalSeconds) {
        long hrs = totalSeconds / 3600;
        long mins = (totalSeconds % 3600) / 60;
        long secs = totalSeconds % 60;
        return String.format(Locale.US, "%02d:%02d:%02d", hrs, mins, secs);
    }

    static String formatDlnaTimeShort(long totalSeconds) {
        long hrs = totalSeconds / 3600;
        long mins = (totalSeconds % 3600) / 60;
        long secs = totalSeconds % 60;
        return String.format(Locale.US, "%d:%02d:%02d", hrs, mins, secs);
    }

    static double parseDlnaTime(String str) {
        if (str == null) return -1;
        String[] parts = str.trim().split(":");
        if (parts.length != 3) return -1;
        try {
            return Integer.parseInt(parts[0]) * 3600.0
                + Integer.parseInt(parts[1]) * 60.0
                + Double.parseDouble(parts[2]);
        } catch (Exception e) {
            return -1;
        }
    }

    private static String xmlEscape(String s) {
        if (s == null) return "";
        return s.replace("&", "&amp;")
            .replace("<", "&lt;")
            .replace(">", "&gt;")
            .replace("\"", "&quot;")
            .replace("'", "&apos;");
    }

    private static String readStream(InputStream in) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        int total = 0;
        while ((n = in.read(buf)) != -1) {
            total += n;
            if (total > 2 * 1024 * 1024) break;
            out.write(buf, 0, n);
        }
        in.close();
        return out.toString(StandardCharsets.UTF_8.name());
    }
}
