package com.moviefinder.cast;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

public class IntroDbClientTest {

    @Test
    public void buildUrl_validatesImdbIdSeasonAndEpisode() {
        assertEquals(
            "https://api.introdb.app/segments?imdb_id=tt1865718&season=1&episode=1",
            IntroDbClient.buildUrl("tt1865718", 1, 1)
        );
        assertEquals(
            "https://api.introdb.app/segments?imdb_id=tt0944947&season=2&episode=10",
            IntroDbClient.buildUrl("  TT0944947  ", 2, 10)
        );
        assertEquals("", IntroDbClient.buildUrl("1865718", 1, 1));
        assertEquals("", IntroDbClient.buildUrl("", 1, 1));
        assertEquals("", IntroDbClient.buildUrl("tt1865718", 0, 1));
        assertEquals("", IntroDbClient.buildUrl("tt1865718", 1, -2));
    }

    @Test
    public void parsePositiveInt_handlesCommonEpisodeStrings() {
        assertEquals(1, IntroDbClient.parsePositiveInt("1"));
        assertEquals(2, IntroDbClient.parsePositiveInt("02"));
        assertEquals(3, IntroDbClient.parsePositiveInt("S3"));
        assertEquals(0, IntroDbClient.parsePositiveInt(""));
        assertEquals(0, IntroDbClient.parsePositiveInt("0"));
        assertEquals(0, IntroDbClient.parsePositiveInt(null));
    }

    @Test
    public void parseSegmentsJson_parsesRealGravityFallsPayload() {
        String json = "{\"imdb_id\":\"tt1865718\",\"media_type\":\"tv\",\"is_movie\":false,"
            + "\"season\":1,\"episode\":1,"
            + "\"intro\":{\"start_sec\":43,\"end_sec\":83,\"start_ms\":43000,\"end_ms\":83000,\"confidence\":1,\"submission_count\":1},"
            + "\"recap\":null,\"outro\":null,\"post_credits\":null,\"no_intro\":false}";
        IntroDbClient.IntroSegment seg = IntroDbClient.parseSegmentsJson(json);
        assertNotNull(seg);
        assertEquals(43_000L, seg.startMs);
        assertEquals(83_000L, seg.endMs);
    }

    @Test
    public void parseSegmentsJson_fallsBackToSecondsWhenMsOmitted() {
        String json = "{\"intro\":{\"start_sec\":2.5,\"end_sec\":58},\"no_intro\":false}";
        IntroDbClient.IntroSegment seg = IntroDbClient.parseSegmentsJson(json);
        assertNotNull(seg);
        assertEquals(2_500L, seg.startMs);
        assertEquals(58_000L, seg.endMs);
    }

    @Test
    public void parseSegmentsJson_returnsNullForMissingNoIntroOrInvalidRange() {
        // Game of Thrones S1E1 style: intro is null
        assertNull(IntroDbClient.parseSegmentsJson("{\"imdb_id\":\"tt0944947\",\"intro\":null,\"no_intro\":false}"));
        // Breaking Bad S1E1 style: no_intro is true
        assertNull(IntroDbClient.parseSegmentsJson("{\"imdb_id\":\"tt0903747\",\"intro\":{\"start_ms\":1000,\"end_ms\":40000},\"no_intro\":true}"));
        // Too short (<= 3s)
        assertNull(IntroDbClient.parseSegmentsJson("{\"intro\":{\"start_ms\":10000,\"end_ms\":13000}}"));
        // Absurdly long (> 5m)
        assertNull(IntroDbClient.parseSegmentsJson("{\"intro\":{\"start_ms\":0,\"end_ms\":301000}}"));
        // Empty / malformed
        assertNull(IntroDbClient.parseSegmentsJson(""));
        assertNull(IntroDbClient.parseSegmentsJson("not json"));
    }
}
