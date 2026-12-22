'use strict';
(() => {
  const dialog = $('#drawer'), sheet = $('#sheet'), notice = $('#notice');
  function show(title,html,back = true) {
    menu.hidden = true;
    $('#sheetTitle').textContent = title;
    $('#return').hidden = !back;
    sheet.innerHTML = html;
    notice.textContent = '';
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
  }
  $('#closeSheet').onclick = () => dialog.close();
  dialog.onclose = () => { sheet.replaceChildren(); };
  const action = (id, text) => '<button class="option" id="'+id+'">'+esc(text)+'<span>›</span></button>';
  const primary = (id,text) => '<button class="primary" id="'+id+'">'+esc(text)+'</button>';
  const jpg = encoded => 'data:image/jpeg;base64,' + encoded;
  async function crop(file,width) {
    if (file.size > 15000000) throw new Error('Максимальный размер 15 МБ');
    const image = await createImageBitmap(file);
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = 320;
    const scale = Math.max(width/image.width,320/image.height), w = scale*image.width, h = scale*image.height;
    canvas.getContext('2d').drawImage(image,(width-w)/2,(320-h)/2,w,h);
    image.close();
    return canvas.toDataURL('image/jpeg',.75).split(',')[1];
  }
  const palettes = [['#9849ba','#e53e56','#ff997b'],['#2654e7','#009581','#79ffe3'],['#7253ff','#210854','#deb5ff'],['#fd5f27','#841e6d','#ffdb60'],['#111111','#000000','#ffffff']];
  const theme = {layout:'poster',video:true,first:palettes[0][0],second:palettes[0][1],accent:palettes[0][2],dim:38,blur:0,speed:8,radius:16,
    centered:true,source:true,remaining:true,filled:true,panel:32,titleSize:39,glow:10,glowColor:'#ffd9ca',lyricSize:30,entrance:'rise',
    scale:100,art:true,motion:true,rounded:false, ...load('echo.look',{})};
  let wallURL = '', stillURL = '';
  const reduced = matchMedia('(prefers-reduced-motion:reduce)');
  function applyLook() {
    const root = document.documentElement.style;
    for (const [key,value] of Object.entries({sun:theme.accent,first:theme.first,second:theme.second,
      panel:theme.panel/100,titleSize:theme.titleSize+'px',glow:theme.glow+'px',glowColor:theme.glowColor,lyricSize:theme.lyricSize+'px',
      dim:theme.dim/100,blur:theme.blur+'px',speed:theme.speed+'s',radius:theme.radius+'px',size:theme.scale/100})) {
      root.setProperty('--'+key,value);
    }
    document.body.dataset.layout = theme.layout;
    document.body.dataset.video=theme.video?'on':'off';
    document.body.dataset.entrance = theme.entrance;
    for (const option of ['centered','source','remaining','filled']) document.body.classList.toggle(option,theme[option]);
    const still = reduced.matches || !theme.motion;
    document.body.classList.toggle('still',still);
    document.body.classList.toggle('no-art',!theme.art);
    document.body.classList.toggle('rounded',theme.rounded);
    $('#wall').hidden = !wallURL;
    if (wallURL) $('#wall').src = still && stillURL ? stillURL : wallURL;
    else $('#wall').removeAttribute('src');
    if ($('#preview')) $('#preview').style.backgroundImage = wallURL ? 'url('+$('#wall').src+')' : '';
    save('echo.look',theme);
  }
  reduced.onchange = applyLook;
  async function wallpaper(file,write = false) {
    if (file && file.size > 15000000) throw new Error('Файл больше 15 МБ');
    const still = file?.type === 'image/gif' ? await crop(file,640) : '';
    if (file && !still) (await createImageBitmap(file)).close();
    const db = await new Promise((resolve,reject) => {
      const req = indexedDB.open('echo-theme',1);
      req.onupgradeneeded = () => req.result.createObjectStore('pictures');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const result = await new Promise((resolve,reject) => {
      const tx = db.transaction('pictures',write ? 'readwrite' : 'readonly');
      const store = tx.objectStore('pictures');
      if (write) store.put({file,still},'wall');
      const req = store.get('wall');
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () => reject(tx.error);
    });
    db.close();
    if (wallURL) URL.revokeObjectURL(wallURL);
    wallURL = result?.file ? URL.createObjectURL(result.file) : '';
    stillURL = result?.still ? jpg(result.still) : '';
    applyLook();
  }
  function customize() {
    const setting = (key,title,type='checkbox',limits='') => '<label>'+title+'<input type="'+type+'" name="'+key+'" '+limits+
      (type === 'checkbox' ? (theme[key] ? ' checked' : '') : ' value="'+theme[key]+'"')+'></label>';
    show('Оформление',`<div id="preview"></div><div id="palette">${palettes.map(([a,b],i) =>
      '<button aria-label="Палитра '+(i+1)+'" data-color="'+i+'" style="background:linear-gradient(140deg,'+a+','+b+')"></button>').join('')}</div>
      <div id="tuning"><label>Вид плеера<select name="layout"><option value="card">Карточка</option><option value="poster">Постер</option><option value="gradient">Градиент</option></select></label>
        <label>Цвета обложки<input type="checkbox" name="dynbg" ${S.settings.dynbg ? 'checked' : ''}></label>
        ${setting('accent','Акцент','color')}${setting('first','Градиент · начало','color')}${setting('second','Градиент · конец','color')}
        <h5>Управление</h5>
        ${setting('centered','Название по центру')}${setting('source','Источник песни')}${setting('filled','Заливка кнопки паузы')}${setting('remaining','Оставшееся время')}
        ${setting('panel','Затемнение панели','range','min="0" max="85"')}${setting('titleSize','Размер названия','range','min="24" max="54"')}
        <h5>Слова песни</h5>
        ${setting('glowColor','Подсветка','color')}${setting('glow','Свечение','range','max="22"')}${setting('lyricSize','Кегль','range','min="17" max="46"')}
        <label>Появление слов<select name="entrance"><option value="rise">Подъём</option><option value="zoom">Увеличение</option><option value="fade">Плавно</option><option value="none">Без анимации</option></select></label>
        <small>Без меток слов время рассчитывается по длине строки.</small>
        <h5>Фон плеера</h5><input id="gif" type="file" accept="image/gif,image/png,image/jpeg,image/webp">
        <button class="pill glass" id="resetWall">Убрать фон</button>
        ${setting('dim','Затемнение','range','min="15" max="90"')}${setting('blur','Размытие','range','max="32"')}
        ${setting('video','Клипы в режиме «Постер»')}${setting('motion','Анимация')}${setting('speed','Период перелива','range','min="3" max="20"')}
        ${setting('art','Показывать обложку')}${setting('radius','Скругление','range','max="260"')}
        ${setting('scale','Размер','range','min="55" max="100"')}${setting('rounded','Округлый шрифт')}
      </div>`);
    applyLook();
    $('[name=layout]').value=theme.layout;
    $('[name=entrance]').value = theme.entrance;
    $('#palette').onclick = e => {
      if (e.target.dataset.color == null) return;
      [theme.first,theme.second,theme.accent] = palettes[e.target.dataset.color];
      S.settings.dynbg = false; saveSettings(); applySettings(); customize();
    };
    $('#tuning').oninput = e => {
      const input = e.target;
      if (!input.name) return;
      if (input.name === 'dynbg') {
        S.settings.dynbg = input.checked; saveSettings(); applySettings();
        if (cur()) setCover(cur(),P.token);
      } else {
        if (['first','second'].includes(input.name)) {
          S.settings.dynbg = false; $('[name=dynbg]').checked = false; saveSettings(); applySettings();
        }
        theme[input.name] = input.type === 'checkbox' ? input.checked : input.value;
      }
      applyLook();
    };
    $('#gif').onchange = e => wallpaper(e.target.files[0],true).then(()=>{theme.layout='gradient';customize()}).catch(e => notice.textContent = errMsg(e));
    $('#resetWall').onclick = () => wallpaper(null,true);
  }
  $('#look').onclick = customize;
  applyLook();
  wallpaper().catch(() => toast('Не удалось загрузить фон'));
  const host='https://echo-music-bart.roamingchime16.chatgpt.site';
  let token='', sharing=load('echo.broadcast',false);
  const loaded=Promise.resolve(api.echoSession?.()).then(t=>{token=t||''});
  const track=()=>{
    const t=cur();
    return t&&['ym','echo'].includes(t.source)?{id:String(t.id),artist:t.artist,title:t.title}:null;
  };
  async function call(path,body){
    const res=await fetch(host+path,{method:body?'POST':'GET',headers:{'X-Echo-Session':token},body:body?JSON.stringify(body):undefined});
    const result=await res.json();
    if(!res.ok)throw Error(result.error||'Ошибка Echo');
    return result;
  }
  loaded.then(async()=>{
    const initial=token;
    if(!initial)return;
    try{
      const info=await call('/me');
      if(initial===token)window.echoCommand('avatar',info.avatar);
    }catch{/* Offline startup keeps the local library available. */}
  });
  async function presence(clear=false){
    await loaded;
    if(token&&(sharing||clear))call('/presence',{song:sharing&&!audio.paused?track():null}).catch(()=>{});
  }
  setInterval(presence,40000);
  onMain('pause',()=>presence());
  onMain('playing',()=>{
    audio.playbackRate=rate;
    presence();
    if(cur()?.source==='echo'&&token)call('/played',{id:cur().id}).catch(()=>{});
    if(S.view==='friends')echoHub.track(track());
  });
  const hub=async page=>{
    await loaded;
    S.section=page==='profile'||page.startsWith('person:')?'profile':'friends';S.navTok++;
    showView('friends');
    echoHub.close();
    echoHub.open(page,token,track(),sharing);
  };
  window.echoCommand=async (action,value)=>{
    try{
      switch(action){
        case 'session':
          if(token!==value){ clearAccount(true); }
          token=value;sharing=false;save('echo.broadcast',false);
          await api.echoSession?.(value);await readDownloads();break;
        case 'avatar':
          $('#avatarPhoto').style.background=value?'center / cover url('+host+'/media/'+value+')':'';
          $('#avatarPhoto').innerHTML=value?'':ic('user');break;
        case 'sharing':sharing=value;save('echo.broadcast',value);presence(true);break;
        case 'play':
          if(/^echo:[a-f0-9]{64}$/.test(value.id)){
            setQueue([{...value,source:'echo',cover:value.cover?host+'/media/'+value.cover:null,available:true,duration:0}]);
          }else if(/^\d+$/.test(value.id)){
            if(!S.user&&!await doLogin())return;
            const tracks=await api.ym('tracksByIds',[value.id]);
            if(!tracks.length)throw Error('Трек недоступен');
            setQueue(tracks);
          }
          break;
        case 'settings':go('settings');break;
        case 'url':await api.openService(value);break;
        case 'pause':audio.pause();break;
        case 'import':setTab('library');
          if(value){$('#mixName').value=value.title;$('#mixInput').value=value.text;refreshImport()}
          $('#importer').scrollIntoView();break;
      }
    }catch(error){toast(errMsg(error))}
  };
  window.addEventListener('echo-friends',()=>hub('friends'));
  window.openEchoArtist=name=>hub('person:'+name);
  $('#people').onclick=()=>hub('catalog');
  $('#avatar').onclick=()=>hub('profile');
  $('#providers').onclick=()=>hub('services');
  $('#return').onclick=()=>dialog.close();
  $('#pin').onclick=async()=>{
    menu.hidden=true;
    if(!track())return toast('Выберите трек из каталога');
    if(!token)return hub('profile');
    try{
      const info=await call('/me');
      await call('/profile',{color:'#ff997b',...info,favorite:track()});
      toast('Трек закреплён в профиле');
    }catch(error){toast(errMsg(error))}
  };
  $('#orbitBack').onclick=()=>cur()?prev():startDefault();
  $('#orbitNext').onclick=()=>cur()?next(false):startDefault();
  let rate=1;
  $('#speedMode').onclick=()=>{
    const steps=[1,1.25,1.5,2,.75];
    rate=steps[(steps.indexOf(rate)+1)%steps.length];
    audio.playbackRate=rate;
    $('#speedMode').textContent=rate+'×';
  };
  $('#focusMode').onclick=()=>document.body.classList.add('quiet');
  $('#cover').onclick=()=>document.body.classList.add('quiet');
  document.addEventListener('click',e=>{
    if(!document.body.classList.contains('quiet'))return;
    e.stopPropagation();e.preventDefault();document.body.classList.remove('quiet');
  },true);
  function persistMix(list) {
    try{localStorage.setItem('echo.mixes',JSON.stringify(list))}
    catch{notice.textContent='Недостаточно места. Попробуйте обложку поменьше.';return false}
    mixes.splice(0,mixes.length,...list);
    renderMixes();
    if(S.view==='grid')drawAlbums();
    return true;
  }
  window.editMix=(index,add=false)=>{
    const original=mixes[index]||{title:'',tracks:[]};
    const mix={...original,tracks:original.tracks.slice()};
    if(add&&cur())mix.tracks.push(cur());
    show(index<0?'Новый плейлист':'Изменить плейлист',
      '<form id="editMix"><div id="coverSample"></div><input type=file id="artFile" hidden accept="image/*">'+
      '<button type=button class="option" id="chooseArt">Выбрать обложку</button><button type=button id="noArt" class="option">Автообложка</button>'+
      '<input id="albumName" required maxlength="90" aria-label="Название" placeholder="Название" value="'+esc(mix.title)+'">'+
      '<div id="editRows"></div><button id="saveAlbum" class="primary">Сохранить</button></form>'+
      (index<0?'':'<button id="deleteAlbum" class="option">Удалить плейлист</button>'),false);
    const form=$('#editMix');
    const sample=()=>{$('#coverSample').innerHTML=mixArt(mix);$('#noArt').hidden=!mix.cover};
    function list(){
      sample();
      $('#editRows').innerHTML=mix.tracks.map((t,i)=>'<button type=button class="option" data-drop="'+i+'">'+esc(t.title)+' <span>×</span></button>').join('');
    }
    list();
    $('#albumName').oninput=e=>{mix.title=e.target.value.trim();sample()};
    $('#editRows').onclick=e=>{
      const b=e.target.closest('[data-drop]');if(!b)return;
      mix.tracks.splice(+b.dataset.drop,1);list();
    };
    $('#chooseArt').onclick=()=>$('#artFile').click();
    $('#noArt').onclick=()=>{delete mix.cover;sample()};
    $('#artFile').onchange=async e=>{
      const file=e.target.files[0];if(!file)return;
      const saveButton=$('#saveAlbum');saveButton.disabled=true;
      try{
        const jpg=await crop(file,320);
        if(form.isConnected){mix.cover='data:image/jpeg;base64,'+jpg;sample()}
      }catch{notice.textContent='Не удалось открыть изображение. Выберите фото до 15 МБ.'}
      finally{saveButton.disabled=false}
    };
    form.onsubmit=e=>{
      e.preventDefault();
      if(!mix.title||$('#saveAlbum').disabled)return;
      const list=mixes.slice();
      if(index===-1)list.unshift(mix);else list[index]=mix;
      if(!persistMix(list))return;
      dialog.close();
      if(S.view==='list'&&!add)showMix(index);
    };
    if(index>=0)$('#deleteAlbum').onclick=()=>{
      if(!confirm('Удалить «'+mix.title+'» из Echo?'))return;
      if(persistMix(mixes.filter((_,i)=>i!==index))){dialog.close();go('playlists')}
    };
    if(index===-1)$('#albumName').focus();
  };
  $('#createMix').onclick=()=>editMix(-1);
  $('#addMix').onclick=()=>{
    show('В плейлист',primary('make','Новый плейлист')+mixes.map((m,i)=>action('mix'+i,m.title)).join(''),false);
    $('#make').onclick=()=>editMix(-1,true);
    mixes.forEach((m,i)=>$('#mix'+i).onclick=()=>{
      const song=cur();if(!song)return;
      const list=mixes.slice();
      if(!m.tracks.some(t=>t.id===song.id))list[i]={...m,tracks:[...m.tracks,song]};
      if(persistMix(list))dialog.close();
    });
  };
  const intro=$('#welcome');
  function finish(dest){
    save('echo.setup6',true);intro.close();
    if(dest==='profile')hub('profile');
    if(dest==='yandex')doLogin().then(ok=>{if(ok)go('wave')});
    if(['deezer','spotify','youtube','soundcloud'].includes(dest))hub('services:'+dest);
    if(dest==='import')setTab('library');
  }
  function welcome(step=0){
    const titles=['Это Echo','Твой плеер','Твоя музыка'];
    const copy=['Собирай музыку, открывай новые релизы и делись треками с друзьями.','Выбери вид и цвет. Всё можно изменить позже.','Выбери сервис. Чтобы сохранить подключение, сначала войди в Echo.'];
    intro.innerHTML=`<article><div class="steps">${[0,1,2].map(n=>'<i class="'+(step===n?'chosen':'')+'"></i>').join('')}</div>
      <div ${step===2?'hidden':''} class="demo ${step===1?theme.layout:'brand'}"><img src="orbit.jpg" alt="Echo">${step===1?'<div>'+ic('prev')+ic('play')+ic('next')+'</div>':''}</div>
      <h2>${titles[step]}</h2><p>${copy[step]}</p>
      ${step===1?'<div class="choices">'+['card','poster','gradient'].map((m,i)=>'<button data-layout="'+m+'" aria-pressed="'+(theme.layout===m)+'">'+['Карточка','Постер','Градиент'][i]+'</button>').join('')+'</div><div class="choices">'+palettes.map(([a,b],i)=>'<button aria-label="Палитра '+(i+1)+'" style="background:linear-gradient(120deg,'+a+','+b+')" data-tone="'+i+'"></button>').join('')+'</div>':''}
      ${step===2?action('join','Мой аккаунт Echo')+Object.entries({yandex:'Яндекс Музыка',spotify:'Spotify',youtube:'YouTube Music',soundcloud:'SoundCloud',deezer:'Deezer'}).map(([v,n])=>action('join-'+v,n)).join('')+action('bring','Перенести из файла'):''}
      ${primary('continue',step===2?'На главную':'Продолжить')}
      <button id="skip">${step?'Назад':'Пропустить'}</button></article>`;
    if(!intro.open)intro.showModal();
    $('#skip').onclick=()=>step?welcome(step-1):finish();
    $('#continue').onclick=()=>step===2?finish():welcome(step+1);
    if(step===2){
      intro.querySelectorAll('[id^=join-]').forEach(bt=>bt.onclick=()=>finish(bt.id.slice(5)));
      $('#join').onclick=()=>finish('profile');
      $('#bring').onclick=()=>finish('import');
    }
    intro.querySelectorAll('.choices button').forEach(button=>button.onclick=()=>{
      if(button.dataset.layout)theme.layout=button.dataset.layout;
      else {
        [theme.first,theme.second,theme.accent]=palettes[+button.dataset.tone];
        S.settings.dynbg=false;saveSettings();applySettings();
      }
      applyLook();welcome(1);
    });
  }
  intro.oncancel=()=>finish();
  if(!api.browser&&!load('echo.setup6',false))welcome();
})();
