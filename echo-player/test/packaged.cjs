// Smoke-test Electron itself: a mock window.api cannot reproduce contextBridge bindings.
const { _electron } = require('playwright-core');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

async function run() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-test-'));
  const source = process.env.ECHO_TEST_ASAR;
  const args = ['--disable-gpu', '--user-data-dir=' + profile];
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
    // Stub only the lyric provider's HTTP response. CDP route fulfil was seen
    // but the file-origin fetch failed; do not lower CORS.
    // The production lookup, timing parser, source/decode and DSP all run.
    await page.evaluate(()=>{
      const realFetch=window.fetch.bind(window);
      window.__echoTestLyrics=true;
      window.__echoTestLyricRequests=[];
      window.fetch=(input,init)=>{
        const u=new URL(String(input),location.href);
        if(u.hostname==='lrclib.net'||u.hostname==='api.lyrics.ovh'){
          window.__echoTestLyricRequests.push({path:u.pathname,duration:u.searchParams.get('duration'),track:u.searchParams.get('track_name')});
          init?.signal?.throwIfAborted();
          return Promise.resolve(window.__echoTestLyrics&&u.pathname==='/api/get'?
            Response.json({duration:24,syncedLyrics:'[00:00]начало\n[00:04]fuck\n[00:06]музыка'}):
            new Response(null,{status:404}));
        }
        return realFetch(input,init);
      };
    });
    await click('#cleanToggle');
    try {
      await page.waitForFunction(()=>document.querySelector('#cleanToggle').getAttribute('aria-pressed')==='true'&&cleanController?.ready(),null,{timeout:25000});
      await page.waitForFunction(()=>audio===filteredDeck&&!audio.paused&&audio.currentTime>0.05&&window.__echoTestHasAudio?.());
      assert.deepEqual(await page.evaluate(()=>window.__echoTestLyricRequests[0]),{path:'/api/get',duration:'24',track:'Север'});
    } catch(error) {
      console.error('Censorship smoke state',await page.evaluate(()=>({status:document.querySelector('#cleanToggle').title,toast:document.querySelector('#toast').textContent,track:cur()?.title,ready:cleanController?.ready(),switching:cleanSwitching,filtered:audio===filteredDeck,paused:audio.paused,duration:audio.duration,mediaState:audio.readyState,mediaError:audio.error?.code,audible:!!window.__echoTestHasAudio?.()})));
      throw error;
    }
    await click('#cleanToggle');
    await page.waitForFunction(()=>audio===document.querySelector('#audio')&&!audio.paused);
    await page.evaluate(()=>{window.__echoTestLyrics=false;});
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
    console.log('Electron navigation, clean audio playback with real media samples, fail-closed missing lyrics, and playlists passed');
    if (!source) {
      const installers=fs.readdirSync('dist').filter(name=>name.endsWith('.exe'));
      assert.equal(installers.length,1);
      const hash=require('node:crypto').createHash('sha256');
      for await (const chunk of fs.createReadStream(path.join('dist',installers[0]))) hash.update(chunk);
      console.log('WINDOWS_INSTALLER_SHA256',hash.digest('hex'),installers[0]);
    }
  } finally {
    await app.close();
    fs.rmSync(profile,{recursive:true,force:true,maxRetries:5});
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
