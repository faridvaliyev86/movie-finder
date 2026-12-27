package com.moviefinder.cast;

import org.junit.Test;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class CastControllerTest {

    @Test
    public void matchesRouteIdHandlesExactAndSameDeviceSuffixAcrossProviderChanges() {
        String r1 = "com.google.android.gms/.cast.media.CastMediaRoute2ProviderService_Persistent:556386b5d409fe3254c93a3382903958";
        String r2 = "com.google.android.gms/.cast.media.CastMediaRouteProviderService:556386b5d409fe3254c93a3382903958";
        String other = "com.google.android.gms/.cast.media.CastMediaRoute2ProviderService_Persistent:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

        assertTrue(CastController.matchesRouteId(r1, r1));
        assertTrue(CastController.matchesRouteId(r1, r2));
        assertFalse(CastController.matchesRouteId(r1, other));
        assertFalse(CastController.matchesRouteId(r1, ""));
        assertFalse(CastController.matchesRouteId(null, r1));
    }
}
