package com.moviefinder.cast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Resolves movies and multi-season TV series from lv.kinogo.ec and its primary
 * Collaps/VenomPlayer backend (api.datavex.ws).
 *
 * Strategy:
 * 1. Direct exact IMDb lookup: https://api.datavex.ws/embed/imdb/{tt...}
 * 2. Fallback site search: https://lv.kinogo.ec/ lightsearch -> movie page -> api.datavex.ws embed
 */
public final class KinoGoClient {
    static final String KINOGO_BASE = "https://lv.kinogo.ec";
    static final String DATAVEX_BASE = "https://api.datavex.ws";
    static final String STREAM_REFERER = "https://api.datavex.ws/";
    // Must match the playback/proxy/download User-Agent because datavex signs segment URLs with a UA hash (hu=).
    static final String USER_AGENT = LocalStreamProxy.DEFAULT_USER_AGENT;

    private static final Pattern IMDB_ID_PATTERN = Pattern.compile("^tt\\d{6,10}$", Pattern.CASE_INSENSITIVE);
    private static final Pattern LOGIN_HASH_PATTERN = Pattern.compile("dle_login_hash\\s*=\\s*'([^']+)'");
    private static final Pattern SKIN_PATTERN = Pattern.compile("dle_skin\\s*=\\s*'([^']+)'");
    private static final Pattern LIGHTSEARCH_ITEM_PATTERN = Pattern.compile(
        "<a[^>]+href=\"([^\"]+\\.html)\"[^>]*class=\"lightsearch__item\"[^>]*>(.*?)</a>",
        Pattern.CASE_INSENSITIVE | Pattern.DOTALL
    );
    private static final Pattern LIGHTSEARCH_TITLE_PATTERN = Pattern.compile(
        "class=\"lightsearch__itemTitle\"[^>]*>(.*?)</div>",
        Pattern.CASE_INSENSITIVE | Pattern.DOTALL
    );
    private static final Pattern YEAR_PATTERN = Pattern.compile("\\b(19\\d\\d|20\\d\\d)\\b");
    private static final Pattern BLOCKED_TRUE_PATTERN = Pattern.compile("\\bblocked\\s*:\\s*true\\b");
    private static final Pattern DATAVEX_EMBED_PATTERN = Pattern.compile(
        "https?://api\\.datavex\\.ws/embed/[^\"'\\s<>]+",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern STRING_FIELD_TITLE = Pattern.compile("\\btitle\\s*:\\s*\"((?:\\\\.|[^\"\\\\])*)\"");
    private static final Pattern STRING_FIELD_DASH = Pattern.compile("\\bdash\\s*:\\s*\"((?:\\\\.|[^\"\\\\])*)\"");
    private static final Pattern STRING_FIELD_HLS = Pattern.compile("\\bhls\\s*:\\s*\"((?:\\\\.|[^\"\\\\])*)\"");

    private static volatile String cachedLoginHash = "";
    private static volatile String cachedSkin = "smartphone";
    private static volatile long cachedHashAtMs = 0L;

    private KinoGoClient() {}

    static final class SearchHit {
        final String url;
        final String title;
        final int year;
        final boolean isSeries;

        SearchHit(String url, String title, int year, boolean isSeries) {
            this.url = url;
            this.title = title;
            this.year = year;
            this.isSeries = isSeries;
        }
    }

    public static String resolveAndLoad(String imdbId, String title, int year, boolean isSeries) throws Exception {
        String cleanImdb = imdbId == null ? "" : imdbId.trim();
        if (IMDB_ID_PATTERN.matcher(cleanImdb).matches()) {
            String embedUrl = DATAVEX_BASE + "/embed/imdb/" + cleanImdb;
            try {
                String html = httpGet(embedUrl, KINOGO_BASE + "/");
                JSONObject parsed = parseEmbedHtml(html, embedUrl);
                if (parsed != null && parsed.optBoolean("found", false)) {
                    return parsed.toString();
                }
            } catch (Exception ignored) {
                // Fall through to lv.kinogo.ec title search
            }
        }

        String cleanTitle = title == null ? "" : title.trim();
        if (!cleanTitle.isEmpty()) {
            String pageUrl = searchKinoGoPage(cleanTitle, year, isSeries);
            if (!pageUrl.isEmpty()) {
                String pageHtml = httpGet(pageUrl, KINOGO_BASE + "/");
                String embedUrl = extractDatavexEmbedUrl(pageHtml);
                if (!embedUrl.isEmpty()) {
                    String embedHtml = httpGet(embedUrl, pageUrl);
                    JSONObject parsed = parseEmbedHtml(embedHtml, embedUrl);
                    if (parsed != null && parsed.optBoolean("found", false)) {
                        parsed.put("kinogoPageUrl", pageUrl);
                        return parsed.toString();
                    }
                }
            }
        }

        JSONObject notFound = new JSONObject();
        notFound.put("found", false);
        notFound.put("provider", "kinogo");
        return notFound.toString();
    }

    private static String searchKinoGoPage(String title, int year, boolean isSeries) {
        try {
            ensureSearchHash();
            if (cachedLoginHash.isEmpty()) return "";
            String[] queries = year > 1900 ? new String[]{title, title + " " + year} : new String[]{title};
            for (int i = 0; i < queries.length; i++) {
                String q = queries[i];
                boolean queryHasYear = i > 0;
                String body = "method=search"
                    + "&query=" + URLEncoder.encode(q, "UTF-8")
                    + "&story=" + URLEncoder.encode(q, "UTF-8")
                    + "&user_hash=" + URLEncoder.encode(cachedLoginHash, "UTF-8")
                    + "&skin=" + URLEncoder.encode(cachedSkin, "UTF-8");
                String rawJson = httpPostForm(
                    KINOGO_BASE + "/engine/ajax/controller.php?mod=lightsearch",
                    body,
                    KINOGO_BASE + "/"
                );
                if (rawJson == null || rawJson.isEmpty()) continue;
                JSONObject obj = new JSONObject(rawJson);
                String html = obj.optString("html", "");
                List<SearchHit> hits = parseLightsearchHtml(html);
                SearchHit best = pickBestHit(hits, title, year, isSeries, queryHasYear);
                if (best != null && !best.url.isEmpty()) {
                    return best.url;
                }
            }
        } catch (Exception ignored) {
        }
        return "";
    }

    private static void ensureSearchHash() throws Exception {
        long now = System.currentTimeMillis();
        if (!cachedLoginHash.isEmpty() && (now - cachedHashAtMs) < 20 * 60_000L) {
            return;
        }
        String home = httpGet(KINOGO_BASE + "/", KINOGO_BASE + "/");
        Matcher hm = LOGIN_HASH_PATTERN.matcher(home);
        if (hm.find()) {
            cachedLoginHash = hm.group(1);
            cachedHashAtMs = now;
        }
        Matcher sm = SKIN_PATTERN.matcher(home);
        if (sm.find()) {
            cachedSkin = sm.group(1);
        }
    }

    static List<SearchHit> parseLightsearchHtml(String html) {
        List<SearchHit> out = new ArrayList<>();
        if (html == null || html.isEmpty()) return out;
        Matcher m = LIGHTSEARCH_ITEM_PATTERN.matcher(html);
        while (m.find()) {
            String href = m.group(1).trim();
            String inner = m.group(2);
            if (href.startsWith("/")) {
                href = KINOGO_BASE + href;
            }
            String title = "";
            Matcher tm = LIGHTSEARCH_TITLE_PATTERN.matcher(inner);
            if (tm.find()) {
                title = tm.group(1).replaceAll("<[^>]+>", "").trim();
            }
            int year = 0;
            Matcher ym = YEAR_PATTERN.matcher(title);
            if (ym.find()) {
                try {
                    year = Integer.parseInt(ym.group(1));
                } catch (NumberFormatException ignored) {}
            }
            String lower = (title + " " + href).toLowerCase(Locale.ROOT);
            boolean isSeries = lower.contains("сезон") || lower.contains("сериал") || lower.contains("-serial");
            out.add(new SearchHit(href, title, year, isSeries));
        }
        return out;
    }

    static SearchHit pickBestHit(List<SearchHit> hits, String queryTitle, int year, boolean isSeries) {
        return pickBestHit(hits, queryTitle, year, isSeries, false);
    }

    static SearchHit pickBestHit(List<SearchHit> hits, String queryTitle, int year, boolean isSeries, boolean queryHasYear) {
        if (hits == null || hits.isEmpty()) return null;
        String normQ = normalizeTitleForMatch(queryTitle);
        String phonQ = phoneticNorm(queryTitle);
        SearchHit best = null;
        int bestScore = Integer.MIN_VALUE;
        for (int i = 0; i < hits.size(); i++) {
            SearchHit h = hits.get(i);
            if (h == null) continue;
            if (year > 1900 && h.year > 1900 && Math.abs(h.year - year) > 1) continue;
            if (h.isSeries != isSeries) continue;

            int titleScore = scoreTitleOrSlug(normQ, phonQ, h.title, h.url);
            if (queryHasYear && !normQ.isEmpty() && titleScore <= 0) continue;

            int score = Math.max(0, 20 - i * 3); // lightsearch already ranks best match first
            score += titleScore;
            if (year > 1900 && h.year > 1900) {
                score += (h.year == year) ? 50 : 20;
            }
            score += 25;
            if (score > bestScore) {
                bestScore = score;
                best = h;
            }
        }
        return best;
    }

    private static int scoreTitleOrSlug(String normQ, String phonQ, String hitTitle, String hitUrl) {
        String slug = extractUrlSlugText(hitUrl);
        int best = 0;
        best = Math.max(best, scoreNormalizedTitle(normQ, normalizeTitleForMatch(hitTitle)));
        best = Math.max(best, scoreNormalizedTitle(normQ, normalizeTitleForMatch(slug)));
        best = Math.max(best, scoreNormalizedTitle(phonQ, phoneticNorm(hitTitle)));
        best = Math.max(best, scoreNormalizedTitle(phonQ, phoneticNorm(slug)));
        return best;
    }

    private static int scoreNormalizedTitle(String normQ, String normH) {
        if (normQ.isEmpty() || normH.isEmpty()) return 0;
        if (normH.equals(normQ)) return 45;
        if (normH.contains(normQ) || (normH.length() >= 4 && normQ.contains(normH))) return 25;
        String[] qTokens = normQ.split(" ");
        String[] hTokens = normH.split(" ");
        int meaningful = 0;
        int matched = 0;
        for (String qt : qTokens) {
            if (qt.length() < 2) continue;
            meaningful++;
            boolean found = false;
            for (String ht : hTokens) {
                if (ht.equals(qt) || (qt.length() >= 4 && ht.length() >= 4 && ht.startsWith(qt.substring(0, 4)))) {
                    found = true;
                    break;
                }
            }
            if (found) matched++;
        }
        if (meaningful == 0 || matched == 0) return 0;
        return Math.max(10, (matched * 20) / meaningful);
    }

    private static String extractUrlSlugText(String url) {
        if (url == null || url.isEmpty()) return "";
        String path = url.replaceFirst("^https?://[^/]+", "");
        int qIdx = path.indexOf('?');
        if (qIdx >= 0) path = path.substring(0, qIdx);
        int slash = path.lastIndexOf('/');
        String seg = slash >= 0 ? path.substring(slash + 1) : path;
        return seg
            .replaceAll("\\.html?$", "")
            .replaceAll("^\\d+-", "")
            .replaceAll("-latest$", "")
            .replaceAll("-(?:19|20)\\d{2}$", "")
            .replace('-', ' ')
            .trim();
    }

    private static String transliterateRuToLat(String s) {
        if (s == null || s.isEmpty()) return "";
        StringBuilder sb = new StringBuilder(s.length() * 2);
        for (int i = 0; i < s.length(); i++) {
            char c = Character.toLowerCase(s.charAt(i));
            switch (c) {
                case 'а': sb.append('a'); break;
                case 'б': sb.append('b'); break;
                case 'в': sb.append('v'); break;
                case 'г': sb.append('g'); break;
                case 'д': sb.append('d'); break;
                case 'е': case 'ё': case 'э': sb.append('e'); break;
                case 'ж': sb.append("zh"); break;
                case 'з': sb.append('z'); break;
                case 'и': sb.append('i'); break;
                case 'й': case 'ы': sb.append('y'); break;
                case 'к': sb.append('k'); break;
                case 'л': sb.append('l'); break;
                case 'м': sb.append('m'); break;
                case 'н': sb.append('n'); break;
                case 'о': sb.append('o'); break;
                case 'п': sb.append('p'); break;
                case 'р': sb.append('r'); break;
                case 'с': sb.append('s'); break;
                case 'т': sb.append('t'); break;
                case 'у': sb.append('u'); break;
                case 'ф': sb.append('f'); break;
                case 'х': sb.append("kh"); break;
                case 'ц': sb.append("ts"); break;
                case 'ч': sb.append("ch"); break;
                case 'ш': sb.append("sh"); break;
                case 'щ': sb.append("shch"); break;
                case 'ъ': case 'ь': break;
                case 'ю': sb.append("yu"); break;
                case 'я': sb.append("ya"); break;
                default: sb.append(c);
            }
        }
        return sb.toString();
    }

    private static String phoneticNorm(String s) {
        String t = transliterateRuToLat(s == null ? "" : s.toLowerCase(Locale.ROOT));
        t = t.replaceAll("\\([^)]*\\)", " ")
            .replaceAll("ph", "f")
            .replaceAll("shch|sch", "sh")
            .replaceAll("kh", "h")
            .replaceAll("qu", "kv")
            .replaceAll("w", "v")
            .replaceAll("x", "ks")
            .replaceAll("c(?=[eiy])", "s")
            .replaceAll("ck|c", "k")
            .replaceAll("ea|ee|ie|y", "i")
            .replaceAll("oo|ou", "u")
            .replaceAll("([a-z])\\1+", "$1")
            .replaceAll("[^a-z0-9]+", " ")
            .trim();
        return t;
    }

    private static String normalizeTitleForMatch(String s) {
        if (s == null) return "";
        return s.toLowerCase(Locale.ROOT)
            .replaceAll("\\([^)]*\\)", " ")
            .replaceAll("[^a-z0-9\\u0400-\\u04ff]+", " ")
            .trim();
    }

    static String extractDatavexEmbedUrl(String kinogoPageHtml) {
        if (kinogoPageHtml == null || kinogoPageHtml.isEmpty()) return "";
        Matcher m = DATAVEX_EMBED_PATTERN.matcher(kinogoPageHtml);
        if (m.find()) {
            return m.group(0).replace("&amp;", "&");
        }
        return "";
    }

    static JSONObject parseEmbedHtml(String html, String embedUrl) {
        if (html == null || html.isEmpty()) return null;
        int mpIdx = html.indexOf("makePlayer(");
        if (mpIdx < 0) return null;
        String block = html.substring(mpIdx);
        String headerSlice = block.length() > 4096 ? block.substring(0, 4096) : block;
        if (BLOCKED_TRUE_PATTERN.matcher(headerSlice).find()) {
            return null;
        }
        List<Integer> parsedQualities = parseQualityByWidth(block);
        int maxQuality = parsedQualities.isEmpty() ? 0 : parsedQualities.get(0);
        JSONArray qualitiesArr = new JSONArray();
        for (Integer qVal : parsedQualities) {
            qualitiesArr.put(qVal.intValue());
        }

        // Series check: playlist: { ... seasons: [...] }
        String seasonsArrStr = extractJsonContainerAfter(block, "seasons:", '[', ']');
        if (seasonsArrStr != null && !seasonsArrStr.isEmpty()) {
            try {
                JSONArray rawSeasons = new JSONArray(seasonsArrStr);
                List<JSONObject> seasonList = new ArrayList<>();
                for (int i = 0; i < rawSeasons.length(); i++) {
                    JSONObject s = rawSeasons.optJSONObject(i);
                    if (s == null) continue;
                    int sInt = s.optInt("season", i + 1);
                    String sNum = String.valueOf(sInt);
                    JSONArray rawEps = s.optJSONArray("episodes");
                    if (rawEps == null || rawEps.length() == 0) continue;
                    JSONArray outEps = new JSONArray();
                    for (int j = 0; j < rawEps.length(); j++) {
                        JSONObject ep = rawEps.optJSONObject(j);
                        if (ep == null) continue;
                        String dash = ep.optString("dash", "").trim();
                        String hls = ep.optString("hls", "").trim();
                        if (dash.isEmpty() && hls.isEmpty()) continue;
                        JSONObject outEp = new JSONObject();
                        outEp.put("episode", String.valueOf(ep.optString("episode", String.valueOf(j + 1))));
                        outEp.put("title", ep.optString("title", ""));
                        outEp.put("dash", dash);
                        outEp.put("hls", hls);
                        JSONObject audioObj = ep.optJSONObject("audio");
                        JSONArray audioNames = audioObj != null ? audioObj.optJSONArray("names") : null;
                        outEp.put("audioNames", audioNames != null ? audioNames : new JSONArray());
                        JSONArray ccArr = ep.optJSONArray("cc");
                        outEp.put("cc", ccArr != null ? ccArr : new JSONArray());
                        outEps.put(outEp);
                    }
                    if (outEps.length() > 0) {
                        JSONObject outSeason = new JSONObject();
                        outSeason.put("season", sNum);
                        outSeason.put("_sNum", sInt);
                        outSeason.put("episodes", outEps);
                        seasonList.add(outSeason);
                    }
                }
                seasonList.sort((a, b) -> Integer.compare(a.optInt("_sNum", 0), b.optInt("_sNum", 0)));
                JSONArray outSeasons = new JSONArray();
                for (JSONObject outSeason : seasonList) {
                    outSeason.remove("_sNum");
                    outSeasons.put(outSeason);
                }
                if (outSeasons.length() > 0) {
                    JSONObject res = new JSONObject();
                    res.put("found", true);
                    res.put("provider", "kinogo");
                    res.put("isSeries", true);
                    res.put("pageUrl", embedUrl != null ? embedUrl : "");
                    res.put("referer", STREAM_REFERER);
                    res.put("qualities", qualitiesArr);
                    res.put("maxQuality", maxQuality);
                    res.put("seasons", outSeasons);
                    return res;
                }
            } catch (Exception ignored) {
            }
        }

        // Movie check: source: { dash: "...", hls: "...", audio: {...}, cc: [...] }
        int srcIdx = block.indexOf("source:");
        String srcBlock = srcIdx >= 0 ? block.substring(srcIdx) : block;
        String dash = matchJsString(STRING_FIELD_DASH, srcBlock);
        String hls = matchJsString(STRING_FIELD_HLS, srcBlock);
        if (dash.isEmpty() && hls.isEmpty()) {
            return null;
        }
        String title = matchJsString(STRING_FIELD_TITLE, block);
        JSONArray audioNames = new JSONArray();
        String audioObjStr = extractJsonContainerAfter(srcBlock, "audio:", '{', '}');
        if (audioObjStr != null) {
            try {
                JSONObject audioObj = new JSONObject(audioObjStr);
                JSONArray names = audioObj.optJSONArray("names");
                if (names != null) audioNames = names;
            } catch (Exception ignored) {}
        }
        JSONArray ccArr = new JSONArray();
        String ccArrStr = extractJsonContainerAfter(srcBlock, "cc:", '[', ']');
        if (ccArrStr != null) {
            try {
                ccArr = new JSONArray(ccArrStr);
            } catch (Exception ignored) {}
        }

        try {
            JSONObject res = new JSONObject();
            res.put("found", true);
            res.put("provider", "kinogo");
            res.put("isSeries", false);
            res.put("title", title);
            res.put("pageUrl", embedUrl != null ? embedUrl : "");
            res.put("referer", STREAM_REFERER);
            res.put("dash", dash);
            res.put("hls", hls);
            res.put("audioNames", audioNames);
            res.put("cc", ccArr);
            res.put("qualities", qualitiesArr);
            res.put("maxQuality", maxQuality);
            res.put("isCamrip", isAllCamripAudio(audioNames));
            return res;
        } catch (Exception e) {
            return null;
        }
    }

    private static List<Integer> parseQualityByWidth(String block) {
        // VenomPlayer embeds a constant width-override like qualityByWidth:{"864":480} on every title
        // (including 1080p HD movies). Only treat it as an explicit quality list when it lists HD tiers.
        List<Integer> list = new ArrayList<>();
        String qStr = extractJsonContainerAfter(block, "qualityByWidth:", '{', '}');
        if (qStr == null || qStr.isEmpty()) return list;
        try {
            JSONObject obj = new JSONObject(qStr);
            java.util.Iterator<String> keys = obj.keys();
            while (keys.hasNext()) {
                int v = obj.optInt(keys.next(), 0);
                if (v >= 240 && v <= 2160 && !list.contains(v)) {
                    list.add(v);
                }
            }
            list.sort((a, b) -> Integer.compare(b, a));
            if (list.isEmpty() || list.get(0) < 720) {
                list.clear();
            }
        } catch (Exception ignored) {}
        return list;
    }

    private static boolean isAllCamripAudio(JSONArray audioNames) {
        if (audioNames == null || audioNames.length() == 0) return false;
        int realCount = 0;
        for (int i = 0; i < audioNames.length(); i++) {
            String n = audioNames.optString(i, "").trim().toLowerCase(Locale.ROOT);
            if (n.isEmpty() || "delete".equals(n)) continue;
            realCount++;
            if (!(n.contains("camrip") || n.contains("hdcam") || n.contains("hdts")
                || n.contains("telesync") || n.contains("экранк")
                || n.contains("телесинк") || n.contains("dragon money")
                || n.matches(".*\\bts\\b.*"))) {
                return false;
            }
        }
        return realCount > 0;
    }

    private static String matchJsString(Pattern pattern, String input) {
        if (input == null || input.isEmpty()) return "";
        Matcher m = pattern.matcher(input);
        if (!m.find()) return "";
        String raw = m.group(1);
        try {
            return new JSONArray("[\"" + raw + "\"]").getString(0);
        } catch (Exception e) {
            return raw.replace("\\/", "/");
        }
    }

    /**
     * Finds a JSON object or array immediately following a key like "seasons:" or "audio:"
     * using proper string-aware bracket balancing (handles escaped quotes cleanly).
     */
    static String extractJsonContainerAfter(String text, String marker, char openChar, char closeChar) {
        if (text == null || marker == null) return null;
        int len = text.length();
        int searchFrom = 0;
        while (searchFrom < len) {
            int idx = text.indexOf(marker, searchFrom);
            if (idx < 0) return null;
            int i = idx + marker.length();
            while (i < len && Character.isWhitespace(text.charAt(i))) i++;
            if (i >= len || text.charAt(i) != openChar) {
                searchFrom = idx + marker.length();
                continue;
            }

            int depth = 0;
            boolean inStr = false;
            boolean escaped = false;
            int start = i;
            for (; i < len; i++) {
                char c = text.charAt(i);
                if (inStr) {
                    if (escaped) {
                        escaped = false;
                    } else if (c == '\\') {
                        escaped = true;
                    } else if (c == '"') {
                        inStr = false;
                    }
                } else {
                    if (c == '"') {
                        inStr = true;
                    } else if (c == openChar) {
                        depth++;
                    } else if (c == closeChar) {
                        depth--;
                        if (depth == 0) {
                            return text.substring(start, i + 1);
                        }
                    }
                }
            }
            return null;
        }
        return null;
    }

    private static String httpGet(String urlStr, String referer) throws Exception {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(urlStr).openConnection();
            conn.setRequestMethod("GET");
            conn.setInstanceFollowRedirects(true);
            conn.setConnectTimeout(12_000);
            conn.setReadTimeout(15_000);
            conn.setRequestProperty("User-Agent", USER_AGENT);
            conn.setRequestProperty("Accept-Language", "ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7");
            if (referer != null && !referer.isEmpty()) {
                conn.setRequestProperty("Referer", referer);
            }
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) {
                throw new Exception("HTTP " + code);
            }
            return readStream(conn.getInputStream());
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static String httpPostForm(String urlStr, String formBody, String referer) throws Exception {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(urlStr).openConnection();
            conn.setRequestMethod("POST");
            conn.setDoOutput(true);
            conn.setInstanceFollowRedirects(true);
            conn.setConnectTimeout(12_000);
            conn.setReadTimeout(15_000);
            conn.setRequestProperty("User-Agent", USER_AGENT);
            conn.setRequestProperty("Accept-Language", "ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7");
            conn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8");
            conn.setRequestProperty("X-Requested-With", "XMLHttpRequest");
            if (referer != null && !referer.isEmpty()) {
                conn.setRequestProperty("Referer", referer);
            }
            byte[] bytes = formBody.getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(bytes);
            }
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) {
                throw new Exception("HTTP " + code);
            }
            return readStream(conn.getInputStream());
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static final int MAX_HTTP_BYTES = 4 * 1024 * 1024;

    private static String readStream(InputStream in) throws Exception {
        if (in == null) return "";
        try (InputStream is = in) {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            int total = 0;
            while ((n = is.read(buf)) != -1) {
                total += n;
                if (total > MAX_HTTP_BYTES) break;
                bos.write(buf, 0, n);
            }
            return bos.toString("UTF-8");
        }
    }
}
