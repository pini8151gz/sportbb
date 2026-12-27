/* ספורט BB — cache-first לנכסים ממוספרים ותמונות, network-first לדף ול-API */
const CACHE='sportbb-v35';
const SHELL=['./manifest.json','./icon-192.png','./favicon-32.png','./sport.css?v=127','./sport-app.js?v=177'];
const STATIC_RE=/\.(?:png|jpg|jpeg|webp|svg|woff2?)$/i;
function isImmutableAsset(url){
  const p=url.pathname;
  if(p.startsWith('/assets/')||p.startsWith('/tv/')||p.startsWith('/share/')) return true;
  if((p==='/sport-app.js'||p==='/sport.css') && url.searchParams.has('v')) return true;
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
  if(url.origin!==location.origin)return;
  if(e.request.method!=='GET')return;
  if(isImmutableAsset(url)){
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
    if(r.ok && (url.pathname==='/'||url.pathname==='/sport.css')){
      const copy=r.clone();
      caches.open(CACHE).then(c=>c.put(e.request,copy)).catch(()=>{});
    }
    return r;
  }).catch(()=>caches.match(e.request)));
});
