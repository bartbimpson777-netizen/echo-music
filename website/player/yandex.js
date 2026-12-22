'use strict';
// Accept only known Yandex Music paths. Never relay OAuth credentials, fetch
// private metadata, or load arbitrary iframe URLs from pasted HTML.
(() => {
  const origin='https://music.yandex.ru';
  const id='[0-9]{1,20}';
  const owner='[a-zA-Z0-9_.-]{1,128}';
  const uuid='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
  const match=(s,pattern)=>s.match(new RegExp('^'+pattern+'/?$','i'));
  const search=query=>origin+'/search?text='+encodeURIComponent(query);
  function parse(value){
    const text=String(value||'').trim();
    if(!text)return {error:'Введите название песни или вставьте ссылку.'};
    if(text.length>5000)return {error:'Ссылка слишком длинная. Скопируйте её заново из меню «Поделиться».'};
    let raw=text;
    if(/^<iframe\b/i.test(raw)){
      const src=raw.match(/^<iframe\b[^>]*\ssrc\s*=\s*(["'])(.*?)\1/i);
      if(!src)return {error:'Вставьте ссылку из HTML-кода виджета Яндекс Музыки.'};
      raw=src[2].replace(/&amp;/g,'&');
    }
    else if(/^music\.yandex\.ru\//i.test(raw))raw='https://'+raw;
    else if(!/^[a-z][a-z0-9+.-]*:|^\/\/|^</i.test(raw)){
      if(raw.length>250)return {error:'Укажите название песни или исполнителя до 250 символов.'};
      return {kind:'search',url:search(raw)};
    }
    let url;
    try{url=new URL(raw)}catch{return {error:'Скопируйте корректную ссылку с Яндекс Музыки.'}}
    if(url.origin!==origin||url.username||url.password)
      return {error:'Поддерживаются только ссылки https://music.yandex.ru.'};
    const track=(album,track)=>({kind:'track',url:origin+'/album/'+album+'/track/'+track,embed:origin+'/iframe/#track/'+track+'/'+album});
    const album=num=>({kind:'album',url:origin+'/album/'+num,embed:origin+'/iframe/#album/'+num});
    const playlist=(user,kind)=>({kind:'playlist',url:origin+'/users/'+user+'/playlists/'+kind,embed:origin+'/iframe/#playlist/'+user+'/'+kind});
    const modern=key=>({kind:'playlist',url:origin+'/playlists/'+key});
    let m;
    if(url.pathname==='/iframe/'||url.pathname==='/iframe'){
      if(url.hash.includes('?'))url.hash=url.hash.split('?')[0];
      if(m=match(url.hash,'#track/('+id+')/('+id+')'))return track(m[2],m[1]);
      if(m=match(url.hash,'#album/('+id+')'))return album(m[1]);
      if(m=match(url.hash,'#playlist/('+owner+')/('+id+')'))return playlist(m[1],m[2]);
      if(m=match(url.hash,'#playlist/('+uuid+')'))return {...modern(m[1]),embed:origin+'/iframe/#playlist/'+m[1]};
      return {error:'Этот формат виджета не поддерживается. Скопируйте обычную ссылку на музыку.'};
    }
    const p=url.pathname;
    if(m=match(p,'/album/('+id+')/track/('+id+')'))return track(m[1],m[2]);
    if(m=match(p,'/album/('+id+')'))return album(m[1]);
    if(m=match(p,'/users/('+owner+')/playlists/('+id+')'))return playlist(m[1],m[2]);
    if(m=match(p,'/playlists/('+uuid+')'))return modern(m[1]);
    // Track-only links, artist pages, chart, collection and new short links
    // are still useful as native links; don't invent unknown iframe IDs.
    if(p==='/search')return {kind:'search',url:search(String(url.searchParams.get('text')||'').slice(0,250))};
    return {kind:'external',url:origin+p};
  }
  globalThis.EchoYandexLinks=Object.freeze({parse,search});
  if(typeof document==='undefined')return;
  const panel=$('#v-yandex'),input=$('#ymInput'),form=$('#ymForm'),error=$('#ymError');
  const result=$('#ymResult'),frame=$('#ymFrame'),status=$('#ymStatus'),external=$('#ymExternal');
  const titles={track:'Трек',album:'Альбом',playlist:'Плейлист',search:'Поиск',external:'Яндекс Музыка'};
  function clear(){
    frame.replaceChildren();result.hidden=true;status.textContent='';
    error.textContent='';input.removeAttribute('aria-invalid');
  }
  // An invisible cross-origin player would be hard to stop. Remove it when
  // navigating away, or resuming Echo's own audio; never mix the sources.
  // Add this surface through the browser adapter. Native Echo's shared
  // renderer and its release builds stay unchanged.
  VIEWS.push('yandex');
  const baseShowView=showView,baseGo=go,baseRenderTabs=renderTabs,baseOpenSources=openSources;
  let pageTitle='Echo Player';
  showView=view=>{
    if(S.view==='yandex'&&view!=='yandex'){
      clear();
      if(document.title==='Яндекс Музыка — Echo')document.title=pageTitle;
    }
    baseShowView(view);
  };
  renderTabs=()=>{
    baseRenderTabs();
    if(S.section==='yandex'){
      $('#connect').classList.add('active');$('#connect').setAttribute('aria-current','page');
    }
  };
  openSources=()=>{baseOpenSources();$('#ymLogin').textContent='Открыть Яндекс Музыку'};
  go=section=>{
    if(section!=='yandex')return baseGo(section);
    if(S.view!=='yandex')pageTitle=document.title;
    S.backStack=[];S.section='yandex';S.navTok++;renderNav();showView('yandex');
    document.title='Яндекс Музыка — Echo';panel.scrollTop=0;$('#ymHeading').focus({preventScroll:true});
  };
  function show(target,openSearch=false){
    clear();
    if(target.error){
      error.textContent=target.error;input.setAttribute('aria-invalid','true');input.focus();return;
    }
    $('#ymResultTitle').textContent=titles[target.kind]||'Плеер Яндекса';
    external.href=target.url;
    result.hidden=false;
    if(target.embed){
      ++P.token;cancelStandby();audio.pause();
      const player=document.createElement('iframe');
      player.title='Официальный плеер Яндекс Музыки';
      player.src=target.embed;
      player.height=target.kind==='track'?'200':'480';
      player.allow='autoplay; encrypted-media';
      player.referrerPolicy='no-referrer';
      frame.append(player);
      status.textContent='Управляйте воспроизведением в виджете Яндекса.';
      return;
    }
    if(target.kind==='search'){
      external.textContent='Открыть результаты поиска в Яндекс Музыке';
      status.textContent='Найдите запись в Яндексе, затем скопируйте её ссылку из меню «Поделиться», чтобы слушать в Echo.';
      if(openSearch)window.open(target.url,'_blank','noopener,noreferrer');
    }else{
      external.textContent='Открыть в Яндекс Музыке';
      status.textContent=target.kind==='playlist'?'Для этой ссылки нужен HTML-код виджета из меню «Поделиться». Если его нет, слушайте плейлист в Яндексе.':'Эту страницу можно открыть в Яндекс Музыке. Для встроенного плеера скопируйте ссылку с альбомом и треком или HTML-код виджета.';
    }
  }
  form.addEventListener('submit',e=>{
    e.preventDefault();
    external.textContent='Открыть в Яндекс Музыке';
    show(parse(input.value),true);
  });
  input.addEventListener('input',()=>{error.textContent='';input.removeAttribute('aria-invalid')});
  $('#ymClose').onclick=()=>{clear();input.focus()};
  $('#ymBack').onclick=()=>{go('sources');$('#ymLogin').focus()};
  onMain('play',()=>{if(frame.firstChild)clear()});
  function enter(query=''){
    go('yandex');
    if(query){
      input.value=query;
      // Preserve direct links and prefill text search without opening a new tab.
      external.textContent='Открыть в Яндекс Музыке';
      show(parse(query));
    }
  }
  const sourceCard=$('#ymLogin').closest('.panel');
  sourceCard.hidden=false;
  const detail=document.createElement('p');
  detail.className='ym-source-detail';detail.textContent='Слушайте записи через официальный плеер Яндекса.';
  $('#ymLogin').before(detail);
  $('#ymLogin').onclick=()=>enter();
  const home=document.createElement('button');
  home.className='ym-home';
  home.innerHTML='<span class="ym-mark" aria-hidden="true">'+ic('music')+'</span><span class="ym-home-copy"><strong>Яндекс Музыка</strong><small>Каталог и официальный плеер</small></span><span aria-hidden="true">›</span>';
  home.onclick=()=>enter();
  $('#shelf').before(home);
  const searchButton=document.createElement('button');
  searchButton.className='ym-search';
  searchButton.type='button';
  searchButton.innerHTML=ic('search')+'<span>Поиск в Яндекс Музыке</span><span aria-hidden="true">›</span>';
  searchButton.onclick=()=>enter($('#q').value.trim());
  $('.queryBar').after(searchButton);
})();
