import Foundation
import CryptoKit

// Клиент неофициального API Яндекс Музыки. API закрытый и может меняться (места помечены FRAGILE).
final class YandexAPI {
    static let shared = YandexAPI()
    static let clientID = "23cabbbdc6cd418abb4b39c32c41195d"   // FRAGILE: client_id мобильного приложения
    static let waveID = "user:onyourwave"

    private let base = "https://api.music.yandex.net"
    private let clientHeader = "YandexMusicAndroid/24022571"
    private let signKey = "p93jhgh689SBReK6ghtw62"            // FRAGILE: HMAC-ключ download-info
    private let legacySalt = "XGRlBW9FXlekgbPrRHuSiA"          // FRAGILE: старый get-mp3 (MD5)

    private let network: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.urlCache = nil
        return URLSession(configuration:config)
    }()
    private var generation = UUID()
    var token: String? { didSet { generation=UUID();uid=nil;stationFrom.removeAll() } }
    var uid: String?
    private var stationFrom: [String: String] = [:]

    // MARK: - HTTP

    func request(_ path: String, method: String = "GET", query: [String: String] = [:],
                 form: [String: String]? = nil, json: Any? = nil) async throws -> Any {
        var s = path.hasPrefix("http") ? path : base + path
        let extra = query.map { "\(urlEncode($0.key))=\(urlEncode($0.value))" }.joined(separator: "&")
        if !extra.isEmpty { s += (s.contains("?") ? "&" : "?") + extra }
        guard let url = URL(string: s) else { throw APIError(message: "Неверный адрес запроса") }
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.setValue(clientHeader, forHTTPHeaderField: "X-Yandex-Music-Client")
        req.setValue("ru", forHTTPHeaderField: "Accept-Language")
        let initial=generation
        if let t = token, url.scheme=="https", url.host=="api.music.yandex.net" { req.setValue("OAuth \(t)", forHTTPHeaderField: "Authorization") }
        if let form = form {
            req.httpBody = form.map { "\(urlEncode($0.key))=\(urlEncode($0.value))" }.joined(separator: "&").data(using: .utf8)
            req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        } else if let json = json {
            req.httpBody = try JSONSerialization.data(withJSONObject: json)
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        let (data, resp) = try await network.data(for: req)
        guard initial==generation else { throw CancellationError() }
        let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
        let obj = try? JSONSerialization.jsonObject(with: data)
        if !(200..<300).contains(status) {
            let d = Json.dict(obj)
            let msg = Json.str(Json.dict(d["error"])["message"]) ?? Json.str(d["result"]) ?? "HTTP \(status)"
            throw APIError(message: msg, status: status)
        }
        if let d = obj as? [String: Any], let r = d["result"] { return r }
        return obj ?? [String: Any]()
    }

    // MARK: - Аккаунт

    func status() async throws -> UserInfo {
        let r = Json.dict(try await request("/account/status"))
        let a = Json.dict(r["account"])
        guard let id=Json.str(a["uid"]), !id.isEmpty, id != "0",token != nil else { throw APIError(message:"Выберите свой аккаунт Яндекса",status:401) }
        uid = id
        let plus = (Json.dict(r["plus"])["hasPlus"] as? Bool) ?? false
        let login = Json.str(a["login"]) ?? ""
        return UserInfo(uid: uid ?? "", login: login,
                        name: Json.str(a["displayName"]) ?? Json.str(a["fullName"]) ?? login, plus: plus)
    }

    // MARK: - Треки

    private func coverURL(_ uri: String?, _ size: Int) -> String? {
        guard let uri = uri, !uri.isEmpty else { return nil }
        return "https://" + uri.replacingOccurrences(of: "%%", with: "\(size)x\(size)")
    }

    func mapTrack(_ t: [String: Any]) -> Track? {
        guard let id = Json.str(t["id"]) ?? Json.str(t["realId"]) else { return nil }
        let album = Json.arr(t["albums"]).first ?? [:]
        var seen=Set<String>()
        let credits=Json.arr(t["artists"]).compactMap { row -> ArtistCredit? in
            guard let name=Json.str(row["name"]),!name.isEmpty else { return nil }
            let id=Json.str(row["id"])
            guard seen.insert(id ?? name).inserted else { return nil }
            let uri=Json.str(Json.dict(row["cover"])["uri"]) ?? Json.str(row["coverUri"])
            return ArtistCredit(id:id,name:name,portrait:coverURL(uri,400))
        }
        let artists=credits.map(\.name).joined(separator:", ")
        var title = Json.str(t["title"]) ?? ""
        if let v = Json.str(t["version"]), !v.isEmpty { title += " (\(v))" }
        return Track(id: id, albumId: Json.str(album["id"]), title: title, artist: artists,
                     album: Json.str(album["title"]) ?? "",
                     cover: coverURL(Json.str(t["coverUri"]) ?? Json.str(t["ogImage"]), 400),
                     duration: Json.num(t["durationMs"]) / 1000,
                     available: (t["available"] as? Bool) ?? true, genre:Json.str(album["genre"]), year:album["year"] as? Int,
                     clip:Json.str(t["backgroundVideoUri"]),artistID:credits.first?.id,credits:credits)
    }

    private func ref(_ t: [String: Any]) -> String? {
        guard let id = Json.str(t["id"]) else { return nil }
        if let a = Json.str(t["albumId"]) { return "\(id):\(a)" }
        return id
    }

    func tracks(_ refs: [String]) async throws -> [Track] {
        var out: [Track] = []
        var i = 0
        while i < refs.count {
            let chunk = Array(refs[i..<min(i + 100, refs.count)])
            i += 100
            let r = Json.arr(try await request("/tracks", method: "POST", form: ["track-ids": chunk.joined(separator: ",")]))
            var map: [String: [String: Any]] = [:]
            for t in r { if let id = Json.str(t["id"]) { map[id] = t } }
            for rf in chunk {
                let id = String(rf.split(separator: ":").first ?? "")
                if let t = map[id], let m = mapTrack(t) { out.append(m) }
            }
        }
        return out
    }

    func likedRefs() async throws -> [String] {
        let r = Json.dict(try await request("/users/\(uid ?? "")/likes/tracks"))
        return Json.arr(Json.dict(r["library"])["tracks"]).compactMap { ref($0) }
    }

    func like(_ id: String, _ on: Bool) async throws {
        _ = try await request("/users/\(uid ?? "")/likes/tracks/\(on ? "add-multiple" : "remove")",
                              method: "POST", form: ["track-ids": id])
    }

    // MARK: - Плейлисты, поиск, каталог

    func playlists() async throws -> [PlaylistInfo] {
        let r = Json.arr(try await request("/users/\(uid ?? "")/playlists/list"))
        return r.map { p in
            let owner = Json.str(Json.dict(p["owner"])["uid"]) ?? (uid ?? "")
            let cover = Json.dict(p["cover"])
            let uri = Json.str(cover["uri"]) ?? Json.str((cover["itemsUri"] as? [String])?.first) ?? Json.str(p["ogImage"])
            return PlaylistInfo(uid: owner, kind: Json.str(p["kind"]) ?? "", title: Json.str(p["title"]) ?? "",
                                count: Int(Json.num(p["trackCount"])), cover: coverURL(uri, 600))
        }
    }

    func playlistRefs(uid: String, kind: String) async throws -> [String] {
        let r = Json.dict(try await request("/users/\(uid)/playlists/\(kind)"))
        return Json.arr(r["tracks"]).compactMap { ref($0) }
    }

    func search(_ text: String) async throws -> SearchResult {
        let r = Json.dict(try await request("/search", query: ["text": text, "nocorrect": "false", "type": "all", "page": "0"]))
        func results(_ k: String) -> [[String: Any]] { Json.arr(Json.dict(r[k])["results"]) }
        var out = SearchResult()
        out.tracks = results("tracks").compactMap { mapTrack($0) }
        for a in results("artists").prefix(12) {
            guard let id = Json.str(a["id"]) else { continue }
            out.cards.append(Card(kind: .artist, key: id, title: Json.str(a["name"]) ?? "", sub: "Исполнитель",
                                  cover: coverURL(Json.str(Json.dict(a["cover"])["uri"]), 200)))
        }
        for a in results("albums").prefix(12) {
            guard let id = Json.str(a["id"]) else { continue }
            let artist = Json.arr(a["artists"]).compactMap { Json.str($0["name"]) }.joined(separator: ", ")
            let year = Json.str(a["year"]).map { " · " + $0 } ?? ""
            out.cards.append(Card(kind: .album, key: id, title: Json.str(a["title"]) ?? "", sub: artist + year,
                                  cover: coverURL(Json.str(a["coverUri"]), 200)))
        }
        for p in results("playlists").prefix(12) {
            let owner = Json.str(p["uid"]) ?? Json.str(Json.dict(p["owner"])["uid"]) ?? ""
            guard let kind = Json.str(p["kind"]) else { continue }
            let cover = Json.dict(p["cover"])
            let uri = Json.str(cover["uri"]) ?? Json.str((cover["itemsUri"] as? [String])?.first) ?? Json.str(p["ogImage"])
            out.cards.append(Card(kind: .playlist, key: "\(owner):\(kind)", title: Json.str(p["title"]) ?? "",
                                  sub: "\(Int(Json.num(p["trackCount"]))) треков", cover: coverURL(uri, 200)))
        }
        return out
    }

    func artistTracks(_ id: String) async throws -> [Track] {
        let r = Json.dict(try await request("/artists/\(id)/tracks", query: ["page": "0", "page-size": "100"]))
        return Json.arr(r["tracks"]).compactMap { mapTrack($0) }
    }

    func albumTracks(_ id: String) async throws -> [Track] {
        let r = Json.dict(try await request("/albums/\(id)/with-tracks"))
        let vols = (r["volumes"] as? [Any]) ?? []
        return vols.flatMap { Json.arr($0) }.compactMap { mapTrack($0) }
    }

    // MARK: - Орбита

    func stations() async throws -> [Station] {
        let r = Json.arr(try await request("/rotor/stations/list", query: ["language": "ru"]))
        var out: [Station] = []
        for s in r {
            let st = Json.dict(s["station"])
            let sid = Json.dict(st["id"])
            guard let type = Json.str(sid["type"]), let tag = Json.str(sid["tag"]) else { continue }
            let id = "\(type):\(tag)"
            stationFrom[id] = Json.str(st["idForFrom"])
            out.append(Station(id: id, type: type, name: Json.str(st["name"]) ?? tag))
        }
        return out
    }

    private func isoNow() -> String { ISO8601DateFormatter().string(from: Date()) }

    func waveStart(_ station: String) async throws -> (batch: String?, tracks: [Track]) {
        _ = try? await request("/rotor/station/\(station)/feedback", method: "POST",
                               json: ["type": "radioStarted", "timestamp": isoNow(), "from": stationFrom[station] ?? "wave"])
        return try await waveTracks(station, queue: nil)
    }

    func waveTracks(_ station: String, queue: String?) async throws -> (batch: String?, tracks: [Track]) {
        var q = ["settings2": "true"]
        if let queue = queue { q["queue"] = queue }
        let r = Json.dict(try await request("/rotor/station/\(station)/tracks", query: q))
        let tracks = Json.arr(r["sequence"]).compactMap { mapTrack(Json.dict($0["track"])) }
        return (Json.str(r["batchId"]), tracks)
    }

    // type: trackStarted | trackFinished | skip
    func waveFeedback(_ station: String, type: String, trackId: String, seconds: Double, batch: String?) async {
        var q: [String: String] = [:]
        if let b = batch { q["batch-id"] = b }
        _ = try? await request("/rotor/station/\(station)/feedback", method: "POST", query: q,
                               json: ["type": type, "timestamp": isoNow(), "trackId": trackId, "totalPlayedSeconds": seconds])
    }

    // Статистика прослушивания (попадает в историю Яндекс Музыки)
    func playAudio(_ t: Track, seconds: Double) async {
        let now = isoNow()
        _ = try? await request("/play-audio", method: "POST", form: [
            "track-id": t.id, "album-id": t.albumId ?? "", "from": "mobile-own-tracks-track-main",
            "play-id": UUID().uuidString, "uid": uid ?? "", "timestamp": now,
            "track-length-seconds": String(Int(t.duration)), "total-played-seconds": String(Int(seconds)),
            "end-position-seconds": String(Int(seconds)), "client-now": now,
        ])
    }

    // MARK: - Ссылка на поток (FRAGILE)

    func streamURL(_ id: String, quality: String) async throws -> URL {
        var raw: Any
        do {
            let ts = String(Int(Date().timeIntervalSince1970))
            let mac = HMAC<SHA256>.authenticationCode(for: Data((id + ts).utf8), using: SymmetricKey(data: Data(signKey.utf8)))
            let sign = Data(mac).base64EncodedString()
            raw = try await request("/tracks/\(id)/download-info", query: ["can_use_streaming": "true", "ts": ts, "sign": sign])
        } catch {
            raw = try await request("/tracks/\(id)/download-info")
        }
        let items = Json.arr(raw).filter { ($0["preview"] as? Bool) != true }
        if items.isEmpty { throw APIError(message: "Нет доступных потоков для трека") }
        func bitrate(_ x: [String: Any]) -> Double { Json.num(x["bitrateInKbps"]) }
        let order: ([String: Any], [String: Any]) -> Bool = { quality == "low" ? bitrate($0) < bitrate($1) : bitrate($0) > bitrate($1) }

        if let hls = items.filter({ Json.str($0["container"]) == "hls" && Json.str($0["downloadInfoUrl"]) != nil }).sorted(by: order).first,
           let u = URL(string: Json.str(hls["downloadInfoUrl"]) ?? "") {
            return u
        }
        return try await mp3File(items,order:order)
    }

    func downloadURL(_ id:String) async throws ->URL {
        guard token != nil,id.range(of:"^[0-9]{1,20}$",options:.regularExpression) != nil else {throw APIError(message:"Войдите в Яндекс Музыку")}
        let response=try await request("/tracks/"+id+"/download-info",query:["can_use_streaming":"false"])
        let files=Json.arr(response).filter {
            ($0["preview"] as? Bool) != true && ($0["drm"] as? Bool) != true &&
            Json.str($0["container"]) != "hls" && ($0["availableForDownload"] as? Bool) != false
        }
        return try await mp3File(files){Json.num($0["bitrateInKbps"]) > Json.num($1["bitrateInKbps"])}
    }
    private func mp3File(_ items:[[String:Any]],order:([String:Any],[String:Any])->Bool) async throws -> URL {
        // старый формат: downloadInfoUrl -> host/path/ts/s -> md5-подпись
        guard let mp3 = items.filter({ Json.str($0["codec"]) == "mp3" && Json.str($0["downloadInfoUrl"]) != nil }).sorted(by: order).first,
              let infoURL = Json.str(mp3["downloadInfoUrl"]) else { throw APIError(message: "Не удалось подобрать поток") }
        let d = Json.dict(try await request(infoURL + (infoURL.contains("?") ? "&" : "?") + "format=json"))
        guard let host = Json.str(d["host"]), let path = Json.str(d["path"]), let s = Json.str(d["s"]), let ts = Json.str(d["ts"]) else {
            throw APIError(message: "Неожиданный ответ сервера")
        }
        let digest = Insecure.MD5.hash(data: Data((legacySalt + String(path.dropFirst()) + s).utf8))
        let sign = digest.map { String(format: "%02x", $0) }.joined()
        guard let u = URL(string: "https://\(host)/get-mp3/\(sign)/\(ts)\(path)") else { throw APIError(message: "Неверная ссылка") }
        return u
    }
}
