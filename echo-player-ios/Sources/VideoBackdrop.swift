import SwiftUI
import AVFoundation

// Backdrops are never used as audio sources and are discarded off screen.
struct VideoBackdrop: UIViewRepresentable {
    let url:URL
    let playing:Bool
    let speed:Float

    final class Surface:UIView {
        override class var layerClass:AnyClass { AVPlayerLayer.self }
        let video=AVQueuePlayer()
        var looper:AVPlayerLooper?
        func start(_ url:URL) {
            guard let output=layer as? AVPlayerLayer else { return }
            output.videoGravity = .resizeAspectFill
            video.isMuted=true
            video.volume=0
            video.allowsExternalPlayback=false
            video.audiovisualBackgroundPlaybackPolicy = .pauses
            output.player=video
            looper=AVPlayerLooper(player:video,templateItem:AVPlayerItem(url:url))
        }
    }
    func makeUIView(context:Context)->Surface {
        let view=Surface()
        view.start(url)
        return view
    }
    func updateUIView(_ view:Surface,context:Context){
        let rate:Float=playing ? speed : 0
        if view.video.rate != rate { view.video.rate=rate }
    }
    static func dismantleUIView(_ view:Surface,coordinator:()){
        view.video.pause()
        view.looper?.disableLooping()
        view.video.removeAllItems()
    }
}

struct TrackVideo:View {
    @EnvironmentObject var p:Player
    @Environment(\.scenePhase) var phase
    let track:Track
    @State private var url:URL?
    var body:some View {
        ZStack {
            if let url, phase == .active {
                VideoBackdrop(url:url,playing:p.isPlaying,speed:p.playbackSpeed).id(url)
            }
        }.task(id:track.id){
            url=nil
            var raw=track.clip
            if raw==nil && !track.independent && p.user != nil {
                raw=try? await p.api.tracks([track.id]).first(where:{$0.id==track.id})?.clip
                if raw==nil, !track.title.isEmpty, !track.artist.isEmpty, !Task.isCancelled,
                   let result=try? await p.api.search(track.artist+" "+track.title) {
                    raw=result.tracks.first {
                        $0.clip != nil && $0.title.caseInsensitiveCompare(track.title) == .orderedSame &&
                        $0.artist.caseInsensitiveCompare(track.artist) == .orderedSame
                    }?.clip
                }
            }
            if raw==nil && track.id.hasPrefix("echo:") {
                let list=await EchoSong.catalog()
                raw=list.first(where:{$0.id==track.id})?.clip
            }
            guard !Task.isCancelled, let raw, !raw.isEmpty else { return }
            if raw.range(of:"^[0-9a-f]{64}$",options:.regularExpression) != nil {
                url=URL(string:EchoSong.base+"/media/"+raw)
            } else {
                let uri=raw.replacingOccurrences(of:"%%",with:"orig").trimmingCharacters(in:CharacterSet(charactersIn:"/"))
                guard let video=URL(string:uri.hasPrefix("https://") ? uri : "https://"+uri),
                      let host=video.host, host.hasSuffix(".yandex.net") || host.hasSuffix(".yandex.ru") || host.hasSuffix(".yandex.com") else { return }
                url=video
            }
        }
    }
}
