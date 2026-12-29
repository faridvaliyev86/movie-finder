package com.moviefinder.cast;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Fetches crowdsourced per-episode intro timestamps from IntroDB (https://api.introdb.app/segments).
 * Returns null silently when unavailable or when an episode has no verified intro segment.
 */
public final class IntroDbClient {
    static final String API_BASE = "https://api.introdb.app/segments";
    private static final int CONNECT_TIMEOUT_MS = 4000;
    private static final int READ_TIMEOUT_MS = 4000;
    private static final int MAX_BODY_BYTES = 64 * 1024;
    private static final long MIN_INTRO_DURATION_MS = 3_000L;
    private static final long MAX_INTRO_DURATION_MS = 300_000L;

    private static final Pattern IMDB_ID_PATTERN = Pattern.compile("^tt\\d{6,10}$", Pattern.CASE_INSENSITIVE);
    private static final Pattern FIRST_INT_PATTERN = Pattern.compile("(\\d+)");

    private IntroDbClient() {}

    static final class IntroSegment {
        final long startMs;
        final long endMs;

        IntroSegment(long startMs, long endMs) {
            this.startMs = startMs;
            this.endMs = endMs;
        }
    }

    static String buildUrl(String imdbId, int season, int episode) {
        if (imdbId == null) return "";
        String cleanImdb = imdbId.trim().toLowerCase(Locale.ROOT);
        if (!IMDB_ID_PATTERN.matcher(cleanImdb).matches()) return "";
        if (season <= 0 || episode <= 0) return "";
        return API_BASE + "?imdb_id=" + cleanImdb + "&season=" + season + "&episode=" + episode;
    }

    static int parsePositiveInt(String raw) {
        if (raw == null || raw.isEmpty()) return 0;
        Matcher m = FIRST_INT_PATTERN.matcher(raw);
        if (!m.find()) return 0;
        try {
            int val = Integer.parseInt(m.group(1));
            return val > 0 ? val : 0;
        } catch (NumberFormatException ignored) {
            return 0;
        }
    }

    static IntroSegment parseSegmentsJson(String json) {
        if (json == null || json.trim().isEmpty()) return null;
        try {
            JSONObject root = new JSONObject(json);
            if (root.optBoolean("no_intro", false)) return null;
            JSONObject intro = root.optJSONObject("intro");
            if (intro == null) return null;

            long startMs = -1L;
            if (intro.has("start_ms") && !intro.isNull("start_ms")) {
                startMs = intro.optLong("start_ms", -1L);
            } else if (intro.has("start_sec") && !intro.isNull("start_sec")) {
                double startSec = intro.optDouble("start_sec", -1.0);
                if (Double.isFinite(startSec) && startSec >= 0.0) {
                    startMs = Math.round(startSec * 1000.0);
                }
            }

            long endMs = -1L;
            if (intro.has("end_ms") && !intro.isNull("end_ms")) {
                endMs = intro.optLong("end_ms", -1L);
            } else if (intro.has("end_sec") && !intro.isNull("end_sec")) {
                double endSec = intro.optDouble("end_sec", -1.0);
                if (Double.isFinite(endSec) && endSec >= 0.0) {
                    endMs = Math.round(endSec * 1000.0);
                }
            }

            if (startMs < 0L) return null;
            long durMs = endMs - startMs;
            if (durMs <= MIN_INTRO_DURATION_MS || durMs > MAX_INTRO_DURATION_MS) return null;
            return new IntroSegment(startMs, endMs);
        } catch (Exception ignored) {
            return null;
        }
    }

    static IntroSegment fetchIntro(String imdbId, String seasonStr, String episodeStr) {
        int season = parsePositiveInt(seasonStr);
        int episode = parsePositiveInt(episodeStr);
        String urlStr = buildUrl(imdbId, season, episode);
        if (urlStr.isEmpty()) return null;

        HttpURLConnection conn = null;
        try {
            URL url = new URL(urlStr);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(READ_TIMEOUT_MS);
            conn.setInstanceFollowRedirects(true);
            conn.setRequestProperty("User-Agent", "MovieFinder/Android");
            conn.setRequestProperty("Accept", "application/json");
            if (conn.getResponseCode() != HttpURLConnection.HTTP_OK) {
                return null;
            }
            try (InputStream in = conn.getInputStream();
                 ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] buf = new byte[4096];
                int total = 0;
                int n;
                while ((n = in.read(buf)) != -1) {
                    total += n;
                    if (total > MAX_BODY_BYTES) return null;
                    out.write(buf, 0, n);
                }
                return parseSegmentsJson(out.toString(StandardCharsets.UTF_8.name()));
            }
        } catch (Exception ignored) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }
}
