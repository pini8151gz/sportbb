/* ספורט BB — network-first להכל חוץ מאייקונים */
const CACHE='sportbb-v22';
const SHELL=['./manifest.json','./icon.png','./icon-192.png','./favicon-32.png','./og.jpg','./sport.css'];
self.addEventListener('install',e=>{
  e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL).catch(()=>{})).then(()=>self.skipWaiting()));
});
self.addEventListener('activate',e=>{
  e.waitUntil(caches.keys().then(keys=>Promise.all(keys.map(k=>caches.delete(k)))).then(()=>self.clients.claim()));
});
self.addEventListener('fetch',e=>{
  const url=new URL(e.request.url);
  if(url.origin!==location.origin)return;
  if(e.request.method!=='GET')return;
  e.respondWith(fetch(e.request).then(r=>{
    if(r.ok && (url.pathname.endsWith('.png')||url.pathname.endsWith('.jpg')||url.pathname.endsWith('.css')||url.pathname==='/sport.css')){
      const copy=r.clone();
      caches.open(CACHE).then(c=>c.put(e.request,copy)).catch(()=>{});
    }
    return r;
  }).catch(()=>caches.match(e.request)));
});
