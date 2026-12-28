package com.moviefinder.cast;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

public class KinoGoClientTest {

    @Test
    public void parseEmbedHtml_extractsMovieDashHlsAudioAndSubtitles() throws Exception {
        String html = "<script>makePlayer({\n"
            + "  blocked: false,\n"
            + "  title: \"Апокалипсис\",\n"
            + "  source: {\n"
            + "    dash: \"https://cdn.example.com/movie/123.mpd?t=999\",\n"
            + "    hls: \"https://cdn.example.com/movie/master.m3u8?t=999\",\n"
            + "    audio: {\"names\":[\"LostFilm\",\"Eng.Original\"],\"order\":[0,1]},\n"
            + "    cc: [{\"url\":\"https://cdn.example.com/en.vtt\",\"name\":\"Eng. full - 1\"}]\n"
            + "  }\n"
            + "});</script>";

        JSONObject res = KinoGoClient.parseEmbedHtml(html, "https://api.datavex.ws/embed/imdb/tt0472043");
        assertNotNull(res);
        assertTrue(res.getBoolean("found"));
        assertFalse(res.getBoolean("isSeries"));
        assertEquals("Апокалипсис", res.getString("title"));
        assertEquals("https://cdn.example.com/movie/123.mpd?t=999", res.getString("dash"));
        assertEquals("https://cdn.example.com/movie/master.m3u8?t=999", res.getString("hls"));
        JSONArray names = res.getJSONArray("audioNames");
        assertEquals(2, names.length());
        assertEquals("Eng.Original", names.getString(1));
        JSONArray cc = res.getJSONArray("cc");
        assertEquals(1, cc.length());
        assertEquals("https://cdn.example.com/en.vtt", cc.getJSONObject(0).getString("url"));
    }

    @Test
    public void parseEmbedHtml_extractsSeriesSeasonsWithEscapedQuotes() throws Exception {
        String html = "<script>makePlayer({\n"
            + "  playlist: {\n"
            + "    seasons: [{\"season\":1,\"episodes\":[{\"episode\":\"1\",\"title\":\"Pilot\","
            + "\"dash\":\"https://cdn.example.com/s1e1.mpd\",\"hls\":\"https://cdn.example.com/s1e1.m3u8\","
            + "\"audio\":{\"names\":[\"Дмитрий \\\"Goblin\\\" Пучков\",\"Eng.Original\"]},"
            + "\"cc\":[{\"url\":\"https://cdn.example.com/s1e1.vtt\",\"name\":\"Eng. full\"}]}]}]\n"
            + "  }\n"
            + "});</script>";

        JSONObject res = KinoGoClient.parseEmbedHtml(html, "https://api.datavex.ws/embed/imdb/tt0903747");
        assertNotNull(res);
        assertTrue(res.getBoolean("found"));
        assertTrue(res.getBoolean("isSeries"));
        JSONArray seasons = res.getJSONArray("seasons");
        assertEquals(1, seasons.length());
        JSONObject s1 = seasons.getJSONObject(0);
        assertEquals("1", s1.getString("season"));
        JSONObject ep1 = s1.getJSONArray("episodes").getJSONObject(0);
        assertEquals("1", ep1.getString("episode"));
        assertEquals("Дмитрий \"Goblin\" Пучков", ep1.getJSONArray("audioNames").getString(0));
        assertEquals("Eng.Original", ep1.getJSONArray("audioNames").getString(1));
    }

    @Test
    public void parseLightsearchHtml_andPickBestHit_prefersExactYearAndType() {
        String html = "<a href=\"/999-wrong.html\" class=\"lightsearch__item\">"
            + "<div class=\"lightsearch__itemTitle\">Апокалипсис (2020)</div></a>"
            + "<a href=\"/18865-apokalipsis.html\" class=\"lightsearch__item\">"
            + "<div class=\"lightsearch__itemTitle\">Апокалипсис (2006)</div></a>";
        List<KinoGoClient.SearchHit> hits = KinoGoClient.parseLightsearchHtml(html);
        assertEquals(2, hits.size());
        KinoGoClient.SearchHit best = KinoGoClient.pickBestHit(hits, "Apocalypto", 2006, false);
        assertNotNull(best);
        assertEquals("https://lv.kinogo.ec/18865-apokalipsis.html", best.url);
    }

    @Test
    public void extractDatavexEmbedUrl_findsEmbedInsideTabs() {
        String page = "<ul class=\"js-player-tabs\"><li data-src=\"https://cinemar.cc/embed/1\">Tab1</li>"
            + "<li data-src=\"https://api.datavex.ws/embed/movie/168\">Плеер 1</li></ul>";
        assertEquals("https://api.datavex.ws/embed/movie/168", KinoGoClient.extractDatavexEmbedUrl(page));
    }

    @Test
    public void userAgent_matchesSharedPlaybackUserAgent() {
        assertEquals(LocalStreamProxy.DEFAULT_USER_AGENT, KinoGoClient.USER_AGENT);
    }

    @Test
    public void parseEmbedHtml_rejectsBlockedEmbedAndSkipsFalseMarkerInTitle() throws Exception {
        String blocked = "<script>makePlayer({ blocked: true, source: { hls: \"https://cdn.example.com/a.m3u8\" } });</script>";
        assertEquals(null, KinoGoClient.parseEmbedHtml(blocked, "https://api.datavex.ws/embed/movie/1"));

        String trickyTitle = "<script>makePlayer({\n"
            + "  blocked: false,\n"
            + "  title: \"Movie audio: special edition\",\n"
            + "  source: {\n"
            + "    hls: \"https://cdn.example.com/master.m3u8\",\n"
            + "    audio: {\"names\":[\"Eng.Original\"]}\n"
            + "  }\n"
            + "});</script>";
        JSONObject res = KinoGoClient.parseEmbedHtml(trickyTitle, "https://api.datavex.ws/embed/movie/2");
        assertNotNull(res);
        assertEquals("Eng.Original", res.getJSONArray("audioNames").getString(0));
    }

    @Test
    public void pickBestHit_prefersTitleMatchOverWrongTitleSameYear() {
        List<KinoGoClient.SearchHit> hits = java.util.Arrays.asList(
            new KinoGoClient.SearchHit("https://lv.kinogo.ec/1.html", "Completely Different Film (2010)", 2010, false),
            new KinoGoClient.SearchHit("https://lv.kinogo.ec/2.html", "Inception (2010)", 2010, false)
        );
        KinoGoClient.SearchHit best = KinoGoClient.pickBestHit(hits, "Inception", 2010, false);
        assertNotNull(best);
        assertEquals("https://lv.kinogo.ec/2.html", best.url);
    }

    @Test
    public void parseEmbedHtml_detectsCamripWithoutFalsePositiveOnWidthOverride() throws Exception {
        String camHtml = "<script>makePlayer({blocked:false,title:\"Дюна: Часть третья\","
            + "source:{hls:\"https://cdn.example.com/m.m3u8\","
            + "audio:{\"names\":[\"Dragon Money Studio\",\"Рус. Дубл. (звук с TS)\"]}},"
            + "qualityByWidth:{\"864\":480}});</script>";
        JSONObject cam = KinoGoClient.parseEmbedHtml(camHtml, "https://api.datavex.ws/embed/imdb/tt31378509");
        assertNotNull(cam);
        assertTrue(cam.getBoolean("isCamrip"));

        String hdHtml = "<script>makePlayer({blocked:false,title:\"Дюна: Часть вторая\","
            + "source:{hls:\"https://cdn.example.com/m.m3u8\",dash:\"https://cdn.example.com/m.mpd\","
            + "audio:{\"names\":[\"Рус. Дублированный\",\"Red Head Sound\",\"delete\"]}},"
            + "qualityByWidth:{\"864\":480}});</script>";
        JSONObject hd = KinoGoClient.parseEmbedHtml(hdHtml, "https://api.datavex.ws/embed/imdb/tt15239678");
        assertNotNull(hd);
        assertFalse(hd.getBoolean("isCamrip"));
        assertEquals(0, hd.getInt("maxQuality"));
    }

    @Test
    public void pickBestHit_rejectsUnrelatedSameYearWrongYearAndWrongType() {
        List<KinoGoClient.SearchHit> noisy = java.util.Arrays.asList(
            new KinoGoClient.SearchHit("https://lv.kinogo.ec/4700-karatel-1989.html", "Каратель (1989)", 1989, false),
            new KinoGoClient.SearchHit("https://lv.kinogo.ec/7777-tvin-piks-1990.html", "Твин Пикс (1990)", 1990, true),
            new KinoGoClient.SearchHit("https://lv.kinogo.ec/999-fire-walk.html", "Твин Пикс: Сквозь огонь (1992)", 1992, false)
        );
        // Year-poisoned query for Twin Peaks (1989) movie must NOT pick Каратель (1989), wrong-year 1992, or series 1990
        assertEquals(null, KinoGoClient.pickBestHit(noisy, "Twin Peaks", 1989, false, true));
        // Clean series query for Twin Peaks (1990) picks the matching series
        KinoGoClient.SearchHit seriesHit = KinoGoClient.pickBestHit(noisy, "Twin Peaks", 1990, true, false);
        assertNotNull(seriesHit);
        assertEquals("https://lv.kinogo.ec/7777-tvin-piks-1990.html", seriesHit.url);
    }
}
