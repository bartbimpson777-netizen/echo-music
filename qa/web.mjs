// Public release check. Use a fresh temporary profile, with no account or writes to the server.
import {chromium,webkit} from 'playwright'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
const site='https://echo-music-bart.roamingchime16.chatgpt.site/listen/'
let failures=0
for(const [engine,width,height] of [[chromium,1366,800],[webkit,390,844],[chromium,360,740]]){
  const browser=await engine.launch()
  const mobile=width<960
  const context=await browser.newContext({viewport:{width,height},isMobile:mobile,hasTouch:mobile})
  const page=await context.newPage()
  const errors=[]
  page.setDefaultTimeout(12500)
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
  page.on('console',m=>{if(m.type()==='error'||m.text().startsWith('toast'))console.log(m.text().slice(0,160))})
  const click=async selector=>{console.log(width,selector);await page.locator(selector).first().click()}
  const visible=selector=>page.locator(selector).first().waitFor({state:'visible'})
  const shot=async label=>page.screenshot({path:'web-'+width+'-'+label+'.png',timeout:4500})
  const playing=async()=>page.waitForFunction(()=>document.querySelector('#audio').currentTime>.08&&!document.querySelector('#audio').paused)
  try{
    await page.goto(site)
    await page.evaluate(()=>{
      new MutationObserver(()=>console.log('toast',document.querySelector('#toast').innerText)).observe(document.querySelector('#toast'),{childList:true});
    })
    await visible('.webFiles')
    await visible('#picks button')
    assert(!await page.isVisible('#welcome'))
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller)
    await shot('home')
    await click('#btnSearch')
    await page.fill('#q','Север')
    await click('#results .row .tt')
    await playing()
    await click('#miniTrack')
    await visible('#v-player')
    await shot('expanded')
    await click('#btnLike')
    await click('#collapse')
    await click('#connect')
    await click('[data-library=favorites]')
    await visible('#rows .row')
    await click('[data-route=wave]')
    const chooser=page.waitForEvent('filechooser')
    await click('.webFiles')
    await (await chooser).setFiles({name:'Echo — Проверка.mp3',mimeType:'audio/mpeg',buffer:await readFile('website/demo0.mp3')})
    await visible('#rows .row')
    assert.match(await page.innerText('#rows'),/Проверка/)
    await click('#rows .tt')
    await playing()
    await click('#connect')
    await page.fill('#mixInput','Echo — Проверка')
    await click('#transfer')
    await click('#mixes .card')
    await visible('#rows .row')
    await click('#avatar')
    await visible('#echoHub input')
    await click('[data-route=wave]')
    await visible('#picks button')
    const release=page.locator('#picks button').filter({hasNotText:/Север|Орбита|По ночам|Проверка/}).first()
    await release.click()
    await playing()
    await click('#miniTrack')
    await click('#more')
    await click('#downloadTrack')
    // Wait for the committed download before disabling the connection.
    await page.waitForFunction(()=>document.querySelector('#downloadTrack').textContent==='Удалить из загрузок',null,{timeout:35000})
    assert.equal(await page.evaluate(async()=>(await window.api.offline.list()).length),1)
    if(engine===webkit){
      // WebKit's inspector intercepts navigations before SW dispatch. Check
      // cached HTML and JS explicitly, reload, then test both audio types offline.
      await page.reload()
      assert(await page.evaluate(async()=>{
        const shell=await caches.match('/listen/')
        const script=await caches.match('/listen/app.js')
        return !!shell?.ok && !!script?.ok
      }))
      await context.setOffline(true)
    }else{
      await context.setOffline(true)
      await page.reload()
    }
    await visible('#picks button')
    console.log('restored',await page.evaluate(async()=>[(await window.api.offline.list()).length,(await window.api.local.list()).length]))
    await click('#connect')
    await click('[data-library=downloads]')
    await visible('#rows .row')
    await click('#rows .tt')
    await playing()
    await click('#connect')
    await click('[data-library=local]')
    await click('#rows .tt')
    await playing()
    await shot('local')
    assert.deepEqual(errors,[])
    console.log(width,'passed: audio, library, downloads and offline playback',engine===webkit?'(cached shell verified separately)':'after offline reload')
  }catch(e){failures++;console.error(width,e.stack);console.log(await page.evaluate(()=>[location.href,document.body.innerText.slice(0,320),navigator.serviceWorker?.controller?.state]).catch(()=>null));await shot('failed').catch(()=>{})}
  finally{await browser.close()}
}
if(failures)process.exitCode=1
