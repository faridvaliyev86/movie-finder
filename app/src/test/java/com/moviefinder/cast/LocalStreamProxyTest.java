package com.moviefinder.cast;

import org.junit.Test;

import java.io.File;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class LocalStreamProxyTest {

    @Test
    public void convertSrtToVttAddsHeaderAndNormalizesCommas() {
        String srt = "\uFEFF1\r\n00:01:02,345 --> 00:01:05,678\r\nHello world\r\n\r\n2\r\n00:02:10,000 --> 00:02:12,500\r\nLine two\r\n";
        String vtt = LocalStreamProxy.convertSrtToVtt(srt);
        assertTrue(vtt.startsWith("WEBVTT\n\n"));
        assertTrue(vtt.contains("00:01:02.345 --> 00:01:05.678"));
        assertTrue(vtt.contains("00:02:10.000 --> 00:02:12.500"));
    }

    @Test
    public void convertSrtToVttPreservesExistingWebVtt() {
        String input = "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nAlready VTT\n";
        assertEquals(input, LocalStreamProxy.convertSrtToVtt(input));
    }

    @Test
    public void shiftVttTimestampsShiftsForwardAndClampsNegativeToZero() {
        String vtt = "WEBVTT\n\n00:00:01.500 --> 00:00:03.000\nFirst\n\n00:01:59.500 --> 00:02:01.000\nSecond\n";
        String plus = LocalStreamProxy.shiftVttTimestamps(vtt, 1500);
        assertTrue(plus.contains("00:00:03.000 --> 00:00:04.500"));
        assertTrue(plus.contains("00:02:01.000 --> 00:02:02.500"));

        String minus = LocalStreamProxy.shiftVttTimestamps(vtt, -2000);
        assertTrue(minus.contains("00:00:00.000 --> 00:00:01.000"));
        assertTrue(minus.contains("00:01:57.500 --> 00:01:59.000"));
    }

    @Test
    public void segmentEndpointBlocksFileUrlsAndPathTraversal() throws Exception {
        assertFalse(LocalStreamProxy.isAllowedProxyTarget(true, "file:///etc/passwd"));
        assertTrue(LocalStreamProxy.isAllowedProxyTarget(true, "https://cdn.example.com/seg1.ts"));
        assertTrue(LocalStreamProxy.isAllowedProxyTarget(false, "file:///storage/offline/movie.mp4"));

        File root = new File(System.getProperty("java.io.tmpdir"), "mf_offline_test");
        File inside = new File(root, "abc123.mp4");
        File outside = new File(root.getParentFile(), "secret.txt");
        File traversal = new File(root, "../secret.txt");
        assertTrue(LocalStreamProxy.isFileUnderRoot(inside, root));
        assertFalse(LocalStreamProxy.isFileUnderRoot(outside, root));
        assertFalse(LocalStreamProxy.isFileUnderRoot(traversal, root));
        assertFalse(LocalStreamProxy.isFileUnderRoot(inside, null)); // fail-closed

        // SSRF / private IP guard & header CR/LF sanitization
        assertFalse(LocalStreamProxy.isAllowedProxyTarget(true, "http://127.0.0.1:8080/admin"));
        assertFalse(LocalStreamProxy.isAllowedProxyTarget(true, "http://192.168.1.1/status"));
        assertFalse(LocalStreamProxy.isAllowedProxyTarget(true, "http://10.0.0.5/secret"));
        assertFalse(LocalStreamProxy.isAllowedProxyTarget(true, "http://localhost/foo"));
        assertFalse(LocalStreamProxy.isAllowedProxyTarget(true, "http://[::1]:8080/admin"));
        assertFalse(LocalStreamProxy.isAllowedProxyTarget(true, "http://[::ffff:127.0.0.1]/admin"));
        assertFalse(LocalStreamProxy.isAllowedProxyTarget(true, "http://0x7f000001/admin"));
        assertFalse(LocalStreamProxy.isAllowedProxyTarget(true, "http://2130706433/admin"));
        assertFalse(LocalStreamProxy.isAllowedProxyTarget(true, "http://100.64.0.1/internal"));
        assertEquals("video/mp4  X-Injected: 1", LocalStreamProxy.sanitizeHeaderValue("video/mp4\r\nX-Injected: 1"));
    }

    @Test
    public void convertVttToSrtProducesStandardSrtForDlnaTvs() {
        String vtt = "WEBVTT\n\nNOTE comment\n\n00:01:02.345 --> 00:01:05.678 align:center\nHello <b>world</b>\n\n01:23.400 --> 01:25.000\nShort timestamp\n";
        String srt = LocalStreamProxy.convertVttToSrt(vtt);
        assertFalse(srt.contains("WEBVTT"));
        assertTrue(srt.contains("1\r\n00:01:02,345 --> 00:01:05,678\r\nHello world"));
        assertFalse(srt.contains("<b>"));
        assertTrue(srt.contains("2\r\n00:01:23,400 --> 00:01:25,000\r\nShort timestamp"));
    }

    @Test
    public void parseTotalFromContentRangeHandlesWildcardAndExactTotals() {
        assertEquals(123456789L, LocalStreamProxy.parseTotalFromContentRange("bytes 0-0/123456789"));
        assertEquals(-1L, LocalStreamProxy.parseTotalFromContentRange("bytes 0-0/*"));
        assertEquals(-1L, LocalStreamProxy.parseTotalFromContentRange(null));
        assertEquals(-1L, LocalStreamProxy.parseTotalFromContentRange("invalid"));
    }

    @Test
    public void filterHlsAudioTracksSelectsRequestedTrackForCast() {
        String m3u8 = "#EXTM3U\n"
            + "#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"audio0\",NAME=\"rus0\",DEFAULT=YES,AUTOSELECT=YES,URI=\"a1.m3u8\"\n"
            + "#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"audio0\",NAME=\"eng1\",DEFAULT=NO,AUTOSELECT=NO,URI=\"a2.m3u8\"\n"
            + "#EXT-X-STREAM-INF:BANDWIDTH=1000000,AUDIO=\"audio0\"\n"
            + "v1.m3u8\n";
        String filtered = LocalStreamProxy.filterHlsAudioTracks(m3u8, 1);
        assertFalse(filtered.contains("NAME=\"rus0\""));
        assertTrue(filtered.contains("NAME=\"eng1\",DEFAULT=YES,AUTOSELECT=YES"));
        assertEquals(1, LocalStreamProxy.parseFragmentIntParam("https://cdn.test/m.m3u8#mf_audio=1&mf_height=720", "mf_audio", -1));
        assertEquals("https://cdn.test/m.m3u8", LocalStreamProxy.stripUrlFragment("https://cdn.test/m.m3u8#mf_audio=1"));
    }

    @Test
    public void filterHlsAudioTracksMatchesNamedTrackAcrossPrimaryAndFailoverGroups() {
        String m3u8 = "#EXTM3U\n"
            + "#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"audio0\",NAME=\"Ozz\",DEFAULT=YES,AUTOSELECT=YES,LANGUAGE=\"ru\",URI=\"a1.m3u8\"\n"
            + "#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"audio0\",NAME=\"Eng.Original\",DEFAULT=NO,AUTOSELECT=NO,LANGUAGE=\"en\",URI=\"a2.m3u8\"\n"
            + "#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"failover-audio-0\",NAME=\"Ozz\",DEFAULT=YES,AUTOSELECT=YES,LANGUAGE=\"ru\",URI=\"b1.m3u8\"\n"
            + "#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"failover-audio-0\",NAME=\"Eng.Original\",DEFAULT=NO,AUTOSELECT=NO,LANGUAGE=\"en\",URI=\"b2.m3u8\"\n"
            + "#EXT-X-STREAM-INF:BANDWIDTH=1223503,AUDIO=\"audio0\"\n"
            + "v1.m3u8\n";
        String filtered = LocalStreamProxy.filterHlsAudioTracks(m3u8, 1, "Eng.Original");
        assertFalse(filtered.contains("NAME=\"Ozz\""));
        assertTrue(filtered.contains("GROUP-ID=\"audio0\",NAME=\"Eng.Original\",DEFAULT=YES,AUTOSELECT=YES"));
        assertTrue(filtered.contains("GROUP-ID=\"failover-audio-0\",NAME=\"Eng.Original\",DEFAULT=YES,AUTOSELECT=YES"));
        assertEquals("Eng.Original", LocalStreamProxy.parseFragmentStringParam("https://cdn.test/m.m3u8#mf_audio=1&mf_audio_name=Eng.Original", "mf_audio_name"));
    }

    @Test
    public void retryableUpstreamStatusMatchesTransientErrorsOnly() {
        assertTrue(LocalStreamProxy.isRetryableUpstreamStatus(429));
        assertTrue(LocalStreamProxy.isRetryableUpstreamStatus(500));
        assertTrue(LocalStreamProxy.isRetryableUpstreamStatus(502));
        assertTrue(LocalStreamProxy.isRetryableUpstreamStatus(503));
        assertTrue(LocalStreamProxy.isRetryableUpstreamStatus(504));
        assertFalse(LocalStreamProxy.isRetryableUpstreamStatus(200));
        assertFalse(LocalStreamProxy.isRetryableUpstreamStatus(206));
        assertFalse(LocalStreamProxy.isRetryableUpstreamStatus(403));
        assertFalse(LocalStreamProxy.isRetryableUpstreamStatus(404));
    }

    @Test
    public void extractMediaSegmentsFromPlaylistParsesMediaPlaylistsAndSkipsMaster() {
        String master = "#EXTM3U\n"
            + "#EXT-X-STREAM-INF:BANDWIDTH=1200000\n"
            + "720p.m3u8\n"
            + "#EXT-X-STREAM-INF:BANDWIDTH=2400000\n"
            + "1080p.m3u8\n";
        assertTrue(LocalStreamProxy.extractMediaSegmentsFromPlaylist(master, "https://cdn.test/hls/master.m3u8").isEmpty());

        String media = "#EXTM3U\n"
            + "#EXT-X-VERSION:3\n"
            + "#EXT-X-KEY:METHOD=AES-128,URI=\"enc.key\"\n"
            + "#EXTINF:6.000,\n"
            + "seg001.ts\n"
            + "#EXTINF:6.000,\n"
            + "https://edge.test/seg002.ts?tok=1\n"
            + "#EXTINF:6.000,\n"
            + "seg003.m4s\n"
            + "#EXT-X-ENDLIST\n";
        java.util.List<String> segs = LocalStreamProxy.extractMediaSegmentsFromPlaylist(media, "https://cdn.test/hls/720p.m3u8");
        assertEquals(3, segs.size());
        assertEquals("https://cdn.test/hls/seg001.ts", segs.get(0));
        assertEquals("https://edge.test/seg002.ts?tok=1", segs.get(1));
        assertEquals("https://cdn.test/hls/seg003.m4s", segs.get(2));
    }

    @Test
    public void shiftVttTimestampsHandlesShortMillisecondFractions() {
        String vtt = "WEBVTT\n\n00:00:01.5 --> 00:00:02.25\nShort ms\n";
        String shifted = LocalStreamProxy.shiftVttTimestamps(vtt, 500);
        assertTrue(shifted.contains("00:00:02.000 --> 00:00:02.750"));
    }

    @Test
    public void allowedSegmentSetKeepsAllSegmentsOfLongVodMovie() {
        java.util.Set<String> allowed = LocalStreamProxy.newAllowedSegmentSet();
        int count = 2500;
        for (int i = 0; i < count; i++) {
            allowed.add("https://cdn.test/hls/seg_" + i + ".ts");
        }
        assertEquals(count, allowed.size());
        assertTrue(allowed.contains("https://cdn.test/hls/seg_0.ts"));
        assertTrue(allowed.contains("https://cdn.test/hls/seg_1250.ts"));
        assertTrue(allowed.contains("https://cdn.test/hls/seg_2499.ts"));
    }
}
