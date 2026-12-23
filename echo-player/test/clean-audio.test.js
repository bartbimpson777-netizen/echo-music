const {test}=require('node:test');
const assert=require('node:assert/strict');
const C=require('../renderer/clean-audio');
const {parseLrc}=require('../renderer/transfer');
test('recognizes common Russian and English profanity without matching benign roots',()=>{
  for(const w of ['бля','пиздец','нахуй','охуел','ахуенно','ебанулся','долбоёб','сука','fuck','motherfucking','bitch','sh*t','бл***'])
    assert.equal(C.flagged(w),true,w);
  for(const w of ['хулиган','страхуй','тебя','себе','ребенок','колебание','требование','class','assistant','music'])
    assert.equal(C.flagged(w),false,w);
});
test('whole line timing and seek offset are conservative',()=>{
  const plan=C.intervals(parseLrc('[00:01]нормально\n[00:04]бля\n[00:07]другой текст'),12,.25);
  assert.deepEqual(plan,{ranges:[{start:3.2,end:7.3}],approx:true});
  assert.equal(C.intervals([],10),null);
  assert.equal(C.intervals([],NaN),null);
  assert.equal(C.intervals(parseLrc('[00:01]♪\n[00:04]'),10),null);
});
test('enhanced LRC timing selects the actual word; duplicate line timestamps are kept',()=>{
  const plan=C.intervals(parseLrc('[00:02]<00:02.00>начало<00:03.00>fuck<00:03.60>конец\n[00:05]чисто'),10);
  assert.equal(plan.approx,false);
  assert.ok(Math.abs(plan.ranges[0].start-2.78)<.00001);
  assert.ok(Math.abs(plan.ranges[0].end-3.82)<.00001);
  const duplicate=C.intervals(parseLrc('[00:01]бля\n[00:01]нет\n[00:04]текст'),10);
  assert.equal(duplicate.ranges.length,1);
});
test('overlapping ranges merge; after seek/rate change automation resumes in correct interval',()=>{
  const plan=C.intervals(parseLrc('[00:01]fuck\n[00:03]бля\n[00:05]чистая строка'),8);
  assert.equal(plan.ranges.length,1);
  function param(){return {events:[],cancelScheduledValues(t){this.events.push(['cancel',t])},setValueAtTime(v,t){this.events.push(['set',v,t])},linearRampToValueAtTime(v,t){this.events.push(['ramp',v,t])}}}
  const g={context:{currentTime:10},subtract:param(),bass:param()};
  C.schedule(g,[{start:2,end:4}],3,2);
  assert.deepEqual(g.subtract.events,[['cancel',10],['set',-1,10],['set',-1,10.5],['ramp',0,10.545]]);
  C.schedule(g,[{start:2,end:4}],5);
  assert.deepEqual(g.subtract.events.slice(-2),[['cancel',10],['set',0,10]]);
});
