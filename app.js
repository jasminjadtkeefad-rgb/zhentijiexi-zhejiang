'use strict';
const TYPES=[
  ['bank','选词填空','cloze','file'],['reading','阅读理解','reading','reading'],
  ['gap','七选五','sentence-choice','layers'],['cloze','完形填空','integrated','structure'],
  ['short','简答题','short','help'],['c2e','汉译英','zh-en','translate'],
  ['e2c','英译汉','en-zh','translate'],['writing','写作','writing','pen']
];
const fallbackWords=/(?:[A-Za-z]\.){2,}|[A-Za-z]+(?:[’'-][A-Za-z]+)*/g;
const unitCache=new Map();
const E=escapeHTML;
const mobile=matchMedia('(max-width:960px)');
let catalog,year,unit,unitId='bank',generation=0,sentences=[],questions=new Map(),activeQuestion;
let collapsed=false,drawer=false,readingMenu=false,showLabels=false;
function restoreSettings(prefs){
  collapsed=prefs.sidebar==='collapsed';
  showLabels=prefs.pos==='on';
  sidebar();
  $('#lesson-content').classList.toggle('show-pos',showLabels);
  const control=$('#pos-labels');
  if(control)control.checked=showLabels;
}
document.addEventListener('settings-render',e=>restoreSettings(e.detail));
restoreSettings(Learning.values());
const getJSON=async path=>{const r=await fetch(path);if(!r.ok)throw Error('无法载入试卷');return r.json()};
const typeOf=id=>/^r[1-4]$/.test(id)?'reading':id;
function sidebar() {
  document.body.classList.toggle('sidebar-collapsed',!mobile.matches&&collapsed);
  document.body.classList.toggle('sidebar-open',mobile.matches&&drawer);
  const expanded=mobile.matches?drawer:!collapsed;
  $('#sidebar-toggle').setAttribute('aria-expanded',String(expanded));
  $('#sidebar-toggle').setAttribute('aria-label',expanded?'收起侧栏':'展开侧栏');
  $('#sidebar-toggle').title=expanded?'收起侧栏':'展开侧栏';
  $('#sidebar-toggle').innerHTML=icon(expanded?'sidebarClose':'sidebarOpen');
  $('#sidebar-backdrop').hidden=!(mobile.matches&&drawer);
  $('#study-sidebar').inert=mobile.matches&&!drawer;
  $('#sidebar-year-shortcut').hidden=mobile.matches||!collapsed;
}
function toggleSidebar(){
  if(mobile.matches)drawer=!drawer;
  else {collapsed=!collapsed;Learning.set('sidebar',collapsed?'collapsed':'expanded')}
  sidebar();
  if(mobile.matches&&drawer)$('#year').focus();
}
function nav(){
  const rr=(catalog[year]||[]).filter(u=>typeOf(u.id)==='reading');
  $('#sidebar-year-value').textContent=year;
  $('#type-nav').innerHTML=TYPES.map(([id,title,cls,ic])=>{
    const active=typeOf(unitId)===id;
    const row='<button class="type-link type-'+cls+(active?' active':'')+'" data-type="'+id+'" aria-label="'+title+'" title="'+title+'" '+(id==='reading'?'aria-controls="reading-menu" aria-expanded="'+readingMenu+'"':(active?'aria-current="page"':''))+'><span class="type-icon">'+icon(ic)+'</span><span class="type-card-name">'+title+'</span></button>';
    if(id!=='reading')return row;
    return '<div class="type-group">'+row+'<div id="reading-menu" class="reading-subnav" '+(readingMenu?'':'hidden')+'>'+rr.map((u,i)=>'<button class="reading-subnav-link '+(u.id===unitId?'active':'')+'" data-unit="'+u.id+'" '+(u.id===unitId?'aria-current="page"':'')+'><span class="reading-subnav-label">Passage '+['One','Two','Three','Four'][i]+'</span><span class="reading-subnav-topic">'+E(u.topic)+'</span></button>').join('')+'</div></div>';
  }).join('');
}
function loadUnit(y,id){
  const k=y+'/'+id;
  if(!unitCache.has(k))unitCache.set(k,getJSON('data/'+k+'.json').catch(e=>{unitCache.delete(k);throw e}));
  return unitCache.get(k);
}
async function navigate(y,id,{push=true,keepDrawer=false,anchor='',initial=false}={}){
  if(!catalog[y])y='2026';
  if(!catalog[y].some(u=>u.id===id))id='bank';
  const stamp=++generation;year=String(y);unitId=id;
  if(typeOf(id)==='reading')readingMenu=true;
  if(!keepDrawer)drawer=false;
  $('#year').value=year;sidebar();nav();
  const target=catalog[year].find(u=>u.id===id);
  $('#lesson-title').textContent=target.title;
  document.title=year+' '+target.title+' · 浙江省专升本英语历年真题解析';
  $('#main').setAttribute('aria-busy','true');
  if(!initial)window.scrollTo({top:0,behavior:'instant'});
  const link=new URL(location.href);link.searchParams.set('year',year);link.searchParams.set('unit',id);link.hash=anchor;
  if(push && location.href!==link.href)history.pushState(null,'',link);
  $('#lesson-content').innerHTML='<p class="load-line" role="status">正在载入试卷…</p>';
  try{
    const result=await loadUnit(year,id);
    if(stamp!==generation)return;
    unit=result;sentences=unit.passages.flatMap(p=>p.sentences);questions=new Map((unit.questions||[]).map(q=>[q.n,q]));
    render();
    if(anchor)requestAnimationFrame(()=>jump(anchor.replace(/^#/,''),false));
    else if(!keepDrawer && !initial)$('#main').focus({preventScroll:true});
  }catch(error){
    if(stamp!==generation)return;
    $('#lesson-content').innerHTML='<p role="alert">此篇暂时未能载入。 <button class="text-button" id="retry-unit">重新载入</button></p>';
  }finally{if(stamp===generation)$('#main').setAttribute('aria-busy','false')}
}
const posName=p=>Dictionary.labels[p]||'';
const family=p=>({proper:'n',aux:'v',link:'v',art:'det',particle:'adv',contract:'pron',interj:'interj'}[p]||p);
function word(en,t,idx=-1,gloss=''){
  const [a,b,pos,lemma]=t,label=en.slice(a,b);
  if(!/[a-z]/i.test(label)||/^\d/.test(label))return E(label);
  return '<button type="button" class="word" lang="en" data-word="'+E(label)+'" data-lemma="'+E(lemma||label)+'" data-pos="'+E(pos||'')+'" data-sid="'+idx+'"'+(gloss?' data-gloss="'+E(gloss)+'"':'')+'>'+E(label)+'</button>';
}
function words(text,tokens=null,sid=-1,low=0,high=text.length){
  const rows=tokens||unit.lex[text]||[...text.matchAll(fallbackWords)].map(m=>[m.index,m.index+m[0].length,'',m[0]]);
  let cursor=low,out='';
  const original=sentences[sid];
  const gs=(original?.en===text?original.gloss:null)||unit.lexGloss?.[text]||{};
  for(const t of rows){
    if(t[0]<low||t[1]>high)continue;
    const index=t[5]??sid;
    out+=E(text.slice(cursor,t[0]))+word(text,t,index,t[6]||gs[t[0]]||'');cursor=t[1];
  }
  return out+E(text.slice(cursor,high));
}
function answerLabel(q) {
  if(!q.a)return q.answerText||'见解析';
  if(unitId==='bank'||unitId==='cloze')return q.a+'. '+((q.options||unit.options)[q.a]);
  return [q.a,...(q.alternative||[])].join(' / ');
}
function fillButton(n,letterOnly=false){
  const q=questions.get(n);if(!q)return '';
  const cls=letterOnly?'comprehension-answer':'answer-word';
  let label=letterOnly?(q.a?[q.a,...(q.alternative||[])].join(' / '):'见解析'):answerLabel(q);
  return '<button type="button" class="'+cls+'" data-answer="'+n+'" aria-label="第 '+n+' 题，'+E(label)+'，查看解析">'+(letterOnly?'<span class="comprehension-answer-letter">'+E(label)+'</span>':E(label))+'</button>';
}
function paragraph(p){
  let rows=[],cursor=0,out='';
  for(const s of p.sentences){
    const ix=sentences.indexOf(s);
    for(const t of s.tokens)rows.push([t[0]+s.offset,t[1]+s.offset,t[2],t[3],t[4],ix,s.gloss?.[t[0]]||'']);
  }
  const marks=p.spans.map(([a,b,n])=>({a,b,n,kind:'blank'}));
  if(unitId==='e2c'){
    for(const [a,b,n] of p.targets||[])marks.push({a,b,n,kind:'target'})
  }else if(typeOf(unitId)==='reading'){
    let at=[...(unit.underlined||[])];
    for(const q of questions.values()){
      const match=(q.stem||'').match(/underlined (?:word|expression|phrase|sentence)\s*["“'‘]([^"'”’]+)["”'’]/i);
      if(match)at.push(match[1]);
    }
    for(const k of new Set(at)){const a=p.en.toLowerCase().indexOf(k.toLowerCase());if(a>=0 && !marks.some(m=>m.a===a))marks.push({a,b:a+k.length,kind:'underlined'})}
  }
  for(const m of marks.sort((a,b)=>a.a-b.a)){
    if(m.a<cursor)continue;
    out+=words(p.en,rows,-1,cursor,m.a);
    if(m.kind==='blank'){
      out+=fillButton(m.n,unitId==='gap')+'<sup class="blank-number">'+m.n+'</sup>';
    }else{
      if(m.kind==='target')out+='<button class="target-number" data-target="'+m.n+'">'+m.n+'</button> ';
      out+='<u>'+words(p.en,rows,-1,m.a,m.b)+'</u>';
    }
    cursor=m.b;
  }
  return '<p lang="en">'+out+words(p.en,rows,-1,cursor,p.en.length)+'</p>';
}
function choice(k,tx){return '<div class="choice-option"><span class="choice-letter">'+E(k)+'</span><span class="choice-text" lang="en">'+words(tx)+'</span></div>'}
function wordBank(){
  return '<div class="word-bank-wrap"><div class="word-bank">'+Object.entries(unit.options).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>{
    const q=[...questions.values()].find(q=>q.a===k);
    const idx=sentences.findIndex(s=>q&&s.spans.some(span=>span[2]===q.n));
    let tokens=null;
    if(idx>=0){
      const s=sentences[idx],span=s.spans.find(x=>x[2]===q.n);
      if(s.en.slice(span[0],span[1]).toLowerCase()===v.toLowerCase())tokens=s.tokens.filter(t=>t[0]>=span[0]&&t[1]<=span[1]).map(t=>[t[0]-span[0],t[1]-span[0],...t.slice(2),idx,s.gloss?.[t[0]]||'']);
    }
    return '<div class="bank-item"><span class="bank-letter">'+k+'</span><span>'+words(v,tokens,idx)+'</span></div>';
  }).join('')+'</div></div>';
}
const h2=(id,title,extra='')=>'<div class="section-heading"><h2 id="'+id+'-heading">'+title+'</h2>'+extra+'</div>';
const article=(title)=>'<section id="passage" class="passage-card section-anchor"><div class="card-heading"><h2>'+E(title)+'</h2></div>'+(unitId==='bank'?wordBank():'')+'<div class="article">'+unit.passages.map(paragraph).join('')+'</div></section>';
function questionList(){
  let content;
  if(unitId==='gap'){
    content='<div class="tr-card"><div class="comprehension-options">'+Object.entries(unit.options).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>choice(k,v)).join('')+'</div></div>';
  }else{
    content='<div class="comprehension-question-list">'+[...questions.values()].map(q=>{
      const opts=q.options||{};const stem=(q.stem||'').replace(/\s*_{2,}\s*([.?!。]?)\s*$/,'$1');
      return '<article class="comprehension-question"><div class="comprehension-question-heading"><span class="question-index">'+q.n+'.</span><h3 lang="en">'+(stem?words(stem,unit.lex[q.stem]?.filter(t=>t[1]<=stem.length))+' ':'')+fillButton(q.n,unitId!=='cloze')+'</h3></div><div class="comprehension-options">'+Object.entries(opts).map(([k,v])=>choice(k,v)).join('')+'</div></article>';
    }).join('')+'</div>';
  }
  return '<section id="questions" class="section-anchor">'+h2('questions',unitId==='gap'?'选项':'题目')+content+'</section>';
}
function explanation(q){
  const rs=q.reject||{};
  const cases=Object.entries(rs);
  return '<div class="explanation">'+(q.quote?'<h3>'+((unitId==='cloze'||unitId==='bank')?'填好后的原句':'定位句')+'</h3><blockquote lang="en">'+words(q.quote,null,q.sentenceIndex??-1)+'</blockquote>':'')+'<h3>解题思路</h3><p>'+E(q.why)+'</p>'+(cases.length?'<h3>选项辨析</h3><div class="reason-list">'+cases.map(([k,v])=>'<div><b>'+E(k)+'</b><p>'+E(v)+'</p></div>').join('')+'</div>':'')+'</div>';
}
function answers(){
  return '<section id="answers" class="section-anchor">'+h2('answers','答案解析')+'<div class="key-grid">'+[...questions.values()].map((q,i)=>'<details class="key-row" id="key-'+q.n+'"'+(!i?' open':'')+'><summary><span class="key-n">'+q.n+'</span><span class="key-word">'+E(answerLabel(q))+'</span>'+icon('chevron')+'</summary><div class="key-body">'+explanation(q)+'</div></details>').join('')+'</div></section>';
}
function roleClass(k){
  if(k.includes('主语'))return 's';
  if(k.includes('谓语')||k==='系动词')return 'v';
  if(k.includes('从句'))return 'cl';
  if(k.includes('宾语')||k==='表语')return 'o';
  return 'm';
}
function syntax(s,i){
  const groups=[];
  for(let n=0;n<s.tokens.length;n++){
    const t=s.tokens[n],role=t[4],prev=groups.at(-1);
    if(!prev||prev.role!==role)groups.push({role,items:[]});
    const end=n+1<s.tokens.length?s.tokens[n+1][0]:s.en.length;
    const token='<span class="token pos-'+family(t[2])+'">'+word(s.en,t,i,s.gloss?.[t[0]]||'')+'<small class="token-pos">'+E(posName(t[2]).replace(/^[a-z]+\. /,''))+'</small></span>';
    const prefix=n===0?E(s.en.slice(0,t[0])):'';
    groups.at(-1).items.push(prefix+token+E(s.en.slice(t[1],end)));
  }
  return groups.map(g=>'<span class="syntax-group role-'+roleClass(g.role)+'"><span class="syntax-words" lang="en">'+g.items.join('')+'</span><span class="syntax-label">'+E(g.role)+'</span></span>').join('');
}
function sentenceCards(){
  const palette=[['名词','noun'],['动词','verb'],['形容词','adj'],['副词','adv'],['代词','pron'],['介词','prep'],['连词','conj'],['限定词','det'],['数词','num']];
  return '<section id="sentences" class="section-anchor">'+h2('sentences','逐句分析','<button id="expand-all" class="text-button">全部展开 '+icon('expand')+'</button>')+'<div class="analysis-toolbar"><div class="pos-legend">'+palette.map(([name,color])=>'<span class="legend-item"><i style="background:var(--'+color+')"></i>'+name+'</span>').join('')+'</div><label class="switch-label"><input type="checkbox" id="pos-labels" '+(showLabels?'checked':'')+'><span class="switch"></span>词性标签</label></div><div class="sentence-list">'+sentences.map((s,i)=>'<details class="sentence-card" id="s-'+(i+1)+'" '+(i===0?'open':'')+'><summary><span class="sentence-no">'+String(i+1).padStart(2,'0')+'</span><span class="sentence-line" lang="en">'+E(s.en)+'</span>'+icon('chevron')+'</summary><div class="sentence-body"><div class="annotated-sentence">'+syntax(s,i)+'</div><div class="translation"><span>译文</span><p>'+E(s.zh)+'</p></div><div class="grammar-content"><h3>句子怎么拆</h3><p>'+E(s.analysis)+'</p></div></div></details>').join('')+'</div></section>';
}
function trQuestions(){
  const isShort=unitId==='short', heading=isShort?'简答题':'逐题对照';
  const items=[...questions.values()].map(q=>{
    const map=q.mapping||[];
    let stem=words(q.stem);
    if(unitId==='c2e' && q.fill && /_{2,}/.test(q.stem)){
      const blank=q.stem.match(/_{2,}/);
      const before=words(q.stem,null,-1,0,blank.index);
      const after=words(q.stem,null,-1,blank.index+blank[0].length,q.stem.length);
      stem=before+'<strong class="translated-fill">'+words(q.fill)+'</strong>'+after;
    }
    return '<article class="tr-card" id="tr-'+q.n+'"><div class="q-stem"><span class="tr-n">'+q.n+'</span>'+stem+'</div><p class="full-answer">'+words(q.answerText)+'</p><details '+(isShort?'':'open')+'><summary>'+(isShort?'定位与解析':'成分对应与译法')+'</summary>'+(q.quote?'<div class="explanation"><blockquote>'+words(q.quote)+'</blockquote></div>':'')+(map.length?'<table class="mapping"><tbody>'+map.map(([a,b,c])=>'<tr><td>'+words(a)+'</td><td>'+words(b)+'</td><td>'+E(c)+'</td></tr>').join('')+'</tbody></table>':'')+'<p class="editor-note">'+E(q.why)+'</p></details></article>';
  }).join('');
  return '<section id="translations" class="section-anchor">'+h2('translations',heading)+'<div class="exam-stack">'+items+'</div></section>';
}
function writing(){
  const figure=unit.figure?'<figure><img class="source-figure" src="'+E(unit.figure.src)+'" alt="'+E(unit.figure.alt)+'"></figure>':'';
  const table=unit.table?'<figure><table class="source-table"><thead><tr>'+unit.table.headers.map(t=>'<th>'+words(t)+'</th>').join('')+'</tr></thead><tbody>'+unit.table.rows.map(row=>'<tr>'+row.map(t=>'<td>'+words(t)+'</td>').join('')+'</tr>').join('')+'</tbody></table></figure>':'';
  const prompt=unit.prompt.map((t,i)=>'<p>'+words(t)+'</p>'+(i===0?figure+table:'')).join('');
  return '<section id="passage" class="passage-card section-anchor"><div class="card-heading"><h2>写作题目</h2></div><div class="original-prompt">'+prompt+'</div></section><section id="model" class="section-anchor">'+h2('model','参考范文')+'<div class="passage-card"><div class="card-heading"><h2 lang="en">'+E(unit.essayTitle)+'</h2></div><div class="article">'+unit.passages.map(paragraph).join('')+'</div></div></section><section id="plan" class="section-anchor">'+h2('plan','写作思路')+'<div class="writing-plans">'+unit.plan.map(p=>'<article class="plan-card"><h3>'+E(p.title)+'</h3><p>'+E(p.body)+'</p></article>').join('')+'</div></section>'+sentenceCards();
}
function render(){
  let content='',items=[];
  if(unitId==='writing'){
    items=[['passage','写作题目'],['model','参考范文'],['plan','写作思路'],['sentences','逐句分析']];content=writing();
  }else if(['short','e2c','c2e'].includes(unitId)){
    if(unit.passages.length&&unitId!=='c2e'){items.push(['passage','完整原文']);content+=article(unit.topic)}
    if(questions.size){items.push(['translations',unitId==='short'?'题目与解析':'逐题对照']);content+=trQuestions()}
    if(sentences.length){items.push(['sentences','逐句分析']);content+=sentenceCards()}
    if(!questions.size)content='<div class="tr-card editor-note">'+E(unit.note)+'</div>';
  }else{
    items.push(['passage','完整题目']);content+=article(unit.topic);
    if(unitId!=='bank'){items.push(['questions',unitId==='gap'?'选项':'题目']);content+=questionList()}
    items.push(['sentences','逐句分析'],['answers','答案解析']);content+=sentenceCards()+answers();
  }
  const tabs=items.length?'<nav class="section-tabs" aria-label="本篇内容">'+items.map(([id,t],i)=>'<a href="#'+id+'" '+(!i?'class="active"':'')+'>'+t+'</a>').join('')+'</nav>':'';
  $('#lesson-content').innerHTML=tabs+content;
  $('#lesson-content').classList.toggle('show-pos',showLabels);
}
function jump(id,update=true){
  const target=document.getElementById(id);
  if(!target)return;
  if(target.matches('details'))target.open=true;
  target.scrollIntoView({block:'start',behavior:'instant'});
  const section=target.closest('.section-anchor')?.id||id;
  $$('.section-tabs a').forEach(a=>a.classList.toggle('active',a.hash==='#'+section));
  if(update && location.hash!=='#'+id)history.pushState(null,'','#'+id);
}
function openAnswer(n){
  const q=questions.get(n);
  if(!q)return;
  activeQuestion=n;
  $('#answer-title').textContent='第 '+n+' 题';
  $('#answer-result').textContent=answerLabel(q);
  $('#answer-body').innerHTML=(q.stem?'<p class="q-stem">'+words(q.stem)+'</p>':'')+explanation(q);
  const ids=[...questions.keys()],index=ids.indexOf(n);
  $('#prev-q').disabled=!index;$('#next-q').disabled=index===ids.length-1;
  $('#locate').hidden=q.sentenceIndex==null;
  const d=$('#answer-dialog');if(!d.open)d.showModal();d.scrollTop=0;
}
function currentURL(){const p=new URLSearchParams(location.search);return [p.get('year')||'2026',p.get('unit')||'bank']}
function closeDrawer(){drawer=false;sidebar();$('#sidebar-toggle').focus({preventScroll:true})}
document.addEventListener('click',e=>{
  const b=e.target.closest('button,a');
  if(!b){if(e.target.matches('dialog')){const r=e.target.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)e.target.close()}return}
  if(b.dataset.close){document.getElementById(b.dataset.close).close();return}
  if(b.id==='dict-close'){$('#dictionary-dialog').close();return}
  if(b.id==='sidebar-toggle'||b.id==='sidebar-year-shortcut'){toggleSidebar();return}
  if(b.id==='sidebar-backdrop'){closeDrawer();return}
  if(!catalog)return;
  if(b.matches('.brand')){e.preventDefault();readingMenu=false;navigate('2026','bank');return}
  if(b.dataset.type){
    const id=b.dataset.type;
    if(id==='reading'){
      if(collapsed&&!mobile.matches)toggleSidebar();
      if(typeOf(unitId)==='reading'){readingMenu=!readingMenu;nav()}
      else{readingMenu=true;navigate(year,'r1',{keepDrawer:mobile.matches})}
    }else{readingMenu=false;navigate(year,id)}
    return;
  }
  if(b.dataset.unit){navigate(year,b.dataset.unit);return}
  if(b.id==='retry-unit'){navigate(year,unitId,{push:false});return}
  if(b.dataset.word){Dictionary.open(b,sentences[Number(b.dataset.sid)]?.zh||'');return}
  if(b.dataset.answer){openAnswer(Number(b.dataset.answer));return}
  if(b.dataset.target){jump('tr-'+b.dataset.target);return}
  if(b.id==='prev-q'||b.id==='next-q'){const ids=[...questions.keys()];openAnswer(ids[ids.indexOf(activeQuestion)+(b.id==='prev-q'?-1:1)]);return}
  if(b.id==='locate'){const idx=questions.get(activeQuestion)?.sentenceIndex;$('#answer-dialog').close();if(idx!=null)jump('s-'+(idx+1));return}
  if(b.matches('.section-tabs a,.page-footer a')){e.preventDefault();jump(b.hash.slice(1));return}
  if(b.id==='expand-all'){
    const cards=$$('.sentence-card'),open=!cards.every(d=>d.open);
    cards.forEach(d=>d.open=open);b.innerHTML=(open?'全部收起 ':'全部展开 ')+icon('expand');
  }
});
document.addEventListener('change',e=>{
  if(e.target.id==='year')navigate(e.target.value,unitId,{keepDrawer:true});
  if(e.target.id==='pos-labels'){showLabels=e.target.checked;$('#lesson-content').classList.toggle('show-pos',showLabels);Learning.set('pos',showLabels?'on':'off')}
});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&drawer&&!document.querySelector('dialog[open]'))closeDrawer()});
window.addEventListener('popstate',()=>{if(!catalog)return;const [y,id]=currentURL();if(y===year&&id===unitId){jump(location.hash.slice(1)||'main',false)}else navigate(y,id,{push:false,anchor:location.hash})});
mobile.addEventListener('change',()=>{drawer=false;sidebar()});
async function start(){
  hydrateIcons();sidebar();
  try{
    const [y,id]=currentURL();
    if(y==='2026' && id==='bank')loadUnit(y,id).catch(()=>{});
    catalog=await getJSON('data/catalog.json');
    $('#year').innerHTML=Object.keys(catalog).sort().map(y=>'<option value="'+y+'">'+y+' 年</option>').join('');
    await navigate(y,id,{push:false,anchor:location.hash,initial:true});
  }catch{ $('#main').setAttribute('aria-busy','false');$('#lesson-content').innerHTML='<p>试卷目录暂未载入。 <button class="text-button" id="retry-catalog">重新载入</button></p>';$('#retry-catalog').onclick=start }
}
start();
