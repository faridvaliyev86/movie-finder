package com.moviefinder.cast;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.wifi.WifiManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.support.v4.media.MediaMetadataCompat;
import android.support.v4.media.session.MediaSessionCompat;
import android.support.v4.media.session.PlaybackStateCompat;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.media.VolumeProviderCompat;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Foreground mediaPlayback service that:
 * 1) Keeps the local Wi-Fi HTTP stream proxy alive while casting with the screen locked.
 * 2) Exposes a lock-screen / notification TV Remote (MediaSession) with Play/Pause, -10s/+10s,
 *    Next Episode, Stop, live seek bar, poster art, and hardware volume button TV control.
 */
public final class StreamProxyService extends Service {
    public static final String ACTION_START = "com.moviefinder.cast.START_PROXY";
    public static final String ACTION_STOP = "com.moviefinder.cast.STOP_PROXY";
    public static final String ACTION_UPDATE = "com.moviefinder.cast.UPDATE_REMOTE";
    public static final String ACTION_TOGGLE = "com.moviefinder.cast.REMOTE_TOGGLE";
    public static final String ACTION_REW10 = "com.moviefinder.cast.REMOTE_REW10";
    public static final String ACTION_FWD10 = "com.moviefinder.cast.REMOTE_FWD10";
    public static final String ACTION_NEXT = "com.moviefinder.cast.REMOTE_NEXT";
    public static final String ACTION_STOP_PLAY = "com.moviefinder.cast.REMOTE_STOP_PLAY";

    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_DEVICE = "device";
    public static final String EXTRA_POSTER = "poster";
    public static final String EXTRA_PLAYING = "playing";
    public static final String EXTRA_POS_MS = "posMs";
    public static final String EXTRA_DUR_MS = "durMs";
    public static final String EXTRA_VOLUME = "volume";
    public static final String EXTRA_MUTED = "muted";
    public static final String EXTRA_HAS_NEXT = "hasNext";
    public static final String EXTRA_START_GEN = "startGen";

    private static final String CHANNEL_ID = "movie_finder_cast_proxy";
    private static final int NOTIFICATION_ID = 4201;
    private static final String CUSTOM_TOGGLE_MUTE = "com.moviefinder.cast.CUSTOM_TOGGLE_MUTE";
    private static final String CUSTOM_NEXT_EP = "com.moviefinder.cast.CUSTOM_NEXT_EP";
    private static final String CUSTOM_STOP_CAST = "com.moviefinder.cast.CUSTOM_STOP_CAST";
    private static final String PREFS_PROXY = "mf_proxy_prefs";

    public interface RemoteActionHandler {
        void onTogglePlayPause();
        void onSeekBy(double deltaSec);
        void onSeekTo(double sec);
        void onStop();
        void onNextEpisode();
        void onAdjustVolume(double delta);
        void onSetVolume(double level);
        void onToggleMute();
    }

    private static volatile RemoteActionHandler actionHandler;
    private static volatile StreamProxyService activeService;
    private static volatile long sleepDeadlineMs = 0L;
    private static volatile boolean sleepEndOfMedia = false;
    private static volatile int sleepSelectedMins = 0;
    private static volatile boolean autoPauseOnCallEnabled = false;
    private static final Handler staticHandler = new Handler(Looper.getMainLooper());
    private static final Runnable sleepFireTask = () -> {
        sleepDeadlineMs = 0L;
        sleepEndOfMedia = false;
        sleepSelectedMins = 0;
        RemoteActionHandler h = actionHandler;
        if (h != null) h.onStop();
        StreamProxyService svc = activeService;
        if (svc != null) svc.stopSelf();
    };

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService artExecutor = Executors.newSingleThreadExecutor();
    private WifiManager.WifiLock wifiLock;
    private PowerManager.WakeLock cpuWakeLock;
    private MediaSessionCompat mediaSession;
    private VolumeProviderCompat volumeProvider;
    private Object audioModeListenerObj;
    private boolean pausedByCall = false;
    private boolean pauseLockScheduled = false;
    private final Runnable pauseLockReleaseTask = () -> {
        pauseLockScheduled = false;
        releaseWifiLock();
    };

    private String currentTitle = "";
    private String currentDevice = "TV";
    private String currentPosterUrl = "";
    private Bitmap currentPosterBitmap = null;
    private boolean currentPlaying = false;
    private long currentPosMs = 0L;
    private long currentDurMs = 0L;
    private double currentVolume = 0.5;
    private boolean currentMuted = false;
    private boolean currentHasNext = false;
    private String lastMetaTitle = null;
    private String lastMetaSub = null;
    private long lastMetaDurMs = -1L;
    private Bitmap lastMetaBitmap = null;
    private boolean lastPbPlaying = false;
    private boolean lastPbMuted = false;
    private boolean lastPbHasNext = false;
    private long lastPbPosMs = -1L;
    private long lastPbUpdateAtMs = 0L;
    private int lastVolSent = -1;

    public static void setRemoteActionHandler(RemoteActionHandler handler) {
        actionHandler = handler;
    }

    public static volatile long lastStartAtMs = 0L;
    private static final java.util.concurrent.atomic.AtomicInteger startGen = new java.util.concurrent.atomic.AtomicInteger(0);
    private int instanceStartGen = 0;

    public static boolean isRunning() {
        return activeService != null;
    }

    public static boolean isInStartupGracePeriod() {
        return (System.currentTimeMillis() - lastStartAtMs) < 25_000L;
    }

    public static void start(Context context, String title) {
        lastStartAtMs = System.currentTimeMillis();
        int gen = startGen.incrementAndGet();
        Intent intent = new Intent(context, StreamProxyService.class);
        intent.setAction(ACTION_START);
        intent.putExtra(EXTRA_TITLE, title == null ? "" : title);
        intent.putExtra(EXTRA_START_GEN, gen);
        try {
            context.startForegroundService(intent);
        } catch (Exception ignored) {
        }
    }

    private static volatile boolean stopping = false;

    public static void updateRemoteState(
        Context context, String title, String deviceName, String posterUrl,
        boolean playing, long posMs, long durMs, double volume, boolean muted, boolean hasNext
    ) {
        StreamProxyService svc = activeService;
        if (svc != null && !stopping) {
            svc.applyStateUpdate(title, deviceName, posterUrl, playing, posMs, durMs, volume, muted, hasNext);
            return;
        }
        if (title != null && !title.isEmpty()) {
            stopping = false;
            lastStartAtMs = System.currentTimeMillis();
            int gen = startGen.incrementAndGet();
            Intent intent = new Intent(context, StreamProxyService.class);
            intent.setAction(ACTION_UPDATE);
            intent.putExtra(EXTRA_START_GEN, gen);
            intent.putExtra(EXTRA_TITLE, title);
            intent.putExtra(EXTRA_DEVICE, deviceName == null ? "TV" : deviceName);
            intent.putExtra(EXTRA_POSTER, posterUrl == null ? "" : posterUrl);
            intent.putExtra(EXTRA_PLAYING, playing);
            intent.putExtra(EXTRA_POS_MS, posMs);
            intent.putExtra(EXTRA_DUR_MS, durMs);
            intent.putExtra(EXTRA_VOLUME, volume);
            intent.putExtra(EXTRA_MUTED, muted);
            intent.putExtra(EXTRA_HAS_NEXT, hasNext);
            try {
                context.startForegroundService(intent);
            } catch (Exception ignored) {
            }
        }
    }

    public static void stop(Context context) {
        stopping = true;
        cancelSleepTimer();
        Intent intent = new Intent(context, StreamProxyService.class);
        intent.setAction(ACTION_STOP);
        context.stopService(intent);
    }

    public static void clearGraceAndStop(Context context) {
        lastStartAtMs = 0L;
        stop(context);
    }

    public static void setAutoPauseOnCall(Context context, boolean enabled) {
        autoPauseOnCallEnabled = enabled;
        try {
            context.getSharedPreferences(PREFS_PROXY, MODE_PRIVATE)
                .edit().putBoolean("auto_pause_call", enabled).apply();
        } catch (Exception ignored) {}
    }

    public static void setSleepTimer(int mins, boolean endOfMedia) {
        staticHandler.removeCallbacks(sleepFireTask);
        if (endOfMedia) {
            sleepDeadlineMs = 0L;
            sleepEndOfMedia = true;
            sleepSelectedMins = -1;
        } else if (mins > 0) {
            sleepEndOfMedia = false;
            sleepSelectedMins = mins;
            long delay = mins * 60_000L;
            sleepDeadlineMs = System.currentTimeMillis() + delay;
            staticHandler.postDelayed(sleepFireTask, delay);
        } else {
            sleepDeadlineMs = 0L;
            sleepEndOfMedia = false;
            sleepSelectedMins = 0;
        }
    }

    public static void cancelSleepTimer() {
        staticHandler.removeCallbacks(sleepFireTask);
        sleepDeadlineMs = 0L;
        sleepEndOfMedia = false;
        sleepSelectedMins = 0;
    }

    public static boolean consumeEndOfMediaSleep() {
        if (!sleepEndOfMedia) return false;
        sleepEndOfMedia = false;
        sleepSelectedMins = 0;
        return true;
    }

    public static String getSleepTimerStateJson() {
        org.json.JSONObject o = new org.json.JSONObject();
        try {
            long remMs = sleepDeadlineMs > 0L ? Math.max(0L, sleepDeadlineMs - System.currentTimeMillis()) : 0L;
            o.put("remainingMs", remMs);
            o.put("endOfMedia", sleepEndOfMedia);
            o.put("selectedMins", sleepSelectedMins);
        } catch (Exception ignored) {}
        return o.toString();
    }

    @Override
    public void onCreate() {
        super.onCreate();
        activeService = this;
        instanceStartGen = startGen.get();
        try {
            autoPauseOnCallEnabled = getSharedPreferences(PREFS_PROXY, MODE_PRIVATE)
                .getBoolean("auto_pause_call", false);
        } catch (Exception ignored) {}
        ensureChannel();
        initMediaSession();
        registerCallModeListener();
    }

    private void registerCallModeListener() {
        if (android.os.Build.VERSION.SDK_INT < android.os.Build.VERSION_CODES.S) return;
        try {
            android.media.AudioManager am = (android.media.AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            android.media.AudioManager.OnModeChangedListener l = mode -> {
                if (!autoPauseOnCallEnabled) return;
                boolean inCall = (mode == android.media.AudioManager.MODE_RINGTONE
                    || mode == android.media.AudioManager.MODE_IN_CALL
                    || mode == android.media.AudioManager.MODE_IN_COMMUNICATION);
                if (inCall && currentPlaying && !pausedByCall) {
                    pausedByCall = true;
                    RemoteActionHandler h = actionHandler;
                    if (h != null) h.onTogglePlayPause();
                } else if (!inCall && pausedByCall) {
                    pausedByCall = false;
                    NotificationManager nm = getSystemService(NotificationManager.class);
                    if (nm != null) nm.notify(NOTIFICATION_ID, buildNotification());
                }
            };
            am.addOnModeChangedListener(getMainExecutor(), l);
            audioModeListenerObj = l;
        } catch (Exception ignored) {}
    }

    private void unregisterCallModeListener() {
        if (android.os.Build.VERSION.SDK_INT < android.os.Build.VERSION_CODES.S || audioModeListenerObj == null) return;
        try {
            android.media.AudioManager am = (android.media.AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (am != null) {
                am.removeOnModeChangedListener((android.media.AudioManager.OnModeChangedListener) audioModeListenerObj);
            }
        } catch (Exception ignored) {}
        audioModeListenerObj = null;
    }

    private volatile boolean promotedForeground = false;

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        stopping = false;
        if (!promotedForeground) {
            try {
                startForeground(NOTIFICATION_ID, buildNotification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
                promotedForeground = true;
            } catch (Exception e) {
                stopSelf();
                return START_NOT_STICKY;
            }
        }
        if (intent == null) {
            stopSelf();
            return START_NOT_STICKY;
        }
        String action = intent.getAction() != null ? intent.getAction() : ACTION_START;

        if (ACTION_STOP.equals(action)) {
            stopSelf();
            return START_NOT_STICKY;
        }

        RemoteActionHandler h = actionHandler;
        if (ACTION_TOGGLE.equals(action)) {
            if (h != null) h.onTogglePlayPause();
            return START_NOT_STICKY;
        } else if (ACTION_REW10.equals(action)) {
            if (h != null) h.onSeekBy(-10.0);
            return START_NOT_STICKY;
        } else if (ACTION_FWD10.equals(action)) {
            if (h != null) h.onSeekBy(10.0);
            return START_NOT_STICKY;
        } else if (ACTION_NEXT.equals(action)) {
            if (h != null) h.onNextEpisode();
            return START_NOT_STICKY;
        } else if (ACTION_STOP_PLAY.equals(action)) {
            lastStartAtMs = 0L;
            if (h != null) h.onStop();
            stopSelf();
            return START_NOT_STICKY;
        }

        int gen = intent.getIntExtra(EXTRA_START_GEN, -1);
        if (gen > 0) {
            instanceStartGen = gen;
        }
        String t = intent.getStringExtra(EXTRA_TITLE);
        if (t != null && !t.isEmpty()) currentTitle = t;
        if (ACTION_UPDATE.equals(action)) {
            currentDevice = safeOr(intent.getStringExtra(EXTRA_DEVICE), "TV");
            currentPlaying = intent.getBooleanExtra(EXTRA_PLAYING, true);
            currentPosMs = intent.getLongExtra(EXTRA_POS_MS, 0L);
            currentDurMs = intent.getLongExtra(EXTRA_DUR_MS, 0L);
            currentVolume = intent.getDoubleExtra(EXTRA_VOLUME, 0.5);
            currentMuted = intent.getBooleanExtra(EXTRA_MUTED, false);
            currentHasNext = intent.getBooleanExtra(EXTRA_HAS_NEXT, false);
            maybeFetchPoster(intent.getStringExtra(EXTRA_POSTER));
        }

        updateSessionMetadataAndState(true);
        try {
            startForeground(NOTIFICATION_ID, buildNotification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        } catch (Exception e) {
            stopSelf();
            return START_NOT_STICKY;
        }
        try {
            LocalStreamProxy.getInstance().start();
        } catch (Exception ignored) {
        }
        acquireWifiLock();
        return START_NOT_STICKY;
    }

    private void applyStateUpdate(
        String title, String deviceName, String posterUrl,
        boolean playing, long posMs, long durMs, double volume, boolean muted, boolean hasNext
    ) {
        mainHandler.post(() -> {
            if (activeService != this) return;
            String nextTitle = (title != null && !title.isEmpty()) ? title : currentTitle;
            String nextDevice = safeOr(deviceName, "TV");
            boolean importantChanged = !nextTitle.equals(currentTitle)
                || playing != currentPlaying
                || muted != currentMuted
                || hasNext != currentHasNext
                || !nextDevice.equals(currentDevice);

            currentTitle = nextTitle;
            currentDevice = nextDevice;
            currentPlaying = playing;
            if (playing) {
                pausedByCall = false;
                pauseLockScheduled = false;
                mainHandler.removeCallbacks(pauseLockReleaseTask);
                acquireWifiLock();
            } else if (!pauseLockScheduled) {
                // Keep Wi-Fi + CPU lock for up to 2 hours while paused (e.g. dinner break)
                // so Android Doze doesn't sever Cast/DLNA heartbeats. Only arm once per pause.
                pauseLockScheduled = true;
                mainHandler.removeCallbacks(pauseLockReleaseTask);
                mainHandler.postDelayed(pauseLockReleaseTask, 7_200_000L);
            }
            currentPosMs = Math.max(0L, posMs);
            currentDurMs = Math.max(0L, durMs);
            if (volume >= 0.0) {
                currentVolume = Math.max(0.0, Math.min(1.0, volume));
            }
            currentMuted = muted;
            currentHasNext = hasNext;
            maybeFetchPoster(posterUrl);

            updateSessionMetadataAndState(false);
            if (importantChanged) {
                NotificationManager nm = getSystemService(NotificationManager.class);
                if (nm != null) {
                    nm.notify(NOTIFICATION_ID, buildNotification());
                }
            }
        });
    }

    private void initMediaSession() {
        mediaSession = new MediaSessionCompat(this, "MovieFinderTvRemote");
        mediaSession.setCallback(new MediaSessionCompat.Callback() {
            @Override
            public void onPlay() {
                RemoteActionHandler h = actionHandler;
                if (h != null && !currentPlaying) h.onTogglePlayPause();
            }

            @Override
            public void onPause() {
                RemoteActionHandler h = actionHandler;
                if (h != null && currentPlaying) h.onTogglePlayPause();
            }

            @Override
            public void onSeekTo(long pos) {
                RemoteActionHandler h = actionHandler;
                if (h != null) h.onSeekTo(pos / 1000.0);
            }

            @Override
            public void onSkipToPrevious() {
                RemoteActionHandler h = actionHandler;
                if (h != null) h.onSeekBy(-10.0);
            }

            @Override
            public void onSkipToNext() {
                RemoteActionHandler h = actionHandler;
                if (h != null) h.onSeekBy(10.0);
            }

            @Override
            public void onRewind() {
                RemoteActionHandler h = actionHandler;
                if (h != null) h.onSeekBy(-10.0);
            }

            @Override
            public void onFastForward() {
                RemoteActionHandler h = actionHandler;
                if (h != null) h.onSeekBy(10.0);
            }

            @Override
            public void onStop() {
                lastStartAtMs = 0L;
                RemoteActionHandler h = actionHandler;
                if (h != null) h.onStop();
                stopSelf();
            }

            @Override
            public void onCustomAction(String action, Bundle extras) {
                RemoteActionHandler h = actionHandler;
                if (CUSTOM_TOGGLE_MUTE.equals(action)) {
                    if (h != null) h.onToggleMute();
                } else if (CUSTOM_NEXT_EP.equals(action)) {
                    if (h != null) h.onNextEpisode();
                } else if (CUSTOM_STOP_CAST.equals(action)) {
                    lastStartAtMs = 0L;
                    if (h != null) h.onStop();
                    stopSelf();
                }
            }
        });

        mediaSession.setSessionActivity(buildOpenRemotePendingIntent());

        volumeProvider = new VolumeProviderCompat(VolumeProviderCompat.VOLUME_CONTROL_ABSOLUTE, 100, 50) {
            @Override
            public void onSetVolumeTo(int volume) {
                int clamped = Math.max(0, Math.min(100, volume));
                currentVolume = clamped / 100.0;
                setCurrentVolume(clamped);
                RemoteActionHandler h = actionHandler;
                if (h != null) h.onSetVolume(currentVolume);
            }

            @Override
            public void onAdjustVolume(int direction) {
                if (direction == 0) return;
                double delta = direction > 0 ? 0.06 : -0.06;
                double nextLevel = Math.max(0.0, Math.min(1.0, currentVolume + delta));
                currentVolume = nextLevel;
                int next = (int) Math.round(nextLevel * 100.0);
                setCurrentVolume(next);
                RemoteActionHandler h = actionHandler;
                if (h != null) h.onAdjustVolume(delta);
            }
        };
        mediaSession.setPlaybackToRemote(volumeProvider);
        mediaSession.setActive(true);
    }

    private void updateSessionMetadataAndState(boolean force) {
        if (mediaSession == null) return;
        String displayTitle = currentTitle.isEmpty() ? "Movie Finder" : currentTitle;
        String displaySub = "Movie Finder • " + currentDevice;

        boolean metaChanged = force
            || !displayTitle.equals(lastMetaTitle)
            || !displaySub.equals(lastMetaSub)
            || currentDurMs != lastMetaDurMs
            || currentPosterBitmap != lastMetaBitmap;
        if (metaChanged) {
            lastMetaTitle = displayTitle;
            lastMetaSub = displaySub;
            lastMetaDurMs = currentDurMs;
            lastMetaBitmap = currentPosterBitmap;
            MediaMetadataCompat.Builder meta = new MediaMetadataCompat.Builder()
                .putString(MediaMetadataCompat.METADATA_KEY_TITLE, displayTitle)
                .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, displaySub)
                .putString(MediaMetadataCompat.METADATA_KEY_DISPLAY_TITLE, displayTitle)
                .putString(MediaMetadataCompat.METADATA_KEY_DISPLAY_SUBTITLE, displaySub)
                .putLong(MediaMetadataCompat.METADATA_KEY_DURATION, currentDurMs);
            if (currentPosterBitmap != null) {
                meta.putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, currentPosterBitmap);
                meta.putBitmap(MediaMetadataCompat.METADATA_KEY_ART, currentPosterBitmap);
            }
            mediaSession.setMetadata(meta.build());
        }

        long now = System.currentTimeMillis();
        long expectedPos = lastPbPosMs >= 0L
            ? (lastPbPosMs + (lastPbPlaying ? Math.max(0L, now - lastPbUpdateAtMs) : 0L))
            : -1L;
        boolean stateChanged = force
            || lastPbPosMs < 0L
            || currentPlaying != lastPbPlaying
            || currentMuted != lastPbMuted
            || currentHasNext != lastPbHasNext
            || (now - lastPbUpdateAtMs) >= 15_000L
            || Math.abs(currentPosMs - expectedPos) > 3_000L;
        if (stateChanged) {
            lastPbPlaying = currentPlaying;
            lastPbMuted = currentMuted;
            lastPbHasNext = currentHasNext;
            lastPbPosMs = currentPosMs;
            lastPbUpdateAtMs = now;
            // Android 13-15 / One UI maps the 5 lock-screen widget slots from PlaybackStateCompat:
            // [Mute/Next] [-10s] [Play/Pause] [+10s] [Stop]
            // Tapping the card title/artwork launches sessionActivity -> TV Remote tab cleanly without BAL blocks.
            long actions = PlaybackStateCompat.ACTION_PLAY
                | PlaybackStateCompat.ACTION_PAUSE
                | PlaybackStateCompat.ACTION_PLAY_PAUSE
                | PlaybackStateCompat.ACTION_STOP
                | PlaybackStateCompat.ACTION_SEEK_TO
                | PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS
                | PlaybackStateCompat.ACTION_SKIP_TO_NEXT
                | PlaybackStateCompat.ACTION_REWIND
                | PlaybackStateCompat.ACTION_FAST_FORWARD;
            int pbState = currentPlaying ? PlaybackStateCompat.STATE_PLAYING : PlaybackStateCompat.STATE_PAUSED;
            PlaybackStateCompat.Builder stateBuilder = new PlaybackStateCompat.Builder()
                .setActions(actions)
                .setState(pbState, currentPosMs, currentPlaying ? 1.0f : 0.0f);
            if (currentHasNext) {
                stateBuilder.addCustomAction(new PlaybackStateCompat.CustomAction.Builder(
                    CUSTOM_NEXT_EP, "Next Episode", R.drawable.ic_media_next
                ).build());
            } else {
                stateBuilder.addCustomAction(new PlaybackStateCompat.CustomAction.Builder(
                    CUSTOM_TOGGLE_MUTE,
                    currentMuted ? "Unmute" : "Mute",
                    currentMuted ? R.drawable.ic_media_mute : R.drawable.ic_media_volume
                ).build());
            }
            stateBuilder.addCustomAction(new PlaybackStateCompat.CustomAction.Builder(
                CUSTOM_STOP_CAST, "Stop", R.drawable.ic_media_stop
            ).build());
            mediaSession.setPlaybackState(stateBuilder.build());
        }

        if (volumeProvider != null) {
            int vol100 = (int) Math.round(currentVolume * 100.0);
            if (force || vol100 != lastVolSent) {
                lastVolSent = vol100;
                volumeProvider.setCurrentVolume(vol100);
            }
        }
    }

    private void maybeFetchPoster(String url) {
        String clean = url == null ? "" : url.trim();
        if (clean.equals(currentPosterUrl)) return;
        currentPosterUrl = clean;
        currentPosterBitmap = null;
        if (clean.isEmpty() || (!clean.startsWith("http") && !clean.startsWith("file://"))) return;
        artExecutor.execute(() -> {
            if (clean.startsWith("file://")) {
                try (java.io.FileInputStream fis = new java.io.FileInputStream(new java.io.File(java.net.URI.create(clean)))) {
                    Bitmap bmp = decodeScaledBitmap(fis, 512);
                    if (bmp != null) {
                        mainHandler.post(() -> {
                            if (activeService == this && clean.equals(currentPosterUrl)) {
                                currentPosterBitmap = bmp;
                                updateSessionMetadataAndState(true);
                                NotificationManager nm = getSystemService(NotificationManager.class);
                                if (nm != null) nm.notify(NOTIFICATION_ID, buildNotification());
                            }
                        });
                    }
                } catch (Exception ignored) {}
                return;
            }
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(clean).openConnection();
                conn.setConnectTimeout(6000);
                conn.setReadTimeout(8000);
                conn.setInstanceFollowRedirects(true);
                if (conn.getResponseCode() == 200) {
                    Bitmap bmp = decodeScaledBitmap(conn.getInputStream(), 512);
                    if (bmp != null) {
                        mainHandler.post(() -> {
                            if (activeService == this && clean.equals(currentPosterUrl)) {
                                currentPosterBitmap = bmp;
                                updateSessionMetadataAndState(true);
                                NotificationManager nm = getSystemService(NotificationManager.class);
                                if (nm != null) nm.notify(NOTIFICATION_ID, buildNotification());
                            }
                        });
                    }
                }
            } catch (Exception ignored) {
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    private static Bitmap decodeScaledBitmap(InputStream in, int maxDim) {
        try (InputStream stream = in) {
            java.io.ByteArrayOutputStream buf = new java.io.ByteArrayOutputStream();
            byte[] chunk = new byte[8192];
            int n;
            int total = 0;
            while ((n = stream.read(chunk)) != -1) {
                total += n;
                if (total > 3 * 1024 * 1024) return null;
                buf.write(chunk, 0, n);
            }
            byte[] bytes = buf.toByteArray();
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(bytes, 0, bytes.length, opts);
            int sample = 1;
            int w = opts.outWidth;
            int h = opts.outHeight;
            while (w / sample > maxDim * 2 || h / sample > maxDim * 2) {
                sample *= 2;
            }
            BitmapFactory.Options decodeOpts = new BitmapFactory.Options();
            decodeOpts.inSampleSize = sample;
            return BitmapFactory.decodeByteArray(bytes, 0, bytes.length, decodeOpts);
        } catch (Exception e) {
            return null;
        }
    }

    @Override
    public void onDestroy() {
        activeService = null;
        unregisterCallModeListener();
        mainHandler.removeCallbacksAndMessages(null);
        artExecutor.shutdownNow();
        if (mediaSession != null) {
            mediaSession.setActive(false);
            mediaSession.release();
            mediaSession = null;
        }
        releaseWifiLock();
        if (startGen.get() == instanceStartGen) {
            LocalStreamProxy.getInstance().stop();
        }
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private long lastWakeLockRefreshMs = 0L;

    private void acquireWifiLock() {
        if (wifiLock == null) {
            WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm != null) {
                wifiLock = wm.createWifiLock(WifiManager.WIFI_MODE_FULL_LOW_LATENCY, "MovieFinder:CastProxy");
                wifiLock.setReferenceCounted(false);
            }
        }
        if (wifiLock != null && !wifiLock.isHeld()) {
            wifiLock.acquire();
        }
        if (cpuWakeLock == null) {
            PowerManager pm = (PowerManager) getApplicationContext().getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                cpuWakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "MovieFinder:CastCpu");
                cpuWakeLock.setReferenceCounted(false);
            }
        }
        long now = System.currentTimeMillis();
        if (cpuWakeLock != null && (!cpuWakeLock.isHeld() || (now - lastWakeLockRefreshMs) > 10L * 60L * 1000L)) {
            // Refresh 4h timeout at most once every 10 minutes instead of every 1-second state tick
            cpuWakeLock.acquire(4L * 60L * 60L * 1000L);
            lastWakeLockRefreshMs = now;
        }
    }

    private void releaseWifiLock() {
        if (wifiLock != null && wifiLock.isHeld()) {
            wifiLock.release();
        }
        if (cpuWakeLock != null && cpuWakeLock.isHeld()) {
            try { cpuWakeLock.release(); } catch (Exception ignored) {}
        }
    }

    private void ensureChannel() {
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            "TV Remote & Cast Relay",
            NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription("Lock-screen TV playback controls and local stream relay.");
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null) {
            nm.createNotificationChannel(channel);
        }
    }

    private PendingIntent serviceAction(String action, int reqCode) {
        Intent i = new Intent(this, StreamProxyService.class);
        i.setAction(action);
        return PendingIntent.getService(this, reqCode, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private PendingIntent buildOpenRemotePendingIntent() {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.putExtra(MainActivity.EXTRA_OPEN_REMOTE, true);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(
            this, 0, openIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private Notification buildNotification() {
        PendingIntent contentIntent = buildOpenRemotePendingIntent();

        String titleText = currentTitle.isEmpty() ? "Movie Finder" : currentTitle;
        String subText = "Movie Finder • " + currentDevice;

        NotificationCompat.Builder b = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_media_play)
            .setContentTitle(titleText)
            .setContentText(subText)
            .setContentIntent(contentIntent)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setSilent(true)
            .addAction(R.drawable.ic_media_rew10, "-10s", serviceAction(ACTION_REW10, 1))
            .addAction(
                currentPlaying ? R.drawable.ic_media_pause : R.drawable.ic_media_play,
                currentPlaying ? "Pause" : "Play",
                serviceAction(ACTION_TOGGLE, 2)
            )
            .addAction(R.drawable.ic_media_fwd10, "+10s", serviceAction(ACTION_FWD10, 3));

        if (currentHasNext) {
            b.addAction(R.drawable.ic_media_next, "Next", serviceAction(ACTION_NEXT, 4));
        }
        b.addAction(R.drawable.ic_media_stop, "Stop", serviceAction(ACTION_STOP_PLAY, 5));

        if (currentPosterBitmap != null) {
            b.setLargeIcon(currentPosterBitmap);
        }

        if (mediaSession != null) {
            androidx.media.app.NotificationCompat.MediaStyle style =
                new androidx.media.app.NotificationCompat.MediaStyle()
                    .setMediaSession(mediaSession.getSessionToken())
                    .setShowActionsInCompactView(0, 1, 2);
            b.setStyle(style);
        }
        return b.build();
    }

    private static String safeOr(String v, String fallback) {
        return (v == null || v.isEmpty()) ? fallback : v;
    }
}
