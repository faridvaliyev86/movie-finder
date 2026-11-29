package com.moviefinder.cast;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

public class OfflineDownloadHelpersTest {

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private static byte[] tsPackets(int count, int packetSize, int syncOffset) {
        byte[] b = new byte[count * packetSize];
        for (int i = 0; i < count; i++) b[i * packetSize + syncOffset] = 0x47;
        return b;
    }

    private File write(String name, byte[] data) throws IOException {
        File f = tmp.newFile(name);
        try (FileOutputStream fos = new FileOutputStream(f)) {
            fos.write(data);
        }
        return f;
    }

    @Test
    public void sniffDetectsMpegTsEvenWhenNamedMp4() throws IOException {
        File f = write("legacy.mp4", tsPackets(4, 188, 0));
        assertEquals("video/mp2t", OfflineDownloadManager.sniffContainerMime(f));
        byte[] m2ts = tsPackets(3, 192, 4);
        assertEquals("video/mp2t", OfflineDownloadManager.sniffContainerMime(m2ts, m2ts.length));
    }

    @Test
    public void sniffDetectsMp4AndMatroska() {
        byte[] mp4 = new byte[32];
        System.arraycopy("ftypisom".getBytes(StandardCharsets.ISO_8859_1), 0, mp4, 4, 8);
        assertEquals("video/mp4", OfflineDownloadManager.sniffContainerMime(mp4, mp4.length));

        byte[] fmp4Init = new byte[16];
        System.arraycopy("styp".getBytes(StandardCharsets.ISO_8859_1), 0, fmp4Init, 4, 4);
        assertEquals("video/mp4", OfflineDownloadManager.sniffContainerMime(fmp4Init, fmp4Init.length));

        byte[] webm = new byte[40];
        webm[0] = 0x1A; webm[1] = 0x45; webm[2] = (byte) 0xDF; webm[3] = (byte) 0xA3;
        System.arraycopy("webm".getBytes(StandardCharsets.ISO_8859_1), 0, webm, 20, 4);
        assertEquals("video/webm", OfflineDownloadManager.sniffContainerMime(webm, webm.length));
    }

    @Test
    public void sniffReturnsNullForUnknownShortOrMissing() throws IOException {
        byte[] lone = new byte[100];
        lone[0] = 0x47; // a single sync byte without a second packet is not proof of TS
        assertNull(OfflineDownloadManager.sniffContainerMime(lone, lone.length));
        assertNull(OfflineDownloadManager.sniffContainerMime("<html>expired</html>".getBytes(StandardCharsets.UTF_8), 20));
        assertNull(OfflineDownloadManager.sniffContainerMime(new File(tmp.getRoot(), "missing.ts")));
        assertNull(OfflineDownloadManager.sniffContainerMime(write("empty.ts", new byte[0])));
    }

    @Test
    public void progressiveResumeRequiresIdenticalRemoteSize() {
        assertTrue(OfflineDownloadManager.isSameProgressiveResource(1_000L, 1_000L, 400L));
        assertTrue(OfflineDownloadManager.isSameProgressiveResource(1_000L, 1_000L, 1_000L));
        assertFalse(OfflineDownloadManager.isSameProgressiveResource(1_000L, 1_200L, 400L)); // other track/quality
        assertFalse(OfflineDownloadManager.isSameProgressiveResource(0L, 1_000L, 400L));     // size never recorded
        assertFalse(OfflineDownloadManager.isSameProgressiveResource(1_000L, -1L, 400L));    // remote size unknown
        assertFalse(OfflineDownloadManager.isSameProgressiveResource(1_000L, 1_000L, 1_001L));
    }

    @Test
    public void hlsResumeRequiresSamePlaylistShape() {
        assertTrue(OfflineDownloadManager.isSameHlsPlaylist(600, 3_600_000L, 600, 3_600_400L));
        assertFalse(OfflineDownloadManager.isSameHlsPlaylist(600, 3_600_000L, 601, 3_600_000L));
        assertFalse(OfflineDownloadManager.isSameHlsPlaylist(600, 3_600_000L, 600, 3_620_000L));
        assertFalse(OfflineDownloadManager.isSameHlsPlaylist(0, 0L, 600, 3_600_000L));
        assertTrue(OfflineDownloadManager.isSameHlsPlaylist(600, 0L, 600, 3_600_000L));
    }

    @Test
    public void contentRangeParsing() {
        assertEquals(12345L, OfflineDownloadManager.parseContentRangeTotal("bytes 0-0/12345"));
        assertEquals(0L, OfflineDownloadManager.parseContentRangeStart("bytes 0-0/12345"));
        assertEquals(4096L, OfflineDownloadManager.parseContentRangeStart("bytes 4096-8191/12345"));
        assertEquals(-1L, OfflineDownloadManager.parseContentRangeTotal("bytes 0-0/*"));
        assertEquals(-1L, OfflineDownloadManager.parseContentRangeTotal(null));
        assertEquals(-1L, OfflineDownloadManager.parseContentRangeStart("garbage"));
    }

    @Test
    public void buildRangesCoversRemainderInOrder() {
        List<long[]> r = OfflineDownloadManager.buildRanges(100L, 1_000L, 400L);
        assertEquals(3, r.size());
        assertEquals(100L, r.get(0)[0]);
        assertEquals(499L, r.get(0)[1]);
        assertEquals(500L, r.get(1)[0]);
        assertEquals(900L, r.get(2)[0]);
        assertEquals(999L, r.get(2)[1]);
        assertTrue(OfflineDownloadManager.buildRanges(1_000L, 1_000L, 400L).isEmpty());
    }

    @Test
    public void hlsDurationAndInitSegment() {
        String fmp4 = "#EXTM3U\n#EXT-X-MAP:URI=\"init.mp4\"\n#EXTINF:6.006,\nseg0.m4s\n#EXTINF:4.5,\nseg1.m4s\n";
        assertEquals(10506L, OfflineDownloadManager.hlsDurationMs(fmp4));
        assertEquals("https://cdn.example.com/v/init.mp4",
            OfflineDownloadManager.extractHlsInitSegment(fmp4, "https://cdn.example.com/v/index.m3u8"));
        assertNull(OfflineDownloadManager.extractHlsInitSegment("#EXTM3U\n#EXTINF:6,\na.ts\n", "https://x/y.m3u8"));
    }

    @Test
    public void retryPolicy() {
        assertTrue(OfflineDownloadManager.isRetryableStatus(503));
        assertTrue(OfflineDownloadManager.isRetryableStatus(429));
        assertTrue(OfflineDownloadManager.isRetryableStatus(408));
        assertFalse(OfflineDownloadManager.isRetryableStatus(403));
        assertFalse(OfflineDownloadManager.isRetryableStatus(404));
        assertTrue(OfflineDownloadManager.isRetryable(new java.net.SocketTimeoutException("timeout")));
        assertFalse(OfflineDownloadManager.isRetryable(new IOException("Cancelled")));
        assertFalse(OfflineDownloadManager.isRetryable(new OfflineDownloadManager.LowStorageException()));
        assertFalse(OfflineDownloadManager.isRetryable(new OfflineDownloadManager.HttpStatusException(410, "HTTP 410")));
        assertEquals(1000L, OfflineDownloadManager.backoffMs(1));
        assertEquals(2000L, OfflineDownloadManager.backoffMs(2));
        assertEquals(8000L, OfflineDownloadManager.backoffMs(9));
    }
}
