import Foundation
import CryptoKit
import AVFoundation
import MediaPlayer
import Combine
import SwiftUI
import UIKit
import ImageIO

enum ColorExtract {
    /// 24x24 пикселя обложки -> два акцентных цвета для фона
    static func colors(from image: UIImage) -> (Color, Color)? {
        guard let cg = image.cgImage else { return nil }
        let n = 24
        var pixels = [UInt8](repeating: 0, count: n * n * 4)
        var ok = false
        pixels.withUnsafeMutableBytes { buf in
            guard let ctx = CGContext(data: buf.baseAddress, width: n, height: n, bitsPerComponent: 8, bytesPerRow: n * 4,
                                      space: CGColorSpaceCreateDeviceRGB(),
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return }
            ctx.draw(cg, in: CGRect(x: 0, y: 0, width: n, height: n))
            ok = true
        }
        if !ok { return nil }
        var wr = 0.0, wg = 0.0, wb = 0.0, w = 0.0, ar = 0.0, ag = 0.0, ab = 0.0
        for i in stride(from: 0, to: pixels.count, by: 4) {
            let r = Double(pixels[i]), g = Double(pixels[i + 1]), b = Double(pixels[i + 2])
            let mx = max(r, g, b), mn = min(r, g, b)
            let s = mx > 0 ? (mx - mn) / mx : 0
            let wt = s * s * (mx / 255) + 0.03
            wr += r * wt; wg += g * wt; wb += b * wt; w += wt
            ar += r; ag += g; ab += b
        }
        let cnt = Double(n * n)
        func scale(_ r: Double, _ g: Double, _ b: Double, _ target: Double) -> Color {
            let k = target / max(r, g, b, 1)
            return Color(red: min(255, r * k) / 255, green: min(255, g * k) / 255, blue: min(255, b * k) / 255)
        }
        return (scale(wr / w, wg / w, wb / w, 150), scale(ar / cnt, ag / cnt, ab / cnt, 95))
    }
}

@MainActor
final class Player: ObservableObject {
    enum Mode { case normal, wave }
    enum Repeat { case off, all, one }

    // состояние плеера
    @Published var queue: [Track] = [] { didSet { if pendingTrack != nil { cancelStandby() } } }
    @Published var index = -1
    @Published var isPlaying = false
    @Published var position: Double = 0
    var lyricClock:Double {
        let now=player.currentTime().seconds
        return now.isFinite ? now : position
    }
    @Published var duration: Double = 0
    @Published var mode: Mode = .normal
    @Published var shuffle = false
    @Published var repeatMode: Repeat = .off
    @Published var viaSC = false
    @Published var coverImage: UIImage?
    @Published var c1 = Color(white: 0.35)
    @Published var c2 = Color(white: 0.16)

    // аккаунт и данные
    @Published var user: UserInfo?
    @Published var liked = Set<String>()
    @Published var releases = [Track]()
    @Published var history: [Track] = []
    @Published var stations: [Station] = []

    // интерфейс
    @Published var tab = 1
    @Published var fullPlayer = false
    @Published var mixes: [Mix] = [] {
        didSet {
            if let data = try? JSONEncoder().encode(mixes) { UserDefaults.standard.set(data, forKey: "mixes") }
        }
    }
    @Published var sleepUntil: Date?
    private var sleepTask: Task<Void,Never>?

    func sleepAfter(_ minutes: Int) {
        sleepTask?.cancel()
        sleepUntil = nil
        guard minutes > 0 else { return }
        sleepUntil = Date().addingTimeInterval(Double(minutes * 60))
        sleepTask = Task { [weak self] in
            do { try await Task.sleep(nanoseconds: UInt64(minutes) * 60_000_000_000) } catch { return }
            self?.pause()
            self?.sleepUntil = nil
        }
    }
    @Published var showLogin = false
    @Published var toastText: String?

    // настройки
    @Published var scFallback = true { didSet { UserDefaults.standard.set(scFallback, forKey: "scFallback") } }
    @Published var quality = "high" { didSet { UserDefaults.standard.set(quality, forKey: "quality") } }
    @Published var scClientID = "" {
        didSet {
            UserDefaults.standard.set(scClientID, forKey: "scClientID")
            sc.setManual(scClientID)
        }
    }

    let offline=OfflineLibrary()
    let api = YandexAPI.shared
    let sc = SoundCloudAPI.shared

    @Published var playbackSpeed:Float = 1 {
        didSet {
            cancelStandby()
            player.defaultRate = playbackSpeed
            if isPlaying { player.rate = playbackSpeed }
        }
    }
    private let player = AVQueuePlayer()
    private var standby: AVPlayerItem?
    private var pendingTrack: Track?
    private var pendingIndex = -1
    private var pendingVia = false
    private var pendingJob:Task<Void,Never>?
    private var wantsPlay = false
    private var interrupted = false
    private var idleUI = false
    private var handoff = UIBackgroundTaskIdentifier.invalid
    private var artwork: MPMediaItemArtwork?
    private var retryAfter = Date.distantPast

    // Only cover the network gap between items. Continuous playback uses the
    // audio background mode, not a renewing UIKit background task.
    private func beginHandoff() {
        guard idleUI, wantsPlay, !interrupted, handoff == .invalid else { return }
        handoff = UIApplication.shared.beginBackgroundTask(withName:"Echo track change") { [weak self] in
            self?.endHandoff()
        }
    }
    private func endHandoff() {
        guard handoff != .invalid else { return }
        let id = handoff
        handoff = .invalid
        UIApplication.shared.endBackgroundTask(id)
    }
    private func startAudio() {
        guard wantsPlay, !interrupted, player.currentItem != nil else { return }
        do {
            let session = AVAudioSession.sharedInstance()
            if session.category != .playback { try session.setCategory(.playback,mode:.default) }
            try session.setActive(true)
            player.play()
        } catch {
            endHandoff()
            toast("Не удалось включить звук. Нажмите воспроизведение ещё раз.")
        }
    }
    private func observeAudio() {
        let center = NotificationCenter.default
        center.publisher(for:UIApplication.didEnterBackgroundNotification).receive(on:DispatchQueue.main)
            .sink { [weak self] _ in
                guard let self else {return}
                self.idleUI=true
                if self.player.timeControlStatus != .playing { self.beginHandoff() }
                self.transitionTick()
            }.store(in:&bag)
        center.publisher(for:UIApplication.willEnterForegroundNotification).receive(on:DispatchQueue.main)
            .sink { [weak self] _ in
                self?.idleUI=false
                self?.endHandoff()
            }.store(in:&bag)
        center.publisher(for:AVAudioSession.interruptionNotification).receive(on:DispatchQueue.main)
            .sink { [weak self] notification in
                guard let self, let raw=notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
                    let kind=AVAudioSession.InterruptionType(rawValue:raw) else { return }
                if kind == .began {
                    self.interrupted=true
                    self.endHandoff()
                } else {
                    self.interrupted=false
                    let flags=notification.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
                    if AVAudioSession.InterruptionOptions(rawValue:flags).contains(.shouldResume) {
                        self.startAudio()
                    } else { self.pause() }
                }
            }.store(in:&bag)
        center.publisher(for:AVAudioSession.routeChangeNotification).receive(on:DispatchQueue.main)
            .sink { [weak self] note in
                if (note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt) == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue {
                    self?.pause()
                }
            }.store(in:&bag)
    }
    private func cancelStandby() {
        pendingJob?.cancel()
        pendingJob=nil
        retryAfter = .distantPast
        player.actionAtItemEnd = .pause
        if let item=standby, item !== player.currentItem, player.items().contains(item) {
            player.remove(item)
        }
        standby=nil
        pendingTrack=nil
        pendingIndex = -1
    }

    private var upcoming: Int? {
        guard queue.indices.contains(index) else { return nil }
        if repeatMode == .one { return index }
        if shuffle && mode != .wave && queue.count>1 {
            if queue.indices.contains(pendingIndex),pendingIndex != index { return pendingIndex }
            let n=Int.random(in:0..<(queue.count-1))
            return n >= index ? n+1 : n
        }
        if index+1<queue.count { return index+1 }
        return mode != .wave && repeatMode == .all ? 0 : nil
    }
    // One output clock. AVFoundation buffers the next item without running a second player.
    private func transitionTick() {
        guard wantsPlay, started, !interrupted, player.timeControlStatus == .playing,
              pendingTrack == nil, Date() >= retryAfter,
              duration <= 0 || (duration-position)/Double(playbackSpeed) <= (idleUI ? 90 : 45),
              let i=upcoming, let active=player.currentItem else { return }
        let track=queue[i], stamp=token
        pendingIndex=i
        pendingTrack=track
        pendingJob=Task {
            defer {
                if !Task.isCancelled, stamp==token, standby==nil {
                    pendingTrack=nil
                    pendingIndex = -1
                    retryAfter=Date().addingTimeInterval(5)
                }
            }
            guard let (url,via)=try? await resolve(track), !Task.isCancelled,
                  stamp==token, player.currentItem === active, i==upcoming else { return }
            let item=AVPlayerItem(url:url)
            guard player.canInsert(item, after:active) else { return }
            pendingVia=via
            standby=item
            player.insert(item,after:active)
            player.actionAtItemEnd = .advance
        }
    }

    private func acceptNext(_ item: AVPlayerItem, manual:Bool=false) {
        guard item === standby, item === player.currentItem, queue.indices.contains(pendingIndex),
              let track=pendingTrack, queue[pendingIndex]==track else { return }
        finalize(ended:!manual)
        if !manual && pendingIndex != index { back.append(index) }
        index=pendingIndex
        viaSC=pendingVia
        cancelStandby()
        token += 1
        position=0
        duration=track.duration
        loadCover(track,token)
        observe(item,token)
        statusChanged(player.timeControlStatus)
        if player.timeControlStatus == .paused { startAudio() }
    }

    private var bag = Set<AnyCancellable>()
    private var itemObs: AnyCancellable?
    private var endObs: AnyCancellable?
    private var timeObs: Any?
    private var token = 0
    private var started = false
    private var errors = 0
    private var back: [Int] = []
    private var waveStation = YandexAPI.waveID
    var playingStation: String { waveStation }
    private var waveBatch: String?
    private var waveBusy = false
    private var toastTask: Task<Void, Never>?

    var current: Track? { queue.indices.contains(index) ? queue[index] : nil }
    func canPlay(_ t: Track) -> Bool { t.available || scFallback }

    init() {
        let d = UserDefaults.standard
        if let data = d.data(forKey: "mixes") { mixes = (try? JSONDecoder().decode([Mix].self, from: data)) ?? [] }
        scFallback = d.object(forKey: "scFallback") as? Bool ?? true
        quality = d.string(forKey: "quality") ?? "high"
        scClientID = d.string(forKey: "scClientID") ?? ""
        if let data = d.data(forKey: "history"), let h = try? JSONDecoder().decode([Track].self, from: data) { history = h.filter { !$0.id.hasPrefix("jf:") } }
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default)
        player.audiovisualBackgroundPlaybackPolicy = .continuesIfPossible
        observeAudio()
        player.actionAtItemEnd = .pause
        setupObservers()
        setupRemote()
    }

    // MARK: - Аккаунт

    private var owner = ""
    private func scope(_ session:String) -> String {
        if session.isEmpty { return "" }
        return Data(SHA256.hash(data:Data(session.utf8))).base64EncodedString()
    }
    func bootstrap(session:String) async {
        TokenStore.migrate()
        owner=scope(session)
        if let t=TokenStore.load(owner:owner) {
            api.token=t
            offline.configure(token:t)
            await refreshUser()
        }else{offline.configure(token:nil)}
    }

    func switchAccount(_ session:String) {
        guard owner != scope(session) else { return }
        logout()
        owner=scope(session)
        UserDefaults.standard.removeObject(forKey:"echo.queries")
        UserDefaults.standard.removeObject(forKey:"orbit.station")
        clearHistory()
        profileRevision = UUID()
    }
    @Published var profileRevision = UUID()
    func completeLogin(token t: String) async {
        showLogin = false
        logout()
        api.token=t
        await refreshUser()
        guard api.token==t, let user else { return }
        offline.configure(token:t)
        TokenStore.save(t,owner:owner)
        toast("Яндекс Музыка · "+user.name)
    }
    func refreshUser() async {
        let active=api.token
        do {
            let account = try await api.status()
            guard api.token==active else { return }
            user=account
            await loadLiked()
        } catch {
            guard api.token==active else { return }
            if let e=error as? APIError, [401,403].contains(e.status) { logout() }
            toast("Яндекс · "+error.localizedDescription)
        }
    }

    func logout() {
        token += 1
        cancelStandby()
        pause()
        artwork=nil
        player.removeAllItems()
        itemObs=nil; endObs=nil; started=false; back=[]
        queue=[]; index = -1; position=0; duration=0; mode = .normal
        coverImage=nil; waveBatch=nil; fullPlayer=false
        MPNowPlayingInfoCenter.default().nowPlayingInfo=nil
        offline.unlink()
        api.token = nil
        TokenStore.clear()
        user = nil; liked = []; stations = []
    }

    func loadLiked() async {
        let active=api.token
        if let refs = try? await api.likedRefs(),active==api.token {
            liked = Set(refs.map { String($0.split(separator: ":").first ?? "") })
        }
    }

    func toggleLike(_ t: Track) async {
        guard !t.independent else { return }
        guard user != nil else { showLogin = true; return }
        let active=api.token
        let on = !liked.contains(t.id)
        if on { liked.insert(t.id) } else { liked.remove(t.id) }
        do { try await api.like(t.id, on) } catch {
            guard active==api.token else { return }
            if on { liked.remove(t.id) } else { liked.insert(t.id) }
            toast("Не удалось изменить: \(error.localizedDescription)")
        }
    }

    func loadStations() async {
        guard user != nil, stations.isEmpty else { return }
        let active=api.token
        if let list=try? await api.stations(), active==api.token { stations=list }
    }

    // MARK: - Очередь

    func setQueue(_ tracks: [Track], start: Int) {
        guard !tracks.isEmpty else { return }
        finalize(ended: false)
        mode = .normal
        queue = tracks
        back = []
        play(index: min(max(start, 0), tracks.count - 1))
    }

    func playAll(_ tracks: [Track], shuffled: Bool) {
        var list = tracks.filter { canPlay($0) }
        if shuffled { list.shuffle() }
        if list.isEmpty { toast("Нет треков для воспроизведения"); return }
        setQueue(list, start: 0)
    }

    func enqueueNext(_ t: Track) {
        if queue.isEmpty { setQueue([t], start: 0); return }
        queue.insert(t, at: index + 1)
        toast("Следующим в очереди: \(t.title)")
    }

    func removeFromQueue(at offsets: IndexSet) {
        for i in offsets.sorted(by: >) where i != index {
            queue.remove(at: i)
            if i < index { index -= 1 }
        }
    }

    func clearQueue() {
        if let c = current { queue = [c]; index = 0 } else { queue = []; index = -1 }
        back = []
    }

    // MARK: - Воспроизведение

    private func resolve(_ t: Track) async throws -> (URL, Bool) {
        if let local=offline.entry(t.id) {return (local.audio,false)}
        if t.independent {
            guard let url = EchoSong.audioURL(t.id) else { throw APIError(message: "Недоступная запись") }
            return (url, false)
        }
        guard user != nil,api.token != nil else { throw APIError(message:"Войдите в Яндекс Музыку") }
        var ymErr: Error = APIError(message: "Трек недоступен в Яндекс Музыке")
        if t.available {
            do { return (try await api.streamURL(t.id, quality: quality), false) } catch { ymErr = error }
        }
        guard scFallback else { throw ymErr }
        do {
            let u = try await sc.findStream(title: t.title, artist: t.artist, duration: t.duration)
            return (u, true)
        } catch {
            throw APIError(message: "\(ymErr.localizedDescription); \(error.localizedDescription)")
        }
    }

    func play(index i: Int) {
        guard queue.indices.contains(i) else { return }
        if i==pendingIndex,let item=standby,item.status != .failed {
            wantsPlay=true
            if player.currentItem !== item { player.advanceToNextItem() }
            acceptNext(item,manual:true)
            return
        }
        finalize(ended: false)
        token += 1
        let tok = token
        cancelStandby()
        wantsPlay=true
        beginHandoff()
        if MPMediaLibrary.authorizationStatus() == .authorized { MPMusicPlayerController.applicationMusicPlayer.pause() }
        player.pause()
        player.removeAllItems()
        index = i; started = false; position = 0; viaSC = false
        let t = queue[i]
        duration = t.duration
        loadCover(t, tok)
        updateNowPlaying()
        Task {
            do {
                let (url, via) = try await resolve(t)
                guard tok == token else { return }
                viaSC = via
                if via { toast("Играю через SoundCloud") }
                let item = AVPlayerItem(url: url)
                observe(item, tok)
                player.insert(item, after:nil)
                startAudio()
            } catch {
                guard tok == token else { return }
                toast("Не удалось воспроизвести: \(error.localizedDescription)")
                fail(tok)
            }
        }
    }

    private func fail(_ tok: Int) {
        errors += 1
        guard errors < 4 else { pause();return }
        Task {
            try? await Task.sleep(nanoseconds: 800_000_000)
            if tok == token && wantsPlay && !interrupted { next(auto: true) }
        }
    }

    private func observe(_ item: AVPlayerItem, _ tok: Int) {
        itemObs = item.publisher(for: \.status).receive(on: DispatchQueue.main).sink { [weak self] st in
            Task { @MainActor in
                guard let self = self, tok == self.token else { return }
                if st == .failed {
                    self.toast("Ошибка потока: \(item.error?.localizedDescription ?? "")")
                    self.fail(tok)
                } else if st == .readyToPlay {
                    let d = item.duration.seconds
                    if d.isFinite && d > 0 { self.duration = d }
                    self.updateNowPlaying()
                }
            }
        }
        endObs = NotificationCenter.default.publisher(for: .AVPlayerItemDidPlayToEndTime, object: item).sink { [weak self] _ in
            Task { @MainActor in
                guard let self = self, tok == self.token else { return }
                // The currentItem observation owns the automatic handoff.
                if self.standby != nil && self.player.actionAtItemEnd == .advance { return }
                guard self.wantsPlay, !self.interrupted else { return }
                self.beginHandoff()
                self.finalize(ended: true)
                self.next(auto: true)
            }
        }
    }

    private func setupObservers() {
        player.publisher(for: \.currentItem).receive(on: DispatchQueue.main).sink { [weak self] item in
            guard let item else { return }
            self?.acceptNext(item)
        }.store(in:&bag)
        let observed = player
        player.publisher(for: \.timeControlStatus).receive(on: DispatchQueue.main).sink { [weak self] s in
            Task { @MainActor in if self?.player === observed { self?.statusChanged(s) } }
        }.store(in: &bag)
        timeObs = player.addPeriodicTimeObserver(forInterval: CMTime(seconds: 0.05, preferredTimescale: 100), queue: .main) { [weak self] t in
            Task { @MainActor in
                guard let self = self, self.player === observed else { return }
                let s = observed.currentTime().seconds
                if s.isFinite {
                    let changed = floor(s) != floor(self.position)
                    if self.idleUI && !changed { return }
                    self.position = s
                    if self.standby?.status == .failed && self.standby !== observed.currentItem {
                        self.cancelStandby()
                        self.retryAfter=Date().addingTimeInterval(5)
                    }
                    self.transitionTick()

                }
            }
        }
    }

    private func statusChanged(_ s: AVPlayer.TimeControlStatus) {
        if s == .playing { endHandoff() }
        isPlaying = s != .paused
        if let item=standby, item === player.currentItem { return }
        updateNowPlaying()
        guard s == .playing, !started, let t = current else { return }
        started = true
        errors = 0
        addHistory(t)
        if !t.independent && mode == .wave && !viaSC && user != nil {
            let st = waveStation, b = waveBatch
            Task { await api.waveFeedback(st, type: "trackStarted", trackId: t.id, seconds: 0, batch: b) }
        }
        Task { await ensureWave(force: false) }
    }

    // отчёт о прослушивании в Яндекс
    private func finalize(ended: Bool) {
        guard started, let t = current else { return }
        started = false
        guard !t.independent, user != nil, !viaSC else { return }
        let sec = position
        let isWave = mode == .wave, st = waveStation, b = waveBatch
        Task {
            if sec >= 5 { await api.playAudio(t, seconds: sec) }
            if isWave { await api.waveFeedback(st, type: ended ? "trackFinished" : "skip", trackId: t.id, seconds: sec, batch: b) }
        }
    }

    func next(auto: Bool = false) {
        guard !queue.isEmpty else { return }
        if auto && repeatMode == .one {
            player.seek(to: .zero)
            startAudio()
            return
        }
        var i = 0
        if shuffle && mode != .wave && queue.count > 1 {
            if pendingIndex >= 0 && pendingIndex != index { i=pendingIndex }
            else { repeat { i = Int.random(in: 0..<queue.count) } while i == index }
        } else {
            i = index + 1
            if i >= queue.count {
                if mode == .wave {
                    let stamp=token
                    Task {
                        await ensureWave(force: true)
                        guard stamp==token, !auto || wantsPlay else {return}
                        if index + 1 < queue.count { back.append(index); play(index: index + 1) }
                        else { endHandoff() }
                    }
                    return
                } else if repeatMode == .all || !auto {
                    i = 0
                } else {
                    pause()
                    return
                }
            }
        }
        back.append(index)
        play(index: i)
    }

    func prev() {
        guard !queue.isEmpty else { return }
        if position > 3 { seek(to: 0); return }
        if let b = back.popLast() { play(index: b) }
        else if index > 0 { play(index: index - 1) }
        else if repeatMode == .all { play(index: queue.count - 1) }
        else { seek(to: 0) }
    }

    func resume() { if current != nil { interrupted=false;wantsPlay=true;startAudio() } }
    func pause() { wantsPlay=false;player.pause();endHandoff() }
    func togglePlay() {
        if current == nil { Task { await startWave() }; return }
        if player.timeControlStatus == .paused { resume() } else { pause() }
    }

    func seek(to s: Double) {
        if duration-s>60 { cancelStandby() }
        player.seek(to: CMTime(seconds: s, preferredTimescale: 600))
        position = s
        updateNowPlaying()
    }

    func toggleShuffle() {
        if mode == .wave { toast("В «Орбите» перемешивание не нужно"); return }
        cancelStandby()
        shuffle.toggle()
    }

    func cycleRepeat() {
        cancelStandby()
        switch repeatMode {
        case .off: repeatMode = .all
        case .all: repeatMode = .one
        case .one: repeatMode = .off
        }
    }

    // MARK: - Орбита

    func startWave(_ station: String = YandexAPI.waveID) async {
        guard user != nil else { showLogin = true; return }
        toast("Запускаю Орбиту…")
        do {
            let r = try await api.waveStart(station)
            guard !r.tracks.isEmpty else { toast("Орбита пока пуста"); return }
            finalize(ended: false)
            mode = .wave; waveStation = station; waveBatch = r.batch
            queue = r.tracks; back = []; shuffle = false
            tab = 1
            play(index: 0)
        } catch {
            toast(error.localizedDescription)
        }
    }

    private func ensureWave(force: Bool) async {
        guard mode == .wave else { return }
        if waveBusy {
            if force { while waveBusy && !Task.isCancelled { try? await Task.sleep(nanoseconds: 200_000_000) } }
            return
        }
        if !force && queue.count - index > 2 { return }
        waveBusy = true
        defer { waveBusy = false }
        guard let last = queue.last else { return }
        do {
            let station=waveStation
            let r = try await api.waveTracks(station, queue: last.id)
            guard mode == .wave, waveStation == station, queue.last?.id == last.id else {return}
            waveBatch = r.batch
            let have = Set(queue.map { $0.id })
            queue.append(contentsOf: r.tracks.filter { !have.contains($0.id) })
            if index > 30 {          // не копим историю волны в памяти
                let drop = index - 10
                queue.removeFirst(drop)
                index -= drop
                back = back.map { $0 - drop }.filter { $0 >= 0 }
            }
        } catch { /* повторим при следующем треке */ }
    }

    // MARK: - История, обложка, системные элементы

    private func addHistory(_ t: Track) {
        history.removeAll { $0.id == t.id }
        history.insert(t, at: 0)
        if history.count > 150 { history = Array(history.prefix(150)) }
        if let d = try? JSONEncoder().encode(history) { UserDefaults.standard.set(d, forKey: "history") }
    }

    func clearHistory() {
        history = []
        UserDefaults.standard.removeObject(forKey: "history")
    }

    private func loadCover(_ t: Track, _ tok: Int) {
        artwork=nil
        coverImage = nil
        guard let s=offline.entry(t.id)?.track.cover ?? t.cover,let url=URL(string:s) else{return}
        Task {
            let raw:Data?
            if url.isFileURL { raw=try? Data(contentsOf:url) }
            else {raw=try? await URLSession.shared.data(from:url).0}
            guard let data=raw,tok==token,
                  let source=CGImageSourceCreateWithData(data as CFData,nil),
                  let thumb=CGImageSourceCreateThumbnailAtIndex(source,0,[
                    kCGImageSourceCreateThumbnailFromImageAlways:true,
                    kCGImageSourceCreateThumbnailWithTransform:true,
                    kCGImageSourceThumbnailMaxPixelSize:960
                  ] as CFDictionary) else {return}
            let img=UIImage(cgImage:thumb)
            artwork=MPMediaItemArtwork(boundsSize:img.size) { _ in img }
            coverImage = img
            if let cols = ColorExtract.colors(from: img) { c1 = cols.0; c2 = cols.1 }
            updateNowPlaying()
        }
    }

    private func updateNowPlaying() {
        guard let t = current else {
            MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
            return
        }
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: t.title,
            MPMediaItemPropertyArtist: t.artist,
            MPMediaItemPropertyAlbumTitle: t.album,
            MPMediaItemPropertyPlaybackDuration: duration,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: position,
            MPNowPlayingInfoPropertyPlaybackRate: player.timeControlStatus == .playing ? Double(playbackSpeed) : 0.0,
        ]
        if let artwork { info[MPMediaItemPropertyArtwork] = artwork }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    }

    private func setupRemote() {
        let c = MPRemoteCommandCenter.shared()
        c.playCommand.addTarget { [weak self] _ in Task { @MainActor in self?.resume() }; return .success }
        c.pauseCommand.addTarget { [weak self] _ in Task { @MainActor in self?.pause() }; return .success }
        c.togglePlayPauseCommand.addTarget { [weak self] _ in Task { @MainActor in self?.togglePlay() }; return .success }
        c.nextTrackCommand.addTarget { [weak self] _ in Task { @MainActor in self?.next() }; return .success }
        c.previousTrackCommand.addTarget { [weak self] _ in Task { @MainActor in self?.prev() }; return .success }
        c.changePlaybackPositionCommand.addTarget { [weak self] e in
            if let e = e as? MPChangePlaybackPositionCommandEvent {
                let t = e.positionTime
                Task { @MainActor in self?.seek(to: t) }
            }
            return .success
        }
    }

    func toast(_ s: String) {
        toastText = s
        toastTask?.cancel()
        toastTask = Task {
            try? await Task.sleep(nanoseconds: 3_200_000_000)
            if !Task.isCancelled { toastText = nil }
        }
    }
}
