import SwiftUI

// Small, locally drawn covers are also available before the first login.
struct CollectionCover: View {
    var title: String
    var index: Int
    var body:some View {
        HStack(spacing:8) {
            Image(systemName:["heart","rectangle.stack","headphones","opticaldisc"][index])
                .font(.system(size:18)).frame(width:24)
            Text(title).font(.body.weight(.medium)).lineLimit(1).minimumScaleFactor(0.78)
            Spacer(minLength:0)
        }.padding(.horizontal,12).frame(height:64)
            .background(Color(white:0.095),in:RoundedRectangle(cornerRadius:12))
    }
}

struct HomeCollections: View {
    @EnvironmentObject var p: Player
    var body: some View {
        LazyVGrid(columns:[GridItem(.adaptive(minimum:140),spacing:12)],spacing:12) {
            NavigationLink {
                if p.user == nil { LoginPrompt(text:"Войдите в Яндекс Музыку, чтобы слушать избранное") }
                else { TrackListView(title:"Избранное") { .refs(try await p.api.likedRefs()) } }
            } label: { CollectionCover(title:"Избранное",index:0) }
            NavigationLink {
                MyMixes()
            } label: { CollectionCover(title:"Плейлисты",index:1) }
            NavigationLink { ServicesView() } label: { CollectionCover(title:"Сервисы",index:2) }
            NavigationLink { Hub("catalog") } label: { CollectionCover(title:"Релизы Echo",index:3) }
        }
    }
}
