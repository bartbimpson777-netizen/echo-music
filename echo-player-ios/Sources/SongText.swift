import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

struct LyricLine {
    let time:Double
    let words:String
    let offset:Double
    static func parse(_ text:String)->[Self] {
        var offset=0.0
        if let range=text.range(of:#"(?i)\[offset:\s*[+-]?\d+\s*\]"#,options:.regularExpression) {
            offset=(Double(text[range].dropFirst(8).dropLast().trimmingCharacters(in:.whitespaces)) ?? 0)/1000
        }
        var lines=[Self]()
        for raw in text.split(whereSeparator:{$0.isNewline}) {
            var row=raw.trimmingCharacters(in:.whitespaces)[...]
            var times=[Double]()
            while row.first=="[",let stop=row.firstIndex(of:"]") {
                let parts=row[..<stop].dropFirst().split(separator:":")
                guard parts.count==2,let min=Int(parts[0]),
                      let sec=Double(parts[1].replacingOccurrences(of:",",with:".")),sec.isFinite else { break }
                times.append(Double(min)*60+sec-offset)
                row=row[row.index(after:stop)...].drop(while:{$0.isWhitespace})
            }
            for time in times { lines.append(Self(time:time,words:row.isEmpty ? "♪" : String(row),offset:offset)) }
        }
        return lines.sorted{$0.time<$1.time}
    }
}

struct SongText:Decodable {
    let trackName:String?
    let artistName:String?
    let albumName:String?
    let duration:Double?
    let syncedLyrics:String?
    let plainLyrics:String?
    let lyrics:String?
    var plain:String? {
        guard let text=(plainLyrics ?? lyrics)?.trimmingCharacters(in:.whitespacesAndNewlines),
              !text.isEmpty else {return nil}
        return text
    }
    var synced:Bool {
        guard let lrc=syncedLyrics else{return false}
        return lrc.range(of:#"\[\d+:\d+"#,options:.regularExpression) != nil
    }
    static func clean(_ text:String)->String {
        text.replacingOccurrences(of:#"(?i)\s*[(\[]\s*(?:feat\.?|ft\.?|featuring)\s+[^)\]]+[)\]]|\s+(?:feat\.?|ft\.?|featuring)\s+.+$"#,with:"",options:.regularExpression)
            .trimmingCharacters(in:.whitespaces)
    }
    static func key(_ text:String)->String {
        clean(text).lowercased().replacingOccurrences(of:"ё",with:"е").filter{$0.isLetter || $0.isNumber}
    }
    struct Result {
        var lrc:String?
        var plain:String?
    }
    static func best(_ candidates:[Self],title:String,artist:String,primary:String,album:String,duration:Double)->Result? {
        let wanted=key(title),names=[key(artist),key(primary)]
        guard !wanted.isEmpty else {return nil}
        var score = -Double.infinity
        var match:Result?
        for r in candidates {
            guard let name=r.artistName,key(r.trackName ?? "")==wanted else {continue}
            let first=name.components(separatedBy:", ").first?.components(separatedBy:" & ").first?.components(separatedBy:";").first ?? name
            guard names.contains(key(name)) || key(first)==names[1] else {continue}
            let delta=duration>0 ? abs((r.duration ?? duration)-duration) : 0
            guard delta<=max(8,duration*0.06) else { continue }
            let timed=r.synced && delta<=3
            guard timed || r.plain != nil else {continue}
            let rank=Double(timed ? 100 : 0)+Double(!album.isEmpty && key(album)==key(r.albumName ?? "") ? 2 : 0)-delta
            if rank>score {
                match=Result(lrc:timed ? r.syncedLyrics:nil,plain:r.plain)
                score=rank
            }
        }
        return match
    }
    static func genius(_ artist:String,_ title:String)->URL? {
        var u=URLComponents(string:"https://genius.com/search")
        u?.queryItems=[URLQueryItem(name:"q",value:artist+" "+title)]
        return u?.url
    }
    static func find(title:String,artist:String,primary:String,album:String,duration:Double) async throws -> Result? {
        guard !title.isEmpty,!primary.isEmpty else {return nil}
        var failed=false
        func fetch<T:Decodable>(_ type:T.Type,_ path:String,_ params:[String:String]=[:]) async -> T? {
            guard !Task.isCancelled,var u=URLComponents(string:path) else {return nil}
            if !params.isEmpty {
                u.queryItems=params.map{URLQueryItem(name:$0.key,value:$0.value)}
                u.percentEncodedQuery=u.percentEncodedQuery?.replacingOccurrences(of:"+",with:"%2B")
            }
            guard let url=u.url else{return nil}
            do {
                let (data,response)=try await URLSession.shared.data(for:URLRequest(url:url,timeoutInterval:4.5))
                let status=(response as? HTTPURLResponse)?.statusCode
                if status==404 {return nil}
                guard status==200 else {failed=true;return nil}
                return try JSONDecoder().decode(type,from:data)
            } catch {failed=true;return nil}
        }
        var args=["track_name":title,"artist_name":artist]
        if !album.isEmpty{args["album_name"]=album}
        if duration>0 && duration.isFinite {args["duration"]=String(Int(duration.rounded()))}
        let direct=await fetch(Self.self,"https://lrclib.net/api/get",args)
        let valid=duration<=0 || abs((direct?.duration ?? duration)-duration)<=3
        if let direct,valid,direct.synced {return Result(lrc:direct.syncedLyrics,plain:direct.plain)}
        let query=clean(title)
        let rows=await fetch([Self].self,"https://lrclib.net/api/search",["artist_name":primary,"track_name":query])
        let match=best(rows ?? [],title:title,artist:artist,primary:primary,album:album,duration:duration)
        if match?.lrc != nil {return match}
        if valid,let text=direct?.plain {return Result(plain:text)}
        if let match {return match}
        let segments=[primary,query].compactMap{$0.addingPercentEncoding(withAllowedCharacters:.alphanumerics)}
        if segments.count==2,let other=await fetch(Self.self,"https://api.lyrics.ovh/v1/"+segments.joined(separator:"/")),let plain=other.plain{
            return Result(plain:plain)
        }
        if failed {throw URLError(.cannotLoadFromNetwork)}
        return nil
    }
}
