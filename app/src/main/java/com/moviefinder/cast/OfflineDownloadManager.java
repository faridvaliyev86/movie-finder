package com.moviefinder.cast;

import android.content.Context;
import android.os.Environment;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Manages offline movie & episode downloads stored inside app-private external Movies storage.
 * Supports progressive MP4 downloads with HTTP Range resume, unencrypted HLS segment fallback,
 * sidecar subtitle (.vtt/.srt) + poster downloads, and live status callbacks for UI & notification.
 */
public final class OfflineDownloadManager {
    private static final String TAG = "OfflineDownloads";
    private static final String INDEX_FILE = "offline_downloads.json";
    private static final long MIN_FREE_BYTES = 250L * 1024L * 1024L;

    public static final String STATUS_DOWNLOADING = "DOWNLOADING";
    public static final String STATUS_PAUSED = "PAUSED";
    public static final String STATUS_COMPLETED = "COMPLETED";
    public static final String STATUS_FAILED = "FAILED";

    public interface Listener {
        void onDownloadsChanged(JSONArray listJson);
    }

    public static final class DownloadItem {
        public final String id;
        public final String title;
        public volatile String quality;
        public final String mediaKey;
        public final String imdbId;
        public final String pageUrl;
        public volatile String downloadUrl;
        public volatile String referer;
        public final String userAgent;
        public volatile String cookie;
        public volatile String mimeType;
        public volatile String videoPath;
        public final String posterUrl;
        public String posterPath;
        public String subtitleLabel;
        public String subtitleUrl;
        public String subtitlePath;
        public volatile String status;
        public volatile long bytesDownloaded;
        public volatile long totalBytes;
        public volatile int completedSegments;
        public volatile String errorMessage;
        public final long createdAt;

        public DownloadItem(
            String id, String title, String quality, String mediaKey, String imdbId,
            String pageUrl, String downloadUrl, String referer, String userAgent, String cookie,
            String mimeType, String videoPath, String posterUrl, String posterPath,
            String subtitleLabel, String subtitleUrl, String subtitlePath,
            String status, long bytesDownloaded, long totalBytes, String errorMessage, long createdAt
        ) {
            this.id = id;
            this.title = title;
            this.quality = quality;
            this.mediaKey = mediaKey;
            this.imdbId = imdbId;
            this.pageUrl = pageUrl;
            this.downloadUrl = downloadUrl;
            this.referer = referer;
            this.userAgent = userAgent;
            this.cookie = cookie;
            this.mimeType = mimeType;
            this.videoPath = videoPath;
            this.posterUrl = posterUrl;
            this.posterPath = posterPath;
            this.subtitleLabel = subtitleLabel;
            this.subtitleUrl = subtitleUrl;
            this.subtitlePath = subtitlePath;
            this.status = status;
            this.bytesDownloaded = bytesDownloaded;
            this.totalBytes = totalBytes;
            this.errorMessage = errorMessage;
            this.createdAt = createdAt;
        }

        public JSONObject toJson() {
            JSONObject o = new JSONObject();
            try {
                o.put("id", id);
                o.put("title", title);
                o.put("quality", quality);
                o.put("mediaKey", mediaKey);
                o.put("imdbId", imdbId);
                o.put("pageUrl", pageUrl);
                o.put("downloadUrl", downloadUrl);
                o.put("referer", referer);
                o.put("userAgent", userAgent == null ? "" : userAgent);
                o.put("mimeType", mimeType);
                o.put("videoPath", videoPath);
                o.put("videoUri", new File(videoPath).toURI().toString());
                o.put("posterUrl", posterUrl);
                o.put("posterPath", posterPath == null ? "" : posterPath);
                o.put("posterUri", (posterPath != null && !posterPath.isEmpty() && new File(posterPath).exists())
                    ? new File(posterPath).toURI().toString() : posterUrl);
                o.put("subtitleLabel", subtitleLabel == null ? "" : subtitleLabel);
                o.put("subtitleUrl", subtitleUrl == null ? "" : subtitleUrl);
                o.put("subtitlePath", subtitlePath == null ? "" : subtitlePath);
                o.put("subtitleUri", (subtitlePath != null && !subtitlePath.isEmpty() && new File(subtitlePath).exists())
                    ? new File(subtitlePath).toURI().toString() : "");
                o.put("status", status);
                o.put("bytesDownloaded", bytesDownloaded);
                o.put("totalBytes", totalBytes);
                o.put("completedSegments", completedSegments);
                int pct = totalBytes > 0 ? (int) Math.min(100L, (bytesDownloaded * 100L) / totalBytes)
                    : (STATUS_COMPLETED.equals(status) ? 100 : 0);
                o.put("progressPct", pct);
                o.put("errorMessage", errorMessage == null ? "" : errorMessage);
                o.put("createdAt", createdAt);
            } catch (Exception ignored) {
            }
            return o;
        }

        public static DownloadItem fromJson(JSONObject o) {
            if (o == null) return null;
            String id = o.optString("id", "");
            String videoPath = o.optString("videoPath", "");
            if (id.isEmpty() || videoPath.isEmpty()) return null;
            String status = o.optString("status", STATUS_PAUSED);
            if (STATUS_DOWNLOADING.equals(status)) {
                status = STATUS_PAUSED;
            }
            DownloadItem item = new DownloadItem(
                id,
                o.optString("title", "Movie"),
                o.optString("quality", ""),
                o.optString("mediaKey", ""),
                o.optString("imdbId", ""),
                o.optString("pageUrl", ""),
                o.optString("downloadUrl", ""),
                o.optString("referer", ""),
                o.optString("userAgent", ""),
                o.optString("cookie", ""),
                o.optString("mimeType", "video/mp4"),
                videoPath,
                o.optString("posterUrl", ""),
                o.optString("posterPath", ""),
                o.optString("subtitleLabel", ""),
                o.optString("subtitleUrl", ""),
                o.optString("subtitlePath", ""),
                status,
                o.optLong("bytesDownloaded", 0L),
                o.optLong("totalBytes", 0L),
                o.optString("errorMessage", ""),
                o.optLong("createdAt", System.currentTimeMillis())
            );
            item.completedSegments = Math.max(0, o.optInt("completedSegments", 0));
            return item;
        }
    }

    private static volatile OfflineDownloadManager instance;

    private final Context appContext;
    private final File baseDir;
    private final File indexFile;
    private final ExecutorService executor = Executors.newFixedThreadPool(2);
    private final Map<String, DownloadItem> items = Collections.synchronizedMap(new LinkedHashMap<>());
    private final Map<String, AtomicBoolean> cancelFlags = Collections.synchronizedMap(new LinkedHashMap<>());
    private final Map<String, HttpURLConnection> activeConnections = new java.util.concurrent.ConcurrentHashMap<>();
    private final Map<String, Object> itemLocks = new java.util.concurrent.ConcurrentHashMap<>();
    private volatile Listener listener;

    private OfflineDownloadManager(Context context) {
        this.appContext = context.getApplicationContext();
        File moviesDir = appContext.getExternalFilesDir(Environment.DIRECTORY_MOVIES);
        if (moviesDir == null) moviesDir = new File(appContext.getFilesDir(), "movies");
        this.baseDir = new File(moviesDir, "offline");
        if (!this.baseDir.exists()) this.baseDir.mkdirs();
        LocalStreamProxy.getInstance().setAllowedLocalRoot(this.baseDir);
        this.indexFile = new File(this.baseDir, INDEX_FILE);
        loadIndex();
    }

    public static OfflineDownloadManager getInstance(Context context) {
        if (instance == null) {
            synchronized (OfflineDownloadManager.class) {
                if (instance == null) {
                    instance = new OfflineDownloadManager(context);
                }
            }
        }
        return instance;
    }

    public void setListener(Listener listener) {
        this.listener = listener;
    }

    public DownloadItem getItem(String id) {
        return id == null ? null : items.get(id);
    }

    public JSONArray getAllJson() {
        JSONArray arr = new JSONArray();
        List<DownloadItem> copy;
        synchronized (items) {
            copy = new ArrayList<>(items.values());
        }
        Collections.reverse(copy);
        for (DownloadItem it : copy) {
            arr.put(it.toJson());
        }
        return arr;
    }

    public int getActiveDownloadCount() {
        int count = 0;
        synchronized (items) {
            for (DownloadItem it : items.values()) {
                if (STATUS_DOWNLOADING.equals(it.status)) count++;
            }
        }
        return count;
    }

    public String startDownload(
        String title, String quality, String mediaKey, String imdbId, String pageUrl,
        String downloadUrl, String referer, String userAgent, String cookie,
        String posterUrl, String subtitleLabel, String subtitleUrl
    ) {
        // Deduplicate by mediaKey so repeated taps or batch re-queues never duplicate files on disk
        if (mediaKey != null && !mediaKey.isEmpty()) {
            DownloadItem existing = findByMediaKey(mediaKey);
            if (existing != null) {
                if (STATUS_COMPLETED.equals(existing.status) || STATUS_DOWNLOADING.equals(existing.status)) {
                    return existing.id;
                }
                String nextUrl = downloadUrl == null ? existing.downloadUrl : downloadUrl;
                String nextQuality = quality == null ? existing.quality : quality;
                boolean oldIsHls = existing.downloadUrl != null && existing.downloadUrl.toLowerCase(Locale.ROOT).contains(".m3u8");
                boolean newIsHls = nextUrl != null && nextUrl.toLowerCase(Locale.ROOT).contains(".m3u8");
                boolean formatChanged = oldIsHls != newIsHls;
                boolean qualityChanged = !nextQuality.equals(existing.quality);
                if (formatChanged) {
                    deleteDownload(existing.id);
                } else {
                    if (qualityChanged) {
                        deleteQuietly(existing.videoPath);
                        existing.quality = nextQuality;
                        existing.completedSegments = 0;
                        existing.bytesDownloaded = 0L;
                        existing.totalBytes = 0L;
                    }
                    existing.downloadUrl = nextUrl;
                    existing.referer = referer == null ? existing.referer : referer;
                    existing.cookie = cookie == null ? existing.cookie : cookie;
                    resumeDownload(existing.id);
                    return existing.id;
                }
            }
        }
        String id = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        boolean isHls = downloadUrl != null && downloadUrl.toLowerCase(Locale.ROOT).contains(".m3u8");
        String ext = isHls ? ".ts" : ".mp4";
        String mime = isHls ? "video/mp2t" : "video/mp4";
        File videoFile = new File(baseDir, id + ext);
        File posterFile = new File(baseDir, id + ".jpg");
        File subFile = (subtitleUrl != null && !subtitleUrl.isEmpty()) ? new File(baseDir, id + ".vtt") : null;

        DownloadItem item = new DownloadItem(
            id,
            title == null || title.isEmpty() ? "Movie" : title,
            quality == null ? "" : quality,
            mediaKey == null ? "" : mediaKey,
            imdbId == null ? "" : imdbId,
            pageUrl == null ? "" : pageUrl,
            downloadUrl == null ? "" : downloadUrl,
            referer == null ? "" : referer,
            userAgent == null ? "" : userAgent,
            cookie == null ? "" : cookie,
            mime,
            videoFile.getAbsolutePath(),
            posterUrl == null ? "" : posterUrl,
            posterFile.getAbsolutePath(),
            subtitleLabel == null ? "" : subtitleLabel,
            subtitleUrl == null ? "" : subtitleUrl,
            subFile != null ? subFile.getAbsolutePath() : "",
            STATUS_DOWNLOADING,
            0L,
            0L,
            "",
            System.currentTimeMillis()
        );
        items.put(id, item);
        saveIndex();
        notifyChanged();
        enqueueWorker(item);
        return id;
    }

    private void abortActiveConnection(String id) {
        HttpURLConnection conn = activeConnections.remove(id);
        if (conn != null) {
            try { conn.disconnect(); } catch (Exception ignored) {}
        }
    }

    private Object lockForItem(String id) {
        return itemLocks.computeIfAbsent(id, k -> new Object());
    }

    public void pauseAllActiveDownloads() {
        boolean anyChanged = false;
        synchronized (items) {
            for (DownloadItem it : items.values()) {
                if (STATUS_DOWNLOADING.equals(it.status)) {
                    AtomicBoolean flag = cancelFlags.get(it.id);
                    if (flag != null) flag.set(true);
                    abortActiveConnection(it.id);
                    it.status = STATUS_PAUSED;
                    anyChanged = true;
                }
            }
        }
        if (anyChanged) {
            executor.execute(this::saveIndex);
            notifyChanged();
        }
        DownloadService.stop(appContext);
    }

    public void pauseDownload(String id) {
        DownloadItem item = items.get(id);
        if (item == null) return;
        AtomicBoolean flag = cancelFlags.get(id);
        if (flag != null) flag.set(true);
        abortActiveConnection(id);
        if (STATUS_DOWNLOADING.equals(item.status)) {
            item.status = STATUS_PAUSED;
            saveIndex();
            notifyChanged();
            if (getActiveDownloadCount() == 0) {
                DownloadService.stop(appContext);
            } else {
                updateServiceNotification(item);
            }
        }
    }

    public void resumeDownload(String id) {
        DownloadItem item = items.get(id);
        if (item == null || STATUS_COMPLETED.equals(item.status) || STATUS_DOWNLOADING.equals(item.status)) return;
        AtomicBoolean prev = cancelFlags.get(id);
        if (prev != null) prev.set(true);
        abortActiveConnection(id);
        item.status = STATUS_DOWNLOADING;
        item.errorMessage = "";
        saveIndex();
        notifyChanged();
        enqueueWorker(item);
    }

    public void deleteDownload(String id) {
        AtomicBoolean flag = cancelFlags.remove(id);
        if (flag != null) flag.set(true);
        abortActiveConnection(id);
        DownloadItem item = items.remove(id);
        if (item != null) {
            deleteQuietly(item.videoPath);
            deleteQuietly(item.posterPath);
            deleteQuietly(item.subtitlePath);
        }
        saveIndex();
        notifyChanged();
        if (getActiveDownloadCount() == 0) {
            DownloadService.stop(appContext);
        }
    }

    public DownloadItem findByMediaKey(String mediaKey) {
        if (mediaKey == null || mediaKey.isEmpty()) return null;
        synchronized (items) {
            for (DownloadItem it : items.values()) {
                if (mediaKey.equals(it.mediaKey)) return it;
            }
        }
        return null;
    }

    public boolean deleteByMediaKey(String mediaKey) {
        DownloadItem found = findByMediaKey(mediaKey);
        if (found == null || !STATUS_COMPLETED.equals(found.status)) return false;
        deleteDownload(found.id);
        return true;
    }

    public boolean refreshDownloadUrlAndResume(String id, String newUrl, String referer, String cookie) {
        DownloadItem item = items.get(id);
        if (item == null || newUrl == null || newUrl.isEmpty()) return false;
        boolean oldIsHls = item.downloadUrl != null && item.downloadUrl.toLowerCase(Locale.ROOT).contains(".m3u8");
        boolean newIsHls = newUrl.toLowerCase(Locale.ROOT).contains(".m3u8");
        if (oldIsHls != newIsHls) {
            deleteQuietly(item.videoPath);
            item.videoPath = new File(baseDir, item.id + (newIsHls ? ".ts" : ".mp4")).getAbsolutePath();
            item.mimeType = newIsHls ? "video/mp2t" : "video/mp4";
            item.completedSegments = 0;
            item.bytesDownloaded = 0L;
            item.totalBytes = 0L;
        }
        item.downloadUrl = newUrl;
        if (referer != null && !referer.isEmpty()) item.referer = referer;
        if (cookie != null) item.cookie = cookie;
        item.errorMessage = "";
        resumeDownload(id);
        return true;
    }

    private void enqueueWorker(DownloadItem item) {
        if (baseDir.getUsableSpace() > 0 && baseDir.getUsableSpace() < MIN_FREE_BYTES) {
            item.status = STATUS_FAILED;
            item.errorMessage = "Low storage (< 250 MB free)";
            saveIndex();
            notifyChanged();
            return;
        }
        AtomicBoolean cancelled = new AtomicBoolean(false);
        AtomicBoolean previous = cancelFlags.put(item.id, cancelled);
        if (previous != null) previous.set(true);
        DownloadService.setTimeoutCallback(this::pauseAllActiveDownloads);
        DownloadService.start(appContext, item.title, 0);

        executor.execute(() -> {
            synchronized (lockForItem(item.id)) {
                try {
                    if (cancelled.get() || !items.containsKey(item.id)) return;
                    // Download poster & subtitle sidecars quietly (best-effort)
                    if (item.posterUrl != null && item.posterUrl.startsWith("http") && !new File(item.posterPath).exists()) {
                        downloadSmallFile(item.posterUrl, "", item.userAgent, "", new File(item.posterPath));
                    }
                    if (cancelled.get() || !items.containsKey(item.id)) return;
                    if (item.subtitleUrl != null && item.subtitleUrl.startsWith("http")
                        && item.subtitlePath != null && !item.subtitlePath.isEmpty() && !new File(item.subtitlePath).exists()) {
                        downloadSubtitleAsVtt(item.subtitleUrl, item.referer, item.userAgent, item.cookie, new File(item.subtitlePath));
                    }
                    if (cancelled.get() || !items.containsKey(item.id)) return;

                    if (item.downloadUrl.toLowerCase(Locale.ROOT).contains(".m3u8")) {
                        downloadHlsToTs(item, cancelled);
                    } else {
                        downloadProgressiveMp4(item, cancelled);
                    }

                    boolean isLatestWorker = cancelFlags.get(item.id) == cancelled;
                    if (!isLatestWorker) return;
                    if (cancelled.get()) {
                        if (items.containsKey(item.id)) {
                            item.status = STATUS_PAUSED;
                            saveIndex();
                            notifyChanged();
                        }
                    } else if (items.containsKey(item.id)) {
                        item.status = STATUS_COMPLETED;
                        File vf = new File(item.videoPath);
                        if (vf.exists()) {
                            item.bytesDownloaded = vf.length();
                            item.totalBytes = vf.length();
                        }
                        saveIndex();
                        notifyChanged();
                    }
                } catch (Exception e) {
                    Log.w(TAG, "Download error for " + item.title + ": " + e.getMessage());
                    if (cancelFlags.get(item.id) == cancelled && items.containsKey(item.id) && !cancelled.get()) {
                        item.status = STATUS_FAILED;
                        item.errorMessage = e.getMessage() != null ? e.getMessage() : "Download failed";
                        saveIndex();
                        notifyChanged();
                    }
                } finally {
                    abortActiveConnection(item.id);
                    cancelFlags.remove(item.id, cancelled);
                    if (!items.containsKey(item.id)) {
                        deleteQuietly(item.videoPath);
                        deleteQuietly(item.posterPath);
                        deleteQuietly(item.subtitlePath);
                        itemLocks.remove(item.id);
                    }
                    if (getActiveDownloadCount() == 0) {
                        DownloadService.stop(appContext);
                    }
                }
            }
        });
    }

    private void downloadProgressiveMp4(DownloadItem item, AtomicBoolean cancelled) throws Exception {
        File outFile = new File(item.videoPath);
        long existingLen = outFile.exists() ? outFile.length() : 0L;
        HttpURLConnection conn = openConnection(item.downloadUrl, item.referer, item.userAgent, item.cookie, existingLen, item.id, cancelled);
        try {
            int code = conn.getResponseCode();
            if (code == 416 && existingLen > 0) {
                String cr = conn.getHeaderField("Content-Range");
                if (cr != null && cr.contains("/")) {
                    try {
                        long remoteTotal = Long.parseLong(cr.substring(cr.lastIndexOf('/') + 1).trim());
                        if (remoteTotal > 0 && existingLen == remoteTotal) {
                            item.totalBytes = remoteTotal;
                            item.bytesDownloaded = existingLen;
                            return; // Exact byte match -> already complete
                        }
                    } catch (NumberFormatException ignored) {}
                }
                activeConnections.remove(item.id, conn);
                conn.disconnect();
                existingLen = 0L;
                conn = openConnection(item.downloadUrl, item.referer, item.userAgent, item.cookie, 0L, item.id, cancelled);
                code = conn.getResponseCode();
            }

            boolean append = false;
            long contentLen = conn.getContentLengthLong();
            if (code == 206 && existingLen > 0) {
                append = true;
                item.totalBytes = contentLen > 0 ? (existingLen + contentLen) : item.totalBytes;
                item.bytesDownloaded = existingLen;
            } else if (code >= 200 && code < 300) {
                append = false;
                existingLen = 0L;
                item.totalBytes = contentLen > 0 ? contentLen : 0L;
                item.bytesDownloaded = 0L;
            } else {
                throw new IOException("HTTP " + code + (code == 403 || code == 410 ? " (link expired)" : ""));
            }

            long lastEmit = 0L;
            if (cancelled.get() || !items.containsKey(item.id)) return;
            try (InputStream in = conn.getInputStream();
                 FileOutputStream fos = new FileOutputStream(outFile, append)) {
                byte[] buf = new byte[64 * 1024];
                int n;
                while (!cancelled.get() && (n = in.read(buf)) != -1) {
                    if (cancelled.get()) break;
                    fos.write(buf, 0, n);
                    item.bytesDownloaded += n;
                    long now = System.currentTimeMillis();
                    if (now - lastEmit > 600L) {
                        lastEmit = now;
                        notifyChanged();
                        updateServiceNotification(item);
                    }
                }
            }
            if (!cancelled.get() && item.totalBytes > 0 && item.bytesDownloaded < item.totalBytes) {
                throw new IOException("Connection closed early (" + item.bytesDownloaded + "/" + item.totalBytes + " bytes)");
            }
        } finally {
            activeConnections.remove(item.id, conn);
            conn.disconnect();
        }
    }

    private void downloadHlsToTs(DownloadItem item, AtomicBoolean cancelled) throws Exception {
        String playlistUrl = item.downloadUrl;
        String manifest = fetchString(playlistUrl, item.referer, item.userAgent, item.cookie, item.id, cancelled);
        if (manifest != null && manifest.contains("#EXT-X-STREAM-INF")) {
            String bestVariant = pickBestHlsVariant(manifest, playlistUrl);
            if (bestVariant != null && !bestVariant.isEmpty()) {
                playlistUrl = bestVariant;
                manifest = fetchString(playlistUrl, item.referer, item.userAgent, item.cookie, item.id, cancelled);
            }
        }
        List<String> segments = extractHlsSegments(manifest, playlistUrl);
        if (segments.size() == 1 && segments.get(0).toLowerCase(Locale.ROOT).contains(".m3u8")) {
            playlistUrl = segments.get(0);
            manifest = fetchString(playlistUrl, item.referer, item.userAgent, item.cookie, item.id, cancelled);
            segments = extractHlsSegments(manifest, playlistUrl);
        }
        if (manifest.contains("#EXT-X-KEY") && !manifest.contains("METHOD=NONE")) {
            throw new IOException("Encrypted HLS stream cannot be downloaded directly");
        }
        if (segments.isEmpty()) {
            throw new IOException("No video segments found in HLS playlist");
        }

        File outFile = new File(item.videoPath);
        int startSeg = (outFile.exists() && outFile.length() > 0 && item.completedSegments > 0 && item.completedSegments < segments.size())
            ? item.completedSegments : 0;
        item.totalBytes = segments.size();
        item.bytesDownloaded = startSeg;
        long bytesWritten = startSeg > 0 ? outFile.length() : 0L;
        long lastEmit = 0L;
        if (cancelled.get() || !items.containsKey(item.id)) return;
        try (FileOutputStream fos = new FileOutputStream(outFile, startSeg > 0)) {
            byte[] buf = new byte[64 * 1024];
            for (int i = startSeg; i < segments.size(); i++) {
                if (cancelled.get()) {
                    item.completedSegments = i;
                    return;
                }
                long segStartPos = fos.getChannel().position();
                long segBytes = 0L;
                long expectedSegBytes = -1L;
                HttpURLConnection segConn = openConnection(segments.get(i), item.referer, item.userAgent, item.cookie, 0L, item.id, cancelled);
                try {
                    if (segConn.getResponseCode() < 200 || segConn.getResponseCode() >= 300) {
                        throw new IOException("Segment HTTP " + segConn.getResponseCode());
                    }
                    expectedSegBytes = segConn.getContentLengthLong();
                    try (InputStream in = segConn.getInputStream()) {
                        int n;
                        while (!cancelled.get() && (n = in.read(buf)) != -1) {
                            if (cancelled.get()) break;
                            fos.write(buf, 0, n);
                            segBytes += n;
                        }
                    }
                } catch (Exception segErr) {
                    try { fos.getChannel().truncate(segStartPos); } catch (Exception ignored) {}
                    throw segErr;
                } finally {
                    activeConnections.remove(item.id, segConn);
                    segConn.disconnect();
                }
                if (cancelled.get()) {
                    try { fos.getChannel().truncate(segStartPos); } catch (Exception ignored) {}
                    item.completedSegments = i;
                    return;
                }
                if (expectedSegBytes > 0 && segBytes < expectedSegBytes) {
                    try { fos.getChannel().truncate(segStartPos); } catch (Exception ignored) {}
                    throw new IOException("Segment " + i + " truncated (" + segBytes + "/" + expectedSegBytes + " bytes)");
                }
                bytesWritten += segBytes;
                item.completedSegments = i + 1;
                item.bytesDownloaded = i + 1;
                long now = System.currentTimeMillis();
                if (now - lastEmit > 600L || i == segments.size() - 1) {
                    lastEmit = now;
                    saveIndex();
                    notifyChanged();
                    updateServiceNotification(item);
                }
            }
        }
        item.completedSegments = segments.size();
        item.bytesDownloaded = bytesWritten;
        item.totalBytes = bytesWritten;
    }

    static String pickBestHlsVariant(String manifest, String baseUrl) {
        if (manifest == null) return null;
        java.util.regex.Pattern bwPat = java.util.regex.Pattern.compile("(?:^|[,:\\s])BANDWIDTH=(\\d+)");
        String[] lines = manifest.split("\\r?\\n");
        String bestUrl = null;
        long bestBw = -1L;
        long pendingBw = -1L;
        for (String raw : lines) {
            String line = raw.trim();
            if (line.isEmpty()) continue;
            if (line.startsWith("#EXT-X-STREAM-INF")) {
                pendingBw = 0L;
                java.util.regex.Matcher m = bwPat.matcher(line);
                if (m.find()) {
                    try { pendingBw = Long.parseLong(m.group(1)); } catch (NumberFormatException ignored) {}
                }
            } else if (!line.startsWith("#") && pendingBw >= 0) {
                if (pendingBw >= bestBw) {
                    bestBw = pendingBw;
                    bestUrl = resolveUrlSafe(baseUrl, line);
                }
                pendingBw = -1L;
            }
        }
        return bestUrl;
    }

    private static String resolveUrlSafe(String baseUrl, String rel) {
        try {
            return URI.create(baseUrl).resolve(rel).toString();
        } catch (Exception e) {
            try {
                return new URL(new URL(baseUrl), rel).toString();
            } catch (Exception e2) {
                return rel;
            }
        }
    }

    static List<String> extractHlsSegments(String manifest, String baseUrl) {
        List<String> list = new ArrayList<>();
        if (manifest == null) return list;
        for (String raw : manifest.split("\\r?\\n")) {
            String line = raw.trim();
            if (line.isEmpty() || line.startsWith("#")) continue;
            list.add(resolveUrlSafe(baseUrl, line));
        }
        return list;
    }

    private void downloadSmallFile(String url, String referer, String ua, String cookie, File dest) {
        HttpURLConnection conn = null;
        try {
            conn = openConnection(url, referer, ua, cookie, 0L, null, null);
            if (conn.getResponseCode() >= 200 && conn.getResponseCode() < 300) {
                try (InputStream in = conn.getInputStream(); FileOutputStream fos = new FileOutputStream(dest)) {
                    byte[] buf = new byte[16 * 1024];
                    int n;
                    while ((n = in.read(buf)) != -1) fos.write(buf, 0, n);
                }
            }
        } catch (Exception ignored) {
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private void downloadSubtitleAsVtt(String url, String referer, String ua, String cookie, File dest) {
        try {
            boolean ext = url.contains("strem.io");
            String text = fetchString(url, ext ? "" : referer, ua, ext ? "" : cookie, null, null);
            if (text != null && !text.isEmpty()) {
                String vtt = LocalStreamProxy.convertSrtToVtt(text);
                try (FileOutputStream fos = new FileOutputStream(dest)) {
                    fos.write(vtt.getBytes(StandardCharsets.UTF_8));
                }
            }
        } catch (Exception ignored) {
        }
    }

    private String fetchString(String url, String referer, String ua, String cookie, String itemId, AtomicBoolean cancelled) throws Exception {
        HttpURLConnection conn = openConnection(url, referer, ua, cookie, 0L, itemId, cancelled);
        try {
            if (conn.getResponseCode() < 200 || conn.getResponseCode() >= 300) {
                throw new IOException("HTTP " + conn.getResponseCode());
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            try (InputStream in = conn.getInputStream()) {
                byte[] buf = new byte[16 * 1024];
                int n;
                int total = 0;
                while ((n = in.read(buf)) != -1) {
                    if (cancelled != null && cancelled.get()) throw new IOException("Cancelled");
                    total += n;
                    if (total > 8 * 1024 * 1024) break;
                    out.write(buf, 0, n);
                }
            }
            return out.toString(StandardCharsets.UTF_8.name());
        } finally {
            if (itemId != null) activeConnections.remove(itemId, conn);
            conn.disconnect();
        }
    }

    private static boolean sameDomain(String hostA, String hostB) {
        if (hostA == null || hostB == null || hostA.isEmpty() || hostB.isEmpty()) return false;
        String a = hostA.toLowerCase(Locale.ROOT);
        String b = hostB.toLowerCase(Locale.ROOT);
        return a.equals(b) || a.endsWith("." + b) || b.endsWith("." + a);
    }

    private HttpURLConnection openConnection(
        String startUrl, String referer, String ua, String cookie, long rangeStart,
        String itemId, AtomicBoolean cancelled
    ) throws Exception {
        String current = startUrl;
        String initHost = "";
        String refHost = "";
        try { initHost = new URL(startUrl).getHost(); } catch (Exception ignored) {}
        try { if (referer != null && !referer.isEmpty()) refHost = new URL(referer).getHost(); } catch (Exception ignored) {}
        for (int hops = 0; hops < 6; hops++) {
            if (cancelled != null && cancelled.get()) {
                throw new IOException("Cancelled");
            }
            URL u = new URL(current);
            String reqHost = u.getHost();
            HttpURLConnection conn = (HttpURLConnection) u.openConnection();
            if (itemId != null) activeConnections.put(itemId, conn);
            try {
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(15_000);
                conn.setReadTimeout(30_000);
                if (ua != null && !ua.isEmpty()) conn.setRequestProperty("User-Agent", ua);
                if (referer != null && !referer.isEmpty()) conn.setRequestProperty("Referer", referer);
                if (cookie != null && !cookie.isEmpty() && (sameDomain(reqHost, initHost) || sameDomain(reqHost, refHost))) {
                    conn.setRequestProperty("Cookie", cookie);
                }
                if (rangeStart > 0) conn.setRequestProperty("Range", "bytes=" + rangeStart + "-");
                int code = conn.getResponseCode();
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    String loc = conn.getHeaderField("Location");
                    if (itemId != null) activeConnections.remove(itemId, conn);
                    conn.disconnect();
                    if (loc == null || loc.isEmpty()) throw new IOException("Redirect without Location");
                    current = resolveUrlSafe(current, loc);
                    continue;
                }
                return conn;
            } catch (Exception e) {
                if (itemId != null) activeConnections.remove(itemId, conn);
                conn.disconnect();
                throw e;
            }
        }
        throw new IOException("Too many redirects");
    }

    private void updateServiceNotification(DownloadItem item) {
        int activeCount = 0;
        long pctSum = 0L;
        synchronized (items) {
            for (DownloadItem it : items.values()) {
                if (STATUS_DOWNLOADING.equals(it.status)) {
                    activeCount++;
                    long p = it.totalBytes > 0 ? Math.min(100L, (it.bytesDownloaded * 100L) / it.totalBytes) : 0L;
                    pctSum += p;
                }
            }
        }
        int avgPct = activeCount > 0
            ? (int) (pctSum / activeCount)
            : (item.totalBytes > 0 ? (int) Math.min(100L, (item.bytesDownloaded * 100L) / item.totalBytes) : 0);
        DownloadService.updateProgress(appContext, item.title, avgPct, Math.max(1, activeCount));
    }

    private void notifyChanged() {
        Listener l = listener;
        if (l != null) {
            l.onDownloadsChanged(getAllJson());
        }
    }

    private void loadIndex() {
        if (!indexFile.exists()) return;
        try (FileInputStream fis = new FileInputStream(indexFile)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = fis.read(buf)) != -1) out.write(buf, 0, n);
            JSONArray arr = new JSONArray(out.toString(StandardCharsets.UTF_8.name()));
            for (int i = 0; i < arr.length(); i++) {
                DownloadItem it = DownloadItem.fromJson(arr.optJSONObject(i));
                if (it != null) {
                    if (STATUS_COMPLETED.equals(it.status) && !new File(it.videoPath).exists()) continue;
                    items.put(it.id, it);
                }
            }
        } catch (Exception ignored) {
        }
    }

    private synchronized void saveIndex() {
        try {
            JSONArray arr = new JSONArray();
            synchronized (items) {
                for (DownloadItem it : items.values()) {
                    arr.put(it.toJson());
                }
            }
            File tmp = new File(indexFile.getParentFile(), indexFile.getName() + ".tmp");
            try (FileOutputStream fos = new FileOutputStream(tmp, false)) {
                fos.write(arr.toString().getBytes(StandardCharsets.UTF_8));
                fos.getFD().sync();
            }
            if (!tmp.renameTo(indexFile)) {
                try (FileOutputStream fos = new FileOutputStream(indexFile, false)) {
                    fos.write(arr.toString().getBytes(StandardCharsets.UTF_8));
                }
                //noinspection ResultOfMethodCallIgnored
                tmp.delete();
            }
        } catch (Exception ignored) {
        }
    }

    private static void deleteQuietly(String path) {
        if (path == null || path.isEmpty()) return;
        try {
            File f = new File(path);
            if (f.exists()) f.delete();
        } catch (Exception ignored) {
        }
    }
}
