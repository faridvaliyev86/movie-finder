package com.moviefinder.cast;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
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
}
