// Smoke-test Electron itself: a mock window.api cannot reproduce contextBridge bindings.
const { _electron } = require('playwright-core');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

async function run() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-test-'));
  const source = process.env.ECHO_TEST_ASAR;
  const args = ['--disable-gpu', '--disable-audio-output', '--user-data-dir=' + profile];
  if(process.env.ECHO_TEST_HEADLESS==='1') args.push('--headless','--ozone-platform=headless','--no-sandbox');
  if (process.platform === 'linux' && process.getuid() === 0) args.push('--no-sandbox');
  if (source) args.push(path.resolve(source));
  const app = await _electron.launch({
    executablePath: source ? require('electron') : path.resolve('dist/win-unpacked/Echo Player.exe'),
    args, timeout: 30000
  });
  const errors = [];
  try {
    const page = await app.firstWindow({timeout:15000});
    page.setDefaultTimeout(10000);
    page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
    const click = async id => { console.log(id); await page.click(id); };
    const visible = id => page.locator(id).first().waitFor({state:'visible'});
    await page.reload();
    await click('#skip');
    await visible('#picks [data-pick]');
    await page.keyboard.press('Control+f');
    await page.fill('#q','Север');
    await page.locator('#results .row .tt').filter({hasText:'Север'}).first().click();
    await page.waitForFunction(() => document.querySelector('#audio').currentTime > 0.05);
    await click('#miniPlay');
    assert(await page.locator('#audio').evaluate(audio => audio.paused));
    await click('#miniPlay');
    await click('#miniMute');
    await click('#miniMute');
    await click('#miniTrack');
    await visible('#v-player');
    // Real Web Audio DSP test in the packaged Chromium renderer.
    const {measure,validate}=require('./clean-dsp.cjs');
    validate(await page.evaluate(measure));
    validate(await page.evaluate(measure,1));
    // Connect a test-only analyser after the real player graph's last gain.
    // Current time advancing alone cannot distinguish usable audio from CORS silence.
    await page.evaluate(()=>{
      const connect=AudioNode.prototype.connect;
      AudioNode.prototype.connect=function(destination,...args){
        const result=connect.call(this,destination,...args);
        if(this instanceof GainNode&&this.context instanceof AudioContext&&destination===this.context.destination){
          const analyser=this.context.createAnalyser();
          connect.call(this,analyser);
          const samples=new Float32Array(analyser.fftSize);
          window.__echoTestHasAudio=()=>{
            analyser.getFloatTimeDomainData(samples);
            return samples.some(v=>Math.abs(v)>.001);
          };
        }
        return result;
      };
    });
    await page.route('https://lrclib.net/api/**',route=>{
      console.log('Timed lyrics fixture',new URL(route.request().url()).pathname);
      return route.fulfill({status:200,contentType:'application/json',headers:{'Access-Control-Allow-Origin':'*'},
        body:JSON.stringify({duration:24,syncedLyrics:'[00:00]начало\n[00:04]fuck\n[00:06]музыка'})});
    });
    await click('#cleanToggle');
    try {
      await page.waitForFunction(()=>document.querySelector('#cleanToggle').getAttribute('aria-pressed')==='true'&&cleanController?.ready(),null,{timeout:25000});
      await page.waitForFunction(()=>audio===filteredDeck&&!audio.paused&&audio.currentTime>0.05&&window.__echoTestHasAudio?.());
    } catch(error) {
      console.error('Censorship smoke state',await page.evaluate(()=>({status:document.querySelector('#cleanToggle').title,toast:document.querySelector('#toast').textContent,track:cur()?.title,ready:cleanController?.ready(),switching:cleanSwitching,filtered:audio===filteredDeck,paused:audio.paused,duration:audio.duration,mediaState:audio.readyState,mediaError:audio.error?.code,audible:!!window.__echoTestHasAudio?.()})));
      throw error;
    }
    await click('#cleanToggle');
    await page.waitForFunction(()=>audio===document.querySelector('#audio')&&!audio.paused);
    await page.unroute('https://lrclib.net/api/**');
    await page.route('https://lrclib.net/api/**',route=>route.fulfill({status:404,headers:{'Access-Control-Allow-Origin':'*'}}));
    await page.route('https://api.lyrics.ovh/**',route=>route.fulfill({status:404,headers:{'Access-Control-Allow-Origin':'*'}}));
    await click('#cleanToggle');
    await page.waitForFunction(()=>document.querySelector('#cleanToggle').title.includes('Нет подходящего'));
    assert(await page.evaluate(()=>audio.paused&&!cleanController.ready()));
    await page.waitForFunction(()=>!window.__echoTestHasAudio?.());
    await click('#cleanToggle');
    await click('#btnLike');
    await page.keyboard.press('Escape');
    await visible('#v-search');
    await page.keyboard.press('Escape');
    await visible('#v-wave');
    await click('[data-route=favorites]');
    await visible('#rows .row');
    assert.match(await page.innerText('#rows'), /Север/);
    await click('#miniQueue');
    await visible('#rows .row');
    await click('#connect');
    await visible('#v-sources');
    await click('[data-route=playlists]');
    await click('#newMix');
    await page.fill('#albumName','По дороге');
    await click('#saveAlbum');
    await visible('#grid [data-open]');
    for (const route of ['history','downloads','local','settings','profile','friends','wave']) {
      await click('[data-route='+route+']');
      await visible('#top [data-route='+route+'].active');
    }
    await visible('#waveGo');
    assert.deepEqual(errors, []);
    console.log('Electron navigation, media and playlist smoke test passed');
  } finally {
    await app.close();
    fs.rmSync(profile,{recursive:true,force:true,maxRetries:5});
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
