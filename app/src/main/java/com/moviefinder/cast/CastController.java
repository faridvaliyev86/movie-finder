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

import com.google.android.gms.cast.CastDevice;
import com.google.android.gms.cast.MediaInfo;
import com.google.android.gms.cast.MediaLoadOptions;
import com.google.android.gms.cast.MediaMetadata;
import com.google.android.gms.cast.MediaStatus;
import com.google.android.gms.cast.MediaTrack;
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
    }

    private final AppCompatActivity activity;
    private final StateListener listener;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService castWorker = Executors.newSingleThreadExecutor();
    private CastContext castContext;
    private SessionManager sessionManager;
    private CastSession currentSession;
    private PendingCastRequest pendingCast;
    private volatile boolean connectedFlag = false;
    private volatile String cachedStateJson = "{\"connected\":false,\"playerState\":\"IDLE\"}";
    private String lastTitle = "";
    private String lastSubtitle = "";
    private String lastPosterUrl = "";
    private String lastStreamUrl = "";
    private boolean lastHasNext = false;
    private boolean polling;
    private volatile boolean holdingProxyForReconnect = false;
    private final Runnable delayedProxyStopTask = new Runnable() {
        @Override
        public void run() {
            if (isConnected()) {
                holdingProxyForReconnect = false;
                return;
            }
            LocalStreamProxy proxy = LocalStreamProxy.getInstance();
            long lastReq = proxy.getLastClientRequestAtMs();
            if (proxy.isRunning() && lastReq > 0L && (System.currentTimeMillis() - lastReq) < 45_000L) {
                // TV is still actively pulling video chunks from our phone; keep proxy alive
                holdingProxyForReconnect = true;
                Log.i(TAG, "TV still fetching stream segments while Cast link dropped; extending proxy hold 30s");
                handler.postDelayed(this, 30_000L);
                return;
            }
            holdingProxyForReconnect = false;
            StreamProxyService.stop(activity);
        }
    };

    private final Runnable pollTask = new Runnable() {
        @Override
        public void run() {
            if (!polling) return;
            emitState();
            handler.postDelayed(this, 1000L);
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
            holdingProxyForReconnect = false;
            handler.removeCallbacks(delayedProxyStopTask);
            listener.onCastEvent("connecting", "Connecting to TV...");
        }

        @Override
        public void onSessionStarted(@NonNull CastSession session, @NonNull String sessionId) {
            holdingProxyForReconnect = false;
            handler.removeCallbacks(delayedProxyStopTask);
            attachSession(session);
            String name = getDeviceName(session);
            listener.onCastEvent("connected", "Connected to " + name);
            if (pendingCast != null) {
                PendingCastRequest req = pendingCast;
                pendingCast = null;
                castMedia(req);
            }
        }

        @Override
        public void onSessionStartFailed(@NonNull CastSession session, int error) {
            holdingProxyForReconnect = false;
            pendingCast = null;
            int reason = -1;
            try {
                if (castContext != null) reason = castContext.getCastReasonCodeForCastStatusCode(error);
            } catch (Exception ignored) {}
            Log.w(TAG, "Cast session start failed: status=" + error + " reason=" + reason);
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
            if (error == 0) {
                holdingProxyForReconnect = false;
                StreamProxyService.stop(activity);
            } else {
                // Keep local stream proxy alive during unexpected drops (60s+, extended while TV keeps fetching video)
                holdingProxyForReconnect = true;
                Log.w(TAG, "Cast session ended unexpectedly (code " + error + "), holding proxy 60s+");
                handler.postDelayed(delayedProxyStopTask, 60_000L);
            }
            listener.onCastEvent("disconnected", "Disconnected from TV");
            emitState();
        }

        @Override
        public void onSessionResuming(@NonNull CastSession session, @NonNull String sessionId) {
            holdingProxyForReconnect = false;
            handler.removeCallbacks(delayedProxyStopTask);
        }

        @Override
        public void onSessionResumed(@NonNull CastSession session, boolean wasSuspended) {
            holdingProxyForReconnect = false;
            handler.removeCallbacks(delayedProxyStopTask);
            attachSession(session);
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
            emitState();
        }
    };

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
        if (sessionManager != null) {
            CastSession existing = sessionManager.getCurrentCastSession();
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
        if (!isConnected()) pendingCast = null;
        emitState();
    }

    public void onPause() {
        // Keep sessionListener registered while backgrounded/locked so unexpected Cast drops
        // and session resumptions are handled without losing the local stream proxy grace window.
    }

    public void onDestroy() {
        holdingProxyForReconnect = false;
        handler.removeCallbacks(delayedProxyStopTask);
        stopPolling();
        if (sessionManager != null) {
            try {
                sessionManager.removeSessionManagerListener(sessionListener, CastSession.class);
            } catch (Exception ignored) {}
        }
        castWorker.shutdownNow();
        if (currentSession != null && currentSession.getRemoteMediaClient() != null) {
            currentSession.getRemoteMediaClient().unregisterCallback(mediaCallback);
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
            startCastMediaOnWorker(req);
        });
    }

    private void startCastMediaOnWorker(PendingCastRequest req) {
        castWorker.execute(() -> {
            try {
                String streamUrlToCast = req.url;
                String mime = resolveMimeType(req.url, req.contentType);
                List<MediaTrack> tracks = new ArrayList<>();

                if (req.useProxy) {
                    StreamProxyService.start(activity, req.title);
                    LocalStreamProxy proxy = LocalStreamProxy.getInstance();
                    proxy.start();
                    LocalStreamProxy.StreamConfig cfg = new LocalStreamProxy.StreamConfig(
                        req.url, req.referer, req.userAgent, req.cookie, mime
                    );
                    streamUrlToCast = proxy.registerStream(cfg, mime.contains("mpegurl") ? ".m3u8" : ".mp4");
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
                }
                MediaInfo mediaInfo = mediaBuilder.build();

                MediaLoadOptions.Builder loadOpts = new MediaLoadOptions.Builder()
                    .setAutoplay(true);
                if (req.resumeSec > 5.0) {
                    loadOpts.setPlayPosition((long) (req.resumeSec * 1000.0));
                }
                if (matchedActiveTrackId > 0L) {
                    loadOpts.setActiveTrackIds(new long[]{matchedActiveTrackId});
                }

                final String nextTitle = req.title == null ? "" : req.title;
                final String nextSubtitle = req.subtitle == null ? "" : req.subtitle;
                final String nextPoster = req.posterUrl == null ? "" : req.posterUrl;
                final String nextStream = req.url;
                final boolean nextHasNext = req.hasNext;

                activity.runOnUiThread(() -> {
                    RemoteMediaClient client = getRemoteMediaClient();
                    if (client == null) {
                        listener.onCastEvent("error", "Lost connection to TV.");
                        return;
                    }
                    lastTitle = nextTitle;
                    lastSubtitle = nextSubtitle;
                    lastPosterUrl = nextPoster;
                    lastStreamUrl = nextStream;
                    lastHasNext = nextHasNext;
                    client.load(mediaInfo, loadOpts.build()).setResultCallback(result -> {
                        if (result.getStatus().isSuccess()) {
                            listener.onCastEvent("casting", "Playing on " + getDeviceName(currentSession));
                            emitState();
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
    }

    public void togglePlayPause() {
        activity.runOnUiThread(() -> {
            RemoteMediaClient client = getRemoteMediaClient();
            if (client != null) {
                client.togglePlayback();
            }
        });
    }

    public void stopPlayback() {
        activity.runOnUiThread(() -> {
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
                long current = client.getApproximateStreamPosition();
                long duration = client.getStreamDuration();
                long target = Math.max(0L, current + (long) (deltaSeconds * 1000.0));
                if (duration > 0) {
                    target = Math.min(duration, target);
                }
                client.seek(target);
            }
        });
    }

    public void setVolume(double level) {
        activity.runOnUiThread(() -> {
            if (currentSession != null && currentSession.isConnected()) {
                try {
                    double clamped = Math.max(0.0, Math.min(1.0, level));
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
                    double next = Math.max(0.0, Math.min(1.0, currentSession.getVolume() + delta));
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
            pendingCast = null;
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
            boolean connected = isConnected();
            obj.put("connected", connected);
            obj.put("deviceName", connected ? getDeviceName(currentSession) : "");
            obj.put("volume", connected ? currentSession.getVolume() : 0.5);
            obj.put("muted", connected && currentSession.isMute());

            RemoteMediaClient client = getRemoteMediaClient();
            if (connected && client != null) {
                int state = client.getPlayerState();
                MediaInfo info = client.getMediaInfo();
                boolean hasMedia = info != null && state != MediaStatus.PLAYER_STATE_IDLE && state != MediaStatus.PLAYER_STATE_UNKNOWN;
                obj.put("playerState", hasMedia ? playerStateName(state) : "IDLE");
                obj.put("positionSec", hasMedia ? Math.max(0.0, client.getApproximateStreamPosition() / 1000.0) : 0.0);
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
                    }
                }
                obj.put("activeTrackId", activeTrack);
                obj.put("idleReason", idleReason);
                obj.put("hasNext", lastHasNext);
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
            }
        } catch (Exception ignored) {
        }
        return obj;
    }

    private void attachSession(CastSession session) {
        if (currentSession != null && currentSession.getRemoteMediaClient() != null) {
            currentSession.getRemoteMediaClient().unregisterCallback(mediaCallback);
        }
        currentSession = session;
        connectedFlag = session != null && session.isConnected();
        RemoteMediaClient client = getRemoteMediaClient();
        if (client != null) {
            client.registerCallback(mediaCallback);
        }
        startPolling();
        emitState();
    }

    private void detachSession() {
        stopPolling();
        if (currentSession != null && currentSession.getRemoteMediaClient() != null) {
            currentSession.getRemoteMediaClient().unregisterCallback(mediaCallback);
        }
        currentSession = null;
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
