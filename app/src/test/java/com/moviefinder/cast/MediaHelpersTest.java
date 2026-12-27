package com.moviefinder.cast;

import org.junit.Test;

import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

public class MediaHelpersTest {

    @Test
    public void extractHlsSegmentsResolvesRelativeAndAbsoluteUrls() {
        String manifest = "#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6.0,\nseg0.ts\n#EXTINF:6.0,\n/hls/seg1.ts\nhttps://other.cdn/seg2.ts\n";
        List<String> segs = OfflineDownloadManager.extractHlsSegments(manifest, "https://cdn.example.com/movies/master/index.m3u8");
        assertEquals(3, segs.size());
        assertEquals("https://cdn.example.com/movies/master/seg0.ts", segs.get(0));
        assertEquals("https://cdn.example.com/hls/seg1.ts", segs.get(1));
        assertEquals("https://other.cdn/seg2.ts", segs.get(2));
    }

    @Test
    public void dlnaXmlAndTimeHelpersParseAndEscapeCleanly() {
        String soap = "<s:Envelope><u:GetPositionInfoResponse><RelTime>01:02:03.5</RelTime><TrackDuration>02:00:00</TrackDuration></u:GetPositionInfoResponse></s:Envelope>";
        assertEquals("01:02:03.5", DlnaController.extractXmlTag(soap, "RelTime"));
        assertEquals(3723.5, DlnaController.parseDlnaTime("01:02:03.5"), 0.01);
        assertEquals("01:02:03", DlnaController.formatDlnaTime(3723L));
        assertEquals(
            "https://cdn/movie.mp4",
            DlnaController.pickPreferredDlnaUrl("https://cdn/movie.m3u8", "https://cdn/movie.mp4")
        );
        assertEquals(
            "https://cdn/movie.m3u8",
            DlnaController.pickPreferredDlnaUrl("https://cdn/movie.m3u8", "")
        );

        String didl = DlnaController.buildDidlLite("Tom & Jerry", "http://192.168.1.5:8080/m.mp4", "video/mp4", "http://192.168.1.5:8080/sub.vtt");
        assertTrue(didl.contains("Tom &amp; Jerry"));
        assertTrue(didl.contains("CaptionInfoEx"));
        assertTrue(didl.contains("sub.vtt"));
        assertTrue(didl.contains("DLNA.ORG_CI=0"));
        assertTrue(didl.contains("object.item.videoItem"));

        String didlSrt = DlnaController.buildDidlLite("Movie", "http://192.168.1.5:8080/m.mp4", "video/mp4", "http://192.168.1.5:8080/sub.srt", 104857600L, 7530L);
        assertTrue(didlSrt.contains("size=\"104857600\""));
        assertTrue(didlSrt.contains("duration=\"02:05:30\""));
        assertTrue(didlSrt.contains("sec:type=\"srt\""));
        assertEquals(didlSrt.indexOf("<res "), didlSrt.lastIndexOf("<res "));
        assertEquals("0:01:30", DlnaController.formatDlnaTimeShort(90L));
        assertEquals(0.0, DlnaController.computeClampedSeekTarget(10.0, -30.0, 1000.0), 0.01);
        assertEquals(999.0, DlnaController.computeClampedSeekTarget(990.0, 30.0, 1000.0), 0.01);
    }

    @Test
    public void phonePlayerParsesSrtAndVttSubtitlesCleanly() {
        String srt = "1\r\n00:00:01,500 --> 00:00:04,250\r\n<i>Hello</i> world\r\nSecond line\r\n\r\n2\r\n00:01:00.000 --> 00:01:03.000\r\nWebVTT style\r\n";
        List<PhonePlayerActivity.SubtitleCue> cues = PhonePlayerActivity.parseSubtitles(srt);
        assertEquals(2, cues.size());
        assertEquals(1500, cues.get(0).startMs);
        assertEquals(4250, cues.get(0).endMs);
        assertEquals("Hello world\nSecond line", cues.get(0).text);
        assertEquals(60000, cues.get(1).startMs);
        assertEquals("WebVTT style", cues.get(1).text);

        // Unsorted cues & whitespace-only blank lines are sorted cleanly
        String messy = "2\n00:00:10,000 --> 00:00:12,000\nLater\n   \n1\n00:00:02,000 --> 00:00:04,000\nEarlier\n";
        List<PhonePlayerActivity.SubtitleCue> sorted = PhonePlayerActivity.parseSubtitles(messy);
        assertEquals(2, sorted.size());
        assertEquals("Earlier", sorted.get(0).text);
        assertEquals("Later", sorted.get(1).text);
    }

    @Test
    public void pickBestHlsVariantSelectsHighestBandwidthAndUnescapesXml() {
        String master = "#EXTM3U\n"
            + "#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=5000000,BANDWIDTH=800000,RESOLUTION=640x360\n360p/index.m3u8\n"
            + "#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=3800000,BANDWIDTH=4500000,RESOLUTION=1920x1080\n1080p/index.m3u8\n"
            + "#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720\n720p/index.m3u8\n";
        assertEquals(
            "https://cdn.example.com/hls/1080p/index.m3u8",
            OfflineDownloadManager.pickBestHlsVariant(master, "https://cdn.example.com/hls/master.m3u8")
        );
        assertEquals(
            "Living Room & TV",
            DlnaController.extractXmlTag("<root><friendlyName>Living Room &amp; TV</friendlyName></root>", "friendlyName")
        );
        // Word boundary prevents prefix tag collisions (<UDNList> must not match <UDN>)
        assertEquals(
            "uuid:tv-123",
            DlnaController.extractXmlTag("<root><UDNList>skip</UDNList><UDN>uuid:tv-123</UDN></root>", "UDN")
        );
        // Special characters in relative HLS segment paths still resolve cleanly via resolveUrlSafe
        List<String> specialSegs = OfflineDownloadManager.extractHlsSegments(
            "#EXTM3U\n#EXTINF:5.0,\nseg [1].ts\n",
            "https://cdn.example.com/hls/index.m3u8"
        );
        assertEquals(1, specialSegs.size());
        assertEquals("https://cdn.example.com/hls/seg [1].ts", specialSegs.get(0));
    }

    @Test
    public void smoothVolumeTargetsInterpolateBetweenHardwareSteps() {
        // 0% -> hw=0, gain=0
        float[] zero = PhonePlayerActivity.computeSmoothVolumeTargets(0f, 15);
        assertEquals(0f, zero[0], 0.001f);
        assertEquals(0f, zero[1], 0.001f);

        // 10% of 15 = 1.5 units -> hw=2, gain=0.75 (smooth midpoint between hardware step 1 and 2)
        float[] tenPct = PhonePlayerActivity.computeSmoothVolumeTargets(0.10f, 15);
        assertEquals(2f, tenPct[0], 0.001f);
        assertEquals(0.75f, tenPct[1], 0.001f);
        assertEquals(0.10f, PhonePlayerActivity.computeCurrentVolumeFraction(2, 0.75f, 15), 0.001f);

        // 3% of 15 = 0.45 units -> hw=1, gain=0.45 (fine control below hardware step 1)
        float[] low = PhonePlayerActivity.computeSmoothVolumeTargets(0.03f, 15);
        assertEquals(1f, low[0], 0.001f);
        assertEquals(0.45f, low[1], 0.001f);

        // 100% -> hw=15, gain=1.0
        float[] full = PhonePlayerActivity.computeSmoothVolumeTargets(1f, 15);
        assertEquals(15f, full[0], 0.001f);
        assertEquals(1f, full[1], 0.001f);
    }

    @Test
    public void httpRecoverableCodeDetectsExpiredAndTransientErrors() {
        assertTrue(PhonePlayerActivity.isHttpRecoverableCode(401));
        assertTrue(PhonePlayerActivity.isHttpRecoverableCode(403));
        assertTrue(PhonePlayerActivity.isHttpRecoverableCode(404));
        assertTrue(PhonePlayerActivity.isHttpRecoverableCode(410));
        assertTrue(PhonePlayerActivity.isHttpRecoverableCode(416));
        assertTrue(PhonePlayerActivity.isHttpRecoverableCode(500));
        assertTrue(PhonePlayerActivity.isHttpRecoverableCode(502));
        assertTrue(PhonePlayerActivity.isHttpRecoverableCode(503));
        assertTrue(PhonePlayerActivity.isHttpRecoverableCode(504));
        assertEquals(false, PhonePlayerActivity.isHttpRecoverableCode(200));
        assertEquals(false, PhonePlayerActivity.isHttpRecoverableCode(400));
    }
}
