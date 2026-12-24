// Only six directory names and their digests live in the page. All requests
// use a versioned URL, also used as the public Cache Storage key.
const versions=JSON.parse(document.querySelector('#province-versions').textContent);
const cacheName='exam-lessons:v1:'+new URL('./',location.href).pathname;
const memory=new Map();
const directory=new Map();
let active, pendingIndex;

export function cancelLesson(){
  active?.abort();
  active=null;
  pendingIndex=null;
}

async function decode(response,rev,validate){
  if(!response.ok || response.redirected)throw Error('资源不可用');
  const bytes=await response.arrayBuffer();
  if(globalThis.crypto?.subtle){
    const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
    const actual=Array.from(digest.slice(0,12),v=>v.toString(16).padStart(2,'0')).join('');
    if(actual!==rev)throw Error('资料版本不符');
  }
  const data=JSON.parse(new TextDecoder().decode(bytes));
  if(!validate(data))throw Error('资料格式错误');
  return {data,bytes};
}

async function resource(path,rev,validate,isIndex=false){
  const url=new URL(path+'?v='+rev,location.href).href;
  const pool=isIndex ? directory : memory;
  if(pool.has(url)){
    const data=pool.get(url);
    pool.delete(url);
    pool.set(url,data);
    return data;
  }
  const controller=new AbortController();
  active=controller;
  const {signal}=controller;
  const timer=setTimeout(()=>controller.abort(),15000);
  try{
    let cache,value;
    try{
      cache=await globalThis.caches?.open(cacheName);
      const hit=await cache?.match(url);
      if(hit)value=await decode(hit,rev,validate);
    }catch{ /* An evicted/corrupt entry or a disabled cache must not block a lesson. */ }
    if(signal.aborted)throw Error('已取消');
    if(!value){
      const response=await fetch(url,{signal,credentials:'omit',cache:'no-cache'});
      value=await decode(response,rev,validate);
      if(cache && !signal.aborted){
        const fresh=new Response(value.bytes,{headers:{'Content-Type':'application/json'}});
        // Evict only obsolete revisions of this public file, never user stores.
        cache.put(url,fresh).then(async()=>{
          const keys=await cache.keys(url,{ignoreSearch:true});
          await Promise.all(keys.filter(k=>k.url!==url).map(k=>cache.delete(k)));
        }).catch(()=>{});
      }
    }
    if(signal.aborted)throw Error('已取消');
    pool.set(url,value.data);
    if(!isIndex && pool.size>12)pool.delete(pool.keys().next().value);
    return value.data;
  }finally{
    clearTimeout(timer);
    if(active===controller)active=null;
  }
}

// Only a resolved choice or a deep link can reach here. Share the very same
// request with the application while its script and first font are in flight.
export function beginCatalog(region){
  const task=catalogFor(region);
  pendingIndex={region,task};
  task.catch(()=>{}); // Error is shown by the waiting application, with retry.
}

export function catalogFor(region){
  if(pendingIndex?.region===region){
    const {task}=pendingIndex;
    pendingIndex=null;
    return task;
  }
  const {folder,rev}=versions[region];
  return resource(folder+'/catalog-v1.json',rev,data=>
    data && Object.keys(data).length>0 && Object.entries(data).every(([year,rows])=>
      /^\d{4}$/.test(year) && Array.isArray(rows) && rows.length>0 &&
      rows.every(row=>/^[a-z0-9-]+$/.test(row.id) && /^[a-f0-9]{24}$/.test(row.rev))),true);
}

export function lessonFor(region,catalog,year,id){
  const row=catalog[year].find(item=>item.id===id);
  if(!row)throw Error('目录中没有这一篇');
  return resource(versions[region].folder+'/'+year+'/'+id+'.json',row.rev,
    unit=>unit.id===id && unit.sheetId===row.sheetId && Array.isArray(unit.passages));
}

const regionKey='exam.province.v1';
const pickerKey=region=>'exam.selection.v1.'+region;
export function rememberRegion(region){
  try{localStorage.setItem(regionKey,region)}catch{}
}

export function lastRegion(){
  try{
    const saved=localStorage.getItem(regionKey);
    if(Object.hasOwn(versions,saved))return saved;
  }catch{}
}

export function saveSelection(region,year,types){
  try{localStorage.setItem(pickerKey(region),JSON.stringify({year,types}))}catch{}
}

export function lastSelection(region){
  try{
    const prior=JSON.parse(localStorage.getItem(pickerKey(region)));
    if(/^\d{4}$/.test(prior?.year) && Array.isArray(prior.types) && prior.types.every(t=>typeof t==='string'))return prior;
  }catch{}
  return {};
}
