import SwiftUI
import WebKit

// MARK: - Оформление

extension View {
    func surface(_ radius: CGFloat) -> some View {
        background(Color.white.opacity(0.085), in: RoundedRectangle(cornerRadius: radius, style: .continuous))
    }
}

struct CoverView: View {
    var url: String?
    var size: CGFloat
    var radius: CGFloat = 8
    var round = false

    var body: some View {
        Group {
            if let url,let local=URL(string:url),local.isFileURL,let art=UIImage(contentsOfFile:local.path) {
                Image(uiImage:art).resizable().scaledToFill()
            } else {
                AsyncImage(url: URL(string: url ?? "")) { phase in
                    if let img = phase.image {
                        img.resizable().scaledToFill()
                    } else {
                        ZStack {
                            Color.white.opacity(0.08)
                            Image(systemName: "music.note").foregroundColor(.white.opacity(0.4))
                        }
                    }
                }
            }
        }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: round ? size / 2 : radius, style: .continuous))
    }
}

func fmtTime(_ s: Double) -> String {
    guard s.isFinite, s > 0 else { return "0:00" }
    let t = Int(s)
    return String(format: "%d:%02d", t / 60, t % 60)
}

// MARK: - Корень

struct RootView: View {
    @EnvironmentObject var look: Look
    @EnvironmentObject var p: Player

    @AppStorage("echo.welcome6") private var finished = false
    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            TabView(selection: $p.tab) {
                NavigationStack { WaveView().toolbar(.hidden,for:.navigationBar) }.tabItem { Label("Главная", systemImage: "house.fill") }.tag(1)
                SearchView().id(p.profileRevision).tabItem { Label("Поиск", systemImage: "magnifyingglass") }.tag(2)
                LibraryView().id(p.profileRevision).tabItem { Label("Музыка", systemImage: "music.note.list") }.tag(3)
                SocialRoot(friends:true).tabItem { Label("Друзья",systemImage:"person.2.fill") }.tag(5)
                SocialRoot().tabItem { Label("Профиль", systemImage: "person.fill") }.tag(4)
            }
            .tint(Color(hex:look.accent))
            .fullScreenCover(isPresented:$p.fullPlayer) {
                NowPlayingView().foregroundColor(.white)
                    .buttonStyle(.plain).presentationDragIndicator(.hidden)
            }
        }
        .overlay(alignment: .top) {
            if let t = p.toastText {
                Text(t)
                    .font(.footnote)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 16).padding(.vertical, 10)
                    .background(Color(white: 0.14), in: Capsule())
                    .padding(.horizontal, 24).padding(.top, 8)
                    .transition(.opacity)
            }
        }
        .fullScreenCover(isPresented:Binding(get:{!finished},set:{finished = !$0})) { Welcome().interactiveDismissDisabled() }

        .sheet(isPresented: $p.showLogin) {
            NavigationStack {
                LoginWebView { token in Task { await p.completeLogin(token: token) } }
                    .navigationTitle("Вход через Яндекс")
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Закрыть") { p.showLogin = false } } }
            }
        }
    }
}

// MARK: - Вход (OAuth: токен приходит во фрагменте адреса после редиректа)

struct LoginWebView: UIViewRepresentable {
    var onToken: (String) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(onToken) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let w = WKWebView(frame:.zero,configuration:config)
        w.navigationDelegate = context.coordinator
        if let u = URL(string: "https://oauth.yandex.ru/authorize?response_type=token&client_id=\(YandexAPI.clientID)&force_confirm=yes&state=\(context.coordinator.state)") {
            w.load(URLRequest(url: u))
        }
        return w
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKNavigationDelegate {
        let callback: (String) -> Void
        let state=UUID().uuidString
        var done = false
        init(_ cb: @escaping (String) -> Void) { callback = cb }

        func check(_ url: URL?) {
            guard !done,let url, url.scheme=="https",["oauth.yandex.ru","oauth.yandex.com","music.yandex.ru","music.yandex.com"].contains(url.host ?? ""),
                  let fragment=url.fragment else { return }
            var parts=URLComponents()
            parts.percentEncodedQuery=fragment
            guard parts.queryItems?.first(where:{$0.name=="state"})?.value==state,
                  let t=parts.queryItems?.first(where:{$0.name=="access_token"})?.value,!t.isEmpty else { return }
            done=true
            callback(t)
        }

        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            if navigationAction.targetFrame?.isMainFrame == true { check(navigationAction.request.url) }
            decisionHandler(done ? .cancel : .allow)
        }
        func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) { check(webView.url) }
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { check(webView.url) }
        func webView(_ webView: WKWebView, didReceiveServerRedirectForProvisionalNavigation navigation: WKNavigation!) { check(webView.url) }
    }
}

// MARK: - Экран плеера

struct NowPlayingView: View {
    @Environment(\.scenePhase) private var scene
    @EnvironmentObject var look: Look
    @EnvironmentObject var community: Community
    @State private var customize = false
    @EnvironmentObject var p: Player
    @State private var lyrics = false
    @State private var quiet = false
    @State private var artist:Track?
    @Environment(\.accessibilityReduceMotion) private var reduce
    @EnvironmentObject private var downloads:OfflineLibrary
    @State private var dragging = false
    @State private var dragValue = 0.0

    var body: some View {
        GeometryReader { geo in
            let cover = min(geo.size.width - 40, max(66, geo.size.height - 416)) * look.scale
            Group {
                if quiet {
                    Color.clear.contentShape(Rectangle()).onTapGesture { quiet=false }
                        .accessibilityLabel("Показать управление").accessibilityAddTraits(.isButton)
                } else {
                    layout(cover).transition(.opacity.combined(with:.offset(y:12)))
                }
            }
            .frame(width:geo.size.width,height:geo.size.height)
            .background { if scene != .background { backdrop.ignoresSafeArea().allowsHitTesting(false) } }
            .contentShape(Rectangle())
            .simultaneousGesture(DragGesture(minimumDistance:50).onEnded { v in
                guard !dragging, v.startLocation.y < geo.size.height-252 else { return }
                if lyrics {
                    if v.startLocation.y < 100 && v.translation.height>65 { lyrics=false }
                } else if abs(v.translation.width)>abs(v.translation.height) {
                    v.translation.width < 0 ? p.next() : p.prev()
                } else if v.translation.height > 96 { p.fullPlayer=false }
                else if v.translation.height < -85 { lyrics=true;quiet=false }
            })
            .animation(reduce || !look.motion ? nil : .easeInOut(duration:0.3),value:quiet)
            .animation(reduce || !look.motion ? nil : .easeInOut(duration:0.3),value:lyrics)
        }
    }
    private var backdrop: some View {
        GeometryReader { geo in
            ZStack {
                Color(white:0.04)
                if look.layout=="poster" || quiet {
                    if let image=p.coverImage {
                        Image(uiImage:image).resizable().scaledToFill()
                            .frame(width:geo.size.width,height:geo.size.height).clipped()
                            .id(p.current?.id).transition(.opacity)
                    } else { Aurora() }
                    if look.video && !reduce && look.motion, let track=p.current {
                        TrackVideo(track:track).id(track.id)
                    }
                    if !quiet {
                        Color.black.opacity(lyrics ? 0.65 : look.dim*0.52)
                        LinearGradient(colors:[.black.opacity(0.52),.clear,.black.opacity(0.78),.black.opacity(0.97)],startPoint:.top,endPoint:.bottom)
                    }
                } else if look.layout=="gradient" { Aurora() }
            }.frame(width:geo.size.width,height:geo.size.height).clipped()
        }.animation(reduce || !look.motion ? nil : .easeInOut(duration:0.45),value:p.current?.id)
    }
    private func layout(_ cover:CGFloat) -> some View {
            VStack(spacing: 10) {
                HStack {
                    Button { p.fullPlayer = false } label: { Image(systemName: "chevron.down").frame(width: 44, height: 44) }
                    Spacer()
                    Text(look.source ? badge : "ECHO").font(.caption.bold()).tracking(1.6).textCase(.uppercase)
                    Spacer()
                    Menu {
                        Button("Оформление") { customize = true }
                        Button("Скрыть управление") { quiet = true }
                        if let t=p.current {DownloadAction(track:t);AddToMix(track:t)}
                        if let t = p.current {
                            Button("Закрепить в профиле") { community.pin(t,player:p) }
                        }
                    } label: {
                        Image(systemName: "ellipsis").frame(width: 44, height: 44)
                    }
                }
                if let t=p.current,downloads.jobs.contains(t.id) {
                    HStack{ProgressView().controlSize(.small);Text("Скачиваю…").font(.caption)}
                } else if !downloads.notice.isEmpty, p.toastText==downloads.notice {
                    Text(downloads.notice).font(.caption).lineLimit(2)
                }
                if lyrics && scene != .background {
                    titles.layoutPriority(1)
                    Lyrics().frame(maxHeight: .infinity).clipped()
                } else {
                    Spacer(minLength: 0)
                    if look.artwork && look.layout != "poster" { coverView(cover)
                        .id(p.current?.id)
                        .scaleEffect(p.isPlaying ? 1 : 0.91)
                        .animation(reduce || !look.motion ? nil : .spring(response: 0.48, dampingFraction: 0.76), value: p.isPlaying)
                        .onTapGesture { quiet = true } }
                    Spacer(minLength: 0)
                    titles
                }
                seekBar.fixedSize(horizontal:false,vertical:true)
                controls.padding(.vertical,10).padding(.horizontal,8)
                    .background(Color.white.opacity(0.055+look.panel*0.16),in:RoundedRectangle(cornerRadius:24,style:.continuous))
                tools.fixedSize(horizontal:false,vertical:true)
            }
            .padding(.horizontal, 18).padding(.vertical, 6)
            .animation(reduce || !look.motion ? nil : .easeInOut(duration:0.4),value:p.current?.id)
            .sheet(item:$artist){ t in
                NavigationStack {
                    if t.id.hasPrefix("echo:"){ ArtistByHandle(handle:t.artist) }
                    else { ArtistChooser(track:t) }
                }.presentationDragIndicator(.visible)
            }
            .sheet(isPresented:$customize) { NavigationStack { AppearanceView() } }
            .sheet(isPresented: $showQueue) {
                NavigationStack { QueueView() }.presentationDragIndicator(.visible)
            }
    }
    private var tools: some View {
        HStack(spacing:0) {
            ctl(lyrics ? "photo" : "text.quote",on:lyrics) { lyrics.toggle() }.accessibilityLabel("Текст песни")
            Menu {
                ForEach([15,30,45,60],id:\.self) { m in Button("Через "+String(m)+" мин"){p.sleepAfter(m)} }
                if p.sleepUntil != nil { Button("Отменить"){p.sleepAfter(0)} }
            } label: {
                if let end=p.sleepUntil { Text(end,style:.timer).font(.caption.monospacedDigit()) }
                else { Image(systemName:"moon").frame(maxWidth:.infinity,minHeight:44) }
            }
            Menu {
                ForEach([0.75,1,1.25,1.5,2] as [Float],id:\.self) { speed in
                    Button(String(format:"%g×",speed)){ p.playbackSpeed=speed }
                }
            } label: { Text(String(format:"%g×",p.playbackSpeed)).frame(maxWidth:.infinity,minHeight:44) }
            ctl("list.bullet") { showQueue=true }.accessibilityLabel("Очередь")
        }.padding(.horizontal,8)
    }
    @State private var showQueue = false

    @ViewBuilder private func coverView(_ size: CGFloat) -> some View {
        Group {
            if let img = p.coverImage {
                Image(uiImage: img).resizable().scaledToFill()
            } else {
                ZStack {
                    LinearGradient(colors:[Color(hex:look.first),Color(hex:look.second)],startPoint:.topLeading,endPoint:.bottomTrailing)
                    Image(systemName: "waveform").font(.system(size: 74)).foregroundColor(.white.opacity(0.3))
                }
            }
        }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: look.radius, style: .continuous))
    }

    private var badge: String {
        guard let t = p.current else { return "" }
        let base = p.mode == .wave ? "Орбита" : "Яндекс Музыка"
        if t.independent { return "Echo · Релиз" }
        return p.viaSC ? base + " · SoundCloud (замена)" : base
    }

    private var titles: some View {
        HStack(alignment:.center) {
            if look.centered { Color.clear.frame(width:40,height:1) }
            VStack(alignment:look.centered ? .center : .leading,spacing:5) {
                Text(p.current?.title ?? "Echo Player")
                    .font(.system(size: look.titleSize, weight: .bold, design: look.rounded ? .rounded : .default)).lineLimit(1)
                Button { artist=p.current } label: {
                    Text(p.current == nil ? "Запустите Орбиту" : (p.current?.artist ?? ""))
                        .font(.system(size: 17)).foregroundColor(.white.opacity(0.8)).lineLimit(1)
                }.disabled(p.current?.artist.isEmpty != false)
                    .accessibilityHint("Открыть исполнителей трека")
            }.frame(maxWidth:.infinity,alignment:look.centered ? .center : .leading)
            if !look.centered { Spacer() }
            if let t = p.current, !t.independent {
                Button {
                    if p.user == nil { p.fullPlayer = false; p.showLogin = true }
                    else { Task { await p.toggleLike(t) } }
                } label: {
                    Image(systemName: p.liked.contains(t.id) ? "heart.fill" : "heart")
                        .font(.system(size: 22))
                        .foregroundColor(p.liked.contains(t.id) ? Color(hex:look.accent) : .white)
                        .frame(width:40,height:40)
                }
            } else if look.centered { Color.clear.frame(width:40,height:1) }
        }.frame(minHeight:52)
    }

    private var seekBar: some View {
        VStack(spacing: 2) {
            Slider(value: Binding(get: { min(max(p.duration,1),max(0,dragging ? dragValue : p.position)) },
                                  set: { dragValue = $0 }),
                   in: 0...max(p.duration, 1)) { editing in
                if editing { dragValue=p.position }
                dragging = editing
                if !editing { p.seek(to: dragValue) }
            }
            .tint(Color(hex:look.accent))
            HStack {
                Text(fmtTime(dragging ? dragValue : p.position))
                Spacer()
                Text(look.remaining ? "−"+fmtTime(p.duration-p.position) : fmtTime(p.duration))
            }
            .font(.caption).foregroundColor(.white.opacity(0.55)).monospacedDigit()
        }
    }

    private var controls: some View {
        HStack(spacing: 0) {
            ctl("shuffle",on:p.shuffle){p.toggleShuffle()}
            ctl("backward.end.fill") { p.prev() }
            Button { p.togglePlay() } label: {
                Image(systemName: p.isPlaying ? "pause.fill" : "play.fill")
                    .font(.system(size:25)).frame(width:62,height:62)
                    .foregroundColor(look.filled ? .black : .white)
                    .background(look.filled ? Color.white : .clear,in:Circle())
            }

            ctl("forward.end.fill") { p.next() }
            ctl(p.repeatMode == .one ? "repeat.1" : "repeat",on:p.repeatMode != .off){p.cycleRepeat()}
        }
        .foregroundColor(.white)
    }

    private func ctl(_ icon: String, on: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon).font(.system(size: 19)).frame(maxWidth: .infinity, minHeight: 48)
                .foregroundColor(on ? Color(hex:look.accent) : .white.opacity(0.8))
        }
    }
}

// MARK: - Мини-плеер

struct MiniPlayer: View {
    @EnvironmentObject var p: Player
    @EnvironmentObject var look: Look
    var body: some View {
        if let t = p.current {
            HStack(spacing:8) {
                Button { p.fullPlayer = true } label: {
                    HStack(spacing:12) {
                        CoverView(url:t.cover,size:42,radius:10)
                        VStack(alignment:.leading,spacing:3) {
                            Text(t.title).font(.subheadline.bold())
                            Text(t.artist).font(.caption).foregroundColor(.white.opacity(0.7))
                        }.lineLimit(1)
                        Spacer()
                    }.contentShape(Rectangle())
                }
                Button { p.togglePlay() } label: { Image(systemName:p.isPlaying ? "pause.fill" : "play.fill").frame(width:40,height:44) }
                Button { p.next() } label: { Image(systemName:"forward.fill").frame(width:40,height:44) }
            }.font(.title3).buttonStyle(.plain).foregroundColor(.white).padding(10)
            .background(Color(white:0.115))
            .overlay(alignment:.bottomLeading) {
                GeometryReader { g in
                    Color(hex:look.accent).frame(width:g.size.width*min(1,max(0,p.position/max(1,p.duration))))
                }.frame(height:3)
            }
            .clipShape(RoundedRectangle(cornerRadius:16,style:.continuous))
            .padding(.horizontal,12).padding(.vertical,6).background(Color.black)
        }
    }
}

extension View {
    func miniPlayerInset() -> some View { safeAreaInset(edge: .bottom) { MiniPlayer() } }
}

// MARK: - Списки треков

enum ListSource {
    case tracks([Track])
    case refs([String])
}

@MainActor
final class TrackListModel: ObservableObject {
    @Published var tracks: [Track] = []
    @Published var loading = true
    @Published var error: String?
    private var refs: [String] = []
    private var pos = 0
    private var started = false
    private var busy = false
    private let source: () async throws -> ListSource

    init(source: @escaping () async throws -> ListSource) { self.source = source }

    func start() async {
        guard !started else { return }
        started = true
        do {
            switch try await source() {
            case .tracks(let t): tracks = t
            case .refs(let r): refs = r; await loadMore()
            }
        } catch { self.error = error.localizedDescription }
        loading = false
    }

    func loadMore() async {
        guard !busy, pos < refs.count else { return }
        busy = true
        defer { busy = false }
        let chunk = Array(refs[pos..<min(pos + 100, refs.count)])
        pos += chunk.count
        if let t = try? await YandexAPI.shared.tracks(chunk) { tracks.append(contentsOf: t) }
    }

    var hasMore: Bool { pos < refs.count }
}

struct TrackRow: View {
    @EnvironmentObject var downloads:OfflineLibrary
    @EnvironmentObject var community: Community
    @EnvironmentObject var p: Player
    var track: Track

    var body: some View {
        HStack(spacing: 12) {
            CoverView(url: track.cover, size: 46)
            VStack(alignment: .leading, spacing: 2) {
                Text(track.title).font(.body).lineLimit(1)
                Text(track.artist + (!track.available && p.scFallback ? " · через SoundCloud" : ""))
                    .font(.footnote).foregroundColor(.white.opacity(0.55)).lineLimit(1)
            }
            Spacer()
            if downloads.jobs.contains(track.id) {ProgressView().controlSize(.small)}
            else if downloads.entries.contains(where:{$0.id==track.id}) {Image(systemName:"arrow.down.circle.fill").foregroundColor(.mint).accessibilityLabel("Скачано")}
            if p.liked.contains(track.id) { Image(systemName: "heart.fill").font(.footnote).foregroundColor(Color(red: 1, green: 0.35, blue: 0.48)) }
            Text(fmtTime(track.duration)).font(.caption).foregroundColor(.white.opacity(0.45)).monospacedDigit()
        }
        .opacity(p.canPlay(track) ? 1 : 0.4)
        .contentShape(Rectangle())
        .contextMenu {
            Button {
                community.pin(track,player:p)
            } label: { Label("Закрепить в профиле",systemImage:"pin") }
            DownloadAction(track:track)
            AddToMix(track:track)
            Button { p.enqueueNext(track) } label: { Label("Играть следующим", systemImage: "text.insert") }
            if !track.independent { Button { Task { await p.toggleLike(track) } } label: {
                Label(p.liked.contains(track.id) ? "Убрать из избранного" : "В избранное", systemImage: "heart")
            } }
        }
    }
}

struct TrackListView: View {
    @EnvironmentObject var p: Player
    @StateObject private var model: TrackListModel
    var title: String

    var playlist:PlaylistInfo?
    init(title: String, playlist:PlaylistInfo? = nil, source: @escaping () async throws -> ListSource) {
        self.title = title
        self.playlist=playlist
        _model = StateObject(wrappedValue: TrackListModel(source: source))
    }

    var body: some View {
        List {
            if let playlist { MixHeading(title:title,tracks:model.tracks,remote:playlist.cover,total:playlist.count) }
            if model.loading {
                HStack { Spacer(); ProgressView(); Spacer() }.listRowBackground(Color.clear)
            }
            if let e = model.error {
                Text(e).foregroundColor(.white.opacity(0.6)).listRowBackground(Color.clear)
            }
            ForEach(Array(model.tracks.enumerated()), id: \.offset) { i, t in
                TrackRow(track: t)
                    .listRowBackground(Color.clear)
                    .onTapGesture {
                        let ok = model.tracks.filter { p.canPlay($0) }
                        p.setQueue(ok, start: ok.firstIndex(where: { $0.id == t.id }) ?? 0)
                    }
                    .onAppear { if i >= model.tracks.count - 8 && model.hasMore { Task { await model.loadMore() } } }
            }
            if !model.loading && model.error == nil && model.tracks.isEmpty {
                Text("Здесь пока пусто").foregroundColor(.white.opacity(0.5)).listRowBackground(Color.clear)
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .navigationTitle(playlist == nil ? title : "")
        .toolbar {
            ToolbarItemGroup(placement: .navigationBarTrailing) {
                if playlist == nil { Button { p.playAll(model.tracks, shuffled: false) } label: { Image(systemName: "play.fill") }
                Button { p.playAll(model.tracks, shuffled: true) } label: { Image(systemName: "shuffle") } }
            }
        }
        .task { await model.start() }
        .miniPlayerInset()
    }
}

struct LoginPrompt: View {
    @EnvironmentObject var p: Player
    var text: String

    var body: some View {
        VStack(spacing: 16) {
            Image(systemName: "person.crop.circle.badge.questionmark").font(.system(size: 48)).foregroundColor(.white.opacity(0.4))
            Text(text).multilineTextAlignment(.center).foregroundColor(.white.opacity(0.6))
            Button("Войти через Яндекс") { p.showLogin = true }
                .padding(.horizontal, 22).padding(.vertical, 12).surface(14)
        }
        .padding(32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

// MARK: - Библиотека

struct QueueView: View {
    @EnvironmentObject var p: Player

    var body: some View {
        List {
            ForEach(Array(p.queue.enumerated()), id: \.offset) { i, t in
                TrackRow(track: t)
                    .listRowBackground(i == p.index ? Color.white.opacity(0.12) : Color.clear)
                    .onTapGesture { p.play(index: i) }
            }
            .onDelete { p.removeFromQueue(at: $0) }
            if p.queue.isEmpty { Text("Очередь пуста").foregroundColor(.white.opacity(0.5)).listRowBackground(Color.clear) }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .navigationTitle("Очередь")
        .toolbar { Button("Очистить") { p.clearQueue() } }
        .miniPlayerInset()
    }
}

struct LibraryView: View {
    @EnvironmentObject var p: Player

    var body: some View {
        NavigationStack {
            List {
                Section("Моя музыка") {
                    NavigationLink { DownloadsScreen() } label: { Label("Загрузки",systemImage:"arrow.down.circle") }
                    NavigationLink { MyMixes() } label: { Label("Мои плейлисты",systemImage:"square.grid.2x2") }
                    NavigationLink { Hub("catalog") } label: { Label("Релизы Echo",systemImage:"music.note") }
                    NavigationLink { ServicesView() } label: { Label("Сервисы", systemImage: "headphones") }
                    Button {p.tab=5} label: { Label("Люди в Echo",systemImage:"person.2") }
                    NavigationLink { TrackListView(title: "История") { .tracks(p.history) } }
                        label: { Label("История", systemImage: "clock") }
                    NavigationLink { QueueView() } label: { Label("Очередь", systemImage: "list.bullet") }
                }
                Section("Яндекс Музыка") {
                    if p.user == nil {
                        Button("Войти через Яндекс") { p.showLogin = true }
                    } else {
                        NavigationLink { TrackListView(title: "Избранное") { .refs(try await p.api.likedRefs()) } }
                            label: { Label("Избранное", systemImage: "heart.fill") }

                    }
                }
            }
            .scrollContentBackground(.hidden)
            .navigationTitle("Библиотека")
            .miniPlayerInset()
        }
    }
}

// MARK: - Орбита

struct WaveView: View {
    @EnvironmentObject var c: Community
    @EnvironmentObject var look: Look
    @EnvironmentObject var p: Player
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                Recommendations()
                if look.wave { WaveStage().buttonStyle(.plain) }
                if !p.mixes.isEmpty {
                    Text("Плейлисты").font(.title2.bold())
                    ScrollView(.horizontal,showsIndicators:false) {
                        HStack(spacing:14) {
                            ForEach(p.mixes) { mix in
                                NavigationLink { MixDetail(id:mix.id) } label: {
                                    VStack(alignment:.leading) {
                                        MixCover(title:mix.title,tracks:mix.tracks,local:mix.artURL).frame(width:145,height:145)
                                        Text(mix.title).font(.headline).lineLimit(1)
                                    }.frame(width:145)
                                }.buttonStyle(.plain)
                            }
                        }
                    }
                }
                if look.collections { HomeCollections() }
            }.padding(18).buttonStyle(.plain)
        }
        .safeAreaInset(edge:.top,spacing:0) {
                HStack {
                    Image("Brand").resizable().frame(width:38,height:38).cornerRadius(12)
                    Text("Echo").font(.title2.weight(.semibold))
                    Spacer()
                    NavigationLink { SettingsView() } label: { Image(systemName:"gearshape").frame(width:40,height:44) }
                    Button { p.tab = 4 } label: { CoverView(url:c.avatar.isEmpty ? nil : EchoSong.base+"/media/"+c.avatar,size:38,round:true) }
                }
                .padding(.horizontal,18).padding(.vertical,6)
                .background(Color.black).buttonStyle(.plain)
        }
        .miniPlayerInset()
        .task(id: p.user?.uid) { await p.loadStations() }
        .task { p.releases = await EchoSong.catalog() }
    }
}

// MARK: - Поиск

struct SearchView: View {
    @EnvironmentObject var p: Player
    @EnvironmentObject var look: Look
    @Environment(\.accessibilityReduceMotion) private var reduce
    @State private var text = ""
    @State private var result = SearchResult()
    @State private var suggestions = [Track]()
    @State private var recent = UserDefaults.standard.stringArray(forKey:"echo.queries") ?? []
    @State private var busy = false
    @State private var failed = false
    @AppStorage("echo.smart") private var smart = true
    private var query: String { text.trimmingCharacters(in:.whitespacesAndNewlines) }

    private var searchKey: [String] {
        let user = p.user?.uid ?? ""
        return [query, String(smart), user, String(p.releases.count)]
    }

    var body: some View {
        NavigationStack {
            VStack(spacing:12) {
                searchBar
                searchContent
            }
            .navigationTitle("Поиск")
            .miniPlayerInset()
            .task(id:searchKey) { await search() }
            .animation(reduce || !look.motion ? nil : .easeInOut(duration:0.25),value:suggestions)
        }
    }

    private var searchBar: some View {
        HStack {
            Image(systemName:"magnifyingglass").foregroundStyle(.secondary)
            TextField("Трек, артист или альбом",text:$text)
                .submitLabel(.search).onSubmit { remember() }
            if !text.isEmpty {
                Button { text = "" } label: { Image(systemName:"xmark.circle.fill") }
            }
            Button { smart.toggle() } label: {
                Image(systemName:"sparkles").foregroundColor(smart ? Color(hex:look.accent) : .secondary)
            }.accessibilityLabel(smart ? "Отключить похожие песни" : "Включить похожие песни")
        }.padding(15).surface(18).padding(.horizontal)
    }

    @ViewBuilder private var searchContent: some View {
        if query.isEmpty { recents }
        else if p.user == nil && result.tracks.isEmpty && !busy { LoginPrompt(text:"В Echo совпадений нет. Войдите для поиска по Яндекс Музыке") }
        else if busy { ProgressView().frame(maxHeight:.infinity) }
        else { results }
    }

    @ViewBuilder private var recents: some View {
        if recent.isEmpty {
            VStack(spacing:15) {
                Image(systemName:"music.note").font(.system(size:46)).foregroundColor(Color(hex:look.accent))
                Text("Найдите свой первый трек").font(.title3.bold())
                Text("Введите название песни или имя артиста").font(.subheadline).foregroundStyle(.secondary)
            }.frame(maxHeight:.infinity)
        } else {
            List {
                Section {
                    ForEach(recent,id:\.self) { term in
                        Button { text = term } label: { Label(term,systemImage:"clock").foregroundColor(.white) }
                    }.onDelete { recent.remove(atOffsets:$0); save() }
                } header: {
                    HStack {
                        Text("Недавние запросы")
                        Spacer()
                        Button("Очистить") { recent = []; save() }
                    }
                }
            }.listStyle(.plain)
        }
    }
    private var results: some View {
        List {
            if let first = result.tracks.first {
                TrackRow(track:first).onTapGesture { play(first) }
                if !suggestions.isEmpty {
                    SongShelf(title:"Похожие по звучанию",tracks:suggestions,onSelect:remember).padding(.vertical,8)
                }
                ForEach(Array(result.tracks.dropFirst()),id:\.id) { track in
                    TrackRow(track:track).onTapGesture { play(track) }
                }
            }
            ForEach(result.cards) { card in
                NavigationLink { destination(card).onAppear { remember() } } label: {
                    HStack {
                        CoverView(url:card.cover,size:46,round:card.kind == .artist)
                        VStack(alignment:.leading) {
                            Text(card.title).lineLimit(1)
                            Text(card.sub).font(.footnote).foregroundStyle(.secondary)
                        }
                    }
                }
            }
            if result.cards.isEmpty && result.tracks.isEmpty { Text(failed ? "Не удалось выполнить поиск" : "Ничего не найдено") }
        }.listStyle(.plain).scrollDismissesKeyboard(.interactively)
    }
    private func play(_ track:Track) {
        remember()
        let tracks = result.tracks.filter { p.canPlay($0) }
        if let index = tracks.firstIndex(of:track) { p.setQueue(tracks,start:index) }
    }
    private func save() { UserDefaults.standard.set(recent,forKey:"echo.queries") }
    private func remember() {
        guard !query.isEmpty else { return }
        recent.removeAll { $0.lowercased() == query.lowercased() }
        recent = Array(([query]+recent).prefix(15))
        save()
    }
    private func search() async {
        let key = query
        suggestions = []; result = SearchResult(); failed = false; busy = false
        guard !key.isEmpty else { return }
        let releases = p.releases.filter { ($0.title+" @"+$0.artist).localizedCaseInsensitiveContains(key) }
        guard p.user != nil else { result.tracks=releases; return }
        busy = true
        do {
            try await Task.sleep(nanoseconds:350_000_000)
            let data = try await p.api.search(key)
            try Task.checkCancellation()
            result = data; result.tracks.insert(contentsOf:releases,at:0); busy = false
            if smart, let first = data.tracks.first {
                let matches = await p.api.similar(to:first)
                try Task.checkCancellation()
                suggestions = matches
            }
        } catch { if !Task.isCancelled { busy = false; result.tracks = releases; failed = true } }
    }
    @ViewBuilder private func destination(_ c: Card) -> some View {
        switch c.kind {
        case .artist: ArtistPage(name:c.title,artistID:c.key,portrait:c.cover)
        case .album: TrackListView(title: c.title) { .tracks(try await p.api.albumTracks(c.key)) }
        case .playlist:
            TrackListView(title: c.title) {
                let parts = c.key.split(separator: ":").map(String.init)
                return .refs(try await p.api.playlistRefs(uid: parts.first ?? "", kind: parts.last ?? ""))
            }
        }
    }

}

// MARK: - Настройки

struct SettingsView: View {
    @EnvironmentObject var p: Player

    var body: some View {
        Form {
                Section { NavigationLink("Плеер и текст песен") { AppearanceView() } }
                Section("Звук") {
                    Picker("Качество потока", selection: $p.quality) {
                        Text("Высокое").tag("high")
                        Text("Экономное").tag("low")
                    }
                }
                Section {
                    Toggle("Недоступные в Яндексе — через SoundCloud", isOn: $p.scFallback)
                    TextField("client_id SoundCloud (необязательно)", text: $p.scClientID)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                } header: {
                    Text("SoundCloud")
                } footer: {
                    Text("Если client_id не задан, приложение попробует получить его со страницы soundcloud.com. Это неофициальный способ и он может перестать работать.")
                }
                Section("История") {
                    Button("Очистить историю", role: .destructive) { p.clearHistory() }
                }
            }
            .scrollContentBackground(.hidden)
            .navigationTitle("Настройки")
            .miniPlayerInset()
    }
}
