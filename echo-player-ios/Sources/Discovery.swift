import SwiftUI

enum Discovery {
    static func family(_ raw:String?) -> String {
        let tag = (raw ?? "").lowercased().filter { $0.isLetter }
        let families = [
            ["rap","hiphop","trap","drill"],["rock","punk","metal","grunge"],
            ["house","electro","dance","techno","trance","edm","dubstep","dnb"],
            ["soul","rnb","funk"],["pop"],["classical","instrumental"],["jazz","blues"]
        ]
        for group in families where group.contains(where: { tag.contains($0) }) { return group[0] }
        return tag
    }
    static func score(_ seed:Track,_ candidate:Track) -> Double {
        let a = family(seed.genre), b = family(candidate.genre)
        let genre = a.isEmpty || b.isEmpty ? 0.5 : (a == b ? 1.0 : 0.0)
        let artist = !seed.artist.isEmpty && seed.artist.lowercased() == candidate.artist.lowercased() ? 1.0 : 0.0
        let length = min(1,abs(seed.duration - candidate.duration)/180)
        var year = 0.5
        if let x = seed.year, let y = candidate.year { year = min(1,abs(Double(x)-Double(y))/20) }
        var value = 0.0
        for row in rankWeights {
            let weighted = row[0]*genre + row[1]*artist + row[2]*length + row[3]*year + row[4]
            value += tanh(weighted)*row[5]
        }
        return value
    }
    static func rank(_ candidates:[Track], seed:Track) -> [Track] {
        var ids:Set<String> = [seed.id]
        var artists = [String:Int]()
        let ranked = candidates.filter { $0.available && ids.insert($0.id).inserted }
            .map { ($0,score(seed,$0)) }.sorted { $0.1 > $1.1 }
        return ranked.compactMap { pair -> Track? in
            let name = pair.0.artist
            guard artists[name,default:0] < 2 else { return nil }
            artists[name,default:0] += 1
            return pair.0
        }
    }
}

extension YandexAPI {
    func similar(to seed:Track) async -> [Track] {
        guard !seed.independent, Int(seed.id) != nil else { return [] }
        var tracks = [Track]()
        if let response = try? await request("/tracks/\(seed.id)/similar") {
            tracks = Json.arr(Json.dict(response)["similarTracks"]).compactMap { mapTrack($0) }
        }
        if tracks.isEmpty && !Task.isCancelled {
            tracks = (try? await waveTracks("track:" + seed.id,queue:nil).tracks) ?? []
        }
        return Array(Discovery.rank(tracks,seed:seed).prefix(10))
    }
}

struct SongShelf: View {
    @EnvironmentObject var p: Player
    let title: String
    let tracks: [Track]
    var onSelect: () -> Void = {}
    var body: some View {
        VStack(alignment:.leading,spacing:14) {
            Text(title).font(.title3.bold()).lineLimit(1)
            ScrollView(.horizontal,showsIndicators:false) {
                HStack(spacing:14) {
                    ForEach(Array(tracks.enumerated()),id:\.offset) { i,t in
                        Button {
                            onSelect()
                            p.setQueue(tracks,start:i)
                        } label: {
                            VStack(alignment:.leading,spacing:4) {
                                CoverView(url:t.cover,size:126,radius:14).padding(.bottom,4)
                                Text(t.title).font(.subheadline.bold())
                                Text(t.artist).font(.caption).foregroundStyle(.secondary)
                            }.lineLimit(1).frame(width:126,alignment:.leading)
                        }.buttonStyle(.plain).contextMenu { DownloadAction(track:t); AddToMix(track:t) }
                    }
                }
            }
        }.transition(.opacity.combined(with:.move(edge:.top)))
    }
}

struct Recommendations: View {
    @EnvironmentObject var p: Player
    @State private var picks = [Track]()
    @State private var loading = false
    private var unseen: [Track] {
        let played = Set(p.history.map(\.id))
        let pool = picks + p.releases + p.mixes.flatMap(\.tracks)
        var seen = played
        return Array(pool.filter { $0.id != p.current?.id && p.canPlay($0) && seen.insert($0.id).inserted }.prefix(12))
    }
    var body: some View {
        Group {
            if !unseen.isEmpty {
                SongShelf(title:"Для вас",tracks:unseen)
            } else if loading {
                ProgressView().frame(maxWidth:.infinity,minHeight:80)
            } else {
                VStack(alignment:.leading,spacing:8) {
                    Text("Для вас").font(.title3.bold())
                    Button { if p.user == nil { p.showLogin = true } else { p.tab = 2 } } label: {
                        Label(p.user == nil ? "Войти для персональных рекомендаций" : "Найти новую музыку",systemImage:"sparkles")
                            .font(.subheadline).padding(.vertical,8)
                    }
                }
            }
        }
        .task(id:p.user?.uid) {
            picks = []
            guard p.user != nil else { loading = false; return }
            loading = true
            let data = (try? await p.api.waveTracks(YandexAPI.waveID,queue:nil).tracks) ?? []
            var pool = data
            if let seed = p.history.first(where:{ !$0.independent }) {
                if pool.count < 6 { pool += await p.api.similar(to:seed) }
                pool = Discovery.rank(pool,seed:seed)
            }
            guard !Task.isCancelled else { return }
            picks = pool
            loading = false
        }
    }
}
