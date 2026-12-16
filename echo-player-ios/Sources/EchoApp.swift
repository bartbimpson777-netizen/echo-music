import SwiftUI

@main
struct EchoApp: App {
    @StateObject private var player = Player()
    @StateObject private var look = Look()
    @StateObject private var community = Community()

    var body: some Scene {
        WindowGroup {
            RootView()
                .modifier(PresenceTask())
                .environmentObject(player.offline)
                .onReceive(player.offline.$notice){if !$0.isEmpty {player.toast($0)}}
                .environmentObject(player)
                .environmentObject(look).environmentObject(community)
                .preferredColorScheme(.dark)
                .task { await player.bootstrap(session:community.token) }
        }
    }
}
