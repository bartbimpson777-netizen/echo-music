const test = require('node:test');
const assert = require('node:assert/strict');
const {rank,timedWords} = require('../renderer/discovery');

test('genre neural ranker de-duplicates seeds and favours related genres', () => {
  const seed = {id:'47',title:'Edge',artist:'A',genre:'rock',duration:198};
  const other = {...seed,id:'48',artist:'B',genre:'alternative rock'};
  const distant = {...other,id:'49',genre:'house'};
  const candidates = [seed,distant,other,other,{...seed,id:'10',available:false}];
  assert.deepEqual(rank(seed,candidates).map(t => t.id),['48','49']);
});

test('word timing honours enhanced LRC boundaries and interpolates plain LRC', () => {
  assert.deepEqual(timedWords('<00:12.34>По <00:13.50>небу',12,15),[{time:12.34,text:'По'},{time:13.5,text:'небу'}]);
  assert.deepEqual(timedWords('Раз два',0,10).map(t => t.time),[0,5]);
  assert.deepEqual(timedWords(' ',0,1),[]);
});
