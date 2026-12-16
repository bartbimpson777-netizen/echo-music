import Foundation
import Security

struct Track: Identifiable, Hashable, Codable {
    var id: String
    var albumId: String?
    var title: String
    var artist: String
    var album: String
    var cover: String?
    var duration: Double
    var available: Bool
    var genre: String?
    var year: Int?
    var clip:String? = nil
    var artistID:String? = nil
    var credits:[ArtistCredit]? = nil

    var artists:[ArtistCredit] {
        if let credits, !credits.isEmpty { return credits }
        // Legacy library records stored only the first ID and a display string.
        let names=artist.components(separatedBy:", ").filter{!$0.isEmpty}
        return names.enumerated().map { ArtistCredit(id:$0.offset==0 ? artistID : nil,name:$0.element,portrait:nil) }
    }
}

struct ArtistCredit:Hashable,Codable {
    let id:String?
    let name:String
    let portrait:String?
    func appears(on track:Track)->Bool {
        track.artists.contains { entry in
            if let id, let other=entry.id { return id==other }
            return name.caseInsensitiveCompare(entry.name) == .orderedSame
        }
    }
}

struct Card: Identifiable, Hashable {
    enum Kind: String { case artist, album, playlist }
    var kind: Kind
    var key: String            // id артиста / альбома, либо "uid:kind" плейлиста
    var title: String
    var sub: String
    var cover: String?
    var id: String { kind.rawValue + "-" + key }
}

struct SearchResult {
    var tracks: [Track] = []
    var cards: [Card] = []
}

struct PlaylistInfo: Identifiable, Hashable {
    var uid: String
    var kind: String
    var title: String
    var count: Int
    var cover: String?
    var id: String { uid + ":" + kind }
}

struct Station: Identifiable, Hashable {
    var id: String
    var type: String
    var name: String
}

struct UserInfo {
    var uid: String
    var login: String
    var name: String
    var plus: Bool
}

struct APIError: LocalizedError {
    var message: String
    var status: Int = 0
    var errorDescription: String? { message }
}

enum Json {
    static func dict(_ a: Any?) -> [String: Any] { a as? [String: Any] ?? [:] }
    static func arr(_ a: Any?) -> [[String: Any]] { a as? [[String: Any]] ?? [] }
    static func str(_ a: Any?) -> String? {
        if let s = a as? String { return s }
        if let n = a as? NSNumber { return n.stringValue }
        return nil
    }
    static func num(_ a: Any?) -> Double { (a as? NSNumber)?.doubleValue ?? 0 }
}

func urlEncode(_ s: String) -> String {
    let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~"))
    return s.addingPercentEncoding(withAllowedCharacters: allowed) ?? s
}

// A Yandex grant belongs only to one Echo session. Guest grants stay in RAM.
enum TokenStore {
    private static let key = "yandex.token"
    private static let query: [String:Any] = [kSecClass as String:kSecClassGenericPassword,kSecAttrService as String:"local.echoplayer.yandex.v6",kSecAttrAccount as String:key]
    static func migrate() {
        let old:[String:Any] = [kSecClass as String:kSecClassGenericPassword,kSecAttrAccount as String:key,kSecAttrService as String:""]
        SecItemDelete(old as CFDictionary)
        UserDefaults.standard.removeObject(forKey:key)
    }
    static func save(_ token:String,owner:String) {
        clear()
        guard !owner.isEmpty else { return }
        var q = query
        q[kSecValueData as String] = try? JSONEncoder().encode([owner,token])
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(q as CFDictionary,nil)
    }
    static func load(owner:String) -> String? {
        var q=query
        q[kSecReturnData as String]=true
        var item:CFTypeRef?
        guard !owner.isEmpty,SecItemCopyMatching(q as CFDictionary,&item)==errSecSuccess,
              let data=item as? Data,let pair=try? JSONDecoder().decode([String].self,from:data),
              pair.count==2,pair[0]==owner else { clear();return nil }
        return pair[1]
    }
    static func clear(){SecItemDelete(query as CFDictionary)}
}
