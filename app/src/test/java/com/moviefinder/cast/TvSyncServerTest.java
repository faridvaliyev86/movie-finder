package com.moviefinder.cast;

import org.junit.Test;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class TvSyncServerTest {

    @Test
    public void isPrivateLanHostAcceptsPrivateIpv4AndRejectsPublicOrDomains() {
        assertTrue(TvSyncServer.isPrivateLanHost("192.168.0.234"));
        assertTrue(TvSyncServer.isPrivateLanHost("192.168.0.234:48293"));
        assertTrue(TvSyncServer.isPrivateLanHost("http://10.0.0.5:48293/ping"));
        assertTrue(TvSyncServer.isPrivateLanHost("172.16.1.2:48291"));
        assertTrue(TvSyncServer.isPrivateLanHost("172.31.255.1"));

        assertFalse(TvSyncServer.isPrivateLanHost(""));
        assertFalse(TvSyncServer.isPrivateLanHost(null));
        assertFalse(TvSyncServer.isPrivateLanHost("8.8.8.8:48293"));
        assertFalse(TvSyncServer.isPrivateLanHost("172.32.0.1"));
        assertFalse(TvSyncServer.isPrivateLanHost("192.169.0.1"));
        assertFalse(TvSyncServer.isPrivateLanHost("evil.example.com:48293"));
        assertFalse(TvSyncServer.isPrivateLanHost("http://evil.example.com"));
        assertFalse(TvSyncServer.isPrivateLanHost("999.168.0.1"));
    }
}
