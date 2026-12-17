import SwiftUI
import PhotosUI
import ImageIO

enum Atmosphere:String,CaseIterable,Identifiable {
    case eclipse, tide, gaze, polar, blossom, vinyl
    var id:String {rawValue}
    var title:String {
        switch self {case .eclipse:return "Затмение";case .tide:return "Глубина";case .gaze:return "Взгляд";case .polar:return "Полюс";case .blossom:return "Лунный сад";case .vinyl:return "Винил"}
    }
    var color:String {
        switch self {case .eclipse:return "#CCD5E7";case .tide:return "#75DCFF";case .gaze:return "#FF475B";case .polar:return "#70EAD0";case .blossom:return "#FFA8BE";case .vinyl:return "#FFAA59"}
    }
    var image:Image {
        let n=Self.allCases.firstIndex(of:self) ?? 0
        return Image(uiImage:UIImage(named:"hub/sky"+String(n)+".jpg") ?? UIImage())
    }
}

// Decode only the requested GIF frame. No browser or array of full-size frames.
private struct ProfilePhoto:View {
    let id:String
    var maximum=900
    @State private var failed=false
    @State private var retry=0
    @State private var still:UIImage?
    @State private var gif:CGImageSource?
    @State private var times=[Double]()
    @Environment(\.scenePhase) private var scene
    @Environment(\.accessibilityReduceMotion) private var reduce
    @EnvironmentObject private var look:Look
    private func thumbnail(_ src:CGImageSource,_ i:Int)->UIImage? {
        guard let frame=CGImageSourceCreateThumbnailAtIndex(src,i,[
            kCGImageSourceCreateThumbnailFromImageAlways:true,kCGImageSourceCreateThumbnailWithTransform:true,
            kCGImageSourceThumbnailMaxPixelSize:maximum,kCGImageSourceShouldCache:false
        ] as CFDictionary) else {return nil}
        return UIImage(cgImage:frame)
    }
    var body:some View {
        ZStack {
            Color.clear
            if let gif,let length=times.last,scene == .active,!reduce,look.motion {
                TimelineView(.animation(minimumInterval:1.0/15)) { tick in
                    let instant=tick.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy:length)
                    let i=times.firstIndex(where:{$0>instant}) ?? 0
                    if let image=thumbnail(gif,i){Image(uiImage:image).resizable().scaledToFill()}
                }
            } else if let still {Image(uiImage:still).resizable().scaledToFill()}
            else if failed && maximum>100 {
                Button {retry+=1}label:{
                    Image(systemName:"arrow.clockwise").frame(width:44,height:44).background(.black.opacity(0.65),in:Circle())
                }.accessibilityLabel("Загрузить фото ещё раз")
            }
        }.task(id:id+String(retry)){
            gif=nil;still=nil;times=[];failed=false
            guard !id.isEmpty,let url=URL(string:EchoSong.base+"/media/"+id),
                  let (data,response)=try? await URLSession.shared.data(from:url),!Task.isCancelled,
                  (response as? HTTPURLResponse)?.statusCode==200,data.count<=6291456,
                  let src=CGImageSourceCreateWithData(data as CFData,nil),let first=thumbnail(src,0) else{
                if !Task.isCancelled {failed=true}
                return
            }
            still=first
            let count=CGImageSourceGetCount(src)
            if count>1 && maximum>100 {
                var total=0.0
                var stamps=[Double]()
                for i in 0..<min(600,count) {
                    let props=CGImageSourceCopyPropertiesAtIndex(src,i,nil) as? [CFString:Any]
                    let info=props?[kCGImagePropertyGIFDictionary] as? [CFString:Any]
                    total+=max(0.02,info?[kCGImagePropertyGIFDelayTime] as? Double ?? 0.1)
                    stamps.append(total)
                }
                times=stamps;gif=src
            }
        }
    }
}

struct SkyLayer:View {
    let theme:Atmosphere
    var body:some View {
        GeometryReader { geo in
            theme.image.resizable().scaledToFill()
                .frame(width:geo.size.width,height:geo.size.height,alignment:.trailing).clipped()
        }.accessibilityHidden(true).allowsHitTesting(false)
    }
}

// One transparent canvas spans the profile, including the actions below the identity.
struct ProfileAtmosphere:View {
    let user:EchoPerson
    @Environment(\.accessibilityReduceMotion) private var reduce
    @Environment(\.scenePhase) private var scene
    @EnvironmentObject private var look:Look
    var body:some View {
        if let style=user.effect,style != "none",!style.isEmpty {
            let paused=reduce || !look.motion || scene != .active
            TimelineView(.animation(minimumInterval:1.0/20,paused:paused)){ tick in
                let t=paused ? 4.0:tick.date.timeIntervalSinceReferenceDate
                Canvas {ctx,size in
                    draw(&ctx,size,style,t)
                }
            }.allowsHitTesting(false).accessibilityHidden(true)
        }
    }
    private func draw(_ ctx:inout GraphicsContext,_ size:CGSize,_ style:String,_ t:Double){
        let w=size.width,h=size.height
        guard w>0,h>0 else{return}
        let tint=Atmosphere(rawValue:style).map{Color(hex:$0.color)} ?? user.tint
        if style=="vinyl" {
            for i in 0..<13 {
                let r=w*(0.5+Double(i)*0.032)
                var arc=Path()
                let start=t*0.19+Double(i)*1.7
                arc.addArc(center:CGPoint(x:w*1.23,y:h*0.72),radius:r,startAngle:.radians(start),endAngle:.radians(start+3.6),clockwise:false)
                ctx.stroke(arc,with:.color(tint.opacity(0.24)),lineWidth:i%4==0 ? 1.8:0.6)
            }
        }
        if style=="polar" || style=="aurora" {
            for i in 0..<3 {
                let x=w*(0.5+0.6*cos(t*0.35+Double(i)*2.1))
                let y=h*(0.19+Double(i)*0.32+0.08*sin(t*0.4))
                let color=i==1 ? Color.indigo:tint
                let shade=Gradient(colors:[color.opacity(0.24),.clear])
                ctx.fill(Path(CGRect(origin:.zero,size:size)),with:.radialGradient(shade,center:CGPoint(x:x,y:y),startRadius:0,endRadius:w*0.55))
            }
        }
        for i in 0..<48 {
            let phase=(t/(7+Double(i%8))+Double(i)*0.371).truncatingRemainder(dividingBy:1)
            let x=Double((i*43)%101)/100*w+13*sin(phase*6.28)
            let down=["gaze","sakura","blossom","stars"].contains(style)
            let y=(down ? phase:1-phase)*h
            var brush=ctx
            brush.opacity=sin(phase*Double.pi)*(x<w*0.7 ? 0.39:0.76)
            brush.translateBy(x:x,y:y)
            let r=Double(i%4+1)
            if style=="blossom" || style=="sakura" {
                brush.rotate(by:.radians(phase*8+Double(i)))
                let petal=Path(ellipseIn:CGRect(x:-r*1.7,y:-r,width:r*3.4,height:r*2))
                brush.fill(petal,with:.color(i%3==0 ? .white:.pink))
            } else if style=="gaze" || style=="stars" {
                var slash=Path()
                slash.move(to:.zero);slash.addLine(to:CGPoint(x:-r*3,y:r*4))
                brush.stroke(slash,with:.color(style=="gaze" ? .red:.white),lineWidth:r*0.54)
            } else if style=="tide" && i%3==0 {
                brush.stroke(Path(ellipseIn:CGRect(x:0,y:0,width:r*3,height:r*3)),with:.color(tint),lineWidth:1)
            } else {
                let dot=CGRect(x:0,y:0,width:r*0.75,height:r*0.75)
                brush.fill(Path(ellipseIn:dot),with:.color(i%3==0 ? tint:.white))
                if i%7==0 {
                    brush.fill(Path(ellipseIn:dot.insetBy(dx:-4,dy:0)),with:.color(.white))
                    brush.fill(Path(ellipseIn:dot.insetBy(dx:0,dy:-4)),with:.color(.white))
                }
            }
        }
    }
}

extension View {
    func profileDecor(_ user:EchoPerson)->some View {
        self.background {
            if let id=user.wallpaper,!id.isEmpty {
                GeometryReader { geo in
                    ProfilePhoto(id:id,maximum:1500).frame(width:geo.size.width,height:geo.size.height)
                        .clipped().opacity(0.52)
                }.allowsHitTesting(false)
            } else if let theme=Atmosphere(rawValue:user.effect ?? "") {
                SkyLayer(theme:theme).opacity(0.24)
            }
        }.overlay {ProfileAtmosphere(user:user)}
    }
}

struct Portrait:View {
    let user:EchoPerson
    var size:CGFloat=90
    @Environment(\.accessibilityReduceMotion) private var reduce
    @Environment(\.scenePhase) private var scene
    @EnvironmentObject private var look:Look
    var body:some View {
        ZStack {
            Circle().fill(Color(white:0.09))
                .overlay(Circle().fill(user.tint.opacity(0.22)))
                .overlay(Text(String(user.display.prefix(1)).uppercased()).font(.system(size:size*0.43,weight:.bold)))
            if let id=user.avatar,!id.isEmpty {
                ProfilePhoto(id:id,maximum:size>50 ? 250:100).frame(width:size,height:size).clipShape(Circle())
            }
        }.frame(width:size,height:size)
            .overlay {
                if let frame=user.frame,!frame.isEmpty,frame != "none" {
                    TimelineView(.animation(minimumInterval:1.0/24,paused:reduce || !look.motion || scene != .active || size<50)){tick in
                        let time=reduce || !look.motion || size<50 ? 0 : tick.date.timeIntervalSinceReferenceDate
                        ornament(frame,time:time).frame(width:size*1.40,height:size*1.40)
                    }
                }
            }.padding(size*0.16).accessibilityElement(children:.contain)
    }
    private func ornament(_ frame:String,time:Double)->some View {
        let tint=Atmosphere(rawValue:frame).map{Color(hex:$0.color)} ?? user.tint
        let speed=frame=="gaze" ? 0.0 : time*0.55
        return Canvas {ctx,bounds in
            let r=size*0.52
            ctx.translateBy(x:bounds.width/2,y:bounds.height/2)
            let rect=CGRect(x:-r,y:-r,width:2*r,height:2*r)
            ctx.stroke(Path(ellipseIn:rect),with:.color(tint.opacity(0.8)),lineWidth:r*0.055)
            if frame=="vinyl" {
                for j in 1...4 {
                    let pad=r*CGFloat(j)*0.051
                    ctx.stroke(Path(ellipseIn:rect.insetBy(dx:-pad,dy:-pad)),with:.color(j==3 ? tint:.black),lineWidth:r*0.05)
                }
            }
            if frame=="polar" {
                var path=Path()
                path.addEllipse(in:rect.insetBy(dx:-r*0.1,dy:-r*0.1))
                ctx.stroke(path,with:.linearGradient(Gradient(colors:[.indigo,.mint,.cyan,.indigo]),startPoint:CGPoint(x:-r,y:-r),endPoint:CGPoint(x:r,y:r)),lineWidth:r*0.12)
            }
            if frame=="gaze" {
                for side in [-1.0,1.0] {
                    var horn=Path()
                    horn.move(to:CGPoint(x:side*r*0.4,y:-0.94*r))
                    horn.addQuadCurve(to:CGPoint(x:side*r*0.94,y:-1.21*r),control:CGPoint(x:side*r*0.88,y:-0.93*r))
                    horn.addQuadCurve(to:CGPoint(x:side*r*0.84,y:-0.5*r),control:CGPoint(x:side*r*1.06,y:-0.8*r))
                    horn.closeSubpath()
                    ctx.fill(horn,with:.color(.red))
                    ctx.stroke(horn,with:.color(.black),lineWidth:r*0.035)
                }
            }
            if frame=="tide" || frame=="halo" {
                var wave=Path()
                wave.move(to:CGPoint(x:-r,y:0.15*r))
                wave.addCurve(to:CGPoint(x:r,y:0.1*r),control1:CGPoint(x:-0.2*r,y:1.5*r),control2:CGPoint(x:0.3*r,y:0.2*r+0.16*r*sin(time*2)))
                ctx.stroke(wave,with:.color(tint),lineWidth:r*0.10)
                ctx.stroke(wave,with:.color(.white),lineWidth:r*0.026)
            }
            let count=frame=="petals" ? 12 : (frame=="blossom" ? 7:3)
            ctx.rotate(by:.radians(speed))
            for i in 0..<count {
                ctx.rotate(by:.degrees(360/Double(count)))
                if frame=="blossom" {
                    var flower=ctx
                    flower.translateBy(x:r*1.06,y:0)
                    for _ in 0..<5 {
                        flower.rotate(by:.degrees(72))
                        flower.fill(Path(ellipseIn:CGRect(x:-0.06*r,y:0,width:r*0.12,height:r*0.16)),with:.color(tint))
                    }
                    flower.fill(Path(ellipseIn:CGRect(x:-0.04*r,y:-0.04*r,width:0.08*r,height:0.08*r)),with:.color(.yellow))
                    continue
                }
                var arc=Path()
                arc.addArc(center:.zero,radius:r*1.06,startAngle:.degrees(12),endAngle:.degrees(260/Double(count)),clockwise:false)
                ctx.stroke(arc,with:.color(i==1 ? .white:tint),lineWidth:r*(frame=="comet" ? 0.09:0.04))
                var star=Path()
                let k=r*(i==0 ? 0.22:0.13)*(0.88+0.12*sin(time*2))
                for j in 0..<8 {
                    let rad=Double(j)*Double.pi/4
                    let len=j%2==0 ? k:k*0.32
                    let point=CGPoint(x:r*1.06+len*cos(rad),y:len*sin(rad))
                    if j==0 {star.move(to:point)} else {star.addLine(to:point)}
                }
                ctx.fill(star,with:.color(frame=="tide" ? .yellow:.white))
            }
        }.allowsHitTesting(false)
    }
}

struct IdentityCard:View {
    let user:EchoPerson
    var preview=false
    private var theme:Atmosphere?{Atmosphere(rawValue:user.effect ?? "")}
    var body:some View {
        VStack(alignment:.leading,spacing:0){
            ZStack {
                LinearGradient(colors:[user.tint.opacity(0.7),Color(white:0.09)],startPoint:.topTrailing,endPoint:.bottomLeading)
                if let id=user.banner,!id.isEmpty {
                    GeometryReader { geo in
                        ProfilePhoto(id:id).frame(width:geo.size.width,height:geo.size.height).clipped()
                    }
                }
                if let theme,user.banner?.isEmpty != false {SkyLayer(theme:theme)}
                LinearGradient(colors:[.clear,Color(white:0.075).opacity(0.9)],startPoint:UnitPoint(x:0.5,y:0.64),endPoint:.bottom)
            }.frame(height:preview ? 116:174)
            VStack(alignment:.leading,spacing:9){
                HStack(alignment:.bottom){
                    Portrait(user:user,size:preview ? 64:88)
                    Spacer()
                    if user.role != "listener" {
                        Label(user.role=="artist" ? "Артист":"Владелец",systemImage:"checkmark.seal.fill")
                            .font(.subheadline.bold()).foregroundColor(user.tint)
                    }
                }.padding(.bottom,6)
                Text(user.display).font(preview ? .title2.bold():.title.bold()).lineLimit(2)
                Text("@"+user.handle).foregroundStyle(.secondary)
                if !preview {
                    if let status=user.status,!status.isEmpty {Text(status).foregroundColor(user.tint)}
                    if let bio=user.bio,!bio.isEmpty {Text(bio).padding(.vertical,4)}
                    if let song=user.favorite {
                        Text("Любимый трек").font(.footnote).foregroundStyle(.secondary).padding(.top,8)
                        SongChip(song:song)
                    }
                }
            }.padding(.horizontal,18).padding(.bottom,18).padding(.top,preview ? -46:-62)
        }.background {
            if preview,let id=user.wallpaper,!id.isEmpty {
                GeometryReader { geo in
                    ProfilePhoto(id:id).frame(width:geo.size.width,height:geo.size.height).clipped().opacity(0.5)
                }
            } else if let theme,user.wallpaper?.isEmpty != false {
                SkyLayer(theme:theme).opacity(0.17)
            }
        }.background(Color(white:0.075).opacity(user.wallpaper?.isEmpty == false ? 0.62:1)).overlay {if preview {ProfileAtmosphere(user:user)}}.clipShape(RoundedRectangle(cornerRadius:22,style:.continuous))
    }
}

struct StyleEditor:View {
    @State var draft:EchoPerson
    var saved:(EchoPerson)->Void
    @EnvironmentObject private var c:Community
    @EnvironmentObject private var p:Player
    @Environment(\.dismiss) private var dismiss
    @State private var busy=false
    @State private var error=""
    @State private var photo:PhotosPickerItem?
    @State private var target="avatar"
    @State private var choosing=false
    @State private var tab=0
    @Environment(\.accessibilityReduceMotion) private var reduce
    private func binding(_ key:WritableKeyPath<EchoPerson,String?>,_ fallback:String="")->Binding<String>{
        Binding(get:{draft[keyPath:key] ?? fallback},set:{draft[keyPath:key]=$0})
    }
    var body:some View {
        ScrollView {
            VStack(alignment:.leading,spacing:16){
                IdentityCard(user:draft,preview:true)
                if !error.isEmpty {Text(error).foregroundColor(.red)}
                Picker("Оформление",selection:$tab){
                    Text("Стиль").tag(0);Text("О себе").tag(1)
                }.pickerStyle(.segmented)
                if tab==0 { styles } else { info }
            }.padding(16).frame(maxWidth:690)
        }.navigationTitle("Изменить профиль").navigationBarTitleDisplayMode(.inline)
            .toolbar{
                ToolbarItem(placement:.confirmationAction) {
                    if busy { ProgressView() }
                    else {Button("Сохранить"){busy=true;Task{await save()}}}
                }
            }.disabled(busy)
            .photosPicker(isPresented:$choosing,selection:$photo,matching:.images,preferredItemEncoding:.current)
            .onChange(of:photo){item in
                guard let item,!busy else{return}
                busy=true
                Task {await upload(item)}
            }
    }
    private var styles:some View {
        Group {
            Text("Наборы").font(.headline)
            LazyVGrid(columns:Array(repeating:GridItem(.flexible(),spacing:12),count:3),spacing:12) {
                ForEach(Atmosphere.allCases){ theme in
                    Button {
                        withAnimation(reduce ? nil:.easeOut(duration:0.2)){
                            draft.effect=theme.id;draft.frame=theme.id;draft.color=theme.color
                        }
                    }label:{
                        VStack(spacing:6) {
                            SkyLayer(theme:theme).frame(height:70)
                                .clipShape(RoundedRectangle(cornerRadius:11))
                                .overlay(RoundedRectangle(cornerRadius:11).stroke(draft.effect==theme.id && draft.frame==theme.id ? Color.white:Color.clear,lineWidth:2))
                            Text(theme.title).font(.footnote)
                        }.frame(minHeight:44)
                    }.buttonStyle(.plain)
                }
            }
            VStack(spacing:0) {
                menu("Эффект",key:\.effect,extra:[("stars","Звездопад"),("sakura","Сакура"),("aurora","Сияние")])
                Divider()
                menu("Рамка",key:\.frame,extra:[("comet","Комета"),("halo","Сияние"),("petals","Жемчуг")])
                Divider()
                HexPicker(title:"Цвет",hex:binding(\.color,"#ff997b")).frame(minHeight:54)
            }.padding(.horizontal,14).surface(16)
            HStack(spacing:10) {
                photoButton("avatar","Аватар")
                photoButton("banner","Баннер")
                photoButton("wallpaper","Фон")
            }
            Text("Баннер виден вверху, фон — на всём экране профиля. Фото или GIF до 6 МБ доступны по ссылке.").font(.footnote).foregroundStyle(.secondary)
        }
    }
    private func photoButton(_ key:String,_ label:String)->some View {
        Menu {
            Button("Выбрать из Фото"){target=key;choosing=true}
            Button("Убрать",role:.destructive){if key=="avatar" {draft.avatar=nil}else if key=="banner" {draft.banner=nil}else{draft.wallpaper=nil}}
        }label:{Text(label).frame(maxWidth:.infinity,minHeight:48).surface(14)}
    }
    private func menu(_ title:String,key:WritableKeyPath<EchoPerson,String?>,extra:[(String,String)])->some View {
        let items=[("none","Нет")]+Atmosphere.allCases.map{($0.id,$0.title)}+extra
        let selected=draft[keyPath:key] ?? ""
        return Menu {
            ForEach(items,id:\.0){ item in
                Button {draft[keyPath:key]=item.0}label:{
                    if selected==item.0 {Label(item.1,systemImage:"checkmark")}else{Text(item.1)}
                }
            }
        }label:{
            HStack{Text(title);Spacer();Text(items.first{$0.0==selected}?.1 ?? "Нет").foregroundStyle(.secondary);Image(systemName:"chevron.up.chevron.down").font(.caption)}.frame(minHeight:52)
        }.foregroundColor(.white)
    }
    private var info:some View {
        Group {
            TextField("Имя",text:binding(\.name)).padding().surface(14)
            TextField("Статус",text:binding(\.status)).padding().surface(14)
            TextField("О себе",text:binding(\.bio),axis:.vertical).lineLimit(3...8).padding().surface(14)
            if let song=draft.favorite {
                SongChip(song:song)
                Button("Убрать любимый трек",role:.destructive){draft.favorite=nil}
            }
            if let track=p.current {
                Button("Закрепить · "+track.title){draft.favorite=SharedSong(track)}.frame(minHeight:44)
            }
        }
    }
    private func upload(_ item:PhotosPickerItem) async {
        busy=true;error=""
        defer {busy=false;photo=nil}
        do {
            guard let raw=try await item.loadTransferable(type:Data.self) else{throw APIError(message:"Не удалось открыть фото")}
            let data:Data
            if raw.starts(with:[71,73,70,56]) {data=raw}
            else {
                let limit=target=="avatar" ? 720:1600
                data=try await Task.detached(priority:.userInitiated){
                    guard let src=CGImageSourceCreateWithData(raw as CFData,nil),
                          let image=CGImageSourceCreateThumbnailAtIndex(src,0,[
                            kCGImageSourceCreateThumbnailFromImageAlways:true,
                            kCGImageSourceCreateThumbnailWithTransform:true,
                            kCGImageSourceThumbnailMaxPixelSize:limit
                          ] as CFDictionary),
                          let jpeg=UIImage(cgImage:image).jpegData(compressionQuality:0.88) else{
                        throw APIError(message:"Не удалось подготовить фото")
                    }
                    return jpeg
                }.value
            }
            guard data.count<=6291456 else {throw APIError(message:"Выберите фото или GIF до 6 МБ")}
            let result:[String:String]=try await c.read("/photo",body:data)
            guard let id=result["id"],id.count==64 else{throw APIError(message:"Сервер не сохранил файл")}
            if target=="avatar" {draft.avatar=id}else if target=="banner" {draft.banner=id}else{draft.wallpaper=id}
        } catch {self.error=error.localizedDescription}
    }
    private func save() async {
        defer{busy=false}
        if (draft.name?.count ?? 0)>60 || (draft.bio?.count ?? 0)>500 || (draft.status?.count ?? 0)>80 {
            error="Имя до 60 символов, статус до 80, описание до 500.";return
        }
        if draft.color?.isEmpty != false {draft.color="#ff997b"}
        do {
            let _: [String:String]=try await c.read("/profile",body:JSONEncoder().encode(draft))
            saved(draft);dismiss()
        }catch{self.error=error.localizedDescription}
    }
}
