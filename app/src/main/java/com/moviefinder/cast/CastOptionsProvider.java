package com.moviefinder.cast;

import android.content.Context;

import androidx.annotation.NonNull;

import com.google.android.gms.cast.CastMediaControlIntent;
import com.google.android.gms.cast.LaunchOptions;
import com.google.android.gms.cast.framework.CastOptions;
import com.google.android.gms.cast.framework.OptionsProvider;
import com.google.android.gms.cast.framework.SessionProvider;
import com.google.android.gms.cast.framework.media.CastMediaOptions;

import java.util.List;

public final class CastOptionsProvider implements OptionsProvider {
    @NonNull
    @Override
    public CastOptions getCastOptions(@NonNull Context context) {
        // Disable Cast SDK's built-in notification so StreamProxyService provides
        // one unified One UI / lock-screen MediaStyle control card for both Chromecast and DLNA.
        CastMediaOptions mediaOptions = new CastMediaOptions.Builder()
            .setNotificationOptions(null)
            .build();

        // Join existing receiver cleanly on reconnect (avoids Cast error 2252 launch collisions);
        // explicit disconnect() already stops the receiver cleanly via endCurrentSession(true).
        LaunchOptions launchOptions = new LaunchOptions.Builder()
            .setRelaunchIfRunning(false)
            .build();

        return new CastOptions.Builder()
            .setReceiverApplicationId(CastMediaControlIntent.DEFAULT_MEDIA_RECEIVER_APPLICATION_ID)
            .setCastMediaOptions(mediaOptions)
            .setLaunchOptions(launchOptions)
            .setStopReceiverApplicationWhenEndingSession(false)
            .setEnableReconnectionService(true)
            .setResumeSavedSession(true)
            .build();
    }

    @Override
    public List<SessionProvider> getAdditionalSessionProviders(@NonNull Context context) {
        return null;
    }
}
