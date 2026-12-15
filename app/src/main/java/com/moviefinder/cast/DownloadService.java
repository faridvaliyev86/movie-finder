package com.moviefinder.cast;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.IBinder;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;

import java.util.function.IntSupplier;

/**
 * Foreground dataSync service that keeps offline movie downloads running cleanly in the background.
 */
public final class DownloadService extends Service {
    private static final String ACTION_START = "com.moviefinder.cast.DL_START";
    private static final String ACTION_STOP = "com.moviefinder.cast.DL_STOP";
    private static final String EXTRA_TITLE = "title";
    private static final String EXTRA_PCT = "pct";
    private static final String EXTRA_ACTIVE_COUNT = "activeCount";
    private static final String CHANNEL_ID = "movie_finder_downloads";
    private static final int NOTIFICATION_ID = 4205;

    private static volatile DownloadService active;
    private static volatile Runnable timeoutCallback;
    private static volatile IntSupplier activeCountSupplier;
    /** Set once a stop was sent and cleared in onCreate, so a start racing a pending stop re-launches the service. */
    private static volatile boolean stopping;
    private static final android.os.Handler mainHandler = new android.os.Handler(android.os.Looper.getMainLooper());

    public static void setTimeoutCallback(Runnable cb) {
        timeoutCallback = cb;
    }

    /** Live count of active downloads; a stop request is ignored while it is above zero. */
    public static void setActiveCountSupplier(IntSupplier supplier) {
        activeCountSupplier = supplier;
    }

    public static void start(Context context, String title, int pct) {
        start(context, title, pct, 1);
    }

    public static void start(Context context, String title, int pct, int activeCount) {
        if (active != null && !stopping) {
            updateProgress(context, title, pct, Math.max(1, activeCount));
            return;
        }
        Intent i = new Intent(context, DownloadService.class);
        i.setAction(ACTION_START);
        i.putExtra(EXTRA_TITLE, title == null ? "Movie" : title);
        i.putExtra(EXTRA_PCT, pct);
        i.putExtra(EXTRA_ACTIVE_COUNT, Math.max(1, activeCount));
        try {
            context.startForegroundService(i);
        } catch (Exception ignored) {
        }
    }

    public static void updateProgress(Context context, String title, int pct) {
        updateProgress(context, title, pct, 1);
    }

    public static void updateProgress(Context context, String title, int pct, int activeCount) {
        final DownloadService svc = active;
        if (svc == null) return;
        mainHandler.post(() -> {
            if (active != svc) return;
            NotificationManager nm = svc.getSystemService(NotificationManager.class);
            if (nm != null) {
                nm.notify(NOTIFICATION_ID, svc.buildNotification(title, pct, activeCount));
            }
        });
    }

    public static void stop(Context context) {
        final Context app = context.getApplicationContext();
        // Serialize on the main thread and re-check: a download enqueued meanwhile keeps the service alive
        mainHandler.post(() -> {
            IntSupplier supplier = activeCountSupplier;
            if (supplier != null) {
                try {
                    if (supplier.getAsInt() > 0) return;
                } catch (Exception ignored) {
                }
            }
            stopping = true;
            try {
                Intent i = new Intent(app, DownloadService.class);
                i.setAction(ACTION_STOP);
                app.stopService(i);
            } catch (Exception ignored) {
            }
        });
    }

    private volatile boolean promotedForeground = false;

    @Override
    public void onCreate() {
        super.onCreate();
        stopping = false;
        promotedForeground = false;
        active = this;
        ensureChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = (intent != null && intent.getAction() != null) ? intent.getAction() : ACTION_START;
        if (!ACTION_STOP.equals(action)) {
            stopping = false;
        }
        if (!promotedForeground) {
            try {
                String initTitle = intent != null ? intent.getStringExtra(EXTRA_TITLE) : "Movie";
                int initPct = intent != null ? intent.getIntExtra(EXTRA_PCT, 0) : 0;
                int initCount = intent != null ? Math.max(1, intent.getIntExtra(EXTRA_ACTIVE_COUNT, 1)) : 1;
                startForeground(NOTIFICATION_ID, buildNotification(initTitle, initPct, initCount), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
                promotedForeground = true;
            } catch (Exception ignored) {}
        }
        if (intent == null) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (ACTION_STOP.equals(action)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        String title = intent.getStringExtra(EXTRA_TITLE);
        int pct = intent.getIntExtra(EXTRA_PCT, 0);
        int count = Math.max(1, intent.getIntExtra(EXTRA_ACTIVE_COUNT, 1));
        try {
            startForeground(NOTIFICATION_ID, buildNotification(title, pct, count), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            promotedForeground = true;
        } catch (Exception e) {
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onTimeout(int startId, int fgsType) {
        Runnable cb = timeoutCallback;
        if (cb != null) {
            try { cb.run(); } catch (Exception ignored) {}
        }
        stopSelf();
    }

    @Override
    public void onDestroy() {
        if (active == this) active = null;
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void ensureChannel() {
        NotificationChannel ch = new NotificationChannel(
            CHANNEL_ID,
            "Offline Downloads",
            NotificationManager.IMPORTANCE_LOW
        );
        ch.setDescription("Progress for offline movie and episode downloads.");
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null) nm.createNotificationChannel(ch);
    }

    private Notification buildNotification(String title, int pct, int activeCount) {
        Intent open = new Intent(this, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(
            this, 10, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        String header = activeCount > 1
            ? ("Downloading " + activeCount + " items")
            : ("Downloading " + (title == null ? "Movie" : title));
        NotificationCompat.Builder b = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle(header)
            .setContentText(pct > 0 ? (pct + "% complete") : "Starting download...")
            .setContentIntent(pi)
            .setOngoing(true)
            .setSilent(true);
        if (pct > 0 && pct <= 100) {
            b.setProgress(100, pct, false);
        } else {
            b.setProgress(0, 0, true);
        }
        return b.build();
    }
}
