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

        // Force-relaunch the receiver app into TV foreground if it was previously backgrounded on Google TV.
        LaunchOptions launchOptions = new LaunchOptions.Builder()
            .setRelaunchIfRunning(true)
            .build();

        return new CastOptions.Builder()
            .setReceiverApplicationId(CastMediaControlIntent.DEFAULT_MEDIA_RECEIVER_APPLICATION_ID)
            .setCastMediaOptions(mediaOptions)
            .setLaunchOptions(launchOptions)
            .setStopReceiverApplicationWhenEndingSession(true)
            .setResumeSavedSession(true)
            .build();
    }

    @Override
    public List<SessionProvider> getAdditionalSessionProviders(@NonNull Context context) {
        return null;
    }
}
