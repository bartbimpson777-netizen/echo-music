'use strict';
/* Echo Player — рендерер. Без фреймворков: адаптивный интерфейс. */
// Electron exposes window.api as a non-configurable global via contextBridge.
const $ = (s, r = document) => r.querySelector(s);
const ic = (n) => `<svg class="ic"><use href="#i-${n}"/></svg>`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (s) => { s = Math.max(0, Math.floor(s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } };
const errMsg = (e) => String((e && e.message) || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
const shuffleArr = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

// ---------------------------------------------------------------- состояние
const S = {
  user: null, liked: new Set(),
  queue: [], index: -1, mode: 'normal', wave: { station: 'user:onyourwave', batchId: null, p: null },
  shuffle: false, repeat: 'off',
  history: load('echo.history', []).filter(t => t.source !== 'jf'),
  local: [], stations: null,
  settings: Object.assign({ dynbg: true, quality: 'high', volume: 0.8, muted: false, scFallback: true }, load('echo.settings', {})),
  tab: 'media', section: 'player', backStack: [], view: 'player', navTok: 0, searchTok: 0,
};
const P = { token: 0, hls: null, started: false, back: [], errors: 0, netRetry: 0, lastSec: -1, seekDrag: false };
let audio = $('#audio');
let spare = new Audio();
spare.preload='auto';
const plainDecks=[audio,spare], filteredDeck=new Audio();
filteredDeck.preload='auto';
let cleanMode=false, cleanController=null, cleanSwitching=false;
function cleanStatus(message) {
  const b=$('#cleanToggle');if(!b)return;
  b.title=message+' · Бета: не гарантия отсутствия мата';
  b.textContent=cleanMode?'Цензура · '+message:'Цензура';
  b.setAttribute('aria-pressed',String(cleanMode));
  b.classList.toggle('active',cleanMode);
}
async function toggleCleanMode() {
  if(api.browser||cleanSwitching)return;
  cleanSwitching=true;
  try {
    if(!cleanMode&&!cleanController){
      try {
        const context=new AudioContext();
        await context.resume();
        if(context.state!=='running')throw Error('Аудиофильтр не запустился');
        cleanController=CleanController.create({deck:filteredDeck,context,status:cleanStatus});
      }catch(e){toast('Цензура недоступна: '+errMsg(e));return;}
    }
    const time=audio.currentTime||0, index=S.index, playing=!audio.paused, rate=audio.playbackRate;
    finalize(false);++P.token;
    cancelStandby();P.hls?.destroy();P.hls=null;
    audio.pause();audio.removeAttribute('src');audio.load();
    cleanController?.clear();
    cleanMode=!cleanMode;
    [audio,spare]=cleanMode?[filteredDeck,plainDecks[1]]:plainDecks;
    audio.playbackRate=rate;
    applySettings();
    cleanStatus(cleanMode?'ожидание трека':'выключена');
    if(cleanMode)toast('Бета: приглушается центр стерео по синхронному тексту. Мат может остаться; проверь песню заранее.');
    if(index>=0)playIndex(index,{position:time,autoplay:playing});
  } finally {cleanSwitching=false;}
}
const onMain=(event,listener)=>{
  for (const deck of [...plainDecks,filteredDeck])deck.addEventListener(event,e=>{if(deck===audio)listener(e)});
};
let standby=null;
function cancelStandby(){
  standby?.hls?.destroy();
  standby=null;
  spare.pause();
  spare.removeAttribute('src');
  spare.load();
  audio.volume=S.settings.volume;
}
const samples=['Орбита','Север','По ночам'].map((title,i)=>({
  title,id:'demo:'+i,artist:'Echo',album:'Echo Sessions',source:'demo',duration:[20,24,17][i],
  cover:'hub/mix'+[0,2,1][i]+'.jpg',available:true
}));
const deviceLikes=load('echo.deviceLikes',[]);
function isLiked(t){return !!t&&(t.source==='ym'?S.liked.has(t.id):deviceLikes.some(row=>row.id===t.id))}
const savedTracks=new Map(), saving=new Set();
let generationOffline=0;
const downloadable=t=>t?.source==='echo'||(t?.source==='ym'&&t.available!==false);
function downloadTitle(id){
  return saving.has(id)?'Отменить загрузку':savedTracks.has(id)?'Удалить из загрузок':'Скачать';
}
function updateDownloads(){
  for(const b of document.querySelectorAll('[data-act=download]')){
    const id=b.dataset.song;
    b.title=downloadTitle(id);b.setAttribute('aria-label',b.title);
    b.innerHTML=ic(saving.has(id)?'x':savedTracks.has(id)?'saved':'download');
  }
  const t=cur();
  $('#downloadTrack').hidden=!downloadable(t);
  if(t)$('#downloadTrack').textContent=downloadTitle(t.id);
  if(S.view==='list'&&S.section==='downloads')openDownloads();
}
async function readDownloads(){
  const epoch=++generationOffline;
  if(!api.offline)return;
  try{
    const entries=await api.offline.list();
    if(epoch!==generationOffline)return;
    savedTracks.clear();
    for(const t of entries)savedTracks.set(t.id,t);
    updateDownloads();
  }catch{toast('Не удалось открыть загрузки')}
}
async function downloadOne(t,quiet=false){
  if(!api.offline||!downloadable(t))return false;
  const id=t.id;
  if(saving.has(id)){
    if(!quiet)await api.offline.cancel(id);
    return false;
  }
  if(savedTracks.has(id)){
    if(quiet)return true;
    try{
      await api.offline.remove(id);
      savedTracks.delete(id);
      updateDownloads();
      toast('Удалено из загрузок');
    }catch{toast('Не удалось удалить запись')}
    return false;
  }
  saving.add(id);updateDownloads();
  if(!quiet)toast('Скачиваю · '+t.title);
  try{
    const epoch=generationOffline;
    const item=await api.offline.save(t);
    if(epoch===generationOffline)savedTracks.set(id,item);
    else await readDownloads();
    if(!quiet)toast('Скачано · '+t.title);
    return true;
  }catch(error){
    if(!quiet)toast(errMsg(error).includes('aborted')?'Загрузка отменена':'Не удалось скачать · '+errMsg(error));
    return false;
  }finally{saving.delete(id);updateDownloads()}
}
let batch=null;
async function downloadMix(m){
  if(batch){batch.cancel=true;if(batch.track)await api.offline.cancel(batch.track);return}
  const list=m.tracks.filter(downloadable);
  const state=batch={cancel:false};
  let count=0;
  try{
    for(const track of list){
      if(state.cancel)break;
      state.track=track.id;
      toast('Скачиваю · '+track.title);
      if(await downloadOne(track,true))count++;
    }
    toast((state.cancel?'Остановлено · ':'Скачано · ')+count+' из '+list.length);
  }finally{batch=null;if(S.view==='list'&&S.section==='downloads')openDownloads()}
}
function openDownloads(){
  const tracks=[...savedTracks.values()];
  const bytes=tracks.reduce((n,t)=>n+t.bytes,0);
  const actions=tracks.length?playActions():[];
  if(batch||saving.size)actions.push({label:'Отменить загрузку',fn:()=>{
    if(batch)batch.cancel=true;
    for(const id of saving)api.offline.cancel(id);
  }});
  openList({title:'Загрузки',sub:'Треков · '+tracks.length+'　'+(bytes/1048576).toFixed(1)+' МБ'+(saving.size?'　Скачивается · '+saving.size:''),
    actions,tracks,empty:'Нажмите «Скачать» в меню плеера, чтобы слушать без интернета.'});
}
async function sourceFor(t){
  if(downloadable(t)&&api.offline){
    const url=await api.offline.url(t.id);
    if(url)return {url,kind:'file'};
  }
  if(t.source==='demo'&&/^demo:[0-2]$/.test(t.id))return {url:(api.browser?'/':'samples/')+'demo'+t.id.slice(5)+'.mp3',kind:'file'};
  if(t.source==='local'){
    const url=api.local.url?await api.local.url(t.id):t.url;
    if(!url)throw Error('Добавьте файл в библиотеку ещё раз');
    return {url,kind:'file'};
  }
  if(t.source==='echo'&&/^echo:[a-f0-9]{64}$/.test(t.id))return {url:'https://echo-music-bart.roamingchime16.chatgpt.site/media/'+t.id.slice(5),kind:'file'};
  if(t.source!=='ym'||!S.user)throw Error('Войдите в Яндекс Музыку');
  return resolveYm(t);
}
function upcoming(){
  if(S.repeat==='one'||S.queue.length<2)return -1;
  if(S.shuffle&&S.mode!=='wave'){
    if(standby&&standby.i!==S.index&&S.queue[standby.i]===standby.t)return standby.i;
    const random=Math.floor(Math.random()*(S.queue.length-1));
    return random>=S.index?random+1:random;
  }
  if(S.index+1<S.queue.length)return S.index+1;
  return S.repeat==='all'&&S.mode!=='wave'?0:-1;
}
async function prepareNext(slot){
  const src=await sourceFor(slot.t);
  if(slot!==standby)return;
  spare.volume=0;
  if(src.kind==='hls'){
    const Hls=await loadHls();
    if(slot!==standby)return;
    if(Hls?.isSupported()){
      const h=slot.hls=new Hls({enableWorker:false,maxBufferLength:18});
      h.on(Hls.Events.ERROR,(_,err)=>{if(err.fatal&&standby===slot)slot.failed=true});
      h.attachMedia(spare);h.loadSource(src.url);
      return;
    }
  }
  spare.src=src.url;
  spare.load();
}
function preloadNext(){
  if(cleanMode)return;
  if(!cur()||audio.paused||!P.started||audio.seeking||!dur())return;
  const left=(dur()-audio.currentTime)/audio.playbackRate;
  const i=upcoming();
  if(standby&&(standby.i!==i||S.queue[i]!==standby.t))cancelStandby();
  if(i<0||left>30)return;
  if(!standby){
    const slot=standby={i,t:S.queue[i]};
    prepareNext(slot).catch(()=>{slot.failed=true});
    return;
  }
}
function promoteStandby(index){
  if(cleanMode)return false;
  if(!standby||standby.failed||spare.error||(!spare.src&&!standby.hls)||standby.i!==index||standby.t!==S.queue[index])return false;
  audio.pause();
  const slot=standby;
  standby=null;
  const rate=audio.playbackRate;
  [audio,spare]=[spare,audio];
  P.hls?.destroy();
  P.hls=slot.hls||null;
  if(P.hls)P.hls.on(window.Hls.Events.ERROR,(_,e)=>{if(e.fatal&&P.hls===slot.hls)next(true)});
  S.index=slot.i;P.started=false;P.lastSec=-1;
  cancelStandby();
  audio.muted=!!S.settings.muted;
  audio.playbackRate=rate;
  const token=++P.token;
  audio.play().catch(()=>{if(P.token===token)playIndex(slot.i)});
  renderTrack(cur(),token);markCurrent();
  return true;
}
onMain('timeupdate',preloadNext);
onMain('seeked',preloadNext);

const cur = () => S.queue[S.index] || null;
// трек можно играть: доступен в Яндексе или включена замена через SoundCloud
const canPlay = (t) => t.available !== false || (t.source === 'ym' && S.settings.scFallback);
const isCur = (t) => { const c = cur(); return !!c && c.id === t.id; };

function saveSettings() { save('echo.settings', S.settings); }
function applySettings() {
  document.body.classList.toggle('nodyn', !S.settings.dynbg);
  audio.volume = S.settings.volume;
  audio.muted = !!S.settings.muted;
  paint($('#vol'), audio.muted ? 0 : S.settings.volume);
  $('#miniVolume').value=audio.muted ? 0 : S.settings.volume;
  $('#miniMute').innerHTML = $('#btnMute').innerHTML = ic(audio.muted || S.settings.volume === 0 ? 'mute' : 'volume');
}

let toastT;
function toast(m) {
  const el = $('#toast');
  el.textContent = m; el.style.display = 'block';
  clearTimeout(toastT); toastT = setTimeout(() => { el.style.display = 'none'; }, 3400);
}

// ---------------------------------------------------------------- слайдеры
function paint(el, f) {
  f = Math.min(1, Math.max(0, f || 0));
  el.firstElementChild.style.width = f * 100 + '%';
  el.lastElementChild.style.left = f * 100 + '%';
}
function slider(el, onInput, onCommit) {
  let drag = false;
  const frac = (e) => { const r = el.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); };
  el.addEventListener('pointerdown', (e) => { drag = true; el.setPointerCapture(e.pointerId); onInput(frac(e)); });
  el.addEventListener('pointermove', (e) => { if (drag) onInput(frac(e)); });
  const end = (e) => { if (!drag) return; drag = false; onCommit && onCommit(frac(e)); };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}

// ---------------------------------------------------------------- воспроизведение
let hlsPromise = null;
const loadHls = () => hlsPromise || (hlsPromise = new Promise((res) => {
  const s = document.createElement('script');
  s.src = '../node_modules/hls.js/dist/hls.min.js';
  s.onload = () => res(window.Hls); s.onerror = () => res(null);
  document.head.appendChild(s);
}));

async function setSource({ url, kind },token) {
  if(cleanMode){
    // Use normal browser access rules; do not make further CORS exceptions.
    if(kind!=='hls'&&/^https:/i.test(url))audio.crossOrigin='anonymous';
    else audio.removeAttribute('crossorigin');
  }
  if (P.hls) { P.hls.destroy(); P.hls = null; }
  if (kind === 'hls') {
    const Hls = await loadHls();
    if(token!==P.token)return;
    if (Hls && Hls.isSupported()) {
      const h = new Hls({ enableWorker: false, maxBufferLength: 30, maxMaxBufferLength: 60 });
      P.netRetry = 0;
      h.on(Hls.Events.ERROR, (_, d) => {
        if (!d.fatal || token!==P.token || h!==P.hls) return;
        if (d.type === Hls.ErrorTypes.MEDIA_ERROR) h.recoverMediaError();
        else if (d.type === Hls.ErrorTypes.NETWORK_ERROR && P.netRetry++ < 2) h.startLoad();
        else { toast('Ошибка потока, пропускаю трек'); next(true); }
      });
      h.attachMedia(audio);
      h.loadSource(url);
      P.hls = h;
      return;
    }
  }
  audio.src = url;
}

function mediaDuration(deck, signal) {
  signal.throwIfAborted();
  if (deck.readyState>=1) return Promise.resolve(deck.duration);
  return new Promise((resolve,reject)=>{
    const finish=(error)=>{
      clearTimeout(timer);
      deck.removeEventListener('loadedmetadata',loaded);
      deck.removeEventListener('error',failed);
      signal.removeEventListener('abort',cancelled);
      if(error)reject(error);else resolve(deck.duration);
    };
    const loaded=()=>finish(), failed=()=>finish(Error('Источник не поддерживает обработку')),
      cancelled=()=>finish(signal.reason), timer=setTimeout(()=>finish(Error('Не удалось получить длительность трека')),12000);
    deck.addEventListener('loadedmetadata',loaded,{once:true});
    deck.addEventListener('error',failed,{once:true});
    signal.addEventListener('abort',cancelled,{once:true});
    if (deck.error) failed();
  });
}

function finalize(ended) {
  const t = cur();
  if (!t || !P.started) return;
  P.started = false;
  const sec = Math.floor(audio.currentTime || 0);
  if (t.source === 'ym' && S.user && t._via !== 'sc') {
    if (sec >= 5) api.ym('playAudio', t, sec, t.duration).catch(() => {});
    if (S.mode === 'wave') api.ym('waveFeedback', S.wave.station, ended ? 'trackFinished' : 'skip', t.id, sec, S.wave.batchId).catch(() => {});
  }
}

// Яндекс -> при недоступности (или ошибке потока) ищем трек в SoundCloud
async function resolveYm(t) {
  t._via = null;
  let ymErr = null;
  if (t.available !== false) {
    try { return await api.ym('streamUrl', t.id, S.settings.quality); } catch (e) { ymErr = e; }
  } else ymErr = new Error('Трек недоступен в Яндекс Музыке');
  if (!S.settings.scFallback) throw ymErr;
  try {
    const r = await api.sc('findStream', { title: t.title, artist: t.artist, duration: t.duration });
    t._via = 'sc'; t._scMatch = r.match;
    toast('Играю через SoundCloud: ' + (r.match.artist || '') + ' — ' + r.match.title);
    return r;
  } catch (e) { throw new Error(errMsg(ymErr) + '; ' + errMsg(e)); }
}

async function playIndex(i,opts={}) {
  const t = S.queue[i];
  if (!t) return;
  finalize(false);
  if(promoteStandby(i))return;
  cancelStandby();audio.pause();
  if(cleanMode){
    cleanController?.clear();P.hls?.destroy();P.hls=null;
    audio.removeAttribute('src');audio.load();
  }
  const token = ++P.token;
  S.index = i; P.started = false; P.lastSec = -1;
  renderTrack(t, token);
  markCurrent();
  try {
    const src=await sourceFor(t);
    if (token !== P.token) return;
    if (t._via === 'sc') $('#badge').textContent = (S.mode === 'wave' ? 'Орбита · ' : '') + 'SoundCloud (замена)';
    if(cleanMode){
      if(t._via==='sc'){cleanStatus('версия SoundCloud не проверена');toast('Цензура: заменённая запись может иметь другое время слов');return;}
      const deck=audio;
      if(!cleanController||!await cleanController.prepare(t,async signal=>{
        await setSource(src,token);
        return mediaDuration(deck,signal);
      },Number(load('echo.lyricShift',{})[t.id]||0)/1000,SongInfo.lookup,parseLrc)){
        if(token===P.token)toast('Цензура: трек не запущен. '+($('#cleanToggle')?.textContent||'Выберите другой трек.'));
        return;
      }
    } else await setSource(src,token);
    if (token !== P.token) return;
    if(opts.position>0) {
      const deck=audio;
      const seek=()=>{if(token===P.token&&deck===audio&&Number.isFinite(deck.duration))deck.currentTime=Math.max(0,Math.min(opts.position,deck.duration));};
      if(deck.readyState>=1)seek();else deck.addEventListener('loadedmetadata',seek,{once:true});
    }
    if(opts.autoplay!==false)await audio.play();
  } catch (e) {
    if (token !== P.token || (e && e.name === 'AbortError')) return;
    if(api.browser&&e?.name==='NotAllowedError')return toast('Нажмите ▶ для воспроизведения');
    toast('Не удалось воспроизвести: ' + errMsg(e));
    if(cleanMode){cleanController?.clear();cleanStatus('ошибка источника');return;}
    if (++P.errors < 4) setTimeout(() => { if (token === P.token) next(true); }, 800);
  }
}

function setQueue(tracks, start = 0) {
  finalize(false);
  S.mode = 'normal'; S.queue = tracks.slice(); P.back = [];
  updateModeButtons();
  playIndex(start);
}

function enqueue(t) {
  if (!S.queue.length) { setQueue([t], 0); return; }
  cancelStandby();S.queue.splice(S.index + 1, 0, t);preloadNext();

  toast('Следующим в очереди: ' + t.title);
}

async function next(auto) {
  if (!S.queue.length) return;
  if (auto && S.repeat === 'one') { P.started = false; audio.currentTime = 0; audio.play(); return; }
  let i;
  if (S.shuffle && S.mode !== 'wave' && S.queue.length > 1) {
    if(standby && standby.t===S.queue[standby.i] && standby.i!==S.index)i=standby.i;
    else do { i = Math.floor(Math.random() * S.queue.length); } while (i === S.index);
  } else {
    i = S.index + 1;
    if (i >= S.queue.length) {
      if (S.mode === 'wave') {
        await ensureWaveBuffer(true);
        if (S.index + 1 >= S.queue.length) return;
        i = S.index + 1;
      } else if (S.repeat === 'all' || S.mode==='device' || !auto) i = 0;
      else { audio.pause(); return; }
    }
  }
  P.back.push(S.index);
  playIndex(i);
}

function prev() {
  if (!S.queue.length) return;
  if (audio.currentTime > 3) { audio.currentTime = 0; return; }
  if (P.back.length) { playIndex(P.back.pop()); return; }
  if (S.index > 0) playIndex(S.index - 1);
  else if (S.repeat === 'all'||S.mode==='device') playIndex(S.queue.length - 1);
  else audio.currentTime = 0;
}

function togglePlay() {
  if (!cur()) { startDefault(); return; }
  if(cleanMode&&!cleanController?.ready()){playIndex(S.index);return;}
  if (audio.paused) audio.play().catch(() => {}); else audio.pause();
}
function seekBy(d) { if (isFinite(audio.duration)) audio.currentTime = Math.min(audio.duration, Math.max(0, audio.currentTime + d)); }
function setVolume(v) {
  v = Math.min(1, Math.max(0, v));
  S.settings.volume = v; S.settings.muted = false; applySettings(); saveSettings();
}
function toggleMute() { S.settings.muted = !S.settings.muted; applySettings(); saveSettings(); }
function toggleShuffle() {
  if (S.mode === 'wave') { toast('В «Орбите» перемешивание не нужно'); return; }
  S.shuffle = !S.shuffle; updateModeButtons();
}
function toggleRepeat() { S.repeat = { off: 'all', all: 'one', one: 'off' }[S.repeat]; updateModeButtons(); }
function updateModeButtons() {
  if(standby)cancelStandby();
  $('#btnShuffle').classList.toggle('on', S.shuffle && S.mode !== 'wave');
  $('#btnRepeat').classList.toggle('on', S.repeat !== 'off');
  $('#btnRepeat').innerHTML = ic(S.repeat === 'one' ? 'repeat-one' : 'repeat');
}

// ---- Орбита
async function startWave(station = 'user:onyourwave') {
  if (!S.user) return localOrbit();
  try {
    toast('Запускаю Орбиту…');
    const r = await api.ym('waveStart', station);
    if (!r.tracks.length) return localOrbit();
    finalize(false);
    S.mode = 'wave'; S.wave = { station, batchId: r.batchId, p: null };
    S.queue = r.tracks; P.back = []; S.shuffle = false;
    updateModeButtons();
    S.tab = 'media'; renderTabs(); go('wave');
    playIndex(0);
  } catch (e) { toast('Персональная станция недоступна. Включаю музыку Echo.'); localOrbit(); }
}
function localOrbit(){
  const local=uniqueTracks([...savedTracks.values(),...S.local,...deviceLikes,...mixes.flatMap(m=>m.tracks)]);
  const source=chosenStation()==='device'?local:chosenStation()==='echo'?[...echoTracks,...samples]:[...local,...echoTracks,...samples];
  const tracks=shuffleArr(uniqueTracks(source));
  if(!tracks.length)return go('local');
  setQueue(tracks);
  S.mode='device';S.wave.station=chosenStation();syncTransport();
}

function ensureWaveBuffer(force) {
  if (S.mode !== 'wave') return Promise.resolve();
  if (S.wave.p) return S.wave.p;
  if (!force && S.queue.length - S.index > 2) return Promise.resolve();
  S.wave.p = (async () => {
    try {
      const last = S.queue[S.queue.length - 1];
      const r = await api.ym('waveTracks', S.wave.station, last.id);
      S.wave.batchId = r.batchId;
      const have = new Set(S.queue.map((q) => q.id));
      S.queue.push(...r.tracks.filter((t) => !have.has(t.id)));
      if (S.index > 30) { // не копим историю волны в памяти
        const drop = S.index - 10;
        S.queue.splice(0, drop); S.index -= drop;
        P.back = P.back.map((x) => x - drop).filter((x) => x >= 0);
      }

    } catch (e) { /* повторим при следующем треке */ }
    S.wave.p = null;
  })();
  return S.wave.p;
}

function startDefault(){startWave(chosenStation())}

// события audio
onMain('playing', () => {
  P.errors = 0;
  $('#btnPlay').innerHTML = ic('pause');
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
  if (!P.started) {
    P.started = true;
    const t = cur();
    if (t) {
      addHistory(t);
      if (S.view === "wave") drawPicks();
      if (S.mode === 'wave' && t.source === 'ym' && t._via !== 'sc') api.ym('waveFeedback', S.wave.station, 'trackStarted', t.id, 0, S.wave.batchId).catch(() => {});
      ensureWaveBuffer(false);
    }
  }
});
onMain('pause', () => {
  $('#btnPlay').innerHTML = ic('play');
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
});
onMain('playing',preloadNext);
onMain('ended', () => { if(audio.ended){finalize(true);next(true)} });
onMain('loadedmetadata', () => { $('#tDur').textContent = fmt(dur()); updatePosition(); });
onMain('seeked', updatePosition);
onMain('timeupdate', () => {
  if (P.seekDrag) return;
  const sec = Math.floor(audio.currentTime);
  if (sec === P.lastSec) return; // обновляем раз в секунду — экономим CPU
  P.lastSec = sec;
  const d = dur();
  $('#tCur').textContent = fmt(audio.currentTime);
  $('#tDur').textContent = document.body.classList.contains('remaining') ? '−'+fmt(d-audio.currentTime) : fmt(d);
  paint($('#seek'), d ? audio.currentTime / d : 0);
});
function dur() { const t = cur(); return isFinite(audio.duration) && audio.duration > 0 ? audio.duration : (t ? t.duration : 0); }
function updatePosition() {
  try { if (isFinite(audio.duration)) navigator.mediaSession.setPositionState({ duration: audio.duration, position: audio.currentTime, playbackRate: audio.playbackRate }); } catch { /* ignore */ }
}

// ---------------------------------------------------------------- отрисовка трека
function artwork(t){
  if(t.cover||t.thumb)return t.cover||t.thumb;
  const n=Array.from(t.id||t.title||'').reduce((n,c)=>(n+c.charCodeAt(0))%6,0);
  return 'hub/mix'+n+'.jpg';
}
document.addEventListener('error',e=>{
  const img=e.target;
  if(img.tagName==='IMG'&&img.closest('#picks,#mini,#rows,#v-player,#results')&&!img.src.includes('/hub/mix'))img.src='hub/mix5.jpg';
},true);
const thumbHtml = (t) => { const u = savedTracks.get(t.id)?.cover || t.thumb || artwork(t); return u ? `<img loading="lazy" decoding="async" src="${esc(u)}" alt="">` : `<div class="ph">${ic('music')}</div>`; };

function renderTrack(t, token) {
  if($('#performers').open)$('#performers').close();
  updateDownloads();
  window.refreshClip?.();
  $('#tArtist').textContent = t.title;
  $('#tTitle').textContent = t.artist || t.album || '';
  syncTransport();
  if (lyricsOpen) loadLyrics();
  $('#badge').textContent = S.mode === 'wave' ? 'Орбита' : (t.source === 'ym' ? 'Яндекс Музыка' : t.source === 'echo' ? 'Echo · Релиз' : t.source==='demo'?'Echo Sessions':'Локальный файл');
  $('#tCur').textContent = '0:00'; $('#tDur').textContent = fmt(t.duration);
  paint($('#seek'), 0);
  $('#pin').hidden=!['ym','echo'].includes(t.source);
  updateLikeBtn();
  document.title = `${t.artist ? t.artist + ' — ' : ''}${t.title}`;
  setCover(t, token);
}

async function setCover(t, token) {
  const img = $('#cover');
  document.body.classList.remove('orbitCover');
  let data = null;
  const art=savedTracks.get(t.id)?.cover||artwork(t);
  if(art)img.src=art;
  try { if (art) data = await api.imgData(new URL(art,location.href).href); }catch{}

  if (token !== P.token) return;
  if (data) img.src = data; else if (art) img.src = art; else img.removeAttribute('src');
  document.documentElement.style.setProperty('--poster',img.src ? 'url("'+img.src.replace(/["\\]/g,'')+'")' : 'url(brand.png)');
  document.body.classList.toggle('orbitCover',img.hasAttribute('src'));
  setBg(data);
  document.body.classList.toggle('withArt',!!data);
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t.title, artist: t.artist, album: t.album, artwork: data ? [{ src: data, sizes: '400x400' }] : [],
    });
  }
}

// динамический фон: 24x24 пикселя обложки -> два акцентных цвета
function setBg(data) {
  const root = document.documentElement.style;
  if (!data || !S.settings.dynbg) { root.removeProperty('--c1'); root.removeProperty('--c2'); return; }
  const im = new Image();
  im.onload = () => {
    const c = document.createElement('canvas'); c.width = c.height = 24;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(im, 0, 0, 24, 24);
    const d = x.getImageData(0, 0, 24, 24).data;
    let wr = 0, wg = 0, wb = 0, w = 0, ar = 0, ag = 0, ab = 0;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      const s = mx ? (mx - mn) / mx : 0, wt = s * s * (mx / 255) + 0.03;
      wr += r * wt; wg += g * wt; wb += b * wt; w += wt; ar += r; ag += g; ab += b;
    }
    const n = d.length / 4;
    const scale = (rgb, target) => { const m = Math.max(...rgb, 1); const k = target / m; return rgb.map((v) => Math.min(255, Math.round(v * k))); };
    const c1 = scale([wr / w, wg / w, wb / w], 150);
    const c2 = scale([ar / n, ag / n, ab / n], 95);
    root.setProperty('--c1', c1.join(','));
    root.setProperty('--c2', c2.join(','));
  };
  im.src = data;
}

function addHistory(t) {
  S.history = [t, ...S.history.filter((h) => h.id !== t.id)].slice(0, 150);
  clearTimeout(addHistory.t);
  addHistory.t = setTimeout(() => save('echo.history', S.history), 2000);
}

// ---------------------------------------------------------------- лайки
function updateLikeBtn() {
  const t = cur(); const on = isLiked(t);
  $('#miniLike').innerHTML=ic(on?'heart-fill':'heart');
  $('#miniLike').classList.toggle('on',on);
  for(const button of document.querySelectorAll('[data-act=like]')){
    if(button.dataset.song!==t?.id)continue;
    button.classList.toggle('on',on);button.innerHTML=ic(on?'heart-fill':'heart');
  }
  const b = $('#btnLike');
  b.classList.toggle('on', on);
  b.innerHTML = ic(on ? 'heart-fill' : 'heart');

}
async function toggleLike(t, btn) {
  if(!t)return;
  if(t.source!=='ym'){
    const index=deviceLikes.findIndex(x=>x.id===t.id);
    if(index<0)deviceLikes.unshift(t);else deviceLikes.splice(index,1);
    save('echo.deviceLikes',deviceLikes);updateLikeBtn();
    if(btn){btn.classList.toggle('on',index<0);btn.innerHTML=ic(index<0?'heart-fill':'heart')}
    if(S.section==='favorites'&&S.view==='list')openFavorites();
    return;
  }
  if (!S.user && !(await doLogin())) return;
  const on = !S.liked.has(t.id);
  if (on) S.liked.add(t.id); else S.liked.delete(t.id);
  updateLikeBtn();
  if (btn) { btn.classList.toggle('on', on); btn.innerHTML = ic(on ? 'heart-fill' : 'heart'); }
  try { await api.ym('like', t.id, on); }
  catch (e) {
    if (on) S.liked.delete(t.id); else S.liked.add(t.id);
    updateLikeBtn(); toast('Не удалось изменить: ' + errMsg(e));
  }
}
async function loadLiked() {
  try { S.liked = new Set((await api.ym('likedRefs')).map((r) => r.split(':')[0])); updateLikeBtn(); } catch { /* ignore */ }
}

// ---------------------------------------------------------------- аккаунт
function setUser(u) {
  S.user = u && u.loggedIn ? u : null;
  readDownloads();
  syncTransport();
}
async function doLogin() {
  if(api.browser){toast('Для каталога Яндекс Музыки откройте приложение Echo');return false}
  toast('Открываю окно входа Яндекса…');
  try {
    const r = await api.auth.login();
    if (r.loggedIn) { clearAccount();setUser(r); toast('Вы вошли как ' + (r.name || r.login)); loadLiked(); return true; }
    if (!r.cancelled) toast('Не удалось войти' + (r.error ? ': ' + r.error : ''));
  } catch (e) { toast(errMsg(e)); }
  return false;
}
function clearAccount(switching=false){
  ++generationOffline;savedTracks.clear();if(batch)batch.cancel=true;
  ++P.token; ++S.searchTok; ++S.navTok;
  cleanController?.clear();if(cleanMode)cleanStatus('ожидание трека');
  cancelStandby();
  P.hls?.destroy(); P.hls=null;
  audio.pause();audio.removeAttribute('src');audio.load();
  S.mode='normal';S.queue=[];S.index=-1;P.back=[];P.started=false;
  S.wave={station:'user:onyourwave',batchId:null,p:null};
  recommended=[];S.liked.clear();S.stations=null;
  setUser(null);updateLikeBtn();
  $('#cover').removeAttribute('src');
  $('#miniTrack').replaceChildren();
  $('#q').value='';$('#results').replaceChildren();
  if ('mediaSession' in navigator)navigator.mediaSession.metadata=null;
  if(switching){
    S.history=[];queries=[];
    clearTimeout(addHistory.t);
    for(const key of ['echo.history','echo.queries','echo.station'])localStorage.removeItem(key);
  }
  importJob?.abort();
}
async function doLogout() {
  recommended = [];
  clearAccount();await api.auth.logout();
  toast('Вы вышли из аккаунта');
  if (['favorites', 'playlists', 'settings', 'wave'].includes(S.section)) go(S.section);
}

// ---------------------------------------------------------------- навигация
const sections = [['downloads','Загрузки'],['playlists','Плейлисты'],['favorites','Избранное'],['history','История'],['queue','Очередь']];
const VIEWS = ['player', 'list', 'grid', 'wave', 'search', 'settings', 'sources','friends'];
function showView(v) { document.body.classList.remove('quiet'); if(S.view==='friends' && v!=='friends')window.echoHub?.close(); VIEWS.forEach((n) => { $('#v-' + n).hidden = n !== v; }); S.view = v; renderTabs(); syncTransport(); if (v === 'player') lyricLoop(); }
function renderTabs(){
  for(const b of document.querySelectorAll('#top [data-route]')){
    const on=b.dataset.route===S.section;
    b.classList.toggle('active',on);
    if(on)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
  }
}
$('#top').addEventListener('click',e=>{
  const b=e.target.closest('#collection button,[data-route=settings]');
  if(b)go(b.dataset.route);
});
function renderNav() {
  $('#nav').innerHTML = sections.map(([id,title]) => '<button class="pill glass" data-go="'+id+'">'+title+'</button>').join('');
}
function go(name) {
  if(name==='profile')return $('#avatar').click();
  if(name==='search')return openSearch();
  if(name==='player'&&!cur())name='wave';
  if(name==='player') rememberView(name); else S.backStack=[];
  S.section = name; S.navTok++;
  renderNav();
  ({ downloads:openDownloads, friends: () => { showView('friends'); window.dispatchEvent(new Event('echo-friends')); }, sources: openSources, player: () => showView('player'), wave: openWave, queue: () => openQueue(), history: openHistory, favorites: openFavorites, settings: openSettings, playlists: openPlaylists, local: openLocal }[name])();
}
function setTab(tab) { S.tab = tab; renderTabs(); go(tab === 'media' ? 'wave' : 'sources'); }

// ---------------------------------------------------------------- списки
const rowsEl = $('#rows');
const L = { items: [], provider: null, done: true, rendered: 0, opts: {}, busy: false };

const rowsHTML = (items, o, from = 0, to = items.length) => {
  let h = '';
  for (let i = from; i < to; i++) {
    const t = items[i];
    const isC = o.queueView ? i === S.index : isCur(t);
    const liked = isLiked(t);
    h += `<div class="row${isC ? ' cur' : ''}${!canPlay(t) ? ' na' : ''}" data-i="${i}"><div class="n">${i + 1}</div>${thumbHtml(t)}`
      + `<div class="tt"><b>${esc(t.title)}</b><span>${esc(t.artist)}${t.available === false && canPlay(t) ? ' · через SoundCloud' : ''}</span></div><div class="al">${esc(t.album)}</div>`
      + `<div class="du">${t.duration ? fmt(t.duration) : ''}</div><div class="ra">`
      + (downloadable(t)?`<button data-act="download" data-song="${esc(t.id)}" title="${downloadTitle(t.id)}" aria-label="${downloadTitle(t.id)}">${ic(saving.has(t.id)?'x':savedTracks.has(t.id)?'saved':'download')}</button>`:'')
      + `<button data-song="${esc(t.id)}" data-act="like" class="${liked ? 'on' : ''}" title="Нравится">${ic(liked ? 'heart-fill' : 'heart')}</button>`
      + (!o.queueView ? `<button data-act="queue" title="Играть следующим">${ic('plus')}</button>` : '')
      + ((o.queueView || o.localView) ? `<button data-act="remove" title="Убрать">${ic('x')}</button>` : '')
      + '</div></div>';
  }
  return h;
};

function renderMore() {
  const end = Math.min(L.items.length, L.rendered + 60);
  if (end > L.rendered) { rowsEl.insertAdjacentHTML('beforeend', rowsHTML(L.items, L.opts, L.rendered, end)); L.rendered = end; }
}
async function fetchMore() {
  try {
    const r = await L.provider.next();
    if (!r || !r.length) { L.done = true; return; }
    L.items.push(...r);
    if (L.provider.finished) L.done = true;
  } catch (e) { L.done = true; toast(errMsg(e)); }
}
async function fillList() {
  if (L.busy) return;
  L.busy = true;
  try {
    for (;;) {
      renderMore();
      if ($('#sentinel').getBoundingClientRect().top > window.innerHeight + 300) break;
      if (L.rendered < L.items.length) continue;
      if (L.done) break;
      await fetchMore();
    }
    if (!L.items.length && L.done && !rowsEl.children.length) rowsEl.innerHTML = `<div class="empty">${L.opts.empty || 'Здесь пока пусто'}</div>`;
  } finally { L.busy = false; }
}
$('#v-list').addEventListener('scroll', () => { if (S.view === 'list' && L.rendered < L.items.length + (L.done ? 0 : 1)) fillList(); }, { passive: true });

function openList(o) {
  showView('list');
  $('#albumHeading').hidden=true;$('#albumHeading').replaceChildren();
  $('#artistProfile').hidden=true;
  $('#artistProfile').replaceChildren();
  L.opts = o;
  L.items = o.queueView ? S.queue : (o.tracks || []).slice();
  L.provider = o.provider || null; L.done = !L.provider; L.rendered = 0;
  $('#lTitle').textContent = o.title;
  $('#lSub').textContent = o.sub || '';
  $('#lActions').innerHTML = (o.actions || []).map((a, i) => `<button class="glass pill${a.primary ? ' active' : ''}" data-ai="${i}">${a.icon ? ic(a.icon) : ''}${esc(a.label)}</button>`).join('');
  rowsEl.innerHTML = '';
  $('#v-list').scrollTop = 0;
  if (o.loading) { rowsEl.innerHTML = '<div class="empty">Загрузка…</div>'; L.done = true; L.items = []; return Promise.resolve(); }
  return fillList();
}
$('#lActions').addEventListener('click', (e) => {
  const b = e.target.closest('[data-ai]'); if (!b) return;
  const a = (L.opts.actions || [])[+b.dataset.ai]; if (a) a.fn();
});

function markCurrent() {
  if (S.view !== 'list') return;
  const q = !!L.opts.queueView;
  for (const row of rowsEl.children) {
    const i = +row.dataset.i; if (Number.isNaN(i)) continue;
    row.classList.toggle('cur', q ? i === S.index : !!L.items[i] && isCur(L.items[i]));
  }
}

function bindRows(el, getCtx) {
  el.addEventListener('click', (e) => {
    if (e.target.closest('[data-login]')) { doLogin().then((ok) => ok && go(S.section)); return; }
    const row = e.target.closest('.row'); if (!row) return;
    const { items, opts } = getCtx();
    const i = +row.dataset.i, t = items[i]; if (!t) return;
    const btn = e.target.closest('button[data-act]');
    if (!btn) { if (opts.queueView) { playIndex(i); return; } const ok = items.filter(canPlay); setQueue(ok, Math.max(0, ok.indexOf(t))); return; }
    const act = btn.dataset.act;
    if(act==='download')return downloadOne(t);
    if (act === 'like') toggleLike(t, btn);
    else if (act === 'queue') enqueue(t);
    else if (act === 'remove') {
      if (opts.queueView) {
        if (i === S.index) { toast('Нельзя убрать играющий трек'); return; }
        S.queue.splice(i, 1); if (i < S.index) S.index--;
        const st = $('#v-list').scrollTop, n = L.rendered;
        openQueue(n).then(() => { $('#v-list').scrollTop = st; });

      } else if (opts.localView) {
        api.local.remove(t.id).then((lib) => { S.local = lib; openLocal(); });
      }
    }
  });
}
bindRows(rowsEl, () => ({ items: L.items, opts: L.opts }));

function chunkProvider(refs, size = 100) {
  let pos = 0;
  return {
    async next() { if (pos >= refs.length) return null; const c = refs.slice(pos, pos + size); pos += size; return api.ym('tracksByIds', c); },
    get finished() { return pos >= refs.length; },
  };
}
async function playAll(shuffle) {
  if (!L.done) toast('Загружаю список…');
  while (!L.done) await fetchMore();
  let tr = L.items.filter(canPlay);
  if (!tr.length) { toast('Нет треков для воспроизведения'); return; }
  if (shuffle) tr = shuffleArr(tr);
  setQueue(tr, 0);
}
const playActions = () => [
  { label: 'Слушать', icon: 'play', primary: true, fn: () => playAll(false) },
  { label: 'Вперемешку', icon: 'shuffle', fn: () => playAll(true) },
];
const needLogin = (title, what) => openList({
  title, tracks: [], empty: `${what}<br><button class="glass pill active" data-login>${'Войти через Яндекс'}</button>`,
});

// ---- разделы
function openQueue(keep = 0) {
  return openList({
    queueView: true, title: 'Очередь', sub: `${S.queue.length} треков`, empty: 'Очередь пуста. Запустите «Орбиту» или откройте плейлист.',
    actions: S.queue.length > 1 ? [{ label: 'Очистить', icon: 'x', fn: () => { const c = cur(); S.queue = c ? [c] : []; S.index = c ? 0 : -1; P.back = []; openQueue(); } }] : [],
  }).then(() => {
    while ((L.rendered <= S.index + 10 || L.rendered < keep) && L.rendered < L.items.length) renderMore();
    if (!keep && S.index > 0) { const r = rowsEl.children[S.index]; if (r) r.scrollIntoView({ block: 'center' }); }
  });
}
function openHistory() {
  openList({
    title: 'История', sub: 'Последние прослушанные треки', tracks: S.history, empty: 'История пока пуста',
    actions: S.history.length ? [
      { label: 'Слушать', icon: 'play', primary: true, fn: () => playAll(false) },
      { label: 'Очистить', icon: 'x', fn: () => { S.history = []; save('echo.history', []); openHistory(); } },
    ] : [],
  });
}
async function openFavorites() {
  const mine=()=>openList({title:'Избранное',tracks:deviceLikes,actions:deviceLikes.length?playActions():[],empty:'Нажмите на сердце рядом с треком, чтобы добавить его сюда.'});
  if (!S.user) return mine();
  const tok = S.navTok;
  openList({ title: 'Избранное', loading: true });
  try {
    const refs = await api.ym('likedRefs');
    if (tok !== S.navTok) return;
    S.liked = new Set(refs.map((r) => r.split(':')[0])); updateLikeBtn();
    openList({ title: 'Избранное', sub: `Треков · ${refs.length+deviceLikes.length}`, tracks:deviceLikes, provider: chunkProvider(refs), actions: playActions(), empty: 'Вы пока ничего не лайкнули' });
  } catch (e) { if (tok === S.navTok) {mine();toast(errMsg(e))} }
}
function openLocal() {
  openList({
    localView: true, title: 'Локальные файлы', sub: `${S.local.length} треков · MP3, FLAC, WAV, OGG, OPUS, M4A, AAC`, tracks: S.local,
    empty: 'Здесь пока пусто. Добавьте файлы или целую папку с музыкой.',
    actions: [
      ...(S.local.length ? playActions() : []),
      { label: 'Файлы', icon: 'plus', fn: () => addLocal('files').then(() => openLocal()) },
      { label: 'Папка', icon: 'folder', fn: () => addLocal('folder').then(() => openLocal()) },
    ],
  });
}
async function addLocal(kind) {
  const before = new Set(S.local.map((t) => t.id));
  try {
    toast('Читаю теги…');
    const r = await (kind === 'folder' ? api.local.addFolder() : api.local.addFiles());
    S.local = r.tracks;
    if (r.added) toast(`Добавлено треков: ${r.added}`);
    return S.local.filter((t) => !before.has(t.id));
  } catch (e) { toast(errMsg(e)); return []; }
}

// ---- сетки (плейлисты, найденные исполнители и т.д.)
const cardHTML = (c) => `<button class="card${c.round ? ' round' : ''}" ${c.attrs}>${c.img ? `<img class="img" loading="lazy" decoding="async" src="${esc(c.img)}" alt="">` : `<div class="img">${ic(c.icon || 'music')}</div>`}<b>${esc(c.title)}</b><span>${esc(c.sub || '')}</span></button>`;
function mixArt(m) {
  const tracks=[...new Set((m.tracks||[]).slice(0,40).map(t=>t.cover||t.thumb).filter(Boolean))];
  const n=new TextEncoder().encode(m.title).reduce((s,b)=>(s*31+b)%6,0);
  const covers=m.cover?[m.cover]:tracks.length>=4?tracks.slice(0,4):[tracks[0]||'hub/mix'+n+'.jpg'];
  return '<div class="mixArt'+(covers.length===4?' tiles':'')+'" style="background-image:url(hub/mix'+n+'.jpg)">'+
    covers.map(u=>'<img loading="lazy" src="'+esc(u)+'" alt="">').join('')+'</div>';
}
document.addEventListener('error',e=>{if(e.target.matches?.('.mixArt img'))e.target.style.visibility='hidden'},true);
function mixTile(m,i,remote=false){
  const data=remote?'data-pl="'+esc(m.uid)+':'+esc(m.kind)+'" data-name="'+esc(m.title)+'"':'data-open="'+i+'"';
  return '<button class="card" '+data+'>'+mixArt(m)+'<b>'+esc(m.title)+'</b><span>Треков · '+(m.tracks?.length??m.count)+'</span></button>';
}
let cloudLists=[],cloudStatus='';
function drawAlbums(){
  const term=$('#filterMix').value.toLowerCase().trim();
  const tiles=(items,remote)=>items.map((m,i)=>m.title.toLowerCase().includes(term)?mixTile(m,i,remote):'').join('');
  const mine=tiles(mixes,false),other=tiles(cloudLists,true);
  $('#gSub').textContent='На устройстве · '+mixes.length;
  $('#grid').innerHTML=mine+(other?'<h4>Яндекс Музыка</h4>'+other:'')+
    (!other&&!mine&&!cloudStatus?'<div class="empty">'+(term?'Нет совпадений':'Создайте плейлист или перенесите музыку из другого сервиса.')+'</div>':'')+
    (cloudStatus?'<div class="empty">'+esc(cloudStatus)+'</div>':'')+
    (!S.user&&!api.browser?'<button class="pill glass" data-login>Войти через Яндекс</button>':'');
}
async function openPlaylists() {
  showView('grid');
  $('#v-grid').scrollTop=0;
  $('#filterMix').value='';
  cloudLists=[];cloudStatus=S.user?'Загрузка…':'';
  drawAlbums();
  if(!S.user)return;
  const tok=S.navTok;
  try{
    const result=await api.ym('playlists');
    if(tok!==S.navTok||S.view!=='grid')return;
    cloudLists=result;cloudStatus='';
  }catch(e){if(tok!==S.navTok)return;cloudStatus=errMsg(e)}
  drawAlbums();
}
$('#filterMix').oninput=drawAlbums;
$('#newMix').onclick=()=>window.editMix(-1);
$('#moveMix').onclick=()=>{go('sources');$('#mixInput').focus()};
function showMix(i){
  const m=mixes[i];if(!m)return;
  const actions=m.tracks.length?playActions():[];
  if(m.tracks.some(downloadable))actions.push({label:batch?'Остановить загрузку':'Скачать',fn:async()=>{
    const result=downloadMix(m);
    if(S.view==='list')showMix(i);
    await result;
    if(S.view==='list'&&L.opts.title===m.title)showMix(i);
  }});
  actions.push({label:'Изменить',fn:()=>window.editMix(i)});
  openList({title:m.title,tracks:m.tracks,sub:'Треков · '+m.tracks.length,actions,
    empty:'Откройте трек и нажмите «В плейлист» в меню плеера.'});
  albumHeading(m);
}
function albumHeading(m){
  $('#albumHeading').hidden=false;
  $('#albumHeading').innerHTML='<button class="pill glass" id="backAlbums">‹　Плейлисты</button>'+mixArt(m);
  $('#backAlbums').onclick=()=>go('playlists');
}
$('#grid').addEventListener('click',e=>{
  if(e.target.closest('[data-login]')){doLogin().then(ok=>ok&&go('playlists'));return}
  const tile=e.target.closest('.card');if(!tile)return;
  if(tile.dataset.open!=null)return showMix(+tile.dataset.open);
  const [uid,kind]=tile.dataset.pl.split(':');
  openPlaylist(uid,kind,tile.dataset.name,cloudLists.find(p=>p.uid+':'+p.kind===tile.dataset.pl));
});
async function openPlaylist(uid,kind,title,art) {
  const token=++S.navTok;
  openList({title,loading:true});
  try {
    const refs=await api.ym('playlistRefs',uid,kind);
    if(S.navTok!==token||S.view!=='list')return;
    openList({title,sub:'Треков · '+refs.length,provider:chunkProvider(refs),actions:playActions(),empty:'В плейлисте нет треков'});
    albumHeading(art||{title});
  }catch(e){if(token===S.navTok)openList({title,tracks:[],empty:esc(errMsg(e))})}
}

// ---- Орбита
const TYPE_RU = { activity: 'Занятие', mood: 'Настроение', genre: 'Жанр', epoch: 'Эпоха', local: 'Местное', personal: 'Для вас', author: 'Исполнители' };
const defaultStation = 'user:onyourwave';
const chosenStation = () => $('#stations').value || defaultStation;
let recommended = [], echoTracks = [];
async function refreshCatalog() {
  const base='https://echo-music-bart.roamingchime16.chatgpt.site';
  try {
    const response=await fetch(base+'/catalog',{signal:AbortSignal.timeout(8500)});
    if (!response.ok) return;
    echoTracks=(await response.json()).map(t=>({...t,album:'Echo',source:'echo',duration:0,available:true,cover:t.cover?base+'/media/'+t.cover:null}));
    if (S.view==='wave') drawPicks();
    if (api.browser&&S.view==='search'&&$('#q').value.trim())doSearch($('#q').value);
  } catch { /* Local music stays available offline. */ }
}
function shelf(tracks) {
  return '<div class="songShelf">'+tracks.map((t,i) =>
    '<button data-pick="'+i+'">'+thumbHtml(t)+'<b>'+esc(t.title)+'</b><span>'+esc(t.artist)+'</span></button>').join('')+'</div>';
}
function uniqueTracks(tracks){
  const found=new Set();
  return tracks.filter(t=>{
    if(!t||found.has(t.id)||!canPlay(t)||(t.source==='ym'&&!S.user&&!savedTracks.has(t.id)))return false;
    found.add(t.id);return true;
  });
}
function drawPicks() {
  const known=new Set(S.history.map(t=>t.id));
  const all=uniqueTracks([...recommended,...echoTracks,...savedTracks.values(),...deviceLikes,...mixes.flatMap(m=>m.tracks),...S.local,...samples]);
  const tracks=all.filter(t=>!known.has(t.id));
  if(tracks.length<5)tracks.push(...all.filter(t=>known.has(t.id)).slice(0,5-tracks.length));
  tracks.splice(18);
  $('#scrollPicks').hidden=tracks.length<=5;
  const box = $('#picks');
  box.innerHTML = tracks.length ? shelf(tracks) :
    '<button class="getPicks">'+ic('music')+(S.user ? 'Найти новую музыку' : 'Войти для персональных рекомендаций')+'</button>';
  box.onclick = async e => {
    const i = e.target.closest('[data-pick]')?.dataset.pick;
    if (i != null) setQueue(tracks,+i);
    if (!e.target.closest('.getPicks')) return;
    if (S.user) openSearch();
    else if (await doLogin() && S.view === 'wave') openWave();
  };
}
$('#scrollPicks').onclick=e=>{
  const rail=$('#picks .songShelf');
  if(rail&&e.target.closest('button'))rail.scrollBy({left:rail.clientWidth*(e.target===e.currentTarget.firstElementChild?-1:1),behavior:'smooth'});
};
async function openWave() {
  showView('wave');
  refreshCatalog();
  const nav = S.navTok;
  drawPicks();
  const select = $('#stations');
  select.innerHTML = '<option value="user:onyourwave">Для меня</option>';
  if (!S.user) {
    select.disabled=false;
    select.replaceChildren(new Option('Для меня',defaultStation),new Option('Релизы Echo','echo'),new Option('На устройстве','device'));
    select.value=load('echo.station',defaultStation);
    if(!select.value)select.value=defaultStation;
    syncTransport();return;
  }
  select.disabled = false;
  const stationList = S.stations || api.ym('stations').catch(() => []);
  const discovery = api.ym('waveTracks',defaultStation).catch(() => null);
  const [stations,data] = await Promise.all([stationList,discovery]);
  if (nav !== S.navTok || !S.user) return;
  S.stations = stations || [];
  const seed = S.history.find(t => t.source === 'ym');
  recommended = seed ? Discovery.rank(seed,data?.tracks || []) : data?.tracks || [];
  drawPicks();
  const groups = new Map();
  for (const station of S.stations) {
    if (station.id === defaultStation) continue;
    if (!groups.has(station.type)) {
      const list = document.createElement('optgroup');
      list.label = TYPE_RU[station.type] || station.type;
      groups.set(station.type,list);
      select.append(list);
    }
    groups.get(station.type).append(new Option(station.name,station.id));
  }
  select.value = load('echo.station',defaultStation);
  if (!select.value) select.value = defaultStation;
  syncTransport();
}
$('#stations').onchange = () => { save('echo.station',chosenStation()); syncTransport(); };
$('#waveGo').onclick = () => ['wave','device'].includes(S.mode) && cur() && S.wave.station === chosenStation() ? togglePlay() : startWave(chosenStation());

const orbit = $('#orbit');
for (let i=0;i<19;i++) {
  const ring = document.createElementNS('http://www.w3.org/2000/svg','ellipse');
  ring.setAttribute('cx','320'); ring.setAttribute('cy','160');
  ring.setAttribute('rx',String(235-i*3)); ring.setAttribute('ry',String(46+i*3));
  ring.style.setProperty('--i',i);
  orbit.append(ring);
}
// ---- поиск
const sr = { ym: [], local: [] };
const srEl = $('#results');
const srCtx = { ym: { items: sr.ym, opts: {} }, local: { items: sr.local, opts: {} } };
let queries = load('echo.queries',[]);
let smart = load('echo.smart',true);
$('#smart').setAttribute('aria-pressed',smart);
function remember() {
  const q = $('#q').value.trim();
  if (!q) return;
  queries = [q,...queries.filter(t => t.toLowerCase() !== q.toLowerCase())].slice(0,15);
  save('echo.queries',queries);
}
function drawHistory() {
  srEl.innerHTML = queries.length ? '<div class="historyHeader"><h4>Недавние запросы</h4><button id="clearQueries">Очистить</button></div>'+
    queries.map((q,i) => '<div class="queryRow"><button data-query="'+i+'">'+ic('history')+esc(q)+'</button><button aria-label="Удалить запрос" data-forget="'+i+'">'+ic('x')+'</button></div>').join('') :
    '<div class="firstTrack">'+ic('music')+'<h3>Найдите свой первый трек</h3><p>Введите название песни или имя артиста</p></div>';
}
srEl.addEventListener('click',e => {
  const b = e.target.closest('button');
  if (b?.dataset.query != null) {
    $('#q').value = queries[+b.dataset.query];
    doSearch($('#q').value);
  } else if (b?.dataset.forget != null || b?.id === 'clearQueries') {
    if (b.id === 'clearQueries') queries = [];
    else queries.splice(+b.dataset.forget,1);
    save('echo.queries',queries);
    drawHistory();
  } else if (e.target.closest('.row,.card,[data-pick]')) remember();
});
$('#q').onkeydown = e => { if (e.key === 'Enter') { clearTimeout(searchT); remember(); doSearch(e.target.value); } };
$('#smart').onclick = () => {
  smart = !smart; save('echo.smart',smart);
  $('#smart').setAttribute('aria-pressed',smart);
  doSearch($('#q').value);
};
async function suggest(seed,token) {
  const box = $('#suggest');
  if (!box || !seed || !smart) return;
  let matches = [];
  if (seed.source === 'ym') {
    matches = [...(await api.ym('similar',seed.id).catch(() => []) || [])];
    if (!matches.length && token === S.searchTok && /^\d+$/.test(seed.id)) {
      const response = await api.ym('waveTracks','track:'+seed.id).catch(() => null);
      matches = response?.tracks || [];
    }
  }
  if (token !== S.searchTok || !box.isConnected) return;
  const pool = [...S.local,...(api.browser?[...echoTracks,...samples]:[]),...mixes.flatMap(m => m.tracks)];
  matches.push(...pool.filter(t => (seed.genre && Discovery.family(t.genre) === Discovery.family(seed.genre)) || (seed.artist && t.artist === seed.artist)));
  const tracks = Discovery.rank(seed,matches).slice(0,10);
  if (!tracks.length) return;
  box.innerHTML = '<h4>Похожие на «'+esc(seed.title)+'»</h4>'+shelf(tracks);
  box.onclick = e => {
    const pick = e.target.closest('[data-pick]');
    if (pick) setQueue(tracks,+pick.dataset.pick);
  };
}

// Search and the expanded player can be opened from each other.
function rememberView(next){
  const at=S.backStack.indexOf(next);
  if(at!==-1)S.backStack.length=at;
  else if(S.section!==next)S.backStack.push(S.section);
}
function returnToView(){
  go(S.backStack.at(-1)||'wave');
}
function openSearch() {
  if (!$("#q").value.trim()) drawHistory();
  rememberView('search');
  S.section = 'search'; S.navTok++; renderNav(); showView('search');
  const q = $('#q'); q.focus(); q.select();
}
function closeSearch() { returnToView(); }
let searchT;
$('#q').addEventListener('input', (e) => { S.searchTok++; clearTimeout(searchT); searchT = setTimeout(() => doSearch(e.target.value), 350); });
async function doSearch(text) {
  const my = ++S.searchTok;
  text = text.trim();
  if (!text) { drawHistory(); return; }
  const lc = text.toLowerCase();
  sr.local = S.local.filter((t) => (t.title + ' ' + t.artist + ' ' + t.album).toLowerCase().includes(lc)).slice(0, 50);
  let res = null;
  if (S.user) {
    srEl.innerHTML = '<div class="empty">Поиск…</div>';
    try { res = await api.ym('search', text); } catch (e) { toast(errMsg(e)); }
  }
  if (my !== S.searchTok) return;
  const releases = uniqueTracks([...echoTracks,...savedTracks.values(),...deviceLikes,...samples]).filter(t=>t.source!=='local').filter(t=>(t.title+' @'+t.artist).toLowerCase().includes(lc));
  sr.ym = [...releases,...(res?.tracks||[])];
  srCtx.ym.items = sr.ym; srCtx.local.items = sr.local;
  let h = '<div id="suggest"></div>';
  if (res?.artists?.length) h += `<div class="section-title">Исполнители</div><div class="hscroll">${res.artists.slice(0, 12).map((a) => cardHTML({ img: a.cover, icon: 'user', round: true, title: a.name, attrs: `data-portrait="${esc(a.cover||'')}" data-artist="${esc(a.id)}" data-name="${esc(a.name)}"` })).join('')}</div>`;
  if (res?.albums?.length) h += `<div class="section-title">Альбомы</div><div class="hscroll">${res.albums.slice(0, 12).map((a) => cardHTML({ img: a.cover, title: a.title, sub: `${a.artist}${a.year ? ' · ' + a.year : ''}`, attrs: `data-album="${esc(a.id)}" data-name="${esc(a.title)}" data-sub="${esc(a.artist)}"` })).join('')}</div>`;
  if (res?.playlists?.length) h += `<div class="section-title">Плейлисты</div><div class="hscroll">${res.playlists.slice(0, 12).map((p) => cardHTML({ img: p.cover, title: p.title, sub: `${p.count} треков`, attrs: `data-pl="${esc(p.uid)}:${esc(p.kind)}" data-name="${esc(p.title)}"` })).join('')}</div>`;
  if (sr.ym.length) h += `<div class="section-title">Треки</div><div class="rows" id="sr-ym">${rowsHTML(sr.ym, {})}</div>`;
  if (sr.local.length) h += `<div class="section-title">Локальные файлы</div><div class="rows" id="sr-local">${rowsHTML(sr.local, {})}</div>`;
  if (!api.browser && !S.user && !releases.length && !sr.local.length) h += '<div class="empty">Войдите в Яндекс, чтобы искать по каталогу Яндекс Музыки.<br><button class="glass pill active" data-login>Войти через Яндекс</button></div>';
  else if (!sr.ym.length && !sr.local.length && !res?.artists?.length && !res?.albums?.length && !res?.playlists?.length) h = '<div class="empty">Ничего не найдено</div>';
  srEl.innerHTML = h;
  suggest(sr.ym[0] || sr.local[0],my);
  const a = $('#sr-ym'), b = $('#sr-local');
  if (a) a.addEventListener('click', rowsClickProxy('ym'));
  if (b) b.addEventListener('click', rowsClickProxy('local'));
}
// строки поиска используют тот же обработчик, что и обычные списки
function rowsClickProxy(k) { const h = rowsHandler(() => srCtx[k]); return h; }
function rowsHandler(getCtx) {
  return (e) => {
    const row = e.target.closest('.row'); if (!row) return;
    const { items } = getCtx();
    const i = +row.dataset.i, t = items[i]; if (!t) return;
    const btn = e.target.closest('button[data-act]');
    if (!btn) { const ok = items.filter(canPlay); setQueue(ok, Math.max(0, ok.indexOf(t))); return; }
    if(btn.dataset.act==='download')return downloadOne(t);
    if (btn.dataset.act === 'like') toggleLike(t, btn); else if (btn.dataset.act === 'queue') enqueue(t);
  };
}
srEl.addEventListener('click', async (e) => {
  if (e.target.closest('[data-login]')) { if (await doLogin()) doSearch($('#q').value); return; }
  const c = e.target.closest('.card'); if (!c) return;
  const d = c.dataset;
  try {
    if (d.artist) { await showArtist(d.name,d.artist,d.portrait); }
    else if (d.album) { openList({ title: d.name, loading: true }); const tr = await api.ym('albumTracks', d.album); openList({ title: d.name, sub: d.sub, tracks: tr, actions: playActions() }); }
    else if (d.pl) { const [uid, kind] = d.pl.split(':'); openPlaylist(uid, kind, d.name); }
  } catch (err) { toast(errMsg(err)); }
});

// ---- настройки
const KEYS = [
  ['Пробел', 'Пауза / играть'], ['← / →', 'Перемотка ±5 с (Shift: ±15 с)'], ['Ctrl + ← / →', 'Предыдущий / следующий трек'],
  ['N / P', 'Следующий / предыдущий'], ['↑ / ↓', 'Громкость (в списках — выбор строки)'], ['Enter', 'Играть выбранное'], ['M', 'Без звука'],
  ['S / R', 'Перемешать / повтор'], ['L', 'Нравится'], ['1 – 6', 'Разделы'], ['Ctrl + F  или  /', 'Поиск'], ['Esc', 'Назад'], ['F11', 'Полный экран'],
  ['Медиаклавиши', 'Работают и при свёрнутом окне'],
];
function openSettings() {
  showView('settings');
  if(api.browser)return api.showSettings();
  const sw = (k, title, small) => `<div class="set-row"><div>${title}<small>${small}</small></div><button class="switch${S.settings[k] ? ' on' : ''}" data-toggle="${k}"></button></div>`;
  const pads = [...(navigator.getGamepads ? navigator.getGamepads() : [])].filter(Boolean);
  $('#v-settings').innerHTML = `
    <h3 style="margin-bottom:1.6rem">Настройки</h3>
    <button class="pill glass" data-do="theme">Плеер и текст песен</button>
    <div class="set-group"><h4>Аккаунт</h4>
      <div class="set-row"><div>${S.user ? esc(S.user.name || S.user.login) : 'Не выполнен вход'}<small>${S.user ? esc(S.user.login || '') + (S.user.plus ? ' · Яндекс Плюс' : '') : 'Войдите, чтобы слушать Яндекс Музыку'}</small></div>
      <button class="glass pill" data-do="${S.user ? 'logout' : 'login'}">${S.user ? 'Выйти' : 'Войти через Яндекс'}</button></div></div>
    <div class="set-group"><h4>Звук</h4>
      <div class="set-row"><div>Качество потока<small>Для Яндекс Музыки</small></div>
      <div class="seg"><button data-q="high" class="${S.settings.quality === 'high' ? 'on' : ''}">Высокое</button><button data-q="low" class="${S.settings.quality === 'low' ? 'on' : ''}">Экономное</button></div></div></div>
    <div class="set-group"><h4>Внешний вид и ресурсы</h4>

      ${sw('scFallback', 'Недоступные в Яндексе треки — через SoundCloud', 'Трек ищется по названию и исполнителю; играют только полные версии')}
      </div>
    <div class="set-group"><h4>SoundCloud</h4>
      <div class="set-row"><div>client_id SoundCloud<small id="scState">${S.sc && S.sc.manual ? 'Задан вручную' : 'Не задан — попробую получить автоматически (неофициально)'}</small></div>
      <div class="actions"><input id="scId" class="search-input glass" style="width:17rem;padding:.6rem 1rem;font-size:1rem" placeholder="client_id" value="" autocomplete="off" spellcheck="false"><button class="glass pill" data-do="scsave">Сохранить</button></div></div></div>
    <div class="set-group"><h4>Локальная музыка</h4>
      <div class="set-row"><div>${S.local.length} треков в библиотеке<small>MP3, FLAC, WAV, OGG, OPUS, M4A, AAC</small></div>
      <div class="actions"><button class="glass pill" data-do="files">Файлы</button><button class="glass pill" data-do="folder">Папка</button></div></div></div>
    <div class="set-group"><h4>Геймпад</h4>
      <div class="set-row"><div>${pads.length ? 'Подключён: ' + esc(pads[0].id.slice(0, 40)) : 'Не обнаружен'}<small>A — пауза · B — назад · X — перемешать · Y — лайк · LB/RB — трек · крестовина — громкость и перемотка · Select — очередь · Start — Орбита</small></div></div></div>
    <div class="set-group"><h4>Горячие клавиши</h4><div class="keys">${KEYS.map(([k, d]) => `<kbd>${k}</kbd><span>${d}</span>`).join('')}</div></div>`;
}
$('#v-settings').addEventListener('click', async (e) => {
  const t = e.target.closest('button'); if (!t) return;
  if (t.dataset.do === 'theme') return $('#look').click();
  const st = $('#v-settings').scrollTop;
  if (t.dataset.toggle) { S.settings[t.dataset.toggle] = !S.settings[t.dataset.toggle]; saveSettings(); applySettings(); if (t.dataset.toggle === 'dynbg') { const c = cur(); if (c) setCover(c, P.token); } }
  else if (t.dataset.q) { S.settings.quality = t.dataset.q; saveSettings(); }
  else if (t.dataset.do === 'login') await doLogin();
  else if (t.dataset.do === 'logout') await doLogout();
  else if (t.dataset.do === 'scsave') { try { S.sc = await api.sc('setClientId', $('#scId').value); toast(S.sc.manual ? 'client_id сохранён' : 'client_id сброшен'); } catch (err) { toast(errMsg(err)); } }
  else if (t.dataset.do === 'files') await addLocal('files');
  else if (t.dataset.do === 'folder') await addLocal('folder');
  openSettings(); $('#v-settings').scrollTop = st;
});

// ---------------------------------------------------------------- события интерфейса
$('#btnPlay').addEventListener('click', togglePlay);
$('#btnNext').addEventListener('click', () => next(false));
$('#btnPrev').addEventListener('click', prev);
$('#btnShuffle').addEventListener('click', toggleShuffle);
$('#btnRepeat').addEventListener('click', toggleRepeat);
$('#btnMute').addEventListener('click', toggleMute);
$('#btnLike').addEventListener('click', () => { const t = cur(); if (t) toggleLike(t); });
$('#btnSearch').addEventListener('click', () => (S.section === 'search' ? closeSearch() : openSearch()));
document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
$('#nav').addEventListener('click', (e) => { const b = e.target.closest('[data-go]'); if (b) go(b.dataset.go); });
slider($('#seek'),
  (f) => { P.seekDrag = true; paint($('#seek'), f); $('#tCur').textContent = fmt(f * dur()); },
  (f) => { P.seekDrag = false; if (dur()) audio.currentTime = f * dur(); });
slider($('#vol'), (f) => setVolume(f));

// меню аккаунта
const menu = $('#menu');
$('#downloadTrack').onclick=()=>{menu.hidden=true;downloadOne(cur())};
$('#more').onclick = e => { e.stopPropagation(); menu.hidden = !menu.hidden; };
$('#friendsTab').onclick = () => go('friends');
$('#collapse').onclick = returnToView;
$('#openQueue').onclick = () => go('queue');
$('#shelf').onclick = e => {
  const section = e.target.closest('[data-section]')?.dataset.section;
  if (section) go(section);
};
document.addEventListener('click', e => { if (!menu.contains(e.target)) menu.hidden = true; });
// ---------------------------------------------------------------- горячие клавиши
let selIdx = -1;
function moveSel(d) {
  const rows = [...rowsEl.children].filter((r) => r.classList.contains('row'));
  if (!rows.length) return false;
  rows[selIdx] && rows[selIdx].classList.remove('sel');
  selIdx = Math.min(rows.length - 1, Math.max(0, selIdx + d));
  rows[selIdx].classList.add('sel');
  rows[selIdx].scrollIntoView({ block: 'nearest' });
  if (selIdx >= rows.length - 5) fillList();
  return true;
}
function activateSel() {
  const r = rowsEl.querySelector('.row.sel'); if (r) r.click();
}
const SECTION_KEYS = { 1: 'player', 2: 'wave', 3: 'queue', 4: 'history', 5: 'favorites', 6: 'settings' };

document.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]')) return;
  const typing = ['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName);
  if (e.key === 'Escape') {
    if(document.body.classList.contains('quiet')){document.body.classList.remove('quiet');return}
    if (!menu.hidden) { menu.hidden = true; return; }
    if (S.section==='search')closeSearch();else if(S.view==='player')$('#collapse').click();else go('wave');
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); openSearch(); return; }
  if (!api.browser && e.key === 'F11') { e.preventDefault(); api.toggleFullscreen(); return; }
  if (typing) return;
  const k = e.key.toLowerCase();
  if (k === '/') { e.preventDefault(); openSearch(); return; }
  if (e.code === 'Space') { e.preventDefault(); if (document.activeElement && document.activeElement.tagName === 'BUTTON') document.activeElement.blur(); togglePlay(); return; }
  if (e.key === 'ArrowRight') { e.preventDefault(); if (e.ctrlKey) next(false); else seekBy(e.shiftKey ? 15 : 5); return; }
  if (e.key === 'ArrowLeft') { e.preventDefault(); if (e.ctrlKey) prev(); else seekBy(e.shiftKey ? -15 : -5); return; }
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    e.preventDefault();
    const d = e.key === 'ArrowUp' ? -1 : 1;
    if (S.view === 'list' && moveSel(d)) return;
    setVolume(S.settings.volume - d * 0.05); return;
  }
  if (e.key === 'Enter') { activateSel(); return; }
  if (k === 'n') next(false); else if (k === 'p') prev();
  else if (k === 'm') toggleMute(); else if (k === 's') toggleShuffle(); else if (k === 'r') toggleRepeat();
  else if (k === 'l') { const t = cur(); if (t) toggleLike(t); }
  else if (SECTION_KEYS[k]) { S.tab = 'media'; renderTabs(); go(SECTION_KEYS[k]); }
});

// ---------------------------------------------------------------- геймпад (опрос только пока он подключён)
let padTimer = null; let padPrev = []; let padHeld = [];
function pollPad() {
  const pad = [...navigator.getGamepads()].find(Boolean);
  if (!pad) return;
  pad.buttons.forEach((b, i) => {
    const down = b.pressed, was = !!padPrev[i];
    padHeld[i] = down ? (padHeld[i] || 0) + 1 : 0;
    const edge = down && !was;
    const repeat = down && padHeld[i] > 5 && padHeld[i] % 2 === 0;
    if (edge) padPress(i);
    else if (repeat && i >= 12 && i <= 15) padPress(i);
    padPrev[i] = down;
  });
}
function padPress(i) {
  const list = S.view === 'list';
  switch (i) {
    case 0: if (list && rowsEl.querySelector('.row.sel')) activateSel(); else togglePlay(); break; // A
    case 1: S.tab = 'media'; renderTabs(); go('player'); break;                                   // B
    case 2: toggleShuffle(); break;                                                               // X
    case 3: { const t = cur(); if (t) toggleLike(t); break; }                // Y
    case 4: prev(); break;                                                                        // LB
    case 5: next(false); break;                                                                   // RB
    case 6: setVolume(S.settings.volume - 0.05); break;                                           // LT
    case 7: setVolume(S.settings.volume + 0.05); break;                                           // RT
    case 8: S.tab = 'media'; renderTabs(); go('queue'); break;                                    // Select
    case 9: startWave(); break;                                                                   // Start
    case 10: toggleMute(); break;                                                                 // L-stick
    case 12: if (!(list && moveSel(-1))) setVolume(S.settings.volume + 0.05); break;              // вверх
    case 13: if (!(list && moveSel(1))) setVolume(S.settings.volume - 0.05); break;               // вниз
    case 14: seekBy(-10); break;                                                                  // влево
    case 15: seekBy(10); break;                                                                   // вправо
    default: break;
  }
}
window.addEventListener('gamepadconnected', (e) => {
  toast('Геймпад подключён: ' + e.gamepad.id.slice(0, 36));
  if (!padTimer) padTimer = setInterval(pollPad, 90);
});
window.addEventListener('gamepaddisconnected', () => {
  if (![...navigator.getGamepads()].some(Boolean)) { clearInterval(padTimer); padTimer = null; padPrev = []; padHeld = []; }
});

// ---------------------------------------------------------------- системные медиа-клавиши
if ('mediaSession' in navigator) {
  const ms = navigator.mediaSession;
  const h = (a, f) => { try { ms.setActionHandler(a, f); } catch { /* не поддерживается */ } };
  h('play', () => audio.play()); h('pause', () => audio.pause());
  h('previoustrack', prev); h('nexttrack', () => next(false));
  h('seekbackward', () => seekBy(-10)); h('seekforward', () => seekBy(10));
  h('seekto', (d) => { audio.currentTime = d.seekTime; });
}

// Общие кнопки волны и мини-плеера
function syncTransport() {
  const t = cur(), wave = !!t && ['wave','device'].includes(S.mode), playing = !audio.paused;
  document.body.classList.toggle('playing', playing);
  document.body.classList.toggle('home', S.view === 'wave');
  document.body.classList.toggle('nowPlaying', S.view === 'player');
  $('#orbitNext').disabled=$('#orbitBack').disabled=false;
  $('#waveGo').innerHTML = ic(wave && playing && S.wave.station === chosenStation() ? 'pause' : 'play');
  $('#mini').hidden = !t || S.view === 'player';
  $('#miniPlay').innerHTML = ic(playing ? 'pause' : 'play');
  if (t) $('#miniTrack').innerHTML = thumbHtml(t) + '<span>' + esc(t.title) + ' · ' + esc(t.artist) + '</span>';
}
for (const event of ['playing','pause','ended']) onMain(event, syncTransport);
$('#miniTrack').onclick = () => { S.tab = 'media'; renderTabs(); go('player'); };
$('#miniPlay').onclick = togglePlay;
$('#miniLike').onclick=()=>toggleLike(cur());
$('#miniQueue').onclick=()=>go('queue');
$('#miniMute').onclick=toggleMute;
$('#miniVolume').oninput=e=>setVolume(+e.target.value);
$('#miniPrev').onclick = prev;
$('#miniNext').onclick = () => next(false);
let sleepTimeout;
$('#sleep').onchange = e => {
  clearTimeout(sleepTimeout);
  const minutes = Number(e.target.value);
  if (minutes) sleepTimeout = setTimeout(() => {
    audio.pause();
    $('#sleep').value = '0';
  }, minutes * 60000);
  toast(minutes ? 'Пауза через ' + minutes + ' мин' : 'Таймер выключен');
};

let lyricsOpen = false, lyrics = [], activeLine = -1, lyricJob;
let lyricFrame, lyricShift=0;
function adjustLyrics(value,persist=true){
  const id=cur()?.id;
  lyricShift=Math.min(15000,Math.max(-15000,Number(value)||0));
  if(persist&&id){
    const saved=load('echo.lyricShift',{});
    if(lyricShift)saved[id]=lyricShift;else delete saved[id];
    save('echo.lyricShift',saved);
  }
  $('#shift').textContent=lyricShift?(lyricShift>0?'+':'')+(lyricShift/1000).toFixed(2).replace('.',',')+' с':'0 с';
  if(cleanMode)cleanController?.shift(lyricShift/1000);
  lyricPosition();
}
$('#earlier').onclick=()=>adjustLyrics(lyricShift+250);
$('#later').onclick=()=>adjustLyrics(lyricShift-250);
$('#shift').onclick=()=>adjustLyrics(0);
$('#genius').onclick=()=>{
  const t=cur();if(t)api.genius([t.artist,t.title].filter(Boolean).join(' '));
};
function lyricLoop() {
  cancelAnimationFrame(lyricFrame);
  lyricPosition();
  if (lyricsOpen && S.view === 'player' && !audio.paused) lyricFrame = requestAnimationFrame(lyricLoop);
}
function lyricPosition() {
  if (!lyricsOpen || !lyrics.length || S.view !== 'player') return;
  const clock=audio.currentTime+lyricShift/1000;
  const index = lyrics.findLastIndex(line => line.time <= clock);
  const box = $('#lyrics');
  const line = box.children[index];
  if (index !== activeLine) {
    box.children[activeLine]?.classList.remove('active');
    box.querySelector('.lit')?.classList.remove('lit');
    activeLine = index;
    if(!line){box.scrollTop=0;return}
    line.classList.add('active');
    box.scrollTo({top:line.offsetTop-(box.clientHeight-line.offsetHeight)/2,
      behavior:document.body.classList.contains('still')||audio.seeking||audio.playbackRate>1.25?'instant':'smooth'});
  }
  if (!line) return;
  const word = audio.paused ? -1 : lyrics[index].tokens.findLastIndex(w => w.time <= clock);
  const next = line.children[word];
  const prev = line.querySelector('.lit');
  if (prev !== next) {
    prev?.classList.remove('lit');
    next?.classList.add('lit');
  }
}
onMain('playing',lyricLoop);
onMain('pause',lyricPosition);
onMain('seeking',lyricPosition);
onMain('seeked',lyricPosition);
async function loadLyrics() {
  const t = cur(), box = $('#lyrics');
  lyricJob?.abort();
  const job = lyricJob = new AbortController();
  lyrics = []; activeLine = -1;
  $('#timing').hidden=true;
  $('#genius').hidden=!t;
  box.textContent=t?'Ищу текст…':'Выберите трек';
  box.scrollTop=0;
  if(!t)return;
  adjustLyrics(load('echo.lyricShift',{})[t.id],false);
  try {
    const json=await SongInfo.lookup(t,t.duration||(!audio.paused?audio.duration:0),job.signal);
    if(job.signal.aborted||cur()!==t)return;
    if(!json){box.textContent='Текст не найден. Попробуйте поиск на Genius.';return}
    lyrics = parseLrc(json.syncedLyrics || '');
    if (!lyrics.length) { box.textContent = json.plainLyrics || 'Для этого трека нет текста'; return; }
    $('#timing').hidden=false;
    box.innerHTML = lyrics.map((l,i) => {
      const end = lyrics[i+1]?.time ?? (dur() > l.time ? dur() : l.time+5);
      // Avoid stretching a short line over an instrumental break.
      const limit=Math.max(2.5,l.words.trim().split(/\s+/).length*.65);
      l.tokens=Discovery.timedWords(l.words,l.time,Math.min(end,l.time+limit),l.offset);
      const tokens = l.tokens.map(w => '<span>'+esc(w.text)+'</span>').join(' ');
      return '<button data-line="'+i+'">'+tokens+'</button>';
    }).join('');
    lyricLoop();
  } catch { if (!job.signal.aborted) box.textContent = 'Не удалось загрузить текст'; }
}
$('#lyrics').onclick = e => {
  const line = e.target.closest('[data-line]');
  if (line && isFinite(audio.duration)) audio.currentTime=Math.max(0,Math.min(audio.duration,lyrics[+line.dataset.line].time-lyricShift/1000));
};
$('#lyricsToggle').onclick = () => {
  lyricsOpen = !lyricsOpen;
  $('#v-player').classList.toggle('reading', lyricsOpen);
  $('#lyricsPanel').hidden = !lyricsOpen;
  $('#lyricsToggle').textContent = lyricsOpen ? 'Скрыть текст' : 'Текст';
  if (lyricsOpen) loadLyrics(); else lyricJob?.abort();
};
onMain('timeupdate', () => {
  $('#mini').style.setProperty('--progress', (dur() ? 100 * audio.currentTime / dur() : 0) + '%');
  lyricPosition();
});

// Источники и перенос
const mixes = load('echo.mixes', []);
let importJob;
function renderMixes() {
  $('#mixes').innerHTML=mixes.slice(0,6).map((mix,i)=>mixTile(mix,i)).join('')||'<p class=emptyMix>Добавляйте песни через меню плеера или перенесите готовый плейлист.</p>';
  $('#allMixes').textContent='Все плейлисты · '+mixes.length;
}
function openSources() {
  showView('sources');
  const links=[['favorites','Избранное',1],['playlists','Плейлисты',3],['downloads','Загрузки',2],['local','Мои файлы',0]];
  $('#libraryTiles').innerHTML=links.map(([key,title,n])=>'<button data-library="'+key+'"><img src="hub/mix'+n+'.jpg" alt=""><b>'+title+'</b></button>').join('');
  $('#libraryTiles').onclick=e=>{const b=e.target.closest('button');if(b)go(b.dataset.library)};
  $('#ymLogin').textContent = S.user ? 'Выйти · ' + S.user.name : 'Войти через Яндекс';
  renderMixes();
}

$('#myFiles').onclick = () => go('local');
$('#ymLogin').onclick = async () => {
  if (S.user) await doLogout(); else await doLogin();
  if (S.view === 'sources') openSources();
};
function refreshImport() {
  const lists=spotifyLists($('#mixInput').value);
  const pick=$('#pickMix');
  pick.replaceChildren(...lists.map((m,i)=>new Option(m.title+' · '+m.songs.length,i)));
  pick.hidden=lists.length<2;
  pick.onchange=()=>{if(lists[pick.value])$('#mixName').value=lists[pick.value].title};
  pick.onchange();
}
$('#mixInput').oninput=refreshImport;
$('#mixFile').onchange = async e => {
  const file = e.target.files[0];
  if (!file) return;
  if (file.size > 2000000) return toast('Файл больше 2 МБ');
  $('#mixInput').value = await file.text();
  refreshImport();
  $('#mixName').value ||= file.name.replace(/\.[^.]+$/, '');
};
$('#cancel').onclick = () => importJob?.abort();
$('#importer').onsubmit = async e => {
  e.preventDefault();
  if(api.browser)return api.importLibrary();
  if (importJob || (!S.user && !(await doLogin()))) return;
  const progress = $('#progress');
  const job = importJob = new AbortController();
  const title = $('#mixName').value.trim() || 'Подборка ' + (mixes.length+1);
  $('#transfer').disabled = true;
  $('#cancel').hidden = false;
  progress.textContent = 'Читаю плейлист…';
  try {
    const [tracks, total] = await importTracks($('#mixInput').value.trim(), api.ym,
      (i,n) => { progress.textContent = 'Ищу треки · ' + i + ' из ' + n; }, job.signal,+$('#pickMix').value);
    job.signal.throwIfAborted();
    if (!tracks.length) throw new Error('Совпадений нет');
    const mix = {title, tracks};
    localStorage.setItem('echo.mixes', JSON.stringify([mix, ...mixes]));
    mixes.unshift(mix);
    progress.textContent = 'Перенесено ' + tracks.length + ' из ' + total;
    $('#importer').reset();refreshImport();
    renderMixes();
  } catch (error) { progress.textContent = job.signal.aborted ? 'Отменено' : errMsg(error); }
  finally { importJob = null; $('#transfer').disabled = false; $('#cancel').hidden = true; }
};
$('#mixes').onclick=e=>{
  const target=e.target.closest('[data-open]');
  if(target)showMix(+target.dataset.open);
};
$('#allMixes').onclick=()=>go('playlists');

// ---------------------------------------------------------------- старт
(async function init() {
  localStorage.removeItem('echo.server');
  const plat = { win32: 'win', darwin: 'darwin', linux: 'linux' }[api.platform] || 'linux';
  document.body.classList.add('plat-' + plat);
  applySettings(); updateModeButtons(); renderTabs();
  if($('#cleanToggle')){ $('#cleanToggle').hidden=!!api.browser;$('#cleanToggle').onclick=toggleCleanMode; }
  go('wave');readDownloads();
  try { S.sc = await api.sc('status'); } catch { S.sc = null; }
  try { S.local = await api.local.list(); if (S.view === 'wave') drawPicks(); } catch { S.local = []; }
  const initial=P.token;
  try { const st = await api.auth.status(); if(initial!==P.token)return; setUser(st); if (st.loggedIn) { loadLiked(); if (S.view === 'wave') openWave(); } } catch { setUser(null); }
})();

async function showArtist(name,id,portrait){
  const token=++S.navTok;
  openList({title:name,loading:true});
  const matches=t=>SongInfo.byArtist(t,{name,id});
  const known=[...S.queue,...S.history,...S.local].filter(matches);
  let songs=[];
  if(id&&S.user){
    try{songs=(await api.ym('artistTracks',id)).filter(matches)}catch(e){toast(errMsg(e))}
  }
  if(S.navTok!==token||S.view!=='list')return;
  const ranked=songs.length>0;
  if(!ranked)songs=[...new Map(known.map(t=>[t.id,t])).values()];
  openList({title:ranked?'Популярное':'Треки',tracks:songs,actions:songs.length?playActions():[]});
  const hero=$('#artistProfile');
  const art=portrait||songs.find(t=>t.cover)?.cover;
  hero.hidden=false;
  hero.innerHTML='<div class="portrait">'+(portrait?'<img alt="" src="'+esc(portrait)+'">':ic('user'))+'<div><small>Артист</small><h1>'+esc(name)+'</h1></div></div>';
  if(art)hero.querySelector('.portrait').style.backgroundImage='linear-gradient(90deg,#101012fa,#121214aa),url("'+art.replace(/["\\]/g,'')+'")';
  const albums=new Set();
  const recent=songs.filter(t=>t.year).sort((a,b)=>b.year-a.year).filter(t=>{
    const key=t.albumId||t.album||t.title;
    if(albums.has(key))return false;
    albums.add(key);return true;
  }).slice(0,8);
  if(recent.length){
    hero.insertAdjacentHTML('beforeend','<h3>Последние релизы</h3>'+shelf(recent));
    hero.querySelector('.songShelf').onclick=e=>{
      const i=e.target.closest('button')?.dataset.pick;
      if(i!=null)setQueue(recent,+i);
    };
  }
}
const artistDialog=$('#performers');
artistDialog.querySelector('header button').onclick=()=>artistDialog.close();
$('#tTitle').onclick=async()=>{
  const t=cur();if(!t?.artist)return;
  if(t.source==='echo')return window.openEchoArtist(t.artist);
  if(!t.credits?.length&&t.source==='ym'&&S.user){
    try{
      const detail=(await api.ym('tracksByIds',[t.id])).find(a=>a.id===t.id);
      if(detail?.credits?.length)t.credits=detail.credits;
    }catch{/* Older saved tracks still have their display credits. */}
    if(t!==cur()||S.view!=='player')return;
  }
  const credits=SongInfo.credits(t);
  const open=async a=>{
    if(artistDialog.open)artistDialog.close();
    let {name,id,portrait}=a;
    if(!id&&t.source==='ym'&&S.user){
      try{
        const results=(await api.ym('search',name)).artists.filter(v=>v.name.toLowerCase()===name.toLowerCase());
        if(results.length===1){id=results[0].id;portrait=results[0].cover}
      }catch{}
      if(t!==cur()||S.view!=='player')return;
    }
    return showArtist(name,id,portrait);
  };
  if(credits.length===1)return open(credits[0]);
  const list=artistDialog.querySelector('div');
  list.replaceChildren(...credits.map(a=>{
    const button=document.createElement('button');
    button.innerHTML=(a.portrait?'<img alt="" src="'+esc(a.portrait)+'">':ic('user'))+'<span>'+esc(a.name)+'</span>';
    button.onclick=()=>open(a);
    return button;
  }));
  if(credits.length&&!artistDialog.open)artistDialog.showModal();
};
$('#tTitle').onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();e.stopPropagation();$('#tTitle').click()}};
