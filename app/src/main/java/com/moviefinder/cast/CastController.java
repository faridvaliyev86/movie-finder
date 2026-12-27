package com.moviefinder.cast;

import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.mediarouter.app.MediaRouteChooserDialogFragment;
import androidx.mediarouter.app.MediaRouteControllerDialogFragment;
import androidx.mediarouter.app.MediaRouteDialogFactory;
import androidx.mediarouter.media.MediaRouteSelector;
import androidx.mediarouter.media.MediaRouter;

import com.google.android.gms.cast.Cast;
import com.google.android.gms.cast.CastDevice;
import com.google.android.gms.cast.MediaInfo;
import com.google.android.gms.cast.MediaLoadOptions;
import com.google.android.gms.cast.MediaMetadata;
import com.google.android.gms.cast.MediaStatus;
import com.google.android.gms.cast.MediaTrack;
import com.google.android.gms.cast.TextTrackStyle;
import com.google.android.gms.cast.framework.CastContext;
import com.google.android.gms.cast.framework.CastSession;
import com.google.android.gms.cast.framework.SessionManager;
import com.google.android.gms.cast.framework.SessionManagerListener;
import com.google.android.gms.cast.framework.media.RemoteMediaClient;
import com.google.android.gms.common.images.WebImage;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Manages Google Cast sessions, device picker dialogs, media loading,
 * subtitle tracks, and live playback state reporting to the WebView UI.
 */
public final class CastController {
    private static final String TAG = "CastController";

    public interface StateListener {
        void onStateChanged(JSONObject state);
        void onCastEvent(String type, String message);
    }

    public static final class PendingCastRequest {
        public final String url;
        public final String mp4Url;
        public final String title;
        public final String subtitle;
        public final String posterUrl;
        public final String contentType;
        public final String referer;
        public final String userAgent;
        public final String cookie;
        public final String subtitlesJson;
        public final int activeSubtitleIndex;
        public final int subtitleOffsetMs;
        public final double resumeSec;
        public final boolean useProxy;
        public final boolean hasNext;
        public final double durationSec;

        public PendingCastRequest(
            String url, String title, String subtitle, String posterUrl,
            String contentType, String referer, String userAgent, String cookie,
            String subtitlesJson, int activeSubtitleIndex, double resumeSec, boolean useProxy
        ) {
            this(url, "", title, subtitle, posterUrl, contentType, referer, userAgent, cookie,
                subtitlesJson, activeSubtitleIndex, 0, resumeSec, useProxy, false, 0.0);
        }

        public PendingCastRequest(
            String url, String title, String subtitle, String posterUrl,
            String contentType, String referer, String userAgent, String cookie,
            String subtitlesJson, int activeSubtitleIndex, int subtitleOffsetMs,
            double resumeSec, boolean useProxy, boolean hasNext
        ) {
            this(url, "", title, subtitle, posterUrl, contentType, referer, userAgent, cookie,
                subtitlesJson, activeSubtitleIndex, subtitleOffsetMs, resumeSec, useProxy, hasNext, 0.0);
        }

        public PendingCastRequest(
            String url, String mp4Url, String title, String subtitle, String posterUrl,
            String contentType, String referer, String userAgent, String cookie,
            String subtitlesJson, int activeSubtitleIndex, int subtitleOffsetMs,
            double resumeSec, boolean useProxy, boolean hasNext
        ) {
            this(url, mp4Url, title, subtitle, posterUrl, contentType, referer, userAgent, cookie,
                subtitlesJson, activeSubtitleIndex, subtitleOffsetMs, resumeSec, useProxy, hasNext, 0.0);
        }

        public PendingCastRequest(
            String url, String mp4Url, String title, String subtitle, String posterUrl,
            String contentType, String referer, String userAgent, String cookie,
            String subtitlesJson, int activeSubtitleIndex, int subtitleOffsetMs,
            double resumeSec, boolean useProxy, boolean hasNext, double durationSec
        ) {
            this.url = url;
            this.mp4Url = mp4Url == null ? "" : mp4Url;
            this.title = title;
            this.subtitle = subtitle;
            this.posterUrl = posterUrl;
            this.contentType = contentType;
            this.referer = referer;
            this.userAgent = userAgent;
            this.cookie = cookie;
            this.subtitlesJson = subtitlesJson;
            this.activeSubtitleIndex = activeSubtitleIndex;
            this.subtitleOffsetMs = subtitleOffsetMs;
            this.resumeSec = resumeSec;
            this.useProxy = useProxy;
            this.hasNext = hasNext;
            this.durationSec = Math.max(0.0, durationSec);
        }

        public PendingCastRequest withResumeSec(double nextResumeSec) {
            return new PendingCastRequest(
                url, mp4Url, title, subtitle, posterUrl, contentType, referer, userAgent, cookie,
                subtitlesJson, activeSubtitleIndex, subtitleOffsetMs, Math.max(0.0, nextResumeSec),
                useProxy, hasNext, durationSec
            );
        }
    }

    private final AppCompatActivity activity;
    private final StateListener listener;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService castWorker = Executors.newSingleThreadExecutor();
    private CastContext castContext;
    private SessionManager sessionManager;
    private volatile CastSession currentSession;
    private PendingCastRequest pendingCast;
    private PendingCastRequest lastCastRequest;
    private volatile double lastKnownPosSec = 0.0;
    private volatile String lastDeviceName = "";
    private volatile boolean connectedFlag = false;
    private volatile String cachedStateJson = "{\"connected\":false,\"playerState\":\"IDLE\"}";
    private String lastTitle = "";
    private String lastSubtitle = "";
    private String lastPosterUrl = "";
    private static final String PREFS_TV_CACHE = "mf_tv_cache";
    public static final String PREFS_SUB_STYLE = "mf_tv_sub_style";
    private String lastStreamUrl = "";
    private boolean lastHasNext = false;
    private double currentPlaybackRate = 1.0;
    private boolean polling;
    private boolean activityVisible = true;
    private boolean volumeKnown = false;
    private boolean userInitiatedDisconnect = false;
    private String lastConnectedRouteId = "";
    private long lastActiveMediaMs = 0L;
    private long lastHeartbeatMs = 0L;
    private long lastPauseKeepAliveMs = 0L;
    private long lastUnexpectedDisconnectMs = 0L;
    private double optimisticVolume = -1.0;
    private long optimisticVolumeUntilMs = 0L;
    private long pendingSeekTargetMs = -1L;
    private final java.util.concurrent.atomic.AtomicInteger castGen = new java.util.concurrent.atomic.AtomicInteger(0);
    private final Runnable flushSeekTask = () -> {
        long target = pendingSeekTargetMs;
        pendingSeekTargetMs = -1L;
        if (target < 0L) return;
        RemoteMediaClient client = getRemoteMediaClient();
        if (client != null) client.seek(target);
    };
    private int autoReconnectAttempts = 0;
    private static final long[] RECONNECT_DELAYS_MS = {2500L, 6000L, 12000L, 20000L, 30000L, 45000L, 60000L};
    private static final long MAX_FOREGROUND_RECONNECT_AGE_MS = 10L * 60L * 1000L;
    private MediaRouter.Callback passiveDiscoveryCallback;
    private boolean passiveDiscoveryActive = false;
    private volatile boolean holdingProxyForReconnect = false;
    private final Cast.Listener castVolumeListener = new Cast.Listener() {
        @Override
        public void onVolumeChanged() {
            volumeKnown = true;
            if (System.currentTimeMillis() >= optimisticVolumeUntilMs) {
                optimisticVolume = -1.0;
            }
            emitState();
        }
    };
    private final Runnable autoReconnectTask = new Runnable() {
        @Override
        public void run() {
            if (isConnected() || userInitiatedDisconnect) {
                autoReconnectAttempts = 0;
                holdingProxyForReconnect = false;
                if (!activityVisible) stopPassiveDiscovery();
                return;
            }
            if (lastConnectedRouteId.isEmpty() || autoReconnectAttempts >= RECONNECT_DELAYS_MS.length) {
                if (LocalStreamProxy.getInstance().isActivelyStreaming()) {
                    holdingProxyForReconnect = true;
                    startPassiveDiscovery();
                    handler.removeCallbacks(delayedProxyStopTask);
                    handler.postDelayed(delayedProxyStopTask, 30_000L);
                    return;
                }
                holdingProxyForReconnect = false;
                if (!activityVisible) stopPassiveDiscovery();
                lastCastRequest = null;
                listener.onCastEvent("disconnected", "Disconnected from TV");
                emitState();
                return;
            }
            startPassiveDiscovery();
            autoReconnectAttempts++;
            Log.i(TAG, "Auto-reconnecting Cast session (attempt " + autoReconnectAttempts + ")");
            boolean triggered = connectToRouteId(lastConnectedRouteId, null);
            if (!triggered) {
                if (autoReconnectAttempts < RECONNECT_DELAYS_MS.length) {
                    handler.postDelayed(this, RECONNECT_DELAYS_MS[autoReconnectAttempts]);
                } else if (LocalStreamProxy.getInstance().isActivelyStreaming()) {
                    holdingProxyForReconnect = true;
                    handler.removeCallbacks(delayedProxyStopTask);
                    handler.postDelayed(delayedProxyStopTask, 30_000L);
                } else {
                    holdingProxyForReconnect = false;
                    if (!activityVisible) stopPassiveDiscovery();
                    lastCastRequest = null;
                    listener.onCastEvent("disconnected", "Disconnected from TV");
                    emitState();
                }
            }
        }
    };
    private final Runnable delayedProxyStopTask = new Runnable() {
        @Override
        public void run() {
            if (isConnected()) {
                holdingProxyForReconnect = false;
                if (!activityVisible) stopPassiveDiscovery();
                return;
            }
            if (LocalStreamProxy.getInstance().isActivelyStreaming()) {
                // TV is still actively pulling video bytes/segments from our phone; keep proxy alive
                holdingProxyForReconnect = true;
                Log.i(TAG, "TV still streaming while Cast link dropped; extending proxy hold 30s");
                if (!userInitiatedDisconnect && !lastConnectedRouteId.isEmpty()) {
                    startPassiveDiscovery();
                    connectToRouteId(lastConnectedRouteId, null);
                }
                handler.postDelayed(this, 30_000L);
                return;
            }
            holdingProxyForReconnect = false;
            if (!activityVisible) stopPassiveDiscovery();
            StreamProxyService.stop(activity);
        }
    };

    private final Runnable pollTask = new Runnable() {
        @Override
        public void run() {
            if (!polling) return;
            long now = System.currentTimeMillis();
            RemoteMediaClient client = getRemoteMediaClient();
            if (client != null) {
                if (now - lastHeartbeatMs >= 45_000L) {
                    lastHeartbeatMs = now;
                    try { client.requestStatus(); } catch (Exception ignored) {}
                }
                // Gentle keep-alive every 4 minutes while paused to delay Chromecast's receiver idle timeout
                if (client.getPlayerState() == MediaStatus.PLAYER_STATE_PAUSED
                    && now - lastPauseKeepAliveMs >= 240_000L) {
                    lastPauseKeepAliveMs = now;
                    try { client.pause(); } catch (Exception ignored) {}
                }
            }
            emitState();
            // Slow down (not stop) while the app is in the background: lock-screen card and resume
            // position still need occasional updates, but 1s polling wastes battery when nobody looks.
            handler.postDelayed(this, activityVisible ? 1000L : 10_000L);
        }
    };

    private final RemoteMediaClient.Callback mediaCallback = new RemoteMediaClient.Callback() {
        @Override
        public void onStatusUpdated() {
            emitState();
        }

        @Override
        public void onMetadataUpdated() {
            emitState();
        }
    };

    private final SessionManagerListener<CastSession> sessionListener = new SessionManagerListener<CastSession>() {
        @Override
        public void onSessionStarting(@NonNull CastSession session) {
            handler.removeCallbacks(delayedProxyStopTask);
            listener.onCastEvent("connecting", "Connecting to TV...");
        }

        @Override
        public void onSessionStarted(@NonNull CastSession session, @NonNull String sessionId) {
            holdingProxyForReconnect = false;
            userInitiatedDisconnect = false;
            autoReconnectAttempts = 0;
            handler.removeCallbacks(autoReconnectTask);
            handler.removeCallbacks(delayedProxyStopTask);
            if (!activityVisible) stopPassiveDiscovery();
            attachSession(session);
            String name = getDeviceName(session);
            lastDeviceName = name;
            saveLastCastDevice(name);
            listener.onCastEvent("connected", "Connected to " + name);
            if (pendingCast != null) {
                PendingCastRequest req = pendingCast;
                pendingCast = null;
                castMedia(req);
            }
        }

        @Override
        public void onSessionStartFailed(@NonNull CastSession session, int error) {
            int reason = -1;
            try {
                if (castContext != null) reason = castContext.getCastReasonCodeForCastStatusCode(error);
            } catch (Exception ignored) {}
            Log.w(TAG, "Cast session start failed: status=" + error + " reason=" + reason);
            if (holdingProxyForReconnect && !lastConnectedRouteId.isEmpty()
                && autoReconnectAttempts < RECONNECT_DELAYS_MS.length) {
                startPassiveDiscovery();
                handler.removeCallbacks(autoReconnectTask);
                handler.postDelayed(autoReconnectTask, RECONNECT_DELAYS_MS[autoReconnectAttempts]);
                return;
            }
            if (LocalStreamProxy.getInstance().isActivelyStreaming()) {
                holdingProxyForReconnect = true;
                startPassiveDiscovery();
                handler.removeCallbacks(delayedProxyStopTask);
                handler.postDelayed(delayedProxyStopTask, 30_000L);
                return;
            }
            holdingProxyForReconnect = false;
            if (!activityVisible) stopPassiveDiscovery();
            pendingCast = null;
            String msg = error == 2252
                ? "TV Cast session busy (code 2252) - tap Cast again in a moment"
                : ("Could not connect to Cast device (code " + error + ")");
            listener.onCastEvent("error", msg);
            emitState();
        }

        @Override
        public void onSessionEnding(@NonNull CastSession session) {}

        @Override
        public void onSessionEnded(@NonNull CastSession session, int error) {
            detachSession();
            handler.removeCallbacks(delayedProxyStopTask);
            handler.removeCallbacks(autoReconnectTask);
            if (!userInitiatedDisconnect && lastCastRequest != null && lastKnownPosSec > 5.0) {
                lastCastRequest = lastCastRequest.withResumeSec(lastKnownPosSec);
            }
            boolean recentlyActive = (System.currentTimeMillis() - lastActiveMediaMs) < 90_000L;
            boolean proxyActive = LocalStreamProxy.getInstance().isActivelyStreaming();
            boolean hasPausedMovie = !userInitiatedDisconnect && lastCastRequest != null;
            boolean unexpectedDrop = !userInitiatedDisconnect && (error != 0 || proxyActive || recentlyActive || hasPausedMovie);
            userInitiatedDisconnect = false;
            if (!unexpectedDrop) {
                holdingProxyForReconnect = false;
                lastCastRequest = null;
                lastUnexpectedDisconnectMs = 0L;
                StreamProxyService.stop(activity);
                listener.onCastEvent("disconnected", "Disconnected from TV");
            } else {
                // Keep local stream proxy alive during unexpected or pause-idle drops and silently rejoin the TV
                holdingProxyForReconnect = true;
                lastUnexpectedDisconnectMs = System.currentTimeMillis();
                Log.w(TAG, "Cast session ended unexpectedly (code " + error + "), holding proxy & auto-reconnecting");
                startPassiveDiscovery();
                handler.postDelayed(delayedProxyStopTask, 90_000L);
                if (!lastConnectedRouteId.isEmpty() && autoReconnectAttempts < RECONNECT_DELAYS_MS.length) {
                    handler.postDelayed(autoReconnectTask, RECONNECT_DELAYS_MS[autoReconnectAttempts]);
                } else if (!proxyActive) {
                    holdingProxyForReconnect = false;
                    if (!activityVisible) stopPassiveDiscovery();
                    lastCastRequest = null;
                    listener.onCastEvent("disconnected", "Disconnected from TV");
                }
            }
            emitState();
        }

        @Override
        public void onSessionResuming(@NonNull CastSession session, @NonNull String sessionId) {
            holdingProxyForReconnect = false;
            handler.removeCallbacks(autoReconnectTask);
            handler.removeCallbacks(delayedProxyStopTask);
        }

        @Override
        public void onSessionResumed(@NonNull CastSession session, boolean wasSuspended) {
            holdingProxyForReconnect = false;
            userInitiatedDisconnect = false;
            autoReconnectAttempts = 0;
            handler.removeCallbacks(autoReconnectTask);
            handler.removeCallbacks(delayedProxyStopTask);
            if (!activityVisible) stopPassiveDiscovery();
            attachSession(session);
            if (pendingCast != null) {
                PendingCastRequest req = pendingCast;
                pendingCast = null;
                castMedia(req);
            }
            emitState();
        }

        @Override
        public void onSessionResumeFailed(@NonNull CastSession session, int error) {
            holdingProxyForReconnect = false;
            handler.removeCallbacks(delayedProxyStopTask);
            detachSession();
            emitState();
        }

        @Override
        public void onSessionSuspended(@NonNull CastSession session, int reason) {
            holdingProxyForReconnect = true;
            handler.removeCallbacks(delayedProxyStopTask);
            handler.postDelayed(delayedProxyStopTask, 90_000L);
            emitState();
        }
    };

    private void saveLastCastDevice(String friendlyName) {
        try {
            MediaRouter.RouteInfo route = MediaRouter.getInstance(activity).getSelectedRoute();
            String routeId = (route != null && !route.isDefault()) ? route.getId() : "";
            activity.getSharedPreferences(PREFS_TV_CACHE, android.content.Context.MODE_PRIVATE)
                .edit()
                .putString("last_protocol", "cast")
                .putString("last_name", friendlyName == null ? "Google TV" : friendlyName)
                .putString("last_cast_route_id", routeId)
                .apply();
        } catch (Exception ignored) {}
    }

    public MediaRouteSelector getRouteSelector() {
        try {
            return castContext != null ? castContext.getMergedSelector() : null;
        } catch (Exception e) {
            return null;
        }
    }

    public JSONArray getDiscoveredRoutesJson() {
        JSONArray arr = new JSONArray();
        if (castContext == null) return arr;
        try {
            MediaRouteSelector selector = castContext.getMergedSelector();
            MediaRouter router = MediaRouter.getInstance(activity);
            if (selector == null || router == null) return arr;
            for (MediaRouter.RouteInfo r : router.getRoutes()) {
                if (r == null || r.isDefault() || !r.isEnabled() || !r.matchesSelector(selector)) continue;
                JSONObject o = new JSONObject();
                o.put("id", r.getId());
                o.put("name", r.getName() != null ? r.getName() : "Google TV");
                o.put("protocol", "cast");
                o.put("selected", r.isSelected());
                arr.put(o);
            }
        } catch (Exception ignored) {}
        return arr;
    }

    static boolean matchesRouteId(String targetRouteId, String candidateRouteId) {
        if (targetRouteId == null || candidateRouteId == null) return false;
        String target = targetRouteId.trim();
        String candidate = candidateRouteId.trim();
        if (target.isEmpty() || candidate.isEmpty()) return false;
        if (target.equals(candidate)) return true;
        int tColon = target.lastIndexOf(':');
        int cColon = candidate.lastIndexOf(':');
        if (tColon > 0 && cColon > 0 && tColon < target.length() - 1 && cColon < candidate.length() - 1) {
            return target.substring(tColon + 1).equals(candidate.substring(cColon + 1));
        }
        return false;
    }

    public boolean connectToRouteId(String routeId, PendingCastRequest optionalReq) {
        if (castContext == null || routeId == null || routeId.isEmpty()) return false;
        try {
            MediaRouteSelector selector = castContext.getMergedSelector();
            MediaRouter router = MediaRouter.getInstance(activity);
            if (selector == null || router == null) return false;
            for (MediaRouter.RouteInfo r : router.getRoutes()) {
                if (r != null && !r.isDefault() && r.isEnabled() && r.matchesSelector(selector)
                    && matchesRouteId(routeId, r.getId())) {
                    if (optionalReq != null) pendingCast = optionalReq;
                    router.selectRoute(r);
                    return true;
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "connectToRouteId failed: " + e.getMessage());
        }
        return false;
    }

    public void setActivityVisible(boolean visible) {
        activityVisible = visible;
        if (visible) {
            startPassiveDiscovery();
            // If the TV dropped recently while paused in the background, quietly re-establish the Cast link.
            // Expire after 10 minutes so reopening the app hours later never hijacks the TV.
            boolean recentUnexpectedDrop = lastUnexpectedDisconnectMs > 0L
                && (System.currentTimeMillis() - lastUnexpectedDisconnectMs) <= MAX_FOREGROUND_RECONNECT_AGE_MS;
            if (!isConnected() && !userInitiatedDisconnect && lastCastRequest != null
                && !lastConnectedRouteId.isEmpty() && recentUnexpectedDrop) {
                autoReconnectAttempts = 0;
                handler.removeCallbacks(autoReconnectTask);
                handler.postDelayed(autoReconnectTask, 900L);
            } else if (!isConnected() && lastCastRequest != null && !recentUnexpectedDrop) {
                lastCastRequest = null;
            }
        } else if (!holdingProxyForReconnect) {
            stopPassiveDiscovery();
        }
        if (visible && polling) {
            handler.removeCallbacks(pollTask);
            handler.post(pollTask);
        }
    }

    public void startPassiveDiscovery() {
        if (passiveDiscoveryActive || castContext == null) return;
        try {
            MediaRouteSelector selector = castContext.getMergedSelector();
            MediaRouter router = MediaRouter.getInstance(activity);
            if (selector == null || router == null) return;
            if (passiveDiscoveryCallback == null) {
                passiveDiscoveryCallback = new MediaRouter.Callback() {
                    private void maybeReconnectForRoute(MediaRouter.RouteInfo route) {
                        if (!holdingProxyForReconnect || isConnected() || userInitiatedDisconnect || route == null) return;
                        if (matchesRouteId(lastConnectedRouteId, route.getId())) {
                            Log.i(TAG, "Target TV route returned; reconnecting Cast session");
                            handler.removeCallbacks(autoReconnectTask);
                            handler.postDelayed(() -> {
                                if (holdingProxyForReconnect && !isConnected() && !userInitiatedDisconnect) {
                                    connectToRouteId(route.getId(), null);
                                }
                            }, 300L);
                        }
                    }

                    @Override
                    public void onRouteAdded(@NonNull MediaRouter router, @NonNull MediaRouter.RouteInfo route) {
                        maybeReconnectForRoute(route);
                    }

                    @Override
                    public void onRouteChanged(@NonNull MediaRouter router, @NonNull MediaRouter.RouteInfo route) {
                        maybeReconnectForRoute(route);
                    }
                };
            }
            router.addCallback(selector, passiveDiscoveryCallback, MediaRouter.CALLBACK_FLAG_REQUEST_DISCOVERY);
            passiveDiscoveryActive = true;
        } catch (Exception ignored) {}
    }

    public void stopPassiveDiscovery() {
        if (!passiveDiscoveryActive || passiveDiscoveryCallback == null) return;
        passiveDiscoveryActive = false;
        try {
            MediaRouter.getInstance(activity).removeCallback(passiveDiscoveryCallback);
        } catch (Exception ignored) {}
    }

    public CastController(AppCompatActivity activity, StateListener listener) {
        this.activity = activity;
        this.listener = listener;
        try {
            castContext = CastContext.getSharedInstance(activity);
            sessionManager = castContext.getSessionManager();
            sessionManager.addSessionManagerListener(sessionListener, CastSession.class);
            CastSession existing = sessionManager.getCurrentCastSession();
            if (existing != null && existing.isConnected()) {
                attachSession(existing);
            }
        } catch (Exception e) {
            Log.e(TAG, "CastContext init failed: " + e.getMessage());
        }
    }

    public void onResume() {
        activityVisible = true;
        CastSession existing = null;
        if (sessionManager != null) {
            existing = sessionManager.getCurrentCastSession();
            if (existing != null && existing.isConnected()) {
                attachSession(existing);
                if (pendingCast != null) {
                    PendingCastRequest req = pendingCast;
                    pendingCast = null;
                    castMedia(req);
                }
            } else if (currentSession != null) {
                detachSession();
            }
        }
        if (!isConnected() && (existing == null || !existing.isConnecting())) pendingCast = null;
        emitState();
    }

    public void onPause() {
        // Keep sessionListener registered while backgrounded/locked so unexpected Cast drops
        // and session resumptions are handled without losing the local stream proxy grace window.
    }

    public void onDestroy() {
        holdingProxyForReconnect = false;
        userInitiatedDisconnect = true;
        stopPassiveDiscovery();
        handler.removeCallbacks(autoReconnectTask);
        handler.removeCallbacks(delayedProxyStopTask);
        stopPolling();
        if (sessionManager != null) {
            try {
                sessionManager.removeSessionManagerListener(sessionListener, CastSession.class);
            } catch (Exception ignored) {}
        }
        castWorker.shutdownNow();
        if (currentSession != null) {
            try { currentSession.removeCastListener(castVolumeListener); } catch (Exception ignored) {}
            if (currentSession.getRemoteMediaClient() != null) {
                currentSession.getRemoteMediaClient().unregisterCallback(mediaCallback);
            }
        }
    }

    public boolean isHoldingProxyForReconnect() {
        return holdingProxyForReconnect;
    }

    public boolean isConnected() {
        return connectedFlag;
    }

    public String getCachedStateJson() {
        return cachedStateJson;
    }

    public void openCastPicker() {
        activity.runOnUiThread(() -> {
            if (castContext == null) {
                listener.onCastEvent("error", "Google Play Services Cast is unavailable on this device.");
                return;
            }
            try {
                if (isConnected()) {
                    MediaRouteControllerDialogFragment f =
                        MediaRouteDialogFactory.getDefault().onCreateControllerDialogFragment();
                    f.show(activity.getSupportFragmentManager(), "cast_controller");
                } else {
                    MediaRouteSelector selector = castContext.getMergedSelector();
                    if (selector == null) {
                        listener.onCastEvent("error", "No Cast selector available.");
                        return;
                    }
                    MediaRouteChooserDialogFragment f =
                        MediaRouteDialogFactory.getDefault().onCreateChooserDialogFragment();
                    f.setRouteSelector(selector);
                    f.show(activity.getSupportFragmentManager(), "cast_chooser");
                }
            } catch (Exception e) {
                Log.e(TAG, "Failed to open Cast picker", e);
                listener.onCastEvent("error", "Could not open Cast picker: " + e.getMessage());
            }
        });
    }

    public void castMedia(PendingCastRequest req) {
        activity.runOnUiThread(() -> {
            if (!isConnected()) {
                pendingCast = req;
                listener.onCastEvent("info", "Select your TV to start casting...");
                openCastPicker();
                return;
            }
            startCastMediaOnWorker(req, false);
        });
    }

    private TextTrackStyle buildSavedTextTrackStyle() {
        android.content.SharedPreferences sp = activity.getSharedPreferences(PREFS_SUB_STYLE, android.content.Context.MODE_PRIVATE);
        float fontScale = sp.getFloat("fontScale", 1.15f);
        int colorMode = sp.getInt("colorMode", 0); // 0=white, 1=yellow
        int bgMode = sp.getInt("bgMode", 1); // 0=none, 1=semi, 2=solid
        TextTrackStyle style = new TextTrackStyle();
        style.setFontScale(Math.max(0.75f, Math.min(2.0f, fontScale)));
        style.setForegroundColor(colorMode == 1 ? 0xFFFFE047 : 0xFFFFFFFF);
        style.setBackgroundColor(bgMode == 0 ? 0x00000000 : (bgMode == 2 ? 0xE6000000 : 0x99000000));
        style.setEdgeType(TextTrackStyle.EDGE_TYPE_DROP_SHADOW);
        style.setEdgeColor(0xCC000000);
        style.setFontGenericFamily(TextTrackStyle.FONT_FAMILY_SANS_SERIF);
        return style;
    }

    public String getSubtitleStyleJson() {
        android.content.SharedPreferences sp = activity.getSharedPreferences(PREFS_SUB_STYLE, android.content.Context.MODE_PRIVATE);
        JSONObject o = new JSONObject();
        try {
            o.put("fontScale", sp.getFloat("fontScale", 1.15f));
            o.put("colorMode", sp.getInt("colorMode", 0));
            o.put("bgMode", sp.getInt("bgMode", 1));
        } catch (Exception ignored) {}
        return o.toString();
    }

    public void setSubtitleStyle(float fontScale, int colorMode, int bgMode) {
        activity.getSharedPreferences(PREFS_SUB_STYLE, android.content.Context.MODE_PRIVATE)
            .edit()
            .putFloat("fontScale", Math.max(0.75f, Math.min(2.0f, fontScale)))
            .putInt("colorMode", colorMode)
            .putInt("bgMode", bgMode)
            .apply();
        activity.runOnUiThread(() -> {
            RemoteMediaClient client = getRemoteMediaClient();
            if (client != null) {
                try {
                    client.setTextTrackStyle(buildSavedTextTrackStyle());
                } catch (Exception ignored) {}
            }
        });
    }

    public void setPlaybackRate(double rate) {
        final double clamped = Math.max(0.5, Math.min(2.0, rate));
        currentPlaybackRate = clamped;
        activity.runOnUiThread(() -> {
            RemoteMediaClient client = getRemoteMediaClient();
            if (client != null) {
                try {
                    client.setPlaybackRate(clamped);
                    emitState();
                } catch (Exception ignored) {}
            }
        });
    }

    private void startCastMediaOnWorker(PendingCastRequest req, boolean forceMp4) {
        if (castWorker.isShutdown()) return;
        final int myGen = forceMp4 ? castGen.get() : castGen.incrementAndGet();
        try {
            castWorker.execute(() -> {
            try {
                String rawUrl = (forceMp4 && !req.mp4Url.isEmpty()) ? req.mp4Url : req.url;
                String streamUrlToCast = rawUrl;
                String mime = forceMp4 ? "video/mp4" : resolveMimeType(rawUrl, req.contentType);
                List<MediaTrack> tracks = new ArrayList<>();

                if (req.useProxy) {
                    StreamProxyService.start(activity, req.title);
                    LocalStreamProxy proxy = LocalStreamProxy.getInstance();
                    proxy.start();
                    LocalStreamProxy.StreamConfig cfg = new LocalStreamProxy.StreamConfig(
                        rawUrl, req.referer, req.userAgent, req.cookie, mime
                    );
                    String extHint = mime.contains("mpegurl") ? ".m3u8"
                        : (mime.contains("mp2t") ? ".ts" : (mime.contains("webm") ? ".webm" : ".mp4"));
                    streamUrlToCast = proxy.registerStream(cfg, extHint);
                }

                long matchedActiveTrackId = -1L;
                if (req.subtitlesJson != null && !req.subtitlesJson.isEmpty()) {
                    try {
                        JSONArray arr = new JSONArray(req.subtitlesJson);
                        for (int i = 0; i < arr.length(); i++) {
                            JSONObject sub = arr.optJSONObject(i);
                            if (sub == null) continue;
                            String subUrl = sub.optString("url", "");
                            if (subUrl.isEmpty()) continue;
                            String label = sub.optString("label", "Subtitle " + (i + 1));
                            String lang = sub.optString("lang", "en");
                            String castSubUrl = subUrl;
                            if (req.useProxy) {
                                boolean externalSub = subUrl.contains("strem.io");
                                LocalStreamProxy.StreamConfig subCfg = new LocalStreamProxy.StreamConfig(
                                    subUrl, externalSub ? "" : req.referer, req.userAgent,
                                    externalSub ? "" : req.cookie, "text/vtt", req.subtitleOffsetMs
                                );
                                castSubUrl = LocalStreamProxy.getInstance().registerStream(subCfg, ".vtt");
                            }
                            long trackId = i + 1L;
                            MediaTrack track = new MediaTrack.Builder(trackId, MediaTrack.TYPE_TEXT)
                                .setName(label)
                                .setSubtype(MediaTrack.SUBTYPE_SUBTITLES)
                                .setContentId(castSubUrl)
                                .setContentType("text/vtt")
                                .setLanguage(lang)
                                .build();
                            tracks.add(track);
                            if (i == req.activeSubtitleIndex) {
                                matchedActiveTrackId = trackId;
                            }
                        }
                    } catch (Exception ignored) {
                    }
                }

                MediaMetadata metadata = new MediaMetadata(MediaMetadata.MEDIA_TYPE_MOVIE);
                metadata.putString(MediaMetadata.KEY_TITLE,
                    (req.title == null || req.title.isEmpty()) ? "Movie Finder" : req.title);
                if (req.subtitle != null && !req.subtitle.isEmpty()) {
                    metadata.putString(MediaMetadata.KEY_SUBTITLE, req.subtitle);
                }
                if (req.posterUrl != null && req.posterUrl.startsWith("http")) {
                    metadata.addImage(new WebImage(Uri.parse(req.posterUrl)));
                }

                MediaInfo.Builder mediaBuilder = new MediaInfo.Builder(streamUrlToCast)
                    .setStreamType(MediaInfo.STREAM_TYPE_BUFFERED)
                    .setContentType(mime)
                    .setMetadata(metadata);
                if (!tracks.isEmpty()) {
                    mediaBuilder.setMediaTracks(tracks);
                    mediaBuilder.setTextTrackStyle(buildSavedTextTrackStyle());
                }
                MediaInfo mediaInfo = mediaBuilder.build();

                MediaLoadOptions.Builder loadOpts = new MediaLoadOptions.Builder()
                    .setAutoplay(true)
                    .setPlaybackRate(currentPlaybackRate);
                if (req.resumeSec > 5.0) {
                    loadOpts.setPlayPosition((long) (req.resumeSec * 1000.0));
                }
                if (matchedActiveTrackId > 0L) {
                    loadOpts.setActiveTrackIds(new long[]{matchedActiveTrackId});
                }

                final String nextTitle = req.title == null ? "" : req.title;
                final String nextSubtitle = req.subtitle == null ? "" : req.subtitle;
                final String nextPoster = req.posterUrl == null ? "" : req.posterUrl;
                final String nextStream = rawUrl;
                final boolean nextHasNext = req.hasNext;

                activity.runOnUiThread(() -> {
                    if (castGen.get() != myGen) return;
                    RemoteMediaClient client = getRemoteMediaClient();
                    if (client == null) {
                        listener.onCastEvent("error", "Lost connection to TV.");
                        return;
                    }
                    lastCastRequest = req;
                    lastKnownPosSec = Math.max(0.0, req.resumeSec);
                    lastPauseKeepAliveMs = System.currentTimeMillis();
                    lastTitle = nextTitle;
                    lastSubtitle = nextSubtitle;
                    lastPosterUrl = nextPoster;
                    lastStreamUrl = nextStream;
                    lastHasNext = nextHasNext;
                    client.load(mediaInfo, loadOpts.build()).setResultCallback(result -> {
                        if (castGen.get() != myGen || result.getStatus().isCanceled()) return;
                        if (result.getStatus().isSuccess()) {
                            try { client.setTextTrackStyle(buildSavedTextTrackStyle()); } catch (Exception ignored) {}
                            listener.onCastEvent("casting", "Playing on " + getDeviceName(currentSession));
                            emitState();
                        } else if (!forceMp4 && !req.mp4Url.isEmpty() && !req.mp4Url.equals(req.url)) {
                            Log.w(TAG, "Cast HLS load failed, retrying MP4 fallback");
                            listener.onCastEvent("info", "Switching TV to MP4 fallback...");
                            startCastMediaOnWorker(req, true);
                        } else {
                            String err = result.getStatus().getStatusMessage();
                            listener.onCastEvent("error", "TV could not load stream" + (err != null ? ": " + err : ""));
                        }
                    });
                });
            } catch (Exception e) {
                Log.e(TAG, "castMedia error", e);
                listener.onCastEvent("error", "Cast failed: " + e.getMessage());
            }
        });
        } catch (java.util.concurrent.RejectedExecutionException ignored) {}
    }

    public void togglePlayPause() {
        activity.runOnUiThread(() -> {
            RemoteMediaClient client = getRemoteMediaClient();
            if (client != null) {
                int st = client.getPlayerState();
                boolean hasMedia = client.getMediaInfo() != null
                    && st != MediaStatus.PLAYER_STATE_IDLE
                    && st != MediaStatus.PLAYER_STATE_UNKNOWN;
                if (hasMedia) {
                    lastPauseKeepAliveMs = System.currentTimeMillis();
                    client.togglePlayback();
                    return;
                }
                // Connected to TV, but Chromecast's receiver timed out to IDLE during a long pause:
                // reload and resume at the exact paused timestamp!
                if (lastCastRequest != null) {
                    PendingCastRequest resumeReq = lastCastRequest.withResumeSec(lastKnownPosSec);
                    listener.onCastEvent("info", "Resuming on " + getDeviceName(currentSession) + "...");
                    startCastMediaOnWorker(resumeReq, false);
                    return;
                }
            }
            // TV disconnected during a long pause: reconnect to the same TV & resume right where we paused!
            if (!userInitiatedDisconnect && lastCastRequest != null && !lastConnectedRouteId.isEmpty()) {
                PendingCastRequest resumeReq = lastCastRequest.withResumeSec(lastKnownPosSec);
                String targetName = lastDeviceName.isEmpty() ? "TV" : lastDeviceName;
                listener.onCastEvent("connecting", "Reconnecting to " + targetName + "...");
                if (!connectToRouteId(lastConnectedRouteId, resumeReq)) {
                    castMedia(resumeReq);
                }
            }
        });
    }

    public void stopPlayback() {
        activity.runOnUiThread(() -> {
            castGen.incrementAndGet();
            handler.removeCallbacks(flushSeekTask);
            pendingSeekTargetMs = -1L;
            lastCastRequest = null;
            lastKnownPosSec = 0.0;
            RemoteMediaClient client = getRemoteMediaClient();
            if (client != null) {
                client.stop();
            }
            emitState();
        });
    }

    public void seekTo(double seconds) {
        activity.runOnUiThread(() -> {
            RemoteMediaClient client = getRemoteMediaClient();
            if (client != null) {
                long ms = Math.max(0L, (long) (seconds * 1000.0));
                client.seek(ms);
            }
        });
    }

    public void seekBy(double deltaSeconds) {
        activity.runOnUiThread(() -> {
            RemoteMediaClient client = getRemoteMediaClient();
            if (client != null) {
                long base = pendingSeekTargetMs >= 0L ? pendingSeekTargetMs : client.getApproximateStreamPosition();
                long duration = client.getStreamDuration();
                long target = Math.max(0L, base + (long) (deltaSeconds * 1000.0));
                if (duration > 0) {
                    target = Math.min(duration, target);
                }
                pendingSeekTargetMs = target;
                handler.removeCallbacks(flushSeekTask);
                handler.postDelayed(flushSeekTask, 280L);
            }
        });
    }

    public void setVolume(double level) {
        activity.runOnUiThread(() -> {
            if (currentSession != null && currentSession.isConnected()) {
                try {
                    double clamped = Math.max(0.0, Math.min(1.0, level));
                    volumeKnown = true;
                    optimisticVolume = clamped;
                    optimisticVolumeUntilMs = System.currentTimeMillis() + 1500L;
                    currentSession.setVolume(clamped);
                    emitState();
                } catch (Exception ignored) {
                }
            }
        });
    }

    public void adjustVolume(double delta) {
        activity.runOnUiThread(() -> {
            if (currentSession != null && currentSession.isConnected()) {
                try {
                    if (currentSession.isMute()) {
                        currentSession.setMute(false);
                    }
                    long now = System.currentTimeMillis();
                    double base = (now < optimisticVolumeUntilMs && optimisticVolume >= 0.0)
                        ? optimisticVolume
                        : (volumeKnown ? currentSession.getVolume() : 0.5);
                    double next = Math.max(0.0, Math.min(1.0, base + delta));
                    volumeKnown = true;
                    optimisticVolume = next;
                    optimisticVolumeUntilMs = now + 1500L;
                    currentSession.setVolume(next);
                    emitState();
                } catch (Exception ignored) {
                }
            }
        });
    }

    public void toggleMute() {
        activity.runOnUiThread(() -> {
            if (currentSession != null && currentSession.isConnected()) {
                try {
                    currentSession.setMute(!currentSession.isMute());
                    emitState();
                } catch (Exception ignored) {
                }
            }
        });
    }

    public void setSubtitleTrack(long trackId) {
        activity.runOnUiThread(() -> {
            RemoteMediaClient client = getRemoteMediaClient();
            if (client != null) {
                long[] ids = trackId > 0 ? new long[]{trackId} : new long[]{};
                client.setActiveMediaTracks(ids);
                emitState();
            }
        });
    }

    public void disconnect() {
        activity.runOnUiThread(() -> {
            castGen.incrementAndGet();
            handler.removeCallbacks(flushSeekTask);
            pendingSeekTargetMs = -1L;
            userInitiatedDisconnect = true;
            holdingProxyForReconnect = false;
            autoReconnectAttempts = 0;
            handler.removeCallbacks(autoReconnectTask);
            handler.removeCallbacks(delayedProxyStopTask);
            if (!activityVisible) stopPassiveDiscovery();
            pendingCast = null;
            lastCastRequest = null;
            lastKnownPosSec = 0.0;
            boolean endedViaSessionManager = false;
            try {
                RemoteMediaClient client = getRemoteMediaClient();
                if (client != null) {
                    client.stop();
                }
            } catch (Exception ignored) {
            }
            try {
                if (sessionManager != null && sessionManager.getCurrentCastSession() != null) {
                    // Let endCurrentSession(true) send STOP to the TV receiver before unselecting the route.
                    // Calling MediaRouter.unselect() immediately afterwards aborts the STOP message, leaving
                    // the receiver app alive in the background on Google TV.
                    sessionManager.endCurrentSession(true);
                    endedViaSessionManager = true;
                }
            } catch (Exception ignored) {
            }
            if (!endedViaSessionManager) {
                try {
                    MediaRouter router = MediaRouter.getInstance(activity);
                    if (!router.getSelectedRoute().isDefault()) {
                        router.unselect(MediaRouter.UNSELECT_REASON_DISCONNECTED);
                    }
                } catch (Exception ignored) {
                }
            }
            holdingProxyForReconnect = false;
            handler.removeCallbacks(delayedProxyStopTask);
            detachSession();
            StreamProxyService.stop(activity);
            listener.onCastEvent("disconnected", "Disconnected from TV");
            emitState();
        });
    }

    public JSONObject buildStateJson() {
        JSONObject obj = new JSONObject();
        try {
            CastSession session = currentSession;
            boolean connected = session != null && isConnected();
            obj.put("connected", connected);
            obj.put("deviceName", connected ? getDeviceName(session) : "");
            double rawVol = connected ? session.getVolume() : 0.5;
            if (connected && !Double.isNaN(rawVol) && rawVol > 0.001) {
                volumeKnown = true;
            }
            double effVol = (connected && System.currentTimeMillis() < optimisticVolumeUntilMs && optimisticVolume >= 0.0)
                ? optimisticVolume
                : rawVol;
            obj.put("volume", connected ? (volumeKnown ? effVol : -1.0) : 0.5);
            obj.put("muted", connected && session.isMute());

            RemoteMediaClient client = connected ? session.getRemoteMediaClient() : null;
            if (connected && client != null) {
                int state = client.getPlayerState();
                MediaInfo info = client.getMediaInfo();
                boolean hasMedia = info != null && state != MediaStatus.PLAYER_STATE_IDLE && state != MediaStatus.PLAYER_STATE_UNKNOWN;
                double livePosSec = hasMedia ? Math.max(0.0, client.getApproximateStreamPosition() / 1000.0) : 0.0;
                if (hasMedia) {
                    lastActiveMediaMs = System.currentTimeMillis();
                    if (livePosSec > 1.0) lastKnownPosSec = livePosSec;
                }
                obj.put("playerState", hasMedia ? playerStateName(state) : "IDLE");
                obj.put("positionSec", livePosSec);
                long dur = hasMedia ? client.getStreamDuration() : 0L;
                obj.put("durationSec", dur > 0 ? dur / 1000.0 : 0.0);

                String title = hasMedia ? lastTitle : "";
                String subtitle = hasMedia ? lastSubtitle : "";
                String poster = hasMedia ? lastPosterUrl : "";
                JSONArray tracksJson = new JSONArray();
                if (hasMedia && info != null) {
                    MediaMetadata meta = info.getMetadata();
                    if (meta != null) {
                        if (meta.containsKey(MediaMetadata.KEY_TITLE)) {
                            title = meta.getString(MediaMetadata.KEY_TITLE);
                        }
                        if (meta.containsKey(MediaMetadata.KEY_SUBTITLE)) {
                            subtitle = meta.getString(MediaMetadata.KEY_SUBTITLE);
                        }
                        if (meta.hasImages()) {
                            poster = meta.getImages().get(0).getUrl().toString();
                        }
                    }
                    List<MediaTrack> tracks = info.getMediaTracks();
                    if (tracks != null) {
                        for (MediaTrack t : tracks) {
                            if (t.getType() == MediaTrack.TYPE_TEXT) {
                                JSONObject tj = new JSONObject();
                                tj.put("id", t.getId());
                                tj.put("name", t.getName() != null ? t.getName() : ("Track " + t.getId()));
                                tracksJson.put(tj);
                            }
                        }
                    }
                }
                obj.put("title", title == null ? "" : title);
                obj.put("subtitle", subtitle == null ? "" : subtitle);
                obj.put("posterUrl", poster == null ? "" : poster);
                obj.put("streamUrl", lastStreamUrl);
                obj.put("tracks", tracksJson);

                long activeTrack = -1;
                String idleReason = "";
                MediaStatus status = client.getMediaStatus();
                if (status != null) {
                    if (status.getActiveTrackIds() != null && status.getActiveTrackIds().length > 0) {
                        activeTrack = status.getActiveTrackIds()[0];
                    }
                    if (state == MediaStatus.PLAYER_STATE_IDLE && status.getIdleReason() == MediaStatus.IDLE_REASON_FINISHED) {
                        idleReason = "FINISHED";
                        lastCastRequest = null;
                        lastKnownPosSec = 0.0;
                    }
                }
                obj.put("activeTrackId", activeTrack);
                obj.put("idleReason", idleReason);
                obj.put("hasNext", lastHasNext);
                double rate = (status != null && status.getPlaybackRate() > 0.0) ? status.getPlaybackRate() : currentPlaybackRate;
                obj.put("playbackRate", rate);
                obj.put("protocol", "cast");
            } else {
                obj.put("playerState", "IDLE");
                obj.put("positionSec", 0);
                obj.put("durationSec", 0);
                obj.put("title", "");
                obj.put("subtitle", "");
                obj.put("posterUrl", "");
                obj.put("streamUrl", "");
                obj.put("tracks", new JSONArray());
                obj.put("activeTrackId", -1);
                obj.put("idleReason", "");
                obj.put("hasNext", false);
                obj.put("playbackRate", 1.0);
                obj.put("protocol", "");
            }
        } catch (Exception ignored) {
        }
        return obj;
    }

    private void attachSession(CastSession session) {
        if (currentSession != null) {
            try { currentSession.removeCastListener(castVolumeListener); } catch (Exception ignored) {}
            if (currentSession.getRemoteMediaClient() != null) {
                currentSession.getRemoteMediaClient().unregisterCallback(mediaCallback);
            }
        }
        currentSession = session;
        volumeKnown = session != null && !Double.isNaN(session.getVolume()) && session.getVolume() > 0.001;
        connectedFlag = session != null && session.isConnected();
        if (session != null) {
            try { session.addCastListener(castVolumeListener); } catch (Exception ignored) {}
            try {
                MediaRouter.RouteInfo route = MediaRouter.getInstance(activity).getSelectedRoute();
                if (route != null && !route.isDefault() && route.getId() != null && !route.getId().isEmpty()) {
                    lastConnectedRouteId = route.getId();
                }
            } catch (Exception ignored) {}
        }
        RemoteMediaClient client = getRemoteMediaClient();
        if (client != null) {
            client.registerCallback(mediaCallback);
        }
        startPolling();
        emitState();
    }

    private void detachSession() {
        stopPolling();
        if (currentSession != null) {
            try { currentSession.removeCastListener(castVolumeListener); } catch (Exception ignored) {}
            if (currentSession.getRemoteMediaClient() != null) {
                currentSession.getRemoteMediaClient().unregisterCallback(mediaCallback);
            }
        }
        currentSession = null;
        volumeKnown = false;
        connectedFlag = false;
    }

    private void startPolling() {
        if (polling) return;
        polling = true;
        handler.removeCallbacks(pollTask);
        handler.postDelayed(pollTask, 1000L);
    }

    private void stopPolling() {
        polling = false;
        handler.removeCallbacks(pollTask);
    }

    private void emitState() {
        activity.runOnUiThread(() -> {
            connectedFlag = currentSession != null && currentSession.isConnected();
            JSONObject state = buildStateJson();
            cachedStateJson = state.toString();
            listener.onStateChanged(state);
        });
    }

    private RemoteMediaClient getRemoteMediaClient() {
        return currentSession != null ? currentSession.getRemoteMediaClient() : null;
    }

    private String getDeviceName(CastSession session) {
        if (session != null) {
            CastDevice device = session.getCastDevice();
            if (device != null && device.getFriendlyName() != null && !device.getFriendlyName().trim().isEmpty()) {
                return device.getFriendlyName().trim();
            }
        }
        try {
            MediaRouter.RouteInfo route = MediaRouter.getInstance(activity).getSelectedRoute();
            if (route != null && !route.isDefault() && route.getName() != null && !route.getName().trim().isEmpty()) {
                return route.getName().trim();
            }
        } catch (Exception ignored) {
        }
        return "Google TV";
    }

    private static String playerStateName(int state) {
        switch (state) {
            case MediaStatus.PLAYER_STATE_PLAYING: return "PLAYING";
            case MediaStatus.PLAYER_STATE_PAUSED: return "PAUSED";
            case MediaStatus.PLAYER_STATE_BUFFERING: return "BUFFERING";
            case MediaStatus.PLAYER_STATE_LOADING: return "LOADING";
            default: return "IDLE";
        }
    }

    private static String resolveMimeType(String url, String hint) {
        if (hint != null && !hint.isEmpty() && !hint.equals("application/octet-stream")) {
            return hint;
        }
        String lower = url.toLowerCase(Locale.ROOT);
        if (lower.contains(".m3u8")) return "application/x-mpegurl";
        if (lower.contains(".webm")) return "video/webm";
        return "video/mp4";
    }
}
