import SwiftUI
import UniformTypeIdentifiers

struct Mix: Codable, Identifiable {
    var id = UUID()
    var title: String
    var tracks: [Track]
}

enum Transfer {
    static func fields(_ row: String, separator: Character) -> [String] {
        var result = [""]
        var quoted = false
        for c in row {
            if c == "\"" { quoted.toggle() }
            else if !quoted && c == separator { result.append("") }
            else { result[result.count - 1].append(c) }
        }
        return result.map { $0.trimmingCharacters(in: .whitespaces) }
    }

    struct Playlist {
        let title: String
        let rows: [(String,String)]
    }
    static func spotify(_ input:String) -> [Playlist] {
        guard let data=input.data(using:.utf8), let json=try? JSONSerialization.jsonObject(with:data) as? [String:Any] else { return [] }
        var lists=Json.arr(json["playlists"])
        if let tracks=json["tracks"] { lists.append(["name":"Любимые треки","items":tracks]) }
        return lists.compactMap { list in
            let rows:[(String,String)] = Json.arr(list["items"]).compactMap { item in
                let t=item["track"] as? [String:Any] ?? item
                guard let artist=Json.str(t["artistName"] ?? t["artist"]),let title=Json.str(t["trackName"] ?? t["track"]) else { return nil }
                return (artist,title)
            }
            return rows.isEmpty ? nil : Playlist(title:Json.str(list["name"]) ?? "Spotify",rows:rows)
        }
    }

    static func video(_ id:String) async -> (String,String)? {
        guard id.range(of:"^[A-Za-z0-9_-]{11}$",options:.regularExpression) != nil else { return nil }
        var url=URLComponents(string:"https://www.youtube.com/oembed")!
        url.queryItems=[URLQueryItem(name:"url",value:"https://www.youtube.com/watch?v="+id), URLQueryItem(name:"format",value:"json")]
        guard let (data,_) = try? await URLSession.shared.data(for:URLRequest(url:url.url!,timeoutInterval:8)),
              let info=try? JSONSerialization.jsonObject(with:data) as? [String:Any],let title=Json.str(info["title"]) else { return nil }
        if let parts=rows(title).first { return parts }
        guard let artist=Json.str(info["author_name"]) else { return nil }
        return (artist.replacingOccurrences(of:" - Topic",with:""),title)
    }

    static func rows(_ text: String) -> [(String,String)] {
        let lines = text.split(whereSeparator: { $0.isNewline }).map(String.init)
        guard let first = lines.first else { return [] }
        let sep: Character = first.contains("\t") ? "\t" : first.contains(";") ? ";" : ","
        let header = fields(first.lowercased(), separator: sep)
        if let ti = header.firstIndex(where: { ["track name","title","track","name","track title","название"].contains($0) }),
           let ai = header.firstIndex(where: { $0.contains("artist") || $0 == "исполнитель" }) {
            return lines.dropFirst().compactMap {
                let f = fields($0, separator: sep)
                guard f.count > max(ti,ai), !f[ti].isEmpty else { return nil }
                return (f[ai], f[ti])
            }
        }
        let m3u = lines.contains { $0.hasPrefix("#EXTINF:") }
        return lines.compactMap { line in
            if m3u && !line.hasPrefix("#EXTINF:") { return nil }
            let value = m3u ? String(line.drop(while: { $0 != "," }).dropFirst()) : line
            guard let r = value.range(of: " [—–-] ", options: .regularExpression) else { return nil }
            return (String(value[..<r.lowerBound]), String(value[r.upperBound...]))
        }
    }

    static func normalized(_ value: String) -> String {
        value.lowercased().filter { $0.isLetter || $0.isNumber }
    }

    static func read(_ text: String, selected:Int, api: YandexAPI, progress: @MainActor (Int,Int) -> Void) async throws -> ([Track], Int) {
        var songs = [(String,String)]()
        if let url = URL(string: text), url.scheme == "https", let host = url.host {
            let path = url.path.split(separator: "/").map(String.init)
            if host == "music.yandex.ru", path.count == 4, path[0] == "users", path[2] == "playlists",
               path[1].range(of: "^[a-zA-Z0-9._-]+$", options: .regularExpression) != nil, Int(path[3]) != nil {
                let refs = try await api.playlistRefs(uid: path[1], kind: path[3])
                return (try await api.tracks(refs), refs.count)
            }
            guard ["deezer.com","www.deezer.com"].contains(host), path.dropLast().last == "playlist",
                  let id = Int(path.last ?? "") else { throw APIError(message: "Нужна полная ссылка на плейлист Deezer или Яндекса /users/…/playlists/…") }
            while true {
                let url = URL(string: "https://api.deezer.com/playlist/\(id)/tracks?limit=100&index=\(songs.count)")!
                let (data, _) = try await URLSession.shared.data(from: url)
                let result = Json.dict(try JSONSerialization.jsonObject(with: data))
                let page = Json.arr(result["data"])
                guard !page.isEmpty else { break }
                songs += page.map { (Json.str(Json.dict($0["artist"])["name"]) ?? "", Json.str($0["title"]) ?? "") }
                if result["next"] == nil || songs.count > 500 { break }
            }
        } else {
            let lists=spotify(text)
            let lines=text.split(whereSeparator: { $0.isNewline }).map { fields(String($0),separator:",").first ?? "" }
            if lists.indices.contains(selected) {
                songs=lists[selected].rows
            } else if let i=lines.firstIndex(where:{ ["video id","идентификатор видео","идентификатор ролика","id видео"].contains($0.lowercased()) }) {
                songs=lines.dropFirst(i+1).filter { $0.range(of:"^[A-Za-z0-9_-]{11}$",options:.regularExpression) != nil }.map { ("",$0) }
            } else { songs = rows(text) }
        }
        guard (1...500).contains(songs.count) else { throw APIError(message: "Нужно от 1 до 500 треков. Проверьте формат и доступность плейлиста.") }
        var found = [Track]()
        for (i, row) in songs.enumerated() {
            try Task.checkCancellation()
            await progress(i+1, songs.count)
            var song=row
            if row.0.isEmpty {
                guard let found=await video(row.1) else { continue }
                song=found
            }
            let artist = normalized(String(song.0.split(separator: ";").first ?? ""))
            let title = normalized(song.1)
            let results = try await api.search(song.0 + " " + song.1)
            if let match = results.tracks.first(where: { normalized($0.title) == title && !artist.isEmpty && normalized($0.artist).contains(artist) }) {
                found.append(match)
            }
            try await Task.sleep(nanoseconds: 180_000_000)
        }
        return (found, songs.count)
    }
}

struct ImportView: View {
    @EnvironmentObject var p: Player
    @Environment(\.dismiss) private var dismiss
    @State var name = ""
    @State var input = ""
    @State private var lists = [Transfer.Playlist]()
    @State private var selected = 0
    @State private var status = ""
    @State private var picking = false
    @State private var job: Task<Void,Never>?

    var body: some View {
        Form {
            Section("Перенос в Echo") {
                TextField("Название подборки", text: $name)
                TextEditor(text: $input).frame(minHeight: 90).textInputAutocapitalization(.never).autocorrectionDisabled()
                if lists.count>1 {
                    Picker("Плейлист Spotify",selection:$selected) {
                        ForEach(lists.indices,id:\.self) { i in Text(lists[i].title).tag(i) }
                    }.onChange(of:selected) { i in if lists.indices.contains(i) { name=lists[i].title } }
                }
                Button("Выбрать файл") { picking = true }
            }.disabled(job != nil)
            Text("Выберите JSON Spotify, CSV YouTube из Google Takeout или вставьте ссылку на открытый плейлист Deezer или Яндекс Музыки (/users/…/playlists/…), список «Исполнитель — Трек» или выберите CSV, TXT, M3U с EXTINF. Echo ищет совпадения в Яндекс Музыке и сохраняет их на этом устройстве.")
            if p.user == nil {
                Button("Войти через Яндекс") { p.showLogin = true }
            } else if job != nil {
                Button("Отменить") { job?.cancel() }
            } else {
                Button("Перенести плейлист") { start() }.disabled(input.isEmpty)
            }
            if !status.isEmpty { Text(status) }
        }
        .navigationTitle("Импорт")
        .onChange(of:input) { value in
            lists = Transfer.spotify(value)
            selected = 0
            if let item=lists.first {name=item.title}
        }
        .onDisappear { job?.cancel() }
        .fileImporter(isPresented: $picking, allowedContentTypes: [.data]) { result in
            do {
                let u = try result.get()
                let access = u.startAccessingSecurityScopedResource()
                defer { if access { u.stopAccessingSecurityScopedResource() } }
                guard (try u.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? Int.max) <= 2000000 else { throw APIError(message:"Файл больше 2 МБ") }
                input = try String(contentsOf: u, encoding: .utf8)
                if name.isEmpty { name = u.deletingPathExtension().lastPathComponent }
            } catch { status = error.localizedDescription }
        }
    }

    private func start() {
        status = "Читаю плейлист…"
        job = Task { @MainActor in
            defer { job = nil }
            do {
                let (tracks, count) = try await Transfer.read(input.trimmingCharacters(in: .whitespacesAndNewlines), selected:selected, api: p.api) { i, n in
                    status = "Ищу треки · \(i) из \(n)"
                }
                try Task.checkCancellation()
                guard !tracks.isEmpty else { status = "Совпадений нет"; return }
                p.mixes.insert(Mix(title: name.isEmpty ? "Подборка \(p.mixes.count+1)" : name, tracks: tracks), at: 0)
                p.toast("Перенесено \(tracks.count) из \(count)")
                dismiss()
            } catch { status = Task.isCancelled ? "Отменено" : error.localizedDescription }
        }
    }
}
