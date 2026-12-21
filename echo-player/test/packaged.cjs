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
