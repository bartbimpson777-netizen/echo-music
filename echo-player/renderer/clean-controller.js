'use strict';
// Owns a dedicated audio deck so ordinary playback never inherits CORS constraints.
const CleanController = (() => {
  function create({deck,context,status}) {
    let graph, plan=null, job=null, serial=0;
    function master(value) {
      if(!graph)return;
      const p=graph.master,t=context.currentTime;
      p.cancelScheduledValues(t);p.setValueAtTime(value,t);
    }
    function clear() { ++serial;job?.abort();job=null;plan=null;master(0); }
    function tell(text) { status(text); }
    async function prepare(track,loadDuration,shift,lookup,parse) {
      clear();const token=serial, ctrl=job=new AbortController();
      tell('Проверяю трек…');
      try {
        if(!graph)graph=CleanAudio.graph(context,context.createMediaElementSource(deck));
        const duration=await loadDuration(ctrl.signal);
        if(token!==serial)return false;
        if(!Number.isFinite(duration)||duration<=0)throw Error('Неизвестна длительность');
        tell('Проверяю текст…');
        const result=await lookup(track,duration,ctrl.signal);
        if(token!==serial)return false;
        // The text must have a matching duration. Plain or absent lyrics cannot be used.
        if(!result?.syncedLyrics||!(result.duration>0)||Math.abs(result.duration-duration)>3)
          throw Error('Нет подходящего синхронного текста');
        const timed=parse(result.syncedLyrics);
        const timing=CleanAudio.intervals(timed,duration,shift);
        if(!timing)throw Error('Нет временных меток');
        plan={...timing, duration, shifted:shift, lines:timed};
        tell(timing.ranges.length
          ? 'Фильтр: '+timing.ranges.length+' интервалов'+(timing.approx?' · по строкам':' · по словам')
          : 'В тексте совпадений нет');
        return true;
      }catch(e){if(token===serial&&!ctrl.signal.aborted){tell('Фильтр: '+(e.message||'нет текста'));master(0);}return false;}
    }
    function shift(seconds) {
      if(!plan)return;
      const timing=CleanAudio.intervals(plan.lines,plan.duration,seconds);
      if(timing){plan={...plan,...timing,shifted:seconds};update();}
    }
    function update() {
      if(!graph)return;
      if(!plan){master(0);if(!deck.paused)deck.pause();return;}
      if(deck.seeking||deck.paused||deck.readyState<2||context.state!=='running'){master(0);return;}
      if(!Number.isFinite(deck.duration)||Math.abs(deck.duration-plan.duration)>3){clear();deck.pause();tell('Фильтр: версия песни не совпадает');return;}
      CleanAudio.schedule(graph,plan.ranges,deck.currentTime,deck.playbackRate,true);
      master(1);
    }
    for(const ev of ['playing','timeupdate','seeked','seeking','ratechange','waiting','pause','ended','emptied'])deck.addEventListener(ev,()=>{
      if(['waiting','pause','ended','emptied','seeking'].includes(ev))master(0);else update();
    });
    context.addEventListener('statechange',update);
    return {clear,prepare,shift,ready:()=>!!plan};
  }
  return {create};
})();
