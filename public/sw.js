/* ספורט BB — cache-first לתמונות ו-CSS ממוספר, network-first לדף, JS ו-API */
const CACHE='sportbb-v57';
const SHELL=['./manifest.json','./icon-192.png','./favicon-32.png','./sport.css?v=142'];
const STATIC_RE=/\.(?:png|jpg|jpeg|webp|svg|woff2?)$/i;
function isCacheableStatic(url){
  const p=url.pathname;
  if(p.startsWith('/tv/')||p.startsWith('/share/')) return true;
  if(p==='/sport.css' && url.searchParams.has('v')) return true;
  if(STATIC_RE.test(p)) return true;
  return false;
}
self.addEventListener('install',e=>{
  e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL).catch(()=>{})).then(()=>self.skipWaiting()));
});
self.addEventListener('activate',e=>{
  e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));
});
self.addEventListener('fetch',e=>{
  const url=new URL(e.request.url);
  /* סרטוני X ציבוריים: הזרמה ישירה בלי לשלוח את כתובת האתר, ובלי אחסון הסרטון במטמון */
  if(url.protocol==='https:' && url.hostname==='video.twimg.com' && e.request.method==='GET'){
    const headers={};
    const range=e.request.headers.get('range');
    if(range) headers.range=range;
    e.respondWith(fetch(url.href,{mode:'cors',referrerPolicy:'no-referrer',headers}).catch(()=>{
      return fetch('/api/x-list?stream='+encodeURIComponent(url.href),{headers});
    }));
    return;
  }
  if(url.origin!==location.origin)return;
  if(e.request.method!=='GET')return;
  if(isCacheableStatic(url)){
    e.respondWith(caches.match(e.request).then(cached=>{
      if(cached) return cached;
      return fetch(e.request).then(r=>{
        if(r.ok){
          const copy=r.clone();
          caches.open(CACHE).then(c=>c.put(e.request,copy)).catch(()=>{});
        }
        return r;
      });
    }));
    return;
  }
  e.respondWith(fetch(e.request).then(r=>{
    if(r.ok && (url.pathname.endsWith('.png')||url.pathname.endsWith('.jpg')||url.pathname==='/sport.css')){
      const copy=r.clone();
      caches.open(CACHE).then(c=>c.put(e.request,copy)).catch(()=>{});
    }
    return r;
  }).catch(()=>caches.match(e.request)));
});
