import SwiftUI
import PhotosUI

struct SharedSong:Codable {
    let id:String
    let title:String
    let artist:String
    init(_ track:Track){id=track.id;title=track.title;artist=track.artist}
}

struct EchoPerson:Identifiable,Codable {
    let handle:String
    let role:String
    var name:String?
    var status:String?
    var bio:String?
    var avatar:String?
    var banner:String?
    var wallpaper:String?
    var frame:String?
    var effect:String?
    var color:String?
    var favorite:SharedSong?
    var song:SharedSong?
    var statusLink:String?
    var verified:Bool?
    var id:String {handle}
    var display:String {name?.isEmpty == false ? name! : handle}
    var tint:Color {Color(hex:color ?? "#ff997b")}
}

extension Community {
    // Check the account again on completion, including for uploads and chat polls.
    func read<T:Decodable>(_ path:String, body:Data?=nil) async throws -> T {
        let session=token
        var request=URLRequest(url:URL(string:EchoSong.base+path)!,timeoutInterval:18)
        if !session.isEmpty {request.setValue(session,forHTTPHeaderField:"X-Echo-Session")}
        if let body {
            request.httpMethod="POST"
            request.httpBody=body
            request.setValue(path=="/photo" ? "application/octet-stream":"application/json",forHTTPHeaderField:"Content-Type")
            if path=="/photo" {request.timeoutInterval=65}
        }
        let (data,response)=try await URLSession.shared.data(for:request)
        try Task.checkCancellation()
        guard session==token else {throw CancellationError()}
        let status=(response as? HTTPURLResponse)?.statusCode ?? 0
        if status != 200 {
            let error=try? JSONDecoder().decode([String:String].self,from:data)
            throw APIError(message:error?["error"] ?? "Ошибка Echo",status:status)
        }
        return try JSONDecoder().decode(T.self,from:data)
    }
}

struct SocialRoot:View {
    @EnvironmentObject private var c:Community
    @EnvironmentObject private var p:Player
    var friends=false
    @State private var account:EchoPerson?
    @State private var error=""
    @State private var confirm=false
    var body:some View {
        NavigationStack {
            Group {
                if c.token.isEmpty { AccountForm() }
                else if let user=account {
                    if friends { FriendsScreen(me:user.handle) }
                    else { profile(user) }
                } else if !error.isEmpty {
                    VStack {Text(error);Button("Повторить"){ Task{await load()} }}
                } else { ProgressView() }
            }.miniPlayerInset()
        }.id(c.token).task(id:c.token){account=nil;await load()}
            .onAppear{if account != nil {Task {await load()}}}
    }
    private func profile(_ user:EchoPerson)->some View {
        ScrollView {
            VStack(spacing:16) {
                IdentityCard(user:user)
                NavigationLink {
                    StyleEditor(draft:user){ account=$0;c.avatar=$0.avatar ?? "" }
                } label:{
                    Label("Изменить профиль",systemImage:"pencil")
                        .font(.headline).frame(maxWidth:.infinity,minHeight:48)
                        .background(.white,in:Capsule()).foregroundColor(.black)
                }
                VStack(spacing:0) {
                    if user.verified==true {
                        HStack{Label("Почта подтверждена",systemImage:"checkmark.circle");Spacer()}.frame(minHeight:52).foregroundStyle(.secondary)
                    } else {
                        NavigationLink {ConfirmAddress {account?.verified=true}} label:{option("Подтвердить почту","envelope")}
                    }
                    if user.role=="artist" {
                        NavigationLink { Hub("studio") }label:{option("Студия артиста","mic")}
                        NavigationLink { EchoArtist(user:user) }label:{option("Мои релизы","opticaldisc")}
                    }
                    NavigationLink { ServicesView() } label:{option("Музыкальные сервисы","headphones")}
                    NavigationLink { SettingsView() } label:{option("Настройки","gearshape")}
                    NavigationLink { Hub("admin") } label:{option(user.role=="admin" ? "Права артистов" : "Доступ владельца","key")}
                }.padding(.horizontal,16).background(Color(white:0.09),in:RoundedRectangle(cornerRadius:18))
                Button("Выйти из аккаунта",role:.destructive){confirm=true}.frame(minHeight:44).foregroundColor(.red)
                if !error.isEmpty { Text(error).foregroundStyle(.secondary) }
            }.buttonStyle(.plain).padding(.horizontal,16).padding(.bottom,18).frame(maxWidth:720)
        }.profileDecor(user).refreshable{await load()}.navigationTitle("Профиль").navigationBarTitleDisplayMode(.inline)
            .confirmationDialog("Выйти из Echo?",isPresented:$confirm,titleVisibility:.visible){
                Button("Выйти",role:.destructive){
                    Task {
                        let session=c.token
                        _=try? await c.request("/logout",[:])
                        if c.token==session {p.switchAccount("");c.save("")}
                    }
                }
            }
    }
    private func option(_ title:String,_ icon:String)->some View {
        HStack(spacing:12){
            Image(systemName:icon).frame(width:22)
            Text(title);Spacer()
            Image(systemName:"chevron.right").font(.footnote).foregroundStyle(.secondary)
        }.frame(minHeight:54).contentShape(Rectangle())
    }
    private func load() async {
        error=""
        guard !c.token.isEmpty else {return}
        do {
            let user:EchoPerson=try await c.read("/me")
            account=user;c.avatar=user.avatar ?? ""
        } catch let api as APIError where api.status==401 {
            p.switchAccount("");c.save("")
        } catch {if !Task.isCancelled && !(error is CancellationError) {self.error=error.localizedDescription}}
    }
}

struct AccountForm:View {
    enum Step {case login,signup,recovery}
    @EnvironmentObject var c:Community
    @EnvironmentObject var p:Player
    @State private var step=Step.login
    @State private var login=""
    @State private var email=""
    @State private var password=""
    @State private var code=""
    @State private var challenge=""
    @State private var message=""
    @State private var busy=false
    @State private var retry=Date.distantPast
    private var waiting:Bool{!challenge.isEmpty}
    private var title:String {
        if waiting {return step == .recovery ? "Новый пароль":"Подтвердите почту"}
        switch step {case .login:return "Вход в Echo";case .signup:return "Регистрация";case .recovery:return "Восстановление"}
    }
    private var submitTitle:String {
        if waiting {return step == .recovery ? "Сменить пароль":"Подтвердить"}
        switch step {case .login:return "Войти";case .signup:return "Зарегистрироваться";case .recovery:return "Получить код"}
    }
    private var ready:Bool {
        if waiting {return code.count==6 && password.count>=8}
        if step == .recovery {return !email.isEmpty}
        return !login.isEmpty && password.count>=8 && (step == .login || !email.isEmpty)
    }
    var body:some View {
        Form {
            Section {
                if waiting {
                    Text(step == .recovery ? "Если адрес подтверждён в Echo, код придёт на "+email+". Он действует 10 минут." : "Введите код из письма на "+email+". Он действует 10 минут.")
                    MailCode(value:$code)
                    if step == .recovery {SecureField("Новый пароль от 8 символов",text:$password).textContentType(.newPassword)}
                } else {
                    if step != .recovery { TextField(step == .signup ? "Логин":"Почта или логин",text:$login).textContentType(.username) }
                    if step != .login { TextField("Почта",text:$email).textContentType(.emailAddress).keyboardType(.emailAddress) }
                    if step != .recovery { SecureField("Пароль от 8 символов",text:$password).textContentType(step == .signup ? .newPassword:.password) }
                }
            } footer:{
                if step == .signup && !waiting {Text("Логин от 3 до 24 символов. Начните с латинской буквы.")}
            }
            if !message.isEmpty {Text(message).foregroundStyle(.secondary)}
            Button {submit()} label:{if busy {ProgressView()}else{Text(submitTitle)}}.disabled(!ready)
            if waiting {
                ResendButton(until:retry){submit(resend:true)}
                Button("Назад"){challenge="";message="";code=""}
            } else {
                if step == .login {Button("Забыли пароль?"){if login.contains("@"){email=login};change(.recovery)}}
                Button(step == .login ? "Создать аккаунт":"Вернуться ко входу"){change(step == .login ? .signup:.login)}
                NavigationLink("Настройки"){SettingsView()}
            }
        }.disabled(busy).textInputAutocapitalization(.never).autocorrectionDisabled()
            .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
    }
    private func change(_ next:Step){step=next;password="";challenge="";code="";message=""}
    private func submit(resend:Bool=false){
        guard !busy else{return}
        busy=true;message=""
        Task {
            defer {busy=false}
            do {
                let confirm=waiting && !resend
                let path:String
                var fields:[String:Any]=[:]
                switch step {
                case .login: path="/login";fields=["login":login,"password":password]
                case .signup: path="/register";fields=["version":2,"email":email,"login":login,"password":password]
                case .recovery:
                    path=confirm ? "/password/reset":"/password/request"
                    fields=["email":email]
                    if confirm {fields["password"]=password}
                }
                if confirm {fields["challenge"]=challenge;fields["code"]=code}
                let reply=try await c.request(path,fields)
                try Task.checkCancellation()
                if let key=reply["challenge"] as? String {
                    challenge=key;code="";retry=Date().addingTimeInterval(60)
                } else if let session=reply["session"] as? String {
                    p.switchAccount(session);c.save(session)
                } else if reply["changed"] as? Bool == true {
                    login=email;change(.login);message="Пароль обновлён. Войдите заново."
                } else {message="Повторите попытку"}
            }catch{message=error.localizedDescription}
        }
    }
}

private struct MailCode:View {
    @Binding var value:String
    var body:some View {
        TextField("Код из 6 цифр",text:$value).keyboardType(.numberPad).textContentType(.oneTimeCode)
            .monospacedDigit().onChange(of:value){ value=String($0.filter{$0.isASCII && $0.isNumber}.prefix(6)) }
    }
}
private struct ResendButton:View {
    let until:Date
    let resend:()->Void
    var body:some View {
        TimelineView(.periodic(from:.now,by:1)){ tick in
            let left=Int(ceil(until.timeIntervalSince(tick.date)))
            Button(left>0 ? "Повторить через "+String(left)+" с":"Отправить ещё раз",action:resend).disabled(left>0)
        }
    }
}

private struct ConfirmAddress:View {
    @EnvironmentObject private var c:Community
    @Environment(\.dismiss) private var dismiss
    @State private var code=""
    @State private var challenge=""
    @State private var error=""
    @State private var busy=false
    @State private var retry=Date.distantPast
    let didVerify:()->Void
    var body:some View {
        Form {
            if challenge.isEmpty {
                Text("Подтвердите адрес, указанный при регистрации. После этого через почту можно будет восстановить пароль.")
                Button("Получить код"){submit(false)}
            } else {
                Text("Код отправлен на почту аккаунта. Он действует 10 минут.")
                MailCode(value:$code)
                Button("Подтвердить"){submit(true)}.disabled(code.count != 6)
                ResendButton(until:retry){submit(false)}
            }
            if busy {ProgressView()}
            if !error.isEmpty {Text(error).foregroundStyle(.secondary)}
        }.disabled(busy).navigationTitle("Подтверждение почты").navigationBarTitleDisplayMode(.inline)
    }
    private func submit(_ confirm:Bool){
        busy=true;error=""
        Task {
            defer{busy=false}
            do {
                let reply=try await c.request("/email/verify",confirm ? ["code":code,"challenge":challenge]:[:])
                if let key=reply["challenge"] as? String {
                    challenge=key;code="";retry=Date().addingTimeInterval(60)
                } else if reply["verified"] as? Bool == true {didVerify();dismiss()}
            }catch{self.error=error.localizedDescription}
        }
    }
}

struct SongChip:View {
    @EnvironmentObject var p:Player
    let song:SharedSong
    var body:some View {
        Button {
            Task {
                if EchoSong.audioURL(song.id) != nil {
                    if let item=await EchoSong.catalog().first(where:{$0.id==song.id}){p.setQueue([item],start:0)}
                    else {p.toast("Трек недоступен")}
                } else if p.user==nil {p.showLogin=true}
                else if let item=try? await p.api.tracks([song.id]).first {p.setQueue([item],start:0)}
                else {p.toast("Трек недоступен")}
            }
        }label:{
            HStack(spacing:12){
                Image(systemName:"play.fill").font(.subheadline).frame(width:36,height:36).background(.white,in:Circle()).foregroundColor(.black)
                VStack(alignment:.leading,spacing:3){
                    Text(song.title).font(.headline)
                    Text(song.artist).font(.subheadline).foregroundStyle(.secondary)
                }.lineLimit(1)
                Spacer(minLength:0)
                Image(systemName:"waveform").foregroundStyle(.secondary)
            }.padding(12).background(Color.white.opacity(0.08),in:RoundedRectangle(cornerRadius:14))
        }.buttonStyle(.plain)
    }
}

struct EchoArtist:View {
    let user:EchoPerson
    @EnvironmentObject private var p:Player
    @State private var songs=[Track]()
    @State private var counts=[String:Int]()
    @State private var error=""
    @EnvironmentObject var c:Community
    var body:some View {
        ScrollView {
            VStack(alignment:.leading,spacing:16) {
                IdentityCard(user:user)
                if !songs.isEmpty {
                    SongShelf(title:"Новые релизы",tracks:Array(songs.prefix(8)))
                    Text("Популярное").font(.title2.bold())
                    ForEach(hits){ song in
                        TrackRow(track:song).onTapGesture{p.setQueue(hits,start:hits.firstIndex(of:song) ?? 0)}
                    }
                } else {Text(error).foregroundStyle(.secondary)}
            }.padding(.horizontal)
        }.profileDecor(user).navigationTitle("Артист").navigationBarTitleDisplayMode(.inline)
            .task {
                do {
                    struct Release:Decodable {var id:String;var title:String;var played:Int;var cover:String?;var clip:String?}
                    let rows:[Release]=try await c.read("/catalog?artist="+urlEncode(user.handle))
                    counts=Dictionary(uniqueKeysWithValues:rows.map{($0.id,$0.played)})
                    songs=rows.map {r in
                        Track(id:r.id,title:r.title,artist:user.handle,album:"Echo",cover:r.cover.map{EchoSong.base+"/media/"+$0},duration:0,available:true,clip:r.clip)
                    }
                    error="Пока нет релизов"
                } catch {self.error=error.localizedDescription}
            }.miniPlayerInset()
    }
    private var hits:[Track]{songs.sorted{(counts[$0.id] ?? 0) > (counts[$1.id] ?? 0)}}
}
struct ArtistByHandle:View {
    @EnvironmentObject var c:Community
    let handle:String
    @State private var user:EchoPerson?
    @State private var error=""
    var body:some View {
        Group {
            if let user {EchoArtist(user:user)}
            else if !error.isEmpty {Text(error)}
            else {ProgressView()}
        }.task(id:handle){
            do {user=try await c.read("/artist?id="+urlEncode(handle)) as EchoPerson}
            catch {self.error=error.localizedDescription}
        }
    }
}

// Keep artist navigation in the same NavigationStack as the music library.
struct EchoCatalog:View {
    @EnvironmentObject private var player:Player
    @EnvironmentObject private var c:Community
    @State private var tracks=[Track]()
    @State private var query=""
    @State private var message=""
    @State private var loading=true
    private var filtered:[Track] {
        let q=query.trimmingCharacters(in:.whitespacesAndNewlines)
        return q.isEmpty ? tracks:tracks.filter{ ($0.title+" @"+$0.artist).localizedCaseInsensitiveContains(q) }
    }
    var body:some View {
        let list=filtered
        ScrollView {
            LazyVStack(alignment:.leading,spacing:14) {
                if loading {ProgressView().frame(maxWidth:.infinity)}
                else if list.isEmpty {Text(message.isEmpty ? "Нет совпадений":message).foregroundStyle(.secondary)}
                ForEach(list){ track in
                    HStack(spacing:12){
                        Button {player.setQueue(list,start:list.firstIndex(of:track) ?? 0)}label:{
                            CoverView(url:track.cover,size:58)
                        }.accessibilityLabel("Слушать "+track.title)
                        VStack(alignment:.leading,spacing:4){
                            Button(track.title){player.setQueue(list,start:list.firstIndex(of:track) ?? 0)}
                                .font(.headline).lineLimit(1)
                            NavigationLink { ArtistByHandle(handle:track.artist) }label:{
                                HStack {Text("@"+track.artist);Image(systemName:"chevron.right").font(.caption)}
                            }.foregroundStyle(.secondary)
                        }
                        Spacer()
                    }
                }
            }.buttonStyle(.plain).padding(.horizontal)
        }.searchable(text:$query,prompt:"Трек или артист")
            .navigationTitle("Релизы Echo").navigationBarTitleDisplayMode(.inline)
            .task{await load()}.refreshable{await load()}.miniPlayerInset()
    }
    private func load() async {
        struct Item:Decodable {var id:String;var title:String;var artist:String;var cover:String?;var clip:String?}
        defer {loading=false}
        do {
            let items:[Item]=try await c.read("/catalog")
            tracks=items.filter{EchoSong.audioURL($0.id) != nil}.map{ item in
                Track(id:item.id,title:item.title,artist:item.artist,album:"Echo",cover:item.cover.map{EchoSong.base+"/media/"+$0},duration:0,available:true,clip:item.clip)
            }
            message=tracks.isEmpty ? "Пока нет релизов":""
        }catch{message=error.localizedDescription}
    }
}
