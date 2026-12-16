import SwiftUI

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
struct MyMixes: View {
    @EnvironmentObject var p:Player
    @State var name = ""
    var body: some View {
        List {
            HStack {
                TextField("Новый плейлист",text:$name)
                Button("Создать") { p.mixes.insert(Mix(title:name,tracks:[]),at:0); name = "" }.disabled(name.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty)
            }
            NavigationLink { ImportView() } label: { Label("Перенести плейлист",systemImage:"square.and.arrow.down") }
            NavigationLink { Hub("services") } label: { Label("Из подключённых сервисов",systemImage:"headphones") }
            ForEach($p.mixes) { $mix in
                NavigationLink { MixDetail(mix:$mix) } label: {
                    HStack { CoverView(url:mix.tracks.first?.cover,size:58,radius:12)
                        VStack(alignment:.leading){ Text(mix.title).font(.headline); Text("Треков · "+String(mix.tracks.count)).foregroundStyle(.secondary) }
                    }
                }
            }.onDelete { p.mixes.remove(atOffsets:$0) }.onMove { p.mixes.move(fromOffsets:$0,toOffset:$1) }
        }.navigationTitle("Плейлисты").toolbar { EditButton() }.miniPlayerInset()
    }
}
struct MixDetail:View {
    @EnvironmentObject var p:Player
    @Binding var mix:Mix
    var body: some View {
        List {
            TextField("Название",text:$mix.title).font(.title.bold())
            if mix.tracks.isEmpty { Text("Удерживайте песню и выберите «В плейлист».").foregroundStyle(.secondary) }
            else {
                Button("Слушать вперемешку"){p.playAll(mix.tracks,shuffled:true)}
                ForEach(Array(mix.tracks.enumerated()),id:\.offset) { i, t in
                    TrackRow(track:t).onTapGesture {p.setQueue(mix.tracks,start:i)}
                }.onDelete {mix.tracks.remove(atOffsets:$0)}.onMove {mix.tracks.move(fromOffsets:$0,toOffset:$1)}
            }
        }.toolbar { EditButton() }.miniPlayerInset()
    }
}
