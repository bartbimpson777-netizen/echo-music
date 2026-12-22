// Bundle the small, static download page with the Sites Worker, without third-party hosts.
import {readFile,writeFile,mkdir,cp} from 'node:fs/promises'
import {playerFiles,preview} from './player/build.mjs'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
const source=fileURLToPath(new URL('.',import.meta.url))
const output=resolve(process.argv[2]||'site-build')
const files={}
for(const name of ['index.html','mark.png','echo.jpg','home.jpg','poster.jpg','artist.jpg','cover0.jpg','cover1.jpg','demo0.mp3','demo1.mp3','demo2.mp3']){
  const type=name.endsWith('.mp3')?'audio/mpeg':name.endsWith('.html')?'text/html;charset=utf-8':name.endsWith('.png')?'image/png':'image/jpeg'
  const bytes=await readFile(resolve(source,name))
  files[name==='index.html'?'/':'/'+name]=[type,bytes.toString('base64')]
}
Object.assign(files,await playerFiles())
if(process.env.ECHO_STATIC_PREVIEW)await preview(files,process.env.ECHO_STATIC_PREVIEW)
const worker=await readFile(resolve(source,'../echo-api/worker.mjs'),'utf8')
const bundle=worker+'\nconst assets='+JSON.stringify(files)+`
function siteAsset(path,request){
  if(path==='/listen')return new Response(null,{status:308,headers:{location:'/listen/'}})
  if(path==='/listen/')path+='index.html'
  if(!Object.hasOwn(assets,path))return null
  const [type,b64]=assets[path]
  const bytes=atob(b64)
  let start=0,end=bytes.length-1,status=200
  const range=request.headers.get('range')?.match(/^bytes=(\\d+)-(\\d*)$/)
  const headers={'content-type':type,'x-content-type-options':'nosniff','referrer-policy':'no-referrer',
    'cache-control':path==='/'?'no-cache':'public,max-age=3600','accept-ranges':'bytes',
    'content-security-policy':"default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'"
  }
  if(path.startsWith('/listen/')){
    headers['cache-control']='no-cache'
    headers['content-security-policy']="default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob: data:; connect-src 'self' https://lrclib.net https://api.lyrics.ovh; frame-src https://music.yandex.ru; object-src 'none'; frame-ancestors 'none'; base-uri 'none'"
  }
  if(range){
    start=Number(range[1])
    end=Math.min(end,Number(range[2]||end))
    if(start>end)return new Response(null,{status:416,headers:{'content-range':'bytes */'+bytes.length}})
    status=206
    headers['content-range']='bytes '+start+'-'+end+'/'+bytes.length
  }
  headers['content-length']=String(end-start+1)
  if(request.method==='HEAD')return new Response(null,{headers,status})
  const result=new Uint8Array(end-start+1)
  for(let i=0;i<result.length;i++)result[i]=bytes.charCodeAt(start+i)
  return new Response(result,{headers,status})

}
`
await mkdir(resolve(output,'dist/server'),{recursive:true})
await writeFile(resolve(output,'dist/server/index.js'),bundle)
await cp(resolve(source,'../echo-api/drizzle'),resolve(output,'drizzle'),{recursive:true})
