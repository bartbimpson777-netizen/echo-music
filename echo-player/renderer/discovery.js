'use strict';
const Discovery = (() => {
  const weights = typeof module !== 'undefined' ? require('./ranker') : rankWeights;
  const families = [
    ['rap','hiphop','trap','drill'],['rock','punk','metal','grunge'],
    ['house','electro','dance','techno','trance','edm','dubstep','dnb'],
    ['soul','rnb','funk'],['pop'],['classical','instrumental'],['jazz','blues'],
  ];
  function family(raw) {
    const tag = String(raw || '').toLowerCase().replace(/[^\p{L}]/gu,'');
    return families.find(group => group.some(g => tag.includes(g)))?.[0] || tag;
  }
  function score(seed,t) {
    const a = family(seed.genre), b = family(t.genre);
    const genre = a && b ? Number(a === b) : 0.5;
    const artist = Number(!!seed.artist && seed.artist.toLowerCase() === t.artist?.toLowerCase());
    const length = Math.min(1,Math.abs((seed.duration || 0)-(t.duration || 0))/180);
    const year = seed.year && t.year ? Math.min(1,Math.abs(seed.year-t.year)/20) : .5;
    return weights.reduce((sum,[g,a,l,y,b,w]) => sum+Math.tanh(g*genre+a*artist+l*length+y*year+b)*w,0);
  }
  function rank(seed,tracks) {
    const seen = new Set([seed.id]), artists = new Map();
    return tracks.filter(t => {
      if (!t || t.available === false || seen.has(t.id)) return false;
      seen.add(t.id);
      return true;
    }).map(t => [t,score(seed,t)]).sort((a,b) => b[1]-a[1]).map(([t]) => t).filter(t => {
      const count = artists.get(t.artist) || 0;
      artists.set(t.artist,count+1);
      return count < 2;
    });
  }
  function timedWords(text,start,end,offsetSeconds=0) {
    const points = [];
    const chunks = text.split(/<(\d+):(\d+(?:\.\d+)?)>/);
    if (chunks[0]) points.push([start,chunks[0]]);
    for (let i=1;i<chunks.length;i+=3) points.push([Number(chunks[i])*60+Number(chunks[i+1])-offsetSeconds,chunks[i+2]]);
    return points.flatMap(([time,label],i) => {
      const words = label.trim().split(/\s+/).filter(Boolean);
      const length = words.reduce((n,w) => n+w.length+1,0);
      const span = Math.max(0,(points[i+1]?.[0] ?? end)-time);
      let offset = 0;
      return words.map(text => {
        const begin = time + span*offset/length;
        offset += text.length+1;
        return {text,time:begin};
      });
    });
  }
  return {rank,timedWords,family};
})();
if (typeof module !== 'undefined') module.exports = Discovery;
