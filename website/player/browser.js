'use strict';
(() => {
  const shead=document.createElement('header');
  shead.id='mobileHead';
  shead.innerHTML='<a href="/" aria-label="Сайт Echo"><img src="brand.png" alt="">Echo</a><button aria-label="Настройки">'+ic('gear')+'</button>';
  shead.querySelector('button').onclick=()=>go('settings');
  $('#content').before(shead);
  const localButton=document.createElement('button');
  localButton.className='webFiles';
  localButton.innerHTML=ic('folder')+'Добавить музыку';
  localButton.onclick=()=>addLocal('files').then(tracks=>{if(tracks.length)go('local')});
  $('.homeHeading').append(localButton);
  $('#q').placeholder='Трек или исполнитель';
  $('#smart').title='Подбирать похожие песни в библиотеке';
  $('#ymLogin').closest('.panel').hidden=false;
  $('#myFiles').innerHTML=ic('history')+'История';
  $('#myFiles').onclick=e=>{e.stopPropagation();go('history')};
  $('#providers').textContent='Музыкальные сервисы';
  $('#mixInput').placeholder='Исполнитель — Трек';
  $('#importer small').textContent='Echo найдёт песни среди ваших файлов и релизов Echo. Вставьте список или выберите JSON Spotify, CSV, M3U или TXT.';
  $('#mixFile').setAttribute('aria-label','Выбрать файл плейлиста');
  $('#miniTrack').title='Развернуть плеер';
  for(const [id,title] of Object.entries({waveGo:'Орбита',miniPlay:'Пауза или воспроизведение',miniMute:'Звук',miniPrev:'Назад',miniNext:'Далее',miniQueue:'Очередь'})){
    $('#'+id).setAttribute('aria-label',title);
  }
  api.showSettings=()=>{
    $('#v-settings').innerHTML=`<h3>Настройки</h3>
      <div class="webSettings">
        <button data-profile>Аккаунт Echo<span>›</span></button>
        <button data-do="theme">Плеер и текст песен<span>›</span></button>
        <button data-history>История прослушивания<span>›</span></button>
        <button data-do="files">Добавить аудиофайлы<span>＋</span></button>
        <p>Плейлисты, избранное и файлы хранятся в этом браузере. При очистке данных сайта они удалятся. На общем устройстве выходите из аккаунта после прослушивания.</p>
        <h4>Echo на главном экране</h4>
        <p>На iPhone откройте эту страницу в Safari, нажмите «Поделиться» и выберите «На экран Домой». На Android выберите «Добавить на главный экран» в меню браузера.</p>
        <a href="/#download">Скачать приложение</a>
      </div>`;
    $('[data-profile]').onclick=e=>{e.stopPropagation();go('profile')};
    $('[data-history]').onclick=e=>{e.stopPropagation();go('history')};
  };
  api.importLibrary=()=>{
    const input=$('#mixInput').value;
    const songs=spotifyLists(input)[+$('#pickMix').value]?.songs||parseSongs(input);
    const progress=$('#progress');
    const key=(a,b)=>normalizeSong(a)+'|'+normalizeSong(b);
    const available=new Map([...samples,...echoTracks,...savedTracks.values(),...S.local].map(t=>[key(t.artist,t.title),t]));
    const tracks=songs.map(([artist,title])=>available.get(key(artist,title))).filter(Boolean);
    if(!tracks.length){progress.textContent='Совпадений нет. Добавьте аудиофайлы или проверьте названия песен и артистов.';return}
    const title=$('#mixName').value.trim()||'Подборка '+(mixes.length+1);
    const mix={title,tracks};
    try{localStorage.setItem('echo.mixes',JSON.stringify([mix,...mixes]))}
    catch{progress.textContent='Недостаточно места в браузере';return}
    mixes.unshift(mix);renderMixes();$('#importer').reset();refreshImport();
    progress.textContent='Перенесено '+tracks.length+' из '+songs.length;
  };
  if('serviceWorker' in navigator){
    navigator.serviceWorker.register('worker.js',{scope:'./'}).catch(()=>toast('Без сети плеер может не открыться'));
  }
})();
