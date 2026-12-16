import SwiftUI
import PhotosUI

struct AddToMix:View {
    @EnvironmentObject var p:Player
    let track:Track
    var body: some View {
        Menu("В плейлист") {
            Button("Новый плейлист") { p.mixes.insert(Mix(title:track.title,tracks:[track]),at:0);p.toast("Плейлист создан") }
            ForEach(p.mixes) { mix in
                Button(mix.title) {
                    if let i=p.mixes.firstIndex(where:{$0.id==mix.id}) {
                        p.mixes[i].tracks.append(track)
                        p.toast("Добавлено в «"+mix.title+"»")
                    }
                }.disabled(mix.tracks.contains(where:{$0.id==track.id}))
            }
        }
    }
}

extension Mix {
    var artURL:URL { FileManager.default.urls(for:.documentDirectory,in:.userDomainMask)[0].appendingPathComponent("mix-"+id.uuidString+".jpg") }
}
enum ArtShelf {
    static func picture(_ name:String)->UIImage? {
        guard let path=Bundle.main.path(forResource:name,ofType:"jpg",inDirectory:"hub") else { return nil }
        return UIImage(contentsOfFile:path)
    }
}
struct MixCover:View {
    let title:String
    var tracks:[Track]=[]
    var remote:String?
    var local:URL?
    var revision=0
    @State private var custom:UIImage?
    private var images:[String] {
        var set=Set<String>()
        return Array(([remote]+tracks.prefix(40).map(\.cover)).compactMap{$0}.filter{!$0.isEmpty && set.insert($0).inserted}.prefix(4))
    }
    var body:some View {
        GeometryReader { geo in
            let size=geo.size.width
            let covers=images
            ZStack {
                if let custom {
                    Image(uiImage:custom).resizable().scaledToFill()
                } else if covers.count==4 && remote==nil {
                    VStack(spacing:0) {
                        ForEach(0..<2,id:\.self){ row in
                            HStack(spacing:0) {
                                ForEach(0..<2,id:\.self){ col in
                                    CoverView(url:covers[row*2+col],size:size/2,radius:0)
                                }
                            }
                        }
                    }
                } else if let url=covers.first {
                    CoverView(url:url,size:size,radius:0)
                } else {
                    let number=title.utf8.reduce(0){($0*31+Int($1))%6}
                    if let image=ArtShelf.picture("mix"+String(number)) {
                        Image(uiImage:image).resizable().scaledToFill()
                    } else { Color(white:0.12) }
                }
            }.frame(width:size,height:size).clipped()
        }.aspectRatio(1,contentMode:.fit)
            .clipShape(RoundedRectangle(cornerRadius:14,style:.continuous))
            .task(id:revision){ custom=local.flatMap{UIImage(contentsOfFile:$0.path)} }
            .accessibilityHidden(true)
    }
}
private struct MixTile:View {
    let title:String
    let count:Int
    var tracks:[Track]=[]
    var art:URL?
    var cover:String?
    var revision=0
    var body:some View {
        VStack(alignment:.leading,spacing:5){
            MixCover(title:title,tracks:tracks,remote:cover,local:art,revision:revision).padding(.bottom,4)
            Text(title).font(.headline).lineLimit(1)
            Text("Треков · "+String(count)).foregroundStyle(.secondary).font(.subheadline)
        }.contentShape(Rectangle())
    }
}
struct MyMixes:View {
    @EnvironmentObject private var p:Player
    @State private var name=""
    @State private var adding=false
    @State private var deletion:Mix?
    @State private var editing=false
    @State private var query=""
    @State private var external=[PlaylistInfo]()
    @State private var issue=""
    @State private var loading=false
    @State private var revision=0
    private let columns=[GridItem(.adaptive(minimum:139,maximum:238),spacing:16,alignment:.top)]
    private var mine:[Mix]{p.mixes.filter{query.isEmpty || $0.title.localizedCaseInsensitiveContains(query)}}
    private var remote:[PlaylistInfo]{external.filter{query.isEmpty || $0.title.localizedCaseInsensitiveContains(query)}}
    var body:some View {
        Group {
            if editing {
                List {
                    ForEach(p.mixes){ mix in
                        Label(mix.title,systemImage:"music.note.list")
                    }.onMove{p.mixes.move(fromOffsets:$0,toOffset:$1)}
                }.environment(\.editMode,.constant(.active))
            } else {
                ScrollView {
                    VStack(alignment:.leading,spacing:20) {
                        HStack(spacing:10){
                            Button { name="";adding=true } label:{
                                Label("Создать",systemImage:"plus").frame(maxWidth:.infinity,minHeight:46).background(.white,in:Capsule()).foregroundColor(.black)
                            }
                            NavigationLink { ImportView() } label:{
                                Label("Перенести",systemImage:"square.and.arrow.down").frame(maxWidth:.infinity,minHeight:46).background(Color(white:0.12),in:Capsule())
                            }
                        }.font(.subheadline.bold())
                        if !mine.isEmpty {
                            LazyVGrid(columns:columns,spacing:20) {
                                ForEach(mine){ mix in
                                    NavigationLink { MixDetail(id:mix.id) } label:{
                                        MixTile(title:mix.title,count:mix.tracks.count,tracks:mix.tracks,art:mix.artURL,revision:revision)
                                    }.contextMenu {
                                        Button("Слушать"){p.playAll(mix.tracks,shuffled:false)}.disabled(mix.tracks.isEmpty)
                                        Button("Удалить",role:.destructive){deletion=mix}
                                    }
                                }
                            }
                        }
                        if !remote.isEmpty {
                            Text("Яндекс Музыка").font(.title2.bold())
                            LazyVGrid(columns:columns,spacing:20) {
                                ForEach(remote){ pl in
                                    NavigationLink {
                                        TrackListView(title:pl.title,playlist:pl){ .refs(try await p.api.playlistRefs(uid:pl.uid,kind:pl.kind)) }
                                    } label:{ MixTile(title:pl.title,count:pl.count,cover:pl.cover) }
                                }
                            }
                        }
                        if loading { ProgressView().frame(maxWidth:.infinity) }
                        if !issue.isEmpty { Text(issue).foregroundStyle(.secondary) }
                        if !loading && mine.isEmpty && remote.isEmpty {
                            if query.isEmpty {
                                HStack(spacing:12) {
                                    ForEach(["mix1","mix0","mix3"],id:\.self){ key in
                                        if let img=ArtShelf.picture(key) { Image(uiImage:img).resizable().aspectRatio(1,contentMode:.fit).cornerRadius(12) }
                                    }
                                }.padding(.top,20).accessibilityHidden(true)
                            }
                            Text(query.isEmpty ? "Создайте первый плейлист или перенесите музыку из другого сервиса." : "Нет совпадений").foregroundStyle(.secondary)
                        }
                    }.padding(16).buttonStyle(.plain)
                }.refreshable{await load()}
                .searchable(text:$query,prompt:"Название плейлиста")
            }
        }.navigationTitle("Плейлисты").toolbar(.visible,for:.navigationBar)
            .toolbar{
                if editing {Button("Готово"){editing=false}}
                else {
                    Menu {
                        if p.mixes.count>1 { Button("Изменить порядок"){editing=true} }
                        NavigationLink("Другие сервисы"){ServicesView()}
                    } label:{Image(systemName:"ellipsis.circle").accessibilityLabel("Действия")}
                }
            }
            .alert("Новый плейлист",isPresented:$adding){
                TextField("Название",text:$name)
                Button("Отмена",role:.cancel){}
                Button("Создать"){
                    let title=name.trimmingCharacters(in:.whitespacesAndNewlines)
                    if !title.isEmpty {p.mixes.insert(Mix(title:title,tracks:[]),at:0)}
                }.disabled(name.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty)
            }
            .confirmationDialog("Удалить плейлист?",isPresented:Binding(get:{deletion != nil},set:{if !$0 {deletion=nil}}),presenting:deletion){ mix in
                Button("Удалить «"+mix.title+"»",role:.destructive){
                    p.mixes.removeAll{$0.id==mix.id}
                    try? FileManager.default.removeItem(at:mix.artURL)
                }
            }
            .onAppear{revision+=1}
            .task(id:p.user?.uid){await load()}.miniPlayerInset()
    }
    private func load() async {
        guard let uid=p.user?.uid else {external=[];loading=false;return}
        issue="";loading=true
        defer {loading=false}
        do {
            let result=try await p.api.playlists()
            if p.user?.uid==uid && !Task.isCancelled {external=result}
        } catch { if !Task.isCancelled {issue="Не удалось загрузить плейлисты. Потяните вниз, чтобы повторить."} }
    }
}
struct MixHeading:View {
    @EnvironmentObject var p:Player
    let title:String
    let tracks:[Track]
    var remote:String?
    var local:URL?
    var revision=0
    var total:Int?
    var body:some View {
        VStack(spacing:14) {
            MixCover(title:title,tracks:tracks,remote:remote,local:local,revision:revision)
                .frame(maxWidth:232)
            Text(title).font(.title.bold()).multilineTextAlignment(.center)
            Text("Треков · "+String(total ?? tracks.count)).font(.subheadline).foregroundStyle(.secondary)
            if !tracks.isEmpty {
                HStack(spacing:12) {
                    Button{p.playAll(tracks,shuffled:false)}label:{
                        Label("Слушать",systemImage:"play.fill").frame(maxWidth:.infinity,minHeight:48).background(.white,in:Capsule()).foregroundColor(.black)
                    }
                    Button{p.playAll(tracks,shuffled:true)}label:{
                        Image(systemName:"shuffle").frame(width:48,height:48).background(Color(white:0.15),in:Circle())
                    }.accessibilityLabel("Перемешать")
                }.font(.headline).buttonStyle(.plain)
            }
        }.frame(maxWidth:.infinity).padding(.vertical,12).listRowBackground(Color.clear).listRowSeparator(.hidden)
    }
}
struct MixDetail:View {
    @EnvironmentObject private var downloads:OfflineLibrary
    @EnvironmentObject private var p:Player
    let id:UUID
    @State private var photo:PhotosPickerItem?
    @State private var revision=0
    @State private var renaming=false
    @State private var title=""
    var body:some View {
        List {
            if let i=p.mixes.firstIndex(where:{$0.id==id}) {
                let mix=p.mixes[i]
                MixHeading(title:mix.title,tracks:mix.tracks,local:mix.artURL,revision:revision)
                if mix.tracks.isEmpty { Text("Удерживайте песню и выберите «В плейлист».").foregroundStyle(.secondary).listRowBackground(Color.clear) }
                ForEach(Array(mix.tracks.enumerated()),id:\.offset){ n,t in
                    TrackRow(track:t).onTapGesture{p.setQueue(mix.tracks,start:n)}.listRowBackground(Color.clear)
                }.onDelete {p.mixes[i].tracks.remove(atOffsets:$0)}.onMove {p.mixes[i].tracks.move(fromOffsets:$0,toOffset:$1)}
            }
        }.listStyle(.plain).scrollContentBackground(.hidden)
            .navigationBarTitleDisplayMode(.inline).toolbar(.visible,for:.navigationBar)
            .toolbar {
                ToolbarItemGroup(placement:.navigationBarTrailing){
                    EditButton()
                    Menu {
                        if let mix=p.mixes.first(where:{$0.id==id}),!mix.tracks.isEmpty {
                            Button {downloads.enqueue(mix.tracks)}label:{Label("Скачать плейлист",systemImage:"arrow.down.circle")}
                        }
                        PhotosPicker(selection:$photo,matching:.images){Label("Выбрать обложку",systemImage:"photo")}
                        Button("Автообложка"){
                            if let mix=p.mixes.first(where:{$0.id==id}) {try? FileManager.default.removeItem(at:mix.artURL);revision+=1}
                        }
                        Button("Переименовать"){title=p.mixes.first{$0.id==id}?.title ?? "";renaming=true}
                    }label:{Image(systemName:"ellipsis.circle").accessibilityLabel("Действия")}
                }
            }.alert("Название плейлиста",isPresented:$renaming){
                TextField("Название",text:$title)
                Button("Отмена",role:.cancel){}
                Button("Сохранить"){
                    let clean=title.trimmingCharacters(in:.whitespacesAndNewlines)
                    if !clean.isEmpty,let i=p.mixes.firstIndex(where:{$0.id==id}) {p.mixes[i].title=clean}
                }
            }.task(id:photo){
                guard let photo,let mix=p.mixes.first(where:{$0.id==id}) else{return}
                defer {self.photo=nil}
                do {
                    guard let bytes=try await photo.loadTransferable(type:Data.self),let image=UIImage(data:bytes),
                        let small=await image.byPreparingThumbnail(ofSize:CGSize(width:900,height:900)),let data=small.jpegData(compressionQuality:0.86) else {throw APIError(message:"Не удалось открыть фото")}
                    try data.write(to:mix.artURL,options:.atomic)
                    revision+=1
                } catch {p.toast(error.localizedDescription)}
            }.miniPlayerInset()
    }
}
