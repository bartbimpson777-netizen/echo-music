'use strict';
// Browser implementation of the renderer's device API. Never persist blob URLs:
// playlists and history resolve their stable track IDs on each new page load.
(() => {
  let db;
  function database(){
    if(!db)db=new Promise((resolve,reject)=>{
      const open=indexedDB.open('echo-web-library',1);
      open.onupgradeneeded=()=>{
        open.result.createObjectStore('audio');
        open.result.createObjectStore('tracks',{keyPath:'id'});
      };
      open.onsuccess=()=>resolve(open.result);
      open.onerror=()=>reject(open.error);
    });
    return db;
  }
  async function transaction(mode,action){
    const conn=await database();
    return new Promise((resolve,reject)=>{
      const tx=conn.transaction(['audio','tracks'],mode);
      tx.onabort=()=>reject(tx.error||Error('Не удалось сохранить файл'));
      const request=action(tx.objectStore('audio'),tx.objectStore('tracks'));
      tx.oncomplete=()=>resolve(request?.result);
    });
  }
  const list=async source=>(await transaction('readonly',(_,tracks)=>tracks.getAll()))
    .filter(t=>t.source===source).sort((a,b)=>b.saved-a.saved);
  const local=()=>list('local');
  const save=async(track,blob)=>{
    const row={...track,bytes:blob.size,saved:Date.now()};
    function store(value){
      return transaction('readwrite',(audio,tracks)=>{
        audio.put(value,track.id);
        tracks.put(row);
      });
    }
    try{await store(blob)}
    catch(error){
      // Some WebKit storage modes reject File/Blob values in IndexedDB.
      if(error.name==='QuotaExceededError')throw error;
      await store({bytes:await blob.arrayBuffer(),type:blob.type});
    }
    return row;
  };
  const urls=new Map();
  async function url(id){
    if(urls.has(id))return urls.get(id);
    const value=await transaction('readonly',audio=>audio.get(id));
    if(!value)return null;
    const blob=value instanceof Blob?value:new Blob([value.bytes],{type:value.type});
    if(!urls.has(id))urls.set(id,URL.createObjectURL(blob));
    for(const [key,value] of urls){
      if(urls.size<=5)break;
      if(key===id||value===audio.src||value===spare.src)continue;
      URL.revokeObjectURL(value);
      urls.delete(key);
    }
    return urls.get(id);
  }
  async function remove(id){
    await transaction('readwrite',(audio,tracks)=>{audio.delete(id);tracks.delete(id)});
    if(urls.has(id)){URL.revokeObjectURL(urls.get(id));urls.delete(id)}
  }
  function choose(folder){
    return new Promise(resolve=>{
      const input=document.createElement('input');
      input.type='file';input.multiple=true;input.hidden=true;
      input.accept='audio/*,.mp3,.m4a,.flac,.wav,.aac,.ogg,.opus';
      if(folder)input.webkitdirectory=true;
      const done=files=>{input.remove();resolve(files)};
      input.onchange=()=>done([...input.files]);
      input.oncancel=()=>done([]);
      document.body.append(input);
      input.click();
    });
  }
  async function add(folder){
    const files=await choose(folder);
    const ids=new Set((await local()).map(t=>t.id));
    let added=0,skipped=0;
    for(const file of files){
      if(!file.size||!(/\.(mp3|m4a|flac|wav|aac|ogg|opus|webm|aif|aiff)$/i.test(file.name)||file.type.startsWith('audio/'))){skipped++;continue}
      const fingerprint=[file.name,file.size,file.lastModified,file.webkitRelativePath].join('|');
      const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(fingerprint));
      const id='local:'+Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
      if(ids.has(id)){skipped++;continue}
      const name=file.name.replace(/\.[^.]+$/,'');
      const parts=name.split(/\s+[-—–]\s+/);
      const artist=parts.length>1?parts.shift():'Мои файлы';
      try{
        await save({id,artist,title:parts.join(' — '),duration:0,album:'',source:'local',available:true},file);
        ids.add(id);added++;
      }catch(error){
        toast(error.name==='QuotaExceededError'?'В браузере не хватает места для музыки':'Не удалось сохранить аудио в браузере');
        break;
      }
    }
    if(skipped&&!added)toast('Эти файлы уже добавлены или не поддерживаются');
    return {added,tracks:await local()};
  }
  const pending=new Map();
  async function download(t){
    if(!/^echo:[a-f0-9]{64}$/.test(t.id))throw Error('Для этого трека загрузка недоступна');
    const controller=new AbortController();
    pending.set(t.id,controller);
    try{
      const response=await fetch('https://echo-music-bart.roamingchime16.chatgpt.site/media/'+t.id.slice(5),{signal:controller.signal});
      if(!response.ok)throw Error('Трек недоступен');
      const blob=await response.blob();
      if(!blob.size||blob.type.startsWith('text/'))throw Error('Не удалось получить аудио');
      controller.signal.throwIfAborted();
      return await save(t,blob);
    }finally{pending.delete(t.id)}
  }
  const unavailable=async()=>{throw Error('Для каталога Яндекс Музыки откройте приложение Echo')};
  window.api={
    platform:'web',browser:true,
    auth:{status:async()=>({loggedIn:false}),login:unavailable},
    sc:async()=>null,ym:unavailable,
    local:{list:local,url,addFiles:()=>add(false),addFolder:()=>add(true),remove:async id=>{await remove(id);return local()}},
    offline:{list:()=>list('echo'),url,save:download,remove,cancel:id=>pending.get(id)?.abort()},
    echoSession(value){
      if(value===undefined)return sessionStorage.getItem('echo.session');
      if(value)sessionStorage.setItem('echo.session',value);
      else sessionStorage.removeItem('echo.session');
    },
    imgData:async value=>new URL(value).origin===location.origin?value:null,
    genius:q=>window.open('https://genius.com/search?q='+encodeURIComponent(q),'_blank','noopener,noreferrer'),
    openService(link){
      const target=new URL(link);
      if(target.protocol==='https:')window.open(target.href,'_blank','noopener,noreferrer');
    },
    toggleFullscreen:()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen?.()
  };
})();
