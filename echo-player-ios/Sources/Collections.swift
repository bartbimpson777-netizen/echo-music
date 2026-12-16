import SwiftUI

// Small, locally drawn covers are also available before the first login.
struct CollectionCover: View {
    var title: String
    var index: Int
    let palettes = [["#591C4D","#F15E74","#FFB1DC"],["#272252","#836BFF","#D6BDFF"],
                    ["#05393C","#149C87","#80F9CB"],["#623010","#DB6824","#FFCD87"]]
    var body: some View {
        let colors = palettes[index]
        ZStack(alignment:.bottomLeading) {
            LinearGradient(colors:[Color(hex:colors[0]),Color(hex:colors[1])],startPoint:.topLeading,endPoint:.bottomTrailing)
            Canvas { ctx, size in
                ctx.translateBy(x:size.width*0.78,y:size.height*0.24)
                ctx.rotate(by:.degrees(30))
                let ink = GraphicsContext.Shading.color(Color(hex:colors[2]))
                for i in 0..<16 {
                    let r = CGFloat(i+1)*4.5
                    switch index {
                    case 1:
                        let bar = CGRect(x:r*1.4-56,y:-60,width:3,height:120)
                        ctx.fill(Path(roundedRect:bar,cornerRadius:1.5),with:ink)
                    case 3:
                        ctx.rotate(by:.degrees(11.25))
                        ctx.fill(Path(CGRect(x:-1.4,y:-70,width:2.8,height:140)),with:ink)
                    default:
                        let k: CGFloat = index == 0 ? 0.7 : 1
                        let rect = CGRect(x:-r*k,y:-r,width:r*2*k,height:r*2)
                        ctx.stroke(Path(ellipseIn:rect),with:ink,lineWidth:index == 0 ? 1 : 2.2)
                    }
                }
            }
            LinearGradient(colors:[.clear,.black.opacity(0.36)],startPoint:.center,endPoint:.bottom)
            Text(title).font(.headline.bold()).lineLimit(1).minimumScaleFactor(0.7).foregroundColor(.white).padding(14)
        }.frame(height:115).clipShape(RoundedRectangle(cornerRadius:18,style:.continuous))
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
