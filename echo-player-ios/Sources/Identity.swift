import SwiftUI
import PhotosUI
import ImageIO

enum Atmosphere:String,CaseIterable,Identifiable {
    case eclipse, tide, gaze
    var id:String {rawValue}
    var title:String {
        switch self {case .eclipse:return "Затмение";case .tide:return "Глубина";case .gaze:return "Взгляд"}
    }
    var color:String {
        switch self {case .eclipse:return "#CCD5E7";case .tide:return "#75DCFF";case .gaze:return "#FF475B"}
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
        Group {
            if let gif,let length=times.last,scene == .active,!reduce,look.motion {
                TimelineView(.animation(minimumInterval:1.0/15)) { tick in
                    let instant=tick.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy:length)
                    let i=times.firstIndex(where:{$0>instant}) ?? 0
                    if let image=thumbnail(gif,i){Image(uiImage:image).resizable().scaledToFill()}
                }
            } else if let still {Image(uiImage:still).resizable().scaledToFill()}
        }.task(id:id){
            gif=nil;still=nil;times=[]
            guard !id.isEmpty,let url=URL(string:EchoSong.base+"/media/"+id),
                  let (data,_)=try? await URLSession.shared.data(from:url),!Task.isCancelled,
                  let src=CGImageSourceCreateWithData(data as CFData,nil) else{return}
            still=thumbnail(src,0)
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
    var compact=false
    @Environment(\.accessibilityReduceMotion) private var reduce
    @Environment(\.scenePhase) private var scene
    @EnvironmentObject private var look:Look
    var body:some View {
        GeometryReader { geo in
            let w=geo.size.width,h=geo.size.height
            ZStack {
                theme.image.resizable().scaledToFill()
                    .frame(width:w,height:h,alignment:.trailing)
                if !compact {
                    TimelineView(.animation(minimumInterval:1.0/24,paused:reduce || !look.motion || scene != .active)){ tick in
                        let time=reduce || !look.motion ? 0 : tick.date.timeIntervalSinceReferenceDate
                        Canvas { ctx,size in
                            for i in 0..<26 {
                                let phase=(time/(5+Double(i%6))+Double(i)*0.37).truncatingRemainder(dividingBy:1)
                                let x=Double(i*43%101)/100*size.width+9*sin(phase*6.28)
                                let y=(theme == .gaze ? phase : 1-phase)*size.height
                                let r=Double(i%4+1)*0.65
                                let rect=CGRect(x:x,y:y,width:r,height:r)
                                ctx.opacity=sin(phase*Double.pi)*0.8
                                let color:Color=theme == .gaze ? .red : (theme == .tide && i%3==0 ? .yellow : .white)
                                if theme == .gaze {
                                    var slash=Path()
                                    slash.move(to:CGPoint(x:x,y:y))
                                    slash.addLine(to:CGPoint(x:x-9,y:y+6))
                                    ctx.stroke(slash,with:.color(color),lineWidth:r)
                                } else {
                                    ctx.fill(Path(ellipseIn:rect),with:.color(color))
                                    if i%5==0 {ctx.fill(Path(ellipseIn:rect.insetBy(dx:-4,dy:0)),with:.color(color))}
                                }
                            }
                        }
                    }
                }
            }.frame(width:w,height:h).clipped()
        }.accessibilityHidden(true).allowsHitTesting(false)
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
                        ornament(frame,time:time)
                    }
                }
            }.accessibilityHidden(true)
    }
    private func ornament(_ frame:String,time:Double)->some View {
        let tint=Atmosphere(rawValue:frame).map{Color(hex:$0.color)} ?? user.tint
        let speed=frame=="gaze" ? 0.0 : time*0.55
        return Canvas {ctx,bounds in
            let r=bounds.width*0.52
            ctx.translateBy(x:bounds.width/2,y:bounds.height/2)
            let rect=CGRect(x:-r,y:-r,width:2*r,height:2*r)
            ctx.stroke(Path(ellipseIn:rect),with:.color(tint.opacity(0.8)),lineWidth:r*0.055)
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
            let count=frame=="petals" ? 12 : 3
            ctx.rotate(by:.radians(speed))
            for i in 0..<count {
                ctx.rotate(by:.degrees(360/Double(count)))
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
                if let theme {
                    SkyLayer(theme:theme).mask(LinearGradient(colors:[.black.opacity(user.banner?.isEmpty == false ? 0.12:1),.black],startPoint:.leading,endPoint:.trailing))
                } else if ["stars","sakura","aurora"].contains(user.effect ?? "") {
                    LegacyEffect(style:user.effect ?? "",color:user.tint)
                }
                LinearGradient(colors:[.clear,Color(white:0.075).opacity(0.9)],startPoint:UnitPoint(x:0.5,y:0.64),endPoint:.bottom)
            }.frame(height:preview ? 116:174)
            VStack(alignment:.leading,spacing:9){
                HStack(alignment:.bottom){
                    Portrait(user:user,size:preview ? 64:88).padding(.leading,5)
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
            }.padding(.horizontal,18).padding(.bottom,18).padding(.top,preview ? -35:-48)
        }.background(Color(white:0.075)).clipShape(RoundedRectangle(cornerRadius:22,style:.continuous))
    }
}

private struct LegacyEffect:View {
    let style:String
    let color:Color
    @Environment(\.accessibilityReduceMotion) private var reduce
    @EnvironmentObject private var look:Look
    var body:some View {
        TimelineView(.animation(minimumInterval:1.0/20,paused:reduce || !look.motion)){tick in
            let t=reduce || !look.motion ? 1 : tick.date.timeIntervalSinceReferenceDate
            Canvas {ctx,size in
                if style=="aurora" {
                    let center=CGPoint(x:size.width*(0.5+0.4*sin(t)),y:size.height/2)
                    ctx.fill(Path(CGRect(origin:.zero,size:size)),with:.radialGradient(Gradient(colors:[color,.purple.opacity(0.5),.clear]),center:center,startRadius:0,endRadius:size.width*0.65))
                } else {
                    for i in 0..<25 {
                        let phase=(t/8+Double(i)*0.26).truncatingRemainder(dividingBy:1)
                        let point=CGPoint(x:Double(i*37%100)*size.width/100,y:phase*size.height)
                        ctx.draw(Text(style=="stars" ? "✦":"✿").foregroundColor(style=="stars" ? .white:.pink),at:point)
                    }
                }
            }
        }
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
                Picker("Оформление",selection:$tab){
                    Text("Стиль").tag(0);Text("О себе").tag(1)
                }.pickerStyle(.segmented)
                if tab==0 { styles } else { info }
                if !error.isEmpty {Text(error).foregroundColor(.red)}
            }.padding(16).frame(maxWidth:690)
        }.navigationTitle("Изменить профиль").navigationBarTitleDisplayMode(.inline)
            .toolbar{
                ToolbarItem(placement:.confirmationAction) {
                    if busy { ProgressView() }
                    else {Button("Сохранить"){busy=true;Task{await save()}}}
                }
            }.disabled(busy)
            .photosPicker(isPresented:$choosing,selection:$photo,matching:.images,preferredItemEncoding:.current)
            .task(id:photo){if let photo {await upload(photo)}}
    }
    private var styles:some View {
        Group {
            Text("Наборы").font(.headline)
            HStack(alignment:.top,spacing:10) {
                ForEach(Atmosphere.allCases){ theme in
                    Button {
                        withAnimation(reduce ? nil:.easeOut(duration:0.2)){
                            draft.effect=theme.id;draft.frame=theme.id;draft.color=theme.color
                        }
                    }label:{
                        VStack(spacing:6) {
                            SkyLayer(theme:theme,compact:true).frame(height:70)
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
            }
            Text("Фото или GIF до 6 МБ. Загруженные изображения доступны по ссылке. Эффект виден и рядом с именем в списке друзей.").font(.footnote).foregroundStyle(.secondary)
        }
    }
    private func photoButton(_ key:String,_ label:String)->some View {
        Menu {
            Button("Выбрать из Фото"){target=key;choosing=true}
            Button("Убрать",role:.destructive){if key=="avatar" {draft.avatar=nil}else{draft.banner=nil}}
        }label:{Label(label,systemImage:"photo").frame(maxWidth:.infinity,minHeight:48).surface(14)}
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
            guard let raw=try await item.loadTransferable(type:Data.self),let image=UIImage(data:raw) else{throw APIError(message:"Не удалось открыть фото")}
            let data:Data
            if raw.starts(with:[71,73,70,56]) {data=raw}
            else {
                let small=await image.byPreparingThumbnail(ofSize:CGSize(width:1600,height:1600))
                data=(small ?? image).jpegData(compressionQuality:0.84) ?? raw
            }
            guard data.count<=6291456 else {throw APIError(message:"Выберите фото или GIF до 6 МБ")}
            let result:[String:String]=try await c.read("/photo",body:data)
            if target=="avatar" {draft.avatar=result["id"]}else{draft.banner=result["id"]}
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
