const {test}=require('node:test');
const assert=require('node:assert/strict');
const info=require('../renderer/song-info');
const {parseLrc}=require('../renderer/transfer');
const {timedWords}=require('../renderer/discovery');
const joint={title:'Остров (feat. Юг)',artist:'Север, Юг',credits:[{name:'Север',id:'1'},{name:'Юг',id:'2'}],duration:185};
test('artist pages match the selected credit even on a collaboration',()=>{
  assert.equal(info.byArtist(joint,{id:'2',name:'Юг'}),true);
  assert.equal(info.byArtist(joint,{id:'45',name:'Юг'}),false);
  assert.equal(info.byArtist(joint,{name:'Север, Юг'}),false);
  assert.equal(info.credits({credits:[{name:'Earth, Wind & Fire'}]}).length,1);
  assert.equal(info.credits({artist:'Old, New',artistId:'7'})[1].id,null);
});
test('artist and title search after failed exact request selects the right version',async()=>{
  const responses=[null,[
    {artistName:'Север',trackName:'Остров (Live)',duration:185,syncedLyrics:'[00:01]live'},
    {artistName:'Север',trackName:'Остров',duration:124,syncedLyrics:'[00:01]cut'},
    {artistName:'Север',trackName:'Остров',duration:185,syncedLyrics:'[00:01]match'},
  ]];
  const urls=[];
  const r=await info.lookup(joint,185,new AbortController().signal,async url=>{
    urls.push(new URL(url));
    return responses[0]===null?(responses.shift(),new Response(null,{status:404})):Response.json(responses.shift());
  });
  assert.equal(r.syncedLyrics,'[00:01]match');
  assert.equal(urls[1].searchParams.get('artist_name'),'Север');
  assert.equal(urls[1].searchParams.get('track_name'),'Остров');
});
test('plain fallback, missing lyrics, cancellation and exact source priority',async()=>{
  const controller=new AbortController();
  const none=()=>new Response(null,{status:404});
  const lookup=fn=>info.lookup(joint,185,controller.signal,fn);
  assert.equal(await lookup(none),null);
  assert.equal((await lookup(u=>u.includes('lyrics.ovh')?Response.json({lyrics:'text'}):none())).plainLyrics,'text');
  let count=0;
  await lookup(()=>{count++;return Response.json({syncedLyrics:'[00:03]one'})});
  assert.equal(count,1);
  controller.abort();
  await assert.rejects(lookup((_,o)=>o.signal.throwIfAborted()),{name:'AbortError'});
});
test('LRC positive and negative offsets align words, repeated lines and decimal timestamps',()=>{
  const line=parseLrc('[offset:+500]\n[00:05,50]<00:05.50>Один <00:06.70>два')[0];
  assert.equal(line.time,5);
  assert.deepEqual(timedWords(line.words,line.time,8,line.offset).map(w=>w.time),[5,6.2]);
  assert.deepEqual(parseLrc('[offset:-200]\n[00:00][00:03]One').map(v=>v.time),[.2,3.2]);
});
