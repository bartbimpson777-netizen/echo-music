const {createHash}=require('node:crypto');
const owner = session => session ? createHash('sha256').update(session).digest('hex') : '';
const hosts = new Set(['oauth.yandex.ru','oauth.yandex.com','music.yandex.ru','music.yandex.com']);
function callback(url,state) {
  try {
    const target=new URL(url);
    if(target.protocol!=='https:'||!hosts.has(target.hostname))return null;
    const params=new URLSearchParams(target.hash.slice(1));
    return state && params.get('state')===state ? params.get('access_token') : null;
  }catch{return null}
}
function restore(credentials,session) {
  const scope=owner(session);
  if(!scope||credentials.get('owner')!==scope){
    credentials.clearToken();
    credentials.del('owner');
    credentials.flush();
    return null;
  }
  return credentials.loadToken();
}
module.exports={owner,callback,restore};
