// Use the same screens, audio engine and Echo account client as the desktop app.
import {readFile,mkdir,writeFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {dirname,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const here=dirname(fileURLToPath(import.meta.url))
const renderer=resolve(here,'../../echo-player/renderer')
const types={css:'text/css',js:'text/javascript',html:'text/html',webmanifest:'application/manifest+json',png:'image/png',jpg:'image/jpeg'}
export async function playerFiles(){
  const files={}
  function put(name,content){
    const type=types[name.split('.').at(-1)]
    if(!type)throw Error('Missing media type for '+name)
    files['/listen/'+name]=[type+(type.startsWith('text/')?';charset=utf-8':''),Buffer.from(content).toString('base64')]
  }
  const shared=['style.css','desktop.css','brand.png','orbit.jpg','hub/hub.css','hub/hub.js',
    'transfer.js','ranker.js','discovery.js','song-info.js','app.js','studio.js','video.js']
  for(let i=0;i<6;i++)shared.push('hub/mix'+i+'.jpg','hub/sky'+i+'.jpg')
  for(const name of shared)put(name,await readFile(resolve(renderer,name)))
  for(const name of ['bridge.js','browser.js','browser.css','echo.webmanifest','yandex.js'])put(name,await readFile(resolve(here,name)))
  const html=(await readFile(resolve(renderer,'index.html'),'utf8'))
    .replace("connect-src 'self' file: https:;","connect-src 'self' file: https:; frame-src https://music.yandex.ru;")
    .replace('initial-scale=1','initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content')
    .replace('</head>',`<meta name="theme-color" content="#09090b">
<link rel="manifest" href="echo.webmanifest">
<link rel="icon" href="brand.png">
<link rel="apple-touch-icon" href="brand.png">
<link rel="stylesheet" href="browser.css">
</head>`)
    .replace('<script src="transfer.js">','<script src="bridge.js"></script>\n<script src="transfer.js">')
    .replace('</main>',(await readFile(resolve(here,'yandex.html'),'utf8'))+'\n</main>')
    .replace('</body>','<script src="browser.js"></script>\n<script src="yandex.js"></script>\n</body>')
  put('index.html',html)
  const sw=await readFile(resolve(here,'worker.js'),'utf8')
  const shell=Object.keys(files).filter(p=>!p.includes('/sky')).concat(['/listen/','/demo0.mp3','/demo1.mp3','/demo2.mp3'])
  const hash=createHash('sha256').update(JSON.stringify(files)).update(sw).digest('hex').slice(0,14)
  put('worker.js',sw.replace('__BUILD__',hash).replace('__FILES__',JSON.stringify(shell)))
  return files
}

// A static mirror for the managed preview, which uses the public Echo API.
export async function preview(files,folder){
  for(const [key,[,data]] of Object.entries(files)){
    const path=resolve(folder,key==='/'?'index.html':key.slice(1))
    await mkdir(dirname(path),{recursive:true})
    await writeFile(path,Buffer.from(data,'base64'))
  }
}
