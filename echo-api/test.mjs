import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import worker from './worker.mjs'

const origin='https://echo.test'
function setup(){
 const db=new DatabaseSync(':memory:')
 db.exec(readFileSync(new URL('drizzle/0000_echo.sql',import.meta.url),'utf8'))
 db.exec(readFileSync(new URL('drizzle/0001_cards.sql',import.meta.url),'utf8'))
 const files=new Map()
 const env={
  OWNER_HASH:createHash('sha256').update('test-only').digest('hex'),
  DB:{prepare(query){
    const s=db.prepare(query)
    return {bind(...args){return {
      first:()=>s.get(...args),
      all:()=>({results:s.all(...args)}),
      run:()=>({meta:s.run(...args)})
    }}}
  }},
  BUCKET:{
    put:(id,data,meta)=>files.set(id,{...meta,data,size:data.byteLength}),
    head:id=>files.get(id),
    get:(id,opts)=>{const f=files.get(id),r=opts.range;return {body:r?f.data.slice(r.offset,r.offset+r.length):f.data}}
  }
 }
 async function request(path,session='',value,status=200){
   const binary=value instanceof Uint8Array
   const body=binary?value:value?JSON.stringify(value):undefined
   const headers={'X-Echo-Session':session,'Content-Length':String(body?.length||0)}
   const res=await worker.fetch(new Request(origin+path,{method:body?'POST':'GET',headers,body}),env)
   const result=await res.json()
   assert.equal(res.status,status,path+' '+(result.error||''))
   return result
 }
 async function create(login){return (await request('/register','',{login,email:login+'@example.com',password:'test-password'})).session}
 return {request,create,env,db}
}
test('accounts, owner claim, artist grants and byte ranges',async()=>{
 const {request:r,create,env}=setup()
 const a=await create('alice'),b=await create('bob')
 await r('/login','',{login:'bob',password:'incorrect'},401)
 assert.equal((await r('/login','',{login:'BOB@example.com',password:'test-password'})).me.handle,'bob')
 await r('/register','',{login:'BoB',email:'other@example.com',password:'test-password'},409)
 await r('/claim',a,{code:'test-only'})
 await r('/claim',b,{code:'test-only'},400)
 await r('/role',b,{to:'bob',grant:true},403)
 await r('/profile',b,{role:'artist',color:'#123456',name:'Bob',effect:'stars',frame:'halo'})
 assert.equal((await r('/me',b)).role,'listener')
 const data=new TextEncoder().encode('ID3testtrack')
 await r('/upload?title=Music',b,data,403)
 await r('/role',a,{to:'bob',grant:true})
 const {id}=await r('/upload?title=Music',b,data)
 assert.equal((await r('/catalog'))[0].artist,'bob')
 await r('/played',a,{id:'echo:'+id})
 assert.equal((await r('/catalog?artist=bob'))[0].played,1)
 await r('/played',a,{id:'echo:'+id},429)
 const stream=await worker.fetch(new Request(origin+'/media/'+id,{headers:{range:'bytes=3-6'}}),env)
 assert.equal(stream.status,206);assert.equal(await stream.text(),'test')
 await r('/role',a,{to:'bob',grant:false})
 await r('/upload?title=Music',b,data,403)
 await r('/logout',a,{})
 await r('/me',a,undefined,401)
})
test('privacy, mutual friends, reactions, streak and removal',async()=>{
 const {request:r,create}=setup()
 const a=await create('alice'),b=await create('bob'),c=await create('carol')
 const song={id:'15',title:'Север',artist:'Импульс'}
 await r('/presence',a,{song})
 await r('/friend',a,{to:'bob'})
 await r('/friend',a,{to:'bob'})
 assert.equal((await r('/friends',b))[0].song,null)
 assert.equal((await r('/people?q=ali',c))[0].email,undefined)
 await r('/send',b,{to:'alice',text:'Hi'},403)
 await r('/friend',b,{to:'alice'})
 assert.deepEqual((await r('/friends',b))[0].song,song)
 await r('/send',b,{to:'alice',song,text:'🔥'})
 await r('/send',a,{to:'bob',text:'Спасибо'})
 const chat=await r('/chat?to=bob',a)
 assert.equal(chat.streak,1)
 assert.deepEqual(chat.messages[0].body.song,song)
 await r('/chat?to=bob',c,undefined,403)
 await r('/friend',b,{to:'alice',remove:true})
 await r('/chat?to=bob',a,undefined,403)
})
test('OAuth disabled without keys, one-time PKCE and playlist import for both providers',async t=>{
 const {request:r,create,env}=setup()
 const a=await create('alice')
 await r('/oauth/start',a,{provider:'spotify'},503)
 Object.assign(env,{SPOTIFY_ID:'id',SPOTIFY_SECRET:'fixture',GOOGLE_ID:'id',GOOGLE_SECRET:'fixture'})
 t.mock.method(globalThis,'fetch',async(url,params)=>{
    if(url.includes('token')){
       assert.ok(params.body.get('code_verifier'))
       return Response.json({access_token:'fixture'})
    }
    assert.equal(params.headers.Authorization,'Bearer fixture')
    if(url.includes('playlistItems'))return Response.json({items:[{snippet:{title:'Band - Song'}}]})
    if(url.includes('/items?'))return Response.json({items:[{item:{name:'Song',artists:[{name:'Band'}]}}]})
    return Response.json({items:[{id:'mylist',name:'Tracks'}]})
 })
 for(const provider of ['spotify','youtube']){
   const start=await r('/oauth/start',a,{provider})
   const q=new URL(start.url).searchParams
   assert.equal(q.get('code_challenge_method'),'S256')
   const callback=()=>worker.fetch(new Request(q.get('redirect_uri')+'?state='+q.get('state')+'&code=test'),env)
   assert.match(await (await callback()).text(),/Готово/)
   assert.match(await (await callback()).text(),/отменён/)
   const list=(await r('/oauth/lists',a,{provider}))[0]
   assert.equal((await r('/oauth/items',a,{provider,list:list.id}))[0].title,'Song')
   await r('/oauth/stop',a,{provider})
 }
})

test('SoundCloud and Deezer grants belong only to the initiating session',async t=>{
 const {request:r,create,env}=setup()
 const a=await create('alice'),b=await create('bob')
 Object.assign(env,{SOUNDCLOUD_ID:'sc',SOUNDCLOUD_SECRET:'test',DEEZER_ID:'dz',DEEZER_SECRET:'test'})
 t.mock.method(globalThis,'fetch',async (uri,options)=>{
   const url=new URL(uri)
   if(url.host==='secure.soundcloud.com'){
     assert.equal(options.body.get('client_id'),'sc')
     assert.ok(options.body.get('code_verifier'))
     return Response.json({access_token:'s-token',expires_in:3600})
   }
   if(url.host==='connect.deezer.com'){
     assert.equal(url.searchParams.get('app_id'),'dz')
     return Response.json({access_token:'d-token',expires:3600})
   }
   const tracks=url.pathname.endsWith('/tracks')
   const rows=tracks?[{artist:{name:'Band'},title:'Sun',user:{username:'Band'}}]:[{id:123,title:'Sunset'}]
   if(url.host==='api.soundcloud.com'){
     assert.equal(options.headers.Authorization,'OAuth s-token')
     return Response.json(rows)
   }
   assert.equal(url.searchParams.get('access_token'),'d-token')
   return Response.json({data:rows})
 })
 for(const provider of ['soundcloud','deezer']){
   const {url}=await r('/oauth/start',a,{provider})
   const q=new URL(url).searchParams
   assert.equal(url.includes('secret'),false)
   const cb=new URL(q.get('redirect_uri'))
   if(q.has('state'))cb.searchParams.set('state',q.get('state'))
   cb.searchParams.set('code','sample')
   const result=await worker.fetch(new Request(cb),env)
   assert.match(await result.text(),/Готово/)
   await r('/oauth/lists',b,{provider},403)
   const lists=await r('/oauth/lists',a,{provider})
   assert.equal(lists[0].title,'Sunset')
   assert.equal((await r('/oauth/items',a,{provider,list:lists[0].id}))[0].artist,'Band')
 }
 await r('/logout',a,{})
 await r('/oauth/lists',a,{provider:'soundcloud'},401)
})
test('chat receipt, incremental delivery and deduplication',async()=>{
 const {request:r,create}=setup()
 const a=await create('alice'), b=await create('bob')
 await r('/friend',a,{to:'bob'}); await r('/friend',b,{to:'alice'})
 const message={to:'alice',text:'First',requestId:'1234567890abcdef'}
 const {message:m}=await r('/send',b,message)
 assert.equal((await r('/send',b,message)).message.id,m.id)
 assert.equal((await r('/chat?to=bob',a)).messages.length,1)
 assert.deepEqual((await r('/chat?to=bob&after='+m.id,a)).messages,[])
 await r('/send',a,{to:'bob',text:'Second'})
 assert.equal((await r('/chat?to=alice&after='+m.id,b)).messages[0].body.text,'Second')
 await r('/chat?to=alice&after=-1',b,undefined,400)
})
test('artist release cards, video, ownership, public profile',async()=>{
 const {request:r,create}=setup()
 const a=await create('alice'), b=await create('bob'),c=await create('cora')
 await r('/claim',a,{code:'test-only'})
 const bytes=s=>new TextEncoder().encode(s)
 const vid=bytes('0000ftypisom')
 await r('/video',b,vid,403)
 for(const to of ['bob','cora']) await r('/role',a,{to,grant:true})
 const cover=(await r('/photo',b,bytes('GIF89a'))).id
 const clip=(await r('/video',b,vid)).id
 const url='/upload?title=Slow&cover='+cover+'&clip='+clip
 await r(url,c,bytes('ID3track'),400)
 const {id}=await r(url,b,bytes('ID3track'))
 assert.equal((await r('/clip?artist=bob&title=Slow')).clip,clip)
 const card={id:'echo:'+id,title:'Rivers',caption:'Single'}
 await r('/release',c,card,404)
 await r('/release',b,card)
 assert.equal((await r('/catalog'))[0].caption,card.caption)
 const artist=await r('/artist?id=bob')
 assert.equal(artist.role,'artist');assert.equal(artist.email,undefined)
 await r('/artist?id=alice','',undefined,404)
})
