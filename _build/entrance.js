// Do not start the application, analytics or any subject requests on an undecided visit.
(() => {
  const chooser=document.querySelector('#province-chooser');
  const waiting=document.querySelector('#opening');
  const params=new URLSearchParams(location.search);
  const regions=JSON.parse(document.querySelector('#province-versions').textContent);
  const explicit=Object.hasOwn(regions,params.get('province')) ||
    ['year','unit','mode'].some(key=>params.has(key)) ||
    location.pathname.endsWith('/wordbook.html') || (location.hash && location.hash!=='#main');
  let saved;
  try{saved=localStorage.getItem('exam.province.v1')}catch{}
  const boot=document.currentScript;
  function start(){
    chooser.hidden=true;
    waiting.hidden=false;
    const retry=waiting.querySelector('button');
    function failed(){
      if(!waiting.isConnected)return;
      waiting.querySelector('p').textContent='学习页面暂未载入，请检查网络。';
      retry.hidden=false;
      retry.onclick=()=>location.reload();
    }
    const timer=setTimeout(failed,15000);
    window.addEventListener('study-error',failed,{once:true});
    window.addEventListener('study-ready',()=>clearTimeout(timer),{once:true});
    const script=document.createElement('script');
    script.src=boot.dataset.study;
    script.onerror=failed;
    if(boot.dataset.integrity)script.integrity=boot.dataset.integrity;
    document.head.append(script);
    const current=new URLSearchParams(location.search);
    const book=current.get('mode')==='wordbook' || location.pathname.endsWith('/wordbook.html');
    if(!book && window.ExamData){
      const fromURL=current.get('province');
      const region=Object.hasOwn(regions,fromURL) ? fromURL : !explicit && Object.hasOwn(regions,saved) ? saved : 'zhejiang';
      window.ExamData.beginCatalog(region);
    }
    if(boot.dataset.font){
      const font=document.createElement('link');
      font.rel='preload';
      font.as='font';
      font.type='font/woff2';
      font.href=boot.dataset.font;
      font.crossOrigin='anonymous';
      document.head.append(font);
    }
  }
  if(explicit || Object.hasOwn(regions,saved))start();
  else {
    chooser.hidden=false;
    chooser.addEventListener('click',event=>{
      const card=event.target.closest('[data-region]');
      if(!card || event.button!==0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)return;
      event.preventDefault();
      history.replaceState(null,'',card.href);
      try{localStorage.setItem('exam.province.v1',card.dataset.region)}catch{}
      start();
    });
  }
})();
