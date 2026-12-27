package com.moviefinder.cast;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Environment;
import android.os.storage.StorageManager;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CancellationException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Manages offline movie & episode downloads stored inside app-private external Movies storage.
 * Supports progressive MP4 downloads (parallel byte ranges, verified resume), unencrypted HLS
 * (parallel segments, TS or fMP4 with init segment), automatic retries, low-storage and
 * Wi-Fi-only pausing, sidecar subtitle (.vtt/.srt) + poster downloads, and live status callbacks.
 */
public final class OfflineDownloadManager {
    private static final String TAG = "OfflineDownloads";
    private static final String INDEX_FILE = "offline_downloads.json";
    private static final String PREFS_NAME = "offline_downloads_prefs";
    private static final String PREF_WIFI_ONLY = "wifi_only";
    private static final long MIN_FREE_BYTES = 300L * 1024L * 1024L;
    /** Parallel connections per item (HLS segments or MP4 byte ranges). Bytes are still appended in order. */
    private static final int PARALLEL_PARTS = 3;
    /** Byte-range chunk size for parallel progressive downloads. */
    private static final long RANGE_CHUNK_BYTES = 4L * 1024L * 1024L;
    /** Bytes compared against the partial file before a resume is allowed to append. */
    private static final int RESUME_SAMPLE_BYTES = 64 * 1024;
    private static final int MAX_ATTEMPTS = 4;

    public static final String STATUS_DOWNLOADING = "DOWNLOADING";
    public static final String STATUS_PAUSED = "PAUSED";
    public static final String STATUS_COMPLETED = "COMPLETED";
    public static final String STATUS_FAILED = "FAILED";

    /** Why an item is PAUSED. Only WIFI and NETWORK pauses resume on their own. */
    public static final String PAUSE_USER = "user";
    public static final String PAUSE_WIFI = "wifi";
    public static final String PAUSE_NETWORK = "network";
    public static final String PAUSE_STORAGE = "storage";

    public static final String MSG_WAITING_WIFI = "Waiting for Wi-Fi";
    public static final String MSG_WAITING_NETWORK = "Waiting for network";
    public static final String MSG_LOW_STORAGE = "Low storage - paused";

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
        public volatile String translatorId = "";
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
        /** Why the item is PAUSED ("" = legacy/unknown). */
        public volatile String pauseReason = "";
        /** Progressive: full remote resource size the partial file belongs to (0 = unknown). */
        public volatile long expectedSize;
        /** HLS: segment count and total duration of the media playlist the partial file belongs to. */
        public volatile int hlsSegmentCount;
        public volatile long hlsDurationMs;
        /** HLS: bytes of the fMP4 init segment written before the first media segment (0 for TS). */
        public volatile long hlsMediaOffset;
        /** HLS: file length after the last fully appended segment (paired with completedSegments). */
        public volatile long committedBytes;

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
                o.put("translatorId", translatorId == null ? "" : translatorId);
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
                synchronized (this) {
                    // completedSegments + committedBytes must always be persisted as a consistent pair
                    o.put("completedSegments", completedSegments);
                    o.put("committedBytes", committedBytes);
                }
                int pct = totalBytes > 0 ? (int) Math.min(100L, (bytesDownloaded * 100L) / totalBytes)
                    : (STATUS_COMPLETED.equals(status) ? 100 : 0);
                o.put("progressPct", pct);
                o.put("errorMessage", errorMessage == null ? "" : errorMessage);
                o.put("pauseReason", pauseReason == null ? "" : pauseReason);
                o.put("expectedSize", expectedSize);
                o.put("hlsSegmentCount", hlsSegmentCount);
                o.put("hlsDurationMs", hlsDurationMs);
                o.put("hlsMediaOffset", hlsMediaOffset);
                o.put("createdAt", createdAt);
            } catch (Exception ignored) {
            }
            return o;
        }

        public JSONObject toIndexJson() {
            JSONObject o = toJson();
            try {
                if (cookie != null && !cookie.isEmpty()) o.put("cookie", cookie);
            } catch (Exception ignored) {}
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
            item.committedBytes = Math.max(0L, o.optLong("committedBytes", 0L));
            item.pauseReason = o.optString("pauseReason", "");
            item.expectedSize = Math.max(0L, o.optLong("expectedSize", 0L));
            item.hlsSegmentCount = Math.max(0, o.optInt("hlsSegmentCount", 0));
            item.hlsDurationMs = Math.max(0L, o.optLong("hlsDurationMs", 0L));
            item.hlsMediaOffset = Math.max(0L, o.optLong("hlsMediaOffset", 0L));
            item.translatorId = o.optString("translatorId", "");
            return item;
        }
    }

    /** Non-retryable failure (bad playlist, server ignores ranges, etc.). */
    static class FatalDownloadException extends IOException {
        FatalDownloadException(String msg) { super(msg); }
    }

    /** Free space fell below {@link #MIN_FREE_BYTES}; the item is paused, not failed. */
    static final class LowStorageException extends FatalDownloadException {
        LowStorageException() { super(MSG_LOW_STORAGE); }
    }

    /** Non-2xx HTTP response; retried only for 408/429/5xx. */
    static final class HttpStatusException extends IOException {
        final int code;
        HttpStatusException(int code, String msg) {
            super(msg);
            this.code = code;
        }
    }

    private interface IoTask<T> {
        T run() throws Exception;
    }

    private interface CommitListener {
        void onCommitted(int index, long filePos) throws Exception;
    }

    /** One unit fetched in parallel: an HLS segment (no range) or a byte range of a progressive file. */
    private static final class Part {
        final String url;
        final long rangeStart;
        final long rangeEnd; // inclusive; -1 = whole resource

        Part(String url, long rangeStart, long rangeEnd) {
            this.url = url;
            this.rangeStart = rangeStart;
            this.rangeEnd = rangeEnd;
        }

        boolean isRanged() {
            return rangeEnd >= 0;
        }

        long length() {
            return rangeEnd - rangeStart + 1L;
        }
    }

    private static volatile OfflineDownloadManager instance;

    private final Context appContext;
    private final File baseDir;
    private final File indexFile;
    private final SharedPreferences prefs;
    private final ExecutorService executor = Executors.newFixedThreadPool(2);
    private final ExecutorService partExecutor = Executors.newFixedThreadPool(2 * PARALLEL_PARTS);
    private final ExecutorService controlExecutor = Executors.newSingleThreadExecutor();
    private final Map<String, DownloadItem> items = Collections.synchronizedMap(new LinkedHashMap<>());
    private final Map<String, AtomicBoolean> cancelFlags = Collections.synchronizedMap(new LinkedHashMap<>());
    private final Map<String, Set<HttpURLConnection>> activeConnections = new ConcurrentHashMap<>();
    private final Map<String, Object> itemLocks = new ConcurrentHashMap<>();
    private volatile Listener listener;
    private volatile boolean wifiOnly;

    private OfflineDownloadManager(Context context) {
        this.appContext = context.getApplicationContext();
        File moviesDir = appContext.getExternalFilesDir(Environment.DIRECTORY_MOVIES);
        if (moviesDir == null) moviesDir = new File(appContext.getFilesDir(), "movies");
        this.baseDir = new File(moviesDir, "offline");
        if (!this.baseDir.exists()) this.baseDir.mkdirs();
        LocalStreamProxy.getInstance().setAllowedLocalRoot(this.baseDir);
        this.indexFile = new File(this.baseDir, INDEX_FILE);
        this.prefs = appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        this.wifiOnly = prefs.getBoolean(PREF_WIFI_ONLY, false);
        DownloadService.setActiveCountSupplier(this::getActiveDownloadCount);
        loadIndex();
        registerNetworkCallback();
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

    // ---------------------------------------------------------------------------------------
    // Wi-Fi-only setting
    // ---------------------------------------------------------------------------------------

    public boolean isWifiOnly() {
        return wifiOnly;
    }

    public void setWifiOnly(boolean enabled) {
        wifiOnly = enabled;
        prefs.edit().putBoolean(PREF_WIFI_ONLY, enabled).apply();
        controlExecutor.execute(() -> handleNetworkState(hasActiveNetwork(), isNetworkMetered()));
    }

    private ConnectivityManager connectivity() {
        try {
            return appContext.getSystemService(ConnectivityManager.class);
        } catch (Exception e) {
            return null;
        }
    }

    private boolean isNetworkMetered() {
        ConnectivityManager cm = connectivity();
        if (cm == null) return false;
        try {
            return cm.isActiveNetworkMetered(); // true when there is no network at all
        } catch (Exception e) {
            return false;
        }
    }

    private boolean hasActiveNetwork() {
        ConnectivityManager cm = connectivity();
        if (cm == null) return true;
        try {
            return cm.getActiveNetwork() != null;
        } catch (Exception e) {
            return true;
        }
    }

    private void registerNetworkCallback() {
        ConnectivityManager cm = connectivity();
        if (cm == null) return;
        try {
            cm.registerDefaultNetworkCallback(new ConnectivityManager.NetworkCallback() {
                @Override
                public void onCapabilitiesChanged(Network network, NetworkCapabilities caps) {
                    final boolean metered = !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED);
                    controlExecutor.execute(() -> handleNetworkState(true, metered));
                }

                @Override
                public void onLost(Network network) {
                    controlExecutor.execute(() -> handleNetworkState(false, true));
                }
            });
        } catch (Exception e) {
            Log.w(TAG, "Network callback unavailable: " + e.getMessage());
        }
    }

    /** Pauses active items on metered networks (Wi-Fi-only mode) and resumes items that were waiting for a network. */
    private void handleNetworkState(boolean connected, boolean metered) {
        boolean blockMetered = wifiOnly && metered;
        if (blockMetered) {
            boolean anyPaused = false;
            List<String> ids = snapshotIds();
            for (String id : ids) {
                if (pauseWithReason(id, PAUSE_WIFI, MSG_WAITING_WIFI)) anyPaused = true;
            }
            if (anyPaused) {
                saveIndex();
                notifyChanged();
                stopServiceIfIdle();
            }
        }
        if (connected && !blockMetered) {
            for (String id : snapshotIds()) {
                DownloadItem it = items.get(id);
                if (it != null && STATUS_PAUSED.equals(it.status)
                    && (PAUSE_WIFI.equals(it.pauseReason) || PAUSE_NETWORK.equals(it.pauseReason))) {
                    resumeDownload(id);
                }
            }
        }
    }

    private List<String> snapshotIds() {
        synchronized (items) {
            return new ArrayList<>(items.keySet());
        }
    }

    // ---------------------------------------------------------------------------------------
    // Public API
    // ---------------------------------------------------------------------------------------

    public String startDownload(
        String title, String quality, String mediaKey, String imdbId, String pageUrl,
        String downloadUrl, String referer, String userAgent, String cookie,
        String posterUrl, String subtitleLabel, String subtitleUrl
    ) {
        return startDownload(
            title, quality, mediaKey, imdbId, pageUrl, downloadUrl, referer,
            userAgent, cookie, posterUrl, subtitleLabel, subtitleUrl, ""
        );
    }

    public String startDownload(
        String title, String quality, String mediaKey, String imdbId, String pageUrl,
        String downloadUrl, String referer, String userAgent, String cookie,
        String posterUrl, String subtitleLabel, String subtitleUrl, String translatorId
    ) {
        // Deduplicate by mediaKey so repeated taps or batch re-queues never duplicate files on disk
        if (mediaKey != null && !mediaKey.isEmpty()) {
            DownloadItem existing = findByMediaKey(mediaKey);
            if (existing != null) {
                if (translatorId != null && !translatorId.isEmpty() && !translatorId.equals(existing.translatorId)) {
                    existing.translatorId = translatorId;
                    saveIndex();
                }
                if (STATUS_COMPLETED.equals(existing.status) || STATUS_DOWNLOADING.equals(existing.status)) {
                    return existing.id;
                }
                String nextUrl = downloadUrl == null ? existing.downloadUrl : downloadUrl;
                String nextQuality = quality == null ? existing.quality : quality;
                boolean oldIsHls = isHlsUrl(existing.downloadUrl);
                boolean newIsHls = isHlsUrl(nextUrl);
                boolean formatChanged = oldIsHls != newIsHls;
                boolean qualityChanged = !nextQuality.equals(existing.quality);
                if (formatChanged) {
                    deleteDownload(existing.id);
                } else {
                    if (qualityChanged) {
                        synchronized (lockForItem(existing.id)) {
                            resetProgress(existing);
                            existing.quality = nextQuality;
                        }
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
        boolean isHls = isHlsUrl(downloadUrl);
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
        if (translatorId != null && !translatorId.isEmpty()) {
            item.translatorId = translatorId;
        }
        items.put(id, item);
        saveIndex();
        notifyChanged();
        enqueueWorker(item);
        return id;
    }

    private void trackConnection(String itemId, HttpURLConnection conn) {
        if (itemId == null || conn == null) return;
        activeConnections.computeIfAbsent(itemId, k -> ConcurrentHashMap.newKeySet()).add(conn);
    }

    private void untrackConnection(String itemId, HttpURLConnection conn) {
        if (itemId == null || conn == null) return;
        Set<HttpURLConnection> set = activeConnections.get(itemId);
        if (set != null) set.remove(conn);
    }

    private void abortActiveConnection(String id) {
        Set<HttpURLConnection> set = activeConnections.remove(id);
        if (set == null || set.isEmpty()) return;
        List<HttpURLConnection> snapshot = new ArrayList<>(set);
        controlExecutor.execute(() -> {
            for (HttpURLConnection conn : snapshot) {
                try { conn.disconnect(); } catch (Exception ignored) {}
            }
        });
    }

    private Object lockForItem(String id) {
        return itemLocks.computeIfAbsent(id, k -> new Object());
    }

    public void pauseAllActiveDownloads() {
        boolean anyChanged = false;
        for (String id : snapshotIds()) {
            if (pauseWithReason(id, "", "")) anyChanged = true;
        }
        if (anyChanged) {
            controlExecutor.execute(this::saveIndex);
            notifyChanged();
        }
        DownloadService.stop(appContext);
    }

    /** Cancels the worker of an active item and marks it PAUSED with the given reason. Returns true if it was active. */
    private boolean pauseWithReason(String id, String reason, String message) {
        DownloadItem item = items.get(id);
        if (item == null || !STATUS_DOWNLOADING.equals(item.status)) return false;
        AtomicBoolean flag = cancelFlags.get(id);
        if (flag != null) flag.set(true);
        abortActiveConnection(id);
        item.status = STATUS_PAUSED;
        item.pauseReason = reason;
        item.errorMessage = message;
        return true;
    }

    public void pauseDownload(String id) {
        DownloadItem item = items.get(id);
        if (item == null) return;
        AtomicBoolean flag = cancelFlags.get(id);
        if (flag != null) flag.set(true);
        abortActiveConnection(id);
        if (STATUS_DOWNLOADING.equals(item.status)) {
            pauseWithReason(id, PAUSE_USER, "");
            saveIndex();
            notifyChanged();
            stopServiceIfIdle();
        } else if (STATUS_PAUSED.equals(item.status) && !PAUSE_USER.equals(item.pauseReason)) {
            // A manual pause wins over "waiting for Wi-Fi/network": never auto-resume it
            item.pauseReason = PAUSE_USER;
            item.errorMessage = "";
            saveIndex();
            notifyChanged();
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
        item.pauseReason = "";
        saveIndex();
        notifyChanged();
        enqueueWorker(item);
    }

    public void deleteDownload(String id) {
        AtomicBoolean flag = cancelFlags.remove(id);
        if (flag != null) flag.set(true);
        abortActiveConnection(id);
        DownloadItem item = items.remove(id);
        itemLocks.remove(id);
        if (item != null) {
            deleteQuietly(item.videoPath);
            deleteQuietly(item.posterPath);
            deleteQuietly(item.subtitlePath);
            deletePartFiles(item.id);
        }
        saveIndex();
        notifyChanged();
        stopServiceIfIdle();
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

    /** Offline-first Smart Play: a COMPLETED item for this mediaKey whose video file is on disk, or null. */
    public DownloadItem findCompletedByMediaKey(String mediaKey) {
        if (mediaKey == null || mediaKey.isEmpty()) return null;
        List<DownloadItem> copy;
        synchronized (items) {
            copy = new ArrayList<>(items.values());
        }
        for (DownloadItem it : copy) {
            if (!mediaKey.equals(it.mediaKey) || !STATUS_COMPLETED.equals(it.status)) continue;
            File vf = new File(it.videoPath);
            if (vf.isFile() && vf.length() > 0) return it;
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
        return refreshDownloadUrlAndResume(id, newUrl, referer, cookie, null);
    }

    /**
     * Swaps in a fresh link and resumes. The worker only appends to the partial file when the new
     * resource is verified to be the same file (size + byte sample for MP4; playlist shape + first
     * segment sample for HLS). A different quality (when given) always restarts from zero.
     */
    public boolean refreshDownloadUrlAndResume(String id, String newUrl, String referer, String cookie, String newQuality) {
        DownloadItem item = items.get(id);
        if (item == null || newUrl == null || newUrl.isEmpty() || STATUS_COMPLETED.equals(item.status)) return false;
        if (STATUS_DOWNLOADING.equals(item.status)) {
            pauseWithReason(id, "", "");
        }
        executor.execute(() -> {
            synchronized (lockForItem(id)) {
                if (STATUS_COMPLETED.equals(item.status) || !items.containsKey(id)) return;
                boolean oldIsHls = isHlsUrl(item.downloadUrl);
                boolean newIsHls = isHlsUrl(newUrl);
                boolean qualityChanged = newQuality != null && !newQuality.isEmpty() && !newQuality.equals(item.quality);
                if (oldIsHls != newIsHls || qualityChanged) {
                    resetProgress(item);
                    item.videoPath = new File(baseDir, item.id + (newIsHls ? ".ts" : ".mp4")).getAbsolutePath();
                    item.mimeType = newIsHls ? "video/mp2t" : "video/mp4";
                    if (qualityChanged) item.quality = newQuality;
                }
                item.downloadUrl = newUrl;
                if (referer != null && !referer.isEmpty()) item.referer = referer;
                if (cookie != null) item.cookie = cookie;
                item.errorMessage = "";
            }
            resumeDownload(id);
        });
        return true;
    }

    // ---------------------------------------------------------------------------------------
    // Worker
    // ---------------------------------------------------------------------------------------

    private static boolean isHlsUrl(String url) {
        return url != null && url.toLowerCase(Locale.ROOT).contains(".m3u8");
    }

    private long getAvailableStorageBytes() {
        try {
            StorageManager sm = (StorageManager) appContext.getSystemService(Context.STORAGE_SERVICE);
            if (sm != null && baseDir != null) {
                UUID uuid = sm.getUuidForPath(baseDir);
                long alloc = sm.getAllocatableBytes(uuid);
                if (alloc > 0L) return alloc;
            }
        } catch (Exception ignored) {}
        return baseDir != null ? baseDir.getUsableSpace() : 0L;
    }

    private boolean isLowStorage() {
        long usable = getAvailableStorageBytes();
        return usable > 0 && usable < MIN_FREE_BYTES;
    }

    private void ensureFreeSpace() throws LowStorageException {
        if (isLowStorage()) throw new LowStorageException();
    }

    private void markPaused(DownloadItem item, String reason, String message) {
        item.status = STATUS_PAUSED;
        item.pauseReason = reason;
        item.errorMessage = message;
        saveIndex();
        notifyChanged();
    }

    private void resetProgress(DownloadItem item) {
        deleteQuietly(item.videoPath);
        deletePartFiles(item.id);
        synchronized (item) {
            item.completedSegments = 0;
            item.committedBytes = 0L;
        }
        item.bytesDownloaded = 0L;
        item.totalBytes = 0L;
        item.expectedSize = 0L;
        item.hlsSegmentCount = 0;
        item.hlsDurationMs = 0L;
        item.hlsMediaOffset = 0L;
    }

    private static int progressPct(DownloadItem item) {
        return item.totalBytes > 0 ? (int) Math.min(100L, (item.bytesDownloaded * 100L) / item.totalBytes) : 0;
    }

    private void enqueueWorker(DownloadItem item) {
        if (wifiOnly && isNetworkMetered()) {
            markPaused(item, PAUSE_WIFI, MSG_WAITING_WIFI);
            stopServiceIfIdle();
            return;
        }
        if (isLowStorage()) {
            markPaused(item, PAUSE_STORAGE, MSG_LOW_STORAGE);
            stopServiceIfIdle();
            return;
        }
        AtomicBoolean cancelled = new AtomicBoolean(false);
        AtomicBoolean previous = cancelFlags.put(item.id, cancelled);
        if (previous != null) previous.set(true);
        DownloadService.setTimeoutCallback(this::pauseAllActiveDownloads);
        DownloadService.start(appContext, item.title, progressPct(item), Math.max(1, getActiveDownloadCount()));

        executor.execute(() -> {
            synchronized (lockForItem(item.id)) {
                try {
                    if (cancelled.get() || !items.containsKey(item.id)) return;
                    // Download poster & subtitle sidecars quietly (best-effort)
                    if (item.posterUrl != null && item.posterUrl.startsWith("http") && !new File(item.posterPath).exists()) {
                        downloadSmallFile(item.posterUrl, "", item.userAgent, "", new File(item.posterPath), item.id, cancelled);
                    }
                    if (cancelled.get() || !items.containsKey(item.id)) return;
                    if (item.subtitleUrl != null && item.subtitleUrl.startsWith("http")
                        && item.subtitlePath != null && !item.subtitlePath.isEmpty() && !new File(item.subtitlePath).exists()) {
                        downloadSubtitleAsVtt(item.subtitleUrl, item.referer, item.userAgent, item.cookie, new File(item.subtitlePath), item.id, cancelled);
                    }
                    if (cancelled.get() || !items.containsKey(item.id)) return;
                    deletePartFiles(item.id);

                    if (isHlsUrl(item.downloadUrl)) {
                        downloadHls(item, cancelled);
                    } else {
                        downloadProgressive(item, cancelled);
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
                        File vf = new File(item.videoPath);
                        if (!vf.exists() || vf.length() <= 0L) {
                            throw new IOException("Downloaded file is empty");
                        }
                        item.status = STATUS_COMPLETED;
                        item.errorMessage = "";
                        item.pauseReason = "";
                        item.bytesDownloaded = vf.length();
                        item.totalBytes = vf.length();
                        String sniffed = sniffContainerMime(vf);
                        if (sniffed != null) item.mimeType = sniffed;
                        saveIndex();
                        notifyChanged();
                    }
                } catch (Exception e) {
                    Log.w(TAG, "Download error for " + item.title + ": " + e.getMessage());
                    if (cancelFlags.get(item.id) == cancelled && items.containsKey(item.id) && !cancelled.get()) {
                        if (e instanceof LowStorageException) {
                            markPaused(item, PAUSE_STORAGE, MSG_LOW_STORAGE);
                        } else if (wifiOnly && isNetworkMetered()) {
                            markPaused(item, PAUSE_WIFI, MSG_WAITING_WIFI);
                        } else if (isRetryable(e) && !hasActiveNetwork()) {
                            markPaused(item, PAUSE_NETWORK, MSG_WAITING_NETWORK);
                        } else {
                            item.status = STATUS_FAILED;
                            item.pauseReason = "";
                            item.errorMessage = e.getMessage() != null ? e.getMessage() : "Download failed";
                            saveIndex();
                            notifyChanged();
                        }
                    }
                } finally {
                    abortActiveConnection(item.id);
                    cancelFlags.remove(item.id, cancelled);
                    if (!items.containsKey(item.id)) {
                        deleteQuietly(item.videoPath);
                        deleteQuietly(item.posterPath);
                        deleteQuietly(item.subtitlePath);
                        deletePartFiles(item.id);
                        itemLocks.remove(item.id);
                    }
                    stopServiceIfIdle();
                }
            }
        });
    }

    private void stopServiceIfIdle() {
        if (getActiveDownloadCount() == 0) {
            DownloadService.stop(appContext);
        } else {
            updateServiceNotification();
        }
    }

    // ---------------------------------------------------------------------------------------
    // Progressive (MP4/WebM) downloads
    // ---------------------------------------------------------------------------------------

    private void downloadProgressive(DownloadItem item, AtomicBoolean cancelled) throws Exception {
        File outFile = new File(item.videoPath);
        long existing = outFile.exists() ? outFile.length() : 0L;
        long[] probe = withRetry(cancelled, () -> probeProgressive(item, cancelled));
        if (cancelled.get() || !items.containsKey(item.id)) return;
        boolean rangesSupported = probe[0] == 1L;
        long remoteTotal = probe[1];

        boolean resume = false;
        if (existing > 0 && rangesSupported
            && isSameProgressiveResource(knownExpectedSize(item), remoteTotal, existing)) {
            resume = tailMatches(item, cancelled, outFile, existing);
        }
        if (cancelled.get()) return;
        if (!resume) {
            existing = 0L;
            try (FileOutputStream ignored = new FileOutputStream(outFile, false)) {
                // truncate: never glue a different file onto the partial
            }
        }
        item.expectedSize = remoteTotal > 0 ? remoteTotal : 0L;
        item.totalBytes = item.expectedSize;
        item.bytesDownloaded = existing;
        saveIndex();
        notifyChanged();

        long availBytes = getAvailableStorageBytes();
        if (remoteTotal > 0 && remoteTotal - existing > availBytes - MIN_FREE_BYTES
            && availBytes > 0) {
            throw new LowStorageException();
        }

        if (!rangesSupported || remoteTotal <= 0) {
            downloadSequential(item, cancelled, outFile);
            return;
        }
        if (existing >= remoteTotal) return;

        List<Part> parts = new ArrayList<>();
        for (long[] r : buildRanges(existing, remoteTotal, RANGE_CHUNK_BYTES)) {
            parts.add(new Part(item.downloadUrl, r[0], r[1]));
        }
        final AtomicLong inflight = new AtomicLong();
        final long[] committed = {existing};
        final long[] lastEmit = {0L};
        Runnable tick = () -> {
            item.bytesDownloaded = committed[0] + Math.max(0L, inflight.get());
            long now = System.currentTimeMillis();
            if (now - lastEmit[0] > 600L) {
                lastEmit[0] = now;
                notifyChanged();
                updateServiceNotification();
            }
        };
        boolean done;
        try (FileOutputStream fos = new FileOutputStream(outFile, true)) {
            done = fetchPartsInOrder(item, cancelled, parts, 0, fos, inflight, (i, pos) -> {
                committed[0] = pos;
                tick.run();
            }, tick);
        }
        item.bytesDownloaded = outFile.length();
        if (!done || cancelled.get()) return;
        if (outFile.length() != remoteTotal) {
            throw new IOException("Size mismatch (" + outFile.length() + "/" + remoteTotal + " bytes)");
        }
    }

    /** Legacy items stored the full remote size in totalBytes while in progress. */
    private static long knownExpectedSize(DownloadItem item) {
        if (item.expectedSize > 0) return item.expectedSize;
        if (!STATUS_COMPLETED.equals(item.status) && !isHlsUrl(item.downloadUrl) && item.totalBytes > 0) {
            return item.totalBytes;
        }
        return 0L;
    }

    /** Returns {rangesSupported ? 1 : 0, remoteTotalBytes (-1 if unknown)} using a 1-byte range probe. */
    private long[] probeProgressive(DownloadItem item, AtomicBoolean cancelled) throws Exception {
        HttpURLConnection conn = openConnection(item.downloadUrl, item.referer, item.userAgent, item.cookie,
            0L, 0L, item.id, cancelled);
        try {
            int code = conn.getResponseCode();
            if (code == 206) {
                String cr = conn.getHeaderField("Content-Range");
                long total = parseContentRangeTotal(cr);
                if (total > 0 && parseContentRangeStart(cr) == 0L) return new long[]{1L, total};
                return new long[]{0L, -1L};
            }
            if (code >= 200 && code < 300) return new long[]{0L, conn.getContentLengthLong()};
            if (code == 416) return new long[]{0L, -1L};
            throw httpError(code);
        } finally {
            untrackConnection(item.id, conn);
            conn.disconnect();
        }
    }

    /** Proves the partial file belongs to this resource by comparing its last bytes with the remote ones. */
    private boolean tailMatches(DownloadItem item, AtomicBoolean cancelled, File outFile, long existing) throws Exception {
        int n = (int) Math.min(RESUME_SAMPLE_BYTES, existing);
        long start = existing - n;
        byte[] remote = withRetry(cancelled, () -> fetchBytes(item, cancelled, item.downloadUrl, start, existing - 1, n, true));
        byte[] local = readFileRegion(outFile, start, n);
        return remote.length == n && local.length == n && Arrays.equals(remote, local);
    }

    /** Fallback for servers without byte-range support: one stream from zero. */
    private void downloadSequential(DownloadItem item, AtomicBoolean cancelled, File outFile) throws Exception {
        HttpURLConnection conn = withRetry(cancelled, () -> {
            HttpURLConnection c = openConnection(item.downloadUrl, item.referer, item.userAgent, item.cookie,
                0L, -1L, item.id, cancelled);
            int code;
            try {
                code = c.getResponseCode();
            } catch (Exception e) {
                untrackConnection(item.id, c);
                c.disconnect();
                throw e;
            }
            if (code < 200 || code >= 300) {
                untrackConnection(item.id, c);
                c.disconnect();
                throw httpError(code);
            }
            return c;
        });
        try {
            long contentLen = conn.getContentLengthLong();
            item.expectedSize = contentLen > 0 ? contentLen : 0L;
            item.totalBytes = item.expectedSize;
            item.bytesDownloaded = 0L;
            long lastEmit = 0L;
            long sinceSpaceCheck = 0L;
            if (cancelled.get() || !items.containsKey(item.id)) return;
            try (InputStream in = conn.getInputStream();
                 FileOutputStream fos = new FileOutputStream(outFile, false)) {
                byte[] buf = new byte[64 * 1024];
                int n;
                while (!cancelled.get() && (n = in.read(buf)) != -1) {
                    if (cancelled.get()) break;
                    fos.write(buf, 0, n);
                    item.bytesDownloaded += n;
                    sinceSpaceCheck += n;
                    if (sinceSpaceCheck > 16L * 1024L * 1024L) {
                        sinceSpaceCheck = 0L;
                        ensureFreeSpace();
                    }
                    long now = System.currentTimeMillis();
                    if (now - lastEmit > 600L) {
                        lastEmit = now;
                        notifyChanged();
                        updateServiceNotification();
                    }
                }
            }
            if (!cancelled.get() && item.totalBytes > 0 && item.bytesDownloaded < item.totalBytes) {
                throw new IOException("Connection closed early (" + item.bytesDownloaded + "/" + item.totalBytes + " bytes)");
            }
        } finally {
            untrackConnection(item.id, conn);
            conn.disconnect();
        }
    }

    // ---------------------------------------------------------------------------------------
    // HLS downloads
    // ---------------------------------------------------------------------------------------

    private void downloadHls(DownloadItem item, AtomicBoolean cancelled) throws Exception {
        final String[] playlistUrl = {item.downloadUrl};
        String[] res = withRetry(cancelled, () -> fetchStringWithFinalUrl(playlistUrl[0], item.referer, item.userAgent, item.cookie, item.id, cancelled));
        String manifest = res[0];
        if (res[1] != null && !res[1].isEmpty()) playlistUrl[0] = res[1];
        if (manifest != null && manifest.contains("#EXT-X-STREAM-INF")) {
            if (manifest.contains("TYPE=AUDIO") && manifest.contains("URI=\"")) {
                throw new FatalDownloadException("Separate multi-audio HLS streams cannot be downloaded offline directly");
            }
            String bestVariant = pickBestHlsVariant(manifest, playlistUrl[0]);
            if (bestVariant != null && !bestVariant.isEmpty()) {
                playlistUrl[0] = bestVariant;
                String[] vRes = withRetry(cancelled, () -> fetchStringWithFinalUrl(playlistUrl[0], item.referer, item.userAgent, item.cookie, item.id, cancelled));
                manifest = vRes[0];
                if (vRes[1] != null && !vRes[1].isEmpty()) playlistUrl[0] = vRes[1];
            }
        }
        List<String> segments = extractHlsSegments(manifest, playlistUrl[0]);
        if (segments.size() == 1 && segments.get(0).toLowerCase(Locale.ROOT).contains(".m3u8")) {
            playlistUrl[0] = segments.get(0);
            manifest = withRetry(cancelled, () -> fetchString(playlistUrl[0], item.referer, item.userAgent, item.cookie, item.id, cancelled));
            segments = extractHlsSegments(manifest, playlistUrl[0]);
        }
        if (cancelled.get() || !items.containsKey(item.id)) return;
        if (manifest == null) manifest = "";
        if (manifest.contains("#EXT-X-KEY") && !manifest.contains("METHOD=NONE")) {
            throw new FatalDownloadException("Encrypted HLS stream cannot be downloaded directly");
        }
        if (manifest.contains("BYTERANGE")) {
            throw new FatalDownloadException("Byte-range HLS playlists are not supported");
        }
        if (segments.isEmpty()) {
            throw new FatalDownloadException("No video segments found in HLS playlist");
        }
        final String initUrl = extractHlsInitSegment(manifest, playlistUrl[0]);
        boolean fmp4 = initUrl != null;
        long durMs = hlsDurationMs(manifest);

        File outFile = new File(item.videoPath);
        int startSeg = 0;
        if (canResumeHls(item, outFile, segments.size(), durMs)
            && firstSegmentMatches(item, cancelled, segments.get(0), outFile)) {
            startSeg = item.completedSegments;
        }
        if (cancelled.get()) return;

        if (startSeg > 0) {
            // Drop any bytes appended after the last persisted segment boundary (e.g. process killed mid-append)
            try (RandomAccessFile raf = new RandomAccessFile(outFile, "rw")) {
                raf.setLength(item.committedBytes);
            }
        } else {
            File target = new File(baseDir, item.id + (fmp4 ? ".mp4" : ".ts"));
            if (!target.getAbsolutePath().equals(item.videoPath)) {
                deleteQuietly(item.videoPath);
                item.videoPath = target.getAbsolutePath();
                outFile = target;
            }
            item.mimeType = fmp4 ? "video/mp4" : "video/mp2t";
            long mediaOffset = 0L;
            byte[] init = null;
            if (fmp4) {
                init = withRetry(cancelled, () -> fetchBytes(item, cancelled, initUrl, 0L, -1L, 16 * 1024 * 1024, false));
            }
            try (FileOutputStream fos = new FileOutputStream(outFile, false)) {
                if (init != null) {
                    fos.write(init);
                    mediaOffset = init.length;
                }
            }
            synchronized (item) {
                item.completedSegments = 0;
                item.committedBytes = mediaOffset;
            }
            item.hlsMediaOffset = mediaOffset;
        }
        item.hlsSegmentCount = segments.size();
        item.hlsDurationMs = durMs;
        item.totalBytes = segments.size();
        item.bytesDownloaded = startSeg;
        saveIndex();
        notifyChanged();
        if (cancelled.get()) return;

        List<Part> parts = new ArrayList<>(segments.size());
        for (String seg : segments) parts.add(new Part(seg, 0L, -1L));
        final int segCount = segments.size();
        final long[] lastEmit = {0L};
        boolean done;
        try (FileOutputStream fos = new FileOutputStream(outFile, true)) {
            done = fetchPartsInOrder(item, cancelled, parts, startSeg, fos, null, (i, pos) -> {
                synchronized (item) {
                    item.committedBytes = pos;
                    item.completedSegments = i + 1;
                }
                item.bytesDownloaded = i + 1;
                long now = System.currentTimeMillis();
                if (now - lastEmit[0] > 600L || i == segCount - 1) {
                    lastEmit[0] = now;
                    saveIndex();
                    notifyChanged();
                    updateServiceNotification();
                }
            }, null);
        }
        if (!done || cancelled.get()) {
            saveIndex();
            return;
        }
        long len = outFile.length();
        item.bytesDownloaded = len;
        item.totalBytes = len;
        String sniffed = sniffContainerMime(outFile);
        if (sniffed != null) item.mimeType = sniffed;
    }

    private static boolean canResumeHls(DownloadItem item, File outFile, int segCount, long durMs) {
        return item.completedSegments > 0
            && item.completedSegments < segCount
            && item.committedBytes > item.hlsMediaOffset
            && outFile.exists()
            && outFile.length() >= item.committedBytes
            && isSameHlsPlaylist(item.hlsSegmentCount, item.hlsDurationMs, segCount, durMs);
    }

    /** Proves the partial file holds this playlist's first segment (catches other audio tracks/qualities). */
    private boolean firstSegmentMatches(DownloadItem item, AtomicBoolean cancelled, String firstSegUrl, File outFile) throws Exception {
        byte[] remote = withRetry(cancelled, () -> fetchBytes(item, cancelled, firstSegUrl, 0L, RESUME_SAMPLE_BYTES - 1L,
            RESUME_SAMPLE_BYTES, false));
        long available = item.committedBytes - item.hlsMediaOffset;
        int n = (int) Math.min(remote.length, available);
        if (n <= 0) return false;
        byte[] local = readFileRegion(outFile, item.hlsMediaOffset, n);
        if (local.length != n) return false;
        for (int i = 0; i < n; i++) {
            if (local[i] != remote[i]) return false;
        }
        return true;
    }

    // ---------------------------------------------------------------------------------------
    // Parallel ordered part fetching
    // ---------------------------------------------------------------------------------------

    /**
     * Downloads parts with up to {@link #PARALLEL_PARTS} connections into temp files and appends them to
     * {@code fos} strictly in order. Returns false when cancelled.
     */
    private boolean fetchPartsInOrder(
        DownloadItem item, AtomicBoolean cancelled, List<Part> parts, int startIndex,
        FileOutputStream fos, AtomicLong inflight, CommitListener onCommit, Runnable onTick
    ) throws Exception {
        final String nonce = Long.toString(System.nanoTime(), 36);
        final AtomicBoolean stop = new AtomicBoolean(false);
        Map<Integer, Future<File>> pending = new HashMap<>();
        int nextToSubmit = startIndex;
        try {
            for (int i = startIndex; i < parts.size(); i++) {
                while (nextToSubmit < parts.size() && nextToSubmit < i + PARALLEL_PARTS) {
                    ensureFreeSpace();
                    final Part part = parts.get(nextToSubmit);
                    final File tmp = partFile(item.id, nonce, nextToSubmit);
                    pending.put(nextToSubmit, partExecutor.submit(() -> {
                        try {
                            withRetry(stop, () -> downloadPartOnce(item, stop, part, tmp, inflight));
                            if (stop.get()) deleteQuietly(tmp.getAbsolutePath());
                            return tmp;
                        } catch (Exception e) {
                            deleteQuietly(tmp.getAbsolutePath());
                            throw e;
                        }
                    }));
                    nextToSubmit++;
                }
                File tmp = awaitPart(pending.get(i), cancelled, stop, onTick);
                if (tmp == null || cancelled.get()) {
                    return false; // finally{} cancels and deletes every pending part, including this one
                }
                pending.remove(i);
                long len = tmp.length();
                try {
                    ensureFreeSpace();
                    appendFile(tmp, fos);
                } finally {
                    deleteQuietly(tmp.getAbsolutePath());
                }
                if (inflight != null) inflight.addAndGet(-len);
                onCommit.onCommitted(i, fos.getChannel().position());
            }
            return true;
        } finally {
            stop.set(true);
            for (Map.Entry<Integer, Future<File>> e : pending.entrySet()) {
                e.getValue().cancel(true);
                deleteQuietly(partFile(item.id, nonce, e.getKey()).getAbsolutePath());
            }
        }
    }

    private static File awaitPart(Future<File> f, AtomicBoolean cancelled, AtomicBoolean stop, Runnable onTick) throws Exception {
        while (true) {
            if (cancelled.get()) {
                stop.set(true);
                return null;
            }
            try {
                return f.get(300L, TimeUnit.MILLISECONDS);
            } catch (TimeoutException te) {
                if (onTick != null) onTick.run();
            } catch (CancellationException ce) {
                return null;
            } catch (ExecutionException ee) {
                if (cancelled.get()) return null;
                Throwable cause = ee.getCause();
                if (cause instanceof Exception) throw (Exception) cause;
                throw new IOException(cause);
            }
        }
    }

    private long downloadPartOnce(DownloadItem item, AtomicBoolean stop, Part part, File dest, AtomicLong inflight) throws Exception {
        long added = 0L;
        HttpURLConnection conn = openConnection(part.url, item.referer, item.userAgent, item.cookie,
            part.isRanged() ? part.rangeStart : 0L, part.rangeEnd, item.id, stop);
        try {
            int code = conn.getResponseCode();
            if (part.isRanged()) {
                if (code >= 200 && code < 300 && code != 206) {
                    throw new FatalDownloadException("Server stopped honoring byte ranges");
                }
                if (code != 206) throw httpError(code);
                if (parseContentRangeStart(conn.getHeaderField("Content-Range")) != part.rangeStart) {
                    throw new FatalDownloadException("Unexpected Content-Range from server");
                }
            } else if (code < 200 || code >= 300) {
                throw httpError(code);
            }
            long expected = part.isRanged() ? part.length() : conn.getContentLengthLong();
            long got = 0L;
            try (InputStream in = conn.getInputStream();
                 FileOutputStream out = new FileOutputStream(dest, false)) {
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) != -1) {
                    if (stop.get()) throw new IOException("Cancelled");
                    if (part.isRanged() && got + n > expected) n = (int) (expected - got);
                    out.write(buf, 0, n);
                    got += n;
                    if (inflight != null) {
                        inflight.addAndGet(n);
                        added += n;
                    }
                    if (part.isRanged() && got >= expected) break;
                }
            }
            if (expected > 0 && got < expected) {
                throw new IOException("Part truncated (" + got + "/" + expected + " bytes)");
            }
            return got;
        } catch (Exception e) {
            if (inflight != null && added > 0) inflight.addAndGet(-added);
            throw e;
        } finally {
            untrackConnection(item.id, conn);
            conn.disconnect();
        }
    }

    /** Reads up to maxLen bytes of a resource. With requireRange, a non-206 answer is an error. */
    private byte[] fetchBytes(DownloadItem item, AtomicBoolean cancelled, String url, long rangeStart, long rangeEnd,
                              int maxLen, boolean requireRange) throws Exception {
        HttpURLConnection conn = openConnection(url, item.referer, item.userAgent, item.cookie,
            rangeStart, rangeEnd, item.id, cancelled);
        try {
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) throw httpError(code);
            if (requireRange && (code != 206
                || parseContentRangeStart(conn.getHeaderField("Content-Range")) != rangeStart)) {
                throw new FatalDownloadException("Server does not support byte ranges");
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            try (InputStream in = conn.getInputStream()) {
                byte[] buf = new byte[16 * 1024];
                int n;
                while (out.size() < maxLen && (n = in.read(buf)) != -1) {
                    if (cancelled != null && cancelled.get()) throw new IOException("Cancelled");
                    out.write(buf, 0, Math.min(n, maxLen - out.size()));
                }
            }
            return out.toByteArray();
        } finally {
            untrackConnection(item.id, conn);
            conn.disconnect();
        }
    }

    private File partFile(String itemId, String nonce, int index) {
        return new File(baseDir, itemId + ".p" + nonce + "_" + index + ".part");
    }

    private void deletePartFiles(String itemId) {
        if (itemId == null || itemId.isEmpty()) return;
        File[] leftovers = baseDir.listFiles((dir, name) -> name.startsWith(itemId + ".p") && name.endsWith(".part"));
        if (leftovers == null) return;
        for (File f : leftovers) {
            //noinspection ResultOfMethodCallIgnored
            f.delete();
        }
    }

    private static void appendFile(File src, FileOutputStream fos) throws IOException {
        try (FileInputStream in = new FileInputStream(src)) {
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) != -1) fos.write(buf, 0, n);
        }
    }

    private static byte[] readFileRegion(File f, long offset, int len) {
        if (len <= 0) return new byte[0];
        try (RandomAccessFile raf = new RandomAccessFile(f, "r")) {
            if (offset + len > raf.length()) return new byte[0];
            byte[] buf = new byte[len];
            raf.seek(offset);
            raf.readFully(buf);
            return buf;
        } catch (Exception e) {
            return new byte[0];
        }
    }

    // ---------------------------------------------------------------------------------------
    // Retry
    // ---------------------------------------------------------------------------------------

    private <T> T withRetry(AtomicBoolean cancelled, IoTask<T> task) throws Exception {
        for (int attempt = 1; ; attempt++) {
            try {
                return task.run();
            } catch (IOException e) {
                if (cancelled != null && cancelled.get()) throw e;
                if (attempt >= MAX_ATTEMPTS || !isRetryable(e)) throw e;
                Log.w(TAG, "Retry " + attempt + " after: " + e.getMessage());
                long waitUntil = System.currentTimeMillis() + backoffMs(attempt);
                while (System.currentTimeMillis() < waitUntil) {
                    if (cancelled != null && cancelled.get()) throw e;
                    try {
                        Thread.sleep(200L);
                    } catch (InterruptedException ie) {
                        Thread.currentThread().interrupt();
                        throw new IOException("Cancelled");
                    }
                }
            }
        }
    }

    static boolean isRetryable(Throwable e) {
        if (e instanceof FatalDownloadException) return false;
        if (e instanceof HttpStatusException) return isRetryableStatus(((HttpStatusException) e).code);
        if (e instanceof IOException) return !"Cancelled".equals(e.getMessage());
        return false;
    }

    static boolean isRetryableStatus(int code) {
        return code == 408 || code == 429 || (code >= 500 && code <= 599);
    }

    /** 1s, 2s, 4s, ... capped at 8s. */
    static long backoffMs(int attempt) {
        int shift = Math.max(0, Math.min(3, attempt - 1));
        return 1000L << shift;
    }

    private static HttpStatusException httpError(int code) {
        return new HttpStatusException(code, "HTTP " + code + (code == 403 || code == 410 ? " (link expired)" : ""));
    }

    // ---------------------------------------------------------------------------------------
    // Pure helpers (unit tested)
    // ---------------------------------------------------------------------------------------

    /** A partial progressive file may only be extended when the remote size equals the size it was started from. */
    static boolean isSameProgressiveResource(long storedTotal, long remoteTotal, long existingLen) {
        return storedTotal > 0 && remoteTotal > 0 && storedTotal == remoteTotal && existingLen > 0 && existingLen <= remoteTotal;
    }

    /** Same segment count and (when both known) the same total duration within max(1s, 0.2%). */
    static boolean isSameHlsPlaylist(int storedCount, long storedDurMs, int newCount, long newDurMs) {
        if (storedCount <= 0 || storedCount != newCount) return false;
        if (storedDurMs <= 0 || newDurMs <= 0) return true;
        long tolerance = Math.max(1000L, storedDurMs / 500L);
        return Math.abs(storedDurMs - newDurMs) <= tolerance;
    }

    /** Parses "bytes 0-0/12345" -> 12345; -1 when missing or "*". */
    static long parseContentRangeTotal(String contentRange) {
        if (contentRange == null) return -1L;
        int slash = contentRange.lastIndexOf('/');
        if (slash < 0) return -1L;
        try {
            return Long.parseLong(contentRange.substring(slash + 1).trim());
        } catch (NumberFormatException e) {
            return -1L;
        }
    }

    /** Parses "bytes 100-199/12345" -> 100; -1 when missing. */
    static long parseContentRangeStart(String contentRange) {
        if (contentRange == null) return -1L;
        String s = contentRange.trim();
        if (s.toLowerCase(Locale.ROOT).startsWith("bytes")) s = s.substring(5).trim();
        if (s.startsWith("=")) s = s.substring(1).trim();
        int dash = s.indexOf('-');
        if (dash <= 0) return -1L;
        try {
            return Long.parseLong(s.substring(0, dash).trim());
        } catch (NumberFormatException e) {
            return -1L;
        }
    }

    /** Splits [start, total) into inclusive {from, to} ranges of at most chunk bytes. */
    static List<long[]> buildRanges(long start, long total, long chunk) {
        List<long[]> out = new ArrayList<>();
        if (chunk <= 0) return out;
        for (long from = Math.max(0L, start); from < total; from += chunk) {
            out.add(new long[]{from, Math.min(total, from + chunk) - 1L});
        }
        return out;
    }

    /** Sum of #EXTINF durations in milliseconds. */
    static long hlsDurationMs(String manifest) {
        if (manifest == null) return 0L;
        double total = 0d;
        for (String raw : manifest.split("\\r?\\n")) {
            String line = raw.trim();
            if (!line.startsWith("#EXTINF:")) continue;
            String v = line.substring(8);
            int comma = v.indexOf(',');
            if (comma >= 0) v = v.substring(0, comma);
            try {
                total += Double.parseDouble(v.trim());
            } catch (NumberFormatException ignored) {
            }
        }
        return Math.round(total * 1000d);
    }

    /** URI of the #EXT-X-MAP init segment (fMP4/CMAF playlists), or null for MPEG-TS playlists. */
    static String extractHlsInitSegment(String manifest, String baseUrl) {
        if (manifest == null) return null;
        java.util.regex.Pattern uriPat = java.util.regex.Pattern.compile("URI=\"([^\"]+)\"");
        for (String raw : manifest.split("\\r?\\n")) {
            String line = raw.trim();
            if (!line.startsWith("#EXT-X-MAP")) continue;
            java.util.regex.Matcher m = uriPat.matcher(line);
            if (m.find()) return resolveUrlSafe(baseUrl, m.group(1));
        }
        return null;
    }

    /** Detects the real container from the first bytes of a file: video/mp2t, video/mp4, video/webm, video/x-matroska or null. */
    public static String sniffContainerMime(File file) {
        if (file == null || !file.isFile() || file.length() == 0) return null;
        byte[] head = new byte[400];
        int len = 0;
        try (FileInputStream in = new FileInputStream(file)) {
            int n;
            while (len < head.length && (n = in.read(head, len, head.length - len)) != -1) len += n;
        } catch (Exception e) {
            return null;
        }
        return sniffContainerMime(head, len);
    }

    static String sniffContainerMime(byte[] b, int len) {
        if (b == null) return null;
        len = Math.min(len, b.length);
        // MPEG-TS: sync byte 0x47 every 188 bytes (M2TS/BDAV: 4-byte prefix, 192-byte packets)
        if (len >= 189 && (b[0] & 0xFF) == 0x47 && (b[188] & 0xFF) == 0x47) return "video/mp2t";
        if (len >= 197 && (b[4] & 0xFF) == 0x47 && (b[196] & 0xFF) == 0x47) return "video/mp2t";
        if (len >= 8) {
            String box = new String(b, 4, 4, StandardCharsets.ISO_8859_1);
            if (box.equals("ftyp") || box.equals("styp") || box.equals("moov") || box.equals("moof")
                || box.equals("sidx") || box.equals("mdat") || box.equals("free") || box.equals("skip")) {
                return "video/mp4";
            }
        }
        if (len >= 4 && (b[0] & 0xFF) == 0x1A && (b[1] & 0xFF) == 0x45 && (b[2] & 0xFF) == 0xDF && (b[3] & 0xFF) == 0xA3) {
            String head = new String(b, 0, Math.min(len, 64), StandardCharsets.ISO_8859_1);
            return head.contains("webm") ? "video/webm" : "video/x-matroska";
        }
        return null;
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

    // ---------------------------------------------------------------------------------------
    // Networking
    // ---------------------------------------------------------------------------------------

    private void downloadSmallFile(String url, String referer, String ua, String cookie, File dest, String itemId, AtomicBoolean cancelled) {
        HttpURLConnection conn = null;
        try {
            conn = openConnection(url, referer, ua, cookie, 0L, -1L, itemId, cancelled);
            if (conn.getResponseCode() >= 200 && conn.getResponseCode() < 300) {
                try (InputStream in = conn.getInputStream(); FileOutputStream fos = new FileOutputStream(dest)) {
                    byte[] buf = new byte[16 * 1024];
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        if (cancelled != null && cancelled.get()) break;
                        fos.write(buf, 0, n);
                    }
                }
            }
        } catch (Exception ignored) {
        } finally {
            untrackConnection(itemId, conn);
            if (conn != null) conn.disconnect();
        }
    }

    private void downloadSubtitleAsVtt(String url, String referer, String ua, String cookie, File dest, String itemId, AtomicBoolean cancelled) {
        try {
            boolean ext = url.contains("strem.io");
            byte[] raw = fetchBytes(url, ext ? "" : referer, ua, ext ? "" : cookie, itemId, cancelled);
            if (cancelled != null && cancelled.get()) return;
            String text = LocalStreamProxy.decodeSubtitleBytes(raw);
            if (text != null && !text.isEmpty()) {
                String vtt = LocalStreamProxy.convertSrtToVtt(text);
                try (FileOutputStream fos = new FileOutputStream(dest)) {
                    fos.write(vtt.getBytes(StandardCharsets.UTF_8));
                }
            }
        } catch (Exception ignored) {
        }
    }

    private String[] fetchStringWithFinalUrl(String url, String referer, String ua, String cookie, String itemId, AtomicBoolean cancelled) throws Exception {
        HttpURLConnection conn = openConnection(url, referer, ua, cookie, 0L, -1L, itemId, cancelled);
        try {
            if (conn.getResponseCode() < 200 || conn.getResponseCode() >= 300) {
                throw httpError(conn.getResponseCode());
            }
            String finalUrl = conn.getURL() != null ? conn.getURL().toString() : url;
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
            return new String[]{new String(out.toByteArray(), StandardCharsets.UTF_8), finalUrl};
        } finally {
            untrackConnection(itemId, conn);
            conn.disconnect();
        }
    }

    private byte[] fetchBytes(String url, String referer, String ua, String cookie, String itemId, AtomicBoolean cancelled) throws Exception {
        HttpURLConnection conn = openConnection(url, referer, ua, cookie, 0L, -1L, itemId, cancelled);
        try {
            if (conn.getResponseCode() < 200 || conn.getResponseCode() >= 300) {
                throw httpError(conn.getResponseCode());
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
            return out.toByteArray();
        } finally {
            untrackConnection(itemId, conn);
            conn.disconnect();
        }
    }

    private String fetchString(String url, String referer, String ua, String cookie, String itemId, AtomicBoolean cancelled) throws Exception {
        return new String(fetchBytes(url, referer, ua, cookie, itemId, cancelled), StandardCharsets.UTF_8);
    }

    private static boolean sameDomain(String hostA, String hostB) {
        if (hostA == null || hostB == null || hostA.isEmpty() || hostB.isEmpty()) return false;
        String a = hostA.toLowerCase(Locale.ROOT);
        String b = hostB.toLowerCase(Locale.ROOT);
        return a.equals(b) || a.endsWith("." + b) || b.endsWith("." + a);
    }

    /**
     * Opens a connection following redirects manually. rangeEnd >= 0 requests "bytes=start-end";
     * rangeStart > 0 with rangeEnd < 0 requests "bytes=start-".
     */
    private HttpURLConnection openConnection(
        String startUrl, String referer, String ua, String cookie, long rangeStart, long rangeEnd,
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
            trackConnection(itemId, conn);
            try {
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(15_000);
                conn.setReadTimeout(30_000);
                // Byte-exact transfers: never let the stack transparently gunzip (breaks ranges and lengths)
                conn.setRequestProperty("Accept-Encoding", "identity");
                if (ua != null && !ua.isEmpty()) conn.setRequestProperty("User-Agent", ua);
                if (referer != null && !referer.isEmpty()) conn.setRequestProperty("Referer", referer);
                if (cookie != null && !cookie.isEmpty() && (sameDomain(reqHost, initHost) || sameDomain(reqHost, refHost))) {
                    conn.setRequestProperty("Cookie", cookie);
                }
                if (rangeEnd >= 0) {
                    conn.setRequestProperty("Range", "bytes=" + Math.max(0L, rangeStart) + "-" + rangeEnd);
                } else if (rangeStart > 0) {
                    conn.setRequestProperty("Range", "bytes=" + rangeStart + "-");
                }
                int code = conn.getResponseCode();
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    String loc = conn.getHeaderField("Location");
                    untrackConnection(itemId, conn);
                    conn.disconnect();
                    if (loc == null || loc.isEmpty()) throw new IOException("Redirect without Location");
                    current = resolveUrlSafe(current, loc);
                    continue;
                }
                return conn;
            } catch (Exception e) {
                untrackConnection(itemId, conn);
                conn.disconnect();
                throw e;
            }
        }
        throw new IOException("Too many redirects");
    }

    // ---------------------------------------------------------------------------------------
    // Notification, listener, persistence
    // ---------------------------------------------------------------------------------------

    /** Aggregates every active item into the single foreground notification. */
    private void updateServiceNotification() {
        int activeCount = 0;
        long pctSum = 0L;
        String title = null;
        synchronized (items) {
            for (DownloadItem it : items.values()) {
                if (STATUS_DOWNLOADING.equals(it.status)) {
                    activeCount++;
                    pctSum += progressPct(it);
                    if (title == null) title = it.title;
                }
            }
        }
        if (activeCount == 0) return;
        DownloadService.updateProgress(appContext, title, (int) (pctSum / activeCount), activeCount);
    }

    private void notifyChanged() {
        Listener l = listener;
        if (l != null) {
            l.onDownloadsChanged(getAllJson());
        }
    }

    private void loadIndex() {
        if (!indexFile.exists()) return;
        boolean dirty = false;
        try (FileInputStream fis = new FileInputStream(indexFile)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = fis.read(buf)) != -1) out.write(buf, 0, n);
            JSONArray arr = new JSONArray(out.toString(StandardCharsets.UTF_8.name()));
            for (int i = 0; i < arr.length(); i++) {
                DownloadItem it = DownloadItem.fromJson(arr.optJSONObject(i));
                if (it != null) {
                    File vf = new File(it.videoPath);
                    if (STATUS_COMPLETED.equals(it.status) && (!vf.exists() || vf.length() <= 0L)) {
                        dirty = true;
                        if (it.posterPath != null && !it.posterPath.isEmpty()) new File(it.posterPath).delete();
                        if (it.subtitlePath != null && !it.subtitlePath.isEmpty()) new File(it.subtitlePath).delete();
                        continue;
                    }
                    // Older builds could label HLS (MPEG-TS) files as video/mp4; TVs reject that on cast
                    String sniffed = sniffContainerMime(vf);
                    if (sniffed != null && !sniffed.equals(it.mimeType)) {
                        it.mimeType = sniffed;
                        dirty = true;
                    }
                    items.put(it.id, it);
                }
            }
        } catch (Exception ignored) {
        }
        try {
            File[] files = baseDir.listFiles();
            if (files != null) {
                for (File f : files) {
                    if (f.isFile() && f.getName().endsWith(".part")) {
                        boolean belongs = false;
                        for (String id : items.keySet()) {
                            if (f.getName().startsWith(id)) { belongs = true; break; }
                        }
                        if (!belongs) f.delete();
                    }
                }
            }
        } catch (Exception ignored) {}
        if (dirty) saveIndex();
    }

    private synchronized void saveIndex() {
        try {
            JSONArray arr = new JSONArray();
            synchronized (items) {
                for (DownloadItem it : items.values()) {
                    arr.put(it.toIndexJson());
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
