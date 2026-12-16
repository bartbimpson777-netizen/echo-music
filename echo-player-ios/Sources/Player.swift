import Foundation
import CryptoKit
import AVFoundation
import MediaPlayer
import Combine
import SwiftUI
import UIKit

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

    let api = YandexAPI.shared
    let sc = SoundCloudAPI.shared

    @Published var playbackSpeed:Float = 1 {
        didSet {
            cancelStandby()
            player.defaultRate = playbackSpeed
            if isPlaying { player.rate = playbackSpeed }
        }
    }
    @Published var crossfade = UserDefaults.standard.object(forKey:"echo.fade") as? Double ?? 5 {
        didSet { UserDefaults.standard.set(crossfade,forKey:"echo.fade");cancelStandby() }
    }
    private var player = AVPlayer()
    private var standby: AVPlayer?
    private var pendingTrack: Track?
    private var pendingIndex = -1
    private var pendingVia = false
    private var pendingJob:Task<Void,Never>?
    private var overlapping = false
    private var wantsPlay = false
    private func cancelStandby() {
        pendingJob?.cancel()
        pendingJob=nil
        standby?.pause()
        standby=nil
        pendingTrack=nil
        overlapping=false
        pendingIndex = -1
        player.volume=1
    }

    private var upcoming: Int? {
        guard repeatMode != .one,queue.indices.contains(index) else { return nil }
        if shuffle && mode != .wave && queue.count>1 {
            if queue.indices.contains(pendingIndex),pendingIndex != index { return pendingIndex }
            let n=Int.random(in:0..<(queue.count-1))
            return n >= index ? n+1 : n
        }
        if index+1<queue.count { return index+1 }
        return mode != .wave && repeatMode == .all && queue.count>1 ? 0 : nil
    }
    // Warm up the second decoder close to the transition, before signed URLs expire.
    private func transitionTick() {
        guard wantsPlay, started, duration>0, player.timeControlStatus == .playing else { return }
        guard let i=upcoming else { if pendingTrack != nil {cancelStandby()};return }
        if pendingTrack != nil && (pendingIndex != i || pendingTrack != queue[i]) { cancelStandby() }
        let left=(duration-position)/Double(playbackSpeed)
        guard left < crossfade+15 else { return }
        if pendingTrack == nil {
            let t=queue[i],stamp=token
            pendingIndex=i
            pendingTrack=t
            pendingJob=Task {
                guard let (url,via)=try? await resolve(t),!Task.isCancelled,stamp==token else { return }
                let deck=AVPlayer(url:url)
                deck.volume=0
                deck.defaultRate=playbackSpeed
                pendingVia=via
                standby=deck
            }
        }
        guard let deck=standby,deck.currentItem?.status == .readyToPlay else { return }
        let newDuration=deck.currentItem?.duration.seconds ?? 0
        let limit=newDuration.isFinite && newDuration>0 ? newDuration : duration
        let span=min(crossfade,min(duration,limit)/Double(playbackSpeed)*0.45)
        guard span>0,left<=span else { return }
        if !overlapping { overlapping=true;deck.play() }
        guard deck.timeControlStatus == .playing else { return }
        let angle=min(1,max(0,1-left/span))*Double.pi/2
        player.volume=Float(cos(angle))
        deck.volume=Float(sin(angle))
    }

    private func promoteStandby()->Bool {
        guard let i=upcoming,i==pendingIndex,let t=pendingTrack,t==queue[i],
              let deck=standby,let item=deck.currentItem,item.status == .readyToPlay else { return false }
        let via=pendingVia
        standby=nil
        cancelStandby()
        if let timeObs { player.removeTimeObserver(timeObs) }
        bag.removeAll()
        player.pause()
        token += 1
        back.append(index)
        index=i
        player=deck
        player.volume=1
        viaSC=via
        let seconds=player.currentTime().seconds
        position=seconds.isFinite ? seconds : 0
        duration=t.duration
        started=false
        loadCover(t,token)
        setupObservers()
        observe(item,token)
        if wantsPlay { player.play() }
        updateNowPlaying()
        return true
    }
    func mixURL(_ track:Track) async throws -> URL {
        let (url,_) = try await resolve(track)
        guard url.scheme=="https", !url.absoluteString.lowercased().contains("m3u8") else {
            throw APIError(message:"Для этого потока недоступен DJ-режим. Выберите аудиофайл.")
        }
        return url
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
        try? AVAudioSession.sharedInstance().setActive(true)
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
            await refreshUser()
        }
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
        wantsPlay=false
        player.pause()
        player.replaceCurrentItem(with:nil)
        itemObs=nil; endObs=nil; started=false; back=[]
        queue=[]; index = -1; position=0; duration=0; mode = .normal
        coverImage=nil; waveBatch=nil; fullPlayer=false
        MPNowPlayingInfoCenter.default().nowPlayingInfo=nil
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
        finalize(ended: false)
        token += 1
        let tok = token
        cancelStandby()
        wantsPlay=true
        if MPMediaLibrary.authorizationStatus() == .authorized { MPMusicPlayerController.applicationMusicPlayer.pause() }
        player.pause()
        player.replaceCurrentItem(with: nil)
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
                player.replaceCurrentItem(with: item)
                if wantsPlay {player.play()}
            } catch {
                guard tok == token else { return }
                toast("Не удалось воспроизвести: \(error.localizedDescription)")
                fail(tok)
            }
        }
    }

    private func fail(_ tok: Int) {
        errors += 1
        guard errors < 4 else { return }
        Task {
            try? await Task.sleep(nanoseconds: 800_000_000)
            if tok == token { next(auto: true) }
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
                self.finalize(ended: true)
                if !self.promoteStandby() {self.next(auto: true)}
            }
        }
    }

    private func setupObservers() {
        let observed = player
        player.publisher(for: \.timeControlStatus).receive(on: DispatchQueue.main).sink { [weak self] s in
            Task { @MainActor in if self?.player === observed { self?.statusChanged(s) } }
        }.store(in: &bag)
        timeObs = player.addPeriodicTimeObserver(forInterval: CMTime(seconds: 0.05, preferredTimescale: 100), queue: .main) { [weak self] t in
            Task { @MainActor in
                guard let self = self, self.player === observed else { return }
                let s = t.seconds
                if s.isFinite {
                    let changed = floor(s) != floor(self.position)
                    self.position = s
                    self.transitionTick()
                    if changed { self.updateNowPlaying() }
                }
            }
        }
    }

    private func statusChanged(_ s: AVPlayer.TimeControlStatus) {
        isPlaying = s != .paused
        if overlapping && s == .waitingToPlayAtSpecifiedRate { standby?.pause() }
        if overlapping && s == .playing && wantsPlay { standby?.play() }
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
            player.play()
            return
        }
        var i = 0
        if shuffle && mode != .wave && queue.count > 1 {
            repeat { i = Int.random(in: 0..<queue.count) } while i == index
        } else {
            i = index + 1
            if i >= queue.count {
                if mode == .wave {
                    Task {
                        await ensureWave(force: true)
                        if index + 1 < queue.count { back.append(index); play(index: index + 1) }
                    }
                    return
                } else if repeatMode == .all || !auto {
                    i = 0
                } else {
                    player.pause()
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

    func resume() { if current != nil { wantsPlay=true;player.play() } }
    func pause() { wantsPlay=false;standby?.pause();player.pause() }
    func togglePlay() {
        if current == nil { Task { await startWave() }; return }
        if player.timeControlStatus == .paused { resume() } else { pause() }
    }

    func seek(to s: Double) {
        cancelStandby()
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
            if force { while waveBusy { try? await Task.sleep(nanoseconds: 200_000_000) } }
            return
        }
        if !force && queue.count - index > 2 { return }
        waveBusy = true
        defer { waveBusy = false }
        guard let last = queue.last else { return }
        do {
            let r = try await api.waveTracks(waveStation, queue: last.id)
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
        coverImage = nil
        guard let s = t.cover, let url = URL(string: s) else { return }
        Task {
            guard let (data, _) = try? await URLSession.shared.data(from: url), let img = UIImage(data: data) else { return }
            guard tok == token else { return }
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
            MPNowPlayingInfoPropertyPlaybackRate: isPlaying ? Double(playbackSpeed) : 0.0,
        ]
        if let img = coverImage {
            info[MPMediaItemPropertyArtwork] = MPMediaItemArtwork(boundsSize: img.size) { _ in img }
        }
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
