package com.moviefinder.cast;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

public class StreamDetectorTest {

    @Test
    public void blocksKnownAdDomainsAndAllowsMediaHosts() {
        assertTrue(StreamDetector.isBlockedAdUrl("https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"));
        assertTrue(StreamDetector.isBlockedAdUrl("https://cdn.doubleclick.net/track"));
        assertFalse(StreamDetector.isBlockedAdUrl("https://stream.voidboost.cc/video/1080p.m3u8"));
    }

    @Test
    public void detectsSubtitleUrlsWithOrWithoutQueryString() {
        assertTrue(StreamDetector.isSubtitleUrl("https://cdn.example.com/sub/en.vtt?token=123"));
        assertTrue(StreamDetector.isSubtitleUrl("https://cdn.example.com/sub/ru.srt"));
        assertFalse(StreamDetector.isSubtitleUrl("https://cdn.example.com/video/1080p.mp4"));
    }

    @Test
    public void classifiesHlsAndMp4AndIgnoresSegmentsAndAds() {
        StreamDetector.DetectedStream hls = StreamDetector.classifyVideoUrl(
            "https://cdn.example.com/movie_1080p.mp4:hls:manifest.m3u8"
        );
        assertNotNull(hls);
        assertEquals("HLS", hls.format);
        assertEquals("1080p", hls.quality);
        assertEquals("application/x-mpegurl", hls.mimeType);

        StreamDetector.DetectedStream vip = StreamDetector.classifyVideoUrl(
            "https://cdn.example.com/movie_1080p_ultra.mp4:hls:manifest.m3u8"
        );
        assertNotNull(vip);
        assertTrue(hls.score > vip.score);

        StreamDetector.DetectedStream mp4 = StreamDetector.classifyVideoUrl(
            "https://cdn.example.com/movie_720p.mp4?exp=999"
        );
        assertNotNull(mp4);
        assertEquals("MP4", mp4.format);
        assertEquals("720p", mp4.quality);
        assertTrue(hls.score > mp4.score);

        assertNull(StreamDetector.classifyVideoUrl("https://cdn.example.com/seg-001.ts"));
        assertNull(StreamDetector.classifyVideoUrl("https://cdn.example.com/ads/preroll.mp4"));
    }

    @Test
    public void parsesHlsMediaDurationAndMasterVariantUrl() {
        String stubM3u8 = "#EXTM3U\n#EXT-X-TARGETDURATION:10\n"
            + "#EXTINF:10.0,\nseg1.ts\n#EXTINF:10.0,\nseg2.ts\n"
            + "#EXTINF:10.0,\nseg3.ts\n#EXTINF:10.0,\nseg4.ts\n"
            + "#EXTINF:10.0,\nseg5.ts\n#EXTINF:10.0,\nseg6.ts\n#EXT-X-ENDLIST\n";
        assertEquals(60.0, StreamDetector.parseHlsDurationSeconds(stubM3u8), 0.01);

        String masterM3u8 = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720\n720/index.m3u8\n";
        assertEquals(-1.0, StreamDetector.parseHlsDurationSeconds(masterM3u8), 0.01);
        assertEquals(
            "https://cdn.example.com/video/720/index.m3u8",
            StreamDetector.extractFirstHlsVariantUrl(masterM3u8, "https://cdn.example.com/video/master.m3u8")
        );
    }

    @Test
    public void detects4kWithStrictWordBoundary() {
        StreamDetector.DetectedStream real4k = StreamDetector.classifyVideoUrl("https://cdn.example.com/movie_4k.mp4");
        assertNotNull(real4k);
        assertEquals("2160p", real4k.quality);

        StreamDetector.DetectedStream not4k1 = StreamDetector.classifyVideoUrl("https://cdn.example.com/movie_14k.mp4");
        assertNotNull(not4k1);
        assertFalse("2160p".equals(not4k1.quality));

        StreamDetector.DetectedStream not4k2 = StreamDetector.classifyVideoUrl("https://cdn.example.com/movie_24k.mp4");
        assertNotNull(not4k2);
        assertFalse("2160p".equals(not4k2.quality));
    }
}
