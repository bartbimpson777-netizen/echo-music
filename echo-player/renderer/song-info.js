'use strict';
const SongInfo = (() => {
  function credits(t){
    if(t.credits?.length)return t.credits;
    return (t.artist||'').split(', ').filter(Boolean).map((name,i)=>({name,id:i===0?t.artistId:null}));
  }
  function byArtist(t,person){
    return credits(t).some(a=>a.id&&person.id?String(a.id)===String(person.id):
      a.name.toLowerCase()===person.name.toLowerCase());
  }
  const title=s=>s.replace(/\s*[(\[]\s*(?:feat\.?|ft\.?|featuring)\s+[^)\]]+[)\]]/gi,'')
    .replace(/\s+(?:feat\.?|ft\.?|featuring)\s+.+$/i,'').trim();
  const key=s=>title(s||'').toLowerCase().replace(/ё/g,'е').replace(/[^\p{L}\p{N}]+/gu,'');
  const hasSync=r=>/\[\d+:\d+/.test(r.syncedLyrics||'');
  function best(rows,t,duration){
    const primary=credits(t)[0]?.name||t.artist;
    const names=[key(primary),key(t.artist)];
    return rows.flatMap(r=>{
      if(!r||!key(t.title)||key(r.trackName||r.name)!==key(t.title))return [];
      const first=(r.artistName||'').split(/,\s+|\s+&\s+|;\s*/)[0];
      if(!names.includes(key(r.artistName))&&key(first)!==names[0])return [];
      const delta=duration&&r.duration?Math.abs(r.duration-duration):0;
      if(delta>Math.max(8,duration*.06))return [];
      const timed=hasSync(r)&&delta<=3;
      if(!timed&&!r.plainLyrics?.trim())return [];
      const score=(timed?100:0)+(key(t.album)&&key(t.album)===key(r.albumName)?2:0)-delta;
      return [{score,row:timed?r:{...r,syncedLyrics:null}}];
    }).sort((a,b)=>b.score-a.score)[0]?.row;
  }
  async function lookup(t,duration,signal,request=fetch){
    const primary=credits(t)[0]?.name||t.artist;
    if(!primary||!t.title)return null;
    const query=title(t.title);
    let failed=false;
    async function read(url){
      try{
        const r=await request(url,{credentials:'omit',signal:AbortSignal.any([signal,AbortSignal.timeout(4500)])});
        if(r.status===404)return null;
        if(!r.ok)throw Error();
        return await r.json();
      }catch(e){if(signal.aborted)throw e;failed=true;return null}
    }
    const exact=new URLSearchParams({track_name:t.title,artist_name:t.artist});
    if(t.album)exact.set('album_name',t.album);
    if(duration>0)exact.set('duration',Math.round(duration));
    const direct=await read('https://lrclib.net/api/get?'+exact);
    const directOK=!direct?.duration||!duration||Math.abs(direct.duration-duration)<=3;
    if(direct&&directOK&&hasSync(direct))return direct;
    const params=new URLSearchParams({track_name:query,artist_name:primary});
    const found=await read('https://lrclib.net/api/search?'+params);
    const selected=Array.isArray(found)?best(found,t,duration):null;
    if(selected&&hasSync(selected))return selected;
    if(direct?.plainLyrics?.trim()&&directOK)return {plainLyrics:direct.plainLyrics};
    if(selected)return selected;
    const alt=await read('https://api.lyrics.ovh/v1/'+encodeURIComponent(primary)+'/'+encodeURIComponent(query));
    if(alt?.lyrics?.trim())return {plainLyrics:alt.lyrics};
    if(failed)throw Error('Не удалось загрузить текст');
    return null;
  }
  return {credits,byArtist,best,lookup};
})();
if(typeof module!=='undefined')module.exports=SongInfo;
