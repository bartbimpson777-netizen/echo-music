from playwright.sync_api import sync_playwright
from pathlib import Path
import shutil
assets=Path(__file__).resolve().parents[1]/"echo-player/renderer"
with sync_playwright() as w:
 b=w.chromium.launch(executable_path=shutil.which('chromium'))
 for width,height in [(390,755),(360,410),(1120,700)]:
  p=b.new_page(viewport={'width':width,'height':height})
  p.set_default_timeout(2000)
  errors=[]
  p.on('pageerror',lambda e:errors.append(str(e)))
  p.add_init_script("""(() => {
  const self={role:'artist',handle:'test',name:'Рома'}
  window.echoCommand=()=>{}
  window.logs=[]
  window.fetch=async (url,opt)=>{
   let path=new URL(url).pathname
   logs.push(path)
   let body=self
   if(path==='/chat'){
    body={streak:4,messages:url.endsWith('after=0')?Array.from({length:90},(_,i)=>({id:i+1,time:Date.now(),sender:i%2?'dina':'test',body:{text:i%2?'Это точно тот трек':'Слушаю уже третий раз'}})):[]}
   }else if(path==='/send'){
    const d=JSON.parse(opt.body)
    if(!window.attemptId){window.attemptId=d.requestId;await new Promise(r=>setTimeout(r,320));throw Error('offline')}
    if(window.attemptId!==d.requestId)throw Error('duplicate')
    await new Promise(r=>setTimeout(r,400))
    body={message:{id:91,time:Date.now(),sender:'test',body:d,requestId:d.requestId}}
   }else if(path==='/profile'){
    Object.assign(self,JSON.parse(opt.body))
    body={}
   }else if(path==='/catalog')body=[]
   else if(path==='/photo')body={id:'c'.repeat(64)}
   else if(path==='/people')body=[self]
   else if(path==='/friends')body=[]
   return new Response(JSON.stringify(body))
  }
  })()""")
  p.route('http://localhost:3123/**',lambda r:r.fulfill(path=assets/'hub'/r.request.url.split('3123/')[-1]))
  p.goto('http://localhost:3123/index.html')
  p.evaluate("echoHub.open('chat:dina','token',{title:'Север',id:'123',artist:'Импульс'},false)")
  p.wait_for_selector('.bubble')
  y=p.locator('form').bounding_box()
  print(width,'form bottom:',y['height']+y['y'])
  assert height-20<=y['height']+y['y']<=height
  p.locator('input[name=text]').fill('Поставь ещё раз')
  p.locator('input[name=text]').press('Enter')
  assert p.get_by_text('Отправляем…').count()==1
  p.get_by_text('Не отправлено · Повторить').click()
  p.wait_for_timeout(600)
  assert p.evaluate('logs.filter(v=>v==="/send").length')==2
  assert p.get_by_text('Поставь ещё раз').count()==1
  assert p.get_by_text('Отправляем…').count()==0
  assert p.evaluate('logs.filter(v=>v==="/me").length')==1
  assert p.locator('form').bounding_box()==y
  p.evaluate("echoHub.open('profile','token',null,false)")
  p.click('[data-key=edit]')
  p.click('[data-key="style:tide"]')
  assert p.locator('#sample .person.tide .face.tide .jewel').count()==1
  p.select_option('select[name=frame]','gaze')
  p.click('form[data-form=edit] .hot')
  p.wait_for_selector('[data-key=edit]')
  assert p.locator('.person.tide .face.gaze .jewel').count()==1
  assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
  p.evaluate("echoHub.open('studio','token',null,false)")
  p.wait_for_selector('[name=track]')
  p.click('.coverPick')
  p.set_input_files('#photoPick',assets/'orbit.jpg')
  p.wait_for_selector('#releaseImage:not([hidden])')
  print('errors',errors)
  assert not errors
  p.close()
