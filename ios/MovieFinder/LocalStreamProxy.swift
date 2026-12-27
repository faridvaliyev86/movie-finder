import Foundation
import Network

final class LocalStreamProxy {
    static let shared = LocalStreamProxy()
    static let defaultUserAgent =
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1"

    struct StreamSession {
        let token: String
        let targetUrl: String
        let referer: String
        let origin: String
        let userAgent: String
        let cookie: String
        let contentType: String
        let subtitleAsSrt: Bool
        let subtitleOffsetMs: Int
        let audioIdx: Int
        let audioName: String
        let isLocalFile: Bool
        var allowedSegmentUrls: Set<String>
    }

    private let lock = NSLock()
    private let startupLock = NSLock()
    private let queue = DispatchQueue(label: "com.moviefinder.localproxy", qos: .userInitiated, attributes: .concurrent)
    private var listener: NWListener?
    private(set) var port: UInt16 = 0
    private var sessions: [String: StreamSession] = [:]
    private let maxSessions = 48
    private var sessionOrder: [String] = []

    private let urlSession: URLSession = {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.timeoutIntervalForRequest = 20
        cfg.timeoutIntervalForResource = 120
        cfg.httpShouldSetCookies = false
        return URLSession(configuration: cfg)
    }()

    private let streamingSession: URLSession = {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.timeoutIntervalForRequest = 30
        cfg.timeoutIntervalForResource = 3600
        cfg.httpShouldSetCookies = false
        return URLSession(configuration: cfg)
    }()

    private init() {}

    func ensureStarted() -> UInt16 {
        startupLock.lock()
        defer { startupLock.unlock() }
        lock.lock()
        if let l = listener, l.state == .ready, port > 0 {
            let p = port
            lock.unlock()
            return p
        }
        lock.unlock()

        let sem = DispatchSemaphore(value: 0)
        var boundPort: UInt16 = 0
        do {
            let params = NWParameters.tcp
            params.allowLocalEndpointReuse = true
            params.requiredLocalEndpoint = .hostPort(host: .ipv4(.loopback), port: .any)
            let l = try NWListener(using: params)
            l.newConnectionHandler = { [weak self] conn in
                self?.handleConnection(conn)
            }
            l.stateUpdateHandler = { [weak self, weak l] state in
                switch state {
                case .ready:
                    if let p = l?.port?.rawValue {
                        self?.lock.lock()
                        self?.port = p
                        self?.lock.unlock()
                        boundPort = p
                    }
                    sem.signal()
                case .failed, .cancelled:
                    sem.signal()
                default:
                    break
                }
            }
            lock.lock()
            listener?.cancel()
            listener = l
            lock.unlock()
            l.start(queue: queue)
            _ = sem.wait(timeout: .now() + 3.0)
        } catch {
            return 0
        }
        lock.lock()
        let p = port != 0 ? port : boundPort
        lock.unlock()
        return p
    }

    func registerStream(
        url: String,
        referer: String = "",
        cookie: String = "",
        contentType: String = "",
        subtitleAsSrt: Bool = false,
        subtitleOffsetMs: Int = 0
    ) -> String {
        let p = ensureStarted()
        let cleanUrl = Self.stripUrlFragment(url)
        let audioIdx = Self.parseFragmentIntParam(url, name: "mf_audio", fallback: -1)
        let audioName = Self.parseFragmentStringParam(url, name: "mf_audio_name")
        let fragUa = Self.parseFragmentStringParam(url, name: "mf_ua")
        let fragRef = Self.parseFragmentStringParam(url, name: "mf_ref")
        let effectiveRef = !referer.isEmpty ? referer : fragRef
        let effectiveUa = !fragUa.isEmpty ? fragUa : Self.defaultUserAgent
        let token = UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(16).lowercased()

        var origin = ""
        if let refUrl = URL(string: effectiveRef), let scheme = refUrl.scheme, let host = refUrl.host {
            origin = "\(scheme)://\(host)"
        }
        let isLocal = cleanUrl.hasPrefix("file://")
        let sess = StreamSession(
            token: String(token),
            targetUrl: cleanUrl,
            referer: effectiveRef,
            origin: origin,
            userAgent: effectiveUa,
            cookie: cookie,
            contentType: contentType,
            subtitleAsSrt: subtitleAsSrt,
            subtitleOffsetMs: subtitleOffsetMs,
            audioIdx: audioIdx,
            audioName: audioName,
            isLocalFile: isLocal,
            allowedSegmentUrls: []
        )
        lock.lock()
        sessions[sess.token] = sess
        sessionOrder.append(sess.token)
        while sessionOrder.count > maxSessions {
            let old = sessionOrder.removeFirst()
            sessions.removeValue(forKey: old)
        }
        lock.unlock()

        if p == 0 { return url }
        let extHint: String
        if subtitleAsSrt || cleanUrl.lowercased().contains(".vtt") || cleanUrl.lowercased().contains(".srt") {
            extHint = ".vtt"
        } else if cleanUrl.lowercased().contains(".m3u8") {
            extHint = ".m3u8"
        } else if cleanUrl.lowercased().contains(".mp4") {
            extHint = ".mp4"
        } else {
            extHint = ""
        }
        return "http://127.0.0.1:\(p)/s/\(sess.token)/stream\(extHint)"
    }

    private func handleConnection(_ conn: NWConnection) {
        conn.start(queue: queue)
        receiveHttpHeaders(conn: conn, buffer: Data())
    }

    private func receiveHttpHeaders(conn: NWConnection, buffer: Data) {
        conn.receive(minimumIncompleteLength: 1, maximumLength: 16384) { [weak self] data, _, isComplete, error in
            guard let self else { conn.cancel(); return }
            if let data, !data.isEmpty {
                var next = buffer
                next.append(data)
                if let sepRange = next.range(of: Data("\r\n\r\n".utf8)) {
                    let headerData = next[..<sepRange.lowerBound]
                    let headerStr = String(data: headerData, encoding: .utf8) ?? ""
                    self.dispatchHttpRequest(conn: conn, rawHeader: headerStr)
                    return
                }
                if next.count < 32768 && !isComplete {
                    self.receiveHttpHeaders(conn: conn, buffer: next)
                    return
                }
            }
            if error != nil || isComplete {
                conn.cancel()
            }
        }
    }

    private func dispatchHttpRequest(conn: NWConnection, rawHeader: String) {
        let lines = rawHeader.components(separatedBy: "\r\n")
        guard let reqLine = lines.first else {
            sendSimple(conn: conn, code: 400, reason: "Bad Request", body: Data())
            return
        }
        let parts = reqLine.split(separator: " ", omittingEmptySubsequences: true)
        guard parts.count >= 2 else {
            sendSimple(conn: conn, code: 400, reason: "Bad Request", body: Data())
            return
        }
        let method = String(parts[0]).uppercased()
        let fullPath = String(parts[1])
        var clientHeaders: [String: String] = [:]
        for line in lines.dropFirst() {
            if let idx = line.firstIndex(of: ":") {
                let k = line[..<idx].trimmingCharacters(in: .whitespaces).lowercased()
                let v = line[line.index(after: idx)...].trimmingCharacters(in: .whitespaces)
                clientHeaders[k] = v
            }
        }

        if method == "OPTIONS" {
            sendSimple(conn: conn, code: 204, reason: "No Content", body: Data())
            return
        }
        guard method == "GET" || method == "HEAD" else {
            sendSimple(conn: conn, code: 405, reason: "Method Not Allowed", body: Data())
            return
        }

        let token: String
        let targetUrl: String
        let isSegmentEndpoint: Bool

        if fullPath.hasPrefix("/p?") {
            let qs = String(fullPath.dropFirst(3))
            let params = Self.parseQueryParams(qs)
            guard let t = params["t"], let uB64 = params["u"],
                  let decoded = Self.decodeBase64Url(uB64),
                  decoded.hasPrefix("http://") || decoded.hasPrefix("https://") else {
                sendSimple(conn: conn, code: 400, reason: "Bad Request", body: Data())
                return
            }
            lock.lock()
            let sess = sessions[t]
            let allowed = sess?.allowedSegmentUrls.contains(decoded) ?? false
            lock.unlock()
            guard sess != nil, allowed else {
                sendSimple(conn: conn, code: 403, reason: "Forbidden", body: Data())
                return
            }
            token = t
            targetUrl = decoded
            isSegmentEndpoint = true
        } else if fullPath.hasPrefix("/s/") {
            let pathOnly = fullPath.split(separator: "?", maxSplits: 1).first.map(String.init) ?? fullPath
            let rest = String(pathOnly.dropFirst(3))
            let partsArr = rest.split(separator: "/", maxSplits: 1, omittingEmptySubsequences: false).map(String.init)
            token = partsArr.first ?? ""
            let relPathRaw = partsArr.count > 1 ? partsArr[1] : ""
            lock.lock()
            let sess = sessions[token]
            lock.unlock()
            guard let sess else {
                sendSimple(conn: conn, code: 404, reason: "Not Found", body: Data())
                return
            }
            if sess.isLocalFile && !relPathRaw.isEmpty && relPathRaw != "stream.m3u8" && relPathRaw != "stream.mp4" && relPathRaw != "stream.vtt" && relPathRaw != "stream" {
                let decodedRel = (relPathRaw.removingPercentEncoding ?? relPathRaw).replacingOccurrences(of: "\\", with: "/")
                if decodedRel.hasPrefix("/") || decodedRel.split(separator: "/").contains("..") {
                    sendSimple(conn: conn, code: 403, reason: "Forbidden", body: Data())
                    return
                }
                guard let baseFileUrl = URL(string: sess.targetUrl) else {
                    sendSimple(conn: conn, code: 404, reason: "Not Found", body: Data())
                    return
                }
                let baseDir = baseFileUrl.deletingLastPathComponent().standardizedFileURL
                let candidate = baseDir.appendingPathComponent(decodedRel).standardizedFileURL
                guard candidate.path.hasPrefix(baseDir.path + "/") else {
                    sendSimple(conn: conn, code: 403, reason: "Forbidden", body: Data())
                    return
                }
                serveLocalFile(conn: conn, method: method, fileUrlStr: candidate.absoluteString, clientHeaders: clientHeaders, session: sess)
                return
            }
            targetUrl = sess.targetUrl
            isSegmentEndpoint = false
        } else {
            sendSimple(conn: conn, code: 404, reason: "Not Found", body: Data())
            return
        }

        lock.lock()
        guard let session = sessions[token] else {
            lock.unlock()
            sendSimple(conn: conn, code: 404, reason: "Not Found", body: Data())
            return
        }
        lock.unlock()

        if session.isLocalFile && !isSegmentEndpoint {
            serveLocalFile(conn: conn, method: method, fileUrlStr: targetUrl, clientHeaders: clientHeaders, session: session)
            return
        }

        proxyUpstream(conn: conn, method: method, token: token, targetUrl: targetUrl, isSegment: isSegmentEndpoint, clientHeaders: clientHeaders, session: session)
    }

    private func serveLocalFile(
        conn: NWConnection,
        method: String,
        fileUrlStr: String,
        clientHeaders: [String: String],
        session: StreamSession
    ) {
        guard let fileUrl = URL(string: fileUrlStr), FileManager.default.fileExists(atPath: fileUrl.path) else {
            sendSimple(conn: conn, code: 404, reason: "Not Found", body: Data())
            return
        }
        let lower = fileUrl.path.lowercased()
        if lower.hasSuffix(".srt") || lower.hasSuffix(".vtt") {
            let raw = (try? String(contentsOf: fileUrl, encoding: .utf8)) ?? ""
            var vtt = Self.convertSrtToVtt(raw)
            if session.subtitleOffsetMs != 0 {
                vtt = Self.shiftVttTimestamps(vtt, offsetMs: session.subtitleOffsetMs)
            }
            let body = Data(vtt.utf8)
            sendResponse(conn: conn, code: 200, reason: "OK", headers: [
                "Content-Type": "text/vtt; charset=utf-8",
                "Content-Length": "\(body.count)"
            ], body: method == "HEAD" ? Data() : body)
            return
        }

        guard let attrs = try? FileManager.default.attributesOfItem(atPath: fileUrl.path),
              let totalSize = (attrs[.size] as? NSNumber)?.int64Value else {
            sendSimple(conn: conn, code: 500, reason: "Error", body: Data())
            return
        }
        let ct = Self.guessMimeType(fileUrlStr)
        var startByte: Int64 = 0
        var endByte: Int64 = max(0, totalSize - 1)
        var isPartial = false
        if let range = clientHeaders["range"], range.lowercased().hasPrefix("bytes=") {
            let spec = range.dropFirst(6).split(separator: ",", maxSplits: 1).first ?? ""
            let bounds = spec.split(separator: "-", omittingEmptySubsequences: false)
            if bounds.count == 2 {
                let sStr = String(bounds[0]).trimmingCharacters(in: .whitespaces)
                let eStr = String(bounds[1]).trimmingCharacters(in: .whitespaces)
                if let s = Int64(sStr) {
                    startByte = max(0, min(totalSize - 1, s))
                    if let e = Int64(eStr) {
                        endByte = max(startByte, min(totalSize - 1, e))
                    }
                    isPartial = true
                }
            }
        }
        let length = totalSize > 0 ? max(0, endByte - startByte + 1) : 0
        var hdrs: [String: String] = [
            "Content-Type": ct,
            "Accept-Ranges": "bytes",
            "Content-Length": "\(length)"
        ]
        if isPartial {
            hdrs["Content-Range"] = "bytes \(startByte)-\(endByte)/\(totalSize)"
        }
        let code = isPartial ? 206 : 200
        let reason = isPartial ? "Partial Content" : "OK"
        guard method != "HEAD" && length > 0 else {
            sendResponse(conn: conn, code: code, reason: reason, headers: hdrs, body: Data())
            return
        }
        let headerBytes = buildHeaderBytes(code: code, reason: reason, headers: hdrs)
        conn.send(content: headerBytes, completion: .contentProcessed { [weak self] err in
            guard err == nil, let self else { conn.cancel(); return }
            self.streamFileRange(conn: conn, fileUrl: fileUrl, offset: startByte, remaining: length)
        })
    }

    private func streamFileRange(conn: NWConnection, fileUrl: URL, offset: Int64, remaining: Int64) {
        guard let fh = try? FileHandle(forReadingFrom: fileUrl) else {
            conn.cancel()
            return
        }
        do {
            try fh.seek(toOffset: UInt64(offset))
        } catch {
            try? fh.close()
            conn.cancel()
            return
        }
        func sendNextChunk(left: Int64) {
            if left <= 0 {
                try? fh.close()
                conn.send(content: nil, isComplete: true, completion: .contentProcessed { _ in conn.cancel() })
                return
            }
            let chunkLen = Int(min(Int64(65536), left))
            let chunk = (try? fh.read(upToCount: chunkLen)) ?? Data()
            if chunk.isEmpty {
                try? fh.close()
                conn.cancel()
                return
            }
            conn.send(content: chunk, completion: .contentProcessed { err in
                if err != nil {
                    try? fh.close()
                    conn.cancel()
                } else {
                    sendNextChunk(left: left - Int64(chunk.count))
                }
            })
        }
        sendNextChunk(left: remaining)
    }

    private func proxyUpstream(
        conn: NWConnection,
        method: String,
        token: String,
        targetUrl: String,
        isSegment: Bool,
        clientHeaders: [String: String],
        session: StreamSession
    ) {
        let lowerTarget = targetUrl.lowercased()
        let isSub = (!isSegment && session.subtitleAsSrt) || lowerTarget.contains(".vtt") || lowerTarget.contains(".srt")
        let isHls = !isSub && (lowerTarget.contains(".m3u8") || (!isSegment && session.contentType.lowercased().contains("mpegurl")))

        guard let reqUrl = URL(string: targetUrl) else {
            sendSimple(conn: conn, code: 400, reason: "Bad URL", body: Data())
            return
        }
        var req = URLRequest(url: reqUrl, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20)
        req.httpMethod = (isSub || isHls) ? "GET" : method
        req.setValue(session.userAgent, forHTTPHeaderField: "User-Agent")
        if !session.referer.isEmpty {
            req.setValue(session.referer, forHTTPHeaderField: "Referer")
        }
        if !session.origin.isEmpty {
            req.setValue(session.origin, forHTTPHeaderField: "Origin")
        }
        if !session.cookie.isEmpty {
            req.setValue(session.cookie, forHTTPHeaderField: "Cookie")
        }
        if !isSub && !isHls, let range = clientHeaders["range"] {
            req.setValue(range, forHTTPHeaderField: "Range")
        }

        if !isSub && !isHls && method == "GET" {
            Task { [weak self] in
                guard let self else { conn.cancel(); return }
                var headersSent = false
                do {
                    let (bytes, response) = try await self.streamingSession.bytes(for: req)
                    guard let http = response as? HTTPURLResponse else {
                        self.sendSimple(conn: conn, code: 502, reason: "Upstream Error", body: Data())
                        return
                    }
                    let finalUrl = http.url?.absoluteString ?? targetUrl
                    let upCt = (http.value(forHTTPHeaderField: "Content-Type") ?? "").lowercased()
                    if upCt.contains("mpegurl") {
                        var data = Data()
                        for try await b in bytes { data.append(b); if data.count > 2_000_000 { break } }
                        var playlist = String(data: data, encoding: .utf8) ?? ""
                        if !isSegment && playlist.contains("#EXT-X-STREAM-INF") {
                            playlist = Self.filterHlsAudioTracks(playlist, preferredIndex: session.audioIdx, preferredName: session.audioName)
                        }
                        let rewritten = self.rewriteHlsPlaylist(playlist, baseUrl: finalUrl, token: token)
                        let body = Data(rewritten.utf8)
                        headersSent = true
                        self.sendResponse(conn: conn, code: http.statusCode, reason: "OK", headers: [
                            "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8",
                            "Content-Length": "\(body.count)"
                        ], body: body)
                        return
                    }
                    var ct = http.value(forHTTPHeaderField: "Content-Type") ?? ""
                    if ct.isEmpty || ct.lowercased().contains("octet-stream") {
                        ct = Self.guessMimeType(finalUrl)
                    }
                    var hdr = "HTTP/1.1 \(http.statusCode) \(HTTPURLResponse.localizedString(forStatusCode: http.statusCode))\r\n"
                    hdr += "Content-Type: \(ct)\r\n"
                    hdr += "Accept-Ranges: bytes\r\n"
                    if http.expectedContentLength > 0 {
                        hdr += "Content-Length: \(http.expectedContentLength)\r\n"
                    }
                    if let cr = http.value(forHTTPHeaderField: "Content-Range") {
                        hdr += "Content-Range: \(cr)\r\n"
                    }
                    hdr += "Connection: close\r\n\r\n"
                    headersSent = true
                    try await Self.sendDataAsync(conn: conn, content: Data(hdr.utf8), isComplete: false)
                    var buf = Data()
                    buf.reserveCapacity(65536)
                    for try await b in bytes {
                        buf.append(b)
                        if buf.count >= 65536 {
                            let chunk = buf
                            buf.removeAll(keepingCapacity: true)
                            try await Self.sendDataAsync(conn: conn, content: chunk, isComplete: false)
                        }
                    }
                    if !buf.isEmpty {
                        try await Self.sendDataAsync(conn: conn, content: buf, isComplete: true)
                    } else {
                        try await Self.sendDataAsync(conn: conn, content: nil, isComplete: true)
                    }
                    conn.cancel()
                } catch {
                    if headersSent {
                        conn.cancel()
                    } else {
                        self.sendSimple(conn: conn, code: 502, reason: "Upstream Error", body: Data())
                    }
                }
            }
            return
        }

        urlSession.dataTask(with: req) { [weak self] data, response, error in
            guard let self else { conn.cancel(); return }
            guard let http = response as? HTTPURLResponse, error == nil else {
                self.sendSimple(conn: conn, code: 502, reason: "Upstream Error", body: Data())
                return
            }
            let rawData = data ?? Data()
            let finalUrl = http.url?.absoluteString ?? targetUrl
            let upCt = (http.value(forHTTPHeaderField: "Content-Type") ?? "").lowercased()
            let actuallyHls = isHls || upCt.contains("mpegurl")

            if actuallyHls {
                var playlist = String(data: rawData, encoding: .utf8) ?? ""
                if !isSegment && playlist.contains("#EXT-X-STREAM-INF") {
                    playlist = Self.filterHlsAudioTracks(playlist, preferredIndex: session.audioIdx, preferredName: session.audioName)
                }
                let rewritten = self.rewriteHlsPlaylist(playlist, baseUrl: finalUrl, token: token)
                let body = Data(rewritten.utf8)
                self.sendResponse(conn: conn, code: http.statusCode, reason: "OK", headers: [
                    "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8",
                    "Content-Length": "\(body.count)"
                ], body: method == "HEAD" ? Data() : body)
                return
            }

            if isSub {
                let rawSub = String(data: rawData, encoding: .utf8) ?? ""
                var vtt = Self.convertSrtToVtt(rawSub)
                if session.subtitleOffsetMs != 0 {
                    vtt = Self.shiftVttTimestamps(vtt, offsetMs: session.subtitleOffsetMs)
                }
                let body = Data(vtt.utf8)
                self.sendResponse(conn: conn, code: http.statusCode, reason: "OK", headers: [
                    "Content-Type": "text/vtt; charset=utf-8",
                    "Content-Length": "\(body.count)"
                ], body: method == "HEAD" ? Data() : body)
                return
            }

            var ct = http.value(forHTTPHeaderField: "Content-Type") ?? ""
            if ct.isEmpty || ct.lowercased().contains("octet-stream") {
                ct = Self.guessMimeType(finalUrl)
            }
            var hdrs: [String: String] = [
                "Content-Type": ct,
                "Accept-Ranges": "bytes",
                "Content-Length": "\(rawData.count)"
            ]
            if let cr = http.value(forHTTPHeaderField: "Content-Range") {
                hdrs["Content-Range"] = cr
            }
            self.sendResponse(
                conn: conn,
                code: http.statusCode,
                reason: HTTPURLResponse.localizedString(forStatusCode: http.statusCode),
                headers: hdrs,
                body: method == "HEAD" ? Data() : rawData
            )
        }.resume()
    }

    private func rewriteHlsPlaylist(_ playlist: String, baseUrl: String, token: String) -> String {
        let p = ensureStarted()
        let prefix = "http://127.0.0.1:\(p)/p?t=\(token)&u="
        var newlyAllowed: [String] = []
        let uriPattern = try? NSRegularExpression(pattern: "URI=\"([^\"]+)\"")

        let lines = playlist.components(separatedBy: .newlines)
        var outLines: [String] = []
        outLines.reserveCapacity(lines.count)

        for rawLine in lines {
            let trimmed = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.isEmpty {
                outLines.append("")
                continue
            }
            if trimmed.hasPrefix("#") {
                if let uriPattern, trimmed.contains("URI=\"") {
                    let ns = rawLine as NSString
                    var replaced = rawLine
                    let matches = uriPattern.matches(in: rawLine, range: NSRange(location: 0, length: ns.length))
                    for m in matches.reversed() {
                        let inner = ns.substring(with: m.range(at: 1))
                        let abs = StreamDetector.resolveUrl(baseUrl: baseUrl, relative: inner)
                        newlyAllowed.append(abs)
                        let proxied = "URI=\"" + prefix + Self.encodeBase64Url(abs) + "\""
                        if let r = Range(m.range, in: replaced) {
                            replaced.replaceSubrange(r, with: proxied)
                        }
                    }
                    outLines.append(replaced)
                } else {
                    outLines.append(rawLine)
                }
                continue
            }
            let abs = StreamDetector.resolveUrl(baseUrl: baseUrl, relative: trimmed)
            newlyAllowed.append(abs)
            outLines.append(prefix + Self.encodeBase64Url(abs))
        }

        if !newlyAllowed.isEmpty {
            lock.lock()
            if var sess = sessions[token] {
                for u in newlyAllowed { sess.allowedSegmentUrls.insert(u) }
                sessions[token] = sess
            }
            lock.unlock()
        }
        return outLines.joined(separator: "\n") + "\n"
    }

    static func filterHlsAudioTracks(_ playlist: String, preferredIndex: Int, preferredName: String) -> String {
        if preferredIndex < 0 && preferredName.isEmpty { return playlist }
        let lines = playlist.components(separatedBy: .newlines)
        var groupTracks: [String: [(lineIndex: Int, line: String, name: String)]] = [:]
        var groupOrder: [String] = []

        for (idx, line) in lines.enumerated() {
            let t = line.trimmingCharacters(in: .whitespaces)
            if t.hasPrefix("#EXT-X-MEDIA:") && t.contains("TYPE=AUDIO") {
                let gid = extractAttr(t, attr: "GROUP-ID")
                let name = extractAttr(t, attr: "NAME")
                if groupTracks[gid] == nil {
                    groupTracks[gid] = []
                    groupOrder.append(gid)
                }
                groupTracks[gid]?.append((idx, line, name))
            }
        }
        if groupOrder.isEmpty { return playlist }

        var dropLines: Set<Int> = []
        var forceDefaultLines: Set<Int> = []
        let targetNameLow = preferredName.trimmingCharacters(in: .whitespaces).lowercased()

        for gid in groupOrder {
            guard let tracks = groupTracks[gid], tracks.count > 1 else { continue }
            var chosen: (lineIndex: Int, line: String, name: String)?
            if !targetNameLow.isEmpty {
                chosen = tracks.first(where: { $0.name.trimmingCharacters(in: .whitespaces).lowercased() == targetNameLow })
                    ?? tracks.first(where: {
                        let nLow = $0.name.lowercased()
                        return nLow.contains(targetNameLow) || targetNameLow.contains(nLow)
                    })
            }
            if chosen == nil && preferredIndex >= 0 && preferredIndex < tracks.count {
                chosen = tracks[preferredIndex]
            }
            guard let win = chosen else { continue }
            forceDefaultLines.insert(win.lineIndex)
            for t in tracks where t.lineIndex != win.lineIndex {
                dropLines.insert(t.lineIndex)
            }
        }

        var result: [String] = []
        for (idx, line) in lines.enumerated() {
            if dropLines.contains(idx) { continue }
            if forceDefaultLines.contains(idx) {
                var updated = line
                    .replacingOccurrences(of: "DEFAULT=NO", with: "DEFAULT=YES")
                    .replacingOccurrences(of: "AUTOSELECT=NO", with: "AUTOSELECT=YES")
                if !updated.contains("DEFAULT=") { updated += ",DEFAULT=YES" }
                if !updated.contains("AUTOSELECT=") { updated += ",AUTOSELECT=YES" }
                result.append(updated)
            } else {
                result.append(line)
            }
        }
        return result.joined(separator: "\n")
    }

    private static func extractAttr(_ line: String, attr: String) -> String {
        guard let r = line.range(of: "\(attr)=\"") else { return "" }
        let rest = line[r.upperBound...]
        guard let end = rest.firstIndex(of: "\"") else { return "" }
        return String(rest[..<end])
    }

    private func sendSimple(conn: NWConnection, code: Int, reason: String, body: Data) {
        sendResponse(conn: conn, code: code, reason: reason, headers: ["Content-Length": "\(body.count)"], body: body)
    }

    private func buildHeaderBytes(code: Int, reason: String, headers: [String: String]) -> Data {
        var str = "HTTP/1.1 \(code) \(reason)\r\n"
        str += "Access-Control-Allow-Origin: *\r\n"
        str += "Connection: close\r\n"
        for (k, v) in headers {
            let cleanV = v.replacingOccurrences(of: "\r", with: " ").replacingOccurrences(of: "\n", with: " ")
            str += "\(k): \(cleanV)\r\n"
        }
        str += "\r\n"
        return Data(str.utf8)
    }

    private func sendResponse(conn: NWConnection, code: Int, reason: String, headers: [String: String], body: Data) {
        var data = buildHeaderBytes(code: code, reason: reason, headers: headers)
        if !body.isEmpty { data.append(body) }
        conn.send(content: data, isComplete: true, completion: .contentProcessed { _ in
            conn.cancel()
        })
    }

    static func stripUrlFragment(_ url: String) -> String {
        guard let idx = url.firstIndex(of: "#") else { return url }
        return String(url[..<idx])
    }

    static func parseFragmentIntParam(_ url: String, name: String, fallback: Int) -> Int {
        let raw = parseFragmentStringParam(url, name: name)
        return Int(raw) ?? fallback
    }

    static func parseFragmentStringParam(_ url: String, name: String) -> String {
        guard let hash = url.firstIndex(of: "#") else { return "" }
        let frag = String(url[url.index(after: hash)...])
        for pair in frag.split(separator: "&") {
            let kv = pair.split(separator: "=", maxSplits: 1)
            if kv.count == 2 && String(kv[0]) == name {
                return String(kv[1]).removingPercentEncoding ?? String(kv[1])
            }
        }
        return ""
    }

    static func guessMimeType(_ url: String) -> String {
        let low = stripUrlFragment(url).lowercased()
        if low.contains(".m3u8") { return "application/vnd.apple.mpegurl" }
        if low.contains(".mpd") { return "application/dash+xml" }
        if low.contains(".ts") { return "video/mp2t" }
        if low.contains(".vtt") { return "text/vtt; charset=utf-8" }
        if low.contains(".srt") { return "text/plain; charset=utf-8" }
        return "video/mp4"
    }

    static func convertSrtToVtt(_ raw: String) -> String {
        let normalized = raw.replacingOccurrences(of: "\u{FEFF}", with: "")
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
        if normalized.trimmingCharacters(in: .whitespacesAndNewlines).hasPrefix("WEBVTT") {
            return normalized
        }
        let re = try? NSRegularExpression(pattern: "(\\d{1,2}:\\d{2}:\\d{2}),(\\d{3})\\s*-->\\s*(\\d{1,2}:\\d{2}:\\d{2}),(\\d{3})")
        let rawLines = normalized.components(separatedBy: "\n")
        var lines: [String] = ["WEBVTT", ""]
        for i in 0..<rawLines.count {
            let line = rawLines[i]
            let t = line.trimmingCharacters(in: .whitespaces)
            let nextIsTimestamp = (i + 1 < rawLines.count) && rawLines[i + 1].contains("-->")
            if !t.isEmpty && t.allSatisfy({ $0.isNumber }) && nextIsTimestamp {
                continue
            }
            if let re {
                let range = NSRange(location: 0, length: (line as NSString).length)
                let fixed = re.stringByReplacingMatches(in: line, range: range, withTemplate: "$1.$2 --> $3.$4")
                lines.append(fixed)
            } else {
                lines.append(line)
            }
        }
        return lines.joined(separator: "\n")
    }

    static func shiftVttTimestamps(_ vtt: String, offsetMs: Int) -> String {
        if offsetMs == 0 { return vtt }
        guard let re = try? NSRegularExpression(pattern: "(?:(\\d{1,2}):)?(\\d{2}):(\\d{2})\\.(\\d{3})") else { return vtt }
        let ns = vtt as NSString
        var out = vtt
        let matches = re.matches(in: vtt, range: NSRange(location: 0, length: ns.length))
        for m in matches.reversed() {
            let h = m.range(at: 1).location != NSNotFound ? (Int(ns.substring(with: m.range(at: 1))) ?? 0) : 0
            let min = Int(ns.substring(with: m.range(at: 2))) ?? 0
            let sec = Int(ns.substring(with: m.range(at: 3))) ?? 0
            let ms = Int(ns.substring(with: m.range(at: 4))) ?? 0
            let total = max(0, ((h * 3600 + min * 60 + sec) * 1000 + ms) + offsetMs)
            let nh = total / 3_600_000
            let nm = (total % 3_600_000) / 60_000
            let nsec = (total % 60_000) / 1000
            let nms = total % 1000
            let rep = String(format: "%02d:%02d:%02d.%03d", nh, nm, nsec, nms)
            if let r = Range(m.range, in: out) {
                out.replaceSubrange(r, with: rep)
            }
        }
        return out
    }

    private static func encodeBase64Url(_ s: String) -> String {
        return Data(s.utf8).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    private static func decodeBase64Url(_ s: String) -> String? {
        var b64 = s.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while b64.count % 4 != 0 { b64 += "=" }
        guard let d = Data(base64Encoded: b64) else { return nil }
        return String(data: d, encoding: .utf8)
    }

    private static func sendDataAsync(conn: NWConnection, content: Data?, isComplete: Bool) async throws {
        try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
            conn.send(content: content, isComplete: isComplete, completion: .contentProcessed { err in
                if let err {
                    cont.resume(throwing: err)
                } else {
                    cont.resume(returning: ())
                }
            })
        }
    }

    private static func parseQueryParams(_ query: String) -> [String: String] {
        var out: [String: String] = [:]
        for pair in query.split(separator: "&") {
            let kv = pair.split(separator: "=", maxSplits: 1)
            if kv.count == 2 {
                out[String(kv[0])] = String(kv[1]).removingPercentEncoding ?? String(kv[1])
            }
        }
        return out
    }
}
