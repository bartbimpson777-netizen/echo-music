import SwiftUI
import AVFoundation
import UniformTypeIdentifiers

struct FadeControl:View {
    @EnvironmentObject var p:Player
    var body: some View {
        VStack {
            HStack {
                Text("Переход между треками")
                Spacer()
                Text(p.crossfade == 0 ? "Без наложения" : "\(Int(p.crossfade)) с").foregroundStyle(.secondary)
            }
            Slider(value:$p.crossfade,in:0...12,step:1).accessibilityLabel("Длительность перехода")
        }
    }
}

private struct Clip {
    let audio: AVAudioPCMBuffer
    let peaks:[CGFloat]
    static func decode(_ url:URL) throws -> Clip {
        let granted=url.startAccessingSecurityScopedResource()
        defer { if granted { url.stopAccessingSecurityScopedResource() } }
        let source=try AVAudioFile(forReading:url,commonFormat:.pcmFormatFloat32,interleaved:false)
        let format=source.processingFormat
        guard source.length>0, format.channelCount<=2,source.length<=18_000_000,
              let buffer=AVAudioPCMBuffer(pcmFormat:format,frameCapacity:AVAudioFrameCount(source.length)) else {
            throw APIError(message:"Выберите моно или стерео до 6 минут при 48 кГц")
        }
        try source.read(into:buffer)
        guard buffer.frameLength>=96,let samples=buffer.floatChannelData?[0] else { throw APIError(message:"Пустая запись") }
        var values=[CGFloat]()
        let size=Int(buffer.frameLength)/96
        for n in 0..<96 {
            var peak:Float=0
            for i in stride(from:n*size,to:(n+1)*size,by:max(1,size/260)) { peak=max(peak,abs(samples[i])) }
            values.append(CGFloat(min(1,sqrt(peak))))
        }
        return Clip(audio:buffer,peaks:values)
    }
}

@MainActor private final class Deck:ObservableObject {
    let engine=AVAudioEngine()
    let node=AVAudioPlayerNode()
    let pitch=AVAudioUnitTimePitch()
    let room=AVAudioUnitReverb()
    @Published var clip:Clip?
    @Published var title=""
    @Published var message=""
    @Published var busy=false
    @Published var playing=false
    @Published var looping=false
    @Published var backwards=false
    @Published var speed:Float=1 {didSet{pitch.rate=speed}}
    @Published var shift:Float=0 {didSet{pitch.pitch=shift*100}}
    @Published var wet:Float=0 {didSet{room.wetDryMix=wet}}
    private var queued=false
    private var version=UUID()
    private var loadJob:Task<Void,Never>?
    init() {
        engine.attach(node)
        engine.attach(pitch)
        engine.attach(room)
        room.loadFactoryPreset(.mediumHall)
        room.wetDryMix=0
    }
    func load(title label:String,file:URL?=nil,track:Track?=nil,player:Player) {
        guard !busy else {return}
        stop()
        message=""
        busy=true
        clip=nil
        loadJob=Task {
            defer {busy=false}
            do {
                var temp:URL?
                defer {if let temp {try? FileManager.default.removeItem(at:temp)}}
                let url:URL
                if let file {url=file}
                else if let track {
                    let source=try await player.mixURL(track)
                    let (local,response)=try await URLSession.shared.download(from:source)
                    temp=local
                    guard (response as? HTTPURLResponse)?.statusCode==200,
                          response.expectedContentLength<=64*1024*1024,
                          !(response.mimeType ?? "").contains("mpegurl") else {
                        throw APIError(message:"Нужен обычный аудиофайл до 64 МБ")
                    }
                    url=local
                } else { return }
                try Task.checkCancellation()
                let next=try await Task.detached(priority:.userInitiated){try Clip.decode(url)}.value
                try Task.checkCancellation()
                engine.stop()
                engine.disconnectNodeOutput(node)
                engine.disconnectNodeOutput(pitch)
                engine.disconnectNodeOutput(room)
                let format=next.audio.format
                engine.connect(node,to:pitch,format:format)
                engine.connect(pitch,to:room,format:format)
                engine.connect(room,to:engine.mainMixerNode,format:format)
                title=label
                clip=next
                backwards=false
                resetFX()
            } catch { if !Task.isCancelled {message="Не удалось загрузить. "+error.localizedDescription} }
        }
    }
    func resetFX(){speed=1;shift=0;wet=0}
    func stop(){
        version=UUID()
        node.stop()
        playing=false
        queued=false
    }
    func shutdown(){loadJob?.cancel();stop();engine.stop()}
    func toggle(){
        guard let clip else {return}
        if playing {node.pause();playing=false;return}
        do {
            if !engine.isRunning {try engine.start()}
            if !queued {
                let stamp=UUID()
                version=stamp
                queued=true
                node.scheduleBuffer(clip.audio,at:nil,options:looping ? .loops : [],completionCallbackType:.dataPlayedBack){[weak self] _ in
                    Task { @MainActor in
                        guard let self, self.version==stamp,!self.looping else {return}
                        self.stop()
                    }
                }
            }
            node.play()
            playing=true
        } catch {message=error.localizedDescription}
    }
    func reverse(){
        guard let data=clip?.audio,let channels=data.floatChannelData else {return}
        let resume=playing
        stop()
        // The player has released the scheduled buffer. Reverse PCM, never compressed bytes.
        for channel in 0..<Int(data.format.channelCount) {
            let buffer=UnsafeMutableBufferPointer(start:channels[channel],count:Int(data.frameLength))
            var samples=buffer
            samples.reverse()
        }
        backwards.toggle()
        if resume {toggle()}
    }
    func progress()->CGFloat {
        guard let clip,let render=node.lastRenderTime,let t=node.playerTime(forNodeTime:render) else {return 0}
        let frames=Int64(clip.audio.frameLength)
        return CGFloat(max(0,t.sampleTime)%frames)/CGFloat(frames)
    }
}

private struct DeckPanel:View {
    @ObservedObject var deck:Deck
    @EnvironmentObject var p:Player
    let name:String
    let color:Color
    @State private var choosing=false
    private var options: some View {
        Menu {
            Button("Выбрать аудиофайл"){choosing=true}
            ForEach(Array(p.queue.enumerated().dropFirst(max(0,p.index)).prefix(12)),id:\.offset) { _,track in
                Button(track.title+" · "+track.artist) {deck.load(title:track.title,track:track,player:p)}
            }
        } label: {
            HStack {
                Text(name).font(.headline).foregroundStyle(.black).frame(width:30,height:30).background(color,in:Circle())
                Text(deck.clip == nil ? "Выбрать трек" : deck.title).lineLimit(1).font(.headline)
                Spacer()
                if deck.busy {ProgressView()} else {Image(systemName:"plus")}
            }.frame(minHeight:42)
        }.disabled(deck.busy)
    }
    var body:some View {
        VStack(spacing:8) {
            options
            if !deck.message.isEmpty { Text(deck.message).font(.caption).foregroundStyle(.secondary) }
            if let clip=deck.clip {
                TimelineView(.periodic(from:.now,by:0.1)) { _ in
                    let progress=deck.progress()
                    Canvas { context,size in
                        let step=size.width/96
                        for i in 0..<96 {
                            let peak=clip.peaks[deck.backwards ? 95-i : i]
                            let height=max(2,size.height*peak)
                            let rect=CGRect(x:CGFloat(i)*step,y:(size.height-height)/2,width:step*0.68,height:height)
                            context.fill(Path(rect),with:.color(CGFloat(i)/96<progress ? color : color.opacity(0.35)))
                        }
                    }.frame(height:38)
                }
                HStack(spacing:18) {
                    Button {deck.toggle()} label: {
                        Image(systemName:deck.playing ? "pause.fill":"play.fill").frame(width:44,height:44).background(color,in:Circle()).foregroundColor(.black)
                    }.accessibilityLabel("Пуск или пауза")
                    Button("Cue"){deck.stop()}
                    Button("Реверс"){deck.reverse()}.foregroundColor(deck.backwards ? color : .white)
                    Button {deck.stop();deck.looping.toggle()} label: {
                        Image(systemName:"repeat").foregroundColor(deck.looping ? color : .white)
                    }.accessibilityLabel("Цикл")
                    Button {deck.resetFX()} label:{Image(systemName:"arrow.counterclockwise")}.accessibilityLabel("Сброс эффектов")
                }.font(.subheadline)
                adjust("Темп",$deck.speed,0.5...2,0.05,String(format:"%.2f×",deck.speed))
                adjust("Питч",$deck.shift,-12...12,1,String(format:"%+.0f",deck.shift))
                adjust("Реверб",$deck.wet,0...70,1,"\(Int(deck.wet))%")
            }
        }.padding(14).surface(22).tint(color).buttonStyle(.plain)
        .fileImporter(isPresented:$choosing,allowedContentTypes:[.audio]) { result in
            if case .success(let url)=result {deck.load(title:url.deletingPathExtension().lastPathComponent,file:url,player:p)}
        }
    }
    private func adjust(_ title:String,_ binding:Binding<Float>,_ range:ClosedRange<Float>,_ step:Float,_ text:String)->some View {
        HStack {
            Text(title).frame(width:54,alignment:.leading)
            Slider(value:binding,in:range,step:step).accessibilityLabel(title)
            Text(text).monospacedDigit().frame(width:48)
        }.font(.caption)
    }
}

struct DJView:View {
    @EnvironmentObject var p:Player
    @Environment(\.dismiss) var dismiss
    @StateObject private var a=Deck()
    @StateObject private var b=Deck()
    @State private var mix=0.5
    @State private var resume=false
    private func balance() {
        a.engine.mainMixerNode.outputVolume=Float(cos(mix*Double.pi/2))*0.85
        b.engine.mainMixerNode.outputVolume=Float(sin(mix*Double.pi/2))*0.85
    }
    var body:some View {
        VStack(spacing:12) {
            HStack {
                Text("DJ-режим").font(.title2.bold())
                Spacer()
                Button("Готово"){dismiss()}
            }.padding(.horizontal)
            ScrollView {
                VStack(spacing:14) {
                    FadeControl().padding(.horizontal)
                    Text("Для ручного микса добавьте два файла или треки из очереди. Запустите обе деки и плавно сдвигайте баланс.").font(.footnote).foregroundStyle(.secondary)
                    DeckPanel(deck:a,name:"A",color:Color(hex:"#FF9675"))
                    DeckPanel(deck:b,name:"B",color:Color(hex:"#90D9FF"))
                }.padding(.horizontal)
            }
            HStack {
                Text("A").foregroundColor(Color(hex:"#FF9675"))
                Slider(value:$mix,in:0...1).tint(Color(hex:"#FF9675")).onChange(of:mix){_ in balance()}.accessibilityLabel("Баланс дек")
                Text("B").foregroundColor(Color(hex:"#90D9FF"))
            }.padding(.horizontal,24)
        }.padding(.vertical).background(Color(white:0.04))
        .onAppear {resume=p.isPlaying;p.pause();balance()}
        .onDisappear {a.shutdown();b.shutdown();if resume {p.resume()} }
    }
}
