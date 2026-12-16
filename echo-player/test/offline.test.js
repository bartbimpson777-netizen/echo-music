const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {Offline}=require('../src/offline');
const echo={source:'echo',title:'Север',artist:'Импульс',id:'echo:'+'a'.repeat(64)};
const sample=require('node:fs').readFileSync(path.join(__dirname,'../../website/demo0.mp3'));
async function folder(t){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'echo-test-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  return root;
}
test('offline audio survives restart, reuses existing file and supports deletion',async t=>{
  const root=await folder(t);
  const client=()=>({token:null});
  const store=new Offline(root,async url=>{
    assert.equal(url,'https://echo-music-bart.roamingchime16.chatgpt.site/media/'+'a'.repeat(64));
    return new Response(sample);
  },client);
  await store.save(echo);
  const offline=new Offline(root,()=>assert.fail('No network expected'),client);
  await offline.save(echo);
  const saved=await offline.list();
  assert.equal(saved.length,1);
  assert.equal(saved[0].bytes,sample.length);
  assert.ok(saved[0].duration>19);
  const url=await offline.url(saved[0].id);
  assert.deepEqual(await fs.readFile(new URL(url)),sample);
  await offline.remove(echo.id);
  assert.equal(await offline.url(echo.id),null);
  assert.deepEqual(await offline.list(),[]);
});
test('Yandex files are scoped to a single credential and limited to provider URLs',async t=>{
  let token='A';
  const client=()=>({token,downloadUrl:async id=>id==='123'?'https://music.yandex.net/audio':'https://other.test/track'});
  const store=new Offline(await folder(t),async()=>new Response(sample),client);
  await store.save({id:'123'});
  await assert.rejects(store.save({id:'456'}),/источник/);
  await assert.rejects(store.save({id:'../other'}));
  token='B';
  assert.deepEqual(await store.list(),[]);
  assert.equal(await store.url('123'),null);
  token='A';
  assert.ok(await store.url('123'));
});
test('failed, invalid, truncated and cancelled downloads leave no playable files',async t=>{
  const root=await folder(t);
  let answer;
  const store=new Offline(root,async(_,opt)=>answer(opt),()=>({token:null}));
  for(const body of [new Response('',{status:404}),new Response('<html>'),new Response(sample,{headers:{'content-length':999}})]){
    answer=()=>body;
    await assert.rejects(store.save(echo));
    assert.equal(await store.url(echo.id),null);
  }
  answer=({signal})=>{store.cancel(echo.id);signal.throwIfAborted()};
  await assert.rejects(store.save(echo));
  assert.deepEqual(await fs.readdir(path.join(root,'public')),[]);
});
