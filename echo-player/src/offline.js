'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {createHash,randomUUID}=require('node:crypto');
const {pipeline}=require('node:stream/promises');
const {Readable}=require('node:stream');

const host='https://echo-music-bart.roamingchime16.chatgpt.site';
const key=s=>createHash('sha256').update(s).digest('hex');
const isEcho=id=>/^echo:[a-f0-9]{64}$/.test(id);
const yandex=url=>url.protocol==='https:'&&['.yandex.net','.yandex.com','.yandex.ru'].some(x=>url.hostname.endsWith(x));
function folder(id,token){
  if(typeof id!=='string')throw Error('Неверная запись');
  if(isEcho(id))return 'public';
  if(!/^\d{1,20}$/.test(id))throw Error('Для этого источника загрузка недоступна');
  if(!token)throw Error('Войдите в Яндекс Музыку');
  return key(token);
}
async function writeResponse(response,target,limit){
  if(response.status!==200||!response.body)throw Error('Файл недоступен');
  const expected=Number(response.headers.get('content-length'));
  if(expected>limit)throw Error('Файл слишком большой');
  let size=0;
  await pipeline(Readable.fromWeb(response.body),async function* count(chunks){
    for await (const chunk of chunks){
      size+=chunk.byteLength;
      if(size>limit)throw Error('Файл слишком большой');
      yield chunk;
    }
  },require('node:fs').createWriteStream(target,{flags:'wx'}));
  if(!size||(expected&&size!==expected))throw Error('Загрузка не завершена');
  return size;
}
class Offline {
  constructor(root,fetcher,client){
    this.root=root;this.fetch=fetcher;this.client=client;this.active=new Map();
  }
  directory(id){return path.join(this.root,folder(id,this.client().token),key(id))}
  async read(dir){
    try {
      const meta=JSON.parse(await fs.readFile(path.join(dir,'track.json'),'utf8'));
      if(this.directory(meta.id)!==dir)return null;
      const audio=path.join(dir,meta.m4a?'audio.m4a':'audio.mp3');
      if((await fs.stat(audio)).size!==meta.bytes)return null;
      return {track:{...meta,cover:meta.hasCover?pathToFileURL(path.join(dir,'cover.jpg')).href:null},url:pathToFileURL(audio).href};
    }catch{return null}
  }
  async list(){
    const token=this.client().token;
    const entries=[];
    for(const scope of token?['public',key(token)]:['public']){
      const base=path.join(this.root,scope);
      for(const item of await fs.readdir(base).catch(()=>[])){
        if(!/^[a-f0-9]{64}$/.test(item))continue;
        const record=await this.read(path.join(base,item));
        if(record)entries.push(record.track);
      }
    }
    return token===this.client().token?entries.sort((a,b)=>b.saved-a.saved):[];
  }
  async url(id){
    try{return (await this.read(this.directory(id)))?.url||null}catch{return null}
  }
  async remove(id){
    this.cancel(id);
    await fs.rm(this.directory(id),{recursive:true,force:true});
  }
  cancel(id){this.active.get(id)?.abort()}
  unlink(token){
    if(!token)return;
    for(const id of this.active.keys())if(!isEcho(id))this.cancel(id);
    fs.rm(path.join(this.root,key(token)),{recursive:true,force:true}).catch(()=>{});
  }
  async save(track){
    const {id}=track, target=this.directory(id), echo=isEcho(id);
    if(this.active.has(id))throw Error('Уже скачивается');
    const controller=new AbortController();
    this.active.set(id,controller);
    const tmp=target+'.partial-'+randomUUID();
    const options={signal:AbortSignal.any([controller.signal,AbortSignal.timeout(120000)]),credentials:'omit',redirect:'error'};
    try{
      const old=await this.read(target);
      if(old)return old.track;
      const url=echo?host+'/media/'+id.slice(5):await this.client().downloadUrl(id);
      if(!echo&&!yandex(new URL(url)))throw Error('Неизвестный источник');
      await fs.mkdir(tmp,{recursive:true});
      const audio=path.join(tmp,'audio.tmp');
      const bytes=await writeResponse(await this.fetch(url,options),audio,100*1024*1024);
      const head=Buffer.alloc(12),file=await fs.open(audio);
      try{await file.read(head)}finally{await file.close()}
      const m4a=head.toString('ascii',4,8)==='ftyp';
      if(!m4a&&head.toString('ascii',0,3)!=='ID3'&&!(head[0]===255&&(head[1]&224)===224))throw Error('Сервис не предоставил аудиофайл');
      const filename=path.join(tmp,m4a?'audio.m4a':'audio.mp3');
      await fs.rename(audio,filename);
      const {parseFile}=await import('music-metadata');
      const {format}=await parseFile(filename,{duration:true,skipCovers:true});
      if(!Number.isFinite(format.duration)||format.duration<=0||(!echo&&Number(track.duration)>format.duration+5))
        throw Error('Запись неполная или повреждена');
      const meta={
        id,source:echo?'echo':'ym',title:String(track.title||'').slice(0,250),artist:String(track.artist||'').slice(0,250),
        album:String(track.album||'').slice(0,250),duration:format.duration,available:true,
        credits:Array.isArray(track.credits)?track.credits.slice(0,50).map(a=>({id:String(a.id||''),name:String(a.name||'').slice(0,200)})):undefined,
        bytes,m4a,saved:Date.now()
      };
      if(track.cover)try{
        const art=new URL(track.cover);
        if((art.origin===host&&/^\/media\/[a-f0-9]{64}$/.test(art.pathname))||yandex(art)){
          const res=await this.fetch(art.href,{...options,signal:AbortSignal.any([options.signal,AbortSignal.timeout(6000)])});
          if(/^image\/(jpeg|png|webp|gif)/.test(res.headers.get('content-type')||'')){
            await writeResponse(res,path.join(tmp,'cover.jpg'),6291456);meta.hasCover=true;
          }
        }
      }catch{/* Artwork is optional. */}
      await fs.writeFile(path.join(tmp,'track.json'),JSON.stringify(meta));
      options.signal.throwIfAborted();
      if(this.directory(id)!==target)throw Error('Аккаунт изменился');
      await fs.rm(target,{recursive:true,force:true});
      options.signal.throwIfAborted();
      await fs.rename(tmp,target);
      const item=await this.read(target);
      if(!item)throw Error('Запись недоступна');
      return item.track;
    }finally{
      this.active.delete(id);
      await fs.rm(tmp,{recursive:true,force:true}).catch(()=>{});
    }
  }
}
module.exports={Offline};
