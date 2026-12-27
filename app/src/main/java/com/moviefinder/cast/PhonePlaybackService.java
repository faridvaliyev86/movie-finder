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
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.support.v4.media.MediaMetadataCompat;
import android.support.v4.media.session.MediaSessionCompat;
import android.support.v4.media.session.PlaybackStateCompat;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Foreground mediaPlayback service for local phone playback.
 * Keeps video/audio alive when the app is in the background or the phone is locked,
 * and exposes a rich lock-screen / notification shade MediaStyle control widget
 * (scrubber bar, poster art, -10s, Play/Pause, +10s, Next Episode, Stop).
 */
public final class PhonePlaybackService extends Service {
    public static final String ACTION_UPDATE = "com.moviefinder.cast.PHONE_UPDATE";
    public static final String ACTION_STOP_SERVICE = "com.moviefinder.cast.PHONE_STOP_SERVICE";
    public static final String ACTION_TOGGLE = "com.moviefinder.cast.PHONE_TOGGLE";
    public static final String ACTION_REW10 = "com.moviefinder.cast.PHONE_REW10";
    public static final String ACTION_FWD10 = "com.moviefinder.cast.PHONE_FWD10";
    public static final String ACTION_NEXT = "com.moviefinder.cast.PHONE_NEXT";
    public static final String ACTION_CLOSE = "com.moviefinder.cast.PHONE_CLOSE";

    private static final String CUSTOM_REW10 = "com.moviefinder.cast.CUSTOM_PHONE_REW10";
    private static final String CUSTOM_FWD10 = "com.moviefinder.cast.CUSTOM_PHONE_FWD10";
    private static final String CUSTOM_NEXT = "com.moviefinder.cast.CUSTOM_PHONE_NEXT";
    private static final String CUSTOM_CLOSE = "com.moviefinder.cast.CUSTOM_PHONE_CLOSE";

    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_SUBTITLE = "subtitle";
    public static final String EXTRA_POSTER = "poster";
    public static final String EXTRA_PLAYING = "playing";
    public static final String EXTRA_POS_MS = "posMs";
    public static final String EXTRA_DUR_MS = "durMs";
    public static final String EXTRA_HAS_NEXT = "hasNext";
    public static final String EXTRA_SPEED = "speed";

    private static final String CHANNEL_ID = "movie_finder_phone_player";
    private static final int NOTIFICATION_ID = 4202;

    public interface PlaybackCommandListener {
        void onPlay();
        void onPause();
        void onTogglePlayPause();
        void onSeekTo(long posMs);
        void onSeekBy(long deltaMs);
        void onNextEpisode();
        void onStopAndClose();
    }

    private static volatile PlaybackCommandListener commandListener;
    private static volatile PhonePlaybackService activeService;
    private static volatile boolean startRequested = false;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService artExecutor = Executors.newSingleThreadExecutor();
    private MediaSessionCompat mediaSession;

    private String currentTitle = "Movie Finder";
    private String currentSubtitle = "Movie Finder";
    private String currentPosterUrl = "";
    private Bitmap currentPosterBitmap = null;
    private boolean currentPlaying = true;
    private long currentPosMs = 0L;
    private long currentDurMs = 0L;
    private boolean currentHasNext = false;
    private float currentSpeed = 1.0f;
    private long lastNotifUpdateMs = 0L;
    // Last metadata/state pushed to the MediaSession; only re-send on meaningful change.
    private String lastMetaTitle = null;
    private String lastMetaSubtitle = null;
    private long lastMetaDurMs = -1L;
    private Bitmap lastMetaPoster = null;
    private int lastPbState = -1;
    private float lastPbSpeed = -1f;
    private boolean lastPbHasNext = false;
    private long lastPbPosMs = -1L;
    private long lastPbSentAtMs = 0L;

    private static volatile boolean stopping = false;
    private static volatile PendingState pendingState = null;
    private volatile boolean promotedForeground = false;

    private static final class PendingState {
        final String title;
        final String subtitle;
        final String posterUrl;
        final boolean playing;
        final long posMs;
        final long durMs;
        final boolean hasNext;
        final float speed;
        PendingState(String title, String subtitle, String posterUrl,
                     boolean playing, long posMs, long durMs, boolean hasNext, float speed) {
            this.title = title;
            this.subtitle = subtitle;
            this.posterUrl = posterUrl;
            this.playing = playing;
            this.posMs = posMs;
            this.durMs = durMs;
            this.hasNext = hasNext;
            this.speed = speed;
        }
    }

    public static void setCommandListener(PlaybackCommandListener listener) {
        commandListener = listener;
    }

    public static void updateState(
        Context context, String title, String subtitle, String posterUrl,
        boolean playing, long posMs, long durMs, boolean hasNext, float speed
    ) {
        PhonePlaybackService svc = activeService;
        if (svc != null && !stopping) {
            svc.applyStateUpdate(title, subtitle, posterUrl, playing, posMs, durMs, hasNext, speed);
            return;
        }
        if (startRequested && !stopping) {
            pendingState = new PendingState(title, subtitle, posterUrl, playing, posMs, durMs, hasNext, speed);
            return;
        }
        stopping = false;
        startRequested = true;
        Intent intent = new Intent(context, PhonePlaybackService.class);
        intent.setAction(ACTION_UPDATE);
        intent.putExtra(EXTRA_TITLE, title == null ? "Movie Finder" : title);
        intent.putExtra(EXTRA_SUBTITLE, subtitle == null ? "Movie Finder" : subtitle);
        intent.putExtra(EXTRA_POSTER, posterUrl == null ? "" : posterUrl);
        intent.putExtra(EXTRA_PLAYING, playing);
        intent.putExtra(EXTRA_POS_MS, posMs);
        intent.putExtra(EXTRA_DUR_MS, durMs);
        intent.putExtra(EXTRA_HAS_NEXT, hasNext);
        intent.putExtra(EXTRA_SPEED, speed);
        try {
            context.startForegroundService(intent);
        } catch (Exception ignored) {
            startRequested = false;
        }
    }

    public static void stop(Context context) {
        stopping = true;
        startRequested = false;
        pendingState = null;
        try {
            Intent intent = new Intent(context, PhonePlaybackService.class);
            intent.setAction(ACTION_STOP_SERVICE);
            context.stopService(intent);
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        stopping = false;
        promotedForeground = false;
        activeService = this;
        ensureChannel();
        initMediaSession();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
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
        String action = intent.getAction() != null ? intent.getAction() : ACTION_UPDATE;
        if (ACTION_STOP_SERVICE.equals(action)) {
            stopSelf();
            return START_NOT_STICKY;
        }

        PlaybackCommandListener l = commandListener;
        if (ACTION_TOGGLE.equals(action)) {
            if (l != null) l.onTogglePlayPause();
            return START_NOT_STICKY;
        } else if (ACTION_REW10.equals(action)) {
            if (l != null) l.onSeekBy(-10_000L);
            return START_NOT_STICKY;
        } else if (ACTION_FWD10.equals(action)) {
            if (l != null) l.onSeekBy(10_000L);
            return START_NOT_STICKY;
        } else if (ACTION_NEXT.equals(action)) {
            if (l != null) l.onNextEpisode();
            return START_NOT_STICKY;
        } else if (ACTION_CLOSE.equals(action)) {
            if (l != null) l.onStopAndClose();
            stopSelf();
            return START_NOT_STICKY;
        }

        if (ACTION_UPDATE.equals(action)) {
            PendingState ps = pendingState;
            pendingState = null;
            if (ps != null) {
                currentTitle = (ps.title != null && !ps.title.isEmpty()) ? ps.title : currentTitle;
                currentSubtitle = (ps.subtitle != null && !ps.subtitle.isEmpty()) ? ps.subtitle : "Movie Finder";
                currentPlaying = ps.playing;
                currentPosMs = Math.max(0L, ps.posMs);
                currentDurMs = Math.max(0L, ps.durMs);
                currentHasNext = ps.hasNext;
                currentSpeed = Math.max(0.25f, ps.speed);
                maybeFetchPoster(ps.posterUrl);
            } else {
                String t = intent.getStringExtra(EXTRA_TITLE);
                if (t != null && !t.isEmpty()) currentTitle = t;
                String s = intent.getStringExtra(EXTRA_SUBTITLE);
                currentSubtitle = (s != null && !s.isEmpty()) ? s : "Movie Finder";
                currentPlaying = intent.getBooleanExtra(EXTRA_PLAYING, true);
                currentPosMs = Math.max(0L, intent.getLongExtra(EXTRA_POS_MS, 0L));
                currentDurMs = Math.max(0L, intent.getLongExtra(EXTRA_DUR_MS, 0L));
                currentHasNext = intent.getBooleanExtra(EXTRA_HAS_NEXT, false);
                currentSpeed = Math.max(0.25f, intent.getFloatExtra(EXTRA_SPEED, 1.0f));
                maybeFetchPoster(intent.getStringExtra(EXTRA_POSTER));
            }
        }

        updateSessionMetadataAndState(true);
        try {
            startForeground(NOTIFICATION_ID, buildNotification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        } catch (Exception e) {
            startRequested = false;
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    private void applyStateUpdate(
        String title, String subtitle, String posterUrl,
        boolean playing, long posMs, long durMs, boolean hasNext, float speed
    ) {
        mainHandler.post(() -> {
            if (activeService != this) return;
            String cleanTitle = (title != null && !title.isEmpty()) ? title : currentTitle;
            String cleanSub = (subtitle != null && !subtitle.isEmpty()) ? subtitle : "Movie Finder";
            boolean importantChanged = !cleanTitle.equals(currentTitle)
                || !cleanSub.equals(currentSubtitle)
                || playing != currentPlaying
                || hasNext != currentHasNext
                || Math.abs(speed - currentSpeed) > 0.01f
                || (currentDurMs == 0L && durMs > 0L);

            currentTitle = cleanTitle;
            currentSubtitle = cleanSub;
            currentPlaying = playing;
            currentPosMs = Math.max(0L, posMs);
            currentDurMs = Math.max(0L, durMs);
            currentHasNext = hasNext;
            currentSpeed = Math.max(0.25f, speed);
            maybeFetchPoster(posterUrl);

            updateSessionMetadataAndState(importantChanged);
            if (importantChanged) {
                lastNotifUpdateMs = System.currentTimeMillis();
                NotificationManager nm = getSystemService(NotificationManager.class);
                if (nm != null) {
                    nm.notify(NOTIFICATION_ID, buildNotification());
                }
            }
        });
    }

    private void initMediaSession() {
        mediaSession = new MediaSessionCompat(this, "MovieFinderPhonePlayer");
        mediaSession.setCallback(new MediaSessionCompat.Callback() {
            @Override
            public void onPlay() {
                PlaybackCommandListener l = commandListener;
                if (l != null) l.onPlay();
            }

            @Override
            public void onPause() {
                PlaybackCommandListener l = commandListener;
                if (l != null) l.onPause();
            }

            @Override
            public void onSeekTo(long pos) {
                PlaybackCommandListener l = commandListener;
                if (l != null) l.onSeekTo(pos);
            }

            @Override
            public void onSkipToPrevious() {
                PlaybackCommandListener l = commandListener;
                if (l != null) l.onSeekBy(-10_000L);
            }

            @Override
            public void onSkipToNext() {
                PlaybackCommandListener l = commandListener;
                if (l != null) l.onSeekBy(10_000L);
            }

            @Override
            public void onRewind() {
                PlaybackCommandListener l = commandListener;
                if (l != null) l.onSeekBy(-10_000L);
            }

            @Override
            public void onFastForward() {
                PlaybackCommandListener l = commandListener;
                if (l != null) l.onSeekBy(10_000L);
            }

            @Override
            public void onStop() {
                PlaybackCommandListener l = commandListener;
                if (l != null) l.onStopAndClose();
                stopSelf();
            }

            @Override
            public void onCustomAction(String action, Bundle extras) {
                PlaybackCommandListener l = commandListener;
                if (CUSTOM_REW10.equals(action)) {
                    if (l != null) l.onSeekBy(-10_000L);
                } else if (CUSTOM_FWD10.equals(action)) {
                    if (l != null) l.onSeekBy(10_000L);
                } else if (CUSTOM_NEXT.equals(action)) {
                    if (l != null) l.onNextEpisode();
                } else if (CUSTOM_CLOSE.equals(action)) {
                    if (l != null) l.onStopAndClose();
                    stopSelf();
                }
            }
        });
        mediaSession.setPlaybackToLocal(android.media.AudioManager.STREAM_MUSIC);
        mediaSession.setSessionActivity(buildOpenPlayerPendingIntent());
        mediaSession.setActive(true);
    }

    private void updateSessionMetadataAndState(boolean forceState) {
        if (mediaSession == null) return;
        boolean metaChanged = !currentTitle.equals(lastMetaTitle)
            || !currentSubtitle.equals(lastMetaSubtitle)
            || currentDurMs != lastMetaDurMs
            || currentPosterBitmap != lastMetaPoster;
        if (metaChanged) {
            lastMetaTitle = currentTitle;
            lastMetaSubtitle = currentSubtitle;
            lastMetaDurMs = currentDurMs;
            lastMetaPoster = currentPosterBitmap;
            MediaMetadataCompat.Builder meta = new MediaMetadataCompat.Builder()
                .putString(MediaMetadataCompat.METADATA_KEY_TITLE, currentTitle)
                .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, currentSubtitle)
                .putString(MediaMetadataCompat.METADATA_KEY_DISPLAY_TITLE, currentTitle)
                .putString(MediaMetadataCompat.METADATA_KEY_DISPLAY_SUBTITLE, currentSubtitle)
                .putLong(MediaMetadataCompat.METADATA_KEY_DURATION, currentDurMs);
            if (currentPosterBitmap != null) {
                meta.putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, currentPosterBitmap);
                meta.putBitmap(MediaMetadataCompat.METADATA_KEY_ART, currentPosterBitmap);
            }
            mediaSession.setMetadata(meta.build());
        }

        int pbState = currentPlaying ? PlaybackStateCompat.STATE_PLAYING : PlaybackStateCompat.STATE_PAUSED;
        float effSpeed = currentPlaying ? currentSpeed : 0.0f;
        long now = System.currentTimeMillis();
        long elapsed = now - lastPbSentAtMs;
        long expectedPos = lastPbPosMs < 0L
            ? -1L
            : lastPbPosMs + (lastPbState == PlaybackStateCompat.STATE_PLAYING ? (long) (elapsed * Math.max(0f, lastPbSpeed)) : 0L);
        boolean drifted = expectedPos < 0L || Math.abs(currentPosMs - expectedPos) > 3000L;
        boolean stateChanged = forceState
            || pbState != lastPbState
            || Math.abs(effSpeed - lastPbSpeed) > 0.01f
            || currentHasNext != lastPbHasNext
            || drifted
            || elapsed >= 15_000L;
        if (!stateChanged) return;

        lastPbState = pbState;
        lastPbSpeed = effSpeed;
        lastPbHasNext = currentHasNext;
        lastPbPosMs = currentPosMs;
        lastPbSentAtMs = now;

        // Android 13-15 / One UI maps the 5 lock-screen widget buttons directly from PlaybackStateCompat:
        // [Custom1 (-10s or Next)] [Prev (-10s)] [Play/Pause] [Next (+10s)] [Custom2 (Stop)]
        long actions = PlaybackStateCompat.ACTION_PLAY
            | PlaybackStateCompat.ACTION_PAUSE
            | PlaybackStateCompat.ACTION_PLAY_PAUSE
            | PlaybackStateCompat.ACTION_STOP
            | PlaybackStateCompat.ACTION_SEEK_TO
            | PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS
            | PlaybackStateCompat.ACTION_SKIP_TO_NEXT
            | PlaybackStateCompat.ACTION_REWIND
            | PlaybackStateCompat.ACTION_FAST_FORWARD;

        PlaybackStateCompat.Builder sb = new PlaybackStateCompat.Builder()
            .setActions(actions)
            .setState(pbState, currentPosMs, effSpeed);

        if (currentHasNext) {
            sb.addCustomAction(new PlaybackStateCompat.CustomAction.Builder(
                CUSTOM_NEXT, "Next Episode", R.drawable.ic_media_next
            ).build());
        } else {
            sb.addCustomAction(new PlaybackStateCompat.CustomAction.Builder(
                CUSTOM_REW10, "-10s", R.drawable.ic_media_rew10
            ).build());
        }
        sb.addCustomAction(new PlaybackStateCompat.CustomAction.Builder(
            CUSTOM_CLOSE, "Stop", R.drawable.ic_media_stop
        ).build());

        mediaSession.setPlaybackState(sb.build());
    }

    private void maybeFetchPoster(String url) {
        String clean = url == null ? "" : url.trim();
        if (clean.equals(currentPosterUrl)) return;
        currentPosterUrl = clean;
        currentPosterBitmap = null;
        if (clean.isEmpty()) return;
        if (clean.startsWith("file://")) {
            artExecutor.execute(() -> {
                try (java.io.FileInputStream fis = new java.io.FileInputStream(new java.io.File(java.net.URI.create(clean)))) {
                    Bitmap bmp = decodeScaledBitmap(fis, 512);
                    if (bmp != null) {
                        mainHandler.post(() -> {
                            if (activeService == this && clean.equals(currentPosterUrl)) {
                                currentPosterBitmap = bmp;
                                updateSessionMetadataAndState(false);
                                NotificationManager nm = getSystemService(NotificationManager.class);
                                if (nm != null) nm.notify(NOTIFICATION_ID, buildNotification());
                            }
                        });
                    }
                } catch (Exception ignored) {
                }
            });
            return;
        }
        if (!clean.startsWith("http")) return;
        artExecutor.execute(() -> {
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
                                updateSessionMetadataAndState(false);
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

    private PendingIntent serviceAction(String action, int reqCode) {
        Intent i = new Intent(this, PhonePlaybackService.class);
        i.setAction(action);
        return PendingIntent.getService(this, reqCode, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private PendingIntent buildOpenPlayerPendingIntent() {
        Intent openIntent = new Intent(this, PhonePlayerActivity.class);
        openIntent.setFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
        );
        return PendingIntent.getActivity(
            this, 10, openIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private Notification buildNotification() {
        PendingIntent contentIntent = buildOpenPlayerPendingIntent();

        NotificationCompat.Builder b = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_media_play)
            .setContentTitle(currentTitle)
            .setContentText(currentSubtitle)
            .setContentIntent(contentIntent)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(currentPlaying)
            .setSilent(true)
            .addAction(R.drawable.ic_media_rew10, "-10s", serviceAction(ACTION_REW10, 11))
            .addAction(
                currentPlaying ? R.drawable.ic_media_pause : R.drawable.ic_media_play,
                currentPlaying ? "Pause" : "Play",
                serviceAction(ACTION_TOGGLE, 12)
            )
            .addAction(R.drawable.ic_media_fwd10, "+10s", serviceAction(ACTION_FWD10, 13));

        if (currentHasNext) {
            b.addAction(R.drawable.ic_media_next, "Next", serviceAction(ACTION_NEXT, 14));
        }
        b.addAction(R.drawable.ic_media_stop, "Stop", serviceAction(ACTION_CLOSE, 15));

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

    private void ensureChannel() {
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            "Video Playback",
            NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription("Lock-screen and background video playback controls.");
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null) {
            nm.createNotificationChannel(channel);
        }
    }

    @Override
    public void onDestroy() {
        activeService = null;
        startRequested = false;
        mainHandler.removeCallbacksAndMessages(null);
        artExecutor.shutdownNow();
        if (mediaSession != null) {
            mediaSession.setActive(false);
            mediaSession.release();
            mediaSession = null;
        }
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
