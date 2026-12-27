import Foundation
import Network

final class OfflineDownloadManager {
    static let shared = OfflineDownloadManager()

    struct DownloadItem: Codable {
        var id: String
        var title: String
        var quality: String
        var mediaKey: String
        var imdbId: String
        var pageUrl: String
        var downloadUrl: String
        var referer: String
        var cookie: String
        var posterUrl: String
        var posterPath: String
        var subtitleLabel: String
        var subtitleUrl: String
        var subtitlePath: String
        var translatorId: String
        var videoPath: String
        var status: String // DOWNLOADING | PAUSED | COMPLETED | FAILED
        var progressPct: Int
        var bytesDownloaded: Int64
        var totalBytes: Int64
        var errorMessage: String
        var pauseReason: String
        var createdAtMs: Int64
    }

    var onUpdate: (([[String: Any]]) -> Void)?

    private let lock = NSLock()
    private let defaultsKey = "mf_ios_downloads_v1"
    private let wifiOnlyKey = "mf_ios_dl_wifi_only"
    private var items: [String: DownloadItem] = [:]
    private var activeTasks: [String: Task<Void, Never>] = [:]
    private let baseDir: URL
    private let pathMonitor = NWPathMonitor()
    private var isOnWifi = true
    private var isConnected = true

    private let session: URLSession = {
        let cfg = URLSessionConfiguration.default
        cfg.timeoutIntervalForRequest = 30
        cfg.timeoutIntervalForResource = 3600
        return URLSession(configuration: cfg)
    }()

    private init() {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        baseDir = docs.appendingPathComponent("MovieFinderDownloads", isDirectory: true)
        try? FileManager.default.createDirectory(at: baseDir, withIntermediateDirectories: true)
        loadFromDisk()
        pathMonitor.pathUpdateHandler = { [weak self] path in
            self?.isConnected = path.status == .satisfied
            self?.isOnWifi = path.usesInterfaceType(.wifi) || path.usesInterfaceType(.wiredEthernet)
        }
        pathMonitor.start(queue: DispatchQueue(label: "com.moviefinder.dl.net"))
    }

    func isWifiOnly() -> Bool {
        UserDefaults.standard.bool(forKey: wifiOnlyKey)
    }

    func setWifiOnly(_ on: Bool) {
        UserDefaults.standard.set(on, forKey: wifiOnlyKey)
    }

    func getAllJsonArray() -> [[String: Any]] {
        lock.lock()
        let list = items.values.sorted { $0.createdAtMs > $1.createdAtMs }
        lock.unlock()
        return list.map { item in
            let posterUri = (!item.posterPath.isEmpty && FileManager.default.fileExists(atPath: item.posterPath))
                ? URL(fileURLWithPath: item.posterPath).absoluteString
                : item.posterUrl
            return [
                "id": item.id,
                "title": item.title,
                "quality": item.quality,
                "mediaKey": item.mediaKey,
                "imdbId": item.imdbId,
                "pageUrl": item.pageUrl,
                "status": item.status,
                "progressPct": item.progressPct,
                "bytesDownloaded": item.bytesDownloaded,
                "totalBytes": item.totalBytes,
                "posterUrl": item.posterUrl,
                "posterUri": posterUri,
                "subtitleLabel": item.subtitleLabel,
                "translatorId": item.translatorId,
                "errorMessage": item.errorMessage,
                "pauseReason": item.pauseReason
            ]
        }
    }

    func getAllJsonString() -> String {
        let arr = getAllJsonArray()
        guard let data = try? JSONSerialization.data(withJSONObject: arr),
              let s = String(data: data, encoding: .utf8) else { return "[]" }
        return s
    }

    func getItem(_ id: String) -> DownloadItem? {
        lock.lock()
        defer { lock.unlock() }
        return items[id]
    }

    func findCompletedByMediaKey(_ mediaKey: String) -> DownloadItem? {
        guard !mediaKey.isEmpty else { return nil }
        lock.lock()
        defer { lock.unlock() }
        return items.values.first(where: {
            $0.mediaKey == mediaKey && $0.status == "COMPLETED" && FileManager.default.fileExists(atPath: $0.videoPath)
        })
    }

    func startDownload(
        title: String, quality: String, mediaKey: String, imdbId: String, pageUrl: String,
        downloadUrl: String, referer: String, cookie: String, posterUrl: String,
        subtitleLabel: String, subtitleUrl: String, translatorId: String
    ) -> String {
        if !mediaKey.isEmpty {
            lock.lock()
            let existing = items.values.first(where: { $0.mediaKey == mediaKey })
            lock.unlock()
            if let existing {
                if existing.status != "COMPLETED" && existing.status != "DOWNLOADING" {
                    _ = refreshDownloadUrlAndResume(id: existing.id, newUrl: downloadUrl, referer: referer, cookie: cookie, quality: quality)
                }
                return existing.id
            }
        }
        let id = "dl_" + UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(12).lowercased()
        let isHls = downloadUrl.lowercased().contains(".m3u8")
        let videoPath = baseDir.appendingPathComponent("\(id).\(isHls ? "m3u8" : "mp4")").path
        let subPath = subtitleUrl.isEmpty ? "" : baseDir.appendingPathComponent("\(id).vtt").path
        let posterPath = posterUrl.isEmpty ? "" : baseDir.appendingPathComponent("\(id).jpg").path

        let item = DownloadItem(
            id: id,
            title: title.isEmpty ? "Movie" : title,
            quality: quality,
            mediaKey: mediaKey,
            imdbId: imdbId,
            pageUrl: pageUrl,
            downloadUrl: LocalStreamProxy.stripUrlFragment(downloadUrl),
            referer: referer,
            cookie: cookie,
            posterUrl: posterUrl,
            posterPath: posterPath,
            subtitleLabel: subtitleLabel,
            subtitleUrl: subtitleUrl,
            subtitlePath: subPath,
            translatorId: translatorId,
            videoPath: videoPath,
            status: "DOWNLOADING",
            progressPct: 0,
            bytesDownloaded: 0,
            totalBytes: 0,
            errorMessage: "",
            pauseReason: "",
            createdAtMs: Int64(Date().timeIntervalSince1970 * 1000)
        )
        lock.lock()
        items[id] = item
        saveToDiskLocked()
        lock.unlock()
        notifyUpdate()
        launchWorker(for: id)
        return id
    }

    func pauseDownload(id: String) {
        lock.lock()
        activeTasks[id]?.cancel()
        activeTasks.removeValue(forKey: id)
        if var it = items[id], it.status == "DOWNLOADING" {
            it.status = "PAUSED"
            it.pauseReason = "user"
            items[id] = it
            saveToDiskLocked()
        }
        lock.unlock()
        notifyUpdate()
    }

    func resumeDownload(id: String) {
        lock.lock()
        guard var it = items[id], it.status != "COMPLETED" else {
            lock.unlock()
            return
        }
        it.status = "DOWNLOADING"
        it.errorMessage = ""
        it.pauseReason = ""
        items[id] = it
        saveToDiskLocked()
        lock.unlock()
        notifyUpdate()
        launchWorker(for: id)
    }

    func refreshDownloadUrlAndResume(id: String, newUrl: String, referer: String, cookie: String, quality: String) -> Bool {
        lock.lock()
        guard var it = items[id] else {
            lock.unlock()
            return false
        }
        activeTasks[id]?.cancel()
        activeTasks.removeValue(forKey: id)
        it.downloadUrl = LocalStreamProxy.stripUrlFragment(newUrl)
        if !referer.isEmpty { it.referer = referer }
        if !cookie.isEmpty { it.cookie = cookie }
        if !quality.isEmpty { it.quality = quality }
        it.status = "DOWNLOADING"
        it.errorMessage = ""
        it.pauseReason = ""
        items[id] = it
        saveToDiskLocked()
        lock.unlock()
        notifyUpdate()
        launchWorker(for: id)
        return true
    }

    func deleteDownload(id: String) {
        lock.lock()
        activeTasks[id]?.cancel()
        activeTasks.removeValue(forKey: id)
        if let it = items.removeValue(forKey: id) {
            try? FileManager.default.removeItem(atPath: it.videoPath)
            let segDir = baseDir.appendingPathComponent("\(it.id)_segs", isDirectory: true)
            try? FileManager.default.removeItem(at: segDir)
            if !it.subtitlePath.isEmpty { try? FileManager.default.removeItem(atPath: it.subtitlePath) }
            if !it.posterPath.isEmpty { try? FileManager.default.removeItem(atPath: it.posterPath) }
        }
        saveToDiskLocked()
        lock.unlock()
        notifyUpdate()
    }

    func deleteByMediaKey(_ mediaKey: String) -> Bool {
        guard !mediaKey.isEmpty else { return false }
        lock.lock()
        let matches = items.values.filter { $0.mediaKey == mediaKey }.map { $0.id }
        lock.unlock()
        if matches.isEmpty { return false }
        for id in matches { deleteDownload(id: id) }
        return true
    }

    private func withLock(_ body: () -> Void) {
        lock.lock()
        defer { lock.unlock() }
        body()
    }

    private func launchWorker(for id: String) {
        lock.lock()
        activeTasks[id]?.cancel()
        let task: Task<Void, Never> = Task { [weak self] in
            guard let self else { return }
            await self.runDownload(id: id)
        }
        activeTasks[id] = task
        lock.unlock()
    }

    private func runDownload(id: String) async {
        guard let item = getItem(id) else { return }
        if !isConnected {
            markPaused(id: id, reason: "network", msg: "Waiting for network")
            return
        }
        if isWifiOnly() && !isOnWifi {
            markPaused(id: id, reason: "wifi", msg: "Waiting for Wi-Fi")
            return
        }

        if !item.posterUrl.isEmpty && !item.posterPath.isEmpty && !FileManager.default.fileExists(atPath: item.posterPath) {
            if let data = await fetchSmallData(item.posterUrl, referer: "") {
                try? data.write(to: URL(fileURLWithPath: item.posterPath))
            }
        }
        if !item.subtitleUrl.isEmpty && !item.subtitlePath.isEmpty && !FileManager.default.fileExists(atPath: item.subtitlePath) {
            if let data = await fetchSmallData(item.subtitleUrl, referer: item.referer),
               let rawSub = String(data: data, encoding: .utf8) {
                let vtt = LocalStreamProxy.convertSrtToVtt(rawSub)
                try? Data(vtt.utf8).write(to: URL(fileURLWithPath: item.subtitlePath))
            }
        }

        do {
            if item.downloadUrl.lowercased().contains(".m3u8") {
                try await downloadHls(item: item)
            } else {
                try await downloadDirectFile(item: item)
            }
            if Task.isCancelled { return }
            withLock {
                if var cur = items[id] {
                    let isHls = cur.videoPath.lowercased().hasSuffix(".m3u8")
                    let fileSize = (try? FileManager.default.attributesOfItem(atPath: cur.videoPath)[.size] as? NSNumber)?.int64Value ?? 0
                    let finalSize = isHls ? max(cur.bytesDownloaded, fileSize) : (fileSize > 0 ? fileSize : cur.bytesDownloaded)
                    cur.status = "COMPLETED"
                    cur.progressPct = 100
                    cur.bytesDownloaded = finalSize
                    cur.totalBytes = max(finalSize, cur.totalBytes)
                    cur.errorMessage = ""
                    items[id] = cur
                    saveToDiskLocked()
                }
                activeTasks.removeValue(forKey: id)
            }
            notifyUpdate()
        } catch is CancellationError {
            return
        } catch {
            withLock {
                if var cur = items[id], cur.status == "DOWNLOADING" {
                    cur.status = "FAILED"
                    cur.errorMessage = error.localizedDescription
                    items[id] = cur
                    saveToDiskLocked()
                }
                activeTasks.removeValue(forKey: id)
            }
            notifyUpdate()
        }
    }

    private func downloadDirectFile(item: DownloadItem) async throws {
        guard let url = URL(string: item.downloadUrl) else {
            throw NSError(domain: "MovieFinder", code: 1, userInfo: [NSLocalizedDescriptionKey: "Invalid URL"])
        }
        let dstUrl = URL(fileURLWithPath: item.videoPath)
        var existingBytes: Int64 = 0
        if FileManager.default.fileExists(atPath: dstUrl.path) {
            existingBytes = ((try? FileManager.default.attributesOfItem(atPath: dstUrl.path)[.size] as? NSNumber)?.int64Value) ?? 0
        } else {
            FileManager.default.createFile(atPath: dstUrl.path, contents: nil)
        }
        var req = makeRequest(url: url, referer: item.referer, cookie: item.cookie)
        if existingBytes > 0 {
            req.setValue("bytes=\(existingBytes)-", forHTTPHeaderField: "Range")
        }
        let downloader = StreamChunkDownloader(
            dstUrl: dstUrl,
            existingBytes: existingBytes,
            onProgress: { [weak self] bytes, total in
                self?.updateProgress(id: item.id, bytes: bytes, total: total)
            }
        )
        try await downloader.download(request: req)
    }

    private func downloadHls(item: DownloadItem) async throws {
        var playlistUrl = item.downloadUrl
        guard var manifest = await fetchText(playlistUrl, referer: item.referer, cookie: item.cookie), !manifest.isEmpty else {
            throw NSError(domain: "MovieFinder", code: 3, userInfo: [NSLocalizedDescriptionKey: "Could not load HLS playlist"])
        }
        if manifest.contains("#EXT-X-STREAM-INF") {
            if manifest.contains("TYPE=AUDIO") && manifest.contains("URI=\"") {
                throw NSError(domain: "MovieFinder", code: 4, userInfo: [NSLocalizedDescriptionKey: "Separate multi-audio HLS stream cannot be downloaded offline"])
            }
            let variant = StreamDetector.extractFirstHlsVariantUrl(manifest, baseUrl: playlistUrl)
            if !variant.isEmpty, let child = await fetchText(variant, referer: item.referer, cookie: item.cookie) {
                playlistUrl = variant
                manifest = child
            }
        }
        if manifest.contains("#EXT-X-KEY") && !manifest.contains("METHOD=NONE") {
            throw NSError(domain: "MovieFinder", code: 5, userInfo: [NSLocalizedDescriptionKey: "Encrypted HLS stream"])
        }
        var segments: [(url: String, inf: String, dur: Double)] = []
        var pendingInf = "#EXTINF:10.0,"
        var pendingDur: Double = 10.0
        var maxDur: Double = 10.0
        for rawLine in manifest.components(separatedBy: .newlines) {
            let line = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
            if line.isEmpty { continue }
            if line.hasPrefix("#EXTINF:") {
                pendingInf = line
                let valStr = String(line.dropFirst(8)).split(separator: ",", maxSplits: 1).first.map(String.init) ?? ""
                if let d = Double(valStr.trimmingCharacters(in: .whitespaces)), d > 0 {
                    pendingDur = d
                    if d > maxDur { maxDur = d }
                }
            } else if !line.hasPrefix("#") {
                let abs = StreamDetector.resolveUrl(baseUrl: playlistUrl, relative: line)
                segments.append((url: abs, inf: pendingInf, dur: pendingDur))
                pendingInf = "#EXTINF:10.0,"
                pendingDur = 10.0
            }
        }
        guard !segments.isEmpty else {
            throw NSError(domain: "MovieFinder", code: 6, userInfo: [NSLocalizedDescriptionKey: "No video segments in playlist"])
        }
        let segDirName = "\(item.id)_segs"
        let segDir = baseDir.appendingPathComponent(segDirName, isDirectory: true)
        try? FileManager.default.removeItem(at: segDir)
        try FileManager.default.createDirectory(at: segDir, withIntermediateDirectories: true)
        let targetDur = max(1, Int(ceil(maxDur)))
        var localM3u8 = "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:\(targetDur)\n#EXT-X-MEDIA-SEQUENCE:0\n"
        var totalBytes: Int64 = 0
        for (idx, seg) in segments.enumerated() {
            if Task.isCancelled { throw CancellationError() }
            guard let url = URL(string: seg.url) else { continue }
            let req = makeRequest(url: url, referer: item.referer, cookie: item.cookie)
            let (data, resp) = try await session.data(for: req)
            guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
                throw NSError(domain: "MovieFinder", code: 7, userInfo: [NSLocalizedDescriptionKey: "Segment download failed"])
            }
            let segName = String(format: "seg_%05d.ts", idx)
            let segFile = segDir.appendingPathComponent(segName)
            try data.write(to: segFile)
            localM3u8 += "\(seg.inf)\n\(segDirName)/\(segName)\n"
            totalBytes += Int64(data.count)
            let pct = Int((Double(idx + 1) / Double(segments.count)) * 100.0)
            withLock {
                if var cur = items[item.id] {
                    cur.progressPct = min(99, max(0, pct))
                    cur.bytesDownloaded = totalBytes
                    items[item.id] = cur
                }
            }
            if idx % 3 == 0 || idx == segments.count - 1 {
                notifyUpdate()
            }
        }
        localM3u8 += "#EXT-X-ENDLIST\n"
        try localM3u8.write(toFile: item.videoPath, atomically: true, encoding: .utf8)
    }

    private func makeRequest(url: URL, referer: String, cookie: String) -> URLRequest {
        var req = URLRequest(url: url)
        req.setValue(LocalStreamProxy.defaultUserAgent, forHTTPHeaderField: "User-Agent")
        if !referer.isEmpty { req.setValue(referer, forHTTPHeaderField: "Referer") }
        if !cookie.isEmpty { req.setValue(cookie, forHTTPHeaderField: "Cookie") }
        return req
    }

    private func fetchSmallData(_ urlStr: String, referer: String) async -> Data? {
        guard let url = URL(string: urlStr) else { return nil }
        let req = makeRequest(url: url, referer: referer, cookie: "")
        do {
            let (data, resp) = try await session.data(for: req)
            guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { return nil }
            return data
        } catch {
            return nil
        }
    }

    private func fetchText(_ urlStr: String, referer: String, cookie: String) async -> String? {
        guard let url = URL(string: urlStr) else { return nil }
        let req = makeRequest(url: url, referer: referer, cookie: cookie)
        do {
            let (data, resp) = try await session.data(for: req)
            guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { return nil }
            return String(data: data, encoding: .utf8)
        } catch {
            return nil
        }
    }

    private func updateProgress(id: String, bytes: Int64, total: Int64) {
        lock.lock()
        if var cur = items[id] {
            cur.bytesDownloaded = bytes
            cur.totalBytes = total
            if total > 0 {
                cur.progressPct = min(99, Int((Double(bytes) / Double(total)) * 100.0))
            }
            items[id] = cur
        }
        lock.unlock()
        notifyUpdate()
    }

    private func markPaused(id: String, reason: String, msg: String) {
        lock.lock()
        if var cur = items[id] {
            cur.status = "PAUSED"
            cur.pauseReason = reason
            cur.errorMessage = msg
            items[id] = cur
            saveToDiskLocked()
        }
        lock.unlock()
        notifyUpdate()
    }

    private func loadFromDisk() {
        guard let data = UserDefaults.standard.data(forKey: defaultsKey),
              let arr = try? JSONDecoder().decode([DownloadItem].self, from: data) else { return }
        for var it in arr {
            if it.status == "DOWNLOADING" {
                it.status = "PAUSED"
                it.pauseReason = "user"
            }
            items[it.id] = it
        }
    }

    private func saveToDiskLocked() {
        let list = Array(items.values)
        if let data = try? JSONEncoder().encode(list) {
            UserDefaults.standard.set(data, forKey: defaultsKey)
        }
    }

    private func notifyUpdate() {
        let arr = getAllJsonArray()
        DispatchQueue.main.async { [weak self] in
            self?.onUpdate?(arr)
        }
    }
}

private final class StreamChunkDownloader: NSObject, URLSessionDataDelegate {
    private let dstUrl: URL
    private var existingBytes: Int64
    private let onProgress: (Int64, Int64) -> Void
    private var handle: FileHandle?
    private var downloaded: Int64 = 0
    private var expectedTotal: Int64 = 0
    private var lastNotifyAt: TimeInterval = 0
    private var continuation: CheckedContinuation<Void, Error>?
    private var streamError: Error?
    private var activeSession: URLSession?
    private var activeTask: URLSessionDataTask?
    private let lock = NSLock()
    private var finished = false

    init(dstUrl: URL, existingBytes: Int64, onProgress: @escaping (Int64, Int64) -> Void) {
        self.dstUrl = dstUrl
        self.existingBytes = existingBytes
        self.onProgress = onProgress
        self.downloaded = existingBytes
    }

    func download(request: URLRequest) async throws {
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
                lock.lock()
                continuation = cont
                let cfg = URLSessionConfiguration.default
                cfg.timeoutIntervalForRequest = 30
                cfg.timeoutIntervalForResource = 3600
                let s = URLSession(configuration: cfg, delegate: self, delegateQueue: nil)
                activeSession = s
                let task = s.dataTask(with: request)
                activeTask = task
                lock.unlock()
                task.resume()
            }
        } onCancel: {
            self.cancel()
        }
    }

    private func cancel() {
        lock.lock()
        let task = activeTask
        lock.unlock()
        task?.cancel()
    }

    private func finish(_ err: Error?) {
        lock.lock()
        guard !finished else {
            lock.unlock()
            return
        }
        finished = true
        try? handle?.close()
        handle = nil
        let cont = continuation
        continuation = nil
        let s = activeSession
        activeSession = nil
        activeTask = nil
        lock.unlock()
        s?.invalidateAndCancel()
        if let err {
            cont?.resume(throwing: err)
        } else {
            cont?.resume(returning: ())
        }
    }

    func urlSession(
        _ session: URLSession,
        dataTask: URLSessionDataTask,
        didReceive response: URLResponse,
        completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
    ) {
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            streamError = NSError(domain: "MovieFinder", code: 2, userInfo: [NSLocalizedDescriptionKey: "Download blocked or expired"])
            completionHandler(.cancel)
            return
        }
        if http.statusCode == 200 && existingBytes > 0 {
            existingBytes = 0
            downloaded = 0
            try? Data().write(to: dstUrl)
        }
        expectedTotal = response.expectedContentLength > 0 ? response.expectedContentLength + existingBytes : 0
        do {
            let fh = try FileHandle(forWritingTo: dstUrl)
            try fh.seekToEnd()
            handle = fh
            completionHandler(.allow)
        } catch {
            streamError = error
            completionHandler(.cancel)
        }
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard let fh = handle else { return }
        do {
            try fh.write(contentsOf: data)
            downloaded += Int64(data.count)
            let now = Date().timeIntervalSince1970
            if now - lastNotifyAt >= 0.35 {
                lastNotifyAt = now
                onProgress(downloaded, max(expectedTotal, downloaded))
            }
        } catch {
            streamError = error
            dataTask.cancel()
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        let finalErr = streamError ?? error
        if finalErr == nil {
            onProgress(downloaded, max(expectedTotal, downloaded))
        }
        finish(finalErr)
    }
}
