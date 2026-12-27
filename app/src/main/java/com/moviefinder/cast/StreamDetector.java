package com.moviefinder.cast;

import java.net.URI;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Identifies playable video/subtitle stream URLs and blocks common ad/popup domains.
 */
public final class StreamDetector {
    private static final Pattern QUALITY_PATTERN = Pattern.compile("(2160|1440|1080|720|480|360|240)p", Pattern.CASE_INSENSITIVE);
    private static final Pattern EXTINF_PATTERN = Pattern.compile("#EXTINF:\\s*([0-9]+(?:\\.[0-9]+)?)", Pattern.CASE_INSENSITIVE);
    private static final Set<String> AD_HOSTS = new HashSet<>(Arrays.asList(
        "doubleclick.net", "googlesyndication.com", "googleadservices.com",
        "adservice.google.com", "mc.yandex.ru", "an.yandex.ru",
        "franecki.net", "franeski.net", "getter.fun",
        "popads.net", "popcash.net", "propellerads.com", "exoclick.com",
        "juicyads.com", "trafficjunky.net", "adsterra.com", "mgid.com",
        "taboola.com", "outbrain.com", "bet365.com", "1xbet.com",
        "mostbet.com", "pin-up.com", "melbet.com", "adriver.ru",
        "adfox.ru", "acint.net", "am15.net", "trafmag.com",
        "marketgid.com", "recreativ.ru", "clickadu.com", "hilltopads.net"
    ));

    public static final class DetectedStream {
        public final String url;
        public final String quality;
        public final String format;
        public final String mimeType;
        public final int score;

        public DetectedStream(String url, String quality, String format, String mimeType, int score) {
            this.url = url;
            this.quality = quality;
            this.format = format;
            this.mimeType = mimeType;
            this.score = score;
        }
    }

    private StreamDetector() {}

    public static boolean isBlockedAdUrl(String url) {
        if (url == null || url.isEmpty()) return false;
        String host = null;
        try {
            host = URI.create(url).getHost();
        } catch (Exception ignored) {
            try {
                host = new java.net.URL(url).getHost();
            } catch (Exception ignored2) {}
        }
        if (host == null) return false;
        String lower = host.toLowerCase(Locale.ROOT);
        for (String blocked : AD_HOSTS) {
            if (lower.equals(blocked) || lower.endsWith("." + blocked)) {
                return true;
            }
        }
        return false;
    }

    public static boolean isSubtitleUrl(String url) {
        if (url == null) return false;
        String clean = stripQuery(url).toLowerCase(Locale.ROOT);
        return clean.endsWith(".vtt") || clean.endsWith(".srt");
    }

    public static DetectedStream classifyVideoUrl(String url) {
        if (url == null || url.isEmpty()) return null;
        if (!url.startsWith("http://") && !url.startsWith("https://")) return null;
        if (isBlockedAdUrl(url)) return null;

        String lower = url.toLowerCase(Locale.ROOT);
        String clean = stripQuery(lower);

        // Ignore HLS/DASH segments, images, fonts, scripts, trailers/ads
        if (clean.endsWith(".ts") || clean.endsWith(".m4s") || clean.endsWith(".aac")
            || clean.endsWith(".jpg") || clean.endsWith(".jpeg") || clean.endsWith(".png")
            || clean.endsWith(".webp") || clean.endsWith(".gif") || clean.endsWith(".svg")
            || clean.endsWith(".js") || clean.endsWith(".css") || clean.endsWith(".woff2")) {
            return null;
        }
        if (lower.contains("preroll") || lower.contains("/vast") || lower.contains("vast.xml")
            || lower.contains("/ads/") || lower.contains("doubleclick")
            || lower.contains("/banner/") || lower.contains("ad_banner")) {
            return null;
        }

        boolean isHls = clean.endsWith(".m3u8") || lower.contains(".m3u8?") || lower.contains(":hls:manifest.m3u8");
        boolean isMp4 = clean.endsWith(".mp4") || lower.contains(".mp4?");
        boolean isWebm = clean.endsWith(".webm") || lower.contains(".webm?");

        if (!isHls && !isMp4 && !isWebm) {
            return null;
        }

        String format = isHls ? "HLS" : (isWebm ? "WEBM" : "MP4");
        String mime = isHls ? "application/x-mpegurl" : (isWebm ? "video/webm" : "video/mp4");

        String quality = extractQuality(url);
        int score = qualityScore(quality);
        if (isHls) score += 25; // Prefer HLS master/adaptive streams for Chromecast
        if (lower.contains("ultra")) {
            if (!quality.contains("Ultra")) quality = quality.isEmpty() ? "1080p Ultra (VIP)" : (quality + " Ultra (VIP)");
            score -= 250; // Demote HDRezka VIP promo teasers below free streams
        }
        if (quality.isEmpty()) {
            quality = isHls ? "Auto HLS" : format;
        }

        return new DetectedStream(url, quality, format, mime, score);
    }

    private static String extractQuality(String url) {
        Matcher m = QUALITY_PATTERN.matcher(url);
        if (m.find()) {
            return m.group(1) + "p";
        }
        if (url.toLowerCase(Locale.ROOT).matches(".*(?:^|[^a-z0-9])4k(?:[^a-z0-9]|$).*")) return "2160p";
        return "";
    }

    private static int qualityScore(String quality) {
        if (quality.contains("2160")) return 500;
        if (quality.contains("1440")) return 400;
        if (quality.contains("1080")) return 300;
        if (quality.contains("720")) return 200;
        if (quality.contains("480")) return 120;
        if (quality.contains("360")) return 80;
        if (quality.contains("240")) return 40;
        return 150;
    }

    /**
     * Sums #EXTINF durations from an HLS media playlist. Returns -1 if not a media playlist.
     */
    public static double parseHlsDurationSeconds(String m3u8Content) {
        if (m3u8Content == null || m3u8Content.isEmpty()) return -1.0;
        Matcher m = EXTINF_PATTERN.matcher(m3u8Content);
        double total = 0.0;
        int count = 0;
        while (m.find()) {
            try {
                total += Double.parseDouble(m.group(1));
                count++;
            } catch (NumberFormatException ignored) {
            }
        }
        return count > 0 ? total : -1.0;
    }

    /**
     * Extracts and resolves the first variant playlist URL from an HLS master playlist.
     */
    public static String extractFirstHlsVariantUrl(String m3u8Content, String baseUrl) {
        if (m3u8Content == null || !m3u8Content.contains("#EXT-X-STREAM-INF")) return "";
        String[] lines = m3u8Content.split("\\r?\\n");
        boolean expectUrl = false;
        for (String raw : lines) {
            String line = raw.trim();
            if (line.isEmpty()) continue;
            if (line.startsWith("#EXT-X-STREAM-INF")) {
                expectUrl = true;
                continue;
            }
            if (expectUrl && !line.startsWith("#")) {
                if (line.startsWith("http://") || line.startsWith("https://")) return line;
                try {
                    return URI.create(baseUrl).resolve(line).toString();
                } catch (Exception ignored) {
                    try {
                        return new java.net.URL(new java.net.URL(baseUrl), line).toString();
                    } catch (Exception ignored2) {
                        return "";
                    }
                }
            }
        }
        return "";
    }

    private static String stripQuery(String url) {
        int q = url.indexOf('?');
        int h = url.indexOf('#');
        int cut = url.length();
        if (q >= 0 && q < cut) cut = q;
        if (h >= 0 && h < cut) cut = h;
        return url.substring(0, cut);
    }
}
