// Only anonymous static resources in this particular Pages project are eligible.
const release = '3988604d30c30577';
const root = new URL(self.registration.scope);
const prefix = 'exam-static:' + root.pathname + ':';
const name = prefix + release;

async function save(cache, key, response, home = false) {
  if (!cache || !response.ok || response.redirected) return;
  const type = response.headers.get('Content-Type') || '';
  if (home) {
    if (!type.startsWith('text/html')) return;
    const content = await response.clone().text();
    if (!content.includes('<meta name="exam-release" content="' + release + '">')) return;
  } else if (!type.startsWith('application/json') && !type.startsWith('image/png')) return;
  await cache.put(key, response);
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(name);
      const shell = new URL('?v='+release,root);
      const response = await fetch(shell,{cache:'no-cache',credentials:'omit'});
      await save(cache,root.href,response,true);
    } catch { /* Optional cache. The application can always load over HTTP. */ }
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    try {
      for (const key of await caches.keys()) {
        if (key.startsWith(prefix) && key!==name) await caches.delete(key);
      }
    } catch {}
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== root.origin || !url.pathname.startsWith(root.pathname)) return;
  const path = url.pathname.slice(root.pathname.length);
  const home = request.mode==='navigate' && (path==='' || path==='index.html' || path==='wordbook.html');
  if (!home && (url.search || !/^(?:(?:data\/(?:\d{4}\/)?|henan\/|shandong\/|sichuan\/|liaoning\/|jiangsu\/|lexicon\/|dict\/)[\w-]+\.json|word-sources\.json|study-abroad-2019\.png)$/.test(path))) return;
  const key = home ? root.href : url.href;
  const cache = caches.open(name).catch(()=>null);
  const cached = cache.then(store=>store?.match(key)).catch(()=>undefined);
  const reload = ['reload','no-cache'].includes(request.cache);
  // Both entry files contain the same app and route from location. Revalidate
  // HTML on navigation, even when the browser has not yet updated this worker.
  // Keep the fast cache-first path for lessons, dictionaries and images.
  const network = cached.then(hit => {
    if (!home && hit && !reload) return null;
    return fetch(request,home ? {cache:'no-cache'} : {}).then(response=>({response,copy:response.clone()}));
  });
  event.respondWith((async()=>{
    const hit=await cached;
    if (!home && hit && !reload) return hit;
    let timer;
    try {
      // A slow connection must not block offline study. Explicit reloads
      // wait for the server, with the same fallback on failure.
      const result=hit && !reload ? await Promise.race([
        network, new Promise(resolve=>{timer=setTimeout(()=>resolve(null),1500);})
      ]) : await network;
      if (!result || (!result.response.ok && hit)) return hit;
      return result.response;
    } catch (error) {
      if (hit) return hit;
      throw error;
    } finally {
      clearTimeout(timer);
    }
  })());
  event.waitUntil(network.then(async pair=>{
    if (pair) await save(await cache,key,pair.copy,home);
  }).catch(()=>{}));
});
