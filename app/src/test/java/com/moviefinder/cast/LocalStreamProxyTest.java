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
        assertEquals("video/mp4  X-Injected: 1", LocalStreamProxy.sanitizeHeaderValue("video/mp4\r\nX-Injected: 1"));
    }
}
