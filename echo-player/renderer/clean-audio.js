'use strict';
// Low-CPU, local stereo mid reduction. This is not a source separation/ASR model.
const CleanAudio = (() => {
  const obscene = [
    /^(?:(?:на|по|за|вы|про|пере|под|от|об|раз|из|до|с|у|не|ни|о|при|вз|в|рас|а){0,4})(?:ху[йеяюиё]|пизд|пезд|бля(?:д|т|$)|[её]б(?:а|у|л|н|и|ё|е|о)|мудак|мудил|манда|гандон|гондон|залуп|долбо[её]б|сука|суки|сучк|дерьм|нахуй|похуй|херн|хренов)[а-я]*$/u,
    /^(?:fuck(?:s|er|ers|ed|ing|in)?|motherfuck(?:er|ers|ing|ed)?|shit(?:s|ty|ting|head)?|bullshit|bitch(?:es|y)?|asshole(?:s)?|cunt(?:s)?|dick(?:s|head)?|pussy|bastard(?:s)?|whore(?:s)?|nigg(?:a|as|er|ers))$/u
  ];
  const benign = /^(?:хулиган[а-я]*|страху[йеяюи][а-я]*|подстраху[йеяюи][а-я]*|застраху[йеяюи][а-я]*|учеб[а-я]*|себ[ея]|теб[ея]|неб[а-я]*|реб[а-я]*|обед[а-я]*)$/u;
  const tokens = s => String(s).normalize('NFKC').toLowerCase().replace(/ё/g, 'е').match(/[\p{L}*•_]+/gu) || [];
  function flagged(text) {
    return tokens(text).some(w => {
      if(benign.test(w)) return false;
      if(obscene.some(rx=>rx.test(w))) return true;
      // Common partially masked forms; do not infer missing letters from arbitrary words.
      return /^(?:бл[*•_]+[дтья]?|х[*•_]+[йея]|п[*•_]+зд[а-я]*|[её][*•_]+б[а-я]*|f[*•_]+ck|sh[*•_]+t|b[*•_]+tch)$/u.test(w);
    });
  }
  const untag = s => s.replace(/<\d+:\d+(?:[.,]\d+)?>/g,' ');
  function intervals(lines, duration, shift=0) {
    if(!Number.isFinite(duration)||duration<=0) return null;
    const rows=lines.filter(x=>Number.isFinite(x.time)&&x.time>=-2&&x.time<duration);
    if(!rows.some(x=>/\p{L}/u.test(untag(x.words)))) return null;
    const ranges=[];
    let approx=false;
    const push=(a,b,pad)=>{a=Math.max(0,a-shift-pad);b=Math.min(duration,b-shift+pad);
      if(b>a)ranges.push({start:a,end:b});};
    rows.forEach((row,i)=>{
      const end=Math.min(duration,rows.slice(i+1).find(x=>x.time>row.time)?.time??duration), start=Math.max(0,row.time);
      if(end<=start || !flagged(untag(row.words)))return;
      const fragments=row.words.split(/<(\d+):(\d+(?:[.,]\d+)?)>/);
      if(fragments.length>1&&!fragments[0].trim()){
        const chunks=[];
        for(let j=1;j<fragments.length;j+=3)chunks.push({start:+fragments[j]*60+Number(fragments[j+1].replace(',','.'))-(row.offset||0),text:fragments[j+2]});
        if(chunks.every((x,j)=>Number.isFinite(x.start)&&x.start>=start-.1&&x.start<end&&(j===0||x.start>chunks[j-1].start))) {
          chunks.forEach((x,j)=>{if(flagged(x.text))push(x.start,chunks[j+1]?.start??end,.22);});
          return;
        }
      }
      approx=true;push(start,end,.55);
    });
    ranges.sort((a,b)=>a.start-b.start);
    const merged=[];
    for(const r of ranges){const previous=merged.at(-1);if(previous&&r.start<=previous.end+.04)previous.end=Math.max(previous.end,r.end);else merged.push(r);}
    return {ranges:merged,approx};
  }
  // Outputs dry stereo plus negative center, while adding a little low-passed
  // center to preserve bass/kick. Recombination changes instruments as well as vocals.
  function graph(context, source, destination=context.destination) {
    const split=context.createChannelSplitter(2), mid=context.createGain(), halfL=context.createGain(),halfR=context.createGain();
    halfL.gain.value=halfR.gain.value=.5;
    const subtract=context.createGain(), bass=context.createBiquadFilter(), bassGain=context.createGain(),
      merger=context.createChannelMerger(2), master=context.createGain();
    subtract.gain.value=0; bass.type='lowpass';bass.frequency.value=150;bass.Q.value=.5; bassGain.gain.value=0;master.gain.value=0;
    // Speaker upmix is required: splitters give mono a silent right output,
    // while the stereo destination duplicates its dry signal.
    const stereo=context.createGain();
    stereo.channelCount=2;stereo.channelCountMode='explicit';stereo.channelInterpretation='speakers';
    source.connect(stereo);stereo.connect(split);stereo.connect(master);
    split.connect(halfL,0);split.connect(halfR,1);halfL.connect(mid);halfR.connect(mid);
    mid.connect(subtract);mid.connect(bass);bass.connect(bassGain);
    for(let i=0;i<2;i++){subtract.connect(merger,0,i);bassGain.connect(merger,0,i);}
    merger.connect(master);master.connect(destination);
    return {context,subtract:subtract.gain,bass:bassGain.gain,master:master.gain};
  }
  function schedule(g, ranges, position, rate=1, moving=true) {
    const now=g.context.currentTime, speed=Math.max(.1,rate||1);
    const inRange=ranges.some(r=>r.start<=position&&position<r.end);
    for(const [p,filtered] of [[g.subtract,-1],[g.bass,0.85]]){
      p.cancelScheduledValues(now);
      p.setValueAtTime(inRange?filtered:0,now);
      if (!moving) continue;
      for(const r of ranges){
        if(r.end<=position)continue;
        if(r.start>position){
          const a=now+(r.start-position)/speed;
          p.setValueAtTime(0,Math.max(now,a-.035));p.linearRampToValueAtTime(filtered,a);
        }
        const b=now+(r.end-position)/speed;
        p.setValueAtTime(filtered,b);p.linearRampToValueAtTime(0,b+.045);
      }
    }
  }
  return {flagged,intervals,graph,schedule};
})();
if(typeof module!=='undefined')module.exports=CleanAudio;
