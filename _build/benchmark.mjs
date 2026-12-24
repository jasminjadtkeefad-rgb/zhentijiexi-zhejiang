// Serve the exact generated files at the Pages path. Measure requests at the server,
// including worker traffic (invisible to page-only instrumentation).
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright-core';
import {fileURLToPath} from 'node:url';
import {resolve,extname} from 'node:path';
const root=resolve(process.argv[2]||fileURLToPath(new URL('../',import.meta.url)));
const base='/zhentijiexi-zhejiang/';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium'});
let log=[],rtt,bps;
const mem=new Map();
const server=createServer((req,res)=>{
 const u=new URL(req.url,'http://localhost');
 const path=u.pathname.slice(base.length)||'index.html';
 if(!u.pathname.startsWith(base)||!/^[\w./-]+$/.test(path)||path.includes('..'))return res.writeHead(404).end();
 const type={'.html':'text/html','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.json':'application/json','.png':'image/png'}[extname(path)];
 if(!type)return res.writeHead(404).end();
 const zip=!['.woff2','.png'].includes(extname(path));
 if(!mem.has(path)){
   try {
     const raw=readFileSync(resolve(root,path));
     mem.set(path,{data:zip?gzipSync(raw):raw,etag:'"'+createHash('sha256').update(raw).digest('hex')+'"'});
   }catch{return res.writeHead(404).end()}
 }
 const {data,etag}=mem.get(path);
 const same=req.headers['if-none-match']===etag;
 const size=same?0:data.length;
 log.push({path:path+u.search,bytes:size});
 setTimeout(()=>{
  const header={'Cache-Control':'max-age=600','Content-Type':type,ETag:etag};
  if(same)return res.writeHead(304,header).end();
  if(zip)header['Content-Encoding']='gzip';
  res.writeHead(200,{...header,'Content-Length':data.length}).end(data);
 }, rtt+1000*size/bps);
});
await new Promise(done=>server.listen(0,'127.0.0.1',done));
const url='http://127.0.0.1:'+server.address().port+base;
const selector='#practice-setup, #province-chooser:not([hidden])';
const version=JSON.parse(readFileSync(resolve(root,'version.json'))).release;
try{
for(const mobile of [false,true]){
 rtt=mobile?150:30;bps=mobile?200000:2500000;
 for(let i=0;i<Number(process.argv[3]||5);i++){
  const ctx=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1366,height:900},isMobile:mobile,hasTouch:mobile});
  await ctx.addInitScript(selector=>{
   const observer=new MutationObserver(()=>{
    const el=document.querySelector(selector);
    if(!el||el.offsetWidth===0)return;
    observer.disconnect();
    document.fonts.ready.then(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>{window.readyTime=Math.round(performance.now())})));
   });
   observer.observe(document,{childList:true,subtree:true,attributes:true});
  },selector);
  async function visit(kind,href=url){
   const p=await ctx.newPage();
   const cdp=await ctx.newCDPSession(p);
   await cdp.send('Network.enable');
   await cdp.send('Network.setBlockedURLs',{urls:['*cloudflareinsights.com*']});
   log=[];
   await p.goto(href,{waitUntil:'domcontentloaded'});
   await p.waitForFunction(()=>window.readyTime,null,{timeout:12000});
   const t=await p.evaluate(()=>window.readyTime);
   await p.evaluate(async()=>{await navigator.serviceWorker.ready;});
   await p.waitForTimeout(1650);
   const fcp=await p.evaluate(()=>Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime||0));
   console.log(JSON.stringify({version,mobile,i,kind,t:Math.max(t,fcp),fcp,requests:log.length,bytes:log.reduce((n,f)=>n+f.bytes,0),log}));
   return p;
  }
  const first=await visit('cold');
  const chooser=await first.locator('#province-chooser').isVisible();
  await first.close();
  const again=await visit('warm');
  if(chooser) {
    log=[];
    await again.evaluate(()=>{
      const begin=performance.now();
      const changed=new MutationObserver(()=>{
        const setup=document.querySelector('#practice-setup');
        if(!setup || !setup.offsetWidth)return;
        changed.disconnect();
        document.fonts.ready.then(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>{
          window.tapTime=Math.round(performance.now()-begin);
        })));
      });
      changed.observe(document,{childList:true,subtree:true,attributes:true});
      document.querySelector('[data-region=zhejiang]').click();
    });
    await again.waitForFunction(()=>window.tapTime,null,{timeout:12000});
    const t=await again.evaluate(()=>window.tapTime);
    await again.waitForTimeout(500);
    console.log(JSON.stringify({version,mobile,i,kind:'choose',t,requests:log.length,bytes:log.reduce((n,f)=>n+f.bytes,0),log}));
    await again.close();
    await visit('returning');
  }
  await ctx.close();
 }
}
}finally{await browser.close();server.close()}
