import SwiftUI
import MediaPlayer

struct ServicesView: View {
    @EnvironmentObject var p: Player
    @State private var library = [MPMediaItem]()
    @State private var info = ""
    var body: some View {
        Form {
            Section("Яндекс Музыка") {
                if let user = p.user {
                    Text(user.name)
                    Button("Выйти",role:.destructive) { p.logout() }
                } else { Button("Войти через Яндекс") { p.showLogin = true } }
            }
            NavigationLink("Spotify, YouTube Music, SoundCloud и Deezer") { Hub("services") }
            Section("Apple Music") {
                Button("Разрешить доступ к медиатеке") {
                    MPMediaLibrary.requestAuthorization { status in
                        DispatchQueue.main.async {
                            guard status == .authorized else { info = "Нет доступа к медиатеке"; return }
                            library = MPMediaQuery.songs().items ?? []
                            info = library.isEmpty ? "Нет песен в медиатеке" : ""
                        }
                    }
                }
                if !info.isEmpty { Text(info) }
                if !library.isEmpty {
                    DisclosureGroup("Медиатека · \(library.count)") {
                        Button("Пауза Apple Music") { MPMusicPlayerController.applicationMusicPlayer.pause() }
                        ForEach(library,id:\.persistentID) { song in
                            Button((song.title ?? "") + " · " + (song.artist ?? "")) {
                                p.pause()
                                let player = MPMusicPlayerController.applicationMusicPlayer
                                player.setQueue(with:MPMediaItemCollection(items:[song]))
                                player.play()
                            }
                        }
                    }
                }
            }
        }.navigationTitle("Сервисы")
    }
}
