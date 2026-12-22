// Only anonymous static resources in this particular Pages project are eligible.
const release = '3d4dadfca9778fc8';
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
      const response = await fetch(root.href,{cache:self.registration.active?'no-cache':'force-cache',credentials:'omit'});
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
  const home = request.mode==='navigate' && (path==='' || path==='index.html');
  if (!home && (url.search || !/^(?:(?:data\/(?:\d{4}\/)?|henan\/|shandong\/|sichuan\/|liaoning\/|jiangsu\/|lexicon\/|dict\/)[\w-]+\.json|word-sources\.json|study-abroad-2019\.png)$/.test(path))) return;
  const key = home ? root.href : url.href;
  const cache = caches.open(name).catch(()=>null);
  const cached = cache.then(store=>store?.match(key)).catch(()=>undefined);
  const reload = ['reload','no-cache'].includes(request.cache);
  // A deliberate refresh goes to the network. The release fingerprint invalidates
  // the shell and previously viewed JSON together when a new build is installed.
  const network = cached.then(hit => {
    if (hit && !reload) return null;
    return fetch(request).then(response=>({response,copy:response.clone()}));
  });
  event.respondWith((async()=>{
    const hit=await cached;
    if (hit && !reload) return hit;
    try {
      const {response}=await network;
      return response.ok || !hit ? response : hit;
    } catch (error) {
      if (hit) return hit;
      throw error;
    }
  })());
  event.waitUntil(network.then(async pair=>{
    if (pair) await save(await cache,key,pair.copy,home);
  }).catch(()=>{}));
});
