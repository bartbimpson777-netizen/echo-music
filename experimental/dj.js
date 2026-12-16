'use strict';
(()=>{
  const dialog=$('#mixer');
  let context, Shift, decks=[], resume=false, frameId;
  const controls=(id,min,max,step,v,title)=>`<label class="fxRow">${title}<input type="range" min="${min}" max="${max}" step="${step}" value="${v}" data-fx="${id}"><output></output></label>`;
  function channel(key){
    return `<section class="deck deck${key}">
      <header><b>${key}</b><strong>Выберите трек</strong><label class="pill" title="Открыть файл">＋<input type="file" accept="audio/*" hidden></label></header>
      <select aria-label="Трек из очереди"><option value="">Из очереди</option>${S.queue.map((t,i)=>'<option value="'+i+'">'+esc(t.title)+' · '+esc(t.artist)+'</option>').join('')}</select>
      <canvas width="820" height="132" title="Перемотка"></canvas>
      <nav><button data-transport="toggle" aria-label="Играть">${ic('play')}</button><button data-transport="cue">Cue</button><button data-transport="reverse">Реверс</button><button data-transport="loop">Цикл</button><button data-transport="reset">Сброс</button></nav>
      ${controls('tempo',.5,2,.05,1,'Темп')}${controls('pitch',-12,12,1,0,'Питч')}${controls('room',0,70,1,0,'Реверб')}
      <small role="status">Аудиофайл или трек из очереди</small></section>`;
  }
  function createDeck(root){
    const $d=sel=>root.querySelector(sel);
    const gain=context.createGain(), dry=context.createGain(), wet=context.createGain(), room=context.createConvolver();
    const impulse=context.createBuffer(2,Math.floor(context.sampleRate*1.6),context.sampleRate);
    for(let i=0;i<2;i++){
      const data=impulse.getChannelData(i);
      for(let j=0;j<data.length;j++)data[j]=(2*Math.random()-1)*Math.pow(1-j/data.length,3);
    }
    room.buffer=impulse;
    dry.connect(gain);room.connect(wet);wet.connect(gain);gain.connect(context.destination);
    const status=$d('small'),canvas=$d('canvas'),ctx=canvas.getContext('2d');
    const ink=getComputedStyle(root).getPropertyValue('--deck');
    let slot=0,buf,peaks=[],player,running=false,loop=false,reversed=false;
    const button=k=>$d('[data-transport="'+k+'"]');
    function effects(){
      const tempo=+$d('[data-fx=tempo]').value,pitch=+$d('[data-fx=pitch]').value,amount=+$d('[data-fx=room]').value;
      $d('[data-fx=tempo]').nextElementSibling.textContent=tempo.toFixed(2)+'×';
      $d('[data-fx=pitch]').nextElementSibling.textContent=(pitch>0?'+':'')+pitch;
      $d('[data-fx=room]').nextElementSibling.textContent=amount+'%';
      if(player){player.tempo=tempo;player.pitchSemitones=pitch}
      wet.gain.setTargetAtTime(amount/100,context.currentTime,.015);
      dry.gain.setTargetAtTime(1-amount/200,context.currentTime,.015);
    }
    function reset(){
      for(const field of root.querySelectorAll('[data-fx]'))field.value=field.defaultValue;
      effects();
    }
    function pause(){
      if(running)player.disconnect();
      running=false;
      button('toggle').innerHTML=ic('play');
    }
    function start(){
      if(!player||running)return;
      context.resume();
      player.connect(dry);player.connect(room);
      running=true;button('toggle').innerHTML=ic('pause');
    }
    function seek(fraction,play=running){
      pause();
      const p=new Shift(context,buf,2048,()=>{
        if(player===p&&running)seek(0,loop);
      });
      player=p;player.percentagePlayed=Math.max(0,Math.min(.999,fraction));
      effects();if(play)start();
    }
    function draw(){
      ctx.clearRect(0,0,canvas.width,canvas.height);
      const played=(player?.percentagePlayed||0)/100;
      for(let i=0;i<164;i++){
        const amp=peaks[reversed?163-i:i]||2;
        ctx.fillStyle=ink;
        ctx.globalAlpha=i/164<played?1:.32;
        ctx.fillRect(i*5,66-amp,3,2*amp);
      }
    }
    async function read(file,t){
      const id=++slot;
      pause();buf=null;player=null;peaks=[];
      status.textContent='Готовим дорожку…';
      try{
        let bytes;
        if(file){
          if(file.size>64*1024*1024)throw Error('Файл больше 64 МБ');
          bytes=await file.arrayBuffer();
        }else{
          const source=await sourceFor(t);
          if(source.kind==='hls')throw Error('Этот поток не поддерживает микс');
          const res=await fetch(source.url,{credentials:'omit'});
          if(!res.ok||Number(res.headers.get('content-length'))>64*1024*1024)throw Error('Не удалось прочитать файл');
          bytes=await res.arrayBuffer();
        }
        if(bytes.byteLength>64*1024*1024)throw Error('Файл больше 64 МБ');
        const decoded=await context.decodeAudioData(bytes);
        if(id!==slot||!dialog.open)return;
        if(decoded.duration>420)throw Error('Выберите трек до 7 минут');
        buf=decoded;
        const samples=buf.getChannelData(0);
        const size=Math.floor(samples.length/164);
        for(let i=0;i<164;i++){
          let peak=0;
          for(let j=i*size;j<(i+1)*size;j+=Math.max(1,Math.floor(size/220)))peak=Math.max(peak,Math.abs(samples[j]));
          peaks.push(Math.max(2,Math.sqrt(peak)*63));
        }
        reversed=false;button('reverse').ariaPressed='false';
        $d('strong').textContent=file?file.name:t.title;
        reset();seek(0,false);
        status.textContent=fmt(buf.duration)+' · Нажмите на волну для перемотки';
      }catch(e){if(id===slot){status.textContent='Выберите доступный аудиофайл · '+errMsg(e);$d('strong').textContent='Нет трека'}}
    }
    $d('input[type=file]').onchange=e=>{if(e.target.files[0])read(e.target.files[0]);e.target.value=''};
    $d('select').onchange=e=>{const t=S.queue[e.target.value];if(t)read(null,t);e.target.value=''};
    canvas.onclick=e=>{if(buf)seek(e.offsetX/canvas.clientWidth)};
    root.querySelectorAll('[data-fx]').forEach(i=>i.oninput=effects);
    button('toggle').onclick=()=>running?pause():start();
    button('cue').onclick=()=>{if(buf)seek(0,false)};
    button('loop').onclick=()=>{loop=!loop;button('loop').ariaPressed=String(loop)};
    button('reset').onclick=reset;
    button('reverse').onclick=()=>{
      if(!buf)return;
      const at=player.percentagePlayed/100;
      const play=running;
      pause();
      for(let i=0;i<buf.numberOfChannels;i++)buf.getChannelData(i).reverse();
      reversed=!reversed;button('reverse').ariaPressed=String(reversed);
      seek(at>.01?1-at:0,play);
    };
    reset();
    return {gain,draw,stop(){slot++;pause();player=null;buf=null;gain.disconnect()}};
  }
  function balance(){
    const theta=+$('#balance').value*Math.PI/2;
    decks[0].gain.gain.setTargetAtTime(Math.cos(theta)*.85,context.currentTime,.01);
    decks[1].gain.gain.setTargetAtTime(Math.sin(theta)*.85,context.currentTime,.01);
  }
  function draw(){
    for(const deck of decks)deck.draw();
    frameId=requestAnimationFrame(draw);
  }
  async function open(){
    resume=!audio.paused;audio.pause();
    dialog.innerHTML=`<header><h2>DJ-режим</h2><button class="pill" id="djClose">Готово</button></header>
     <label class="autoFade">Переход между треками<input type="range" value="${fadeSeconds}" id="fadeSecs" min="0" max="12"><output id="fadeTime"></output></label>
     <div class="decks">${channel('A')}${channel('B')}</div>
     <label class="balance">A<input id="balance" aria-label="Баланс дек" type="range" min="0" max="1" step=".001" value=".5">B</label>`;
    dialog.showModal();
    $('#djClose').onclick=()=>dialog.close();
    $('#fadeSecs').oninput=e=>{
      fadeSeconds=+e.target.value;save('echo.crossfade',fadeSeconds);
      $('#fadeTime').textContent=fadeSeconds?fadeSeconds+' с':'Выкл';
      cancelStandby();
    };
    $('#fadeSecs').dispatchEvent(new Event('input'));
    try{
      context=new AudioContext();
      Shift=(await import('../node_modules/soundtouchjs/dist/soundtouch.js')).PitchShifter;
      if(!dialog.open)return;
      decks=[createDeck($('.deckA')),createDeck($('.deckB'))];
      $('#balance').oninput=balance;balance();draw();
    }catch{dialog.close();toast('Не удалось запустить микшер')}
  }
  dialog.onclose=()=>{
    cancelAnimationFrame(frameId);
    decks.forEach(d=>d.stop());decks=[];
    context?.close();dialog.replaceChildren();
    if(resume&&cur())audio.play().catch(()=>{});
  };
  $('#openDJ').onclick=open;
  $('#libraryDJ').onclick=open;
})();
