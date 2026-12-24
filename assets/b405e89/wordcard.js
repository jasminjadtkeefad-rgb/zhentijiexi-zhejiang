import { createWordbook, renderExample } from './wordbook.js';
import { nextReview } from './review.js';
import { createWordMarks } from './word-marks.js';
import { cachedEntry, canPrefetch, entry, entryKeys } from './fast-data.js';

export const Dictionary = (() => {
  const norm = word => String(word || '').toLowerCase().replaceAll('’',"'").replace(/^[^a-z]+|[^a-z]+$/g,'');
  const labels = {n:'n. 名词',proper:'n. 专有名词',v:'v. 动词',aux:'aux. 助动词',adj:'adj. 形容词',adv:'adv. 副词',det:'det. 限定词',art:'art. 冠词',conj:'conj. 连词',prep:'prep. 介词',pron:'pron. 代词',to:'不定式符号',particle:'小品词',num:'num. 数词',interj:'int. 感叹词',contract:'缩写形式'};
  labels.link='v. 系动词';
  const short = {vt:'v',vi:'v',modal:'aux',int:'interj',abbr:'contract',a:'adj',excl:'interj',pl:'n'};
  let generation = 0;
  const bookKey = 'zhejiang-wordbook';
  const book = $('#wordbook-page');
  const card = $('#dictionary-dialog');
  const marks = createWordMarks(norm);
  const save = $('#wordbook-save');
  const status = $('#wordbook-status');
  let activeWord;
  let activeScope;
  let bookChanged = false;

  let remoteWords = [];
  let remoteReady = false;
  let syncError = '';
  let syncRevision = 0;
  let mutationPending = false;
  let loadedAccount;
  const importPanel = $('#wordbook-import');
  const importButton = $('#wordbook-import-button');
  const importStatus = $('#wordbook-import-status');
  const fileButton = $('#wordbook-file-button');
  const fileInput = $('#wordbook-file');
  const study = createWordbook({
    change: changeProgress,
    prepare: item => { if (canPrefetch()) void lookup(item,{priority:'low'}); },
    definition: studyDefinition,
    openDictionary: item => openEntry(item, { fromBook:true })
  });
  let importing = false;

  function importKey(userId){
    return bookKey+'-import-'+userId;
  }
  function renderImport(){
    const userId=Account.user?.id;
    importPanel.hidden=true;
    $('#wordbook-file-actions').hidden=!userId;
    fileButton.disabled=importing;
    if(!userId)return;
    try{
      importPanel.hidden=!localWords().length || localStorage.getItem(importKey(userId))==='done';
      importButton.disabled=importing;
    }catch{
      if(!importStatus.textContent)importStatus.textContent='无法读取本机旧单词。仍可选择私人备份文件导入。';
    }
  }
  async function importWords(userId, readBackup){
    if(!userId || importing)return;
    importing=true;
    importStatus.textContent='正在导入单词…';
    renderImport();
    let imported=false;
    try{
      const { items, key, local, settings }=await readBackup();
      if(Account.user?.id!==userId)throw new Error('当前登录账号已变更，请重试。');
      let importId;
      try { importId=localStorage.getItem(key); } catch {}
      if(importId==='done')return;
      if(!importId){
        // The receipt remains stable across retries even when the browser refuses to store it.
        const input=local ? key+'\n'+JSON.stringify(items) : key;
        const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(input)));
        bytes[6]=(bytes[6]&15)|64;
        bytes[8]=(bytes[8]&63)|128;
        const hex=Array.from(bytes.slice(0,16),byte=>byte.toString(16).padStart(2,'0')).join('');
        importId=[hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
        try { localStorage.setItem(key,importId); } catch {}
      }
      if(Account.user?.id!==userId)throw new Error('当前登录账号已变更，请重试。');
      const result=items.length ? await Account.request('/wordbook/import',{method:'POST',body:{importId,items}}) : {added:0};
      if(settings){
        await Learning.importMissing(userId, settings);
        await Learning.refresh();
      }
      imported=true;
      if(local)localStorage.setItem(key,'done');
      if(Account.user?.id===userId){
        importStatus.textContent=result.alreadyImported?'该备份已导入。':'导入完成，新增 '+result.added+' 个单词。';
      }
    }catch(error){
      if(Account.user?.id===userId){
        importStatus.textContent=imported?'云端已导入，但本机无法记录完成状态。':(error.message || '导入失败，请稍后重试。');
      }
      if(error.status===401 || error.code==='ACCOUNT_CHANGED')void Account.refresh();
    }finally{
      importing=false;
      renderImport();
      void syncWords();
    }
  }
  importButton.addEventListener('click',()=>{
    const userId=Account.user?.id;
    void importWords(userId,()=>({ items:localWords(), key:importKey(userId), local:true }));
  });
  fileButton.addEventListener('click',()=>fileInput.click());
  fileInput.addEventListener('change',()=>{
    const [file]=fileInput.files;
    fileInput.value='';
    if(!file)return;
    const userId=Account.user?.id;
    void importWords(userId,async ()=>{
      if(file.size>8*1024*1024)throw new Error('备份文件过大。');
      const bytes=await file.arrayBuffer();
      let backup;
      try{backup=JSON.parse(new TextDecoder().decode(bytes));}catch{}
      const items=Array.isArray(backup)?backup:backup?.schema===1?backup.wordbook:null;
      if(!Array.isArray(items))throw new Error('请选择单词本 JSON 备份。');
      if(backup.ownerId && backup.ownerId!==Account.user?.legacyId){
        throw new Error('此备份属于另一个旧账号，请用原账号登录。');
      }
      const settings=backup.settings;
      const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
      const key=importKey(userId)+'-file-'+Array.from(hash,byte=>byte.toString(16).padStart(2,'0')).join('');
      return {items,key,settings};
    });
  });

  function localWords(){
    const rows=Learning.source(Account.user).wordbook;
    if(!Array.isArray(rows))throw new Error('单词本格式无法读取。');
    return rows.map(row=>{
      if(!row || typeof row.word!=='string' || !row.word.trim() ||
          (row.label!=null && typeof row.label!=='string')) {
        throw new Error('本机旧单词本中有无法识别的词条，请先备份原始数据。');
      }
      return row.label ? row : {...row,label:row.word};
    });
  }
  function savedWords(){
    return Account.user ? remoteWords : Account.user === null ? localWords() : [];
  }
  function updateSave(){
    let isSaved=false;
    try{isSaved=savedWords().some(row=>row.word===activeWord?.word)}catch{}
    save.disabled=!activeWord?.word || mutationPending;
    save.setAttribute('aria-pressed',String(isSaved));
    save.textContent=isSaved?'移出单词本':'加入单词本';
  }
  function renderBook(){
    renderImport();
    const sync = $('#wordbook-sync-status');
    const message = Account.user
      ? syncError || (!remoteReady ? '正在加载云端单词本…' : '')
      : Account.error || (Account.user === undefined ? '正在检查登录状态…' : '');
    sync.innerHTML = (message ? '<span>' + escapeHTML(message) + '</span>' : '') +
      (syncError || Account.error ? '<button id="wordbook-retry" type="button">重试</button>' : '');
    try{
      study.render(savedWords(), Account.user === null || remoteReady);
    }catch{
      study.reset();
      sync.textContent='暂时无法读取单词本，请检查浏览器的站点存储设置。';
    }
  }

  async function changeProgress(item, change) {
    if (mutationPending) throw new Error('正在保存单词，请稍后重试。');
    const userId = Account.user?.id;
    const stamp = ++syncRevision;
    mutationPending = true;
    let refresh = false;
    try {
      const body = { word: item.word, reviewCount: item.reviewCount ?? 0, ...change };
      if (userId) {
        const result = await Account.request('/wordbook/' + item.id, {method:'PATCH', body});
        if (stamp !== syncRevision || userId !== Account.user?.id) return;
        remoteWords = remoteWords.map(row => row.id === item.id ? result.item : row);
        syncError = '';
        return result.item;
      }
      if (Account.user !== null) throw new Error('正在检查登录状态，请稍后重试。');
      const rows = localWords();
      const current = rows.find(row => row.word === item.word);
      if (!current || (current.reviewCount ?? 0) !== body.reviewCount) {
        throw new Error('这张词卡已在其他页面更新，请重新打开单词本。');
      }
      const changes = change.rating ? nextReview(current, change.rating) : change;
      const updated = { ...current, ...changes };
      try {
        localStorage.setItem(Learning.guestKey('wordbook'), JSON.stringify(
          rows.map(row => row.word === item.word ? { ...row, ...changes } : row)
        ));
      } catch {
        throw new Error('学习进度保存失败，请检查浏览器的站点存储设置。');
      }
      return updated;
    } catch (error) {
      refresh = error.status === 404 || error.code === 'REVIEW_CHANGED';
      if (error.status === 401 || error.code === 'ACCOUNT_CHANGED') void Account.refresh();
      throw error;
    } finally {
      mutationPending = false;
      if ((refresh || stamp !== syncRevision) && Account.user) void syncWords();
    }
  }
  async function syncWords(){
    const userId=Account.user?.id;
    if(!userId || mutationPending)return;
    const stamp=++syncRevision;
    try{
      const {items}=await Account.request('/wordbook');
      if(stamp!==syncRevision || userId!==Account.user?.id)return;
      remoteWords=items;
      remoteReady=true;
      syncError='';
    }catch(error){
      if(stamp!==syncRevision || userId!==Account.user?.id)return;
      syncError=error.message;
      if(error.status===401 || error.code==='ACCOUNT_CHANGED')void Account.refresh();
    }
    if(!book.hidden)renderBook();
    updateSave();
    return !syncError;
  }
  document.addEventListener('account-change',event=>{
    const userId=Account.user?.id;
    if(userId!==loadedAccount){
      if(activeScope && activeScope!==userId){
        ++generation;
        card.close();
        $('#dict-content').replaceChildren();
        activeWord=undefined;
        activeScope=undefined;
      }
      ++syncRevision;
      study.reset();
      loadedAccount=userId;
      remoteWords=[];
      remoteReady=false;
      syncError='';
      status.textContent='';
      importStatus.textContent='';
      void syncWords();
    }
    if(event.detail?.login && userId){
      renderImport();
      if(!importPanel.hidden){
        if(book.hidden) document.dispatchEvent(new Event('wordbook-import-needed'));
        else study.reset('plan');
      }
    }
    if(!book.hidden)renderBook();
    updateSave();
  });
  document.addEventListener('learning-refresh',event=>event.detail.tasks.push(syncWords()));
  function openBook(tab) {
    study.reset(tab);
    book.hidden=false;
    renderBook();
    void syncWords();
  }
  function closeBook() {
    book.hidden=true;
    study.reset();
  }
  $('#wordbook-sync-status').addEventListener('click',event=>{
    if(event.target.closest('#wordbook-retry'))return Account.error ? void Account.refresh() : void syncWords();
  });
  save.addEventListener('click',async ()=>{
    const selected=activeWord;
    if(!selected?.word || mutationPending)return;
    if(Account.user===undefined){
      status.textContent=Account.error || '正在检查登录状态，请稍后重试。';
      void Account.refresh();
      return;
    }
    const userId=Account.user?.id;
    if(userId && !remoteReady){
      status.textContent=syncError || '正在加载云端单词本，请稍后重试。';
      void syncWords();
      return;
    }
    mutationPending=true;
    ++syncRevision;
    updateSave();
    try{
      const words=savedWords();
      const existing=words.find(item=>item.word===selected.word);
      if(userId){
        if(existing){
          await Account.request('/wordbook/'+existing.id,{method:'DELETE'}).catch(error=>{
            if(error.status!==404)throw error;
          });
          if(Account.user?.id===userId)remoteWords=remoteWords.filter(item=>item.id!==existing.id);
        }else{
          const {item}=await Account.request('/wordbook',{method:'POST',body:selected});
          if(Account.user?.id===userId)remoteWords=[item,...remoteWords.filter(row=>row.id!==item.id)];
        }
      }else{
        const updated=existing?words.filter(item=>item.word!==selected.word):[selected,...words];
        localStorage.setItem(Learning.guestKey('wordbook'),JSON.stringify(updated));
      }
      if(activeWord===selected && Account.user?.id===userId){
        status.textContent=existing?'已移出单词本。':userId?'已同步到云端。':'已保存到此浏览器。';
      }
      bookChanged=!book.hidden;
    }catch(error){
      if(activeWord===selected && Account.user?.id===userId){
        status.textContent=userId?error.message:'无法保存，请检查浏览器的站点存储设置。';
      }
      if(error.status===401 || error.code==='ACCOUNT_CHANGED')void Account.refresh();
    }finally{
      mutationPending=false;
      updateSave();
      void syncWords();
    }
  });
  document.addEventListener('pointerdown', event => {
    const word = event.target.closest('.word[data-word]');
    if (word) void entry(norm(word.dataset.word));
  }, {passive:true});
  function pieces(rows) {
    const result = [];
    for (const raw of rows || []) {
      const line = raw.replace(/<[^>]*>/g,'');
      const match = line.match(/^\s*([a-z]+)\.\s*(.*)/i);
      if (!match) continue;
      const pos=short[match[1]] || match[1];
      if (!(pos in labels)) continue;
      const meanings=match[2].replace(/（[^）]*）|\([^)]*\)/g,'').split(/[；;，、]/);
      for (const m of meanings) {
        const zh=m.trim().replace(/^(?:表示|意为)[“「"]|^["“‘]|等含义.*$|["”」’]+$/g,'').trim();
        if (/[\u3400-\u9fff]/.test(zh) && zh.length<=22 && !/的(?:复数|过去式|过去分词|现在分词|第三人称)|形式$|^(?:用于|常用来|表示动词)|缩约形式|缩写形式/.test(zh)) result.push({pos,zh});
      }
    }
    return result;
  }
  const functionWords={
    the:['art','这（些），那（些）'],a:['art','一个'],an:['art','一个'],to:['to','引出动词不定式'],
    that:['conj','引出从句'],and:['conj','和'],or:['conj','或者'],but:['conj','但是'],it:['pron','它'],
    of:['prep','……的'],in:['prep','在……中'],for:['prep','为'],with:['prep','和……一起'],
    by:['prep','通过'],from:['prep','从'],on:['prep','在……上'],at:['prep','在'],into:['prep','进入……中'],
    'is':['aux','构成进行时或被动语态'],'are':['aux','构成进行时或被动语态'],'was':['aux','构成过去进行时或被动语态'],'were':['aux','构成过去进行时或被动语态'],
    has:['aux','构成完成时'],have:['aux','构成完成时'],had:['aux','构成过去完成时'],did:['aux','构成过去时疑问或强调'],do:['aux','构成疑问或强调'],
    been:['aux','构成完成进行时或被动语态'],will:['aux','将'],can:['aux','能'],could:['aux','能够'],may:['aux','可能'],might:['aux','或许'],should:['aux','应该'],would:['aux','会'],
    'not':['particle','不'],more:['det','更多的'],some:['det','一些'],any:['det','任何'],our:['det','我们的'],their:['det','他们的'],her:['det','她的'],his:['det','他的'],my:['det','我的']
  };
  function renderSenses(e,base,word,pos,zhContext,gloss) {
    let candidates=pieces([...(e?.senses||[]),...(base?.senses||[])]);
    const wanted=pos==='proper'?'n':pos==='link'?'v':pos;
    const immediate=functionWords[word];
    if(gloss) candidates.unshift({pos:wanted,zh:gloss});
    else if(immediate && immediate[0]===pos) candidates.push({pos:pos,zh:immediate[1]});
    if(!gloss&&pos==='to')candidates.unshift({pos:'to',zh:'引出动词不定式'});
    if(!gloss&&pos==='contract') {
      const contracted={"it's":"it is 或 it has 的缩写","don't":"do not 的缩写","doesn't":"does not 的缩写","didn't":"did not 的缩写","isn't":"is not 的缩写","wasn't":"was not 的缩写","aren't":"are not 的缩写","couldn't":"could not 的缩写","can't":"cannot 的缩写","won't":"will not 的缩写","they're":"they are 的缩写","you're":"you are 的缩写","there's":"there is 或 there has 的缩写","i'm":"I am 的缩写","i've":"I have 的缩写"};
      if(contracted[word]) candidates.unshift({pos,zh:contracted[word]});
    }
    function score(v) {
      return (v.pos===wanted?1000:0)+(gloss&&v.zh===gloss?800:0)+(zhContext && zhContext.includes(v.zh)?120+Math.min(v.zh.length,15):0)+(immediate&&v.pos===pos&&v.zh===immediate[1]?20:0);
    }
    candidates.sort((a,b)=>score(b)-score(a));
    const unique=new Set(), groups=new Map();
    for(const row of candidates){
      const signature=row.zh.replace(/[的地…\s]/g,'');
      if(!signature||unique.has(signature))continue;
      unique.add(signature);
      const k=pos==='proper'&&row.pos==='n'?'proper':pos==='link'&&row.pos==='v'?'link':row.pos;
      if(!groups.has(k))groups.set(k,[]);
      groups.get(k).push(row.zh);
      if(unique.size>=3)break;
    }
    return [...groups].map(([p,items])=>'<div class="dict-sense"><span class="dict-pos">'+escapeHTML(labels[p]||p)+'</span><span>'+items.map(escapeHTML).join('；')+'</span></div>').join('');
  }
  function sourceFor(button, source, offset) {
    if (!source?.en) return {};
    let text = source.en;
    // In questions and explanations the clicked text may be one of several sentences.
    if (!source.tokens && typeof Intl.Segmenter === 'function') {
      const segment = new Intl.Segmenter('en', { granularity:'sentence' }).segment(text).containing(offset);
      if (segment) {
        text = segment.segment;
        offset -= segment.index;
      }
    }
    const label = button.textContent.trim();
    const sourceOffset = offset - (text.length - text.trimStart().length);
    const sourceSentence = text.trim();
    if (sourceSentence.length > 4096 || sourceSentence.toLowerCase() === label.toLowerCase() ||
        sourceSentence.slice(sourceOffset, sourceOffset + label.length).toLowerCase() !== label.toLowerCase()) return {};
    return { sourceSentence, sourceOffset };
  }
  function open(button,source,offset,{covered=false}={}){
    const word=norm(button.dataset.word);
    return openEntry({
      word,lemma:norm(button.dataset.lemma),pos:button.dataset.pos,zhContext:source?.zh || '',
      ...sourceFor(button, source, offset),
      label:button.textContent.trim()||word,gloss:button.dataset.gloss||''
    }, {button,covered});
  }
  function cachedLookup({word, lemma, pos}) {
    const found=cachedEntry(word);
    const e=(pos==='proper'&&found?.properEntry)||found||{};
    const b=cachedEntry(norm(e.prototype))||cachedEntry(lemma||word)||{};
    return { e, b };
  }
  async function lookup(item, {priority, onHeadword}={}) {
    const requested=entryKeys(item.word,item.lemma);
    await Promise.all([...requested].map(async key=>{
      const row=await entry(key,priority);
      // A slower base-form response should not block the word's own senses.
      if (row && key===item.word && requested.size>1) onHeadword?.();
    }));
    const pair=cachedLookup(item);
    const base=norm(pair.e.prototype);
    if (!base || requested.has(base) || cachedEntry(base)!==undefined) return pair;
    await entry(base,priority);
    return cachedLookup(item);
  }
  function quickSenses(item) {
    const {e,b}=cachedLookup(item);
    return renderSenses(e,b,item.word,item.pos,item.zhContext,item.gloss);
  }
  async function studyDefinition(item,target) {
    let preview=quickSenses(item);
    if (preview) target.innerHTML=preview;
    else target.textContent='正在加载释义…';
    const { e, b } = await lookup(item,{onHeadword(){
      if (!preview && target.isConnected) {
        preview=quickSenses(item);
        if (preview) target.innerHTML=preview;
      }
    }});
    if (!target.isConnected) return;
    const complete=renderSenses(e,b,item.word,item.pos,item.zhContext,item.gloss);
    if (complete && complete!==preview) target.innerHTML=complete;
    else if (!complete && !preview) target.innerHTML='<p class="dict-fallback">暂无释义，可打开词卡查询有道词典。</p>';
  }
  // One reveal per opening. Cache hits and late dictionary results share this
  // panel, so a definition never enters the page before the learner asks for it.
  function cardDefinition(covered) {
    const panel=document.createElement('div');
    panel.setAttribute('aria-live','polite');
    let latest='';
    function update(senses,missing){
      latest=senses;
      if(covered && (senses || !missing))return;
      panel.className=senses?'dict-senses':'dict-fallback';
      if(senses)panel.innerHTML=senses;
      else panel.textContent=missing || '正在加载词典…';
    }
    if(covered){
      panel.className='dict-cover';
      panel.innerHTML='<button type="button" class="dict-reveal">'+icon('eye')+'查看释义</button>';
      panel.firstElementChild.addEventListener('click',()=>{
        covered=false;
        update(latest);
      },{once:true});
    }
    return {panel,update};
  }
  async function openEntry(item, { fromBook = false, covered = false, button } = {}){
    const stamp=++generation;
    const {word,lemma,pos,label,gloss,zhContext}=item;
    activeWord=item;
    marks.select(word,button);
    activeScope=fromBook ? Account.user?.id : undefined;
    status.textContent='';
    updateSave();
    const heading='<h2 id="dict-word" lang="en">'+escapeHTML(label)+'</h2>';
    const immediate=quickSenses(item);
    const content=$('#dict-content');
    const definition=cardDefinition(covered);
    definition.update(immediate);
    content.innerHTML=heading;
    content.append(definition.panel);
    const example=fromBook ? document.createElement('div') : null;
    if(example){
      example.className='word-example';
      content.append(example);
      void renderExample(example,item);
    }
    $('#youdao-link').href='https://dict.youdao.com/result?word='+encodeURIComponent(word)+'&lang=en';
    if(!card.open)card.showModal();
    card.scrollTop=0;
    const { e, b } = await lookup(item,{onHeadword(){
      if (immediate || stamp!==generation || !card.open) return;
      const senses=quickSenses(item);
      if(senses)definition.update(senses);
    }});
    if(stamp!==generation || !card.open)return;
    const exact=Boolean(e.uk||e.us||e.phone),pron=exact?e:(e.basePronunciation||b);
    const ipa=[['英',pron.uk],['美',pron.us],...(!pron.uk&&!pron.us?[['音标',pron.phone]]:[])].filter(x=>x[1]);
    const spoken=exact?label:(pron.word||lemma);
    const sound=ipa.length ? (exact?'':'<span class="pronun-note">原形 '+escapeHTML(spoken)+'</span>')+'<div class="phonetics">'+ipa.map(([k,v])=>'<span class="phonetic-item"><small>'+k+'</small><span class="phonetic-ipa">/'+escapeHTML(v)+'/</span><button class="audio-button" data-voice="'+(k==='美'?'2':'1')+'" data-spoken="'+escapeHTML(spoken)+'" aria-label="播放'+k+'式发音">'+icon('audio')+'</button></span>').join('')+'</div><div class="pronunciation-status" role="status"></div>':'';
    const senses=renderSenses(e,b,word,pos,zhContext,gloss);
    if(sound)definition.panel.insertAdjacentHTML('beforebegin',sound);
    definition.update(senses,pos==='proper'?'专有名称。':'此拼写暂无可核实的词典释义。');
  }
  let player;
  document.addEventListener('click',event=>{
    const button=event.target.closest('button[data-voice]');
    if(!button)return;
    player?.pause();
    const status=$('.pronunciation-status');
    if(status)status.textContent='';
    player=new Audio('https://dict.youdao.com/dictvoice?audio='+encodeURIComponent(button.dataset.spoken)+'&type='+button.dataset.voice);
    player.play().catch(()=>{if(status?.isConnected)status.textContent='暂时无法播放，可在词典中收听。'});
  });
  card.addEventListener('close',()=>{
    player?.pause();
    if(!card.open)$('#dict-content').replaceChildren();
    if(bookChanged && !book.hidden){
      renderBook();
      $('#wordbook-close').focus({preventScroll:true});
    }
    bookChanged=false;
  });
  if (Account.user) {
    loadedAccount = Account.user.id;
    void syncWords();
  }
  return {open,openBook,closeBook,labels,paintMarks:marks.paint};
})();
