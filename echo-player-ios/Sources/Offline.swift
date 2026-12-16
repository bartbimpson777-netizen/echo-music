import SwiftUI
import AVFoundation
import CryptoKit

@MainActor final class OfflineLibrary:ObservableObject {
    struct Entry:Identifiable {
        var track:Track
        var audio:URL
        var bytes:Int64
        var id:String {track.id}
    }
    @Published private(set) var entries:[Entry]=[]
    @Published private(set) var jobs:Set<String>=[]
    @Published var notice=""
    private let root=FileManager.default.urls(for:.applicationSupportDirectory,in:.userDomainMask)[0].appendingPathComponent("Offline",isDirectory:true)
    private var scope=""
    private var revision=UUID()
    private var work:[String:Task<Void,Never>]=[:]
    private var pending:[Track]=[]
    private let fm=FileManager.default
    private func key(_ value:String)->String {
        SHA256.hash(data:Data(value.utf8)).map{String(format:"%02x",$0)}.joined()
    }
    func configure(token:String?) {
        let next=token.map(key) ?? ""
        if scope != next {
            revision=UUID()
            work.values.forEach{$0.cancel()};work=[:];pending=[];jobs=[]
            scope=next
        }
        var records=[Entry]()
        let folders=(try? fm.contentsOfDirectory(at:root,includingPropertiesForKeys:nil)) ?? []
        for folder in folders {
            guard folder.lastPathComponent=="public" || folder.lastPathComponent==scope else {continue}
            for item in (try? fm.contentsOfDirectory(at:folder,includingPropertiesForKeys:nil)) ?? [] {
                if item.lastPathComponent.hasPrefix("partial-") {if jobs.isEmpty {try? fm.removeItem(at:item)};continue}
                if let entry=read(item) {records.append(entry)}
            }
        }
        entries=records.sorted{$0.track.title.localizedStandardCompare($1.track.title) == .orderedAscending}
    }
    func unlink(){
        let previous=scope
        configure(token:nil)
        if !previous.isEmpty {try? fm.removeItem(at:root.appendingPathComponent(previous))}
    }
    private func read(_ folder:URL)->Entry? {
        guard let raw=try? Data(contentsOf:folder.appendingPathComponent("track.json")),
              var track=try? JSONDecoder().decode(Track.self,from:raw),
              key(track.id)==folder.lastPathComponent else{return nil}
        let art=folder.appendingPathComponent("cover.jpg")
        if fm.fileExists(atPath:art.path) {track.cover=art.absoluteString}
        for name in ["audio.mp3","audio.m4a"] {
            let url=folder.appendingPathComponent(name)
            if let size=try? url.resourceValues(forKeys:[.fileSizeKey]).fileSize,size>0 {
                return Entry(track:track,audio:url,bytes:Int64(size))
            }
        }
        return nil
    }
    func entry(_ id:String)->Entry? {
        entries.first{$0.id==id && fm.fileExists(atPath:$0.audio.path)}
    }
    func remove(_ id:String){
        guard let item=entries.first(where:{$0.id==id}) else{return}
        do {
            try fm.removeItem(at:item.audio.deletingLastPathComponent())
            entries.removeAll{$0.id==id};notice="Удалено из загрузок"
        } catch {notice="Не удалось удалить запись"}
    }
    func cancel(_ id:String){
        pending.removeAll{$0.id==id}
        if let task=work[id]{task.cancel()}else{jobs.remove(id)}
    }
    func enqueue(_ tracks:[Track]){
        for track in tracks where entry(track.id)==nil && !jobs.contains(track.id) {
            guard EchoSong.audioURL(track.id) != nil || (!scope.isEmpty && !track.independent && track.available) else {
                notice="Для загрузки из Яндекс Музыки войдите в свой аккаунт";continue
            }
            jobs.insert(track.id);pending.append(track)
        }
        pump()
    }
    private func pump(){
        guard work.count<2,!pending.isEmpty else {return}
        let t=pending.removeFirst(),current=revision
        work[t.id]=Task {
            defer {
                if current==revision {work[t.id]=nil;jobs.remove(t.id);pump()}
            }
            do {
                try await store(t)
                if !Task.isCancelled {notice="Скачано · "+t.title}
            }catch{
                if !Task.isCancelled {notice=t.title+" · "+error.localizedDescription}
            }
        }
        pump()
    }
    private func store(_ track:Track) async throws {
        let publicURL=EchoSong.audioURL(track.id)
        let folder=root.appendingPathComponent(publicURL==nil ? scope:"public",isDirectory:true)
        let final=folder.appendingPathComponent(key(track.id),isDirectory:true)
        var tmp=folder.appendingPathComponent("partial-"+UUID().uuidString,isDirectory:true)
        try fm.createDirectory(at:tmp,withIntermediateDirectories:true)
        defer {try? fm.removeItem(at:tmp)}
        var attrs=URLResourceValues();attrs.isExcludedFromBackup=true
        try tmp.setResourceValues(attrs)
        let url:URL
        if let publicURL {url=publicURL}
        else {url=try await YandexAPI.shared.downloadURL(track.id)}
        try Task.checkCancellation()
        let (file,response)=try await URLSession.shared.download(from:url)
        let size=(try file.resourceValues(forKeys:[.fileSizeKey])).fileSize ?? 0
        guard (response as? HTTPURLResponse)?.statusCode==200, size>0, size<=100*1024*1024,
              response.expectedContentLength<0 || Int64(size)==response.expectedContentLength else {
            throw APIError(message:"Загрузка не завершена")
        }
        let handle=try FileHandle(forReadingFrom:file)
        let prefix=try handle.read(upToCount:12) ?? Data()
        try? handle.close()
        let m4a=prefix.dropFirst(4).starts(with:"ftyp".utf8)
        guard m4a || prefix.starts(with:"ID3".utf8) || (prefix.count>1 && prefix[0]==255 && prefix[1]&224==224) else {
            throw APIError(message:"Сервис не предоставил аудиофайл")
        }
        let audio=tmp.appendingPathComponent(m4a ? "audio.m4a":"audio.mp3")
        try fm.moveItem(at:file,to:audio)
        let asset=AVURLAsset(url:audio)
        guard try await asset.load(.isPlayable) else {throw APIError(message:"Файл не воспроизводится")}
        if let art=track.cover,let imageURL=URL(string:art),imageURL.scheme=="https",
           let (image,_)=try? await URLSession.shared.data(for:URLRequest(url:imageURL,timeoutInterval:6)),
           image.count<=6291456,let img=UIImage(data:image),
           let small=await img.byPreparingThumbnail(ofSize:CGSize(width:640,height:640)) {
            try? small.jpegData(compressionQuality:0.85)?.write(to:tmp.appendingPathComponent("cover.jpg"))
        }
        try Task.checkCancellation()
        var saved=track
        saved.duration=(try? await asset.load(.duration).seconds) ?? track.duration
        guard saved.duration.isFinite,saved.duration>0,publicURL != nil || saved.duration+5>=track.duration else {
            throw APIError(message:"Запись неполная или повреждена")
        }
        try fm.setAttributes([.protectionKey:FileProtectionType.completeUntilFirstUserAuthentication],ofItemAtPath:audio.path)
        try Task.checkCancellation()
        try JSONEncoder().encode(saved).write(to:tmp.appendingPathComponent("track.json"))
        if fm.fileExists(atPath:final.path) {try fm.removeItem(at:final)}
        try fm.moveItem(at:tmp,to:final)
        guard let item=read(final) else {throw APIError(message:"Не удалось сохранить запись")}
        entries.removeAll{$0.id==item.id}
        entries.insert(item,at:0)
    }
}

struct DownloadAction:View {
    @EnvironmentObject private var library:OfflineLibrary
    let track:Track
    var body:some View {
        if library.jobs.contains(track.id) {
            Button {library.cancel(track.id)} label:{Label("Отменить загрузку",systemImage:"xmark.circle")}
        }else if library.entry(track.id) != nil {
            Button(role:.destructive){library.remove(track.id)}label:{Label("Удалить из загрузок",systemImage:"trash")}
        }else if track.id.hasPrefix("echo:") || (!track.independent && track.available) {
            Button {library.enqueue([track])}label:{Label("Скачать",systemImage:"arrow.down.circle")}
        }
    }
}
struct DownloadsScreen:View {
    @EnvironmentObject var p:Player
    @EnvironmentObject var library:OfflineLibrary
    var body:some View {
        let tracks=library.entries.map(\.track)
        List {
            if !library.jobs.isEmpty {
                HStack{ProgressView();Text("Осталось загрузить · "+String(library.jobs.count));Spacer()
                    Button("Отменить"){for id in library.jobs {library.cancel(id)}}}
            }
            if tracks.isEmpty {
                VStack(spacing:16) {
                    Image(systemName:"arrow.down.circle").font(.system(size:56))
                    Text("Музыка без интернета").font(.title2.bold())
                    Text("Откройте меню трека и выберите «Скачать». Сюда попадают релизы Echo и файлы, доступные для загрузки в Яндекс Музыке.")
                        .foregroundStyle(.secondary).multilineTextAlignment(.center)
                }.frame(maxWidth:.infinity).padding(.vertical,40).listRowBackground(Color.clear)
            } else {
                let total=library.entries.reduce(Int64(0)){$0+$1.bytes}
                Button {p.playAll(tracks,shuffled:false)}label:{
                    Label("Слушать · "+ByteCountFormatter.string(fromByteCount:total,countStyle:.file),systemImage:"play.fill")
                }
                ForEach(Array(tracks.enumerated()),id:\.element.id){i,t in
                    TrackRow(track:t).listRowBackground(Color.clear)
                        .onTapGesture{p.setQueue(tracks,start:i)}
                }.onDelete{offsets in for i in offsets {library.remove(tracks[i].id)}}
            }
        }.listStyle(.plain).scrollContentBackground(.hidden).navigationTitle("Загрузки").miniPlayerInset()
    }
}
