import SwiftUI

struct OrbitLines: View {
    @EnvironmentObject var look: Look
    @Environment(\.accessibilityReduceMotion) private var reduce
    var body: some View {
        TimelineView(.animation(minimumInterval:1.0/30,paused:reduce || !look.motion)) { tick in
            let time = reduce || !look.motion ? 0.0 : tick.date.timeIntervalSinceReferenceDate / look.speed
            Canvas { ctx,size in
                let center = CGPoint(x:size.width*0.5,y:size.height*0.51)
                let colors = [Color(hex:look.first),Color(hex:look.accent),Color(hex:look.second)]
                for i in 0..<15 {
                    var layer = ctx
                    let n = Double(i)
                    layer.translateBy(x:center.x,y:center.y)
                    layer.rotate(by:.radians(n*0.105 + time*0.82))
                    let x: CGFloat = min(size.width*0.48,225)
                    let y: CGFloat = x * CGFloat(0.32 + 0.12*sin(n*0.35+time*2.4))
                    let rect = CGRect(x:-x,y:-y,width:2*x,height:2*y)
                    layer.stroke(Path(ellipseIn:rect),with:.linearGradient(Gradient(colors:colors),startPoint:CGPoint(x:-x,y:0),endPoint:CGPoint(x:x,y:0)),lineWidth:1.35)
                    if i % 5 == 0 {
                        let angle = time*2.8+n
                        let dot = CGRect(x:CGFloat(cos(angle))*x-3,y:CGFloat(sin(angle))*y-3,width:6,height:6)
                        layer.fill(Path(ellipseIn:dot),with:.color(.white))
                    }
                }
            }
        }.allowsHitTesting(false)
    }
}

struct WaveStage: View {
    @EnvironmentObject var p: Player
    @EnvironmentObject var look: Look
    @AppStorage("orbit.station") private var selection = "user:onyourwave"
    private var station: Station? { p.stations.first { $0.id == selection } }
    private var selectedID: String { station?.id ?? YandexAPI.waveID }
    private var live: Bool { p.mode == .wave && p.current != nil && p.playingStation == selectedID }
    private let labels = ["activity":"Занятие","mood":"Настроение","genre":"Жанр","epoch":"Эпоха","local":"Местное","personal":"Для вас","author":"Исполнители"]
    var body: some View {
        VStack(alignment:.leading,spacing:12) {
            Menu {
                Button("Для меня") { selection = YandexAPI.waveID }
                if p.user == nil { Button("Войти через Яндекс") { p.showLogin = true } }
                let groups = Dictionary(grouping:p.stations.filter { $0.id != YandexAPI.waveID },by:{ $0.type })
                ForEach(groups.keys.sorted(),id:\.self) { key in
                    Menu(labels[key] ?? key) {
                        ForEach(groups[key] ?? []) { item in
                            Button(item.name) { selection = item.id }
                        }
                    }
                }
            } label: {
                HStack(spacing:6) {
                    Image(systemName:"slider.horizontal.3")
                    Text(selection == YandexAPI.waveID ? "Для меня" : (station?.name ?? "Для меня")).lineLimit(1)
                    Image(systemName:"chevron.down").font(.caption)
                }.font(.subheadline).padding(.vertical,6)
            }.accessibilityLabel("Настройки Орбиты")
            Text("Орбита").font(.system(size:42,weight:.semibold,design:look.rounded ? .rounded : .default)).tracking(-1.7)
            HStack(spacing:12) {
            Button { p.prev() } label: { Image(systemName:"backward.end.fill").frame(width:46,height:46).surface(23) }.disabled(!live)
            Button {
                if live { p.togglePlay() } else { Task { await p.startWave(selectedID) } }
            } label: {
                Image(systemName:live && p.isPlaying ? "pause.fill" : "play.fill")
                    .font(.title).foregroundColor(.black).frame(width:60,height:60).background(Color.white,in:Circle())
            }.accessibilityLabel(live && p.isPlaying ? "Пауза" : "Запустить Орбиту")
            Button { p.next() } label: { Image(systemName:"forward.end.fill").frame(width:46,height:46).surface(23) }.disabled(!live)
            }
            if live, let t=p.current {
                Button { p.fullPlayer=true } label: {
                    Text(t.title+" · "+t.artist).lineLimit(1).font(.headline).padding(.horizontal,18).frame(height:46).background(Color(white:0.10),in:Capsule())
                }
            }
        }.padding(20).frame(maxWidth:.infinity,alignment:.leading)
        .background {
            GeometryReader { geo in
                Image("Orbit").resizable().scaledToFill().frame(width:geo.size.width,height:geo.size.height).clipped()
                    .overlay(LinearGradient(colors:[.black.opacity(0.68),.clear],startPoint:.leading,endPoint:.trailing))
            }
        }.clipShape(RoundedRectangle(cornerRadius:20,style:.continuous))
    }
}
struct LyricLine {
    let time: Double
    let words: String

    static func parse(_ text: String) -> [Self] {
        text.split(whereSeparator: { $0.isNewline }).flatMap { row -> [Self] in
            let pieces = row.components(separatedBy: "]")
            let words = (pieces.last ?? "").trimmingCharacters(in: .whitespaces)
            return pieces.dropLast().compactMap {
                let parts = $0.dropFirst().split(separator: ":")
                guard $0.first == "[", parts.count == 2, let m = Int(parts[0]), let s = Double(parts[1]), s.isFinite else { return nil }
                return Self(time: Double(m)*60+s, words: words.isEmpty ? "♪" : words)
            }
        }.sorted { $0.time < $1.time }
    }
}

struct Lyrics: View {
    @EnvironmentObject var p: Player
    @Environment(\.accessibilityReduceMotion) private var reduce
    @EnvironmentObject var look: Look
    @State private var lines = [LyricLine]()
    @State private var message = ""
    @State private var syllables = [[TimedWord]]()
    private var active: Int { lines.lastIndex { $0.time <= p.position } ?? -1 }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView(showsIndicators: false) {
                if lines.isEmpty { Text(message).padding().foregroundStyle(.secondary) }
                VStack(alignment: .leading, spacing: 18) {
                    ForEach(lines.indices, id: \.self) { i in
                        Button { p.seek(to: lines[i].time) } label: {
                            KaraokeLine(words:syllables[i],time:active == i ? p.position : nil,playing:p.isPlaying)
                                .multilineTextAlignment(.leading)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }.id(i)
                    }
                }.padding(.vertical, 70)
            }
            .onChange(of: active) { i in
                withAnimation(reduce || !look.motion ? nil : .easeInOut(duration: 0.38)) { proxy.scrollTo(i, anchor: .center) }
            }
        }
        .mask(LinearGradient(colors: [.clear,.black,.black,.black,.clear], startPoint: .top, endPoint: .bottom))
        .task(id: p.current?.id) {
            lines = []
            message = "Ищу текст в LRCLIB…"
            guard let t = p.current else { message = "Выберите трек"; return }
            var url = URLComponents(string: "https://lrclib.net/api/get")!
            url.queryItems = [URLQueryItem(name:"artist_name", value:t.artist), URLQueryItem(name:"track_name", value:t.title),
                              URLQueryItem(name:"album_name", value:t.album), URLQueryItem(name:"duration", value:String(Int(t.duration.rounded())))]
            do {
                let (data, _) = try await URLSession.shared.data(for: URLRequest(url:url.url!,timeoutInterval:8))
                let json = Json.dict(try JSONSerialization.jsonObject(with: data))
                try Task.checkCancellation()
                let parsed = LyricLine.parse(Json.str(json["syncedLyrics"]) ?? "")
                syllables = parsed.enumerated().map { i,line in
                    let end = i+1 < parsed.count ? parsed[i+1].time : (p.duration > line.time ? p.duration : line.time+5)
                    return TimedWord.split(line.words,start:line.time,end:end)
                }
                lines = parsed
                message = Json.str(json["plainLyrics"]) ?? "Для этого трека нет текста"
            } catch { if !Task.isCancelled { message = "Не удалось загрузить текст" } }
        }
    }
}
