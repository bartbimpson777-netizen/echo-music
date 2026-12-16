import SwiftUI
import WebKit
import PhotosUI
import UniformTypeIdentifiers

extension Color {
    init(hex: String) {
        let n = UInt64(hex.dropFirst(), radix:16) ?? 0xb897ff
        self.init(red:Double((n >> 16) & 255)/255, green:Double((n >> 8) & 255)/255, blue:Double(n & 255)/255)
    }
    var hex: String {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        UIColor(self).getRed(&r,green:&g,blue:&b,alpha:&a)
        return String(format:"#%02X%02X%02X",Int(255*r.clamped),Int(255*g.clamped),Int(255*b.clamped))
    }
}
private extension CGFloat { var clamped: CGFloat { Swift.min(Swift.max(self,0),1) } }

struct HexPicker: View {
    let title: String
    @Binding var hex: String
    var body: some View {
        ColorPicker(title, selection: Binding(get:{ Color(hex:hex) },set:{ hex = $0.hex }), supportsOpacity:false)
    }
}

func localFile(_ result: Result<URL,Error>, maxBytes: Int = 15000000) throws -> (URL,Data) {
    let url = try result.get()
    let access = url.startAccessingSecurityScopedResource()
    defer { if access { url.stopAccessingSecurityScopedResource() } }
    guard (try url.resourceValues(forKeys:[.fileSizeKey]).fileSize ?? Int.max) <= maxBytes else { throw APIError(message:"Размер файла больше 15 МБ") }
    return (url,try Data(contentsOf:url))
}

@MainActor final class Look: ObservableObject {
    @AppStorage("player.layout") var layout = "poster"
    @AppStorage("echo.video") var video=true
    @AppStorage("sourceLabel") var source = true
    @AppStorage("centered") var centered = true
    @AppStorage("remaining") var remaining = true
    @AppStorage("filled") var filled = true
    @AppStorage("panelOpacity") var panel = 0.32
    @AppStorage("titleSize") var titleSize = 26.0
    @AppStorage("glow") var glow = 9.0
    @AppStorage("glowTint") var glowColor = "#FFD9CA"
    @AppStorage("lyricSize") var lyricSize = 25.0
    @AppStorage("entrance") var entrance = "rise"
    @AppStorage("homeWave") var wave = true
    @AppStorage("homeCollections") var collections = true
    @AppStorage("highlight") var accent = "#FF997B"
    @AppStorage("fadeA") var first = "#9849BA"
    @AppStorage("fadeB") var second = "#E53E56"
    @AppStorage("artPalette") var automatic = true
    @AppStorage("echoDim") var dim = 0.38
    @AppStorage("echoRadius") var radius = 16.0
    @AppStorage("echoMotion") var motion = true
    @AppStorage("echoSpeed") var speed = 8.0
    @AppStorage("echoArtwork") var artwork = true
    @AppStorage("echoBlur") var blur = 0.0
    @AppStorage("echoScale") var scale = 1.0
    @AppStorage("echoFont") var rounded = false
    static let wallpaper = FileManager.default.urls(for:.documentDirectory,in:.userDomainMask)[0].appendingPathComponent("background")
    @Published var image = try? Data(contentsOf: Look.wallpaper) {
        didSet { imageVersion = UUID() }
    }
    private(set) var imageVersion = UUID()
    let palettes = [["#9849BA","#E53E56","#FF997B"],["#2654E7","#009581","#79FFE3"],["#7253FF","#210854","#DEB5FF"],["#FD5F27","#841E6D","#FFDB60"],["#111111","#000000","#FFFFFF"]]
    func preset(_ colors: [String]) {
        automatic = false
        first = colors[0]; second = colors[1]; accent = colors[2]
    }
}

private struct MovingImage: UIViewRepresentable {
    let data: Data
    func makeUIView(context: Context) -> WKWebView {
        let web = WKWebView()
        web.isOpaque = false
        web.scrollView.isScrollEnabled = false
        web.loadHTMLString("<style>body{margin:0}img{width:100%;height:100%;object-fit:cover}</style><img src='data:image/gif;base64," + data.base64EncodedString() + "'>", baseURL:nil)
        return web
    }
    func updateUIView(_ view: WKWebView,context:Context) {}
}

struct Aurora: View {
    @EnvironmentObject var look: Look
    @EnvironmentObject var p: Player
    @Environment(\.accessibilityReduceMotion) private var reduce
    @State private var drift = false
    var body: some View {
        let auto = look.automatic && p.coverImage != nil
        let a = auto ? p.c1 : Color(hex:look.first)
        let b = auto ? p.c2 : Color(hex:look.second)
        let move = !reduce && look.motion
        GeometryReader { geo in
            let w = geo.size.width, h = geo.size.height
            ZStack {
                LinearGradient(colors:[a,b,.black],startPoint:.topLeading,endPoint:.bottomTrailing)
                Ellipse().fill(b).frame(width:w*1.4,height:h*0.8).blur(radius:75)
                    .offset(x:drift ? -w*0.4 : w*0.4,y:drift ? -h*0.2 : h*0.25)
                    .animation(move ? .easeInOut(duration:look.speed).repeatForever(autoreverses:true) : nil,value:drift)
                if let data = look.image {
                    if move && data.starts(with:[71,73,70,56]) {
                        MovingImage(data:data).id(look.imageVersion).frame(width:w,height:h).blur(radius:look.blur)
                    } else if let image = UIImage(data:data) {
                        Image(uiImage:image).resizable().scaledToFill().frame(width:w,height:h).blur(radius:look.blur)
                    }
                }
                Color.black.opacity(look.dim)
                LinearGradient(colors:[.clear,.black.opacity(0.58)],startPoint:.center,endPoint:.bottom)
            }.frame(width:w,height:h).clipped()
        }.allowsHitTesting(false)
        .animation(move ? .easeInOut(duration:1.25) : nil,value:a)
        .onAppear { drift = true }
    }
}

struct AppearanceView: View {
    @EnvironmentObject var look: Look
    @State private var picker: PhotosPickerItem?
    @State private var error = ""
    var body: some View {
        Form {
            LayoutPicker()
            Toggle("Клипы в режиме «Постер»",isOn:$look.video)
            Section {
                Aurora().frame(height:155).clipShape(RoundedRectangle(cornerRadius:16))
                    .overlay(Image(systemName:"play.fill").font(.largeTitle).foregroundColor(Color(hex:look.accent)))
                HStack {
                    ForEach(look.palettes,id:\.self) { pair in
                        Button { look.preset(pair) } label: {
                            Circle().fill(LinearGradient(colors:pair.map { Color(hex:$0) },startPoint:.topLeading,endPoint:.bottomTrailing)).frame(height:40)
                        }.buttonStyle(.plain).frame(maxWidth:.infinity)
                    }
                }
                Toggle("Цвета обложки",isOn:$look.automatic)
                HexPicker(title:"Акцент",hex:$look.accent)
                if !look.automatic {
                    HexPicker(title:"Градиент · начало",hex:$look.first)
                    HexPicker(title:"Градиент · конец",hex:$look.second)
                }
            }
            Section("Фон плеера") {
                PhotosPicker("Выбрать GIF или фото",selection:$picker,matching:.images,preferredItemEncoding:.current)
                if let _ = look.image {
                    Button("Убрать фон",role:.destructive) { try? FileManager.default.removeItem(at:Look.wallpaper); look.image = nil }
                    slider("Размытие",$look.blur,0...32)
                }
                if !error.isEmpty { Text(error) }
                slider("Затемнение",$look.dim,0.15...0.9)
                Toggle("Анимация",isOn:$look.motion)
                if look.motion { slider("Период перелива",$look.speed,3...20) }
            }
            Section("Главная") {
                Toggle("Орбита",isOn:$look.wave).disabled(!look.collections)
                Toggle("Подборки и сервисы",isOn:$look.collections).disabled(!look.wave)
            }
            Section("Управление") {
                Toggle("Название по центру",isOn:$look.centered)
                Toggle("Источник песни",isOn:$look.source)
                Toggle("Оставшееся время",isOn:$look.remaining)
                Toggle("Заливка кнопки паузы",isOn:$look.filled)
                slider("Размер названия",$look.titleSize,19...34)
                slider("Затемнение панели",$look.panel,0...0.85)
            }
            Section("Слова песни") {
                HexPicker(title:"Подсветка",hex:$look.glowColor)
                slider("Свечение",$look.glow,0...22)
                slider("Кегль",$look.lyricSize,17...38)
                Picker("Появление слов",selection:$look.entrance) {
                    Text("Подъём").tag("rise")
                    Text("Увеличение").tag("zoom")
                    Text("Плавно").tag("fade")
                    Text("Без анимации").tag("none")
                }
                Text("Если в тексте нет меток слов, время рассчитывается по длине строки.").font(.caption)
            }
            Section("Плеер") {
                Toggle("Показывать обложку",isOn:$look.artwork)
                if look.artwork {
                    slider("Размер",$look.scale,0.55...1)
                    slider("Скругление",$look.radius,0...180)
                }
                Toggle("Округлый шрифт",isOn:$look.rounded)
            }
        }.navigationTitle("Оформление")
        .onChange(of:picker) { item in
            guard let item else { return }
            Task {
                defer { picker = nil }
                do {
                    guard let data=try await item.loadTransferable(type:Data.self),UIImage(data:data) != nil else { throw APIError(message:"Не удалось открыть изображение") }
                    guard data.count <= 15000000 else { throw APIError(message:"Выберите фото или GIF до 15 МБ") }
                    try data.write(to:Look.wallpaper,options:.atomic)
                    look.image = data
                    look.layout = "gradient"
                    error = ""
                } catch { self.error = error.localizedDescription }
            }
        }
    }
    private func slider(_ title:String,_ value:Binding<Double>,_ limits:ClosedRange<Double>) -> some View {
        VStack(alignment:.leading) { Text(title).font(.subheadline); Slider(value:value,in:limits) }
    }
}
