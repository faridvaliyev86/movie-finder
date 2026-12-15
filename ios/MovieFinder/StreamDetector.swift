import Foundation

enum StreamDetector {
    private static let blockedAdHosts: Set<String> = [
        "doubleclick.net", "googlesyndication.com", "googleadservices.com",
        "adservice.google.com", "adnxs.com", "taboola.com", "outbrain.com",
        "popads.net", "popcash.net", "propellerads.com", "exoclick.com",
        "juicyads.com", "trafficjunky.com", "adsterra.com", "hilltopads.net",
        "yandex.ru", "mc.yandex.ru", "an.yandex.ru", "mgid.com", "adriver.ru",
        "adfox.ru", "betweendigital.com", "bidswitch.net", "criteo.com",
        "pubmatic.com", "rubiconproject.com", "openx.net", "casalemedia.com",
        "scorecardresearch.com", "tapad.com", "clickadu.com", "onclickalgo.com"
    ]

    static func isBlockedAdUrl(_ urlString: String) -> Bool {
        guard let host = URL(string: urlString)?.host?.lowercased() else { return false }
        for bad in blockedAdHosts {
            if host == bad || host.hasSuffix("." + bad) {
                return true
            }
        }
        return false
    }

    static func parseHlsDurationSeconds(_ playlist: String) -> Double {
        guard !playlist.isEmpty else { return -1 }
        if playlist.contains("#EXT-X-STREAM-INF") { return -1 }
        var total = 0.0
        var count = 0
        for line in playlist.components(separatedBy: .newlines) {
            let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.hasPrefix("#EXTINF:") {
                let rest = trimmed.dropFirst(8)
                let numPart = rest.split(separator: ",").first ?? ""
                if let val = Double(numPart.trimmingCharacters(in: .whitespaces)), val > 0 {
                    total += val
                    count += 1
                }
            }
        }
        return count > 0 ? total : -1
    }

    static func extractFirstHlsVariantUrl(_ playlist: String, baseUrl: String) -> String {
        guard playlist.contains("#EXT-X-STREAM-INF") else { return "" }
        let lines = playlist.components(separatedBy: .newlines)
        var afterInf = false
        for raw in lines {
            let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.isEmpty { continue }
            if trimmed.hasPrefix("#EXT-X-STREAM-INF") {
                afterInf = true
                continue
            }
            if afterInf && !trimmed.hasPrefix("#") {
                return resolveUrl(baseUrl: baseUrl, relative: trimmed)
            }
            if trimmed.hasPrefix("#") {
                continue
            }
        }
        return ""
    }

    static func resolveUrl(baseUrl: String, relative: String) -> String {
        let rel = relative.trimmingCharacters(in: .whitespacesAndNewlines)
        if rel.isEmpty { return baseUrl }
        if rel.hasPrefix("http://") || rel.hasPrefix("https://") { return rel }
        guard let base = URL(string: baseUrl),
              let resolved = URL(string: rel, relativeTo: base)?.absoluteURL else {
            return rel
        }
        return resolved.absoluteString
    }
}
