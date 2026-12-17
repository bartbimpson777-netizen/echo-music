const enc = new TextEncoder()
const hex = data => Array.from(new Uint8Array(data), b => b.toString(16).padStart(2,'0')).join('')
const nonce = () => hex(crypto.getRandomValues(new Uint8Array(32)))
const digest = async s => hex(await crypto.subtle.digest('SHA-256',enc.encode(s)))
async function hash(password,salt) {
  // Workers caps PBKDF2 calls at 100k. Chain six independently salted rounds.
  let data=enc.encode(password)
  for(let i=0;i<6;i++) {
    const key=await crypto.subtle.importKey('raw',data,'PBKDF2',false,['deriveBits'])
    data=await crypto.subtle.deriveBits({name:'PBKDF2',salt:enc.encode(salt+i),iterations:100000,hash:'SHA-256'},key,256)
  }
  return hex(data)
}
function check(condition,message='Проверьте данные',status=400) {
  if(!condition) throw Object.assign(new Error(message),{status})
}
function str(s,max=80) { return typeof s==='string'?s.trim().slice(0,max):'' }
const handle = x => str(x,255).replace(/^@/,'').toLowerCase()
const profile = u => ({...JSON.parse(u.profile),handle:u.handle,role:u.role})
function song(s) {
  if(!s)return null
  check(/^(\d{1,20}|echo:[a-f0-9]{64})$/.test(str(s.id)),'Этот трек недоступен другим пользователям')
  return {id:str(s.id),title:str(s.title,150),artist:str(s.artist,150)}
}
const day=86400000
const cors={'access-control-allow-origin':'*','access-control-max-age':'600','access-control-allow-headers':'content-type,x-echo-session,range','access-control-allow-methods':'GET,POST,HEAD,OPTIONS','access-control-expose-headers':'Content-Range,Accept-Ranges','cache-control':'no-store','x-content-type-options':'nosniff'}
const json=(result={},status=200)=>Response.json(result,{status,headers:cors})
const page=(heading,body)=>new Response(`<!doctype html><html lang="ru"><meta charset=utf-8><meta name="viewport" content="width=device-width, initial-scale=1"><title>Echo Player</title><style>body{margin:0;color:white;background:radial-gradient(ellipse at 75% 0,#482635,transparent 58%),#0d0c10;font:18px/1.5 system-ui;min-height:100svh;display:grid;place-items:center}main{padding:26px;max-width:660px}h1{font-size:clamp(46px,8vw,95px);line-height:1;letter-spacing:-.05em}b{color:#ff926e;letter-spacing:5px}a{display:inline-block;text-decoration:none;background:#ff926e;color:#17101a;border-radius:40px;padding:14px 24px;margin:16px 8px 0 0}</style><main><b>◉　ECHO</b><h1>${heading}</h1>${body}</main></html>`,{headers:{'content-type':'text/html;charset=utf-8','referrer-policy':'no-referrer','cache-control':'no-store'}})
// Some proxies remove Content-Length. Bound the bytes as they arrive, even then.
async function readBody(req,limit){
 const claimed=req.headers.get('content-length')
 const checkSize=n=>check(Number.isSafeInteger(n)&&n>=0&&n<=limit,'Проверьте размер файла',413)
 if(claimed!=null)checkSize(Number(claimed))
 if(!req.body)return new Uint8Array()
 const reader=req.body.getReader(), chunks=[]
 let length=0
 try{
   for(;;){
     const {value,done}=await reader.read()
     if(done)break
     length+=value.byteLength
     checkSize(length)
     chunks.push(value)
   }
 }catch(error){await reader.cancel().catch(()=>{});throw error}
 if(chunks.length===1)return chunks[0]
 const data=new Uint8Array(length)
 let offset=0
 for(const chunk of chunks){data.set(chunk,offset);offset+=chunk.byteLength}
 return data
}
function photoType(bytes){
 const fail='Выберите фото в формате JPEG, PNG, GIF или WebP'
 const n=bytes.length
 check(n>=14,fail)
 const v=new DataView(bytes.buffer,bytes.byteOffset,n)
 const tag=(i,len)=>String.fromCharCode(...bytes.subarray(i,i+len))
 const dimensions=(mime,w,h)=>{
   check(w&&h&&w<=8192&&h<=8192&&w*h<=20000000,'Слишком большое разрешение фото')
   return 'image/'+mime
 }
 if(['GIF87a','GIF89a'].includes(tag(0,6))&&n>=26&&bytes.includes(0x2c,13)&&bytes.includes(0x3b,14)){
   return dimensions('gif',v.getUint16(6,true),v.getUint16(8,true))
 }
 if(n>=45&&tag(0,8)==='\x89PNG\r\n\x1a\n'&&tag(12,4)==='IHDR'&&tag(n-8,4)==='IEND'){
   return dimensions('png',v.getUint32(16),v.getUint32(20))
 }
 if(n>=30&&tag(0,4)==='RIFF'&&tag(8,4)==='WEBP'&&v.getUint32(4,true)+8<=n){
   const kind=tag(12,4)
   if(kind==='VP8X')return dimensions('webp',1+(v.getUint32(24,true)&0xffffff),1+(v.getUint32(26,true)>>>8))
   if(kind==='VP8L'&&bytes[20]===47)return dimensions('webp',1+(v.getUint32(21,true)&16383),1+((v.getUint32(21,true)>>>14)&16383))
   if(kind==='VP8 ')return dimensions('webp',v.getUint16(26,true)&16383,v.getUint16(28,true)&16383)
 }
 if(v.getUint16(0)===0xffd8&&v.getUint16(n-2)===0xffd9){
   for(let i=2;i+10<n&&bytes[i]===255;){
      const code=bytes[i+1],length=v.getUint16(i+2)
      if(code===255){i++;continue}
      if(length<2||i+length+2>n||code===218)break
      if([192,193,194].includes(code)&&length>=8)return dimensions('jpeg',v.getUint16(i+7),v.getUint16(i+5))
      i+=length+2
   }
 }
 check(false,fail)
}
async function route(req,env) {
 const u=new URL(req.url), path=u.pathname, q=k=>u.searchParams.get(k), now=Date.now()
 const sql=(s,...args)=>env.DB.prepare(s).bind(...args)
 const first=(...a)=>sql(...a).first(), run=(...a)=>sql(...a).run(), rows=async(...a)=>(await sql(...a).all()).results
 const rate=async(key,max,interval)=>{
    const id=await digest(key+':'+Math.floor(now/interval))
    const entry=await first('INSERT INTO limits VALUES(?,1,?) ON CONFLICT(id) DO UPDATE SET count=count+1 RETURNING count',id,now+interval)
    check(entry.count<=max,'Слишком много попыток. Попробуйте позже',429)
 }
 if(req.method==='OPTIONS')return new Response(null,{headers:cors})
 if((req.method==="GET"||req.method==="HEAD")&&typeof siteAsset==="function"){const asset=siteAsset(path,req);if(asset)return asset}
 if(path==='/health')return json({echo:8,db:!!(await first('SELECT 1 FROM users LIMIT 1')||env.DB),bucket:!!env.BUCKET})
 if(/^\/media\/[a-f0-9]{64}$/.test(path)) {
    const key=path.slice(7), head=await env.BUCKET.head(key)
    check(head,'Файл не найден',404)
    const headers={...cors,'content-type':head.httpMetadata.contentType,'accept-ranges':'bytes','content-length':String(head.size),'cache-control':'public,max-age=3600'}
    if(req.method==='HEAD')return new Response(null,{headers})
    const range=req.headers.get('range')?.match(/^bytes=(\d+)-(\d*)$/)
    let options={}
    if(range){
      const offset=Number(range[1]),end=Math.min(head.size-1,Number(range[2]||head.size-1))
      if(offset>end)return new Response(null,{status:416,headers:{...cors,'content-range':'bytes */'+head.size}})
      options.range={offset,length:end-offset+1}
      headers['content-range']='bytes '+offset+'-'+end+'/'+head.size
      headers['content-length']=String(end-offset+1)
    }
    const object=await env.BUCKET.get(key,options)
    return new Response(object.body,{headers,status:range?206:200})
 }
 if(path==='/artist'){
    const artist=await first("SELECT handle,profile,role FROM users WHERE handle=? AND role='artist'",handle(q('id')))
    check(artist,'Нет страницы артиста',404)
    const {name,bio,banner,avatar,wallpaper,color,frame,effect,status,role,handle:id}=profile(artist)
    return json({name,bio,banner,avatar,wallpaper,color,frame,effect,status,role,handle:id})
 }
 if(path==='/clip'){
    const item=await first('SELECT clip FROM releases WHERE handle=? AND title=? AND clip IS NOT NULL ORDER BY created DESC LIMIT 1',handle(q('artist')),str(q('title'),150))
    return json({clip:item?.clip||null})
 }
 if(path==='/catalog'){
    const artist=handle(q('artist'))
    const list=await rows('SELECT id,handle AS artist,title,played,created,cover,clip,caption FROM releases '+(artist?'WHERE handle=? ':'')+'ORDER BY created DESC LIMIT 200',...artist?[artist]:[])
    return json(list.map(r=>({...r,id:'echo:'+r.id})))
 }
 const post=req.method==='POST', binary=['/upload','/photo','/video'].includes(path)
 let data={}
 if(post&&!binary){
    const body=new TextDecoder().decode(await readBody(req,63999))
    try { data=JSON.parse(body||'{}');check(data&&typeof data==='object') }catch{check(false)}
 }
 const mailReady=!!(env.RESEND_API_KEY && env.MAIL_FROM)
 const requireMail=()=>check(mailReady,'Почта Echo ещё не настроена. Попробуйте позже.',503)
 const ip=req.headers.get('CF-Connecting-IP')||'local'
 const address=()=>{
    const email=str(data.email,256).toLowerCase()
    check(email.length<=254 && /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(email),'Проверьте почту')
    return email
 }
 const validPassword=()=>check(typeof data.password==='string'&&data.password.length>=8&&data.password.length<=160,'Укажите пароль от 8 до 160 символов')
 const proof=(challenge,code)=>digest(JSON.stringify([env.RESEND_API_KEY,challenge,code]))
 async function issue(purpose,email,login){
    requireMail()
    await rate('mail-ip:'+ip,24,3600000)
    await rate('mail-to:'+email,6,3600000)
    await rate('mail-minute:'+email,1,60000)
    await run('DELETE FROM mail_codes WHERE expires<=?',now)
    const challenge=nonce()
    const result={challenge,expiresIn:600}
    // Even for unknown accounts the reset screen gets the same-shaped response.
    if(!login)return result
    let word
    do {word=crypto.getRandomValues(new Uint32Array(1))[0]} while(word>=4294000000)
    const code=String(word%1000000).padStart(6,'0')
    const label=purpose==='reset'?'Смена пароля':purpose==='join'?'Регистрация':'Подтверждение почты'
    await run(`INSERT INTO mail_codes(purpose,email,handle,challenge,proof,expires)
         VALUES(?,?,?,?,?,?) ON CONFLICT(purpose,email) DO UPDATE SET
         handle=excluded.handle,challenge=excluded.challenge,proof=excluded.proof,expires=excluded.expires,attempts=0`,
         purpose,email,login,challenge,await proof(challenge,code),now+600000)
    try{
      const response=await fetch('https://api.resend.com/emails',{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(9000),
        headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':challenge},
        body:JSON.stringify({from:env.MAIL_FROM,to:[email],subject:label+' в Echo',
          text:label+' для @'+login+' в Echo.\n\nКод '+code+' действует 10 минут. Введите его только в приложении Echo. Никому не сообщайте код. Если вы не запрашивали письмо, проигнорируйте его.'})
      })
      if(!response.ok)throw Error()
    }catch{
      await run('DELETE FROM mail_codes WHERE challenge=?',challenge)
      throw Object.assign(Error('Не удалось отправить письмо. Попробуйте позже.'),{status:503})
    }
    return result
 }
 async function consume(purpose,email,login){
    requireMail()
    const invalid='Код неверный или устарел. Запросите новый код.'
    const {code,challenge}=data
    check(typeof code==='string'&&/^\d{6}$/.test(code)&&typeof challenge==='string'&&/^[0-9a-f]{64}$/.test(challenge),invalid)
    await rate('verify-ip:'+ip,60,600000)
    const expected=await proof(challenge,code)
    // Test and spend a code in one D1 write, including concurrent submissions.
    const row=await first(`UPDATE mail_codes SET attempts=attempts+1,
      expires=CASE WHEN proof=? THEN 0 ELSE expires END
      WHERE purpose=? AND email=? AND handle=? AND challenge=? AND expires>? AND attempts<5
      RETURNING expires`,expected,purpose,email,login,challenge,now)
    check(row?.expires===0,invalid)
 }
 if(path==='/auth/options')return json({mailReady})
 if(post && (path==='/password/request'||path==='/password/reset')){
    requireMail()
    const email=address()
    const account=await first('SELECT handle FROM users WHERE email=? AND verified=1',email)
    if(path==='/password/request')return json(await issue('reset',email,account?.handle))
    validPassword()
    await consume('reset',email,account?.handle||'')
    const salt=nonce(), password=await hash(data.password,salt)
    const name=account.handle
    await env.DB.batch([
      sql('UPDATE users SET password=?,salt=?,playing=NULL WHERE handle=?',password,salt,name),
      sql('DELETE FROM connections WHERE session IN (SELECT id FROM sessions WHERE handle=?)',name),
      sql('DELETE FROM sessions WHERE handle=?',name),
      sql('DELETE FROM mail_codes WHERE email=?',email)
    ])
    return json({changed:true})
 }
 if(post&&['/register','/login'].includes(path)){
    const name=handle(data.login),password=data.password
    validPassword()
    check(name,'Введите логин или почту')
    await rate('ip:'+ip,40,600000)
    await rate('name:'+name,12,600000)
    if(path==='/register'){
      const email=address()
      check(/^[a-z][a-z0-9_]{2,23}$/.test(name),'Логин от 3 до 24 символов. Начните с латинской буквы, можно добавить цифры и _')
      check(!await first('SELECT 1 FROM users WHERE handle=? OR email=?',name,email),'Логин или почта уже заняты',409)
      if(mailReady){
        check(data.version===2,'Обновите Echo, чтобы подтвердить адрес.',426)
        if(!data.challenge)return json(await issue('join',email,name))
        await consume('join',email,name)
      } else {
        // Keep the previous registration flow during initial mail provisioning only.
        check(!env.MAIL_REQUIRED && !env.RESEND_API_KEY && !env.MAIL_FROM && !data.challenge,'Почта Echo временно недоступна',503)
      }
      const salt=nonce()
      check((await run('INSERT OR IGNORE INTO users(handle,email,salt,password,verified) VALUES(?,?,?,?,?)',
        name,email,salt,await hash(password,salt),mailReady?1:0)).meta.changes,'Логин или почта уже заняты',409)
    }
    const account=await first('SELECT * FROM users WHERE handle=? OR email=?',name,name)
    if(path==='/login')check(await hash(password,account?.salt||nonce())===account?.password,'Неверный логин или пароль',401)
    const session=nonce()
    check((await run('INSERT INTO sessions SELECT ?,handle,? FROM users WHERE handle=? AND password=?',await digest(session),now+30*day,account.handle,account.password)).meta.changes,'Войдите ещё раз',401)
    for(const table of ['sessions','limits','connections'])await run('DELETE FROM '+table+' WHERE expires<?',now)
    return json({session,me:{...profile(account),verified:!!account.verified}})
 }
 const sid=await digest(req.headers.get('x-echo-session')||'')
 if(path.startsWith('/oauth/callback/'))return callback(path.split('/').pop(),env,u,first,run)
 const other=handle(q('to')||data.to)
 const chatting=path==='/chat'||path==='/send'
 const user=chatting
    ? await first(`SELECT s.handle, f.accepted FROM sessions s LEFT JOIN friends f
        ON f.pair=min(s.handle,?)||':'||max(s.handle,?) WHERE s.id=? AND s.expires>?`,other,other,sid,now)
    : await first('SELECT users.handle,role,profile,users.email,users.verified FROM sessions JOIN users USING(handle) WHERE sessions.id=? AND expires>?',sid,now)
 check(user,'Войдите в Echo',401)
 const me=user.handle, role=user.role
 if(path==='/me')return json({...profile(user),verified:!!user.verified})
 if(post&&path==='/email/verify'){
    check(!user.verified,'Адрес уже подтверждён')
    if(!data.challenge)return json(await issue('verify',user.email,me))
    await consume('verify',user.email,me)
    await run('UPDATE users SET verified=1 WHERE handle=? AND email=?',me,user.email)
    return json({verified:true})
 }
 if(path==='/people'){
    const prefix=handle(q('q'))
    check(/^[a-z0-9_]{1,24}$/.test(prefix))
    return json((await rows('SELECT handle,role,profile FROM users WHERE substr(handle,1,length(?))=? ORDER BY handle LIMIT 25',prefix,prefix)).map(profile))
 }
 const pair=[me,other].sort().join(':')
 if(path==='/friends'){
    const list=await rows('SELECT u.handle,u.role,u.profile,u.playing,u.seen,f.accepted,f.sender FROM friends f JOIN users u ON u.handle=CASE WHEN f.sender=? THEN f.recipient ELSE f.sender END WHERE f.sender=? OR f.recipient=?',me,me,me)
    return json(list.map(r=>({...profile(r),statusLink:r.accepted?'friend':r.sender===me?'sent':'request',song:r.accepted&&r.seen>now-95000?JSON.parse(r.playing):null})))
 }
 if(path==='/chat'||path==='/send'){
    check(user.accepted===1,'Чат доступен только друзьям',403)
    if(path==='/chat'){
      const after=Number(q('after')||0)
      check(Number.isSafeInteger(after)&&after>=0)
      const messages=await rows('SELECT id,sender,body,time,request_id AS requestId FROM messages WHERE pair=? AND id>? ORDER BY id '+(after?'ASC':'DESC')+' LIMIT 100',pair,after)
      if(after&&!messages.length)return json({messages:[]})
      if(!after)messages.reverse()
      const days=await rows('SELECT CAST(time/86400000 AS INTEGER) AS d FROM messages WHERE pair=? GROUP BY d HAVING count(DISTINCT sender)=2 ORDER BY d DESC LIMIT 3650',pair)
      let streak=0
      if(days.length&&days[0].d>=Math.floor(now/day)-1)while(days[streak]?.d===days[0].d-streak)streak++
      return json({streak,messages:messages.map(m=>({...m,body:JSON.parse(m.body)}))})
    }
 }
 if(path==='/services')return json((await services(env,sid,first)).filter(p=>q('v')==='6'||['spotify','youtube'].includes(p.id)))
 check(post,'Нет такого запроса',404)
 if(path==='/logout'){
    await run('DELETE FROM sessions WHERE id=?',sid)
    await run('DELETE FROM connections WHERE session=?',sid)
    await run('UPDATE users SET playing=NULL WHERE handle=?',me)
 }else if(path==='/claim'){
    check(env.OWNER_HASH&&await digest(str(data.code))===env.OWNER_HASH,'Код недействителен',403)
    check((await run("UPDATE OR IGNORE users SET role='admin' WHERE handle=? AND NOT EXISTS(SELECT 1 FROM users WHERE role='admin')",me)).meta.changes,'Код уже использован')
 }else if(path==='/role'){
    check(role==='admin','Только для администратора',403)
    check((await run("UPDATE users SET role=? WHERE handle=? AND role!='admin'",data.grant?'artist':'listener',other)).meta.changes,'Проверьте логин')
 }else if(path==='/profile'){
    const p={name:str(data.name,60),bio:str(data.bio,500),status:str(data.status),color:str(data.color),effect:str(data.effect),frame:str(data.frame),favorite:song(data.favorite)}
    check(/^#[a-f0-9]{6}$/i.test(p.color)&&/^[a-z]*$/.test(p.effect+p.frame))
    await rate('profile:'+me,30,60000)
    await Promise.all(['avatar','banner','wallpaper'].map(async key=>{
      const id=data[key]
      if(id==null||id==='')return
      check(typeof id==='string'&&/^[a-f0-9]{64}$/.test(id),'Выберите фото')
      const file=await env.BUCKET.head(id)
      check(file?.customMetadata?.owner===me && file.httpMetadata?.contentType?.startsWith('image/'),'Выберите своё фото')
      p[key]=id
    }))
    await run('UPDATE users SET profile=? WHERE handle=?',JSON.stringify(p),me)
 }else if(path==='/presence'){
    await run('UPDATE users SET playing=?,seen=? WHERE handle=?',JSON.stringify(song(data.song)),now,me)
 }else if(path==='/friend'){
    check(other!==me&&await first('SELECT handle FROM users WHERE handle=?',other),'Выберите другого пользователя')
    if(data.remove)await run('DELETE FROM friends WHERE pair=?',pair)
    else {
      await rate('friend:'+me,60,3600000)
      await run('INSERT INTO friends VALUES(?,?,?,0) ON CONFLICT(pair) DO UPDATE SET accepted=1 WHERE recipient=?',pair,me,other,me)
    }
 }else if(path==='/send'){
    await rate('message:'+me,60,60000)
    const body={text:str(data.text,1000),song:song(data.song)}
    check(body.text||body.song)
    const requestId=str(data.requestId,64)||null
    check(!requestId||/^[a-zA-Z0-9_-]{16,64}$/.test(requestId))
    const item=await first(`INSERT INTO messages(pair,sender,body,time,request_id) VALUES(?,?,?,?,?)
       ON CONFLICT(sender,request_id) DO UPDATE SET request_id=excluded.request_id WHERE pair=excluded.pair
       RETURNING id,sender,body,time,request_id AS requestId`,pair,me,JSON.stringify(body),now,requestId)
    check(item,'Повторите отправку',409)
    return json({message:{...item,body:JSON.parse(item.body)}})
 }else if(binary){
    const audio=path==='/upload', video=path==='/video', title=str(q('title'),150)
    if(video)check(role==='artist','Загружать видео могут только артисты',403)
    const cover=str(q('cover')),clip=str(q('clip')),caption=str(q('caption'),240)
    if(audio)check(role==='artist'&&title,'Публиковать треки могут только артисты',403)
    if(audio)for(const [key,mime] of [[cover,'image/'],[clip,'video/']]){
      if(!key)continue
      check(/^[a-f0-9]{64}$/.test(key),'Выберите файл')
      const file=await env.BUCKET.head(key)
      check(file?.customMetadata?.owner===me&&file.httpMetadata.contentType.startsWith(mime),'Выберите свой файл')
    }
    await rate('file:'+me,20,day)
    const bytes=await readBody(req,(audio||video?32:6)*1024*1024)
    check(bytes.length>0,'Пустой файл')
    const header=bytes.subarray(0,16)
    const s=String.fromCharCode(...header)
    const type=video?(s.slice(4,8)==='ftyp'&&!s.slice(8,12).startsWith('M4A')?'video/mp4':null):audio?(s.startsWith('ID3')||header[0]===255&&(header[1]&224)===224?'audio/mpeg':s.slice(4,8)==='ftyp'?'audio/mp4':null):photoType(bytes)
    check(type,'Неподдерживаемый формат')
    const id=nonce()
    await env.BUCKET.put(id,bytes,{customMetadata:{owner:me},httpMetadata:{contentType:type}})
    if(audio)await run('INSERT INTO releases(id,handle,title,created,cover,clip,caption) VALUES(?,?,?,?,?,?,?)',id,me,title,now,cover||profile(user).avatar||null,clip||null,caption)
    return json({id})
 }else if(path==='/release'){
    check(role==='artist','Нужен статус артиста',403)
    const title=str(data.title,150)
    check(title)
    const cover=str(data.cover)
    if(cover){
      check(/^[a-f0-9]{64}$/.test(cover))
      const file=await env.BUCKET.head(cover)
      check(file?.customMetadata?.owner===me&&file.httpMetadata.contentType.startsWith('image/'))
    }
    const updated=await run('UPDATE releases SET title=?,caption=?,cover=coalesce(?,cover) WHERE id=? AND handle=?',title,str(data.caption,240),cover||null,str(data.id).slice(5),me)
    check(updated.meta.changes,'Релиз не найден',404)
 }else if(path==='/played'){
    const id=str(data.id).slice(5)
    await rate('played:'+me+id,1,600000)
    await run('UPDATE releases SET played=played+1 WHERE id=?',id)
 }else if(path.startsWith('/oauth/'))return connect(path,env,u,sid,data,first,run)
 else check(false,'Нет такого запроса',404)
 return json()
}
export default {async fetch(req,env){
 try{return await route(req,env)}
 catch(e){return json({error:e.status?e.message:'Сервис временно недоступен'},e.status||500)}
}}

const providers = {
  spotify: ['SPOTIFY','https://accounts.spotify.com/authorize','https://accounts.spotify.com/api/token','playlist-read-private playlist-read-collaborative user-modify-playback-state'],
  youtube: ['GOOGLE','https://accounts.google.com/o/oauth2/v2/auth','https://oauth2.googleapis.com/token','https://www.googleapis.com/auth/youtube.readonly'],
  soundcloud: ['SOUNDCLOUD','https://secure.soundcloud.com/authorize','https://secure.soundcloud.com/oauth/token',''],
  deezer: ['DEEZER','https://connect.deezer.com/oauth/auth.php','https://connect.deezer.com/oauth/access_token.php','basic_access']
}
function provider(id,env,origin){
 check(typeof id==='string' && Object.hasOwn(providers,id))
 const [prefix,auth,exchange,scope]=providers[id]
 return {spotify:id==='spotify',client:env[prefix+'_ID'],secret:env[prefix+'_SECRET'],
   redirect:origin+'/oauth/callback/'+id,auth,exchange,scope}
}
async function services(env,sid,first) {
 return Promise.all(Object.keys(providers).map(async id=>{
   const p=provider(id,env,''), link=await first('SELECT access FROM connections WHERE session=? AND provider=? AND expires>?',sid,id,Date.now())
   return {id,ready:!!(p.client&&p.secret),connected:!!link?.access,pending:!!link&&!link.access}
 }))
}
async function callback(id,env,u,first,run){
 const p=provider(id,env,u.origin)
 check(p.client&&p.secret,'Сервис пока недоступен',503)
 const link=await first('DELETE FROM connections WHERE state=? AND provider=? AND expires>? RETURNING *',await digest(u.searchParams.get('state')||''),id,Date.now())
 if(!link||!u.searchParams.get('code'))return page('Вход отменён','Вернитесь в Echo и попробуйте ещё раз.')
 const body=new URLSearchParams({grant_type:'authorization_code',code:u.searchParams.get('code'),redirect_uri:p.redirect,code_verifier:link.verifier,client_id:p.client})
 const headers={}
 if(p.spotify)headers.Authorization='Basic '+btoa(p.client+':'+p.secret)
 else body.set('client_secret',p.secret)
 // Deezer uses its own server-to-server exchange and does not support PKCE.
 const res=id==='deezer'
   ? await fetch(p.exchange+'?'+new URLSearchParams({app_id:p.client,secret:p.secret,code:body.get('code'),output:'json'}),{redirect:'error'})
   : await fetch(p.exchange,{method:'POST',headers,body,redirect:'error'})
 if(!res.ok)return page('Вход не завершён','Проверьте разрешения в сервисе и повторите вход из Echo.')
 const token=await res.json()
 check(typeof token.access_token==='string'&&token.access_token,'Сервис отклонил вход')
 await run('INSERT OR IGNORE INTO connections(session,provider,access,expires) VALUES(?,?,?,?)',link.session,id,token.access_token,Date.now()+1000*Math.min(3600,Number(token.expires_in||token.expires)||3600))
 return page('Готово','Вернитесь в Echo, чтобы выбрать плейлист.<p><a href="echoplayer://services">Открыть Echo на iPhone</a></p>')
}
async function connect(path,env,u,sid,data,first,run){
 const id=data.provider, p=provider(id,env,u.origin)
 check(p.client&&p.secret,'Сервис пока не подключён. Можно перенести файл плейлиста.',503)
 if(path==='/oauth/start'){
    const state=nonce(),verifier=nonce()
    const challenge=btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(verifier))))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
    await run('INSERT OR REPLACE INTO connections(session,provider,state,verifier,expires) VALUES(?,?,?,?,?)',sid,id,await digest(state),verifier,Date.now()+600000)
    const query=id==='deezer'
      ? {app_id:p.client,redirect_uri:p.redirect+'?state='+state,perms:p.scope}
      : {client_id:p.client,redirect_uri:p.redirect,response_type:'code',state,code_challenge:challenge,code_challenge_method:'S256'}
    if(id!=='deezer'&&p.scope)query.scope=p.scope
    if(id==='youtube')query.prompt='select_account'
    if(p.spotify)query.show_dialog='true'
    return json({url:p.auth+'?'+new URLSearchParams(query)})
 }
 if(path==='/oauth/stop'){
    await run('DELETE FROM connections WHERE session=? AND provider=?',sid,id)
    return json()
 }
 const link=await first('SELECT access FROM connections WHERE session=? AND provider=? AND expires>?',sid,id,Date.now())
 check(link?.access,'Войдите в сервис повторно',403)
 const headers={Authorization:'Bearer '+link.access}
 if(path==='/oauth/play'){
    check(p.spotify&&/^spotify:track:[A-Za-z0-9]{22}$/.test(data.uri))
    const result=await fetch('https://api.spotify.com/v1/me/player/play',{method:'PUT',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({uris:[data.uri]})})
    check(result.ok,'Нужен Spotify Premium и активное устройство Spotify Connect')
    return json()
 }
 check(['/oauth/lists','/oauth/items'].includes(path))
 const list=data.list
 check(!list||/^[\w-]{1,120}$/.test(list))
 if(id==='deezer'||id==='soundcloud'){
   const sc=id==='soundcloud'
   check(!list||/^\d+$/.test(list))
   const base=sc?'https://api.soundcloud.com':'https://api.deezer.com'
   const endpoint=list?'/playlists/'+list+'/tracks':'/me/playlists'
   const path=sc?endpoint:endpoint.replace('/playlists/','/playlist/')
   const result=[]
   for(let page=0;page<10;page++){
     const url=new URL(base+path)
     url.searchParams.set(sc?'offset':'index',String(page*50))
     url.searchParams.set('limit','50')
     if(!sc)url.searchParams.set('access_token',link.access)
     const response=await fetch(url,{headers:sc?{Authorization:'OAuth '+link.access}:{},redirect:'error'})
     check(response.ok,'Сервис не открыл библиотеку. Проверьте разрешения.',422)
     const data=await response.json()
     const items=sc?(data.collection||data):data.data
     check(Array.isArray(items)&&!data.error,'Сервис не открыл библиотеку. Войдите повторно.',422)
     for(const t of items){
       if(!t?.title)continue
       if(!list)result.push({id:String(t.id),title:t.title})
       else {
         const artist=sc?(t.publisher_metadata?.artist||t.user?.username):t.artist?.name
         if(artist)result.push({artist,title:t.title})
       }
     }
     if(items.length<50||(!sc&&!data.next))break
   }
   return json(result)
 }
 let next='',out=[]
 do {
   const spotifyPath=list?'playlists/'+list+'/items':'me/playlists'
   const youtubePath=list?'playlistItems?part=snippet&playlistId='+list:'playlists?part=snippet&mine=true'
   const url=p.spotify?'https://api.spotify.com/v1/'+spotifyPath+'?limit=50&offset='+out.length:
    'https://www.googleapis.com/youtube/v3/'+youtubePath+'&maxResults=50&pageToken='+encodeURIComponent(next)
   let res=await fetch(url,{headers})
   if(p.spotify&&list&&res.status===404)res=await fetch(url.replace('/items?','/tracks?'),{headers})
   check(res.ok,'Сервис не открыл этот плейлист. Проверьте доступ или повторите вход.',422)
   const obj=await res.json()
   for(const item of obj.items||[]){
     if(!list)out.push(item&&{id:item.id,title:item.name||item.snippet?.title})
     else if(p.spotify){
       const t=item?.item||item?.track
       out.push(t&&{artist:t.artists?.[0]?.name,title:t.name,uri:t.uri})
     }else{
       const t=item.snippet
       const parts=t.title.split(/ [—–-] /)
       out.push({artist:parts.length>1?parts.shift():(t.videoOwnerChannelTitle||'').replace(/ - Topic$/,''),title:parts.join(' - ')})
     }
   }
   next=p.spotify?obj.next:obj.nextPageToken
   if(!obj.items?.length)break
 }while(next&&out.length<500)
 return json(out.filter(t=>t?.title&&(list?t.artist:t.id)))
}
