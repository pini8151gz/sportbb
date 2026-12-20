/* ============================================
   ספורט BB — Cloudflare Worker (פרוקסי + קאש)
   ============================================
   פריסה: dash.cloudflare.com → Workers → Create → הדבקה → Deploy
   ואז מעתיקים את הכתובת ל-WORKER_URL ב-index.html
*/

const ALLOWED = new Set([
  'webws.365scores.com',
  'rss.walla.co.il',
  'www.sport5.co.il',
  'feeds.bbci.co.uk',
  'www.skysports.com',
  'www.kan.org.il',
]);

function ttlFor(host){
  return host === 'webws.365scores.com' ? 30 : 300;
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const target = url.searchParams.get('u');
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
    };
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (!target) return new Response('חסר פרמטר u', { status: 400, headers: cors });
    let targetUrl;
    try { targetUrl = new URL(target); } catch { return new Response('כתובת לא תקינה', { status: 400, headers: cors }); }
    if (!ALLOWED.has(targetUrl.hostname)) {
      return new Response('דומיין לא מורשה', { status: 403, headers: cors });
    }
    const cache = caches.default;
    const cacheKey = new Request(targetUrl.toString());
    let response = await cache.match(cacheKey);
    if (!response) {
      const upstream = await fetch(targetUrl.toString(), {
        headers: {
          'accept': 'application/json, application/rss+xml, text/xml, */*',
          'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
          'referer': 'https://www.365scores.com/',
        },
      });
      response = new Response(upstream.body, upstream);
      response.headers.set('Cache-Control', `s-maxage=${ttlFor(targetUrl.hostname)}`);
      if (upstream.ok) await cache.put(cacheKey, response.clone());
    }
    const out = new Response(response.body, response);
    Object.entries(cors).forEach(([k, v]) => out.headers.set(k, v));
    return out;
  },
};
