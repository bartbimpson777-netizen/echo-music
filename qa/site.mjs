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
