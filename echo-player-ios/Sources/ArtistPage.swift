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
                        CoverView(url:portrait ?? tracks.first?.cover,size:76,round:true)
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
            if let artistID,let songs=try? await p.api.artistTracks(artistID), !songs.isEmpty { tracks=songs }
            busy=false
        }.miniPlayerInset()
    }
}
