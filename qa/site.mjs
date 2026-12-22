import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {runInNewContext} from 'node:vm'
import worker from '../site-build/dist/server/index.js'

const get=(path,options={})=>worker.fetch(new Request('https://echo.test'+path,options),{})
test('all public assets, byte seeking and links to published binaries',async()=>{
  const html=await (await get('/')).text()
  assert.match(html,/<h1>Echo Player<\/h1>/)
  assert.equal(html.match(/releases\/download\//g).length,4)
  for(const name of ['echo.jpg','mark.png','cover0.jpg','cover1.jpg','home.jpg','artist.jpg','poster.jpg','demo0.mp3','demo1.mp3','demo2.mp3']){
    const expected=await readFile(new URL('../website/'+name,import.meta.url))
    const res=await get('/'+name)
    assert.equal(res.status,200)
    assert.deepEqual(Buffer.from(await res.arrayBuffer()),expected)
    const part=await get('/'+name,{headers:{range:'bytes=10-97'}})
    assert.equal(part.status,206)
    assert.deepEqual(Buffer.from(await part.arrayBuffer()),expected.subarray(10,98))
  }
  assert.equal((await get('/demo1.mp3',{headers:{range:'bytes=500000-'}})).status,416)
})
test('demo controls work with reduced motion and without autoplay',async()=>{
  const html=await (await get('/')).text()
  const elements=new Map()
  function el(id){
    if(!elements.has(id))elements.set(id,{
      paused:true,currentTime:0,value:0,style:{setProperty(){}},classList:{toggle(){}},
      setAttribute(k,v){this[k]=v},addEventListener(k,fn){this[k+'Handler']=fn},
      play(){this.paused=false;this.playHandler();return Promise.resolve()},
      pause(){this.paused=true;this.pauseHandler()},load(){this.currentTime=0}
    })
    return elements.get(id)
  }
  const buttons=['home','poster','artist'].map(id=>({dataset:{id},...el(id)}))
  const document={getElementById:el,querySelector:el,querySelectorAll:q=>q==='[data-id]'?buttons:[]}
  runInNewContext(html.split('<script>')[1].split('</script>')[0],{
    document,window:{},matchMedia:()=>({matches:true,addEventListener(){}}),addEventListener(){}
  })
  assert.equal(el('demo').paused,true)
  el('play').onclick()
  assert.equal(el('demo').paused,false)
  el('next').onclick()
  assert.equal(el('demo').src,'demo1.mp3')
  el('seek').value=500
  el('seek').oninput()
  assert.equal(el('position').textContent,'0:12')
  el('play').onclick()
  el('prev').onclick()
  assert.equal(el('demo').paused,true)
  assert.equal(el('demo').src,'demo0.mp3')
  buttons[1].clickHandler()
  assert.equal(el('screen').src,'poster.jpg')
})

test('browser player and its offline shell are complete and scoped to /listen/',async()=>{
  assert.match(await (await get('/')).text(), /href="\/listen\/"/)
  const redirect=await get('/listen')
  assert.equal(redirect.status,308)
  assert.equal(redirect.headers.get('location'),'/listen/')
  const player=await get('/listen/')
  assert.equal(player.status,200)
  assert.match(player.headers.get('content-security-policy'),/default-src 'self'/)
  const html=await player.text()
  assert(html.indexOf('bridge.js')<html.indexOf('app.js'))
  const assets=[...html.matchAll(/(?:src|href)="([^"#]+)"/g)].map(([,file])=>file).filter(file=>!/^https?:/.test(file)).map(file=>'/listen/'+file)
  const worker=await get('/listen/worker.js')
  assert.match(worker.headers.get('content-type'),/javascript/)
  const script=await worker.text()
  const shell=JSON.parse(script.match(/const files=(\[.*\]);/)[1])
  for(const path of assets)assert(shell.includes(path),path)
  for(const path of shell){
    assert.match(path,/^\/(listen\/|demo[012]\.mp3$)/)
    const result=await get(path)
    assert.equal(result.status,200,path)
    assert(Number(result.headers.get('content-length'))>0)
  }
  const manifest=await (await get('/listen/echo.webmanifest')).json()
  assert.equal(manifest.start_url,'/listen/')
  const events={}
  runInNewContext(script,{self:{addEventListener:(event,handler)=>events[event]=handler,location:{origin:'https://echo.test'}},
    URL,Response,caches:{open:async()=>({match:path=>get(path)})}})
  function offline(path,range){
    let result=null
    events.fetch({request:new Request('https://echo.test'+path,{headers:{range}}),respondWith:value=>{result=value}})
    return result
  }
  for(const path of ['/me','/chat','/catalog','/media/song','/'])assert.equal(offline(path,'bytes=0-1'),null)
  const audio=await offline('/demo1.mp3','bytes=0-1')
  assert.equal(audio.status,206)
  assert.equal((await audio.arrayBuffer()).byteLength,2)
  assert.equal((await offline('/demo1.mp3','bytes=5000000-')).status,416)
})

test('Yandex playback embeds only official validated URLs and preserves offline shell',async()=>{
  const player=await get('/listen/')
  const html=await player.text()
  assert.match(player.headers.get('content-security-policy'),/frame-src https:\/\/music\.yandex\.ru;/)
  assert.match(html,/frame-src https:\/\/music\.yandex\.ru;/)
  assert.match(html,/id="v-yandex"/)
  const script=await (await get('/listen/yandex.js')).text()
  const scope={URL,URLSearchParams}
  runInNewContext(script,scope)
  const {parse}=scope.EchoYandexLinks
  const root='https://music.yandex.ru'
  assert.equal(parse(root+'/album/419460/track/71263').embed,root+'/iframe/#track/71263/419460')
  assert.equal(parse('music.yandex.ru/album/419460?utm_source=share').embed,root+'/iframe/#album/419460')
  assert.equal(parse(root+'/users/test-user/playlists/21').embed,root+'/iframe/#playlist/test-user/21')
  assert.equal(parse('<iframe src="'+root+'/iframe/#track/71263/419460" width="100%"></iframe>').url,root+'/album/419460/track/71263')
  assert.equal(parse(root+'/playlists/00000000-0000-4000-8000-000000000000').embed,undefined)
  assert.equal(parse('Echo & test').url,root+'/search?text=Echo%20%26%20test')
  assert.equal(parse(root+'/chart').embed,undefined)
  for(const input of ['javascript:alert(1)','https://music.yandex.ru.evil.test/album/419460',
     'https://x@music.yandex.ru/album/419460','<iframe src="https://bad.test/"></iframe>',
     root+'/iframe/#track/../../bad',root+'/iframe/#track/123']){
    assert.ok(parse(input).error,input)
  }
  const worker=await (await get('/listen/worker.js')).text()
  assert.match(worker,/\/listen\/yandex\.js/)
  assert.doesNotMatch(worker,/https:\/\/music\.yandex\.ru/)
  assert.doesNotMatch((await get('/')).headers.get('content-security-policy'),/music\.yandex\.ru/)
})
