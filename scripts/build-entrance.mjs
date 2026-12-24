import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {choices,entrance} from './entrance.mjs';

export async function buildEntrance(output,versions){
  const source=path=>readFile(new URL(path,import.meta.url),'utf8');
  const original=await source('../index.html');
  const body=original.split('<body>')[1].split('<noscript>')[0].replace('<!-- OPTIONS -->',choices());
  const styles=await Promise.all(Array.from(original.matchAll(/<link rel="stylesheet" href="([^"]+)"/g),m=>source('../'+m[1])));
  const globals=await Promise.all(['icons','account','legacy-wordbook','learning'].map(f=>source('../'+f+'.js')));
  // Same-origin external scripts work with the existing strict CSP. No inline event handlers.
  const beacon=original.match(/<script type='module' src='https:\/\/static\.cloudflareinsights\.com[^>]*><\/script>/)?.[0];
  const study=[
    "'use strict';",
    'document.body.insertAdjacentHTML("beforeend",'+JSON.stringify('<style>'+styles.join('\n')+'</style>'+body)+');',
    ...globals,
    `import('./app.js').then(()=>{
      document.querySelector('#province-chooser').remove();
      document.querySelector('#opening').remove();
      window.dispatchEvent(new Event('study-ready'));
      const tracker=document.querySelector('#analytics').content.querySelector('script');
      if(tracker){
        const beacon=document.createElement('script');
        for(const attr of tracker.attributes)beacon.setAttribute(attr.name,attr.value);
        document.head.append(beacon);
      }
    }).catch(()=>window.dispatchEvent(new Event('study-error')));`
  ].join('\n');
  const hash=createHash('sha256').update(study).digest('base64');
  const home=original.split('<title>')[0]+`<title>专升本英语历年真题</title>
    <link rel="icon" href="data:,"><style>${await source('entrance.css')}</style></head>
    <body style="margin:0">${entrance(versions,'?mode=wordbook')}
    <template id="analytics">${beacon || ''}</template>
    <noscript>请启用 JavaScript 以查看试卷。</noscript>
    <script src="entrance.js" data-study="study.js?v=${encodeURIComponent(hash.slice(0,16))}" data-integrity="sha256-${hash}"></script>
    </body></html>`;
  await writeFile(new URL('study.js',output),study);
  await writeFile(new URL('entrance.js',output),await source('entrance.js'));
  await writeFile(new URL('index.html',output),home);
}
