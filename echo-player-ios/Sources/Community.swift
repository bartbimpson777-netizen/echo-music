import SwiftUI
import WebKit
import PhotosUI
import Security

extension Track {
    var independent: Bool { id.hasPrefix("echo:") || id.hasPrefix("gh:") || id.hasPrefix("jf:") }
    var sharedSong: [String:String] { ["id":id,"title":title,"artist":artist] }
}

enum EchoSong {
    static let base = "https://echo-music-bart.roamingchime16.chatgpt.site"
    static func catalog() async -> [Track] {
        let request=URLRequest(url:URL(string:base+"/catalog")!,timeoutInterval:8)
        guard let (data,_)=try? await URLSession.shared.data(for:request),
              let list=try? JSONSerialization.jsonObject(with:data) as? [[String:Any]] else { return [] }
        return list.compactMap { row -> Track? in
            guard let id=Json.str(row["id"]),audioURL(id) != nil,let artist=Json.str(row["artist"]),let title=Json.str(row["title"]) else { return nil }
            let cover=Json.str(row["cover"]).map { base+"/media/"+$0 }
            return Track(id:id,title:title,artist:artist,album:"Echo",cover:cover,duration:0,available:true,clip:Json.str(row["clip"]))
        }
    }
    static func audioURL(_ id: String) -> URL? {
        guard id.range(of:"^echo:[a-f0-9]{64}$",options:.regularExpression) != nil else { return nil }
        return URL(string:base + "/media/" + id.dropFirst(5))
    }
}

@MainActor final class Community: ObservableObject {
    static let query: [String:Any] = [kSecClass as String:kSecClassGenericPassword,kSecAttrService as String:"local.echoplayer.session",kSecAttrAccount as String:"echo"]
    @AppStorage("echoAvatar") var avatar = ""
    @AppStorage("echoBroadcast") var sharing = false
    @Published var token = ""
    init() {
        var q = Self.query
        q[kSecReturnData as String] = true
        var item: CFTypeRef?
        if SecItemCopyMatching(q as CFDictionary,&item) == errSecSuccess, let d = item as? Data {
            token = String(decoding:d,as:UTF8.self)
        }
    }
    func save(_ value:String) {
        sharing = false
        avatar = ""
        token = value
        SecItemDelete(Self.query as CFDictionary)
        guard !value.isEmpty else { return }
        var q = Self.query
        q[kSecValueData as String] = Data(value.utf8)
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(q as CFDictionary,nil)
    }
    @discardableResult func request(_ path:String, _ object:[String:Any]? = nil) async throws -> [String:Any] {
        var req = URLRequest(url:URL(string:EchoSong.base+path)!)
        req.setValue(token,forHTTPHeaderField:"X-Echo-Session")
        if let object {
            req.httpMethod = "POST"
            req.httpBody = try JSONSerialization.data(withJSONObject:object)
        }
        let (data,response) = try await URLSession.shared.data(for:req)
        let result = Json.dict(try JSONSerialization.jsonObject(with:data))
        guard (response as? HTTPURLResponse)?.statusCode == 200 else {
            throw APIError(message:Json.str(result["error"]) ?? "Не удалось подключиться")
        }
        return result
    }
    func pin(_ track:Track, player:Player) {
        Task {
            do {
                var info = try await request("/me")
                info["favorite"] = track.sharedSong
                info["color"] = info["color"] ?? "#ff997b"
                try await request("/profile",info)
                player.toast("Закреплено в профиле")
            } catch { player.toast(error.localizedDescription) }
        }
    }
}

struct PresenceTask: ViewModifier {
    @EnvironmentObject var c:Community
    @EnvironmentObject var p:Player
    func body(content: Content) -> some View {
        content.task(id:c.token+String(c.sharing)+String(p.isPlaying)+(p.current?.id ?? "")) {
            guard !c.token.isEmpty else { return }
            if p.isPlaying, let t=p.current, t.id.hasPrefix("echo:") {
                _ = try? await c.request("/played",["id":t.id])
            }
            repeat {
                var body = [String:Any]()
                if c.sharing && p.isPlaying, let song = p.current { body["song"] = song.sharedSong }
                _ = try? await c.request("/presence",body)
                guard c.sharing && p.isPlaying else { return }
                try? await Task.sleep(nanoseconds:40_000_000_000)
            } while !Task.isCancelled
        }
    }
}

struct Hub: View {
    var route:String
    init(_ route:String) { self.route = route }
    @EnvironmentObject private var p:Player
    @EnvironmentObject private var c:Community
    @State private var web: WKWebView?
    @State private var picker = false
    @State private var photo:PhotosPickerItem?
    @State private var settings = false
    @State private var importing = false
    @State private var title = ""
    @State private var input = ""
    @State private var active = true
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        Group {
            if c.token.isEmpty {
                AccountForm()
            } else if active {
                EchoBrowser { action,payload,view in
                    handle(action,payload,view)
                }
            } else { Color.black }
        }
        .onAppear { active = true }
        .onDisappear { active = false; web = nil }
        .onChange(of:p.current?.id) { _ in
            web?.callAsyncJavaScript("echoHub.track(song)",arguments:["song":playable],in:nil,in:.page,completionHandler:nil)
        }
        .photosPicker(isPresented:$picker,selection:$photo,matching:.images,preferredItemEncoding:.current)
        .onChange(of:photo) { item in
            guard let item else { return }
            Task {
                defer { photo = nil }
                guard let raw = try? await item.loadTransferable(type:Data.self),let img = UIImage(data:raw) else { p.toast("Не удалось открыть фото"); return }
                let data = raw.starts(with:[71,73,70,56]) ? raw : (img.jpegData(compressionQuality:0.78) ?? raw)
                guard data.count <= 6291456 else { p.toast("Выберите изображение до 6 МБ"); return }
                web?.callAsyncJavaScript("echoHub.photo(bytes)",arguments:["bytes":data.base64EncodedString()],in:nil,in:.page,completionHandler:nil)
            }
        }
        .sheet(isPresented:$settings) { NavigationStack { SettingsView() } }
        .sheet(isPresented:$importing) { NavigationStack { ImportView(name:title,input:input) } }
        .miniPlayerInset()
    }
    private var playable: Any {
        if let t=p.current { return t.sharedSong }
        return NSNull()
    }
    private func handle(_ action:String,_ value:Any?,_ view:WKWebView) {
        let s = value as? String ?? ""
        let obj = Json.dict(value)
        switch action {
        case "ready":
            web = view
            view.callAsyncJavaScript("echoHub.open(route,token,song,share)",arguments:["route":route,"token":c.token,"song":playable,"share":c.sharing],in:nil,in:.page,completionHandler:nil)
        case "profile": p.tab=4;dismiss()
        case "session": p.switchAccount(s); c.save(s)
        case "sharing": c.sharing = value as? Bool ?? false
        case "avatar": c.avatar = s
        case "settings": settings = true
        case "photo": picker = true
        case "import":
            title = Json.str(obj["title"]) ?? ""
            input = Json.str(obj["text"]) ?? ""
            importing = true
        case "pause": p.pause()
        case "url":
            if let url=URL(string:s),url.scheme=="https",["accounts.spotify.com","accounts.google.com","secure.soundcloud.com","connect.deezer.com"].contains(url.host ?? "") { UIApplication.shared.open(url) }
        case "play":
            guard let id=Json.str(obj["id"]),let artist=Json.str(obj["artist"]),let title=Json.str(obj["title"]) else { return }
            if EchoSong.audioURL(id) != nil {
                let cover = Json.str(obj["cover"]).map { EchoSong.base+"/media/"+$0 }
                p.setQueue([Track(id:id,title:title,artist:artist,album:"Echo",cover:cover,duration:0,available:true,clip:Json.str(obj["clip"]))],start:0)
            } else if Int(id) != nil {
                if p.user == nil { p.showLogin = true; return }
                Task {
                    do { p.setQueue(try await p.api.tracks([id]),start:0) }
                    catch { p.toast(error.localizedDescription) }
                }
            }
        default: break
        }
    }
}

private struct EchoBrowser:UIViewRepresentable {
    let receive:(String,Any?,WKWebView)->Void
    class Bridge:NSObject,WKScriptMessageHandler,WKNavigationDelegate {
        let parent: EchoBrowser
        init(_ value:EchoBrowser) { parent = value }
        func userContentController(_ userContentController:WKUserContentController,didReceive message:WKScriptMessage) {
            guard message.frameInfo.isMainFrame,let web = message.webView, let body = message.body as? [String:Any], let action=body["action"] as? String else { return }
            parent.receive(action,body["payload"],web)
        }
        func webView(_ webView:WKWebView,decidePolicyFor navigationAction:WKNavigationAction,decisionHandler:@escaping(WKNavigationActionPolicy)->Void) {
            decisionHandler(navigationAction.request.url?.isFileURL == true ? .allow : .cancel)
        }
    }
    func makeCoordinator()->Bridge { Bridge(self) }
    func makeUIView(context:Context)->WKWebView {
        let config = WKWebViewConfiguration()
        config.userContentController.add(context.coordinator,name:"echo")
        let view = WKWebView(frame:.zero,configuration:config)
        view.isOpaque = false
        view.navigationDelegate = context.coordinator
        if let url=Bundle.main.url(forResource:"index",withExtension:"html",subdirectory:"hub") {
            view.loadFileURL(url,allowingReadAccessTo:url.deletingLastPathComponent())
        }
        return view
    }
    func updateUIView(_ uiView:WKWebView,context:Context) {}
    static func dismantleUIView(_ uiView:WKWebView,coordinator:Bridge) {
        uiView.configuration.userContentController.removeScriptMessageHandler(forName:"echo")
    }
}
