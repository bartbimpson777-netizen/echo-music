'use strict';
(() => {
  const root=document.querySelector('#echoHub');
  const api='https://echo-music-bart.roamingchime16.chatgpt.site';
  const native=window.webkit?.messageHandlers?.echo;
  const send=(action,payload=null)=>native?native.postMessage({action,payload}):window.echoCommand(action,payload);
  const el=sel=>root.querySelector(sel);
  const esc=s=>String(s??'').replace(/[<>"'&]/g,c=>'&#'+c.charCodeAt(0)+';');
  const media=id=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id)?api+'/media/'+id:'';
  const pictureKeys={avatar:'Аватар',banner:'Баннер',wallpaper:'Фон профиля'};
  let session='', me, current, sharing=false, page, timer, epoch=0, contacts=[], draft, pending, songList=[];
  const btn=(key,label,style='')=>`<button type="button" class="${style}" data-key="${key}">${label}</button>`;
  const field=(name,hint,type='text',extra='')=>`<input type="${type}" name="${name}" placeholder="${hint}" aria-label="${hint}" ${extra}>`;
  function paint(title,html,back=''){
    root.classList.toggle('conversation',html.includes('class="chatlog"'));
    root.classList.remove('profilePage');
    root.style.removeProperty('--wall');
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
    if(headers['X-Echo-Session']&&headers['X-Echo-Session']!==session)throw Error('Аккаунт изменился');
    if(response.status===401&&session){session='';me=null;send('session','');auth(false)}
    if(!response.ok||result.error)throw Error(result.error||'Ошибка запроса');
    return result;
  }
  async function attempt(fn,button){
    if(button)button.disabled=true;
    note('');
    try{await fn()}catch(e){note(e.message)}finally{if(button)button.disabled=false}
  }
  let mail=null, cooldown;
  function mailScreen(kind,fields={},challenge='',message=''){
    clearInterval(cooldown);
    mail={kind,fields,challenge};
    const reset=kind==='reset',verify=kind==='verify';
    const title=reset?(challenge?'Новый пароль':'Восстановление'):'Подтверждение почты';
    const tip=challenge?(reset?'Если почта подтверждена в Echo, на неё придёт код.':'Введите код из письма.')+' Он действует 10 минут.':
      verify?'Подтвердите адрес регистрации, чтобы восстановить пароль при потере доступа.':'Введите почту вашего аккаунта Echo.';
    paint(title,`<aside>${tip}</aside><form data-form="mail">
      ${challenge?field('code','Код из 6 цифр','text','required inputmode="numeric" maxlength="6" pattern="[0-9]{6}" autocomplete="one-time-code"'):
        reset?field('email','Почта','email','required autocomplete="email"'):''}
      ${reset&&challenge?field('password','Новый пароль от 8 символов','password','required minlength="8" maxlength="160" autocomplete="new-password"'):''}
      <button class="hot">${challenge?(reset?'Сменить пароль':'Подтвердить'):'Получить код'}</button>
      ${challenge?btn('resend','Отправить ещё раз','bare'):''}
      </form>`,verify?'profile':kind==='join'?'register':'login');
    if(message)note(message);
    if(challenge){
      const button=el('[data-key=resend]'),until=Date.now()+60000;
      const tick=()=>{
        const left=Math.ceil((until-Date.now())/1000);
        if(!button.isConnected||left<=0)clearInterval(cooldown);
        button.disabled=left>0;
        button.textContent=left>0?'Повторить через '+left+' с':'Отправить ещё раз';
      };
      cooldown=setInterval(tick,1000);tick();
    }
  }
  function signedIn(reply){
    mail=null;
    session=reply.session;me=reply.me;sharing=false;send('session',session);
    return open(page||'profile');
  }
  async function sendMail(input={},again=false){
    const form=el('form');
    const {kind,fields,challenge}=mail;
    const confirm=challenge&&!again;
    const endpoint=kind==='reset'?(confirm?'/password/reset':'/password/request'):kind==='join'?'/register':'/email/verify';
    const data={...fields,...input};
    const result=await request(endpoint,confirm?{...data,challenge}:data);
    if(!form.isConnected)return;
    if(result.session)return signedIn(result);
    if(result.changed){auth(false);note('Пароль обновлён. Войдите заново.');return}
    if(result.verified){mail=null;return open('profile')}
    mailScreen(kind,data,result.challenge);
  }
  function auth(signup){
    mail=null;clearInterval(cooldown);
    paint(signup?'Создать аккаунт':'Войти в Echo',`<aside>${signup?'Выберите уникальный @логин, чтобы друзья могли вас найти.':'Войдите, чтобы общаться с друзьями, оформить профиль и перенести музыку.'}</aside>
      <form data-form="auth">${field('login',signup?'Логин':'Почта или логин','text','required autocapitalize="off" autocomplete="username"')}
      ${signup?field('email','Почта','email','required autocomplete="email"'):''}
      ${field('password','Пароль от 8 символов','password','required minlength="8" autocomplete="'+(signup?'new':'current')+'-password"')}
      <button class="hot">${signup?'Зарегистрироваться':'Войти'}</button></form>
      ${signup?'':btn('forgot','Забыли пароль?','bare')}
      ${signup?btn('login','Уже есть аккаунт','bare'):btn('register','Создать аккаунт')}
      ${page.startsWith('services')?btn('import','Перенести плейлист из файла'):btn('catalog','Релизы Echo')}${btn('settings','Настройки','bare')}`);
  }
  const skies={eclipse:'Затмение',tide:'Глубина',gaze:'Взгляд',polar:'Полюс',blossom:'Лунный сад',vinyl:'Винил'};
  const colors={eclipse:'#CCD5E7',tide:'#75DCFF',gaze:'#FF475B',polar:'#70EAD0',blossom:'#FFA8BE',vinyl:'#FFAA59'};
  const sky=p=>Object.hasOwn(skies,p?.effect)?p.effect:'';
  const frame=p=>!Object.hasOwn(skies,p.frame)?'':`<svg class="jewel" viewBox="0 0 120 120" aria-hidden="true">
    <circle cx="60" cy="60" r="51" stroke="currentColor" stroke-width="3" fill="none"/>
    ${p.frame==='blossom'?Array.from({length:7},(_,i)=>`<g transform="rotate(${i*360/7} 60 60) translate(60 6)">${[0,72,144,216,288].map(a=>`<ellipse cy="4" rx="3" ry="5" transform="rotate(${a})" fill="#ffb5c5"/>`).join('')}<circle r="2" fill="#ffd46a"/></g>`).join(''):''}
    ${p.frame==='vinyl'?'<circle cx="60" cy="60" r="57" fill="none" stroke="#111" stroke-width="8"/><circle cx="60" cy="60" r="58" fill="none" stroke="#ffac59" stroke-width="2"/>':''}
    <g class="orbiting"><circle cx="60" cy="60" r="55" stroke="#fff" stroke-width="1.5" stroke-dasharray="73 42" fill="none"/>
    <path fill="${p.frame==='tide'?'#ffe3a0':'white'}" d="M20 9l3 9 9 3-9 3-3 10-3-10-10-3 10-3zM106 73l2 6 7 2-7 2-2 7-2-7-7-2 7-2zM50 108l2 5 6 2-6 1-2 5-2-5-6-1 6-2z"/></g>
    ${p.frame==='tide'?'<path class="swell" fill="none" stroke="#70e7ff" stroke-width="5" d="M11 69C48 134 69 44 110 65"/>':p.frame==='gaze'?'<path fill="#ff2540" stroke="#24000b" stroke-width="2" d="M17 36Q9 23 13 0Q18 14 41 12ZM103 36Q111 23 107 0Q102 14 79 12Z"/>':''}</svg>`;
  const face=p=>`<div class="face ${esc(p.frame||'')}">${esc((p.name||p.handle)[0].toUpperCase())}${media(p.avatar)?'<img alt="" src="'+media(p.avatar)+'">':''}${frame(p)}</div>`;
  function song(t){
    if(!t)return '';
    const n=songList.push(t)-1;
    const art=/^[a-f0-9]{64}$/.test(t.cover)?'<img class="art" alt="" src="'+media(t.cover)+'">':'<span class="playMark" aria-hidden="true">▶</span>';
    return btn('play:'+n,`${art}<span>${esc(t.title)}<small>${esc(t.artist)}</small></span>`,'entry');
  }
  function decorate(p){
    root.classList.add('profilePage');
    if(media(p.wallpaper))root.style.setProperty('--wall','url("'+media(p.wallpaper)+'")');
    const fx=el('.person .fx');
    if(fx){fx.style.setProperty('--tint',p.color||'#ff9678');el('section').append(fx)}
  }
  function card(p){
    const fx=p.effect||'none';
    return `<div class="person ${sky(p)} ${p.banner?'custom':''}" style="--tint:${esc(p.color||'#ff9678')};${media(p.wallpaper)?'--paper:url('+media(p.wallpaper)+')':''}">
     <div class="banner" ${p.banner?'style="background-image:url('+media(p.banner)+')"':''}></div>
     <div class="artScene"></div><div class="fx ${esc(fx)}">${sky(p)||['stars','sakura'].includes(fx)?Array.from({length:45},(_,i)=>`<i style="left:${i*29%101}%;animation-delay:-${i*1.17}s;font-size:${10+i%6*2}px">${fx==='sakura'?'✿':fx==='blossom'?'':'✦'}</i>`).join(''):''}</div>
     ${face(p)}<h1>${esc(p.name||p.handle)} ${p.role==='listener'?'':'<span class="badgeEcho">'+(p.role==='admin'?'Владелец':'✓ Артист')+'</span>'}</h1>
     <aside>@${esc(p.handle)}　${esc(p.status)}</aside><p>${esc(p.bio)}</p>
     ${p.favorite?'<small>Любимый трек</small>'+song(p.favorite):''}</div>`;
  }
  const row=p=>btn('person:'+p.handle,face(p)+'<span>'+esc(p.name||p.handle)+'<small>@'+esc(p.handle)+(p.role==='artist'?' · Артист':'')+'</small></span>›','entry nameplate '+sky(p));
  function profile(){
    paint('Профиль','<div class="profileLayout">'+card(me)+'<div class="profileActions">'+btn('edit','Изменить профиль','hot')+
     (me.verified?'<small>Почта подтверждена</small>':btn('confirmmail','Подтвердить почту'))+
     (me.role==='artist'?btn('studio','Студия артиста')+btn('person:'+me.handle,'Моя страница артиста'):'')+
     btn('services','Музыкальные сервисы')+btn('settings','Настройки')+
     '<details><summary>Управление</summary>'+btn('admin',me.role==='admin'?'Права артистов':'Активировать','bare')+btn('logout','Выйти из аккаунта')+'</details></div></div>');
    decorate(me);
  }
  function edit(){
    draft={color:'#ff997b',...me};
    const select=(name,labels)=>'<select name="'+name+'">'+Object.entries(labels).map(([v,l])=>'<option value="'+v+'" '+(draft[name]===v?'selected':'')+'>'+l+'</option>').join('')+'</select>';
    paint('Мой стиль',`<div class="styling"><div id="sample">${card(draft)}</div><form data-form="edit">
      <h2>Наборы</h2><div class="themes">${Object.entries(skies).map(([key,label])=>btn('style:'+key,'<i></i>'+label,key)).join('')}</div>
      <div class="line"><label>Эффект ${select('effect',{none:'Нет',...skies,stars:'Звездопад',sakura:'Сакура',aurora:'Полярное небо'})}</label>
      <label>Рамка ${select('frame',{none:'Нет',...skies,comet:'Комета',halo:'Северное сияние',petals:'Жемчуг'})}</label></div>
      <label class="line">Цвет ${field('color','Цвет','color','value="'+draft.color+'"')}</label>
      <div id="pictures"></div>
      <small>Место для баннера — вверху, для фона — весь профиль. Фото и GIF до 6 МБ доступны по ссылке.</small>
      <input type=file hidden accept="image/*" id="photoPick">
      ${['name','status','bio'].map((k,i)=>field(k,['Имя','Статус','О себе'][i],'text','maxlength="'+[60,80,500][i]+'" value="'+esc(draft[k])+'"')).join('')}
      ${current?btn('favorite','Закрепить · '+esc(current.title)):''}${btn('unpin','Убрать любимый трек','bare')}
      <button class="hot">Сохранить</button></form></div>`,'profile');
    el('form').oninput=e=>{if(e.target.name){draft[e.target.name]=e.target.value;preview()}};
    preview();
    el('#photoPick').onchange=e=>attempt(()=>photo(e.target.files[0]));
  }
  function preview(){if(el('#sample')){songList=[];el('#sample').innerHTML=card(draft);
    el('#pictures').innerHTML=Object.entries(pictureKeys).map(([key,title])=>
        '<div class="line">'+btn('photo:'+key,(media(draft[key])?'<img alt="" src="'+media(draft[key])+'">':'')+title,'entry')+
        (media(draft[key])?btn('clearphoto:'+key,'Убрать','bare'):'')+'</div>').join('');
    
    root.querySelectorAll('.themes button').forEach(b=>b.setAttribute('aria-pressed',b.className===draft.frame&&draft.effect===draft.frame))}}
  async function preparePicture(file,target){
    if(file.size>32*1024*1024)throw Error('Фото слишком большое. Выберите файл до 32 МБ.');
    if(await file.slice(0,4).text()==='GIF8')return file;
    const image=await createImageBitmap(file).catch(()=>{throw Error('Не удалось открыть фото. Выберите JPEG, PNG, WebP или GIF.')});
    const scale=Math.min(1,(target==='avatar'?720:1600)/Math.max(image.width,image.height));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(image.width*scale));
    canvas.height=Math.max(1,Math.round(image.height*scale));
    canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
    image.close();
    const jpeg=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.88));
    if(!jpeg)throw Error('Не удалось подготовить фото');
    return jpeg;
  }
  async function photo(blob){
    if(!blob)return;
    const target=pending, owner=draft, revision=epoch;
    const picker=el('#photoPick');
    if(picker)picker.value='';
    const controls=root.querySelectorAll('[data-key^="photo:"],[data-key^="clearphoto:"]');
    controls.forEach(button=>button.disabled=true);
    const submit=el('form button[type=submit],form button:not([type])');
    if(submit)submit.disabled=true;
    try{
    note('Подготовка фото…');
    blob=await preparePicture(blob,target);
    if(epoch!==revision||draft!==owner)return;
    if(blob.size>6*1024*1024)throw Error('Выберите файл меньше 6 МБ');
    note('Загружаем…');
    const result=await request('/photo',null,blob);
    if(epoch!==revision||draft!==owner)return;
    if(!media(result.id))throw Error('Сервер не сохранил файл');
    draft[target]=result.id;
    if(target==='cover'&&el('#releaseImage')){
      el('#releaseImage').src=media(result.id);el('#releaseImage').hidden=false;
    }else preview();note('Сохраните изменения');
    }finally{controls.forEach(button=>button.disabled=false);if(submit)submit.disabled=false}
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
    if(!session){
      const [artist,tracks]=await Promise.all([request('/artist?id='+name),request('/catalog?artist='+name)]);
      if(page==='person:'+name){paint(esc(artist.name||name),card(artist)+discography(tracks),'catalog');decorate(artist)}
      return;
    }
    const [people,links]=await Promise.all([request('/people?q='+name),request('/friends')]);
    const p=people.find(u=>u.handle===name), status=links.find(c=>c.handle===name)?.statusLink;
    if(!p)throw Error('Профиль не найден');
    let html=card(p);
    if(name!==me.handle)html+=status==='friend'?btn('chat:'+name,'Написать','hot'):status==='sent'?'<aside>Заявка отправлена</aside>':btn('add:'+name,status?'Принять заявку':'Добавить в друзья','hot');
    if(p.role==='artist'){
      const tracks=await request('/catalog?artist='+name);
      html+=discography(tracks);
    }
    if(status)html+=btn('remove:'+name,status==='friend'?'Удалить из друзей':'Отменить заявку','bare');
    if(page!=='person:'+name)return;
    paint('@'+esc(name),html,name===me.handle?'profile':'friends');decorate(p);
  }
  function discography(tracks){
    if(!tracks.length)return '<aside>Здесь появятся релизы артиста</aside>';
    return '<h2>Новые релизы</h2><div class="records">'+tracks.slice(0,8).map(t=>
      '<article>'+song(t)+'<small>'+esc(t.caption)+'</small></article>').join('')+'</div><h2>Популярное</h2>'+
      [...tracks].sort((a,b)=>b.played-a.played).slice(0,10).map(t=>song(t)+'<small>Прослушиваний · '+t.played+'</small>').join('');
  }
  let sendChat;
  function fitChat(){
    const height=window.visualViewport?.height||innerHeight;
    root.style.setProperty('--viewport',height+'px');
  }
  window.visualViewport?.addEventListener('resize',fitChat);
  async function chat(name){
    if(!/^[a-z0-9_]{1,24}$/.test(name))return;
    paint('@'+esc(name),`<aside id="streak"></aside><div class="chatlog" role="log" aria-label="Переписка"></div>
      <form data-form="chat" data-name="${name}"><div id="sendTrack"></div><div class="line">${field('text','Сообщение','text','required maxlength="1000" autocomplete="off"')}<button class="hot tiny" aria-label="Отправить">↑</button></div></form>`,'friends');
    const peer=contacts.find(u=>u.handle===name);
    if(peer){
      const header=el('header');
      header.className='nameplate '+sky(peer);
      el('header h1').innerHTML=face(peer)+'<span>'+esc(peer.name||peer.handle)+'</span>';
    }
    fitChat();renderShare(name);
    const box=el('.chatlog'), user=me.handle, entries=new Map(), outbox=new Map();
    let cursor=0, reading=false, initialized=false;
    function draw(force=false){
      if(!box.isConnected)return;
      const bottom=force||box.scrollHeight-box.scrollTop-box.clientHeight<64;
      const scroll=box.scrollTop;
      const all=[...[...entries.values()].sort((a,b)=>a.id-b.id),...outbox.values()];
      songList=[];
      box.innerHTML=all.map(m=>`<div class="bubble ${m.sender===user?'mine':''}">${esc(m.body.text)}${song(m.body.song)}
       <small>${m.failed?btn('retry:'+m.requestId,'Не отправлено · Повторить','bare'):m.id?new Date(m.time).toLocaleTimeString('ru',{hour:'2-digit',minute:'2-digit'}):'Отправляем…'}</small></div>`).join('')||'<aside>Напишите первое сообщение</aside>';
      box.scrollTop=bottom?box.scrollHeight:scroll;
    }
    function accept(m){
      entries.set(m.id,m);
      if(m.sender===user)outbox.delete(m.requestId);
    }
    async function deliver(m){
      m.failed=false;outbox.set(m.requestId,m);draw(true);
      try{
        const {message}=await request('/send',{to:name,...m.body,requestId:m.requestId});
        if(message)accept(message);
        else {outbox.delete(m.requestId);await read()}
      }catch(e){m.failed=true;if(box.isConnected)note(e.message)}
      draw();
    }
    sendChat=(body,retry)=>{
      if(!box.isConnected)return;
      const item=retry?outbox.get(retry):{sender:user,body,requestId:Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join('')};
      if(item)return deliver(item);
    };
    async function read(){
      if(reading||document.hidden||!box.isConnected)return;
      reading=true;
      try{
        const {streak,messages}=await request('/chat?to='+name+'&after='+cursor);
        if(!box.isConnected)return;
        const initial=!initialized;initialized=true;
        if(streak!==undefined)el('#streak').textContent=streak?'Серия · '+streak+' дн.':'Напишите друг другу, чтобы начать серию';
        if(!initial&&!messages.length)return;
        for(const m of messages){accept(m);cursor=Math.max(cursor,m.id)}
        draw(initial);
      }finally{reading=false}
    }
    timer=setInterval(()=>read().catch(e=>{if(box.isConnected)note(e.message)}),1500);await read();
  }
  let records=[];
  async function studio(index){
    if(me.role!=='artist')throw Error('Публиковать музыку могут только артисты');
    const target=page;
    records=await request('/catalog?artist='+me.handle);
    if(target!==page)return;
    const t=records[index];
    draft={};
    paint(t?'Карточка релиза':'Студия артиста',`
      <form data-form="studio" data-id="${esc(t?.id)}">
      <button class="coverPick" type="button" data-key="photo:cover"><img id="releaseImage" alt="" ${t?.cover?'src="'+media(t.cover)+'"':'hidden'}>Выбрать обложку</button>
      <input type=file hidden accept="image/*" id="photoPick">
      ${field('title','Название трека','text','required maxlength="150" value="'+esc(t?.title)+'"')}
      <textarea name="caption" placeholder="История трека" maxlength="240">${esc(t?.caption)}</textarea>
      ${t?'':'<label>Аудио · MP3 или M4A<input type=file name="track" required accept=".mp3,.m4a,audio/mpeg,audio/mp4"></label><label>Клип · MP4, по желанию<input type=file name="video" accept=".mp4,video/mp4"></label><small>До 32 МБ на файл. Клип играет без звука. Загружайте только свои работы.</small>'}
      <button class="hot">${t?'Сохранить карточку':'Опубликовать трек'}</button></form>
      ${t?'':'<h2>Мои релизы</h2>'+records.map((r,i)=>btn('studio:'+i,esc(r.title)+' · Изменить','entry')).join('')}`,t?'studio':'profile');
    el('#photoPick').onchange=e=>attempt(()=>photo(e.target.files[0]));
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
    clearInterval(timer);sendChat=null;songList=[];page=key;
    const id=++epoch;
    if(native&&['profile','edit','login','register'].includes(key))return send('profile');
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
      if(!session&&key.startsWith('person:'))return person(key.split(':')[1]);
      if(!session){auth(false);return}
      if(!me||key==='profile')me=await request('/me');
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
      if(action==='studio')return studio(name);
    });
  }
  root.onsubmit=e=>{
    e.preventDefault();
    const f=e.target,d=Object.fromEntries(new FormData(f)),name=f.dataset.name;
    if(f.dataset.form==='chat'){
      if(d.text.trim()){f.reset();f.elements.text.focus();sendChat({text:d.text})}
      return;
    }
    attempt(async()=>{
      switch(f.dataset.form){
        case 'auth':{
          if(d.email)d.version=2;
          const reply=await request(d.email?'/register':'/login',d);
          if(!f.isConnected)return;
          if(reply.challenge)return mailScreen('join',d,reply.challenge);
          return signedIn(reply);
        }
        case 'mail':return sendMail(d);
        case 'edit':await request('/profile',draft);return open('profile');
        case 'claim':await request('/claim',d);return open('profile');
        case 'role':await request('/role',{to:d.to,grant:d.role==='artist'});return note('Права обновлены');
        case 'search':{
          const matches=await request('/people?q='+encodeURIComponent(d.q));
          el('#matches').innerHTML=matches.map(row).join('')||'<aside>Никого не нашли</aside>';return;
        }
        case 'studio':{
          const id=f.dataset.id, cover=draft.cover||'';
          if(id)await request('/release',{id,title:d.title,caption:d.caption,cover});
          else{
            if(!d.track.size||Math.max(d.track.size,d.video?.size||0)>32*1024*1024)throw Error('Проверьте размер записи');
            note('Публикуем…');
            const clip=d.video?.size?(await request('/video',null,d.video)).id:'';
            await request('/upload?'+new URLSearchParams({title:d.title,caption:d.caption,cover,clip}),null,d.track);
          }
          if(f.isConnected)return open('person:'+me.handle);
          return;
        }
      }
    },e.submitter);
  };
  root.addEventListener('error',event=>{
    if(event.target.matches?.('.face img'))event.target.hidden=true;
  },true);
  let transfer;
  root.onclick=e=>{
    const button=e.target.closest('[data-key]');
    if(!button)return;
    const key=button.dataset.key,[action,a,b]=key.split(':');
    attempt(async()=>{
      switch(action){
        case 'login':case 'register':return auth(action==='register');
        case 'forgot':return mailScreen('reset');
        case 'confirmmail':return mailScreen('verify');
        case 'resend':return sendMail({},true);
        case 'logout':
          await request('/logout',{});session='';me=null;sharing=false;
          send('session','');send('avatar','');return open('profile');
        case 'play':return send('play',songList[+a]);
        case 'style':
          if(!Object.hasOwn(skies,a))return;
          for(const [key,value] of Object.entries({effect:a,frame:a,color:colors[a]})){
            draft[key]=value;el('[name='+key+']').value=value;
          }
          return preview();
        case 'clearphoto':
          if(Object.hasOwn(pictureKeys,a))delete draft[a];
          return preview();
        case 'photo':
          pending=a;
          if(native)return send('photo');
          return el('#photoPick').click();
        case 'favorite':case 'unpin':
          draft.favorite=action==='favorite'?current:null;return preview();
        case 'add':case 'remove':
          await request('/friend',{to:a,remove:action==='remove'});return open('friends');
        case 'retry':return sendChat(null,a);
        case 'send':return sendChat({song:current});
        case 'react':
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
    close(){clearInterval(cooldown);mail=null;clearInterval(timer);sendChat=null;root.classList.remove('conversation');epoch++;root.replaceChildren();page=null;session='';me=null;contacts=[];songList=[];draft=null;transfer=null},
    photo(base64){attempt(()=>photo(new Blob([Uint8Array.from(atob(base64),c=>c.charCodeAt(0))])))},
    error:note
  };
  if(native)send('ready');
})();
