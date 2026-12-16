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
                ZStack(alignment:.trailing) {
                    Color(white:0.085)
                    if let art=p.coverImage {
                        Image(uiImage:art).resizable().scaledToFill()
                            .frame(width:geo.size.width*0.72,height:geo.size.height).clipped()
                            .mask(LinearGradient(colors:[.clear,.black],startPoint:.leading,endPoint:.trailing))
                            .opacity(0.85)
                    } else {
                        OrbitLines().frame(width:geo.size.width*0.66).opacity(0.65)
                    }
                }.frame(width:geo.size.width,height:geo.size.height)
            }
        }.clipShape(RoundedRectangle(cornerRadius:20,style:.continuous))
    }
}
struct Lyrics: View {
    @EnvironmentObject var p:Player
    @EnvironmentObject var look:Look
    @Environment(\.accessibilityReduceMotion) private var reduce
    @State private var lines=[LyricLine]()
    @State private var syllables=[[TimedWord]]()
    @State private var message=""
    @State private var shift=0

    private func adjust(_ ms:Int) {
        guard let id=p.current?.id else {return}
        shift=min(15000,max(-15000,ms))
        UserDefaults.standard.set(shift,forKey:"echo.lyricShift."+id)
    }

    var body:some View {
        let clock=p.lyricClock+Double(shift)/1000
        let active=lines.lastIndex{$0.time<=clock} ?? -1
        VStack(spacing:4){
            HStack(spacing:12){
                if !lines.isEmpty {
                    Button("Раньше"){adjust(shift+250)}
                    Button(shift==0 ? "0 с" : String(format:"%+.2f с",Double(shift)/1000)){adjust(0)}
                        .monospacedDigit().accessibilityHint("Сбросить сдвиг")
                    Button("Позже"){adjust(shift-250)}
                }
                Spacer(minLength:0)
                if let t=p.current,let url=SongText.genius(t.artist,t.title){
                    Link("Genius",destination:url).accessibilityLabel("Поиск на Genius")
                }
            }.font(.subheadline).lineLimit(1).minimumScaleFactor(0.82).frame(minHeight:40)
            if lines.isEmpty {
                ScrollView {
                    Text(message).font(.title3.weight(.medium)).textSelection(.enabled)
                        .frame(maxWidth:.infinity,alignment:.leading).padding(.vertical,16)
                }.id(p.current?.id)
            } else {
                ScrollViewReader { proxy in
                    ScrollView(showsIndicators:false){
                        VStack(alignment:.leading,spacing:18){
                            ForEach(lines.indices,id:\.self){ i in
                                Button {
                                    p.seek(to:max(0,lines[i].time-Double(shift)/1000))
                                } label:{
                                    KaraokeLine(words:syllables[i],time:active==i ? clock:nil,playing:p.isPlaying)
                                        .multilineTextAlignment(.leading)
                                        .frame(maxWidth:.infinity,alignment:.leading)
                                }.id(i)
                            }
                        }.padding(.vertical,64)
                    }
                    .onAppear {proxy.scrollTo(max(active,0),anchor:.center)}
                    .onChange(of:active){ i in
                        let animate = !reduce && look.motion && p.playbackSpeed<=1.25
                        withAnimation(animate ? .easeOut(duration:0.14) : nil){
                            proxy.scrollTo(max(i,0),anchor:.center)
                        }
                    }
                    .mask(LinearGradient(colors:[.clear,.black,.black,.black,.clear],startPoint:.top,endPoint:.bottom))
                }
            }
        }.task(id:p.current?.id){
            lines=[];syllables=[]
            guard let t=p.current else {message="Выберите трек";return}
            shift=UserDefaults.standard.integer(forKey:"echo.lyricShift."+t.id)
            message="Ищу текст…"
            do {
                let found=try await SongText.find(title:t.title,artist:t.artist,primary:t.artists.first?.name ?? t.artist,album:t.album,duration:t.duration>0 ? t.duration : p.duration)
                try Task.checkCancellation()
                guard t.id==p.current?.id else {return}
                let parsed=LyricLine.parse(found?.lrc ?? "")
                syllables=parsed.enumerated().map { i,line in
                    let next=i+1<parsed.count ? parsed[i+1].time : (p.duration>line.time ? p.duration : line.time+5)
                    let cap=max(2.5,Double(line.words.split(whereSeparator:{$0.isWhitespace}).count)*0.65)
                    return TimedWord.split(line.words,start:line.time,end:min(next,line.time+cap),offsetSeconds:line.offset)
                }
                lines=parsed
                message=found?.plain ?? "Текст не найден. Попробуйте поиск на Genius."
            }catch{if !Task.isCancelled{message="Не удалось загрузить текст. Проверьте соединение или откройте Genius."}}
        }
    }
}
