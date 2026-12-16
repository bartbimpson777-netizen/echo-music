'use strict';
(() => {
  const root=document.querySelector('#echoHub');
  const api='https://echo-music-bart.roamingchime16.chatgpt.site';
  const native=window.webkit?.messageHandlers?.echo;
  const send=(action,payload=null)=>native?native.postMessage({action,payload}):window.echoCommand(action,payload);
  const el=sel=>root.querySelector(sel);
  const esc=s=>String(s??'').replace(/[<>"'&]/g,c=>'&#'+c.charCodeAt(0)+';');
  const media=id=>api+'/media/'+id;
  let session='', me, current, sharing=false, page, timer, epoch=0, contacts=[], draft, pending, songList=[];
  const btn=(key,label,style='')=>`<button type="button" class="${style}" data-key="${key}">${label}</button>`;
  const field=(name,hint,type='text',extra='')=>`<input type="${type}" name="${name}" placeholder="${hint}" aria-label="${hint}" ${extra}>`;
  function paint(title,html,back=''){
    root.innerHTML=`<section><header><h1>${title}</h1>${back?btn(back,'Назад','bare'):''}</header>${html}</section><output role="status"></output>`;
    root.parentElement.scrollTop=0;
    if(native)window.scrollTo(0,0);
  }
  function note(text){if(el('output'))el('output').textContent=text}
  async function request(path,data,blob){
    const headers=session?{'X-Echo-Session':session}:{};
    let response;
    try{response=await fetch(api+path,{headers,method:data||blob?'POST':'GET',body:blob||(data?JSON.stringify(data):undefined),credentials:'omit'})}
    catch {throw Error('Нет связи с Echo. Проверьте подключение и повторите.')}
    const result=await response.json().catch(()=>({error:'Сервис временно недоступен'}));
    if(response.status===401&&session){session='';me=null;send('session','');auth(false)}
    if(!response.ok||result.error)throw Error(result.error||'Ошибка запроса');
    return result;
  }
  async function attempt(fn,button){
    if(button)button.disabled=true;
    note('');
    try{await fn()}catch(e){note(e.message)}finally{if(button)button.disabled=false}
  }
  function auth(signup){
    paint(signup?'Создать аккаунт':'Войти в Echo',`<aside>${signup?'Выберите уникальный @логин, чтобы друзья могли вас найти.':'Войдите, чтобы общаться с друзьями, оформить профиль и перенести музыку.'}</aside>
      <form data-form="auth">${field('login',signup?'Логин':'Почта или логин','text','required autocapitalize="off" autocomplete="username"')}
      ${signup?field('email','Почта','email','required autocomplete="email"'):''}
      ${field('password','Пароль от 8 символов','password','required minlength="8" autocomplete="'+(signup?'new':'current')+'-password"')}
      <button class="hot">${signup?'Зарегистрироваться':'Войти'}</button></form>
      ${signup?btn('login','Уже есть аккаунт','bare'):btn('register','Создать аккаунт')}
      ${page.startsWith('services')?btn('import','Перенести плейлист из файла'):btn('catalog','Релизы Echo')}${btn('settings','Настройки','bare')}`);
  }
  const face=p=>`<div class="face ${esc(p.frame||'')}">${p.avatar?'<img alt="" src="'+media(p.avatar)+'">':esc((p.name||p.handle)[0].toUpperCase())}</div>`;
  function song(t){
    if(!t)return '';
    const n=songList.push(t)-1;
    return btn('play:'+n,`▶︎ <span>${esc(t.title)}<small>${esc(t.artist)}</small></span>`,'entry');
  }
  function card(p){
    const fx=p.effect||'none';
    return `<div class="person" style="--tint:${esc(p.color||'#ff9678')}">
     <div class="banner" ${p.banner?'style="background-image:url('+media(p.banner)+')"':''}></div>
     <div class="fx ${esc(fx)}">${['stars','sakura'].includes(fx)?Array.from({length:26},(_,i)=>`<i style="left:${i*29%101}%;animation-delay:-${i*1.17}s;font-size:${10+i%6*2}px">${fx==='stars'?'✦':'✿'}</i>`).join(''):''}</div>
     ${face(p)}<h1>${esc(p.name||p.handle)} ${p.role==='listener'?'':'<span class="badgeEcho">'+(p.role==='admin'?'Владелец':'✓ Артист')+'</span>'}</h1>
     <aside>@${esc(p.handle)}　${esc(p.status)}</aside><p>${esc(p.bio)}</p>
     ${p.favorite?'<small>Любимый трек</small>'+song(p.favorite):''}</div>`;
  }
  const row=p=>btn('person:'+p.handle,face(p)+'<span>'+esc(p.name||p.handle)+'<small>@'+esc(p.handle)+(p.role==='artist'?' · Артист':'')+'</small></span>›','entry');
  function profile(){
    paint('Профиль',card(me)+btn('edit','Изменить профиль','hot')+
     (me.role==='artist'?btn('studio','Студия артиста')+btn('person:'+me.handle,'Моя страница артиста'):'')+
     btn('services','Музыкальные сервисы')+btn('settings','Настройки')+
     '<details><summary>Управление</summary>'+btn('admin',me.role==='admin'?'Права артистов':'Активировать','bare')+btn('logout','Выйти из аккаунта')+'</details>');
  }
  function edit(){
    draft={color:'#ff997b',...me};
    const select=(name,labels)=>'<select name="'+name+'">'+Object.entries(labels).map(([v,l])=>'<option value="'+v+'" '+(draft[name]===v?'selected':'')+'>'+l+'</option>').join('')+'</select>';
    paint('Мой стиль',`<div id="sample">${card(draft)}</div><form data-form="edit">
      <div class="line">${btn('photo:avatar','Аватар')}${btn('photo:banner','Баннер')}</div>
      <small>Фото или GIF до 6 МБ. Загруженные изображения доступны по ссылке.</small>
      <input type=file hidden accept="image/*" id="photoPick">
      ${['name','status','bio'].map((k,i)=>field(k,['Имя','Статус','О себе'][i],'text','maxlength="'+[60,80,500][i]+'" value="'+esc(draft[k])+'"')).join('')}
      <label class="line">Цвет ${field('color','Цвет','color','value="'+draft.color+'"')}</label>
      Рамка ${select('frame',{none:'Без рамки',comet:'Комета',halo:'Северное сияние',petals:'Жемчуг'})}
      Эффект ${select('effect',{none:'Без эффекта',stars:'Звездопад',sakura:'Сакура',aurora:'Полярное небо'})}
      ${current?btn('favorite','Закрепить · '+esc(current.title)):''}${btn('unpin','Убрать любимый трек','bare')}
      <button class="hot">Сохранить</button></form>`,'profile');
    el('form').oninput=e=>{if(e.target.name){draft[e.target.name]=e.target.value;preview()}};
    el('#photoPick').onchange=e=>attempt(()=>photo(e.target.files[0]));
  }
  function preview(){if(el('#sample')){songList=[];el('#sample').innerHTML=card(draft)}}
  async function photo(blob){
    if(!blob)return;
    const target=pending;
    if(blob.size>6*1024*1024)throw Error('Выберите файл меньше 6 МБ');
    note('Загружаем…');
    const result=await request('/photo',null,blob);
    draft[target]=result.id;preview();note('Сохраните изменения');
  }
  function friendList(){
    return contacts.map(p=>`<div>${row(p)}
      ${p.statusLink==='friend'?`${song(p.song)}<div class="line">${btn('chat:'+p.handle,'Чат','bare')}${p.song?['🔥','❤️','👏'].map(v=>btn('react:'+p.handle+':'+v,v,'tiny')).join(''):''}</div>`:
        p.statusLink==='request'?btn('add:'+p.handle,'Принять заявку','hot'): '<small>Заявка отправлена</small>'}</div>`).join('')||'<aside>Здесь появятся друзья и музыка, которую они слушают.</aside>';
  }
  async function friends(){
    paint('Друзья',`<form data-form="search"><div class="line">${field('q','Найти по @логину','text','required autocapitalize="off"')}<button class="tiny">Найти</button></div></form><div id="matches"></div>
      <label class="line"><input id="broadcast" type="checkbox" ${sharing?'checked':''}>Показывать друзьям, что я слушаю</label>
      <section id="feed"></section>${btn('catalog','Релизы Echo')}`);
    el('#broadcast').onchange=e=>{sharing=e.target.checked;send('sharing',sharing)};
    const feed=el('#feed');
    async function update(){
      const people=await request('/friends');
      if(!feed.isConnected)return;
      if(!feed.childNodes.length||JSON.stringify(contacts)!==JSON.stringify(people)){contacts=people;feed.innerHTML=friendList()}
    }
    timer=setInterval(()=>attempt(update),20000);await update();
  }
  async function person(name){
    const [people,links]=await Promise.all([request('/people?q='+name),request('/friends')]);
    const p=people.find(u=>u.handle===name), status=links.find(c=>c.handle===name)?.statusLink;
    let html=card(p);
    if(name!==me.handle)html+=status==='friend'?btn('chat:'+name,'Написать','hot'):status==='sent'?'<aside>Заявка отправлена</aside>':btn('add:'+name,status?'Принять заявку':'Добавить в друзья','hot');
    if(p.role==='artist'){
      const tracks=await request('/catalog?artist='+name);
      html+='<h2>Новые релизы</h2>'+tracks.slice(0,5).map(song).join('')+'<h2>Популярное</h2>'+
        tracks.sort((a,b)=>b.played-a.played).slice(0,10).map(t=>song(t)+'<small>Прослушиваний · '+t.played+'</small>').join('');
    }
    if(status)html+=btn('remove:'+name,status==='friend'?'Удалить из друзей':'Отменить заявку','bare');
    paint('@'+esc(name),html,name===me.handle?'profile':'friends');
  }
  async function chat(name){
    paint('@'+esc(name),`<aside id="streak"></aside><div class="chatlog"></div>
      <form data-form="chat" data-name="${name}"><div class="line">${field('text','Сообщение','text','required maxlength="1000"')}<button class="hot tiny">↑</button></div></form>
      <div id="sendTrack"></div><small>Серия растёт, когда вы оба пишете друг другу каждый день по UTC.</small>`,'friends');
    renderShare(name);
    const box=el('.chatlog');
    let last='';
    async function read(){
      const {streak,messages}=await request('/chat?to='+name);
      if(!box.isConnected||JSON.stringify(messages)===last)return;
      const bottom=!last||box.scrollHeight-box.scrollTop-box.clientHeight<70;
      last=JSON.stringify(messages);
      el('#streak').textContent=streak?'🔥 Серия · '+streak:'Начните серию';
      songList=[];
      box.innerHTML=messages.map(m=>`<div class="bubble ${m.sender===me.handle?'mine':''}">${esc(m.body.text)}${song(m.body.song)}</div>`).join('');
      if(bottom)box.scrollTop=box.scrollHeight;
    }
    timer=setInterval(()=>attempt(read),5500);await read();
  }
  function renderShare(name){
    if(el('#sendTrack'))el('#sendTrack').innerHTML=current?btn('send:'+name,'Отправить · '+esc(current.title)):'';
  }
  async function services(selected){
    const items=await request('/services?v=6');
    if(selected)items.sort((a,b)=>Number(b.id===selected)-Number(a.id===selected));
    const names={spotify:'Spotify',youtube:'YouTube Music',soundcloud:'SoundCloud',deezer:'Deezer'};
    paint('Сервисы',items.map(p=>'<h2>'+names[p.id]+'</h2>'+
      (p.connected?btn('lists:'+p.id,'Мои плейлисты','hot')+btn('disconnect:'+p.id,'Отключить','bare'):
       p.pending?'<aside>Завершите вход в браузере и вернитесь в Echo.</aside>'+btn('disconnect:'+p.id,'Отмена'):
       p.ready?btn('connect:'+p.id,'Подключить'):'<aside>Вход пока недоступен. '+(p.id==='spotify'?'Выберите JSON из архива данных Spotify.':p.id==='youtube'?'Выберите CSV плейлиста из Google Takeout.':p.id==='deezer'?'Перенесите плейлист по ссылке.':'Перенесите треки из CSV.')+'</aside>')).join('')+
       btn('import','Перенести из файла')+'<small>Плейлисты YouTube доступны через YouTube Data API. Для переноса Echo ищет треки в Яндекс Музыке. Сессия сервиса действует до часа.</small>','profile');
    if(items.some(p=>p.pending)){
      const currentPage=epoch;
      timer=setInterval(async()=>{
        try{
          const next=await request('/services?v=6');
          if(epoch===currentPage&&next.some(p=>!p.pending&&items.find(old=>old.id===p.id)?.pending))open('services');
        }catch(e){note(e.message)}
      },3500);
    }
  }
  async function open(key){
    clearInterval(timer);songList=[];page=key;
    const id=++epoch;
    await attempt(async()=>{
      paint('Echo','<aside>Загрузка…</aside>');
      if(key==='catalog'){
        const tracks=await request('/catalog');
        if(id!==epoch)return;
        paint('Релизы Echo',tracks.length?field('filter','Трек или артист')+'<section id="releases"></section>':'<aside>Пока нет релизов. Здесь появится музыка артистов Echo.</aside>','profile');
        if(tracks.length){
          const filter=el('[name=filter]');
          filter.oninput=()=>{
            const term=filter.value.toLowerCase().trim();
            songList=[];
            el('#releases').innerHTML=tracks.filter(t=>(t.title+' @'+t.artist).toLowerCase().includes(term)).map(t=>song(t)+btn('person:'+t.artist,'@'+esc(t.artist),'bare')).join('')||'<aside>Нет совпадений</aside>';
          };
          filter.oninput();
        }
        return;
      }
      if(!session){auth(false);return}
      me=await request('/me');
      if(id!==epoch)return;
      send('avatar',me.avatar||'');
      const [action,name]=key.split(':');
      if(action==='person')return person(name);
      if(action==='chat')return chat(name);
      if(action==='profile')return profile();
      if(action==='friends')return friends();
      if(action==='edit')return edit();
      if(action==='services')return services(name);
      if(action==='admin'){
        const admin=me.role==='admin';
        return paint('Управление','<form data-form="'+(admin?'role':'claim')+'">'+
         (admin?field('to','@логин')+'<select name="role"><option value="artist">Сделать артистом</option><option value="listener">Снять роль артиста</option></select>':field('code','Личный ключ владельца','password','autocomplete="off"'))+'<button class="hot">Применить</button></form>','profile');
      }
      if(action==='studio')return paint('Студия','<form data-form="studio">'+field('title','Название трека','text','required maxlength="150"')+
       '<input type=file name="track" required accept=".mp3,.m4a,audio/mpeg,audio/mp4"><small>MP3 или M4A до 32 МБ. Трек будет доступен всем. Загружайте только свою музыку.</small><button class="hot">Опубликовать</button></form>','profile');
    });
  }
  root.onsubmit=e=>{
    e.preventDefault();
    const f=e.target,d=Object.fromEntries(new FormData(f)),name=f.dataset.name;
    attempt(async()=>{
      switch(f.dataset.form){
        case 'auth':{
          const reply=await request(d.email?'/register':'/login',d);
          session=reply.session;me=reply.me;sharing=false;send('session',session);
          return open(page||'profile');
        }
        case 'edit':await request('/profile',draft);return open('profile');
        case 'claim':await request('/claim',d);return open('profile');
        case 'role':await request('/role',{to:d.to,grant:d.role==='artist'});return note('Права обновлены');
        case 'search':{
          const matches=await request('/people?q='+encodeURIComponent(d.q));
          el('#matches').innerHTML=matches.map(row).join('')||'<aside>Никого не нашли</aside>';return;
        }
        case 'chat':await request('/send',{to:name,text:d.text});f.reset();return open('chat:'+name);
        case 'studio':
          if(!d.track.size||d.track.size>32*1024*1024)throw Error('Проверьте размер записи');
          note('Публикуем…');await request('/upload?title='+encodeURIComponent(d.title),null,d.track);
          return open('person:'+me.handle);
      }
    },e.submitter);
  };
  let transfer;
  root.onclick=e=>{
    const button=e.target.closest('[data-key]');
    if(!button)return;
    const key=button.dataset.key,[action,a,b]=key.split(':');
    attempt(async()=>{
      switch(action){
        case 'login':case 'register':return auth(action==='register');
        case 'logout':
          await request('/logout',{});session='';me=null;sharing=false;
          send('session','');send('avatar','');return open('profile');
        case 'play':return send('play',songList[+a]);
        case 'photo':
          pending=a;
          if(native)return send('photo');
          return el('#photoPick').click();
        case 'favorite':case 'unpin':
          draft.favorite=action==='favorite'?current:null;return preview();
        case 'add':case 'remove':
          await request('/friend',{to:a,remove:action==='remove'});return open('friends');
        case 'react':case 'send':
          await request('/send',{to:a,text:b,song:b?contacts.find(p=>p.handle===a).song:current});
          return open('chat:'+a);
        case 'connect':
          send('url',(await request('/oauth/start',{provider:a})).url);return open('services');
        case 'disconnect':await request('/oauth/stop',{provider:a});return open('services');
        case 'lists':{
          const lists=await request('/oauth/lists',{provider:a});
          paint('Плейлисты',lists.map((l,i)=>btn('list:'+a+':'+i,esc(l.title))).join('')||'Плейлисты не найдены','services');
          transfer={lists};return;
        }
        case 'list':{
          const list=transfer.lists[b],tracks=await request('/oauth/items',{provider:a,list:list.id});
          transfer={title:list.title,tracks};
          paint(esc(list.title),tracks.length?btn('transfer','Перенести · '+tracks.length,'hot')+
            (a==='spotify'?'<small>Нажмите трек для воспроизведения через Spotify Connect</small>':'')+
            tracks.map((t,i)=>t.uri?btn('spot:'+i,esc(t.title)):'<aside>'+esc(t.title)+'</aside>').join(''):'Нет доступных треков','services');return;
        }
        case 'spot':
          await request('/oauth/play',{provider:'spotify',uri:transfer.tracks[a].uri});return send('pause');
        case 'transfer':return send('import',{title:transfer.title,text:transfer.tracks.map(t=>t.artist+' — '+t.title).join('\n')});
        case 'settings':case 'import':return send(action);
        default:return open(key);
      }
    },button);
  };
  window.echoHub={
    open(key,token,track,share){session=token;current=track;sharing=share;open(key)},
    track(t){current=t;if(page?.startsWith('chat:'))renderShare(page.split(':')[1])},
    close(){clearInterval(timer);epoch++;root.replaceChildren();page=null;session='';me=null;contacts=[];songList=[];draft=null;transfer=null},
    photo(base64){attempt(()=>photo(new Blob([Uint8Array.from(atob(base64),c=>c.charCodeAt(0))])))},
    error:note
  };
  if(native)send('ready');
})();
