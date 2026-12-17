import SwiftUI

private struct FriendPlate:View {
    let user:EchoPerson
    var body:some View {
        HStack(spacing:16) {
            Portrait(user:user,size:46)
            VStack(alignment:.leading,spacing:4) {
                Text(user.display).font(.headline).lineLimit(1)
                Text("@"+user.handle+(user.role=="artist" ? " · Артист":"")).font(.subheadline).foregroundStyle(.secondary)
            }
            Spacer(minLength:20)
            Image(systemName:"chevron.right").font(.footnote.bold()).frame(width:28,height:28).background(.black.opacity(0.6),in:Circle())
        }.padding(.horizontal,16).frame(minHeight:76).background{
            if let theme=Atmosphere(rawValue:user.effect ?? "") {
                SkyLayer(theme:theme).mask(LinearGradient(colors:[.clear,.clear,.black],startPoint:.leading,endPoint:.trailing))
            }
        }.background(Color(white:0.085)).clipShape(RoundedRectangle(cornerRadius:16))
    }
}

struct FriendsScreen:View {
    let me:String
    @EnvironmentObject private var c:Community
    @Environment(\.scenePhase) private var phase
    @State private var friends=[EchoPerson]()
    @State private var matches=[EchoPerson]()
    @State private var query=""
    @State private var error=""
    @State private var loading=true
    private var people:[EchoPerson] {query.isEmpty ? friends:matches}
    var body:some View {
        ScrollView {
            LazyVStack(alignment:.leading,spacing:16){
                Toggle("Показывать, что я слушаю",isOn:$c.sharing).font(.subheadline).frame(minHeight:44)
                if !error.isEmpty {Text(error).foregroundColor(.red)}
                if loading {ProgressView().frame(maxWidth:.infinity)}
                else if people.isEmpty {Text(query.isEmpty ? "Найдите друзей по @логину, чтобы обмениваться музыкой.":"Нет совпадений").foregroundStyle(.secondary)}
                ForEach(people){ person in
                    let link=friends.first{$0.handle==person.handle}?.statusLink
                    VStack(spacing:8){
                        NavigationLink { FriendPage(user:person,me:me,link:link,refresh:load) } label:{FriendPlate(user:person)}
                        if link=="friend" {
                            if let song=person.song { SongChip(song:song) }
                            HStack {
                                NavigationLink { Conversation(user:person,me:me) } label:{
                                    Label("Написать",systemImage:"message").frame(minHeight:44)
                                }
                                Spacer()
                                if let song=person.song {
                                    ForEach(["🔥","❤️","👏"],id:\.self){emoji in
                                        Button(emoji){Task{await react(emoji,song,person)}}.frame(width:44,height:44)
                                    }
                                }
                            }.padding(.horizontal,6)
                        } else if link=="request" {Text("Входящая заявка").font(.footnote)}
                        else if link=="sent" {Text("Заявка отправлена").font(.footnote)}
                    }.buttonStyle(.plain)
                }
            }.padding(.horizontal,16)
        }.navigationTitle("Друзья").searchable(text:$query,prompt:"Найти по @логину")
            .task(id:phase){
                while phase == .active && !Task.isCancelled {
                    await load()
                    try? await Task.sleep(nanoseconds:20_000_000_000)
                }
            }.refreshable{await load()}
            .task(id:query) {
                matches=[]
                let name=query.trimmingCharacters(in:CharacterSet(charactersIn:" @")).lowercased()
                guard !name.isEmpty else{return}
                do {
                    try await Task.sleep(nanoseconds:280_000_000)
                    let rows:[EchoPerson]=try await c.read("/people?q="+urlEncode(name))
                    matches=rows.filter{$0.handle != me}
                    error=""
                }catch{if !Task.isCancelled {self.error=error.localizedDescription}}
            }
    }
    private func load() async {
        do { friends=try await c.read("/friends");error="" }
        catch { if !Task.isCancelled {self.error=error.localizedDescription} }
        loading=false
    }
    private func react(_ emoji:String,_ song:SharedSong,_ person:EchoPerson) async {
        do {
            try await c.request("/send",["to":person.handle,"text":emoji,"song":["id":song.id,"artist":song.artist,"title":song.title],"requestId":UUID().uuidString])
            UINotificationFeedbackGenerator().notificationOccurred(.success)
        } catch {self.error=error.localizedDescription}
    }
}

private struct FriendPage:View {
    let user:EchoPerson
    let me:String
    let link:String?
    let refresh:() async ->Void
    @EnvironmentObject private var c:Community
    @Environment(\.dismiss) private var dismiss
    @State private var error=""
    @State private var busy=false
    @State private var remove=false
    var body:some View {
        ScrollView {
            VStack(spacing:16){
                IdentityCard(user:user)
                if user.role=="artist" {NavigationLink("Релизы артиста"){EchoArtist(user:user)}}
                if link=="friend" {
                    NavigationLink {Conversation(user:user,me:me)}label:{Label("Написать",systemImage:"message")}.buttonStyle(.borderedProminent)
                } else if link != "sent" {
                    Button(link=="request" ? "Принять заявку":"Добавить в друзья"){change(false)}.buttonStyle(.borderedProminent)
                }
                if link != nil {
                    Button(link=="friend" ? "Удалить из друзей":"Отменить заявку",role:.destructive){remove=true}
                }
                if !error.isEmpty {Text(error)}
            }.padding().disabled(busy)
        }.profileDecor(user).navigationTitle("@"+user.handle).navigationBarTitleDisplayMode(.inline)
            .confirmationDialog("Подтвердите действие",isPresented:$remove){
                Button(link=="friend" ? "Удалить из друзей":"Отменить заявку",role:.destructive){change(true)}
            }.miniPlayerInset()
    }
    private func change(_ removing:Bool){
        busy=true
        Task {
            defer{busy=false}
            do {
                try await c.request("/friend",["to":user.handle,"remove":removing])
                await refresh();dismiss()
            }catch{self.error=error.localizedDescription}
        }
    }
}

private struct ChatLine:Codable,Identifiable {
    struct Body:Codable {let text:String;let song:SharedSong?}
    var id:Int
    var sender:String
    var body:Body
    var time:Double
    var requestId:String?
}
private struct Updates:Decodable {var messages:[ChatLine];var streak:Int?}
private struct Receipt:Decodable {var message:ChatLine}

private struct Conversation:View {
    let user:EchoPerson
    let me:String
    @EnvironmentObject private var c:Community
    @EnvironmentObject private var p:Player
    @Environment(\.scenePhase) private var scene
    @State private var input=""
    @State private var history=[ChatLine]()
    @State private var pending=[ChatLine]()
    @State private var failed=Set<String>()
    @State private var cursor=0
    @State private var streak=0
    @State private var error=""
    @State private var bottom=true
    @FocusState private var typing:Bool
    var body:some View {
        VStack(spacing:0) {
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(spacing:8){
                        ForEach(history+pending){item in
                            bubble(item)
                        }
                        Color.clear.frame(height:1).id("end").onAppear{bottom=true}.onDisappear{bottom=false}
                    }.padding(12)
                }.scrollDismissesKeyboard(.interactively)
                    .onChange(of:history.last?.id){_ in if bottom || history.last?.sender==me {proxy.scrollTo("end",anchor:.bottom)}}
                    .onChange(of:pending.count){_ in proxy.scrollTo("end",anchor:.bottom)}
                    .onChange(of:typing){if $0 {proxy.scrollTo("end",anchor:.bottom)}}
                    .overlay(alignment:.bottomTrailing){
                        if !bottom {
                            Button {proxy.scrollTo("end",anchor:.bottom)}label:{Image(systemName:"arrow.down").frame(width:44,height:44).background(.regularMaterial,in:Circle())}.padding()
                        }
                    }
            }
            if !error.isEmpty {Text(error).font(.footnote).foregroundColor(.red)}
            composer
        }.navigationBarTitleDisplayMode(.inline).toolbar{
            ToolbarItem(placement:.principal){
                HStack(spacing:10){
                    Portrait(user:user,size:30)
                    Text(user.display).font(.headline).lineLimit(1)
                    if streak>0 {Text("🔥 "+String(streak)).font(.footnote)}
                }
            }
        }.task(id:scene){
            while scene == .active && !Task.isCancelled {
                do {
                    let page:Updates=try await c.read("/chat?to="+urlEncode(user.handle)+"&after="+String(cursor))
                    for row in page.messages {accept(row);cursor=max(cursor,row.id)}
                    if let days=page.streak {streak=days}
                    error=""
                }catch{if !Task.isCancelled {self.error=error.localizedDescription}}
                try? await Task.sleep(nanoseconds:1_500_000_000)
            }
        }
    }
    private var composer:some View {
        HStack(alignment:.bottom,spacing:8) {
            if let track=p.current {
                Menu {
                    Button("Отправить · "+track.title){post(SharedSong(track))}
                }label:{Image(systemName:"music.note").frame(width:44,height:44).surface(22)}
            }
            TextField("Сообщение",text:$input,axis:.vertical).lineLimit(1...5).focused($typing)
                .padding(.horizontal,14).padding(.vertical,11).surface(22)
            Button{post(nil)}label:{
                Image(systemName:"arrow.up").bold().frame(width:44,height:44).background(.white,in:Circle()).foregroundColor(.black)
            }.disabled(input.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty).accessibilityLabel("Отправить")
        }.padding(10).background(Color.black)
    }
    private func bubble(_ item:ChatLine)->some View {
        let mine=item.sender==me
        return VStack(alignment:.leading,spacing:5){
            if !item.body.text.isEmpty {Text(item.body.text).textSelection(.enabled)}
            if let song=item.body.song {SongChip(song:song)}
            if let key=item.requestId,failed.contains(key){
                Button("Повторить отправку"){deliver(item)}.font(.footnote)
            } else {
                HStack(spacing:4){
                    if item.id<0 {Image(systemName:"clock")}
                    Text(Date(timeIntervalSince1970:item.time/1000),style:.time)
                }.font(.caption2).foregroundStyle(.secondary)
            }
        }.padding(.horizontal,14).padding(.vertical,10)
            .background(mine ? Color(hex:"#51362F"):Color(white:0.13),in:RoundedRectangle(cornerRadius:18))
            .padding(mine ? .leading:.trailing,45).frame(maxWidth:.infinity,alignment:mine ? .trailing:.leading)
    }
    private func accept(_ line:ChatLine){
        if !history.contains(where:{$0.id==line.id}) {history.append(line);history.sort{$0.id<$1.id}}
        if line.sender==me,let key=line.requestId {
            pending.removeAll{$0.requestId==key};failed.remove(key)
        }
    }
    private func post(_ song:SharedSong?) {
        let text=input.trimmingCharacters(in:.whitespacesAndNewlines)
        guard text.count<=1000 else {error="До 1000 символов";return}
        guard !text.isEmpty || song != nil else{return}
        let line=ChatLine(id:(pending.last?.id ?? 0)-1,sender:me,body:.init(text:text,song:song),time:Date().timeIntervalSince1970*1000,requestId:UUID().uuidString)
        pending.append(line);input="";deliver(line)
    }
    private func deliver(_ line:ChatLine){
        guard let key=line.requestId else{return}
        failed.remove(key)
        var data:[String:Any]=["text":line.body.text,"requestId":key,"to":user.handle]
        if let s=line.body.song {data["song"]=["id":s.id,"title":s.title,"artist":s.artist]}
        Task {
            do {
                let reply:Receipt=try await c.read("/send",body:JSONSerialization.data(withJSONObject:data))
                accept(reply.message)
            }catch{failed.insert(key)}
        }
    }
}
