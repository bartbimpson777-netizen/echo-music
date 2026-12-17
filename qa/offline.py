"""Check the desktop download controls with an isolated IPC fixture and local audio."""
from pathlib import Path
import shutil
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
app = root / 'echo-player'
with sync_playwright() as runner:
    browser = runner.chromium.launch(executable_path=shutil.which('chromium'))
    page = browser.new_page(viewport={'width': 1360, 'height': 900})
    page.set_default_timeout(4500)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.add_init_script("""(() => {
        const list = () => JSON.parse(localStorage.getItem('stored') || '[]');
        window.testTrack = {id:'100',source:'ym',title:'Север',artist:'Соната',duration:30};
        window.api = {
            offline: {
                list:async()=>list(),
                save:async t=>{
                    t.bytes=120000;
                    localStorage.setItem('stored',JSON.stringify([t]));
                    return t;
                },
                url:async id=>list().some(t=>t.id===id)?'http://localhost:3123/cached.mp3':null,
                remove:async id=>localStorage.removeItem('stored')
            },
            echoSession:async()=>null,platform:'linux',imgData:async d=>d,
            auth:{status:async()=>({loggedIn:!list().length})},
            local:{list:async()=>[]},sc:async()=>null,
            ym:async m=>{
                if(m==='streamUrl')window.triedStream=true;
                return ['waveTracks','waveStart'].includes(m)?{tracks:[testTrack]}:[];
            }
        };
    })()""")

    def respond(route):
        url = route.request.url
        if not url.startswith('http://localhost:3123/'):
            return route.fulfill(json=[])
        name = url.split('3123/')[-1]
        if name == 'cached.mp3':
            return route.fulfill(path=root/'website/demo0.mp3',content_type='audio/mpeg')
        if name.startswith('node_modules/'):
            return route.fulfill(path=app/'node_modules/soundtouchjs/dist/soundtouch.js')
        route.fulfill(path=app/'renderer'/name)

    def wait_for(expression):
        for _ in range(80):
            if page.evaluate(expression):
                return
            page.wait_for_timeout(50)
        raise AssertionError((expression, errors))

    page.route('**/*', respond)
    page.goto('http://localhost:3123/index.html')
    for _ in range(3):
        page.click('#continue')
    page.wait_for_timeout(350)
    page.evaluate("openList({title:'Музыка',tracks:[testTrack]})")
    page.hover('#rows .row')
    page.click('#rows [data-act=download]')
    wait_for('savedTracks.size===1')
    page.reload()
    wait_for('savedTracks.size===1')
    page.evaluate("go('downloads')")
    page.click('#rows .tt')
    wait_for("audio.currentTime>0.05 && audio.currentSrc.endsWith('/cached.mp3')")
    assert not page.evaluate('window.triedStream')
    page.hover('#rows .row')
    page.click('#rows [data-act=download]')
    wait_for('savedTracks.size===0')
    assert not errors, errors
    print('Save, relaunch, play local audio and remove passed')
