import SwiftUI

struct Welcome: View {
    @EnvironmentObject var look: Look
    @EnvironmentObject var p:Player
    @Environment(\.accessibilityReduceMotion) var reduce
    @AppStorage("echo.welcome6") var finished = false
    @State private var link: Source?
    @State private var step = 0
    @State private var spinning = false
    struct Source: Identifiable {
        let id:String
        let name:String
        let tint:String
    }
    private let sources=[
        Source(id:"yandex",name:"Яндекс Музыка",tint:"#FFD84D"),
        Source(id:"spotify",name:"Spotify",tint:"#41DE80"),
        Source(id:"youtube",name:"YouTube Music",tint:"#FF6166"),
        Source(id:"soundcloud",name:"SoundCloud",tint:"#FF8750"),
        Source(id:"deezer",name:"Deezer",tint:"#B08BFF")
    ]
    private let titles = ["Это Echo","Твой плеер","Твоя музыка"]
    private let notes = ["Свои плейлисты, новые релизы и музыка друзей.","Выбери вид и цвет. Всё можно изменить позже.","Выбери сервис. Для сохранения подключений сначала войди в Echo."]
    private func finish(_ tab:Int) {
        p.tab = tab
        finished = true
    }
    var body: some View {
        VStack(spacing:18) {
            HStack {
                ForEach(0..<3) { i in
                    Capsule().fill(i <= step ? Color(hex:look.accent) : .white.opacity(0.18)).frame(width:i == step ? 30 : 8,height:7)
                }
                Spacer()
                Button("Пропустить"){finish(1)}.foregroundStyle(.secondary)
            }
            if step < 2 {
            Spacer(minLength:0)
            ZStack {
                OrbitLines().opacity(0.7)
                if step == 1 {
                    ZStack {
                        if look.layout == "poster" {
                            Image("Brand").resizable().scaledToFill().frame(width:145,height:212).clipped()
                        } else if look.layout == "card" { Color(white:0.065) }
                        else { Aurora() }
                        VStack {
                            if look.layout != "poster" { Image("Brand").resizable().frame(width:116,height:116).cornerRadius(14) }
                            Spacer(minLength:8)
                            Capsule().frame(height:3)
                            HStack(spacing:16) {
                                Image(systemName:"backward.end.fill")
                                Image(systemName:"play.circle.fill").font(.title)
                                Image(systemName:"forward.end.fill")
                            }
                        }.padding(14)
                    }.frame(width:145,height:212).clipShape(RoundedRectangle(cornerRadius:20))
                } else {
                    Image("Brand").resizable().frame(width:130,height:130).clipShape(RoundedRectangle(cornerRadius:30))
                        .rotationEffect(.degrees(spinning && !reduce && look.motion ? 5 : -5))
                        .animation(.easeInOut(duration:2.4).repeatForever(autoreverses:true),value:spinning)
                }
            }.frame(maxHeight:285).id(step).transition(.scale(scale:0.9).combined(with:.opacity))
            Spacer(minLength:0)
            }
            VStack(spacing:10){
                Text(titles[step]).font(.largeTitle.bold())
                Text(notes[step]).foregroundStyle(.secondary).multilineTextAlignment(.center)
            }.id(step)
            if step == 1 {
                LayoutPicker()
                HStack(spacing:18){
                    ForEach(look.palettes,id:\.self) { pair in
                        Button { look.preset(pair) } label: {
                            Circle().fill(LinearGradient(colors:pair.map{Color(hex:$0)},startPoint:.topLeading,endPoint:.bottomTrailing))
                                .frame(width:38,height:38).overlay(Circle().stroke(look.accent == pair[2] ? Color.white : .clear,lineWidth:2))
                        }
                    }
                }
            }
            if step == 2 {
                ScrollView(showsIndicators:false) {
                    Button { link=Source(id:"profile",name:"Echo",tint:look.accent) } label: {
                        Label("Мой аккаунт Echo",systemImage:"person.crop.circle").frame(maxWidth:.infinity,minHeight:46)
                    }.foregroundColor(Color(hex:look.accent))
                    ForEach(sources) { source in
                        Button { link=source } label: {
                            HStack {
                                Circle().fill(Color(hex:source.tint)).frame(width:11,height:11)
                                Text(source.name).font(.headline)
                                Spacer()
                                if source.id=="yandex",p.user != nil { Image(systemName:"checkmark") }
                                else { Image(systemName:"chevron.right").foregroundStyle(.secondary) }
                            }.padding(.horizontal,16).frame(minHeight:52).surface(18)
                        }
                    }
                    Button("Перенести плейлисты из файла") { link=Source(id:"file",name:"Импорт",tint:look.accent) }.padding()
                }
            }
            Button { if step == 2 { finish(1) } else { step += 1 } } label: {
                Text(step == 2 ? "На главную" : "Продолжить").font(.headline).frame(maxWidth:.infinity).padding().foregroundColor(.black).background(Color(hex:look.accent),in:Capsule())
            }
            if step > 0 { Button("Назад") { step -= 1 }.font(.subheadline) }
        }.buttonStyle(.plain).padding(24).background(Color(white:0.04).ignoresSafeArea())
        .sheet(item:$link) { source in
            NavigationStack {
                Group {
                    if source.id == "yandex" {
                        if let user=p.user {
                            VStack(spacing:20) {
                                Label(user.name,systemImage:"checkmark.circle.fill")
                                Text(user.login).foregroundStyle(.secondary)
                                Button("Сменить аккаунт") { p.logout() }
                            }
                        } else {
                            LoginWebView { token in Task { await p.completeLogin(token:token) } }
                        }
                    } else if source.id=="file" { ImportView() }
                    else { Hub(source.id=="profile" ? "profile" : "services:"+source.id) }
                }.navigationTitle(source.name).navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement:.confirmationAction){Button("Готово"){link=nil}} }
            }
            .sheet(isPresented:$p.showLogin) {
                LoginWebView { token in Task { await p.completeLogin(token:token) } }
            }
        }
        .animation(reduce ? nil : .spring(response:0.48,dampingFraction:0.86),value:step)
        .animation(reduce ? nil : .easeInOut,value:look.layout).onAppear { spinning = true }
    }
}

struct LayoutPicker: View {
    @EnvironmentObject var look:Look
    var body: some View {
        Picker("Вид плеера",selection:$look.layout) {
            Text("Карточка").tag("card")
            Text("Постер").tag("poster")
            Text("Градиент").tag("gradient")
        }.pickerStyle(.segmented)
    }
}
