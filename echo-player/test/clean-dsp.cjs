// Reusable DSP assertion for the packaged Electron renderer.
const assert=require('node:assert/strict');
async function measure(channels=2){
      const sr=48000,ctx=new OfflineAudioContext(2,sr*3,sr);
      const input=ctx.createBuffer(channels,sr*3,sr);
      // A centered 1 kHz "voice", a centered 65 Hz bass and a stereo 2 kHz instrument.
      for(let i=0;i<sr*3;i++){
        const s=i/sr,v=.25*Math.sin(2*Math.PI*1000*s),b=.15*Math.sin(2*Math.PI*65*s),m=.17*Math.sin(2*Math.PI*2000*s);
        input.getChannelData(0)[i]=v+b+(channels===2?m:0);
        if(channels===2)input.getChannelData(1)[i]=v+b-m;
      }
      const source=ctx.createBufferSource();source.buffer=input;
      const g=CleanAudio.graph(ctx,source);
      g.master.setValueAtTime(1,0);CleanAudio.schedule(g,[{start:1,end:2}],0,1);source.start();
      const out=await ctx.startRendering(),l=out.getChannelData(0),r=out.getChannelData(1);
      const magnitude=(begin,end,hz,mid)=>{let a=0,b=0;for(let i=Math.round(begin*sr),stop=Math.round(end*sr);i<stop;i++){const x=mid?(l[i]+r[i])/2:(l[i]-r[i])/2;const t=2*Math.PI*hz*i/sr;a+=x*Math.cos(t);b+=x*Math.sin(t);}return 2*Math.hypot(a,b)/((end-begin)*sr);};
      const read=(a,b)=>({voice:magnitude(a,b,1000,true),bass:magnitude(a,b,65,true),stereo:magnitude(a,b,2000,false)});
      return {before:read(.2,.8),filtered:read(1.2,1.8),after:read(2.2,2.8)};
}
function validate(result){
  console.log(JSON.stringify(result));
    assert(result.filtered.voice < result.before.voice*.05,'center voice reduced at least 26 dB');
    assert(result.filtered.bass > result.before.bass*.5,'bass survives');
    assert(Math.abs(result.filtered.stereo-result.before.stereo)<.002,'stereo signal survives');
    assert(Math.abs(result.after.voice-result.before.voice)<.002,'ordinary audio restored');
}
module.exports={measure,validate};
if(require.main===module) (async()=>{
  const {chromium}=require('playwright-core');
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM||undefined,headless:true});
  try { const page=await browser.newPage();await page.addScriptTag({path:require('node:path').resolve(__dirname,'../renderer/clean-audio.js')});validate(await page.evaluate(measure));validate(await page.evaluate(measure,1)); }
  finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
