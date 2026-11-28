package com.moviefinder.cast;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.IBinder;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;

/**
 * Keeps the local HTTP stream proxy alive while casting with the screen locked.
 */
public final class StreamProxyService extends Service {
    public static final String ACTION_START = "com.moviefinder.cast.START_PROXY";
    public static final String ACTION_STOP = "com.moviefinder.cast.STOP_PROXY";
    public static final String EXTRA_TITLE = "title";
    private static final String CHANNEL_ID = "movie_finder_cast_proxy";
    private static final int NOTIFICATION_ID = 4201;

    private WifiManager.WifiLock wifiLock;

    public static void start(Context context, String title) {
        Intent intent = new Intent(context, StreamProxyService.class);
        intent.setAction(ACTION_START);
        intent.putExtra(EXTRA_TITLE, title == null ? "" : title);
        context.startForegroundService(intent);
    }

    public static void stop(Context context) {
        Intent intent = new Intent(context, StreamProxyService.class);
        intent.setAction(ACTION_STOP);
        context.stopService(intent);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : ACTION_START;
        if (ACTION_STOP.equals(action)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        String title = intent != null ? intent.getStringExtra(EXTRA_TITLE) : "";
        ensureChannel();
        Notification notification = buildNotification(title);
        startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        try {
            LocalStreamProxy.getInstance().start();
        } catch (Exception ignored) {
        }
        acquireWifiLock();
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        releaseWifiLock();
        LocalStreamProxy.getInstance().stop();
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void acquireWifiLock() {
        if (wifiLock != null && wifiLock.isHeld()) return;
        WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        if (wm != null) {
            wifiLock = wm.createWifiLock(WifiManager.WIFI_MODE_FULL_LOW_LATENCY, "MovieFinder:CastProxy");
            wifiLock.setReferenceCounted(false);
            wifiLock.acquire();
        }
    }

    private void releaseWifiLock() {
        if (wifiLock != null && wifiLock.isHeld()) {
            wifiLock.release();
        }
    }

    private void ensureChannel() {
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            "Cast Stream Relay",
            NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription("Keeps video streaming to your TV while the screen is off.");
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null) {
            nm.createNotificationChannel(channel);
        }
    }

    private Notification buildNotification(String title) {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(
            this, 0, openIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        String subtitle = (title == null || title.isEmpty())
            ? "Streaming video to TV"
            : "Streaming: " + title;
        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle("Movie Finder")
            .setContentText(subtitle)
            .setContentIntent(contentIntent)
            .setOngoing(true)
            .setSilent(true)
            .build();
    }
}
