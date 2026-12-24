import { createPractice, originalMaterial, questionLabel } from './practice.js';
import { Dictionary } from './wordcard.js';
import { englishWords as fallbackWords } from './word-marks.js';
const {catalogFor,lessonFor,cancelLesson,rememberRegion,lastRegion,lastSelection,saveSelection}=window.ExamData;
import { typeOf, passageLabel, choosePaper, sectionsFor, practiceSections, selectionFor, focusPaper, sessionBar } from './practice-setup.js';
const TYPES=[
  ['bank','选词填空','cloze','file'],['reading','阅读理解','reading','reading'],
  ['gap','七选五','sentence-choice','layers'],['cloze','完形填空','integrated','structure'],
  ['short','简答题','short','help'],['c2e','汉译英','zh-en','translate'],
  ['e2c','英译汉','en-zh','translate'],['writing','写作','writing','pen']
];
const BOOKLET_TYPES = [...TYPES,
  ['form','词形转换','form','layers'], ['vocab','词汇与结构','vocab','file'],
  ['judge','判断正误','judge','check'], ['talk','对话翻译','talk','translate'],
  ['error','改错','error','pen'], ['usage','词语用法','vocab','file'],
  ['gram','语法结构','form','structure'], ['terms','术语匹配','talk','layers'],
  ['match','英汉匹配','talk','layers']
];
const provinces=new Map(Array.from($('#province').options, option=>
  [option.value, option.label+(option.dataset.exam||'专升本')+'英语历年真题']));
let province='zhejiang';
const positions=new Map();
// Passage tokens use their original sentence index. Questions and options also need a text source.
let wordSources = [];
const E=escapeHTML;
const mobile=matchMedia('(max-width:960px)');
let catalog,year,unit,unitId='bank',generation=0,sentences=[],questions=new Map(),activeQuestion;
let mode='analysis', practice, selectedTypes=[], readSelection;
let collapsed=false,drawer=false,readingMenu=false,showLabels=false;
const profileSettings=$('#profile-settings');
function setProfile(open){
  profileSettings.hidden=!open;
  $('#profile-toggle').setAttribute('aria-expanded',String(open));
}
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
function sidebar() {
  if(mobile.matches&&!drawer)setProfile(false);
  // The profile can temporarily expand the icon rail without writing a new preference.
  const compact=!mobile.matches&&collapsed&&profileSettings.hidden;
  const expanded=mobile.matches?drawer:!compact;
  document.body.classList.toggle('sidebar-collapsed',compact);
  document.body.classList.toggle('sidebar-open',mobile.matches&&drawer);
  $('#sidebar-toggle').setAttribute('aria-expanded',String(expanded));
  $('#sidebar-toggle').setAttribute('aria-label',expanded?'收起侧栏':'展开侧栏');
  $('#sidebar-toggle').title=expanded?'收起侧栏':'展开侧栏';
  $('#sidebar-toggle').innerHTML=icon(expanded?'sidebarClose':'sidebarOpen');
  $('#sidebar-backdrop').hidden=!(mobile.matches&&drawer);
  $('#study-sidebar').inert=mobile.matches&&!drawer;
  $('#sidebar-year-shortcut').hidden=!compact;
}
function toggleSidebar(){
  if(mobile.matches)drawer=!drawer;
  else if(!collapsed || profileSettings.hidden){
    collapsed=!collapsed;
    Learning.set('sidebar',collapsed?'collapsed':'expanded');
  }
  setProfile(false);
  sidebar();
  if(mobile.matches&&drawer)$('.mode-nav :is([aria-pressed=true],[aria-current=page])')?.focus({preventScroll:true});
}
function nav(rows=selectedTypes.length ? practiceSections(catalog[year],selectedTypes) : catalog[year]){
  const solving=mode==='practice';
  const choosing=mode==='setup'||mode==='browse';
  document.body.classList.toggle('practicing',solving);
  document.body.classList.toggle('choosing',choosing);
  document.body.classList.toggle('viewing-book',mode==='wordbook');
  for(const button of $$('.mode-nav button[data-mode]'))button.setAttribute('aria-pressed',String(button.dataset.mode===(mode==='browse'?'analysis':choosing?'practice':mode)));
  $('#wordbook-open').setAttribute('aria-current',mode==='wordbook'?'page':'false');
  if(choosing || mode==='wordbook'){$('#type-nav').replaceChildren();return}
  const rr=rows.filter(u=>typeOf(u.id)==='reading');
  $('#sidebar-year-value').textContent=year;
  $('#section-label').textContent=solving?'试卷目录':'题型';
  // A single reading submenu would move interleaved passages past other choices.
  const split=solving && rr.length>1 && rows.indexOf(rr.at(-1))-rows.indexOf(rr[0])+1!==rr.length;
  const navId=id=>split ? id : typeOf(id);
  const entries=new Map(rows.map(u=>[navId(u.id),u]));
  const types=!solving && province==='zhejiang' ? TYPES.filter(([id])=>entries.has(id)) : [...entries].map(([id,u])=>{
    const [,,cls,ic]=BOOKLET_TYPES.find(row=>row[0]===(u.kind||typeOf(id)));
    return [id,passageLabel(id)||u.title,cls,ic,u.edition];
  });
  $('#type-nav').innerHTML=types.map(([id,title,cls,ic,edition],i)=>{
    const active=navId(unitId)===id;
    const label=E(edition ? edition+' · '+title : title);
    const row='<button class="type-link type-'+cls+(active?' active':'')+'" data-type="'+id+'" aria-label="'+label+'" title="'+label+'" '+(id==='reading'?'aria-controls="reading-menu" aria-expanded="'+readingMenu+'"':(active?'aria-current="page"':''))+'><span class="type-icon">'+icon(ic)+'</span><span class="type-card-name">'+E(title)+'</span></button>';
    if(id!=='reading'){
      const group=edition && types[i-1]?.[4]!==edition ? '<span class="sidebar-section-label edition-title">'+E(edition)+'</span>' : '';
      return group+row;
    }
    const passages=rr.map((u,i)=>{
      const showTopic=!solving && province==='zhejiang';
      const label=solving ? passageLabel(u.id) : showTopic ? 'Passage '+['One','Two','Three','Four'][i] : E(u.topic);
      const topic=showTopic ? '<span class="reading-subnav-topic">'+E(u.topic)+'</span>' : '';
      return '<button class="reading-subnav-link '+(u.id===unitId?'active':'')+'" data-unit="'+u.id+'" '+
        (u.id===unitId?'aria-current="page"':'')+'><span class="reading-subnav-label">'+label+'</span>'+topic+'</button>';
    });
    return '<div class="type-group">'+row+'<div id="reading-menu" class="reading-subnav" '+(readingMenu?'':'hidden')+'>'+passages.join('')+'</div></div>';
  }).join('');
}
function displayProvince(region){
  province=region;
  $('#wordbook-open').href=bookURL(region);
  $('#province').value=province;
  const name=provinces.get(province);
  $('.brand-name').textContent=name;
  $('.brand').setAttribute('aria-label',name+'首页');
  const link=$('.mode-nav [data-mode=analysis]');
  const label=province==='zhejiang'?'历年真题解析':'历年真题原文';
  link.title=label;
  link.setAttribute('aria-label',label);
  $('.type-card-name',link).textContent=label;
  document.title=name;
}
function bookURL(region){
  const link=new URL('wordbook.html',location.href);
  if(region!=='zhejiang')link.searchParams.set('province',region);
  return link;
}
function bookProvince(region){
  if(region!==province)catalog=null;
  displayProvince(region);
  document.title='我的单词本 · '+provinces.get(region);
}
// Keep one history entry for the open section, even when switching between tabs.
$('#wordbook-page').addEventListener('wordbook-view',({detail:bookView})=>{
  const state={...history.state,bookView};
  if(history.state?.bookView)history.replaceState(state,'');
  else history.pushState(state,'');
});
function returnFromBook(toLesson=false){
  if(history.state?.bookView)history.go(toLesson ? -2 : -1);
  else if(!toLesson && $('#wordbook-page').dataset.view!=='overview')Dictionary.openBook();
  else if(history.state?.bookFrom)history.back();
  else if(!lastRegion())location.assign('./');
  else navigate(null,'r1',{view:'setup'});
}
function rememberLesson(region){
  // History only needs UI state. Drafts and vocabulary stay in their existing stores.
  const expanded=$$('#lesson-content details').flatMap((el,i)=>el.open?[i]:[]);
  const beforeBook={top:window.scrollY,expanded,paper:readSelection?.()};
  history.replaceState({...history.state,beforeBook},'');
  history.pushState({bookFrom:mode,fromProvince:province},'',bookURL(region));
}
async function navigate(y,id,{push=true,keepDrawer=false,anchor='',initial=false,view=mode,region=province,types=[],bookTab}={}){
  const stamp=++generation;
  if(!profileSettings.hidden){setProfile(false);sidebar()}
  if(!initial)cancelLesson();
  if(view!=='wordbook' || lastRegion() || new URLSearchParams(location.search).has('province'))rememberRegion(region);
  practice?.destroy();
  practice=null;
  const historyLoad=initial && performance.getEntriesByType('navigation')[0]?.type==='back_forward';
  const resume=!push && (mode==='wordbook' || historyLoad) ? history.state?.beforeBook : null;
  // Let the browser finish restoring any URL fragment before restoring the exact reading position.
  function restoreScroll(){
    requestAnimationFrame(()=>{
      if(stamp===generation)window.scrollTo({top:resume.top,behavior:'instant'});
    });
  }
  if(resume?.paper && view==='setup'){
    y=resume.paper.year;
    types=resume.paper.types;
  }
  if(view==='wordbook' && push)rememberLesson(region);
  readSelection=null;
  if(mode==='wordbook')Dictionary.closeBook();
  unit=null;
  sentences=[];
  wordSources=[];
  questions.clear();
  mode=view;
  if(view!=='practice')sessionBar(null);
  for(const dialog of $$('dialog[open]'))dialog.close();
  $('#check-dialog').replaceChildren();
  $('#practice-actions').hidden=true;
  $('#ink-tools').hidden=true;
  $('#main').setAttribute('aria-busy','true');
  $('#lesson-content').innerHTML=view==='wordbook'?'':'<p class="load-line" role="status">正在载入试卷…</p>';
  if(view==='wordbook'){
    drawer=false;
    unit=null;
    selectedTypes=[];
    bookProvince(region);
    sidebar();
    nav([]);
    Dictionary.openBook(bookTab ?? history.state?.bookView);
    $('#main').setAttribute('aria-busy','false');
    if(!initial){
      window.scrollTo({top:0,behavior:'instant'});
      $('#main').focus({preventScroll:true});
    }
    return;
  }
  if(!catalog || province!==region){
    catalog=null;
    readingMenu=false;
    if(!keepDrawer)drawer=false;
    sidebar();
    nav([]);
    displayProvince(region);
    $('#type-nav').replaceChildren();
    $('#year').replaceChildren();
    $('#sidebar-year-value').textContent='';
    $('#lesson-title').textContent='历年真题';
    $('#lesson-kicker').hidden=true;
    try{
      const next=await catalogFor(region);
      if(stamp!==generation)return;
      catalog=next;
      $('#year').innerHTML=Object.keys(catalog).sort().map(y=>'<option value="'+y+'">'+y+' 年</option>').join('');
    }catch{
      if(stamp!==generation)return;
      $('#main').setAttribute('aria-busy','false');
      $('#lesson-content').innerHTML='<p role="alert">试卷目录暂未载入。 <button class="text-button" id="retry-catalog">重新载入</button></p>';
      $('#retry-catalog').onclick=()=>navigate(y,id,{push,region,view,anchor,types});
      return;
    }
  }
  if(mode==='setup'){
    const draft=!push && !resume?.paper && history.state?.picker;
    const saved=draft?.region===region ? draft : !y && !types.length ? lastSelection(region) : null;
    if(saved?.year){
      y=saved.year;
      types=saved.types;
    }
  }
  const validYear=Object.hasOwn(catalog,y);
  if(!validYear)y=Object.keys(catalog).sort().at(-1);
  const available=selectionFor(catalog[y],types);
  if(mode==='practice' && (!validYear || !available.length))mode='setup';
  selectedTypes=mode==='practice' ? available : [];
  const sections=selectedTypes.length ? practiceSections(catalog[y],selectedTypes) : catalog[y];
  if(!sections.some(u=>u.id===id))id=!selectedTypes.length&&province==='zhejiang'?'bank':sections[0].id;
  year=String(y);unitId=id;
  positions.set(province,{year,id});
  if(typeOf(id)==='reading')readingMenu=true;
  if(!keepDrawer)drawer=false;
  $('#year').value=year;sidebar();nav(sections);
  const target=sections.find(u=>u.id===id);
  sessionBar(selectedTypes.length?sections:null,id);
  $('#lesson-title').textContent=target.title;
  const solving=mode==='practice';
  $('#lesson-kicker').hidden=!solving;
  $('#lesson-kicker').textContent=year+' 年真题';
  const booklet=province!=='zhejiang';
  document.title=year+' '+(target.edition?target.edition+' · ':'')+target.title+(solving?' · 刷题':booklet?' · 原文':' · 解析')+' · '+$('.brand-name').textContent;
  if(!initial)window.scrollTo({top:0,behavior:'instant'});
  const link=new URL(location.href);
  if(link.pathname.endsWith('/wordbook.html'))link.pathname=new URL('./',link).pathname;
  link.searchParams.set('year',year);link.searchParams.set('unit',id);link.hash=anchor;
  if(booklet)link.searchParams.set('province',province);
  else link.searchParams.delete('province');
  if(solving||mode==='setup'||mode==='browse')link.searchParams.set('mode',mode);
  else link.searchParams.delete('mode');
  if((solving||mode==='setup')&&available.length)link.searchParams.set('types',available.join(','));
  else link.searchParams.delete('types');
  if(push && location.href!==link.href)history.pushState(solving ? {practiceStarted:true} : null,'',link);
  if(mode==='setup'||mode==='browse'){
    unit=null;
    const browse=mode==='browse' ? {
      title:region==='zhejiang'?'历年真题解析':'历年真题原文',
      open:(y,section)=>navigate(y,section,{view:'analysis'})
    } : null;
    document.title=(browse?.title||'选择试卷')+' · '+provinces.get(region);
    const request=new URLSearchParams(location.search);
    const linkedUnit=!push && validYear && request.get('mode')==='practice' && request.get('unit')===id &&
      sectionsFor(catalog[y],available).some(row=>row.id===id) ? id : null;
    readSelection=choosePaper({root:$('#lesson-content'),catalog,year,browse,selected:available,styles:BOOKLET_TYPES,
      onYear:y=>{
        year=y;
        $('#year').value=y;
        if(browse){
          link.searchParams.set('year',y);
          history.replaceState(history.state,'',link);
        }
      },
      onSelection:(y,keys)=>{
        saveSelection(region,y,keys);
        history.replaceState({...history.state,picker:{region,year:y,types:keys}},'');
      },
      start:(paperYear,first,picked)=>{
        // Keep the settings in the preceding entry so Back edits the same paper.
        const unchanged=paperYear===String(y) && picked.join()===available.join();
        const startId=unchanged && linkedUnit ? linkedUnit : first;
        link.searchParams.set('year',paperYear);
        link.searchParams.set('unit',startId);
        link.searchParams.set('types',picked.join(','));
        history.replaceState(null,'',link);
        focusPaper();
        navigate(paperYear,startId,{view:'practice',types:picked});
      }
    });
    $('#main').setAttribute('aria-busy','false');
    if(resume)restoreScroll();
    if(!initial)$('#main').focus({preventScroll:true});
    return;
  }
  try{
    const result=await lessonFor(region,catalog,year,id);
    if(stamp!==generation)return;
    unit=result;sentences=unit.passages.flatMap(p=>p.sentences||[]);questions=new Map((unit.questions||[]).map(q=>[q.n,q]));
    wordSources=[...sentences];
    if(solving){
      if(unit.selection)$('#lesson-kicker').textContent=year+' 年'+unit.selection+(target.edition?' · '+target.edition:'');
      practice=createPractice({year, unit, sections, lookupText:booklet ? words : practiceWords});
    }else if(booklet)renderOriginal();
    else render();
    Dictionary.paintMarks($('#lesson-content'),[province,year,id],mode);
    if(resume){
      if(anchor)highlightSection(document.getElementById(anchor.replace(/^#/,'')));
      $$('#lesson-content details').forEach((el,i)=>{el.open=resume.expanded.includes(i);if(el.open)revealRow(el)});
      if($('#expand-all') && !$('.sentence-card:not([open])'))$('#expand-all').innerHTML='全部收起 '+icon('expand');
      restoreScroll();
      $('#main').focus({preventScroll:true});
    }else if(anchor)requestAnimationFrame(()=>{if(stamp===generation)jump(anchor.replace(/^#/,''),false)});
    else if(!keepDrawer && !initial)$('#main').focus({preventScroll:true});
  }catch(error){
    if(stamp!==generation)return;
    $('#lesson-content').innerHTML='<p role="alert">此篇暂时未能载入。 <button class="text-button" id="retry-unit">重新载入</button></p>';
  }finally{if(stamp===generation)$('#main').setAttribute('aria-busy','false')}
}
const posName=p=>Dictionary.labels[p]||'';
const family=p=>({proper:'n',aux:'v',link:'v',art:'det',particle:'adv',contract:'pron',interj:'interj'}[p]||p);
const clickable=label=>/[a-z]/i.test(label)&&!/^\d/.test(label);
function word(en,t,idx=-1,gloss=''){
  const [a,b,pos,lemma]=t,label=en.slice(a,b);
  if(!clickable(label))return E(label);
  return '<button type="button" class="word" lang="en" '+(province!=='zhejiang'&&mode==='practice'?'data-pin ':'')+'data-word="'+E(label)+'" data-lemma="'+E(lemma||label)+'" data-pos="'+E(pos||'')+'" data-sid="'+idx+'" data-offset="'+(t[7]??a)+'"'+(gloss?' data-gloss="'+E(gloss)+'"':'')+'>'+E(label)+'</button>';
}
// Keep punctuation with the preceding button or syntax token, outside the hit area.
function withPunctuation(token, gap) {
  const tail = token && gap.match(/^[.,!?;:’”")，。？！；：、）]+/);
  if (!tail) return token + E(gap);
  return '<span class="word-tail">' + token + E(tail[0]) + '</span>' + E(gap.slice(tail[0].length));
}
function textTokens(text){
  return unit.lex?.[text]||[...text.matchAll(fallbackWords)].map(m=>{
    const key=m[0].toLowerCase();
    const lemma=unit.lemmas && Object.hasOwn(unit.lemmas,key) ? unit.lemmas[key] : m[0];
    return [m.index,m.index+m[0].length,'',lemma];
  });
}
// Zhejiang ink uses one anchor per non-whitespace run, including punctuation.
// Put the lookup buttons inside those same anchors, retaining sentence offsets.
function practiceWords(text,tokens=null,sid=-1,low=0,high=text.length,passage){
  const rows=passage?.sentences?.length ? paragraphTokens(passage) : tokens||textTokens(text);
  let next=0;
  return text.slice(low,high).replace(/\S+/g,(run,offset)=>{
    const start=low+offset,end=start+run.length,first=next;
    while(next<rows.length && rows[next][0]<end)next++;
    return '<span data-pin>'+words(text,rows.slice(first,next),sid,start,end)+'</span>';
  });
}
function words(text,tokens=null,sid=-1,low=0,high=text.length){
  const rows=tokens||textTokens(text);
  let cursor=low,out='',previous='';
  const original=sentences[sid];
  const gs=(original?.en===text?original.gloss:null)||unit.lexGloss?.[text]||{};
  if (rows.length && rows[0][5] == null && original?.en !== text) {
    sid = wordSources.findIndex(source => source.en === text);
    if (sid < 0) sid = wordSources.push({en:text, zh:original?.zh}) - 1;
  }
  for(const t of rows){
    if(t[0]<low||t[1]>high)continue;
    const index=t[5]??sid;
    out+=withPunctuation(previous,text.slice(cursor,t[0]));
    previous=word(text,t,index,t[6]||gs[t[0]]||'');
    cursor=t[1];
  }
  return out+withPunctuation(previous,text.slice(cursor,high));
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
function paragraphTokens(p){
  const rows=[];
  for(const s of p.sentences){
    const ix=sentences.indexOf(s);
    for(const t of s.tokens)rows.push([t[0]+s.offset,t[1]+s.offset,t[2],t[3],t[4],ix,s.gloss?.[t[0]]||'',t[0]]);
  }
  return rows;
}
function paragraph(p){
  const rows=paragraphTokens(p);
  let cursor=0,out='';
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
function optionWords(text, question) {
  if (!question) return words(text);
  const sid = sentences.findIndex(s => s.spans.some(span => span[2] === question.n));
  const sentence = sentences[sid];
  if (!sentence) return words(text);
  const [start, end] = sentence.spans.find(span => span[2] === question.n);
  if (sentence.en.slice(start, end).toLowerCase() !== text.toLowerCase()) return words(text);
  const tokens = sentence.tokens.filter(t => t[0] >= start && t[1] <= end)
    .map(t => [t[0]-start, t[1]-start, t[2], t[3], t[4], sid, sentence.gloss?.[t[0]] || '', t[0]]);
  return words(text, tokens.length ? tokens : null, sid);
}
function choice(k,tx,q){return '<div class="choice-option"><span class="choice-letter">'+E(k)+'</span><span class="choice-text" lang="en">'+optionWords(tx,q)+'</span></div>'}
function wordBank(){
  return '<div class="word-bank-wrap"><div class="word-bank">'+Object.entries(unit.options).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>{
    const q=[...questions.values()].find(q=>q.a===k);
    return '<div class="bank-item"><span class="bank-letter">'+k+'</span><span>'+optionWords(v,q)+'</span></div>';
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
      return '<article class="comprehension-question"><div class="comprehension-question-heading"><span class="question-index">'+q.n+'.</span><h3 lang="en">'+(stem?words(stem,unit.lex[q.stem]?.filter(t=>t[1]<=stem.length))+' ':'')+fillButton(q.n,unitId!=='cloze')+'</h3></div><div class="comprehension-options">'+Object.entries(opts).map(([k,v])=>choice(k,v,unitId==='cloze' && k===q.a ? q : null)).join('')+'</div></article>';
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
  return '<section id="answers" class="section-anchor">'+h2('answers','答案解析')+'<div class="key-grid">'+[...questions.values()].map((q,i)=>'<details class="key-row" id="key-'+q.n+'"'+(!i?' open':'')+'><summary><span class="key-n">'+q.n+'</span><span class="key-word">'+E(answerLabel(q))+'</span>'+icon('chevron')+'</summary><div class="key-body"></div></details>').join('')+'</div></section>';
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
    groups.at(-1).items.push(prefix+withPunctuation(token,s.en.slice(t[1],end)));
  }
  return groups.map(g=>'<span class="syntax-group role-'+roleClass(g.role)+'"><span class="syntax-words" lang="en">'+g.items.join('')+'</span><span class="syntax-label">'+E(g.role)+'</span></span>').join('');
}
function sentenceCards(){
  const palette=[['名词','noun'],['动词','verb'],['形容词','adj'],['副词','adv'],['代词','pron'],['介词','prep'],['连词','conj'],['限定词','det'],['数词','num']];
  return '<section id="sentences" class="section-anchor">'+h2('sentences','逐句分析','<button id="expand-all" class="text-button">全部展开 '+icon('expand')+'</button>')+'<div class="analysis-toolbar"><div class="pos-legend">'+palette.map(([name,color])=>'<span class="legend-item"><i style="background:var(--'+color+')"></i>'+name+'</span>').join('')+'</div><label class="switch-label"><input type="checkbox" id="pos-labels" '+(showLabels?'checked':'')+'><span class="switch"></span>词性标签</label></div><div class="sentence-list">'+sentences.map((s,i)=>'<details class="sentence-card" id="s-'+(i+1)+'" '+(i===0?'open':'')+'><summary><span class="sentence-no">'+String(i+1).padStart(2,'0')+'</span><span class="sentence-line" lang="en">'+E(s.en)+'</span>'+icon('chevron')+'</summary><div class="sentence-body"></div></details>').join('')+'</div></section>';
}
// Summaries retain their original ids, order and open states. Build expensive word
// controls only for expanded rows, keeping the original per-section word indices.
const deferredRows=new WeakMap();
function revealRow(row){
  const draw=deferredRows.get(row);
  if(draw){
    deferredRows.delete(row);
    draw();
  }
}
function prepareRows(){
  for(const selector of ['.sentence-card','.key-row']){
    let count=0;
    $$(selector,$('#lesson-content')).forEach((row,i)=>{
      const sentence=selector==='.sentence-card';
      const s=sentence ? sentences[i] : null;
      const q=sentence ? null : questions.get(Number(row.id.slice(4)));
      const text=s ? s.en : q.quote||'';
      const tokens=s ? s.tokens : unit.lex?.[text];
      const start=count;
      count+=tokens ? tokens.filter(([a,b])=>clickable(text.slice(a,b))).length :
        [...text.matchAll(fallbackWords)].length;
      const fill=()=>{
        const content=row.lastElementChild;
        content.innerHTML=s ? '<div class="annotated-sentence">'+syntax(s,i)+'</div><div class="translation"><span>译文</span><p>'+E(s.zh)+'</p></div><div class="grammar-content"><h3>句子怎么拆</h3><p>'+E(s.analysis)+'</p></div>' : explanation(q);
        Dictionary.paintMarks(content,[province,year,unitId],mode,start);
      };
      if(row.open)fill();
      else deferredRows.set(row,fill);
    });
  }
}
$('#lesson-content').addEventListener('toggle',event=>{
  if(event.target.open)revealRow(event.target);
},true);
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
// Question-only booklets provide the full text for looking up
// words, including the options which are answer buttons on the practice sheet.
function renderOriginal(){
  const options=rows=>Object.entries(rows || {}).map(([letter,text])=>
    '<div class="choice-option"><span class="choice-letter">'+E(letter)+'</span><span>'+words(text)+'</span></div>').join('');
  const list=unit.groups ? '' : unit.questions.filter(q=>q.stem || q.options).map(q=>
    '<article class="exam-question"><div class="exam-stem"><b>'+questionLabel(q)+'</b><span>'+words(q.stem || '')+'</span></div>'+
    '<div class="comprehension-options">'+options(q.options)+'</div></article>').join('');
  const scope=unit.selection ? E(unit.selection)+'，仅收录部分题目' : '本卷仅收录题目';
  $('#lesson-content').innerHTML='<div class="original-guide"><span>'+scope+'，暂无答案与解析。点击英文单词可查词并收藏。</span>'+
    '<button type="button" data-mode="practice" class="text-button">返回刷题</button></div>'+
    '<section class="original-sheet passage-card"><h2>'+E(unit.heading)+'</h2>'+
    (unit.subheading?'<h3>'+E(unit.subheading)+'</h3>':'')+
    (unit.directions?'<p class="exam-direction">'+words(unit.directions)+'</p>':'')+
    originalMaterial(unit,words)+
    (unit.options?'<div class="comprehension-options">'+options(unit.options)+'</div>':'')+list+'</section>';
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
  prepareRows();
  $('#lesson-content').classList.toggle('show-pos',showLabels);
}
function highlightSection(target){
  if(!target)return;
  const section=target.closest('.section-anchor')?.id||target.id;
  $$('.section-tabs a').forEach(a=>a.classList.toggle('active',a.hash==='#'+section));
}
function jump(id,update=true){
  const target=document.getElementById(id);
  if(!target)return;
  if(target.matches('details')){revealRow(target);target.open=true}
  target.scrollIntoView({block:'start',behavior:'instant'});
  highlightSection(target);
  if(update && location.hash!=='#'+id){
    const state={...history.state};
    delete state.beforeBook;
    history.pushState(state,'','#'+id);
  }
}
function openAnswer(n){
  const q=questions.get(n);
  if(!q)return;
  activeQuestion=n;
  $('#answer-title').textContent='第 '+n+' 题';
  $('#answer-result').textContent=answerLabel(q);
  $('#answer-body').innerHTML=(q.stem?'<p class="q-stem">'+words(q.stem)+'</p>':'')+explanation(q);
  Dictionary.paintMarks($('#answer-dialog'),[province,year,unitId],'answer-'+n);
  const ids=[...questions.keys()],index=ids.indexOf(n);
  $('#prev-q').disabled=!index;$('#next-q').disabled=index===ids.length-1;
  $('#locate').hidden=q.sentenceIndex==null;
  const d=$('#answer-dialog');if(!d.open)d.showModal();d.scrollTop=0;
}
function currentURL(){
  const p=new URLSearchParams(location.search);
  // Published lesson links keep their original analysis view and anchors.
  const home=!p.has('year')&&!p.has('unit')&&!p.has('mode')&&(!location.hash||location.hash==='#main');
  // Only an entry created by the Start button or its section pager can resume.
  // A bookmark or a shared URL describes a selection, not a submitted paper.
  const types=(p.get('types')||'').split(',').filter(Boolean);
  const practiceLink=p.get('mode')==='practice';
  const resume=practiceLink && history.state?.practiceStarted && p.has('unit') && p.has('year') && types.length;
  const choosing=home || p.get('mode')==='setup' || practiceLink;
  const book=location.pathname.endsWith('/wordbook.html') || p.get('mode')==='wordbook';
  const view=book?'wordbook':p.get('mode')==='browse'?'browse':resume?'practice':choosing?'setup':'analysis';
  if(practiceLink && !types.length && p.get('unit'))types.push(typeOf(p.get('unit')));
  // An unqualified historical lesson always points to Zhejiang, even after a switch.
  const region=provinces.has(p.get('province')) ? p.get('province') :
    ((home || book) && lastRegion()) || 'zhejiang';
  return [p.get('year'),p.get('unit')||(view!=='analysis'||region!=='zhejiang'?'r1':'bank'),view,region,types];
}
function openWord(button) {
  let source = wordSources[Number(button.dataset.sid)];
  let offset = Number(button.dataset.offset);
  // The translation prompt includes a Chinese hint and splits the completed English sentence.
  const prompt = button.closest('.q-stem');
  if (province === 'zhejiang' && unitId === 'c2e' && prompt) {
    const sameWords = root => $$('.word', root).filter(el =>
      el.dataset.word.toLowerCase() === button.dataset.word.toLowerCase());
    const position = sameWords(prompt).indexOf(button);
    const answer = sameWords($('.full-answer', prompt.closest('.tr-card')))[position];
    source = answer && wordSources[Number(answer.dataset.sid)];
    if (answer) offset = Number(answer.dataset.offset);
  }
  Dictionary.open(button, source, offset, {covered:mode==='practice'});
}
function closeDrawer(){drawer=false;sidebar();$('#sidebar-toggle').focus({preventScroll:true})}
document.addEventListener('wordbook-import-needed',()=>navigate(year,unitId,{view:'wordbook',bookTab:'plan'}));
document.addEventListener('click',e=>{
  const b=e.target.closest('button,a');
  if(!b){if(e.target.matches('dialog')){const r=e.target.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)e.target.close()}return}
  if(b.dataset.close){document.getElementById(b.dataset.close).close();return}
  if(b.id==='dict-close'){$('#dictionary-dialog').close();return}
  if(b.id==='sidebar-toggle'||b.id==='sidebar-year-shortcut'){toggleSidebar();return}
  if(b.id==='sidebar-backdrop'){closeDrawer();return}
  if(b.id==='profile-toggle'){
    setProfile(profileSettings.hidden);
    sidebar();
    if(!profileSettings.hidden)profileSettings.scrollIntoView({block:'nearest',behavior:'instant'});
    return;
  }
  if(b.matches('.brand')){e.preventDefault();readingMenu=false;navigate(null,'r1',{view:'setup'});return}
  if(b.id==='wordbook-close'){returnFromBook();return}
  if(b.dataset.mode==='wordbook'){
    if(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button!==0)return;
    e.preventDefault();
    if(mode!=='wordbook')navigate(year,unitId,{view:'wordbook'});
    else {
      if(drawer)closeDrawer();
      if($('#wordbook-page').dataset.view!=='overview')returnFromBook();
    }
    return;
  }
  if(mode==='wordbook' && b.dataset.mode && history.state?.fromProvince===province){
    const from=history.state.bookFrom;
    if((from==='browse' && b.dataset.mode==='analysis') || b.dataset.mode===from || (b.dataset.mode==='practice' && from==='setup')){
      returnFromBook(true);
      return;
    }
  }
  if(b.dataset.mode==='practice' && mode==='setup'){
    if(drawer)closeDrawer();
    $('#main').focus({preventScroll:true});
    return;
  }
  if(b.dataset.mode==='practice'||b.id==='practice-reselect'){navigate(year,unitId,{view:'setup',types:selectedTypes});return}
  if(b.dataset.mode==='analysis' && ['setup','browse','wordbook'].includes(mode)){
    navigate(year,unitId,{view:'browse'});
    return;
  }
  if(b.dataset.mode){navigate(year,unitId,{view:b.dataset.mode});return}
  if(!catalog)return;
  if(b.dataset.type){
    const id=b.dataset.type;
    if(id==='reading'){
      setProfile(false);
      if(collapsed&&!mobile.matches)toggleSidebar();
      if(mode!=='practice' || typeOf(unitId)==='reading'){readingMenu=!readingMenu;nav()}
      else{
        readingMenu=true;
        navigate(year,$('#reading-menu [data-unit]').dataset.unit,{keepDrawer:mobile.matches,types:selectedTypes});
      }
    }else{readingMenu=false;navigate(year,id,{types:selectedTypes})}
    return;
  }
  if(b.dataset.unit){navigate(year,b.dataset.unit,{types:selectedTypes});return}
  if(b.id==='retry-unit'){navigate(year,unitId,{push:false,types:selectedTypes});return}
  if(b.dataset.word){openWord(b);return}
  if(b.dataset.answer){openAnswer(Number(b.dataset.answer));return}
  if(b.dataset.target){jump('tr-'+b.dataset.target);return}
  if(b.id==='prev-q'||b.id==='next-q'){const ids=[...questions.keys()];openAnswer(ids[ids.indexOf(activeQuestion)+(b.id==='prev-q'?-1:1)]);return}
  if(b.id==='locate'){const idx=questions.get(activeQuestion)?.sentenceIndex;$('#answer-dialog').close();if(idx!=null)jump('s-'+(idx+1));return}
  if(b.matches('.section-tabs a,.page-footer a')){e.preventDefault();jump(b.hash.slice(1));return}
  if(b.id==='expand-all'){
    const cards=$$('.sentence-card'),open=!cards.every(d=>d.open);
    cards.forEach(d=>{if(open)revealRow(d);d.open=open});b.innerHTML=(open?'全部收起 ':'全部展开 ')+icon('expand');
  }
});
document.addEventListener('change',e=>{
  if(e.target.id==='province'){
    const region=e.target.value;
    setProfile(false);
    if(drawer)closeDrawer();
    else {sidebar();$('#profile-toggle').focus({preventScroll:true})}
    rememberRegion(region);
    const last=positions.get(region);
    if(mode==='wordbook'){
      bookProvince(region);
      year=last?.year;
      unitId=last?.id || (region==='zhejiang'?'bank':'r1');
      history.replaceState(history.state,'',bookURL(region));
      return;
    }
    const previous=lastSelection(region);
    const browse=mode==='analysis'||mode==='browse';
    navigate(previous.year || last?.year,last?.id || 'r1',{region,view:browse?'browse':'setup',types:previous.types||[]});
  }
  if(e.target.id==='practice-jump')navigate(year,e.target.value,{types:selectedTypes});
  if(e.target.id==='year')navigate(e.target.value,unit?.kind||unitId,{keepDrawer:mode==='analysis',view:mode==='analysis'?'analysis':'setup',types:selectedTypes});
  if(e.target.id==='pos-labels'){showLabels=e.target.checked;$('#lesson-content').classList.toggle('show-pos',showLabels);Learning.set('pos',showLabels?'on':'off')}
});
document.addEventListener('keydown',e=>{
  if(e.key!=='Escape'||document.querySelector('dialog[open]'))return;
  if(!profileSettings.hidden){
    setProfile(false);
    sidebar();
    $('#profile-toggle').focus({preventScroll:true});
  }else if(drawer)closeDrawer();
});
window.addEventListener('popstate',()=>{
  const [y,id,view,urlRegion,types]=currentURL();
  // A province change inside a shared wordbook also applies to its overview.
  const region=mode==='wordbook' && view==='wordbook' ? province : urlRegion;
  if(region!==urlRegion)history.replaceState(history.state,'',bookURL(region));
  if(catalog && view==='analysis' && region===province && y===year && id===unitId && view===mode)jump(location.hash.slice(1)||'main',false);
  else navigate(y,id,{view,region,types,push:false,anchor:location.hash});
});
mobile.addEventListener('change',()=>{drawer=false;sidebar()});
async function start(){
  hydrateIcons();sidebar();
  const [y,id,view,region,types]=currentURL();
  await navigate(y,id,{view,region,types,push:false,anchor:location.hash,initial:true});
}
start();
