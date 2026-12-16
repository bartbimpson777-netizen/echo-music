import SwiftUI

struct TimedWord {
    var text: String
    var time: Double
    static func split(_ text:String,start:Double,end:Double,offsetSeconds:Double=0) -> [Self] {
        var points = [(Double,String)]()
        let pieces = text.components(separatedBy:"<")
        if let first = pieces.first, !first.isEmpty { points.append((start,first)) }
        for part in pieces.dropFirst() {
            let parts = part.components(separatedBy:">")
            let stamp = parts[0].split(separator:":")
            if parts.count == 2, stamp.count == 2, let m = Double(stamp[0]), let s = Double(stamp[1]), (60*m+s).isFinite {
                points.append((60*m+s-offsetSeconds,parts[1]))
            } else { points.append((points.last?.0 ?? start,"<"+part)) }
        }
        var output = [Self]()
        for (i,point) in points.enumerated() {
            let words = point.1.split(whereSeparator:{ $0.isWhitespace }).map(String.init)
            let length = words.reduce(0) { $0 + $1.count+1 }
            let next = i+1 < points.count ? points[i+1].0 : end
            var offset = 0
            for word in words {
                let progress = Double(offset)/Double(length)
                output.append(Self(text:word,time:point.0+max(0,next-point.0)*progress))
                offset += word.count+1
            }
        }
        return output
    }
}

struct WordLayout: Layout {
    var gap: CGFloat
    func sizeThatFits(proposal:ProposedViewSize,subviews:Subviews,cache:inout ()) -> CGSize {
        layout(proposal.width ?? 350,subviews).size
    }
    func placeSubviews(in bounds:CGRect,proposal:ProposedViewSize,subviews:Subviews,cache:inout ()) {
        let frames = layout(bounds.width,subviews).frames
        for (item,frame) in zip(subviews,frames) {
            item.place(at:CGPoint(x:bounds.minX+frame.minX,y:bounds.minY+frame.minY),proposal:ProposedViewSize(frame.size))
        }
    }
    func layout(_ width:CGFloat,_ views:Subviews) -> (size:CGSize,frames:[CGRect]) {
        var frames = [CGRect]()
        var x: CGFloat = 0, y: CGFloat = 0, height: CGFloat = 0
        for item in views {
            let size = item.sizeThatFits(ProposedViewSize(width:width,height:nil))
            if x > 0 && x+size.width > width { x = 0; y += height+3; height = 0 }
            frames.append(CGRect(origin:CGPoint(x:x,y:y),size:size))
            x += size.width + gap
            height = max(height,size.height)
        }
        return (CGSize(width:width,height:y+height),frames)
    }
}

struct KaraokeLine: View {
    @EnvironmentObject var look: Look
    @Environment(\.accessibilityReduceMotion) private var reduce
    let words: [TimedWord]
    let time: Double?
    let playing: Bool
    var body: some View {
        let active = time.flatMap { t in words.lastIndex { $0.time <= t } }
        let motion = !reduce && look.motion && look.entrance != "none"
        let tint = Color(hex:look.glowColor)
        WordLayout(gap:look.lyricSize*0.24) {
            ForEach(words.indices,id:\.self) { i in
                let hot = i == active && playing
                Text(words[i].text)
                    .font(.system(size:look.lyricSize,weight:.bold,design:look.rounded ? .rounded : .default))
                    .foregroundColor(hot ? tint : .white.opacity(time == nil ? 0.36 : 0.88))
                    .shadow(color:hot ? tint : .clear,radius:look.glow)
                    .scaleEffect(motion && hot && look.entrance == "zoom" ? 1.08 : 1)
                    .offset(y:motion && hot && look.entrance == "rise" ? -4 : 0)
            }
        }.animation(motion ? .easeOut(duration:0.075) : nil,value:active)
    }
}
