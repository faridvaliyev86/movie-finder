import Foundation

enum KinoGoClient {
    static let baseHost = "https://lv.kinogo.ec"
    static let embedImdbBases = [
        "https://api.datavex.ws/embed/imdb/",
        "https://api.kinogram.best/embed/imdb/",
        "https://api.embr.ws/embed/imdb/",
        "https://api.stiven-king.com/embed/imdb/",
        "https://api.delivembd.ws/embed/imdb/"
    ]
    static let streamReferer = "https://api.datavex.ws/"

    struct SearchHit {
        let url: String
        let title: String
        let year: Int
        let isSeries: Bool
    }

    private static let session: URLSession = {
        let cfg = URLSessionConfiguration.default
        cfg.timeoutIntervalForRequest = 14
        cfg.timeoutIntervalForResource = 20
        return URLSession(configuration: cfg)
    }()

    private static var cachedLoginHash = ""
    private static var cachedSkin = ""
    private static var cachedHashAtMs: Int64 = 0

    static func resolveAndLoad(imdbId: String, title: String, year: Int, isSeries: Bool) async -> String {
        let cleanId = imdbId.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let notFound = "{\"found\":false}"

        if !cleanId.isEmpty && cleanId.hasPrefix("tt") {
            let digits = String(cleanId.dropFirst(2))
            for base in embedImdbBases {
                if !digits.isEmpty, let res = await fetchAndParseEmbed(base + digits, referer: baseHost + "/") {
                    return res
                }
                if let res = await fetchAndParseEmbed(base + cleanId, referer: baseHost + "/") {
                    return res
                }
            }
        }

        let q = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return notFound }
        await ensureSearchHash()
        guard !cachedLoginHash.isEmpty else { return notFound }
        let queries = year > 1900 ? [q, "\(q) \(year)"] : [q]
        var best: SearchHit?
        for (idx, qry) in queries.enumerated() {
            let body = "method=search"
                + "&query=" + formEncode(qry)
                + "&story=" + formEncode(qry)
                + "&user_hash=" + formEncode(cachedLoginHash)
                + "&skin=" + formEncode(cachedSkin)
            guard let rawJson = await httpPostForm(
                urlStr: "\(baseHost)/engine/ajax/controller.php?mod=lightsearch",
                formBody: body,
                referer: "\(baseHost)/"
            ) else { continue }
            var html = rawJson
            if let d = rawJson.data(using: .utf8),
               let obj = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any],
               let inner = obj["html"] as? String {
                html = inner
            }
            let hits = parseLightsearchHtml(html)
            if let hit = pickBestHit(hits: hits, queryTitle: q, year: year, isSeries: isSeries, queryHasYear: idx > 0) {
                best = hit
                break
            }
        }
        guard let best else {
            return notFound
        }
        guard let pageHtml = await httpGet(urlStr: best.url, referer: "\(baseHost)/") else {
            return notFound
        }
        let embedUrl = extractDatavexEmbedUrl(pageHtml)
        guard !embedUrl.isEmpty else { return notFound }
        return await fetchAndParseEmbed(embedUrl, referer: best.url) ?? notFound
    }

    private static func ensureSearchHash() async {
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        if !cachedLoginHash.isEmpty && (now - cachedHashAtMs) < 20 * 60_000 {
            return
        }
        guard let home = await httpGet(urlStr: "\(baseHost)/", referer: "\(baseHost)/") else { return }
        if let hm = try? NSRegularExpression(pattern: "dle_login_hash\\s*=\\s*'([^']+)'") {
            let ns = home as NSString
            if let m = hm.firstMatch(in: home, range: NSRange(location: 0, length: ns.length)) {
                cachedLoginHash = ns.substring(with: m.range(at: 1))
                cachedHashAtMs = now
            }
        }
        if let sm = try? NSRegularExpression(pattern: "dle_skin\\s*=\\s*'([^']+)'") {
            let ns = home as NSString
            if let m = sm.firstMatch(in: home, range: NSRange(location: 0, length: ns.length)) {
                cachedSkin = ns.substring(with: m.range(at: 1))
            }
        }
    }

    private static func formEncode(_ s: String) -> String {
        var allowed = CharacterSet.urlQueryAllowed
        allowed.remove(charactersIn: "&=+?#;")
        return s.addingPercentEncoding(withAllowedCharacters: allowed) ?? s
    }

    private static func fetchAndParseEmbed(_ embedUrl: String, referer: String) async -> String? {
        guard let html = await httpGet(urlStr: embedUrl, referer: referer) else { return nil }
        guard let dict = parseEmbedHtml(html, embedUrl: embedUrl) else { return nil }
        guard let data = try? JSONSerialization.data(withJSONObject: dict),
              let str = String(data: data, encoding: .utf8) else { return nil }
        return str
    }

    static func parseLightsearchHtml(_ html: String) -> [SearchHit] {
        guard !html.isEmpty,
              let itemRe = try? NSRegularExpression(pattern: "<a\\s+href=\"([^\"]+)\"[^>]*class=\"[^\"]*lightsearch__item[^\"]*\"[^>]*>(.*?)</a>", options: [.dotMatchesLineSeparators, .caseInsensitive]),
              let titleRe = try? NSRegularExpression(pattern: "lightsearch__itemTitle[^>]*>(.*?)</div>", options: [.dotMatchesLineSeparators, .caseInsensitive]),
              let yearRe = try? NSRegularExpression(pattern: "\\((19\\d{2}|20\\d{2})(?:\\s*-|\\))") else {
            return []
        }
        let ns = html as NSString
        var out: [SearchHit] = []
        for m in itemRe.matches(in: html, range: NSRange(location: 0, length: ns.length)) {
            var href = ns.substring(with: m.range(at: 1)).trimmingCharacters(in: .whitespacesAndNewlines)
            if href.hasPrefix("/") { href = baseHost + href }
            if href.isEmpty { continue }
            let body = ns.substring(with: m.range(at: 2))
            var title = ""
            let bodyNs = body as NSString
            if let tm = titleRe.firstMatch(in: body, range: NSRange(location: 0, length: bodyNs.length)) {
                title = bodyNs.substring(with: tm.range(at: 1))
                    .replacingOccurrences(of: "<[^>]+>", with: " ", options: .regularExpression)
                    .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
                    .trimmingCharacters(in: .whitespacesAndNewlines)
            }
            var yr = 0
            let tNs = title as NSString
            if let ym = yearRe.firstMatch(in: title, range: NSRange(location: 0, length: tNs.length)) {
                yr = Int(tNs.substring(with: ym.range(at: 1))) ?? 0
            }
            let lower = (title + " " + href).lowercased()
            let isSer = lower.contains("сезон") || lower.contains("сериал") || lower.contains("-serial")
            out.append(SearchHit(url: href, title: title, year: yr, isSeries: isSer))
        }
        return out
    }

    static func pickBestHit(hits: [SearchHit], queryTitle: String, year: Int, isSeries: Bool, queryHasYear: Bool = false) -> SearchHit? {
        guard !hits.isEmpty else { return nil }
        let normQ = normalizeTitle(queryTitle)
        let phonQ = phoneticNorm(queryTitle)
        var best: SearchHit?
        var bestScore = Int.min
        for (i, h) in hits.enumerated() {
            if year > 1900 && h.year > 1900 && abs(h.year - year) > 1 { continue }
            if h.isSeries != isSeries { continue }

            let titleScore = scoreTitleOrSlug(normQ: normQ, phonQ: phonQ, hitTitle: h.title, hitUrl: h.url)
            if queryHasYear && !normQ.isEmpty && titleScore <= 0 { continue }

            var score = max(0, 20 - i * 3)
            score += titleScore
            if year > 1900 && h.year > 1900 {
                score += (h.year == year) ? 50 : 20
            }
            score += 25
            if score > bestScore {
                bestScore = score
                best = h
            }
        }
        return best
    }

    private static func scoreTitleOrSlug(normQ: String, phonQ: String, hitTitle: String, hitUrl: String) -> Int {
        let slug = extractUrlSlugText(hitUrl)
        return max(
            scoreNormalizedTitle(normQ: normQ, normH: normalizeTitle(hitTitle)),
            scoreNormalizedTitle(normQ: normQ, normH: normalizeTitle(slug)),
            scoreNormalizedTitle(normQ: phonQ, normH: phoneticNorm(hitTitle)),
            scoreNormalizedTitle(normQ: phonQ, normH: phoneticNorm(slug))
        )
    }

    private static func scoreNormalizedTitle(normQ: String, normH: String) -> Int {
        guard !normQ.isEmpty, !normH.isEmpty else { return 0 }
        if normH == normQ { return 45 }
        if normH.contains(normQ) || (normH.count >= 4 && normQ.contains(normH)) { return 25 }
        let qTokens = normQ.split(separator: " ").map(String.init).filter { $0.count >= 2 }
        let hTokens = normH.split(separator: " ").map(String.init)
        guard !qTokens.isEmpty else { return 0 }
        var matched = 0
        for qt in qTokens {
            if hTokens.contains(where: { ht in
                ht == qt || (qt.count >= 4 && ht.count >= 4 && ht.hasPrefix(qt.prefix(4)))
            }) {
                matched += 1
            }
        }
        guard matched > 0 else { return 0 }
        return max(10, (matched * 20) / qTokens.count)
    }

    private static func extractUrlSlugText(_ url: String) -> String {
        var path = url.replacingOccurrences(of: "^https?://[^/]+", with: "", options: .regularExpression)
        if let qIdx = path.firstIndex(of: "?") { path = String(path[..<qIdx]) }
        let seg = path.split(separator: "/").last.map(String.init) ?? path
        return seg
            .replacingOccurrences(of: "\\.html?$", with: "", options: .regularExpression)
            .replacingOccurrences(of: "^\\d+-", with: "", options: .regularExpression)
            .replacingOccurrences(of: "-latest$", with: "", options: .regularExpression)
            .replacingOccurrences(of: "-(?:19|20)\\d{2}$", with: "", options: .regularExpression)
            .replacingOccurrences(of: "-", with: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func transliterateRuToLat(_ s: String) -> String {
        let map: [Character: String] = [
            "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "е": "e", "ё": "e",
            "ж": "zh", "з": "z", "и": "i", "й": "y", "к": "k", "л": "l", "м": "m",
            "н": "n", "о": "o", "п": "p", "р": "r", "с": "s", "т": "t", "у": "u",
            "ф": "f", "х": "kh", "ц": "ts", "ч": "ch", "ш": "sh", "щ": "shch",
            "ъ": "", "ы": "y", "ь": "", "э": "e", "ю": "yu", "я": "ya"
        ]
        var out = ""
        out.reserveCapacity(s.count * 2)
        for ch in s.lowercased() {
            out += map[ch] ?? String(ch)
        }
        return out
    }

    private static func phoneticNorm(_ s: String) -> String {
        return transliterateRuToLat(s)
            .replacingOccurrences(of: "\\([^)]*\\)", with: " ", options: .regularExpression)
            .replacingOccurrences(of: "ph", with: "f")
            .replacingOccurrences(of: "shch|sch", with: "sh", options: .regularExpression)
            .replacingOccurrences(of: "kh", with: "h")
            .replacingOccurrences(of: "qu", with: "kv")
            .replacingOccurrences(of: "w", with: "v")
            .replacingOccurrences(of: "x", with: "ks")
            .replacingOccurrences(of: "c(?=[eiy])", with: "s", options: .regularExpression)
            .replacingOccurrences(of: "ck|c", with: "k", options: .regularExpression)
            .replacingOccurrences(of: "ea|ee|ie|y", with: "i", options: .regularExpression)
            .replacingOccurrences(of: "oo|ou", with: "u", options: .regularExpression)
            .replacingOccurrences(of: "([a-z])\\1+", with: "$1", options: .regularExpression)
            .replacingOccurrences(of: "[^a-z0-9]+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func normalizeTitle(_ s: String) -> String {
        return s.lowercased()
            .replacingOccurrences(of: "\\([^)]*\\)", with: " ", options: .regularExpression)
            .replacingOccurrences(of: "[^a-z0-9\\u0400-\\u04ff]+", with: " ", options: .regularExpression)
            .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    static func extractDatavexEmbedUrl(_ html: String) -> String {
        guard let re = try? NSRegularExpression(pattern: "https://api\\.(?:datavex\\.ws|stiven-king\\.com|delivembd\\.ws)/embed/[^\"'\\s<>]+", options: .caseInsensitive) else { return "" }
        let ns = html as NSString
        guard let m = re.firstMatch(in: html, range: NSRange(location: 0, length: ns.length)) else { return "" }
        return ns.substring(with: m.range).replacingOccurrences(of: "&amp;", with: "&")
    }

    static func parseEmbedHtml(_ html: String, embedUrl: String) -> [String: Any]? {
        guard let mpRange = html.range(of: "makePlayer(") else { return nil }
        let block = String(html[mpRange.lowerBound...])
        if block.range(of: "\\bblocked\\s*:\\s*true\\b", options: .regularExpression) != nil {
            return nil
        }
        let parsedQualities = parseQualityByWidth(block)
        let maxQuality = parsedQualities.first ?? 0

        if let seasonsStr = extractJsonContainerAfter(block, marker: "seasons:", openChar: "[", closeChar: "]"),
           let seasonsArr = parseJsObjectLoose(seasonsStr) as? [[String: Any]],
           !seasonsArr.isEmpty {
            let sortedSeasons = seasonsArr.sorted { a, b in
                let na = Int(String(describing: a["season"] ?? "0")) ?? 0
                let nb = Int(String(describing: b["season"] ?? "0")) ?? 0
                if na != nb { return na < nb }
                return String(describing: a["season"] ?? "") < String(describing: b["season"] ?? "")
            }
            var outSeasons: [[String: Any]] = []
            for s in sortedSeasons {
                let sNum = String(describing: s["season"] ?? "1")
                let eps = (s["episodes"] as? [[String: Any]]) ?? []
                let sortedEps = eps.sorted { a, b in
                    let na = Int(String(describing: a["episode"] ?? "0")) ?? 0
                    let nb = Int(String(describing: b["episode"] ?? "0")) ?? 0
                    if na != nb { return na < nb }
                    return String(describing: a["episode"] ?? "") < String(describing: b["episode"] ?? "")
                }
                var outEps: [[String: Any]] = []
                for ep in sortedEps {
                    let hls = (ep["hls"] as? String) ?? ""
                    let dash = (ep["dash"] as? String) ?? ""
                    if hls.isEmpty && dash.isEmpty { continue }
                    let audioNames = ((ep["audio"] as? [String: Any])?["names"] as? [String]) ?? []
                    let cc = (ep["cc"] as? [[String: Any]]) ?? []
                    outEps.append([
                        "episode": String(describing: ep["episode"] ?? "1"),
                        "title": (ep["title"] as? String) ?? "",
                        "dash": dash,
                        "hls": hls,
                        "audioNames": audioNames,
                        "cc": cc
                    ])
                }
                if !outEps.isEmpty {
                    outSeasons.append(["season": sNum, "episodes": outEps])
                }
            }
            if !outSeasons.isEmpty {
                return [
                    "found": true,
                    "provider": "kinogo",
                    "isSeries": true,
                    "title": matchJsString(field: "title", in: block),
                    "pageUrl": embedUrl,
                    "referer": streamReferer,
                    "qualities": parsedQualities,
                    "maxQuality": maxQuality,
                    "seasons": outSeasons
                ]
            }
        }

        let srcBlock: String
        if let srcRange = block.range(of: "source:") {
            srcBlock = String(block[srcRange.lowerBound...])
        } else {
            srcBlock = block
        }
        let hls = matchJsString(field: "hls", in: srcBlock)
        let dash = matchJsString(field: "dash", in: srcBlock)
        if hls.isEmpty && dash.isEmpty { return nil }

        var audioNames: [String] = []
        if let audioStr = extractJsonContainerAfter(srcBlock, marker: "audio:", openChar: "{", closeChar: "}"),
           let obj = parseJsObjectLoose(audioStr) as? [String: Any],
           let names = obj["names"] as? [String] {
            audioNames = names
        }
        var cc: [[String: Any]] = []
        if let ccStr = extractJsonContainerAfter(srcBlock, marker: "cc:", openChar: "[", closeChar: "]"),
           let arr = parseJsObjectLoose(ccStr) as? [[String: Any]] {
            cc = arr
        }
        return [
            "found": true,
            "provider": "kinogo",
            "isSeries": false,
            "title": matchJsString(field: "title", in: block),
            "pageUrl": embedUrl,
            "referer": streamReferer,
            "dash": dash,
            "hls": hls,
            "audioNames": audioNames,
            "cc": cc,
            "qualities": parsedQualities,
            "maxQuality": maxQuality,
            "isCamrip": isAllCamripAudio(audioNames)
        ]
    }

    private static func quoteUnquotedObjectKeys(_ raw: String) -> String {
        let chars = Array(raw)
        var out = ""
        out.reserveCapacity(chars.count + 32)
        var i = 0
        var inStr = false
        var strQuote: Character = "\""
        var escaped = false
        var expectKey = false
        while i < chars.count {
            let ch = chars[i]
            if inStr {
                out.append(ch)
                if escaped {
                    escaped = false
                } else if ch == "\\" {
                    escaped = true
                } else if ch == strQuote {
                    inStr = false
                    expectKey = false
                }
                i += 1
                continue
            }
            if ch == "\"" || ch == "'" {
                inStr = true
                strQuote = ch
                out.append(ch)
                i += 1
                continue
            }
            if ch == "{" || ch == "," {
                expectKey = true
                out.append(ch)
                i += 1
                continue
            }
            if expectKey && ch.isWhitespace {
                out.append(ch)
                i += 1
                continue
            }
            if expectKey && (ch.isLetter || ch == "_" || ch == "$") {
                var j = i + 1
                while j < chars.count && (chars[j].isLetter || chars[j].isNumber || chars[j] == "_" || chars[j] == "$") {
                    j += 1
                }
                var k = j
                while k < chars.count && chars[k].isWhitespace {
                    k += 1
                }
                if k < chars.count && chars[k] == ":" {
                    out.append("\"")
                    out.append(contentsOf: chars[i..<j])
                    out.append("\"")
                    i = j
                    expectKey = false
                    continue
                }
                expectKey = false
            } else if !ch.isWhitespace {
                expectKey = false
            }
            out.append(ch)
            i += 1
        }
        return out
    }

    static func parseJsObjectLoose(_ raw: String) -> Any? {
        if let data = raw.data(using: .utf8), let obj = try? JSONSerialization.jsonObject(with: data) {
            return obj
        }
        let fixed = quoteUnquotedObjectKeys(raw)
        guard let d2 = fixed.data(using: .utf8) else { return nil }
        return try? JSONSerialization.jsonObject(with: d2)
    }

    private static func parseQualityByWidth(_ block: String) -> [Int] {
        guard let qStr = extractJsonContainerAfter(block, marker: "qualityByWidth:", openChar: "{", closeChar: "}"),
              let obj = parseJsObjectLoose(qStr) as? [String: Any] else {
            return []
        }
        var set = Set<Int>()
        for val in obj.values {
            let n = (val as? Int) ?? Int(String(describing: val)) ?? 0
            if n >= 240 && n <= 2160 { set.insert(n) }
        }
        let sorted = Array(set).sorted(by: >)
        if (sorted.first ?? 0) < 720 { return [] }
        return sorted
    }

    private static func isAllCamripAudio(_ names: [String]) -> Bool {
        let real = names.map { $0.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
            .filter { !$0.isEmpty && $0 != "delete" }
        guard !real.isEmpty else { return false }
        for n in real {
            let cam = n.contains("camrip") || n.contains("hdcam") || n.contains("hdts")
                || n.contains("telesync") || n.contains("экранк")
                || n.contains("телесинк") || n.contains("dragon money")
                || n.range(of: "\\bts\\b", options: .regularExpression) != nil
            if !cam { return false }
        }
        return true
    }

    private static func matchJsString(field: String, in text: String) -> String {
        guard let re = try? NSRegularExpression(pattern: "\\b\(field)\\s*:\\s*\"((?:\\\\.|[^\"\\\\])*)\"") else { return "" }
        let ns = text as NSString
        guard let m = re.firstMatch(in: text, range: NSRange(location: 0, length: ns.length)) else { return "" }
        let raw = ns.substring(with: m.range(at: 1))
        if let data = "[\"\(raw)\"]".data(using: .utf8),
           let arr = (try? JSONSerialization.jsonObject(with: data)) as? [String],
           let first = arr.first {
            return first
        }
        return raw.replacingOccurrences(of: "\\/", with: "/")
    }

    static func extractJsonContainerAfter(_ text: String, marker: String, openChar: Character, closeChar: Character) -> String? {
        var searchFrom = text.startIndex
        while searchFrom < text.endIndex {
            guard let r = text.range(of: marker, range: searchFrom..<text.endIndex) else { return nil }
            var idx = r.upperBound
            while idx < text.endIndex && text[idx].isWhitespace {
                idx = text.index(after: idx)
            }
            if idx >= text.endIndex || text[idx] != openChar {
                searchFrom = r.upperBound
                continue
            }
            let start = idx
            var depth = 0
            var inStr = false
            var escaped = false
            while idx < text.endIndex {
                let c = text[idx]
                if inStr {
                    if escaped {
                        escaped = false
                    } else if c == "\\" {
                        escaped = true
                    } else if c == "\"" {
                        inStr = false
                    }
                } else {
                    if c == "\"" {
                        inStr = true
                    } else if c == openChar {
                        depth += 1
                    } else if c == closeChar {
                        depth -= 1
                        if depth == 0 {
                            return String(text[start...idx])
                        }
                    }
                }
                idx = text.index(after: idx)
            }
            return nil
        }
        return nil
    }

    private static func httpGet(urlStr: String, referer: String) async -> String? {
        guard let url = URL(string: urlStr) else { return nil }
        var req = URLRequest(url: url)
        req.httpMethod = "GET"
        req.setValue(LocalStreamProxy.defaultUserAgent, forHTTPHeaderField: "User-Agent")
        req.setValue("ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7", forHTTPHeaderField: "Accept-Language")
        if !referer.isEmpty { req.setValue(referer, forHTTPHeaderField: "Referer") }
        do {
            let (data, resp) = try await session.data(for: req)
            guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { return nil }
            return String(data: data, encoding: .utf8)
        } catch {
            return nil
        }
    }

    private static func httpPostForm(urlStr: String, formBody: String, referer: String) async -> String? {
        guard let url = URL(string: urlStr) else { return nil }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/x-www-form-urlencoded; charset=UTF-8", forHTTPHeaderField: "Content-Type")
        req.setValue("XMLHttpRequest", forHTTPHeaderField: "X-Requested-With")
        req.setValue(LocalStreamProxy.defaultUserAgent, forHTTPHeaderField: "User-Agent")
        if !referer.isEmpty { req.setValue(referer, forHTTPHeaderField: "Referer") }
        req.httpBody = Data(formBody.utf8)
        do {
            let (data, resp) = try await session.data(for: req)
            guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { return nil }
            return String(data: data, encoding: .utf8)
        } catch {
            return nil
        }
    }
}
