'use strict';
(() => {
  const video=$('#trackVideo');
  let active=null, version=0;
  function sync(){
    if(!active||!video.hasAttribute('src'))return;
    video.muted=true;
    video.volume=0;
    video.playbackRate=audio.playbackRate;
    if(audio.paused||audio.readyState<3)video.pause();
    else video.play().catch(()=>{});
  }
  function reset(){
    video.hidden=true;
    video.pause();
    video.removeAttribute('src');
    video.load();
  }
  video.onplaying=()=>{if(active&&video.readyState>=2)video.hidden=false};
  video.onerror=()=>{video.hidden=true};
  async function lookup(t){
    let clip=t.clip;
    if(!clip&&t.source==='ym'&&S.user){
      const details=await api.ym('tracksByIds',[t.id]);
      clip=details.find(r=>r.id===t.id)?.clip;
      if(!clip&&t.artist&&t.title&&active===t){
        const search=await api.ym('search',t.artist+' '+t.title);
        const key=s=>s.trim().normalize('NFKC').toLowerCase().replace(/\s+/g,' ');
        clip=search.tracks.find(r=>r.clip&&key(r.title)===key(t.title)&&key(r.artist)===key(t.artist))?.clip;
      }
    }
    if(t.source==='echo'){
      clip ||= echoTracks.find(r=>r.id===t.id)?.clip;
      if(!clip){
        const url='https://echo-music-bart.roamingchime16.chatgpt.site/catalog?artist='+encodeURIComponent(t.artist);
        const records=await (await fetch(url,{signal:AbortSignal.timeout(5000)})).json();
        clip=records.find(r=>r.id===t.id)?.clip;
      }
      return /^[a-f0-9]{64}$/.test(clip)?'https://echo-music-bart.roamingchime16.chatgpt.site/media/'+clip:null;
    }
    if(!clip||t.source!=='ym')return;
    const url=new URL(clip.replace(/^\/\//,'https://').replace(/^(?!https:\/\/)/,'https://').replace('%%','orig'));
    if(url.protocol==='https:'&&/\.yandex\.(net|ru|com)$/.test(url.hostname))return url.href;
  }
  async function refresh(){
    const b=document.body;
    const show=S.view==='player'&&!document.hidden&&!b.classList.contains('still')&&b.dataset.video==='on'&&
      (b.dataset.layout==='poster'||b.classList.contains('quiet'));
    const t=show?cur():null;
    if(active===t)return;
    active=t;
    const id=++version;
    reset();
    if(!t)return;
    const src=await lookup(t).catch(()=>null);
    if(id!==version||!src)return;
    video.src=src;
    sync();
  }
  window.refreshClip=refresh;
  for(const event of ['playing','ratechange','pause','waiting','ended'])onMain(event,sync);
  document.addEventListener('visibilitychange',refresh);
  new MutationObserver(refresh).observe(document.body,{attributeFilter:['class','data-video','data-layout']});
  refresh();
})();
