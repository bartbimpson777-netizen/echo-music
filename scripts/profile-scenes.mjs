// Regenerate the three illustrated profile skies with Chromium via Playwright.
import {writeFileSync} from 'node:fs'
import {createRequire} from "node:module"
const {chromium}=createRequire(import.meta.url)("playwright")
const browser=await chromium.launch({executablePath:process.env.CHROMIUM || undefined})
const page=await browser.newPage()
for(const index of [3,4,5]){
 const encoded=await page.evaluate(index=>{
  const canvas=document.createElement('canvas'), w=canvas.width=1440,h=canvas.height=480
  const c=canvas.getContext('2d')
  const {sin,cos,PI,pow,abs}=Math
  let seed=396
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
  function paint(g,...cols){cols.forEach((v,i)=>g.addColorStop(i/(cols.length-1),v));return g}
  function dot(x,y,r,col){c.fillStyle=col;c.beginPath();c.arc(x,y,r,0,PI*2);c.fill()}
  function fill(...cols){c.fillStyle=paint(c.createLinearGradient(0,0,0,h),...cols);c.fillRect(0,0,w,h)}
  function stars(){
   for(let i=0;i<800;i++)dot(rand()*w,rand()*h,rand()**5*1.6+.3,'#fffa')
  }
  if(index===3){
   fill('#0d0a21','#122e49','#338684')
   stars()
   c.globalCompositeOperation='screen'
   for(let j=0;j<3;j++)for(let x=0;x<w+150;x++){
    const t=x/140+j*1.5,y=172+63*sin(t)+78*sin(t*.51)+18*sin(t*3)+j*38
    const g=paint(c.createLinearGradient(x,y,x-75,y-315),'#38ffce00',j===1?'#9774ff9c':'#59ffc28a','#65ffe231','#74a6fd00')
    c.globalAlpha=.6+rand()*.4;c.strokeStyle=g;c.beginPath();c.moveTo(x,y);c.lineTo(x-75,y-315);c.stroke()
   }
   c.globalAlpha=1;c.globalCompositeOperation='source-over'
   for(let j=0;j<4;j++){
    c.fillStyle=['#20364e','#18253c','#111d2a','#080d1a'][j]
    let dy=0
    for(let x=0;x<w;x++){
     dy=.97*dy+rand()*5-2.5
     const y=320+j*48+sin(x/136+j*2)*38-abs(sin(x/76))*34+dy
     c.fillRect(x,y,1,h)
    }
   }
  } else if(index===4){
   fill('#1e1126','#804358','#f19b8b')
   stars()
   dot(980,208,169,'#ffebcd')
   c.save();c.beginPath();c.arc(980,208,169,0,PI*2);c.clip()
   for(let i=0;i<1400;i++)dot(815+rand()*330,rand()*380,rand()**4*18,'#d6755d0b')
   c.restore()
   function sprig(x,y,a,l,d){
    const u=x+l*cos(a),v=y+l*sin(a)
    c.strokeStyle='#200e23';c.lineWidth=d*d*.57;c.lineCap='round'
    c.beginPath();c.moveTo(x,y);c.quadraticCurveTo((x+u)/2,(y+v)/2+rand()*l*.25,u,v);c.stroke()
    if(d>0){
     sprig(u,v,a+.46*rand(),l*.77,d-1);sprig(u,v,a-.92*rand(),l*.65,d-1)
    }else{
     for(let i=0;i<7;i++){
      c.save();c.translate(u+rand()*56-28,v+rand()*39-18);c.rotate(rand()*6.28)
      const col=['#f7799a','#e06e87','#ffb8bf','#ffced2','#bc4b73'][i%5]
      for(let j=0;j<5;j++){c.rotate(2*PI/5);dot(0,4,rand()*4+2,col)}
      dot(0,0,2,'#733142');c.restore()
     }
    }
   }
   sprig(1460,15,2.95,198,7);sprig(1490,515,3.54,182,6);sprig(-40,300,-.52,180,7)
   for(let i=0;i<92;i++){c.save();c.translate(rand()*w,rand()*h);c.rotate(rand()*PI);c.scale(1,.42);dot(0,0,rand()*9+2,'#ffb3c2d0');c.restore()}
  } else {
   fill('#261318','#b63219','#f8a542')
   c.translate(1000,212)
   const g=c.createConicGradient(0,0,0)
   for(let i=0;i<2;i++)['#100f11','#372525','#f3ac7f','#34202a','#181119','#181111','#483a32','#100f11'].forEach((col,j)=>g.addColorStop((i+j/7)/2,col))
   dot(0,0,442,'#f3c98d');dot(0,0,439,g)
   for(let i=135;i<437;i+=1+rand()*2.2){
    c.beginPath();c.arc(0,0,i,0,PI*2);c.strokeStyle=rand()<.4?'#ffe9c54a':'#0e0606b0';c.lineWidth=rand()+.4;c.stroke()
   }
   dot(0,0,130,'#ff652e');dot(0,0,116,'#ffb944')
   c.save();c.beginPath();c.arc(0,0,116,0,PI*2);c.clip()
   for(let i=0;i<11;i++){c.fillStyle='#be2013';c.fillRect(-120,10+i*12,240,3+i*.7)}
   c.restore();dot(0,0,10,'#25131a')
  }
  const pixels=c.getImageData(0,0,w,h)
  for(let i=0;i<pixels.data.length;i+=4){
    const grain=(rand()-.5)*18
    for(let k=0;k<3;k++)pixels.data[i+k]+=grain
  }
  c.putImageData(pixels,0,0)
  return canvas.toDataURL('image/jpeg',.91).split(',')[1]
 },index)
 writeFileSync('echo-player/renderer/hub/sky'+index+'.jpg',Buffer.from(encoded,'base64'))
}
await browser.close()
