import SwiftUI

struct ArtistPage: View {
    @EnvironmentObject var p:Player
    let name:String
    let artistID:String?
    let portrait:String?
    var seed:[Track]=[]
    @State private var tracks:[Track]=[]
    @State private var busy=true
    private var recent:[Track] {
        var albums=Set<String>()
        return tracks.filter{$0.year != nil}.sorted { ($0.year ?? 0)>($1.year ?? 0) }
            .filter{albums.insert($0.albumId ?? $0.album).inserted}
    }
    var body:some View {
        ScrollView {
            VStack(alignment:.leading,spacing:16){
                ZStack(alignment:.bottomLeading){
                    GeometryReader { g in
                        AsyncImage(url:URL(string:portrait ?? tracks.first?.cover ?? "")){ image in
                            image.resizable().scaledToFill()
                        } placeholder:{Color(white:0.13)}
                        .frame(width:g.size.width,height:g.size.height).clipped()
                    }
                    LinearGradient(colors:[.black.opacity(0.08),.black.opacity(0.92)],startPoint:.top,endPoint:.bottom)
                    HStack(spacing:12) {
                        CoverView(url:portrait,size:76,round:true)
                        VStack(alignment:.leading){
                            Label("Артист",systemImage:"music.mic").font(.subheadline)
                            Text(name).font(.title.bold()).lineLimit(2)
                        }
                    }.padding(16)
                }.frame(height:244).clipShape(RoundedRectangle(cornerRadius:20))
                if busy { ProgressView() }
                if !tracks.isEmpty {
                    Button { p.playAll(tracks,shuffled:false) } label:{
                        Label("Слушать",systemImage:"play.fill").frame(maxWidth:.infinity,minHeight:48)
                            .background(Color.white,in:Capsule()).foregroundColor(.black)
                    }
                    if !recent.isEmpty { SongShelf(title:"Последние релизы",tracks:Array(recent.prefix(8))) }
                    Text(artistID == nil ? "Треки" : "Популярное").font(.title2.bold())
                    ForEach(Array(tracks.enumerated()),id:\.offset){ i,t in
                        Button { p.setQueue(tracks,start:i) } label: { TrackRow(track:t) }
                            .disabled(!p.canPlay(t))
                    }
                } else if !busy { Text("Пока нет доступных треков").foregroundStyle(.secondary) }
            }.padding(16).buttonStyle(.plain)
        }.task(id:artistID){
            tracks=seed
            if let artistID,let songs=try? await p.api.artistTracks(artistID), !songs.isEmpty {
                let credit=ArtistCredit(id:artistID,name:name,portrait:portrait)
                let matches=songs.filter{credit.appears(on:$0)}
                if !matches.isEmpty { tracks=matches }
            }
            busy=false
        }.miniPlayerInset()
    }
}

struct ArtistChooser: View {
    @EnvironmentObject private var p:Player
    let track:Track
    @State private var credits:[ArtistCredit]?
    var body:some View {
        Group {
            if let names=credits ?? track.credits, !names.isEmpty {
                if names.count == 1 {
                    page(names[0])
                } else {
                    List {
                        ForEach(names,id:\.self){ entry in
                            NavigationLink { page(entry) } label: {
                                HStack(spacing:12){
                                    CoverView(url:entry.portrait,size:52,round:true)
                                    Text(entry.name).font(.headline)
                                }.padding(.vertical,4)
                            }
                        }
                    }.navigationTitle("Исполнители").navigationBarTitleDisplayMode(.inline)
                }
            } else { ProgressView() }
        }.task(id:track.id){
            guard track.credits?.isEmpty != false else { return }
            var names=track.artists
            if p.user != nil, let refreshed=try? await p.api.tracks([track.id]).first,
               !refreshed.artists.isEmpty { names=refreshed.artists }
            if !Task.isCancelled { credits=names }
        }
    }
    private func page(_ artist:ArtistCredit)->some View {
        ArtistPage(name:artist.name,artistID:artist.id,portrait:artist.portrait,
                   seed:p.queue.filter{artist.appears(on:$0)})
    }
}
