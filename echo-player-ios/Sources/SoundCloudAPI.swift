import Foundation

// Запасной источник: если трека нет в Яндекс Музыке, ищем его в SoundCloud (api-v2, неофициально).
final class SoundCloudAPI {
    static let shared = SoundCloudAPI()
    private let base = "https://api-v2.soundcloud.com"
    var clientID: String?
    var manual = false
    private var cache: [String: [String: Any]] = [:]
    private var misses = Set<String>()

    func setManual(_ id: String) {
        let t = id.trimmingCharacters(in: .whitespacesAndNewlines)
        clientID = t.isEmpty ? nil : t
        manual = !t.isEmpty
        cache.removeAll(); misses.removeAll()
    }

    private func norm(_ s: String) -> String {
        var x = s.lowercased()
        x = x.replacingOccurrences(of: "[\\(\\[][^\\)\\]]*[\\)\\]]", with: " ", options: .regularExpression)
        x = x.replacingOccurrences(of: "\\b(feat|ft|prod)\\b.*$", with: " ", options: .regularExpression)
        x = x.replacingOccurrences(of: "[^\\p{L}\\p{N}]+", with: " ", options: .regularExpression)
        return x.trimmingCharacters(in: .whitespaces)
    }

    private func groups(_ pattern: String, in text: String) -> [String] {
        guard let re = try? NSRegularExpression(pattern: pattern) else { return [] }
        let ns = text as NSString
        return re.matches(in: text, range: NSRange(location: 0, length: ns.length)).compactMap { m in
            m.numberOfRanges > 1 ? ns.substring(with: m.range(at: 1)) : nil
        }
    }

    private func fetchText(_ s: String) async throws -> String {
        guard let u = URL(string: s) else { throw APIError(message: "bad url") }
        var r = URLRequest(url: u)
        r.setValue("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148", forHTTPHeaderField: "User-Agent")
        let (d, _) = try await URLSession.shared.data(for: r)
        return String(decoding: d, as: UTF8.self)
    }

    // client_id берём из скриптов главной страницы (FRAGILE)
    private func discoverClientID() async throws {
        let html = try await fetchText("https://soundcloud.com/")
        let scripts = groups("<script[^>]+src=\"(https://a-v2\\.sndcdn\\.com/assets/[^\"]+\\.js)\"", in: html).reversed()
        for src in scripts {
            if let js = try? await fetchText(src),
               let id = groups("client_id\\s*[:=]\\s*\"([a-zA-Z0-9]{32})\"", in: js).first {
                clientID = id
                return
            }
        }
        throw APIError(message: "Не удалось получить client_id SoundCloud — укажите его вручную в настройках")
    }

    private func call(_ path: String, _ params: [String: String] = [:], retry: Bool = true) async throws -> [String: Any] {
        if clientID == nil { try await discoverClientID() }
        var p = params
        p["client_id"] = clientID ?? ""
        var s = path.hasPrefix("http") ? path : base + path
        let q = p.map { "\(urlEncode($0.key))=\(urlEncode($0.value))" }.joined(separator: "&")
        s += (s.contains("?") ? "&" : "?") + q
        guard let u = URL(string: s) else { throw APIError(message: "bad url") }
        let (data, resp) = try await URLSession.shared.data(from: u)
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        if code == 401 || code == 403 {
            if retry && !manual { clientID = nil; return try await call(path, params, retry: false) }
            throw APIError(message: "SoundCloud отклонил client_id")
        }
        if !(200..<300).contains(code) { throw APIError(message: "SoundCloud: HTTP \(code)") }
        return Json.dict(try? JSONSerialization.jsonObject(with: data))
    }

    private func score(title: String, artist: String, duration: Double, cand c: [String: Any]) -> Int {
        let wt = norm(title), wa = norm(artist)
        let rawTitle = Json.str(c["title"]) ?? ""
        let ct = norm(rawTitle)
        let ca = norm(Json.str(Json.dict(c["user"])["username"]) ?? "")
        let full = ct + " " + ca
        var s = 0
        if ct == wt {
            s += 5
        } else if !wt.isEmpty && !ct.isEmpty && (ct.contains(wt) || wt.contains(ct)) {
            s += 3
        } else {
            let words = wt.split(separator: " ").filter { $0.count > 2 }
            let hit = words.filter { full.contains($0) }.count
            if hit >= max(1, wt.split(separator: " ").count - 1) { s += 2 } else { return 0 }
        }
        let first = wa.split(separator: " ").first.map(String.init) ?? ""
        if !wa.isEmpty && (full.contains(wa) || (first.count > 2 && full.contains(first))) { s += 3 }
        let cd = Json.num(c["duration"]) / 1000
        if duration > 0 && cd > 0 {
            let d = abs(duration - cd)
            if d <= 4 { s += 2 } else if d <= 12 { s += 1 } else if d > 40 { s -= 3 }
        }
        let bad = "\\b(cover|karaoke|instrumental|slowed|sped up|nightcore|remix|bass boosted|8d)\\b"
        let opts: String.CompareOptions = [.regularExpression, .caseInsensitive]
        if rawTitle.range(of: bad, options: opts) != nil && title.range(of: bad, options: opts) == nil { s -= 4 }
        return s
    }

    /// Ищет трек и возвращает ссылку на полный поток (MP3 / HLS)
    func findStream(title: String, artist: String, duration: Double) async throws -> URL {
        let key = norm(artist) + "|" + norm(title)
        var best = cache[key]
        if best == nil && !misses.contains(key) {
            let r = try await call("/search/tracks", ["q": "\(artist) \(title)", "limit": "12"])
            let cands = Json.arr(r["collection"]).filter { c in
                (c["streamable"] as? Bool) != false && !["BLOCK", "SNIP"].contains(Json.str(c["policy"]) ?? "")
            }
            let scored = cands.map { (cand: $0, score: score(title: title, artist: artist, duration: duration, cand: $0)) }
                .filter { $0.score >= 8 }          // нужно совпадение и названия, и исполнителя
                .sorted { $0.score > $1.score }
            if let b = scored.first { cache[key] = b.cand; best = b.cand } else { misses.insert(key) }
        }
        guard let c = best else { throw APIError(message: "Не нашёл этот трек и в SoundCloud") }
        let tcs = Json.arr(Json.dict(c["media"])["transcodings"])
        func proto(_ t: [String: Any]) -> String { Json.str(Json.dict(t["format"])["protocol"]) ?? "" }
        func mime(_ t: [String: Any]) -> String { Json.str(Json.dict(t["format"])["mime_type"]) ?? "" }
        let pick = tcs.first { proto($0) == "progressive" && mime($0).contains("mpeg") }
            ?? tcs.first { proto($0) == "hls" && (mime($0).contains("mpeg") || mime($0).contains("mp4")) }
        guard let p = pick, let turl = Json.str(p["url"]) else { throw APIError(message: "У трека в SoundCloud нет доступного потока") }
        var params: [String: String] = [:]
        if let a = Json.str(c["track_authorization"]) { params["track_authorization"] = a }
        let r = try await call(turl, params)
        guard let s = Json.str(r["url"]), let u = URL(string: s) else { throw APIError(message: "SoundCloud не вернул ссылку на поток") }
        return u
    }
}
