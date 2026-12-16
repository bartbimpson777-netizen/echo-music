const test=require('node:test');
const assert=require('node:assert/strict');
const {owner,restore,callback}=require('../src/account');
test('Yandex grants never cross Echo sessions or carry over from unscoped versions',()=>{
  let saved='grant',scope=owner('alice');
  const storage={get:()=>scope,loadToken:()=>saved,flush(){},del(){scope=null},clearToken(){saved=null}};
  assert.equal(restore(storage,'alice'),'grant');
  assert.equal(restore(storage,'bob'),null);
  assert.equal(saved,null);
  saved='legacy';
  assert.equal(restore(storage,''),null);
  assert.equal(saved,null);
});
test('Yandex callback rejects mismatched state, plaintext and foreign sites',()=>{
  const ok='https://oauth.yandex.ru/verification_code#access_token=sample&state=nonce';
  assert.equal(callback(ok,'nonce'),'sample');
  assert.equal(callback(ok,'other'),null);
  assert.equal(callback(ok.replace('https','http'),'nonce'),null);
  assert.equal(callback(ok.replace('.ru','.ru.example.org'),'nonce'),null);
});
