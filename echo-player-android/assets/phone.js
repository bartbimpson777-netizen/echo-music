'use strict';
const $=q=>document.querySelector(q);
const cmd=(type,body={})=>EchoAndroid.send(type,JSON.stringify(body));
const esc=x=>String(x??'').replace(/[<>"'&]/g,s=>'&#'+s.charCodeAt(0)+';');
const get=(key,alt=[])=>{try{return JSON.parse(localStorage.getItem(key))??alt}catch{return alt}};
const put=(key,x)=>localStorage.setItem(key,JSON.stringify(x));
const api='https://echo-music-bart.roamingchime16.chatgpt.site';
const icons={
 home:'M3 10 12 3 21 10V21H15V14H9V21H3Z',search:'M18 10.5A7.5 7.5 0 1 1 3 10.5A7.5 7.5 0 1 1 18 10.5M16 16L22 22',
 library:'M9 17V5L21 3V15M9 9L21 7M9 18A3.5 3 0 1 1 2 18A3.5 3 0 1 1 9 18M21 16A3.5 3 0 1 1 14 16A3.5 3 0 1 1 21 16',
 profile:'M16 7A4 4 0 1 1 8 7A4 4 0 1 1 16 7M4 21C4 12 20 12 20 21Z',
 friends:'M12 8A4 4 0 1 1 4 8A4 4 0 1 1 12 8M1 21C1 13 15 13 15 21M16 4C21 4 21 12 16 12M18 15Q23 16 23 21',
 likes:'M12 21C-8 9 6 -2 12 6C18 -2 32 9 12 21Z',
 mixes:'M3 7H21V21H3ZM6 3H18',saved:'M12 3V15M6 9L12 15 18 9M3 16V21H21V16',
 catalog:'M22 12A10 10 0 1 1 2 12A10 10 0 1 1 22 12M15 12A3 3 0 1 1 9 12A3 3 0 1 1 15 12',
 next:'M5 5 16 12 5 19ZM18 5V19',prev:'M19 5 8 12 19 19ZM6 5V19',
 play:'M6 4 19 12 6 20Z',pause:'M6 5H10V19H6ZM14 5H18V19H14Z',
 more:'M5 12h.2M12 12h.2M19 12h.2',collapse:'M4 8 12 16 20 8',back:'M15 4 7 12 15 20',
 repeat:'M17 2 21 6 17 10M21 6H8Q3 6 3 12M7 22 3 18 7 14M3 18H16Q21 18 21 12',
 shuffle:'M3 6H6C12 6 12 18 18 18H22M18 14 22 18 18 22M3 18Q8 18 9 15M14 9Q16 6 19 6H22M18 2 22 6 18 10',add:'M12 4V20M4 12H20'
};
function icon(k,filled=false){return '<svg viewBox="0 0 24 24" aria-hidden="true" fill="'+(filled||['play','pause','next','prev'].includes(k)?'currentColor':'none')+'" stroke="currentColor" stroke-width="'+(k==='more'?3.5:1.85)+'" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[k]+'"/></svg>'}
const names={prev:'Предыдущий',next:'Следующий',toggle:'Пауза или воспроизведение',repeat:'Повтор',back:'Назад',collapse:'Свернуть',more:'Меню',shuffle:'Перемешать',likes:'Избранное'};
const label=(el,k)=>{el.innerHTML=icon(k);el.setAttribute('aria-label',names[k]||'Профиль')};
const demos=['Орбита','Север','По ночам'].map((title,i)=>({id:'demo:'+i,title,artist:'Echo',cover:'hub/mix'+i+'.jpg'}));
const isEcho=t=>/^echo:[a-f0-9]{64}$/.test(t?.id);
const isYM=t=>/^\d{1,20}$/.test(t?.id);
const image=t=>{
 const x=t?.cover||'';
 if(/^[a-f0-9]{64}$/.test(x))return api+'/media/'+x;
 if(/^hub\/mix[0-5]\.jpg$/.test(x)||/^https:\/\/avatars\.(mds\.)?yandex\.net\//.test(x))return x;
 return 'hub/mix'+([...(t?.title||'')].reduce((a,c)=>a+c.charCodeAt(0),0)%6)+'.jpg';
};
const meta=t=>'<b class="trackname">'+esc(t.title)+'</b><small class="artist">'+esc(t.artist)+'</small>';
let page='home',current=null,active=false,sharing=get('broadcast',false),session='',ym=false,queue=get('queue'),loop=false;
let saved=[],local=[],likes=get('likes'),mixes=get('mixes'),catalog=get('catalog'),wave=[],rows=[],listIndex=-1;
let search='',searchResults=[],timer,toastTimer,drag=false,lyricsRequest,playError='';
const loading=new Set(),hub=$('#echoHub'),sheet=$('#sheet');
const available=()=>[...wave,...catalog,...local,...demos];
const unique=ts=>[...new Map(ts.map(t=>[t.id,t])).values()];
function toast(message){$('#toast').textContent=message;$('#toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').hidden=true,3200)}
function start(tracks,index=0){
 if(!tracks[index])return;
 if(isYM(tracks[index])&&!ym)return options('Яндекс Музыка',[['Войти',()=>cmd('login')]]);
 queue=tracks.slice();put('queue',queue);cmd('queue',{tracks:queue,index});
}
function controls(el,items){
 el.replaceChildren();
 for(const [text,fn,key] of items){
  const button=document.createElement('button');button.className='option';
  button.innerHTML=(key?icon(key):'')+esc(text);
  button.onclick=()=>{if(sheet.open)sheet.close();fn()};el.append(button);
 }
}
function options(title,items){
 const head=document.createElement('h2');head.textContent=title;
 controls(sheet,[...items,['Закрыть',()=>{}]]);sheet.prepend(head);sheet.showModal();
}
function liked(t){return likes.some(x=>x.id===t.id)}
function favorite(t){
 likes=liked(t)?likes.filter(x=>x.id!==t.id):[t,...likes];put('likes',likes);updateLike();
 if(page==='likes')render(likes);
}
function updateLike(){
 if(!current)return;
 $('#like').innerHTML=icon('likes',liked(current));$('#like').classList.toggle('selected',liked(current));
}
function makeList(track){
 controls(sheet,[['Создать',()=>{
  const title=input.value.trim();if(!title)return;
  mixes.unshift({title,tracks:track?[track]:[]});put('mixes',mixes);go('mixes');
 }],['Отмена',()=>{}]]);
 const input=document.createElement('input');input.placeholder='Название плейлиста';input.maxLength=80;
 sheet.prepend(input);sheet.showModal();input.focus();
}
function add(t){
 options('Добавить в плейлист',[['Новый плейлист',()=>makeList(t),'add'],...mixes.map(m=>[m.title,()=>{
  m.tracks=unique([...m.tracks,t]);put('mixes',mixes);toast('Добавлено в «'+m.title+'»');
 }])]);
}
function menu(t){
 const list=[[liked(t)?'Убрать из избранного':'В избранное',()=>favorite(t),'likes'],['В плейлист',()=>add(t),'mixes']];
 if(isEcho(t)){
  if(saved.some(x=>x.id===t.id))list.push(['Удалить из загрузок',()=>cmd('remove',{value:t.id})]);
  else list.push([loading.has(t.id)?'Скачивается…':'Скачать',()=>{if(!loading.has(t.id)){loading.add(t.id);cmd('save',{track:t});toast('Загрузка началась')}},'saved']);
  if(/^[a-z][a-z0-9_]{2,23}$/.test(t.artist))list.push(['Страница артиста',()=>go('person:'+t.artist),'profile']);
 }
 if(page==='local')list.push(['Убрать из библиотеки',()=>cmd('remove',{value:t.id})]);
 if(page==='mix')list.push(['Убрать из плейлиста',()=>{
  const m=mixes[listIndex];m.tracks=m.tracks.filter(x=>x.id!==t.id);put('mixes',mixes);render(m.tracks);
 }]);
 options(t.title,list);
}
function render(tracks,empty='Здесь пока нет треков'){
 rows=tracks;
 $('#results').innerHTML=tracks.length?tracks.map((t,i)=>'<div class="row '+(current?.id===t.id?'active':'')+'"><button data-index="'+i+'"><img loading="lazy" src="'+esc(image(t))+'" alt=""><span>'+meta(t)+'</span></button><button data-options="'+i+'" aria-label="Меню">'+icon('more')+'</button></div>').join(''):'<p>'+esc(empty)+'</p>';
}
$('#results').onclick=e=>{
 const b=e.target.closest('button');if(!b)return;
 if('index' in b.dataset)start(rows,+b.dataset.index);else menu(rows[+b.dataset.options]);
};
function home(){
 const list=unique(available()).slice(0,14);
 $('#picks').innerHTML=list.map((t,i)=>'<button data-track="'+i+'"><img src="'+esc(image(t))+'" alt="">'+meta(t)+'</button>').join('');
 $('#picks').onclick=e=>{const b=e.target.closest('button');if(b)start(list,+b.dataset.track)};
 $('#mood').textContent=wave.length?'Яндекс Музыка · Для вас':'Моя подборка';
}
const pages={library:'Музыка',search:'Поиск',saved:'Загрузки',local:'На устройстве',likes:'Избранное',mixes:'Плейлисты',catalog:'Релизы Echo',queue:'Очередь',settings:'Настройки'};
function go(key){
 $('#full').hidden=true;echoHub.close();page=key;
 $('#home').hidden=key!=='home';$('#browse').hidden=!(pages[key]||key==='mix');
 hub.hidden=!$('#browse').hidden||key==='home';
 $('#pages').scrollTop=0;
 document.querySelectorAll('nav button').forEach(b=>b.classList.toggle('on',b.dataset.page===key));
 if(key==='home')return home();
 if(!hub.hidden){echoHub.open(key,session,isEcho(current)||isYM(current)?current:null,sharing);return;}
 $('.title h1').textContent=key==='mix'?mixes[listIndex].title:pages[key];
 const actions=$('#actions');actions.replaceChildren();$('#results').replaceChildren();
 switch(key){
  case 'search':{
   const input=document.createElement('input');input.type='search';input.placeholder='Трек или артист';input.value=search;actions.append(input);
   input.oninput=()=>{
    search=input.value.trim();searchResults=[];clearTimeout(timer);find();
    if(search&&ym)timer=setTimeout(()=>cmd('search',{value:search}),450);
   };
   input.oninput();input.focus();break;
  }
  case 'library':controls(actions,[...['likes','mixes','saved','catalog'].map(x=>[pages[x],()=>go(x),x]),['На устройстве',()=>go('local'),'library'],['Добавить файлы',()=>{go('local');cmd('files')},'add'],[ym?'Яндекс Музыка · Выйти':'Войти в Яндекс Музыку',()=>cmd(ym?'logout':'login'),'profile']]);break;
  case 'mixes':controls(actions,[['Новый плейлист',()=>makeList(null),'add'],...mixes.map((m,i)=>[m.title+' · '+m.tracks.length,()=>{listIndex=i;go('mix')},'mixes'])]);break;
  case 'mix':render(mixes[listIndex].tracks,'Откройте меню трека и выберите «В плейлист».');break;
  case 'queue':render(queue);break;
  case 'catalog':render(catalog,'Нет связи с каталогом');break;
  case 'likes':render(likes,'Нажмите на сердце в плеере, чтобы добавить трек.');break;
  case 'saved':render(saved,'Нажмите «Скачать» в меню релиза Echo.');break;
  case 'local':controls(actions,[['Выбрать аудиофайлы',()=>cmd('files'),'add']]);render(local,'Выберите музыку на телефоне.');break;
  case 'settings':controls(actions,[[ym?'Выйти из Яндекс Музыки':'Подключить Яндекс Музыку',()=>cmd(ym?'logout':'login')],['Музыкальные сервисы',()=>go('services')],['Загрузки',()=>go('saved')],['Цвет плеера',()=>options('Акцент',['#ff997b','#78d7cb','#d0b1ff','#ffdb62','#ffffff'].map((hex,i)=>[['Коралл','Мята','Сирень','Лимон','Белый'][i],()=>{put('accent',hex);document.documentElement.style.setProperty('--accent',hex)}]))]]);break;
 }
}
function find(){
 if(!search)return render([],'Найдите свой первый трек');
 const q=search.toLowerCase();
 render(unique([...available(),...saved,...likes].filter(t=>(t.title+' '+t.artist).toLowerCase().includes(q)).concat(searchResults)),'Совпадений пока нет');
}
function clock(ms){const n=Math.max(0,Math.floor(ms/1000));return Math.floor(n/60)+':'+String(n%60).padStart(2,'0')}
function presence(){
 if(!session||!sharing)return;
 const song=active&&(isEcho(current)||isYM(current))?current:null;
 fetch(api+'/presence',{method:'POST',headers:{'X-Echo-Session':session},body:JSON.stringify({song})}).catch(()=>{});
}
function state(s){
 if(s.error&&s.error!==playError)toast(s.error);
 playError=s.error;$('#mini').hidden=!s.track;
 if(!s.track){current=null;$('#full').hidden=true;return;}
 const changed=current?.id!==s.track.id,update=changed||active!==s.active;
 active=s.active;current=s.track;loop=s.repeat;
 if(changed){
  $('#now img').src=$('#art img').src=image(current);$('#now span').innerHTML=$('#caption div').innerHTML=meta(current);
  $('#source').textContent=isYM(current)?'Яндекс Музыка':isEcho(current)?'Релизы Echo':current.id.startsWith('local:')?'На устройстве':'Echo';
  $('#lyrics').hidden=true;$('#art img').hidden=false;$('#words').classList.remove('selected');updateLike();
  echoHub.track(isEcho(current)||isYM(current)?current:null);
  document.querySelectorAll('.row').forEach((el,i)=>el.classList.toggle('active',rows[i]?.id===current.id));
 }
 if(update){
  document.querySelectorAll('[data-act=toggle]').forEach(b=>{b.innerHTML=icon(active?'pause':'play')});
  presence();
 }
 $('[data-act=repeat]').classList.toggle('selected',loop);
 if(!drag){$('#seek').max=s.duration||1;$('#seek').value=s.position;}
 $('#time span').textContent=clock(s.position);$('#time span:last-child').textContent='−'+clock(s.duration-s.position);
 $('#mini i').style.width=Math.min(100,s.position*100/(s.duration||1))+'%';
}
window.receive=(event,raw)=>{
 if(event==='state')return state(JSON.parse(raw));
 if(event==='saved')return loading.delete(raw);
 if(event==='unavailable'){if(raw===search&&page==='search')toast('Яндекс Музыка недоступна');return;}
 const data=JSON.parse(raw);
 if(event==='sync'){
  const firstLogin=!ym&&data.ym;
  session=data.session;ym=data.ym;
  local=data.local.map(x=>JSON.parse(x));saved=data.saved.map(x=>JSON.parse(x));
  if(!ym){wave=[];searchResults=[]}
  if(firstLogin)cmd('search',{value:''});
  if(['library','local','saved','settings'].includes(page))go(page);else if(page==='home')home();
  if(session)fetch(api+'/me',{headers:{'X-Echo-Session':session}}).then(r=>r.json()).then(p=>{if(session===data.session)echoCommand('avatar',p.avatar)}).catch(()=>{});
 }
 if(event==='results'&&ym){
  if(!data.query){wave=data.tracks;if(page==='home')home();}
  else if(search===data.query&&page==='search'){searchResults=data.tracks;find();}
 }
};
window.echoCommand=(action,value)=>{
 switch(action){
  case 'session':session=value;sharing=false;put('broadcast',false);cmd('session',{value});break;
  case 'avatar':$('#account').style.backgroundImage=/^[a-f0-9]{64}$/.test(value)?'url('+api+'/media/'+value+')':'';
   $('#account').innerHTML=$('#account').style.backgroundImage?'':icon('profile');break;
  case 'sharing':sharing=value;put('broadcast',value);presence();break;
  case 'settings':go('settings');break;
  case 'play':start([value]);break;
  case 'pause':cmd('pause');break;
  case 'url':cmd('url',{value});break;
  case 'import':go('mixes');toast('Добавляйте треки из поиска через меню трека');break;
 }
};
window.backEcho=()=>{
 if(sheet.open){sheet.close();return true;}
 if(!$('#full').hidden){$('#full').hidden=true;return true;}
 if(page==='home')return false;
 go(page==='mix'?'mixes':page==='settings'?'profile':['likes','saved','mixes','local','catalog'].includes(page)?'library':'home');return true;
};
document.querySelectorAll('[data-page]').forEach(b=>{b.insertAdjacentHTML('afterbegin',icon(b.dataset.page));b.onclick=()=>go(b.dataset.page)});
document.querySelectorAll('[data-act]').forEach(b=>{const k=b.dataset.act;label(b,k==='toggle'?'play':k);b.onclick=()=>cmd(k)});
for(const [id,key] of Object.entries({back:'back',account:'profile',collapse:'collapse',like:'likes',shuffle:'shuffle',options:'more',orbit:'play'}))label($('#'+id),key);
$('#orbit').setAttribute('aria-label','Слушать Орбиту');
$('#account').onclick=()=>go('profile');$('#back').onclick=window.backEcho;
$('#orbit').onclick=()=>start(unique(available()).sort(()=>Math.random()-.5));
$('#now').onclick=()=>$('#full').hidden=false;
$('#collapse').onclick=()=>$('#full').hidden=true;
$('#like').onclick=()=>favorite(current);
$('#options').onclick=()=>menu(current);
$('#add').onclick=()=>add(current);
$('#queue').onclick=()=>go('queue');
$('#shuffle').onclick=()=>start(queue.slice().sort(()=>Math.random()-.5));
$('#seek').oninput=()=>drag=true;$('#seek').onchange=e=>{drag=false;cmd('seek',{value:+e.target.value})};
$('#words').onclick=async()=>{
 const pane=$('#lyrics');pane.hidden=!pane.hidden;$('#art img').hidden=!pane.hidden;$('#words').classList.toggle('selected',!pane.hidden);
 lyricsRequest?.abort();if(pane.hidden)return;
 const id=current.id;lyricsRequest=new AbortController();pane.textContent='Ищем текст…';
 try{
  const result=await SongInfo.lookup(current,+$('#seek').max/1000,lyricsRequest.signal);
  if(current?.id===id)pane.textContent=result?.plainLyrics||result?.syncedLyrics?.replace(/\[[\d:.]+\]/g,'')||'Текст пока не найден';
 }catch{if(current?.id===id)pane.textContent='Текст недоступен';}
};
document.documentElement.style.setProperty('--accent',get('accent','#ff997b'));
document.addEventListener('error',e=>{if(e.target.tagName==='IMG'&&!e.target.closest('#echoHub')&&!e.target.src.includes('hub/mix'))e.target.src='hub/mix0.jpg'},true);
go('home');setInterval(presence,40000);
fetch(api+'/catalog').then(r=>r.json()).then(list=>{
 if(!Array.isArray(list))return;
 catalog=list.filter(isEcho);put('catalog',catalog);
 if(page==='home')home();if(page==='catalog')render(catalog);
}).catch(()=>{});

