// Only static player resources belong in this cache. Account, chat and media
// requests go to the server. Audio explicitly saved by the listener lives in IDB.
const version='echo-shell-__BUILD__';
const files=__FILES__;
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(version);
  await cache.addAll(files.map(path=>new Request(path,{cache:'reload'})));
  await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const name of await caches.keys())if(name.startsWith('echo-shell-')&&name!==version)await caches.delete(name);
  await self.clients.claim();
})()));
async function serve(request,path){
  const cache=await caches.open(version);
  const saved=await cache.match(path);
  if(!saved)return fetch(request);
  const range=request.headers.get('range');
  if(!range)return saved;
  // Safari probes the first two bytes and subsequently seeks with Range.
  const parts=/^bytes=(\d+)-(\d*)$/.exec(range);
  if(!parts)return fetch(request);
  const data=await saved.blob();
  const start=+parts[1], end=Math.min(parts[2]?+parts[2]:Infinity,data.size-1);
  if(start>end)return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+data.size}});
  return new Response(data.slice(start,end+1),{status:206,headers:{
    'Content-Type':data.type,'Content-Length':String(end-start+1),'Accept-Ranges':'bytes',
    'Content-Range':'bytes '+start+'-'+end+'/'+data.size
  }});
}
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  if(event.request.method==='GET'&&url.origin===self.location.origin&&files.includes(url.pathname))
    event.respondWith(serve(event.request,url.pathname));
});
