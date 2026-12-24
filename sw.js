// Only anonymous static resources in this particular Pages project are eligible.
const release = '4b829326cdd36437';
const root = new URL(self.registration.scope);
const prefix = 'exam-static:' + root.pathname + ':';
const name = prefix + release;
const dictionaryName = 'exam-lexicon:' + root.pathname;
const shards = new Set(["886253ed6d3e3bd8","1487ede262e9969d","0741a54cfd00b216","5ce8fda67caa33e8","c1df89b2db932919","ef1c8bb93717bb8f","9411fd51fc8fed83","97f301794520a35f","8fba1078fa72fc0f","cac7215e4664b94a","b3fc5a806a21e34c","bc9a074a95c5640e","0540a0deb743c865","c7337a739497db24","d4883294a8bc3193","57442019b6d0cf16","d3b2d7fd4c60e516","a2c4b10b4fa055be","214d95329bdc7ef3","df8151b7ad8ff3c9","f1d7cc31f2d273f9","70dc1ce161c96339","bb0f38f3b7fc6642","ba45cd7ca1ac1c1a","2466430e2fd73898","74337fbbc742e7f4","881c41107d0b878f","e9be3f6bd62154ca","2503ba143f2fef37","e8d6a5dae53aef6e","0682e2385f36487b","d12bf3a5bade2537","cfa3883c007d57f7","824130fd9020285d","ba8d29db7328d1ee","891aa076cdc5cdd1","7087e8149e9fadbd","eec896581cd682ab","f6c4b16b6a89f99b","8323eec557b83a46","e4de36fbd4a2f7fe","3067700f5be94516","a88cf68f26ecd183","aeed0866f9c00356","28f27e344d178d56","049c50bb2e688818","76a8ed887139ded8","c779e6b2b14b0917","475b8bc70eb8913c","f4531a24886a4aa2","b8e3e457ee67459f","4ff3d578e5d17138","0eb49d3bceaa58f3","c4703f86bf0391c5","ffad40cfba49818e","1cacb882a507d29a","a41b9e26469ed3f1","4b37d45a57b2877d","4ce3b436cd52f60b","af2800742529c7e4","b2d5c2408b314050","43ec238b873440ed","f2cc0063b34756aa","62de44e043d9a211","cccf9d04cfc886a9","0a0f2f8431f943ae","24ff3d0a307bf4cc","d1616642950299fb","40a6bf27426ff46d","dd4e05ee596d7a2b","f76bd091ed58e9a6","f83e5e3e1a5ddb7c","a60d1de671a83163","01ad8d857fa2a9e7","86209a80a6e445de","64456bf9a976a351","3788ddcc0d583815","220578b1449bc8c1","2cf20a4465f22f63","e7c1127c361ac6af","e758b8195d7fec12","82b2456180043d97","fb4677c68e0acc9f","4e35e515cce11863","3ffc3e76868643e9","84e2022a86ca4d29","b9dcd0ee0821d7ed","163f088d6587ee7d","fa3f255e9b89ec58","4c5650cbc29157ff","0633e8a1ed38042d","3d5653678a323a40","5b59840e0c2bcfd1","10b963686804c2e9","de643f469096cb5a","12ae1236ca164ea0","e5510fc075617bf4","7f1ac78cce21bb38","3367a6915c8fe3d2"].map(key=>new URL('lexicon/'+key+'.json',root).href));
const study = new URL('study.js?v=0826e379bc68025a',root).href;
const fonts = new Set(["fonts/han-00-96fecb1d39bf.woff2","fonts/han-01-96779bfa12c6.woff2","fonts/han-02-0fd396a64284.woff2","fonts/han-03-6c015cee9cc5.woff2","fonts/han-04-639a6c3fbaa1.woff2","fonts/han-05-8e8d46af19b9.woff2","fonts/han-06-d1328a810d14.woff2","fonts/han-07-395fcbd66590.woff2","fonts/han-08-539c53273858.woff2","fonts/han-09-9b9544103f60.woff2","fonts/han-10-4c7b02468b87.woff2","fonts/ipa-bc9096026d6d.woff2","fonts/inter-latin-600-normal.woff2","fonts/entrance.woff2"].map(key=>new URL(key,root).href));

async function save(cache, key, response, home = false) {
  if (!cache || !response.ok || response.redirected) return;
  const type = response.headers.get('Content-Type') || '';
  if (home) {
    if (!type.startsWith('text/html')) return;
    const content = await response.clone().text();
    if (!content.includes('<meta name="exam-release" content="' + release + '">')) return false;
  } else if (key===study) {
    if(!type.includes('javascript'))return;
  } else if (fonts.has(key)) {
    if (!type.startsWith('font/woff2')) return;
  } else if (!type.startsWith('application/json') && !type.startsWith('image/png')) return;
  await cache.put(key, response);
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(name);
      // Reuse the HTTP cache instead of redownloading the HTML under a new query.
      const response = await fetch(root.href,{cache:'force-cache'});
      if(await save(cache,root.href,response,true)===false){
        await save(cache,root.href,await fetch(root.href,{cache:'no-cache'}),true);
      }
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
  if (!home && url.href!==study && !fonts.has(url.href) && (url.search || !/^(?:(?:lexicon\/|dict\/)[\w-]+\.json|word-sources\.json|study-abroad-2019\.png)$/.test(path))) return;
  const key = home ? root.href : url.href;
  const cache = caches.open(shards.has(key) ? dictionaryName : name).catch(()=>null);
  const cached = cache.then(store=>store?.match(key)).catch(()=>undefined);
  const reload = ['reload','no-cache'].includes(request.cache);
  // Serve a matching shell immediately, revalidate in the background. A changed
  // release installs a new worker/cache. Reload explicitly waits for fresh HTML.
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
      if(hit && !reload)return hit;
      const result=hit ? await Promise.race([
        network, new Promise(resolve=>{timer=setTimeout(()=>resolve(null),5000);})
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
    if(pair && await save(await cache,key,pair.copy,home)===false && home){
      await self.registration.update().catch(()=>{});
    }
  }).catch(()=>{}));
});

// First visit via a deep link: the study bundle can finish before the worker takes control.
self.addEventListener('message',event=>{
  if(event.data!=='study-ready')return;
  event.waitUntil((async()=>{
    const cache=await caches.open(name);
    if(!await cache.match(study)){
      await save(cache,study,await fetch(study,{cache:'force-cache'}));
    }
  })().catch(()=>{}));
});
