// Only anonymous static resources in this particular Pages project are eligible.
const release = '__RELEASE__';
const root = new URL(self.registration.scope);
const prefix = 'exam-static:' + root.pathname + ':';
const name = prefix + release;
const dictionaryName = 'exam-lexicon:' + root.pathname;
const shards = new Set(__LEXICON_KEYS__.map(key=>new URL('lexicon/'+key+'.json',root).href));
const fonts = new Set(__FONT_FILES__.map(key=>new URL(key,root).href));

async function save(cache, key, response, home = false) {
  if (!cache || !response.ok || response.redirected) return;
  const type = response.headers.get('Content-Type') || '';
  if (home) {
    if (!type.startsWith('text/html')) return;
    const content = await response.clone().text();
    if (!content.includes('<meta name="exam-release" content="' + release + '">')) return;
  } else if (fonts.has(key)) {
    if (!type.startsWith('font/woff2')) return;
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
      // Shard filenames are hashes of the public JSON. Keep unchanged files
      // across site releases, including files saved by the previous worker.
      const dictionary = await caches.open(dictionaryName);
      for (const request of await dictionary.keys()) {
        if (!shards.has(request.url)) await dictionary.delete(request);
      }
      for (const key of await caches.keys()) {
        if (!key.startsWith(prefix) || key===name) continue;
        const previous = await caches.open(key);
        for (const request of await previous.keys()) {
          if (!shards.has(request.url)) continue;
          const response = await previous.match(request);
          if (response) await save(dictionary,request,response);
        }
        await caches.delete(key);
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
  if (!home && !fonts.has(url.href) && (url.search || !/^(?:(?:data\/(?:\d{4}\/)?|henan\/|shandong\/|sichuan\/|liaoning\/|jiangsu\/|lexicon\/|dict\/)[\w-]+\.json|word-sources\.json|study-abroad-2019\.png)$/.test(path))) return;
  const key = home ? root.href : url.href;
  const cache = caches.open(shards.has(key) ? dictionaryName : name).catch(()=>null);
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
