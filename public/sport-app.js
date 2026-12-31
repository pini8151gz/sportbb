(function startSportbb(){
if(window.__sportbbStarted)return;
if(!document.getElementById('page-home')){
  if(window.__sportbbWait) return;
  window.__sportbbWait=setInterval(function(){
    if(document.getElementById('page-home')){ clearInterval(window.__sportbbWait); window.__sportbbWait=null; startSportbb(); }
  },40);
  setTimeout(function(){ if(window.__sportbbWait){ clearInterval(window.__sportbbWait); window.__sportbbWait=null; } },8000);
  return;
}
window.__sportbbStarted=true;


/* ===== ניווט בין דפים ===== */
const GROUP_KEY='sportbb_results_group';
const LAYOUT_KEY='sportbb_results_layout';
let resultsGroup='hour';
let resultsLayout=(function(){try{return localStorage.getItem(LAYOUT_KEY)||'list'}catch{return'list'}})();
let statsLoadedOnce=false;
let sbbReady=false;
let sbbAbroadFailed=false;
const sbbDayFailed=new Set();
let sbbStatsGen=0, sbbStatsId=42, sbbStatsFailed=false;
let sbbDown=false;
/* v180: stadium hero page title follows the visible page */
const SBB_HERO_TITLES={home:'דף הבית',results:'תוצאות',stats:'טבלאות',updates:'עדכונים',abroad:'ישראלים באירופה',featured:'המשחק המרכזי'};
function sbbSetHeroTitle(name){
  const el=document.getElementById('sbb-page-title');
  if(el && SBB_HERO_TITLES[name] && el.textContent!==SBB_HERO_TITLES[name]) el.textContent=SBB_HERO_TITLES[name];
}
/* v193: each tab keeps its own scroll position; an open layer (sheet / zoom / preview) owns one history entry */
const sbbScrollY={};
let sbbRestoreGen=0;
function sbbCurPage(){ const v=document.querySelector('.page.visible'); return v?v.id.replace('page-',''):'home'; }
function sbbJump(y){
  const de=document.documentElement, prev=de.style.scrollBehavior;
  de.style.scrollBehavior='auto'; window.scrollTo(0,y); de.style.scrollBehavior=prev;
}
let sbbPageScroll=0;
window.addEventListener('scroll',()=>{ if(!document.body.classList.contains('sheet-open')) sbbPageScroll=window.scrollY||0; },{passive:true});
function sbbRestoreScroll(name){
  const gen=++sbbRestoreGen;
  const y=sbbScrollY[name]||0;
  sbbJump(y);
  if(!y) return;
  let n=0;
  const stop=()=>{ if(gen===sbbRestoreGen) sbbRestoreGen++; };
  window.addEventListener('touchstart',stop,{once:true,passive:true});
  window.addEventListener('wheel',stop,{once:true,passive:true});
  const again=()=>{
    if(gen!==sbbRestoreGen||sbbCurPage()!==name) return;
    if(Math.abs(window.scrollY-y)>2) sbbJump(y);
    if(++n<12) setTimeout(again,150);
  };
  requestAnimationFrame(again);
}
try{ if('scrollRestoration' in history) history.scrollRestoration='manual'; }catch(e){}
/* the SPA router resets to the top ({top:0,left:0}) when history returns from #match/.. to the bare "/" entry; this app owns page scroll */
try{
  const nativeScrollTo=window.scrollTo.bind(window);
  window.scrollTo=function(a){
    if(arguments.length===1&&a&&typeof a==='object'&&a.top===0&&a.left===0&&Object.keys(a).every(k=>k==='top'||k==='left'||k==='behavior')) return;
    return nativeScrollTo.apply(null,arguments);
  };
}catch(e){}
function sbbHistState(extra){
  const st=(history.state&&typeof history.state==='object')?Object.assign({},history.state):{};
  delete st.sbb; delete st.sbbDepth; delete st.sbbFrom; delete st.bkx; delete st.bkxD; delete st.bkxI;
  return Object.assign(st,extra||{});
}
function showPage(name, push){
  if(name==='calendar') name='results';
  if(!document.getElementById('page-'+name)) name='home';
  const from=sbbCurPage();
  if(push!==false && sbbLayerDepth()>0){
    /* navigating away while a layer is open: drop the layer entries first, then go */
    sbbDropLayers(()=>showPage(name,true));
    return;
  }
  if(from!==name) sbbScrollY[from]=(push===false?sbbPageScroll:(window.scrollY||sbbPageScroll));
  sbbPageScroll=(from!==name)?(sbbScrollY[name]||0):0;
  document.querySelectorAll('.page').forEach(p=>p.classList.remove('visible'));
  document.getElementById('page-'+name).classList.add('visible');
  document.querySelectorAll('.bottom-nav button').forEach(b=>{
    const on=b.dataset.page===name;
    b.classList.toggle('active',on);
    if(on) b.setAttribute('aria-current','page'); else b.removeAttribute('aria-current');
  });
  if(from===name){ sbbRestoreGen++; window.scrollTo(0,0); }
  else sbbJump(sbbScrollY[name]||0);
  sbbSetHeroTitle(name);
  if(push!==false && location.hash.slice(1).split('/')[0]!==name){
    try{ history.pushState(sbbHistState({sbbFrom:from}),'','#'+name); sbbNotifyHash(); }catch(e){ location.hash=name; }
  }
  if(name==='featured') loadFeatured();
  else if(name==='stats'){ if(!statsLoadedOnce){ statsLoadedOnce=true; loadStats(); } else if(sbbStatsFailed) loadStats(sbbStatsId); }
  else if(name==='results'){ paintResultsGroupChips(); loadResultsRange(); }
  else if(name==='abroad'){ renderAbroadPage(); loadIsraelisAbroad().then(()=>renderAbroadPage()); }
  else if(name==='updates'){
    /* returning to a scrolled feed keeps the loaded cards instead of resetting to page one */
    const feed=document.getElementById('x-feed');
    if(from!==name && (sbbScrollY.updates||0)>200 && xReady && feed && feed.querySelector('.x-card')){ ensureXChrome(); startXAuto(); setTimeout(xMaybeFill,60); }
    else loadXFeed();
  }
  if(name!=='updates'){ const xp=document.getElementById('x-new-pill'); if(xp) xp.hidden=true; }
  if(from!==name) sbbRestoreScroll(name);
}
document.querySelectorAll('.bottom-nav button').forEach(b=>b.addEventListener('click',()=>showPage(b.dataset.page)));
const XFEED_KEY='sportbb_xfeed';
const XNOIMG_KEY='sportbb_x_noimg';
let xFeedAt=0;
let xItems=[];
let xSeen=new Set();
let xCursor=null;
let xHasMore=true;
let xLoading=false;
let xGen=0;
let xObserver=null;
let xMoreError=false;
let xInitialError=false;
let xPendingNew=[];
let xRefreshing=false;
let xNoImg=(function(){ try{ return localStorage.getItem(XNOIMG_KEY)==='1'; }catch(e){ return false; } })();
function xPad(n){ return (n<10?'0':'')+n; }
function xIlPartsOf(ms){
  const f=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const o={};
  f.formatToParts(new Date(ms)).forEach(p=>{o[p.type]=p.value;});
  return o;
}
function xWhen(t){
  if(!t) return '';
  const diff=Date.now()-t;
  if(diff<60000) return 'עכשיו';
  const m=Math.round(diff/60000);
  if(m<60) return 'לפני '+m+' דק׳';
  const h=Math.round(m/60);
  if(h<24) return 'לפני '+h+' שע׳';
  const d=Math.round(h/24);
  return d===1?'אתמול':'לפני '+d+' ימים';
}
function xClock(t){
  if(!t) return '';
  const o=xIlPartsOf(t);
  const today=xIlPartsOf(Date.now());
  const hm=o.hour+':'+o.minute;
  if(o.year===today.year && o.month===today.month && o.day===today.day) return hm;
  return o.day+'.'+o.month+' · '+hm;
}
function xTimeHtml(t){
  if(!t) return '';
  return '<time class="x-time" datetime="'+new Date(t).toISOString()+'"><span class="x-rel" data-xt="'+Number(t)+'">'+esc(xWhen(t))+'</span><span class="x-clock" dir="ltr">'+esc(xClock(t))+'</span></time>';
}
function xTickTimes(){
  document.querySelectorAll('#x-feed [data-xt]').forEach(el=>{
    const t=Number(el.getAttribute('data-xt'));
    const s=xWhen(t);
    if(el.textContent!==s) el.textContent=s;
  });
  document.querySelectorAll('#x-feed [data-xc]').forEach(el=>{
    const s=xClock(Number(el.getAttribute('data-xc')));
    if(el.textContent!==s) el.textContent=s;
  });
}
setInterval(xTickTimes, 30000);
function xImgUrl(u, size){
  u=String(u||'');
  if(!/pbs\.twimg\.com/.test(u)) return u;
  if(/[?&]name=/.test(u)) return u.replace(/([?&])name=[^&]*/, '$1name='+size);
  return u+(u.indexOf('?')>=0?'&':'?')+'name='+size;
}
function xMediaKind(t){
  if(t.media) return t.media;
  if(/video_thumb/.test(t.photo||'')) return 'video';
  return t.photo?'photo':'';
}
/* ===== v199: סרטונים בעדכונים — ניגון אוטומטי בהשתק ונגן מותאם ===== */
const xvPlayers=new Map();
const xvFailed=new Set();
let xvMetaIO=null;
let xvActive=null, xvIO=null, xvPending=false, xvInit=false, xvFrame=0;
const XV_PLAY='<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M8 5.5v13l10.5-6.5z"/></svg>';
const XV_PAUSE='<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M6.5 5h4v14h-4zm7 0h4v14h-4z"/></svg>';
const XV_MUTED='<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path fill="currentColor" stroke="none" d="M3 9v6h4l5 4V5L7 9H3z"/><path d="m16 9 5 6m0-6-5 6"/></svg>';
const XV_SOUND='<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path fill="currentColor" stroke="none" d="M3 9v6h4l5 4V5L7 9H3z"/><path d="M16 8.5a5 5 0 0 1 0 7m3-10a9 9 0 0 1 0 13"/></svg>';

function xvTime(n){
  n=Number.isFinite(n)&&n>0?Math.floor(n):0;
  const h=Math.floor(n/3600),m=Math.floor(n%3600/60),s=n%60;
  return (h?h+':'+String(m).padStart(2,'0'):String(m))+':'+String(s).padStart(2,'0');
}
function xvHtml(t,posterFallback){
  const info=t.video;
  const ratio=Number(info.ratio)>0?Number(info.ratio):16/9;
  const dur=Number(info.duration)>0?Number(info.duration):0;
  const gif=xMediaKind(t)==='gif';
  return '<div class="x-media xv-player'+(ratio>1.2?' is-wide':'')+'" data-xv-id="'+esc(t.id)+'" data-xv-url="'+esc(info.url)+'" data-xv-duration="'+dur+'">'+
    '<div class="xv-stage" style="aspect-ratio:'+ratio+'">'+
      '<video referrerpolicy="no-referrer" class="xv-video" poster="'+esc(xImgUrl(t.photo,'medium'))+'" muted loop playsinline webkit-playsinline preload="metadata" disablepictureinpicture disableremoteplayback aria-label="סרטון — נגיעה להפעלה או לעצירה"></video>'+
      '<span class="x-badge x-badge-video xv-badge">'+(gif?'GIF':'וידאו')+'</span>'+
      '<span class="xv-center" aria-hidden="true">'+XV_PLAY+'</span>'+
      '<div class="xv-controls" dir="rtl" role="group" aria-label="בקרת הסרטון">'+
        '<div class="xv-seek" dir="ltr" role="slider" tabindex="0" aria-label="ציר זמן של הסרטון" aria-valuemin="0" aria-valuemax="'+dur+'" aria-valuenow="0" aria-valuetext="0:00">'+
          '<div class="xv-track"><div class="xv-fill"></div><div class="xv-thumb"></div></div>'+
        '</div>'+
        '<div class="xv-row">'+
          '<button type="button" class="xv-btn xv-toggle" aria-label="ניגון הסרטון" title="ניגון הסרטון">'+XV_PLAY+'</button>'+
          '<span class="xv-time" dir="ltr"><span class="xv-current">0:00</span> / <span class="xv-duration">'+xvTime(dur)+'</span></span>'+
          (gif?'':'<button type="button" class="xv-btn xv-sound" aria-label="הפעלת שמע" title="הפעלת שמע" aria-pressed="false">'+XV_MUTED+'</button>')+
        '</div>'+
      '</div>'+
    '</div>'+
    '<template class="xv-fallback">'+posterFallback+'</template>'+
  '</div>';
}
function xvAllowed(){
  return !document.hidden && xUpdatesVisible() && !xNoImg && !document.documentElement.classList.contains('bkx-on');
}
function xvRatio(p){
  if(!p || !p.root.isConnected) return 0;
  const r=p.stage.getBoundingClientRect();
  if(!r.width || !r.height) return 0;
  const w=window.innerWidth||document.documentElement.clientWidth;
  const h=window.innerHeight||document.documentElement.clientHeight;
  const x=Math.max(0,Math.min(r.right,w)-Math.max(r.left,0));
  const y=Math.max(0,Math.min(r.bottom,h)-Math.max(r.top,0));
  return Math.min(1,(x*y)/(r.width*r.height));
}
function xvDuration(p){
  const d=p.video.duration;
  return Number.isFinite(d)&&d>0?d:(Number(p.root.getAttribute('data-xv-duration'))||0);
}
function xvTimeUI(p){
  const d=xvDuration(p);
  const c=p.preview!=null?p.preview:p.video.currentTime||0;
  const pct=d?Math.max(0,Math.min(100,c/d*100)):0;
  p.seek.style.setProperty('--xv-progress',pct+'%');
  const cs=xvTime(c),ds=xvTime(d);
  if(p.current.textContent!==cs) p.current.textContent=cs;
  if(p.duration.textContent!==ds) p.duration.textContent=ds;
  p.seek.setAttribute('aria-valuemax',String(Math.round(d*10)/10));
  p.seek.setAttribute('aria-valuenow',String(Math.round(c*10)/10));
  p.seek.setAttribute('aria-valuetext',cs+' / '+ds);
}
function xvUI(p){
  const playing=!p.video.paused;
  const muted=p.video.muted;
  p.root.classList.toggle('is-playing',playing);
  p.root.classList.toggle('is-unmuted',!muted);
  if(p.shownPlaying!==playing){
    p.shownPlaying=playing;
    p.toggle.innerHTML=playing?XV_PAUSE:XV_PLAY;
    const label=playing?'עצירת הסרטון':'ניגון הסרטון';
    p.toggle.setAttribute('aria-label',label);
    p.toggle.title=label;
  }
  if(p.sound && p.shownMuted!==muted){
    p.shownMuted=muted;
    p.sound.innerHTML=muted?XV_MUTED:XV_SOUND;
    const label=muted?'הפעלת שמע':'השתקת הסרטון';
    p.sound.setAttribute('aria-label',label);
    p.sound.title=label;
    p.sound.setAttribute('aria-pressed',String(!muted));
  }
  xvTimeUI(p);
}
function xvAnimate(){
  if(xvFrame) return;
  const tick=()=>{
    xvFrame=0;
    if(!xvActive || xvActive.video.paused) return;
    const p=xvActive;
    /* גיבוי למקרה שהעמוד הוסתר או שהגולל חלף בלי אירוע נוסף */
    const r=xvRatio(p);
    if(!xvAllowed() || r===0 || (!p.manual && r<.6)){ xvUpdate(); return; }
    xvTimeUI(p);
    xvFrame=requestAnimationFrame(tick);
  };
  xvFrame=requestAnimationFrame(tick);
}
function xvStop(p,resetSound){
  if(!p) return;
  if(!p.video.paused) p.video.pause();
  if(resetSound && !p.video.muted) p.video.muted=true;
  p.manual=false;
  p.pendingPlay=false;
  if(xvActive===p) xvActive=null;
  xvUI(p);
}
function xvPlay(p,manual){
  if(!p || !xvAllowed() || !p.root.isConnected) return;
  if(xvActive && xvActive!==p) xvStop(xvActive,true);
  xvPlayers.forEach(other=>{
    if(other!==p && (!other.video.paused || !other.video.muted)) xvStop(other,true);
  });
  const fresh=xvActive!==p;
  xvActive=p;
  p.userPaused=false;
  p.blocked=false;
  if(manual) p.manual=xvRatio(p)<.6;
  if(fresh && !manual) p.video.muted=true;
  const v=p.video;
  xvAttach(p);
  v.playsInline=true;
  v.setAttribute('playsinline','');
  if(!v.paused){ xvUI(p); return; }
  p.pendingPlay=true;
  let promise;
  try{ promise=v.play(); }
  catch(e){ p.pendingPlay=false; p.blocked=true; xvUI(p); return; }
  if(promise && promise.catch){
    promise.then(()=>{
      p.pendingPlay=false;
      if(xvActive!==p || !p.root.isConnected || !xvAllowed() || p.userPaused){
        if(!v.paused) v.pause();
      }
      xvUI(p);
    }).catch(err=>{
      p.pendingPlay=false;
      if(xvActive===p && err && err.name!=='AbortError'){
        p.blocked=true;
        if(!v.muted){ v.muted=true; }
      }
      xvUI(p);
    });
  }else p.pendingPlay=false;
  xvUI(p);
}
function xvToggle(p){
  if(!p.video.paused || (xvActive===p && p.pendingPlay)){
    p.userPaused=true;
    p.pendingPlay=false;
    p.video.pause();
    xvActive=p;
    xvUI(p);
  }else{
    xvPlay(p,true);
  }
}
function xvSeek(p,time){
  const d=xvDuration(p);
  if(!d) return;
  time=Math.max(0,Math.min(d,time));
  const v=p.video;
  xvAttach(p);
  if(v.readyState>=1){
    try{ v.currentTime=Math.min(time,Math.max(0,d-.05)); }catch(e){ p.pendingSeek=time; }
    p.preview=null;
  }else{
    p.pendingSeek=time;
    p.preview=time;
  }
  xvTimeUI(p);
}
function xvUpdate(){
  xvPending=false;
  if(!xvAllowed()){
    xvPlayers.forEach(p=>{
      p.userPaused=false;
      if(p===xvActive || !p.video.paused || !p.video.muted) xvStop(p,true);
    });
    return;
  }
  let a=xvActive;
  if(a){
    const r=xvRatio(a);
    if(!a.root.isConnected || r===0 || (r<.6 && !a.manual)){
      xvStop(a,true);
      a=null;
    }else if(r>=.6){
      a.manual=false;
    }
  }
  let best=null,bestR=0;
  xvPlayers.forEach(p=>{
    const r=xvRatio(p);
    if(r===0){ p.userPaused=false; p.blocked=false; }
    if(r>=.6 && r>bestR){ best=p; bestR=r; }
  });
  xvPlayers.forEach(p=>{
    if(p!==xvActive && !p.video.paused) xvStop(p,true);
  });
  if(a){
    if(a.dragging || a.manual || !best || best===a || bestR<=xvRatio(a)+.15){
      if(!a.userPaused && !a.blocked && !a.pendingPlay && a.video.paused && !a.interrupted){
        xvPlay(a,false);
      }
      return;
    }
    xvStop(a,true);
  }
  if(best && !best.userPaused){
    if(best.blocked){ xvActive=best; return; }
    xvPlay(best,false);
  }
}
function xvSchedule(){
  if(xvPending) return;
  xvPending=true;
  requestAnimationFrame(()=>{ if(xvPending) xvUpdate(); });
}
function xvInitAll(){
  if(xvInit) return;
  xvInit=true;
  if(typeof IntersectionObserver!=='undefined'){
    xvIO=new IntersectionObserver(()=>xvUpdate(),{root:null,threshold:[0,.1,.2,.3,.4,.5,.6,.7,.8,.9,1]});
  }
  if(typeof IntersectionObserver!=='undefined'){
    xvMetaIO=new IntersectionObserver(entries=>{
      entries.forEach(en=>{
        if(!en.isIntersecting) return;
        xvPlayers.forEach(p=>{
          if(p.stage===en.target && xvAllowed()){
            xvAttach(p);
            xvMetaIO.unobserve(p.stage);
          }
        });
      });
    },{root:null,rootMargin:'200px 0px',threshold:0});
  }
  document.addEventListener('visibilitychange',()=>xvUpdate());
  window.addEventListener('pagehide',()=>{
    xvPlayers.forEach(p=>xvStop(p,true));
  });
  window.addEventListener('pageshow',()=>xvSchedule());
  window.addEventListener('resize',()=>xvSchedule(),{passive:true});
  if(!xvIO) window.addEventListener('scroll',()=>xvSchedule(),{passive:true});
  if(typeof MutationObserver!=='undefined'){
    const mo=new MutationObserver(()=>xvUpdate());
    mo.observe(document.documentElement,{attributes:true,attributeFilter:['class']});
    const page=document.getElementById('page-updates');
    if(page) mo.observe(page,{attributes:true,attributeFilter:['class']});
  }
}
function xvProxy(url){
  return '/api/x-list?stream='+encodeURIComponent(url);
}
function xvAttach(p){
  const v=p.video;
  if(v.getAttribute('src')) return;
  const url=p.root.getAttribute('data-xv-url');
  let controlled=false;
  try{ controlled=!!(navigator.serviceWorker && navigator.serviceWorker.controller); }catch(e){}
  if(controlled && !p.usedProxy) v.src=url;
  else{ p.usedProxy=true; v.src=xvProxy(url); }
}
function xvDestroy(p){
  if(xvIO) xvIO.unobserve(p.stage);
  if(xvMetaIO) xvMetaIO.unobserve(p.stage);
  xvStop(p,true);
  if(xvPlayers.get(p.id)===p) xvPlayers.delete(p.id);
  p.video.removeAttribute('src');
  try{ p.video.load(); }catch(e){}
}
function xvBind(root){
  const id=root.getAttribute('data-xv-id');
  const v=root.querySelector('video');
  const p={
    id,root,video:v,stage:root.querySelector('.xv-stage'),
    seek:root.querySelector('.xv-seek'),toggle:root.querySelector('.xv-toggle'),
    sound:root.querySelector('.xv-sound'),current:root.querySelector('.xv-current'),
    duration:root.querySelector('.xv-duration'),
    userPaused:false,manual:false,blocked:false,pendingPlay:false,dragging:false,
    preview:null,pendingSeek:null,interrupted:false,pointer:null
  };
  v.defaultMuted=true;
  v.muted=true;
  v.playsInline=true;
  v.loop=true;
  v.setAttribute('muted','');
  xvPlayers.set(id,p);

  ['play','playing','pause','volumechange'].forEach(ev=>v.addEventListener(ev,()=>{
    if(ev==='play' && (xvActive!==p || !root.isConnected || !xvAllowed())){
      v.pause();
      v.muted=true;
    }
    xvUI(p);
    if(ev==='play'||ev==='playing') xvAnimate();
  }));
  ['timeupdate','durationchange','seeked'].forEach(ev=>v.addEventListener(ev,()=>xvTimeUI(p)));
  v.addEventListener('loadedmetadata',()=>{
    if(p.pendingSeek!=null){
      const time=p.pendingSeek;
      p.pendingSeek=null;
      xvSeek(p,time);
    }
    xvTimeUI(p);
  });
  v.addEventListener('error',()=>{
    if(!v.getAttribute('src')) return;
    if(!p.usedProxy){
      /* service worker ישן או תקלה בהזרמה ישירה */
      const time=v.currentTime||0;
      if(time>0) p.pendingSeek=time;
      p.usedProxy=true;
      p.blocked=false;
      p.pendingPlay=false;
      v.src=xvProxy(root.getAttribute('data-xv-url'));
      v.load();
      xvSchedule();
      return;
    }
    const tpl=root.querySelector('.xv-fallback');
    xvFailed.add(id);
    xvDestroy(p);
    if(tpl && root.parentNode) root.replaceWith(tpl.content.cloneNode(true));
    else root.remove();
    xvSchedule();
  });

  v.addEventListener('click',()=>xvToggle(p));
  p.toggle.addEventListener('click',()=>xvToggle(p));
  if(p.sound) p.sound.addEventListener('click',()=>{
    const unmute=v.muted;
    if(unmute){
      xvPlayers.forEach(other=>{ if(other!==p){ other.video.muted=true; xvUI(other); } });
      if(xvActive!==p || v.paused){
        if(xvActive!==p) xvPlay(p,true);
      }
    }
    v.muted=!unmute;
    if(unmute){ try{ v.volume=1; }catch(e){} }
    xvUI(p);
  });

  const pointerTime=e=>{
    const track=p.seek.querySelector('.xv-track').getBoundingClientRect();
    const f=track.width?Math.max(0,Math.min(1,(e.clientX-track.left)/track.width)):0;
    return f*xvDuration(p);
  };
  p.seek.addEventListener('pointerdown',e=>{
    if(e.pointerType==='mouse' && e.button!==0) return;
    if(!xvDuration(p)) return;
    e.preventDefault();
    e.stopPropagation();
    p.dragging=true;
    p.pointer=e.pointerId;
    root.classList.add('is-scrubbing');
    try{ p.seek.setPointerCapture(e.pointerId); }catch(_){}
    xvSeek(p,pointerTime(e));
  });
  p.seek.addEventListener('pointermove',e=>{
    if(!p.dragging || e.pointerId!==p.pointer) return;
    e.preventDefault();
    xvSeek(p,pointerTime(e));
  });
  const finish=e=>{
    if(!p.dragging || e.pointerId!==p.pointer) return;
    if(e.type==='pointerup') xvSeek(p,pointerTime(e));
    p.dragging=false;
    p.pointer=null;
    root.classList.remove('is-scrubbing');
    try{ if(p.seek.hasPointerCapture(e.pointerId)) p.seek.releasePointerCapture(e.pointerId); }catch(_){}
    xvSchedule();
  };
  ['pointerup','pointercancel','lostpointercapture'].forEach(ev=>p.seek.addEventListener(ev,finish));
  p.seek.addEventListener('keydown',e=>{
    const d=xvDuration(p);
    if(!d) return;
    let next=v.currentTime||0;
    if(e.key==='ArrowRight') next+=5;
    else if(e.key==='ArrowLeft') next-=5;
    else if(e.key==='Home') next=0;
    else if(e.key==='End') next=d;
    else if(e.key===' '||e.key==='Enter'){ e.preventDefault(); e.stopPropagation(); xvToggle(p); return; }
    else return;
    e.preventDefault();
    e.stopPropagation();
    xvSeek(p,next);
  });
  root.addEventListener('click',e=>e.stopPropagation());
  xvUI(p);
  if(xvIO) xvIO.observe(p.stage);
  if(xvMetaIO) xvMetaIO.observe(p.stage);
}
function xvSyncFeed(box){
  const keep=new Set();
  box.querySelectorAll('.xv-player').forEach(root=>{
    const id=root.getAttribute('data-xv-id');
    const old=xvPlayers.get(id);
    if(old && old.root!==root && old.root.getAttribute('data-xv-url')===root.getAttribute('data-xv-url') && !keep.has(id)){
      const wasPlaying=xvActive===old && !old.userPaused && !old.video.paused;
      const sound=old.video.muted;
      root.replaceWith(old.root);
      keep.add(id);
      if(wasPlaying){
        old.video.muted=sound;
        if(old.video.paused) xvPlay(old,false);
      }
    }else if(old && old.root===root){
      keep.add(id);
    }else{
      if(old) xvDestroy(old);
      xvInitAll();
      xvBind(root);
      keep.add(id);
    }
  });
  [...xvPlayers.values()].forEach(p=>{ if(!keep.has(p.id)) xvDestroy(p); });
  if(xvPlayers.size || xvInit) xvSchedule();
}
function xMediaHtml(t){
  if(!t.photo || xNoImg) return '';
  const kind=xMediaKind(t);
  const poster=xPosterHtml(t);
  if((kind==='video'||kind==='gif') && t.video && typeof t.video.url==='string' && t.video.url.indexOf('https://video.twimg.com/')===0 && !xvFailed.has(String(t.id))) return xvHtml(t,poster);
  return poster;
}
function xPosterHtml(t){
  const kind=xMediaKind(t);
  const count=Number(t.mediaCount)||1;
  let badge='';
  if(kind==='video') badge='<span class="x-badge x-badge-video"><svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path fill="currentColor" d="M8 5.5v13l10.5-6.5z"/></svg>וידאו</span>';
  else if(kind==='gif') badge='<span class="x-badge">GIF</span>';
  else if(count>1) badge='<span class="x-badge"><svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"><rect x="7" y="7" width="13" height="13" rx="2.5"/><path d="M4 16.5V6a2 2 0 0 1 2-2h10.5"/></svg>'+count+' תמונות</span>';
  return '<button type="button" class="x-media" data-xzoom="'+esc(xImgUrl(t.photo,'large'))+'" aria-label="'+(kind==='video'?'וידאו מצורף — פתיחה ב-X':'הגדלת התמונה')+'">'+
    '<img class="x-photo" src="'+esc(xImgUrl(t.photo,'medium'))+'" alt="" loading="lazy" decoding="async" crossorigin="anonymous">'+badge+'</button>';
}
function xPopLabel(t){
  const likes=Number(t.likes), views=Number(t.views);
  const fmt=n=>n>=10000?Math.round(n/1000)+'K':n>=1000?(Math.round(n/100)/10)+'K':String(n);
  const parts=[];
  if(Number.isFinite(views) && views>0) parts.push('<span title="צפיות"><svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"><path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/></svg>'+fmt(views)+'</span>');
  if(Number.isFinite(likes) && likes>0) parts.push('<span title="לייקים"><svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20s-7.5-4.6-7.5-10A4 4 0 0 1 12 7.3 4 4 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z"/></svg>'+fmt(likes)+'</span>');
  return parts.length?'<span class="x-pop">'+parts.join('')+'</span>':'';
}
function xActionsHtml(t){
  return '<div class="x-actions">'+
    '<button type="button" class="x-act" data-xcopy="'+esc(t.id)+'" aria-label="העתקת הטקסט"><svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="8.5" y="8.5" width="11" height="11" rx="2.2"/><path d="M15.5 8.5V6.2A1.7 1.7 0 0 0 13.8 4.5H6.2A1.7 1.7 0 0 0 4.5 6.2v7.6a1.7 1.7 0 0 0 1.7 1.7h2.3"/></svg><span>העתק</span></button>'+
    '<button type="button" class="x-act" data-xshare="'+esc(t.id)+'" aria-label="שיתוף כתמונה"><svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V4"/><path d="m8 7.5 4-4 4 4"/><path d="M5 12.5V18a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5.5"/></svg><span>שיתוף</span></button>'+
    '<a class="x-act x-act-x" href="'+esc(t.href)+'" target="_blank" rel="noopener noreferrer" aria-label="פתיחה ב-X"><svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path fill="currentColor" d="M17.6 3h3.1l-6.8 7.8L21.9 21h-6.3l-4.9-6.4L5.1 21H2l7.3-8.3L2.4 3h6.4l4.4 5.9zm-1.1 16.2h1.7L7.6 4.7H5.8z"/></svg><span>צפייה ב-X</span></a>'+
    xPopLabel(t)+
  '</div>';
}
function xHeadHtml(t){
  return '<div class="x-top"><img class="x-av" src="'+esc(t.avatar)+'" alt="" width="36" height="36" decoding="async" crossorigin="anonymous" loading="lazy">'+
    '<div class="x-who"><b>'+esc(t.name)+'</b><bdi class="x-handle" dir="ltr">@'+esc(t.handle)+'</bdi></div>'+
    xTimeHtml(t.time)+'</div>';
}
function xCompareIdDesc(a,b){
  a=String(a||''); b=String(b||'');
  try{
    const d=BigInt(b||'0')-BigInt(a||'0');
    return d>0n?1:d<0n?-1:0;
  }catch(e){ return b.localeCompare(a); }
}
function xCardHtml(t){
  return '<article class="x-card" data-xid="'+esc(t.id)+'">'+
    xHeadHtml(t)+
    (t.text?'<p class="x-text">'+esc(t.text)+'</p>':'')+
    xMediaHtml(t)+
    xActionsHtml(t)+
  '</article>';
}
function renderXFeed(){
  const box=document.getElementById('x-feed');
  if(!box) return;
  box.classList.toggle('noimg', xNoImg);
  if(!xItems.length){
    /* v192: בזמן טעינה או ניסיון חוזר אוטומטי מציגים מצב טעינה ולא מצב ריק */
    if(xLoading || xRetryTimer){ box.innerHTML=xLoadingHtml(!!xRetryCount); xvSyncFeed(box); return; }
    box.innerHTML='<div class="glass state-msg">אין עדכונים להצגה כרגע — ננסה שוב בעוד רגע'+(xInitialError?'<button type="button" class="x-retry" data-xretry="initial">נסה שוב</button>':'')+'</div>';
    xvSyncFeed(box);
    return;
  }
  xItems.sort((a,b)=>((b.time||0)-(a.time||0))||xCompareIdDesc(a.id,b.id));
  box.innerHTML=xItems.map(xCardHtml).join('');
  xvSyncFeed(box);
}
function xFindItem(id){
  return xItems.find(t=>String(t.id)===String(id)) || null;
}
function ensureXChrome(){
  const box=document.getElementById('x-feed');
  if(!box) return;
  if(!document.getElementById('x-tools')){
    const bar=document.createElement('div');
    bar.id='x-tools';
    bar.className='x-tools';
    bar.innerHTML='<div class="x-tools-seg">'+
      '<button type="button" class="x-tool" id="x-refresh" aria-label="רענון העדכונים" aria-busy="false"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4.5V11h-6.5"/></svg><span>רענן</span></button>'+
      '<button type="button" class="x-tool" id="x-img-toggle" role="switch" aria-checked="'+(xNoImg?'false':'true')+'" aria-label="הצגת תמונות בעדכונים"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="14" rx="2.5"/><circle cx="9" cy="10" r="1.6"/><path d="m20.5 16-4.8-4.8L6 19"/></svg><span class="x-img-label">תמונות</span><span class="x-switch" aria-hidden="true"><i></i></span></button>'+
      '</div>'+
      '<span class="x-auto" id="x-auto" aria-live="polite"></span>';
    box.parentNode.insertBefore(bar, box);
    bar.querySelector('#x-refresh').addEventListener('click',()=>refreshXNew(true));
    bar.querySelector('#x-img-toggle').addEventListener('click',()=>{
      xNoImg=!xNoImg;
      syncXTools();
      if(xNoImg) box.classList.add('noimg');
      /* התגובה למגע נצבעת מיד; עדכון הפיד והשמירה מתבצעים אחרי הציור */
      if(xImgToggleTimer) xImgToggleTimer.cancel();
      xImgToggleTimer=xAfterPaint(()=>{
        xImgToggleTimer=null;
        try{ localStorage.setItem(XNOIMG_KEY, xNoImg?'1':'0'); }catch(e){}
        renderXFeed();
        setTimeout(xMaybeFill,60);
      });
    });
    bar.querySelectorAll('.x-tool').forEach(b=>{
      let timer=null, downAt=0;
      const release=()=>{
        clearTimeout(timer);
        const wait=Math.max(0,120-(Date.now()-downAt));
        timer=setTimeout(()=>b.classList.remove('pressed'),wait);
      };
      b.addEventListener('pointerdown',()=>{ clearTimeout(timer); downAt=Date.now(); b.classList.add('pressed'); },{passive:true});
      b.addEventListener('pointerup',release,{passive:true});
      b.addEventListener('pointercancel',release,{passive:true});
      b.addEventListener('pointerleave',()=>{ if(b.classList.contains('pressed')) release(); },{passive:true});
    });
    syncXTools();
    if(xFeedAt) xSetUpdated(xFeedAt);
  }
  if(!document.getElementById('x-new-pill')){
    const pill=document.createElement('button');
    pill.type='button';
    pill.id='x-new-pill';
    pill.className='x-new-pill';
    pill.hidden=true;
    document.body.appendChild(pill);
    pill.addEventListener('click',()=>applyPendingNew(true));
  }
  if(!document.getElementById('x-sentinel')){
    const sent=document.createElement('div');
    sent.id='x-sentinel';
    sent.className='x-sentinel';
    sent.setAttribute('aria-live','polite');
    box.parentNode.insertBefore(sent, box.nextSibling);
  }
  if(!box.dataset.xbound){
    box.dataset.xbound='1';
    box.addEventListener('click', onXFeedClick);
  }
  bindXObserver();
}
function syncXTools(){
  const t=document.getElementById('x-img-toggle');
  if(!t) return;
  t.setAttribute('aria-checked', xNoImg?'false':'true');
  t.classList.toggle('on', xNoImg);
}
function setXSentinel(state){
  const sent=document.getElementById('x-sentinel');
  if(!sent) return;
  if(state==='loading') sent.innerHTML='<span class="x-more-load"><i></i>טוען עדכונים קודמים…</span>';
  else if(state==='error') sent.innerHTML='<span class="x-more-err">לא הצלחנו לטעון עדכונים קודמים <button type="button" class="x-retry" data-xretry="more">נסה שוב</button></span>';
  else if(state==='end' && xItems.length) sent.innerHTML='<span class="x-more-end">אין עדכונים ישנים יותר</span>';
  else sent.innerHTML='';
}
function paintXFeed(items){
  xItems=[];
  xSeen=new Set();
  (items||[]).forEach(t=>{
    if(!t||!t.id) return;
    const id=String(t.id);
    if(xSeen.has(id)) return;
    xSeen.add(id);
    xItems.push(t);
  });
  renderXFeed();
}
function appendXItems(items){
  let added=0;
  (items||[]).forEach(t=>{
    if(!t||!t.id) return;
    const id=String(t.id);
    if(xSeen.has(id)) return;
    xSeen.add(id);
    xItems.push(t);
    added++;
  });
  if(added) renderXFeed();
  return added;
}
/* ===== v192: פיד אחד משותף לכל הגלילה, עם ניסיונות חוזרים אוטומטיים ===== */
const XFEED_URL='/api/x-list?feed=1';
const XPAGE=20;
const XRETRY_DELAYS=[3000,6000,10000,20000];
let xBuf=[];
let xBufAt=0;
let xBufPending=false;
let xBufMore=false;
let xBufCursor=null;
let xBufFlight=null;
let xRetryTimer=null;
let xRetryCount=0;
let xPollTimer=null;
let xPollCount=0;
let xReady=false;
let xWaitSince=0;
function xLoadingHtml(slow){
  return (slow?'<div class="glass state-msg" role="status">טוען עדכונים, זה לוקח עוד רגע…</div>':'')+'<div class="skel-row"></div><div class="skel-row"></div><div class="skel-row"></div>';
}
function xClearRetry(){ if(xRetryTimer){ clearTimeout(xRetryTimer); xRetryTimer=null; } }
function xCmp(a,b){ return ((b.time||0)-(a.time||0))||xCompareIdDesc(a.id,b.id); }
function xQuery(before){
  const q=new URLSearchParams();
  q.set('limit','20');
  q.set('paged','1');
  if(before) q.set('before', before);
  return '/api/x-list?'+q.toString();
}
function xFetchJson(url){
  const ctl=typeof AbortController!=='undefined'?new AbortController():null;
  /* השרת עונה בתוך כ-10 שניות; משאירים מרווח לרשת סלולרית איטית */
  const timer=setTimeout(()=>{ try{ ctl&&ctl.abort(); }catch(e){} }, 20000);
  return fetch(url, ctl?{signal:ctl.signal}:undefined).then(r=>{
    if(!r.ok) throw new Error('http '+r.status);
    return r.json();
  }).finally(()=>clearTimeout(timer));
}
function xFetchFeed(){
  if(xBufFlight) return xBufFlight;
  xBufFlight=xFetchJson(XFEED_URL).then(data=>{
    const items=Array.isArray(data) ? data : (data && Array.isArray(data.items) ? data.items : []);
    const list=items.filter(t=>t&&t.id).sort(xCmp);
    if(!list.length) throw new Error('empty feed');
    xBuf=list;
    xBufAt=Date.now();
    xBufPending=!!(data && data.pending);
    xBufMore=!!(data && data.hasMore && data.nextCursor);
    xBufCursor=xBufMore?data.nextCursor:null;
    if(xBufPending) xSchedulePoll(); else xPollCount=0;
    return {items:list, pending:xBufPending};
  }).finally(()=>{ xBufFlight=null; });
  return xBufFlight;
}
function xBufAfter(){
  if(!xItems.length) return xBuf;
  const last=xItems.reduce((a,b)=>xCmp(a,b)>0?a:b);
  return xBuf.filter(t=>xCmp(last,t)<0);
}
/* העמוד הבא מתוך הפיד שכבר התקבל; פונים לשרת רק אם הפיד עוד נבנה או שנגמר */
function xNextPage(){
  const local=xBufAfter();
  if(local.length>=XPAGE || (local.length && !xBufPending) || (!local.length && !xBufPending && xBufMore===false)) return Promise.resolve({items:local.slice(0,XPAGE)});
  const older=()=>{
    if(!xBufMore || !xBufCursor) return Promise.resolve({items:xBufAfter().slice(0,XPAGE)});
    return xFetchJson(xQuery(xBufCursor)).then(data=>{
      const items=(data && data.items)||[];
      xBufMore=!!(data && data.hasMore && data.nextCursor);
      xBufCursor=xBufMore?data.nextCursor:null;
      return {items};
    });
  };
  if(local.length) return Promise.resolve({items:local});
  if(!xBufPending) return older();
  const wait=Math.max(0,4000-(Date.now()-xBufAt));
  return new Promise(r=>setTimeout(r,wait)).then(()=>(Date.now()-xBufAt<3000?null:xFetchFeed())).then(()=>{
    const got=xBufAfter();
    if(got.length) return {items:got.slice(0,XPAGE)};
    if(xBufPending) throw new Error('pending');
    return older();
  });
}
function xSyncMore(){
  xHasMore=xReady && (xBufAfter().length>0 || xBufPending || xBufMore);
  xCursor=null;
  if(xReady && !xMoreError && !xRetryTimer) setXSentinel(xHasMore ? '' : 'end');
}
function xSchedulePoll(){
  /* השלמת הפיד ברקע בזמן שהשרת עוד מתרגם */
  if(xPollTimer || xPollCount>=8) return;
  const delay=[5000,6000,8000,12000][Math.min(xPollCount,3)];
  xPollTimer=setTimeout(()=>{
    xPollTimer=null;
    if(document.hidden || !xUpdatesVisible()) return;
    xPollCount++;
    xFetchFeed().then(()=>{
      if(xMoreError && xBufAfter().length){ xMoreError=false; xRetryCount=0; }
      if(!xLoading){ xSyncMore(); setTimeout(xMaybeFill,60); }
    }).catch(()=>xSchedulePoll());
  }, delay);
}
function xUpdatesVisible(){
  const page=document.getElementById('page-updates');
  return !!(page && page.classList.contains('visible'));
}
function bindXObserver(){
  const sent=document.getElementById('x-sentinel');
  if(!sent || xObserver || typeof IntersectionObserver==='undefined') return;
  /* v185: טוענים מראש כשני מסכים לפני הסוף, כך שלא מורגשת המתנה */
  xObserver=new IntersectionObserver(entries=>{
    if(!entries.some(e=>e.isIntersecting)) return;
    if(!xUpdatesVisible()) return;
    loadMoreX();
  }, {root:null, rootMargin:'1800px 0px', threshold:0});
  xObserver.observe(sent);
}
function xMaybeFill(){
  if(xLoading || !xHasMore || xMoreError) return;
  const sent=document.getElementById('x-sentinel');
  if(!sent || !xUpdatesVisible()) return;
  const r=sent.getBoundingClientRect();
  if(r.top < (window.innerHeight||800)+1800) loadMoreX();
}
function loadMoreX(){
  if(xLoading || !xHasMore || xMoreError) return;
  if(!xReady || xRetryTimer || !xItems.length) return;
  loadXPage(true);
}
function loadXPage(more){
  const box=document.getElementById('x-feed');
  if(!box || xLoading) return;
  xClearRetry();
  const gen=xGen;
  xLoading=true;
  if(more) setXSentinel('loading');
  else if(!box.querySelector('.x-card')) box.innerHTML=xLoadingHtml(xRetryCount>0);
  const startedAt=Date.now();
  if(more && !xWaitSince) xWaitSince=startedAt;
  const req = more ? xNextPage() : xFetchFeed();
  req.then(data=>{
    if(gen!==xGen) return;
    const items=data.items;
    xInitialError=false;
    xMoreError=false;
    xRetryCount=0;
    xWaitSince=0;
    if(!more){
      xFeedAt=Date.now();
      xReady=true;
      xPendingNew=[];
      xSyncPill();
      xSetUpdated(xFeedAt);
      paintXFeed(items.slice(0,XPAGE));
      try{ localStorage.setItem(XFEED_KEY, JSON.stringify(items.slice(0,XPAGE))); }catch(e){}
    } else {
      appendXItems(items);
    }
    xSyncMore();
    if(xBufPending) xSchedulePoll();
  }).catch(()=>{
    if(gen!==xGen) return;
    /* כל עוד השרת עונה שהפיד עוד נבנה, ממשיכים לחכות בשקט */
    const building=more && xBufPending && xBufAt>startedAt && Date.now()-xWaitSince<90000;
    if(!building) xWaitSince=0;
    if(building || xRetryCount<XRETRY_DELAYS.length){
      const delay=building?5000:XRETRY_DELAYS[xRetryCount++];
      xRetryTimer=setTimeout(()=>{
        xRetryTimer=null;
        if(gen!==xGen) return;
        loadXPage(more);
      }, delay);
      if(more) setXSentinel('loading');
      else if(!box.querySelector('.x-card')) renderXFeed();
      return;
    }
    if(more){
      xMoreError=true;
      setXSentinel('error');
    } else {
      xInitialError=true;
      if(!box.querySelector('.x-card')){ xLoading=false; renderXFeed(); }
    }
  }).finally(()=>{
    if(gen===xGen) xLoading=false;
    setTimeout(xMaybeFill, 60);
  });
}
function loadXFeed(force){
  const box=document.getElementById('x-feed');
  if(!box) return;
  ensureXChrome();
  startXAuto();
  if(!force && xReady && xFeedAt && Date.now()-xFeedAt<25000 && box.querySelector('.x-card')){ setTimeout(xMaybeFill,60); return; }
  if(!force && (xLoading || xRetryTimer)) return;
  if(!box.querySelector('.x-card')){
    try{
      const w=JSON.parse(localStorage.getItem(XFEED_KEY)||'null');
      if(w&&w.length) paintXFeed(w);
    }catch(e){}
  }
  if(force){ xGen++; xLoading=false; xClearRetry(); }
  xRetryCount=0;
  xReady=false;
  xInitialError=false;
  xCursor=null;
  xHasMore=true;
  xMoreError=false;
  loadXPage(false);
}
let xImgToggleTimer=null;
function xAfterPaint(fn){
  /* מריצים לאחר ציור הפריים הבא, עם גיבוי אם הדפדפן לא מצייר פריימים */
  let done=false;
  const run=()=>{
    if(done) return;
    done=true;
    clearTimeout(timer);
    fn();
  };
  const timer=setTimeout(run,120);
  if(!document.hidden && typeof requestAnimationFrame==='function') requestAnimationFrame(()=>setTimeout(run,0));
  else setTimeout(run,0);
  return {cancel(){ done=true; clearTimeout(timer); }};
}
function xSetUpdated(ms){
  const auto=document.getElementById('x-auto');
  if(!auto) return;
  const o=xIlPartsOf(ms||Date.now());
  auto.textContent='עודכן '+o.hour+':'+o.minute;
  auto.classList.remove('err');
}

/* ===== v185: רענון אוטומטי + כפתור רענן ===== */
let xAutoTimer=null;
function startXAuto(){
  if(xAutoTimer) return;
  xAutoTimer=setInterval(()=>{
    if(document.hidden || !xUpdatesVisible()) return;
    refreshXNew(false);
  }, 60000);
}
document.addEventListener('visibilitychange',()=>{
  if(!document.hidden && xUpdatesVisible() && (!xReady || (xFeedAt && Date.now()-xFeedAt>60000))) refreshXNew(false);
});
window.addEventListener('online',()=>{
  if(xUpdatesVisible() && (xInitialError || xMoreError)) refreshXNew(false);
});
function xNearTop(){
  return (window.scrollY||document.documentElement.scrollTop||0) < 160;
}
function xSyncPill(){
  const pill=document.getElementById('x-new-pill');
  if(!pill) return;
  const n=xPendingNew.length;
  if(!n || !xUpdatesVisible()){ pill.hidden=true; return; }
  pill.hidden=false;
  pill.textContent=(n===1?'עדכון חדש אחד':n+' עדכונים חדשים')+' ↑';
}
function applyPendingNew(scroll){
  if(!xPendingNew.length) return;
  const add=xPendingNew.filter(t=>t && t.id && !xSeen.has(String(t.id)));
  xPendingNew=[];
  add.forEach(t=>xSeen.add(String(t.id)));
  xItems=add.concat(xItems);
  renderXFeed();
  xSyncPill();
  if(scroll) window.scrollTo({top:0, behavior:'smooth'});
}
let xRefreshManual=false;
let xRefreshStarted=0;
let xRefreshVisualTimer=null;
function xSetRefreshBusy(on){
  const btn=document.getElementById('x-refresh');
  if(!btn) return;
  btn.classList.toggle('busy',on);
  btn.setAttribute('aria-busy',on?'true':'false');
}
function refreshXNew(manual){
  if(xRefreshing){
    /* רענון אוטומטי כבר רץ: מציגים מיד שהלחיצה נקלטה */
    if(manual){
      xRefreshManual=true;
      xRefreshStarted=Date.now();
      clearTimeout(xRefreshVisualTimer);
      xSetRefreshBusy(true);
    }
    return Promise.resolve();
  }
  /* v192: גם הרענון האוטומטי משחזר פיד שנכשל (פעם בדקה, או מיד במגע) */
  if(!xReady || !xItems.length){
    if(xLoading) return Promise.resolve();
    if(xRetryTimer && !manual) return Promise.resolve();
    if(manual){ loadXFeed(true); return Promise.resolve(); }
    xRetryCount=XRETRY_DELAYS.length;
    loadXPage(false);
    return Promise.resolve();
  }
  if(xMoreError && !manual){ xMoreError=false; xRetryCount=XRETRY_DELAYS.length; loadMoreX(); }
  xRefreshing=true;
  xRefreshManual=!!manual;
  xRefreshStarted=Date.now();
  clearTimeout(xRefreshVisualTimer);
  if(manual) xSetRefreshBusy(true);
  else xSetRefreshBusy(false);
  const gen=xGen;
  /* הממשק מתעדכן מיד, והבקשה יוצאת ברקע בלי לחסום את הלחיצה */
  const request=manual ? new Promise(resolve=>xAfterPaint(resolve)).then(()=>xFetchFeed()) : xFetchFeed();
  return request.then(data=>{
    if(gen!==xGen) return;
    const items=Array.isArray(data) ? data : (data && Array.isArray(data.items) ? data.items : []);
    xFeedAt=Date.now();
    /* עדכון נתוני פופולריות/מדיה לפריטים שכבר מוצגים */
    const byId=new Map(items.map(t=>[String(t.id),t]));
    let fixedText=false;
    xItems.forEach(t=>{ const n=byId.get(String(t.id)); if(n && n.text && n.text!==t.text){ t.text=n.text; fixedText=true; } if(n){ ['likes','rts','views','media','mediaCount','verified','video'].forEach(k=>{ if(n[k]!=null) t[k]=n[k]; }); } });
    const pend=new Set(xPendingNew.map(t=>String(t.id)));
    /* v192: התשובה כוללת את כל הפיד; עדכונים ישנים מהמוצג ממתינים לגלילה. באמצע הקטע המוצג משלימים רק בלי לספור כ"חדש" */
    const top=xItems[0];
    const unseen=items.filter(t=>t && t.id && !xSeen.has(String(t.id)) && !pend.has(String(t.id)));
    const fresh=top ? unseen.filter(t=>xCmp(t,top)<0) : unseen;
    if(!fresh.length && !xLoading) xSyncMore();
    if(fixedText && !fresh.length) renderXFeed();
    else if(fixedText && !xNearTop()) renderXFeed();
    if(fresh.length){
      if(xNearTop()){
        fresh.forEach(t=>xSeen.add(String(t.id)));
        xItems=fresh.concat(xPendingNew.filter(t=>!xSeen.has(String(t.id))), xItems);
        xPendingNew=[];
        renderXFeed();
      } else {
        xPendingNew=fresh.concat(xPendingNew);
      }
    } else {
      renderXFeed();
    }
    xSyncPill();
    xSetUpdated(xFeedAt);
  }).catch(()=>{
    const auto=document.getElementById('x-auto');
    if(auto && (manual || xRefreshManual)){ auto.textContent='הרענון נכשל'; auto.classList.add('err'); }
  }).finally(()=>{
    const wasManual=manual || xRefreshManual;
    xRefreshing=false;
    xRefreshManual=false;
    const remain=wasManual ? Math.max(0,500-(Date.now()-xRefreshStarted)) : 0;
    if(remain) xRefreshVisualTimer=setTimeout(()=>xSetRefreshBusy(false),remain);
    else xSetRefreshBusy(false);
  });
}
window.addEventListener('scroll',()=>{
  if(xPendingNew.length && xUpdatesVisible() && xNearTop()) applyPendingNew(false);
  if(xUpdatesVisible()){
    const pill=document.getElementById('x-new-pill');
    if(pill && !xPendingNew.length) pill.hidden=true;
  }
},{passive:true});
/* ===== v185: פעולות בכרטיס ===== */
function onXFeedClick(e){
  const retry=e.target.closest('[data-xretry]');
  if(retry){
    if(retry.getAttribute('data-xretry')==='more'){ xMoreError=false; xRetryCount=0; loadMoreX(); }
    else loadXFeed(true);
    return;
  }
  const cp=e.target.closest('[data-xcopy]');
  if(cp){ copyXItem(xFindItem(cp.getAttribute('data-xcopy')), cp); return; }
  const sh=e.target.closest('[data-xshare]');
  if(sh){ shareXItem(xFindItem(sh.getAttribute('data-xshare')), sh); return; }
  const z=e.target.closest('[data-xzoom]');
  if(z){
    const card=z.closest('[data-xid]');
    const it=card?xFindItem(card.getAttribute('data-xid')):null;
    if(it && xMediaKind(it)==='video' && it.href){ window.open(it.href,'_blank','noopener'); return; }
    openXZoom(z.getAttribute('data-xzoom'));
  }
}
document.addEventListener('click',e=>{
  const retry=e.target.closest && e.target.closest('#x-sentinel [data-xretry]');
  if(retry){ xMoreError=false; xRetryCount=0; setXSentinel('loading'); loadMoreX(); }
});
function xItemPlain(t){
  const o=xIlPartsOf(t.time||Date.now());
  return String(t.text||'').trim()+'\n\nמקור: '+(t.name||'')+' (@'+(t.handle||'')+') · '+o.day+'.'+o.month+'.'+o.year+' '+o.hour+':'+o.minute+'\n'+(t.href||'');
}
function xFlash(btn, text){
  if(!btn) return;
  const lab=btn.querySelector('span');
  if(!lab) return;
  const old=lab.textContent;
  lab.textContent=text;
  btn.classList.add('done');
  setTimeout(()=>{ lab.textContent=old; btn.classList.remove('done'); }, 1600);
}
function copyXItem(t, btn){
  if(!t) return;
  const txt=xItemPlain(t);
  const fallback=()=>{
    try{
      const ta=document.createElement('textarea');
      ta.value=txt; ta.setAttribute('readonly',''); ta.style.position='fixed'; ta.style.opacity='0';
      document.body.appendChild(ta); ta.select();
      const ok=document.execCommand('copy');
      ta.remove();
      xFlash(btn, ok?'הועתק':'לא הועתק');
    }catch(e){ xFlash(btn,'לא הועתק'); }
  };
  if(navigator.clipboard && navigator.clipboard.writeText){
    navigator.clipboard.writeText(txt).then(()=>xFlash(btn,'הועתק'), fallback);
  } else fallback();
}
function xLoadImg(src){
  return new Promise(res=>{
    if(!src) return res(null);
    const im=new Image();
    im.crossOrigin='anonymous';
    const to=setTimeout(()=>res(null), 8000);
    im.onload=()=>{ clearTimeout(to); res(im); };
    im.onerror=()=>{ clearTimeout(to); res(null); };
    im.src=src;
  });
}
function xWrapLines(ctx, text, maxW){
  const lines=[];
  String(text||'').split('\n').forEach(par=>{
    const words=par.split(/\s+/).filter(Boolean);
    let line='';
    words.forEach(w=>{
      const test=line?line+' '+w:w;
      if(ctx.measureText(test).width<=maxW || !line) line=test;
      else { lines.push(line); line=w; }
    });
    lines.push(line);
  });
  return lines;
}
function xRoundRect(ctx,x,y,w,h,r){
  ctx.beginPath();
  ctx.moveTo(x+r,y); ctx.arcTo(x+w,y,x+w,y+h,r); ctx.arcTo(x+w,y+h,x,y+h,r); ctx.arcTo(x,y+h,x,y,r); ctx.arcTo(x,y,x+w,y,r);
  ctx.closePath();
}
/* v197: כרטיס שיתוף אנכי לעדכונים */
const xVerifyMemo={};
async function xShareVerified(t){
  if(typeof t.verified==='boolean') return t.verified;
  const h=String(t.handle||'');
  if(!h) return false;
  const other=xItems.find(i=>i && i.handle===h && typeof i.verified==='boolean');
  if(other) return other.verified;
  if(typeof xVerifyMemo[h]==='boolean') return xVerifyMemo[h];
  const ctl=typeof AbortController==='function'?new AbortController():null;
  const to=setTimeout(()=>{ if(ctl) ctl.abort(); },3500);
  try{
    const r=await fetch('/api/x-list?verify='+encodeURIComponent(h),ctl?{signal:ctl.signal}:undefined);
    if(!r.ok) return false;
    const d=await r.json();
    if(d && typeof d.verified==='boolean'){ xVerifyMemo[h]=d.verified; return d.verified; }
  }catch(e){}
  finally{ clearTimeout(to); }
  return false;
}
async function buildXShareBlob(t){
  const W=1080;
  let H=2082;
  const LIME='#9CF20F', WHITE='#F4F6F5';
  const F='Heebo, Rubik, Arial, sans-serif';
  const avSrc=String(t.avatar||'');
  const bigAv=/pbs\.twimg\.com\/profile_images\//.test(avSrc)?avSrc.replace(/_normal(\.\w+)(\?.*)?$/,'_400x400$1$2'):avSrc;
  const [logo, av, photo, bgImg, verified] = await Promise.all([
    xLoadImg('/icon.png'),
    bigAv!==avSrc ? xLoadImg(bigAv).then(i=>i||xLoadImg(avSrc)) : xLoadImg(avSrc),
    (!xNoImg && t.photo) ? xLoadImg(xImgUrl(t.photo,'large')).then(i=>i||xLoadImg(t.photo)) : Promise.resolve(null),
    xLoadImg('/share/stadium-hero.jpg'),
    xShareVerified(t),
    (async()=>{ try{ if(document.fonts && document.fonts.load) await Promise.all(['400','600','700','800'].flatMap(w=>[document.fonts.load(w+' 40px Heebo','אבג'),document.fonts.load(w+' 40px Heebo','AB')])); }catch(e){} return null; })()
  ]);
  const text=String(t.text||'').replace(/\r\n?/g,'\n').trim();
  const handle=String(t.handle||'').replace(/^@/,'');
  const at=handle?'@'+handle:'';
  const name=String(t.name||handle||'');
  const hasPhoto=!!(photo && photo.naturalWidth && photo.naturalHeight);
  const m=document.createElement('canvas').getContext('2d');
  const font=(c,w,s)=>{ c.font=w+' '+s+'px '+F; };

  const CX=52, CW=W-104, CR=CX+CW, CT=194;
  const IL=86, IR=W-86, IW=IR-IL;
  const headDiv=355;
  const TW=IR-42-IL;
  const rtl=s=>/[\u0590-\u05FF]/.test(s) || !/[A-Za-z]/.test(s);
  const baseRtl=rtl(text);

  function wrap(c,str,maxW){
    const out=[];
    const graphemes=w=>{
      try{ if(typeof Intl!=='undefined' && Intl.Segmenter) return Array.from(new Intl.Segmenter('he',{granularity:'grapheme'}).segment(w),s=>s.segment); }catch(e){}
      return Array.from(w);
    };
    str.split('\n').forEach(par=>{
      const words=par.split(/\s+/).filter(Boolean);
      let line='';
      words.forEach(w=>{
        const test=line?line+' '+w:w;
        if(c.measureText(test).width<=maxW){ line=test; return; }
        if(line){ out.push(line); line=''; }
        if(c.measureText(w).width<=maxW){ line=w; return; }
        graphemes(w).forEach(ch=>{
          if(line && c.measureText(line+ch).width>maxW){ out.push(line); line=''; }
          line+=ch;
        });
      });
      out.push(line);
    });
    return out;
  }

  const topText=headDiv+52;
  let bottom=H-98, bottomLimit=bottom-34;
  let fs=46, lines=[], lh=0, textH=0;
  const ratio=hasPhoto?photo.naturalWidth/photo.naturalHeight:1;
  // תמונה רחבה מקבלת אזור נמוך יותר כדי לא להשאיר שוליים ריקים, ותמונה לאורך ממלאת את כל המקום.
  const minImg=hasPhoto?Math.min(560,Math.max(360,IW/ratio)):0;
  function measure(size){
    font(m,700,size);
    m.direction=baseRtl?'rtl':'ltr';
    lines=text?wrap(m,text,TW):[];
    if(lines.length>1){
      let k=lines.length-1;
      if(lines[k] && !/[\p{L}\p{N}]/u.test(lines[k]) && lines[k-1]){
        const prev=lines[k-1].split(' ');
        if(prev.length>2){ const last=prev.pop(); lines[k-1]=prev.join(' '); lines[k]=last+' '+lines[k]; }
      }
    }
    lh=Math.round(size*1.42);
    textH=lines.length*lh;
  }
  const gap=text&&hasPhoto?42:0;
  const fits=()=>topText+textH+gap+minImg<=bottomLimit-(hasPhoto?0:38);
  measure(fs);
  if(!hasPhoto){
    // v198: ללא תמונה הכרטיס בגובה התוכן, והטקסט נשאר בגודל רגיל וקריא.
    bottom=text?topText+textH+48:headDiv;
    bottomLimit=bottom;
    H=bottom+98;
  }
  // עדיף להקטין מעט את התמונה לפני שמקטינים את הטקסט מתחת לגודל נוח.
  while(hasPhoto && !fits() && fs>20){ fs-=1; measure(fs); }
  // טקסט ארוך במיוחד: מאריכים את הכרטיס במקום לחתוך תוכן.
  if(hasPhoto && !fits()){
    measure(Math.max(20,Math.min(fs,34)));
    const need=topText+textH+gap+minImg-bottomLimit;
    if(need>0){ H+=Math.ceil(need); bottom=H-98; bottomLimit=bottom-34; }
  }

  let K=2*720/1080; // 1440px רוחב, יותר מפי 2 ממסך נייד
  if(H*K>7000) K=Math.max(0.3,7000/H);
  if(W*H*K*K>12000000) K=Math.sqrt(12000000/(W*H));
  const c=document.createElement('canvas');
  c.width=Math.round(W*K); c.height=Math.round(H*K);
  const ctx=c.getContext('2d');
  ctx.scale(c.width/W,c.height/H);
  ctx.imageSmoothingEnabled=true; ctx.imageSmoothingQuality='high';

  function cover(im,x,y,w,h,fy){
    const s=Math.max(w/im.naturalWidth,h/im.naturalHeight);
    const sw=w/s, sh=h/s;
    ctx.drawImage(im,(im.naturalWidth-sw)/2,(im.naturalHeight-sh)*(fy==null?.5:fy),sw,sh,x,y,w,h);
  }
  function txt(str,x,y,o={}){
    font(ctx,o.w||700,o.s||32);
    if(o.max){
      let s=o.s||32;
      while(s>12 && ctx.measureText(str).width>o.max){ s-=1; font(ctx,o.w||700,s); }
    }
    ctx.direction=o.dir||'rtl';
    ctx.textAlign=o.align||'right';
    ctx.textBaseline='middle';
    ctx.fillStyle=o.color||WHITE;
    ctx.fillText(str,x,y);
    return ctx.measureText(str).width;
  }
  function radial(x,y,r,color){
    const g=ctx.createRadialGradient(x,y,0,x,y,r);
    g.addColorStop(0,color); g.addColorStop(1,'rgba(0,0,0,0)');
    ctx.fillStyle=g; ctx.fillRect(0,0,W,H);
  }
  function line(x1,y1,x2,y2,color,w){
    ctx.save(); ctx.strokeStyle=color; ctx.lineWidth=w||1.5; ctx.lineCap='round';
    ctx.beginPath(); ctx.moveTo(x1,y1); ctx.lineTo(x2,y2); ctx.stroke(); ctx.restore();
  }
  function glow(color,blur,fn){
    ctx.save(); ctx.shadowColor=color; ctx.shadowBlur=blur*K; ctx.shadowOffsetX=0; ctx.shadowOffsetY=0; fn(); ctx.restore();
  }

  /* רקע: אצטדיון כהה עם זוהר ירוק */
  ctx.fillStyle='#020b07'; ctx.fillRect(0,0,W,H);
  if(bgImg){ ctx.save(); ctx.globalAlpha=.34; cover(bgImg,0,0,W,H,.4); ctx.restore(); }
  const shade=ctx.createLinearGradient(0,0,W,0);
  shade.addColorStop(0,'rgba(2,17,8,.55)'); shade.addColorStop(.5,'rgba(1,9,7,.78)'); shade.addColorStop(1,'rgba(2,17,8,.55)');
  ctx.fillStyle=shade; ctx.fillRect(0,0,W,H);
  radial(0,0,520,'rgba(100,220,10,.30)');
  radial(W,60,430,'rgba(100,220,10,.25)');
  radial(0,H*.72,430,'rgba(100,220,10,.23)');
  radial(W,H,560,'rgba(110,230,10,.30)');
  [
    [[-40,420],[300,-40],[390,-40],[-40,535]],
    [[-40,560],[430,-40],[455,-40],[-40,590]],
    [[W+40,H-650],[W-500,H+40],[W-390,H+40],[W+40,H-510]],
    [[W+40,H-460],[W-300,H+40],[W-270,H+40],[W+40,H-430]]
  ].forEach(pts=>{
    ctx.fillStyle='rgba(120,220,20,.12)'; ctx.beginPath();
    pts.forEach((p,i)=>i?ctx.lineTo(p[0],p[1]):ctx.moveTo(p[0],p[1])); ctx.closePath(); ctx.fill();
  });
  // פנסי אצטדיון בקצוות
  [[18,330],[W-18,330],[18,H-880],[W-18,H-880]].forEach((p,i)=>{
    if(!hasPhoto && i>=2 && p[1]<620) return;
    ctx.save(); radial(p[0],p[1],115,'rgba(230,255,220,.20)');
    ctx.shadowColor='rgba(220,255,200,.95)'; ctx.shadowBlur=12*K; ctx.fillStyle='rgba(245,255,235,.85)';
    for(let r=0;r<2;r++) for(let k=0;k<3;k++){
      ctx.beginPath(); ctx.arc(p[0]+(i%2?-1:1)*(k*9)+ (i%2?8:-8),p[1]+r*11+(i%2?1:-1)*k*3,3.2,0,Math.PI*2); ctx.fill();
    }
    ctx.restore();
  });

  /* כותרת עליונה */
  const LS=108, LX=CR-16-LS, LY=94-LS/2;
  if(logo){
    glow('rgba(140,240,20,.45)',30,()=>{ ctx.fillStyle='#0b3b16'; xRoundRect(ctx,LX,LY,LS,LS,18); ctx.fill(); });
    ctx.save(); xRoundRect(ctx,LX,LY,LS,LS,18); ctx.clip(); ctx.drawImage(logo,LX,LY,LS,LS); ctx.restore();
    ctx.strokeStyle='rgba(170,255,60,.55)'; ctx.lineWidth=1.5; xRoundRect(ctx,LX,LY,LS,LS,18); ctx.stroke();
  }
  glow('rgba(130,240,10,.35)',18,()=>txt('sportbblive.com',CX+14,96,{w:700,s:38,dir:'ltr',align:'left',color:'#B5F51C'}));

  /* הכרטיס */
  glow('rgba(140,245,20,.55)',34,()=>{ ctx.fillStyle='#061011'; xRoundRect(ctx,CX,CT,CW,bottom-CT,48); ctx.fill(); });
  const cg=ctx.createLinearGradient(CX,CT,CR,bottom);
  cg.addColorStop(0,'#0a1516'); cg.addColorStop(.35,'#060f11'); cg.addColorStop(.75,'#050d0f'); cg.addColorStop(1,'#091512');
  ctx.fillStyle=cg; xRoundRect(ctx,CX,CT,CW,bottom-CT,48); ctx.fill();
  ctx.save(); xRoundRect(ctx,CX,CT,CW,bottom-CT,48); ctx.clip();
  radial(CR,CT+180,480,'rgba(80,150,40,.07)');
  ctx.restore();
  const border=ctx.createLinearGradient(CX,CT,CR,bottom);
  border.addColorStop(0,'#B4F52B'); border.addColorStop(.12,'#6f8d68'); border.addColorStop(.3,'#b8c4bb');
  border.addColorStop(.5,'#5e6f63'); border.addColorStop(.75,'#75a34b'); border.addColorStop(.9,'#C1FF32'); border.addColorStop(1,'#8ccb3b');
  ctx.strokeStyle=border; ctx.lineWidth=2.6; xRoundRect(ctx,CX,CT,CW,bottom-CT,48); ctx.stroke();
  // הדגשות זוהר על שפת הכרטיס
  [[CX+35,CT+1,CX+230,CT+1],[CR-230,bottom-1,CR-35,bottom-1]].forEach(p=>{
    glow('rgba(160,255,30,1)',22,()=>{
      ctx.save(); xRoundRect(ctx,CX,CT,CW,bottom-CT,48); ctx.clip();
      line(p[0],p[1],p[2],p[3],'#B7FA32',4); ctx.restore();
    });
  });
  glow('rgba(150,255,20,.8)',18,()=>{
    ctx.save(); xRoundRect(ctx,CX,CT,CW,bottom-CT,48);
    const g1=ctx.createLinearGradient(0,CT,0,CT+250);
    g1.addColorStop(0,'rgba(181,249,40,.95)'); g1.addColorStop(1,'rgba(181,249,40,0)');
    ctx.strokeStyle=g1; ctx.lineWidth=4; ctx.stroke();
    const g2=ctx.createLinearGradient(0,bottom-260,0,bottom);
    g2.addColorStop(0,'rgba(181,249,40,0)'); g2.addColorStop(1,'rgba(181,249,40,.95)');
    ctx.strokeStyle=g2; ctx.stroke(); ctx.restore();
  });

  /* כותב ותאריך */
  const HY=(CT+headDiv)/2;
  const AS=104, AX=IR-AS, AY=HY-AS/2;
  ctx.save(); ctx.beginPath(); ctx.arc(AX+AS/2,HY,AS/2,0,Math.PI*2); ctx.closePath(); ctx.clip();
  if(av) cover(av,AX,AY,AS,AS);
  else{
    ctx.fillStyle='#18301b'; ctx.fillRect(AX,AY,AS,AS);
    txt(Array.from(name||'S')[0]||'S',AX+AS/2,HY,{w:800,s:44,align:'center'});
  }
  ctx.restore();
  ctx.strokeStyle='rgba(220,230,225,.75)'; ctx.lineWidth=2; ctx.beginPath(); ctx.arc(AX+AS/2,HY,AS/2,0,Math.PI*2); ctx.stroke();

  const DIV=488;
  line(DIV,CT+34,DIV,headDiv-34,'rgba(220,228,224,.48)',1.6);
  const NR=AX-20, nameMax=NR-(DIV+24);
  const nameRtl=/[\u0590-\u05FF]/.test(name);
  const bw=verified?29:0, bgap=verified?11:0;
  const nameY=at?HY-21:HY;
  const nw=txt(name,NR-bw-bgap,nameY,{w:800,s:34,max:nameMax-bw-bgap,dir:nameRtl?'rtl':'ltr'});
  if(verified){
    const bx=NR-bw/2, by=nameY;
    ctx.save(); ctx.fillStyle='#1D9BF0'; ctx.beginPath();
    for(let i=0;i<=160;i++){
      const a=i/160*Math.PI*2, r=bw/2*(.92+.08*Math.cos(8*a));
      const x=bx+Math.cos(a)*r, y=by+Math.sin(a)*r;
      if(i===0) ctx.moveTo(x,y); else ctx.lineTo(x,y);
    }
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle='#fff'; ctx.lineWidth=3; ctx.lineCap='round'; ctx.lineJoin='round';
    ctx.beginPath(); ctx.moveTo(bx-6.5,by+.5); ctx.lineTo(bx-1.8,by+5.2); ctx.lineTo(bx+7,by-4.8); ctx.stroke();
    ctx.restore();
  }
  if(at) txt(at,NR,HY+23,{w:400,s:27,max:nameMax,dir:'ltr',color:'#A9B1B5'});

  let date='';
  const time=Number(t.time);
  if(time && !isNaN(new Date(time).getTime())){
    const o=xIlPartsOf(time);
    date=o.day+'.'+o.month+'.'+o.year+'  '+o.hour+':'+o.minute;
  }
  if(date){
    const cx=IL+14, cy=HY-19;
    ctx.save(); ctx.strokeStyle='#BAC3C7'; ctx.lineWidth=2.8; ctx.lineCap='round'; ctx.lineJoin='round';
    xRoundRect(ctx,cx,cy+3,36,35,5); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx,cy+14); ctx.lineTo(cx+36,cy+14);
    ctx.moveTo(cx+9,cy-3); ctx.lineTo(cx+9,cy+8); ctx.moveTo(cx+27,cy-3); ctx.lineTo(cx+27,cy+8); ctx.stroke();
    ctx.fillStyle='#BAC3C7';
    for(let r=0;r<2;r++) for(let k=0;k<3;k++) ctx.fillRect(cx+8+k*8,cy+20+r*8,4,4);
    ctx.restore();
    txt(date,cx+52,HY+1,{w:400,s:26,max:DIV-20-(cx+52),dir:'ltr',align:'left',color:'#D3D8DA'});
  }
  line(IL,headDiv,IR,headDiv,'rgba(255,255,255,.16)',1.5);

  /* טקסט ותמונה */
  let ty=topText, iy=0, ih=0;
  if(hasPhoto){
    // v198: התמונה ממלאת את כל המקום שהתפנה אחרי הסרת שורת התחתית.
    if(!text) ty=headDiv+34;
    iy=text?ty+textH+gap:ty;
    ih=bottomLimit-iy;
  }

  function drawText(start){
    if(!text) return;
    const br=IR-3;
    glow('rgba(156,242,15,.65)',15,()=>{ ctx.fillStyle=LIME; xRoundRect(ctx,br-9,start,9,Math.max(lh,textH),4.5); ctx.fill(); });
    font(ctx,700,fs);
    ctx.direction=baseRtl?'rtl':'ltr';
    ctx.textAlign='right'; ctx.textBaseline='middle'; ctx.fillStyle=WHITE;
    lines.forEach((ln,i)=>{
      if(!ln) return;
      ctx.direction=baseRtl?'rtl':rtl(ln)&&/[\u0590-\u05FF]/.test(ln)?'rtl':'ltr';
      if(!hasPhoto && baseRtl && /^[@#][A-Za-z0-9_][A-Za-z0-9_]*[.!?,:;]?$/.test(ln)) ctx.direction='ltr';
      ctx.fillText(ln,IR-42,start+lh*i+lh/2);
    });
  }

  function accents(x,y,w,h){
    // פינה שמאלית עליונה ופינה ימנית תחתונה
    const draw=(dx,dy,dir)=>{
      ctx.save(); ctx.translate(dx,dy); ctx.scale(dir,dir);
      const poly=(pts,col)=>{ ctx.fillStyle=col; ctx.beginPath(); pts.forEach((p,i)=>i?ctx.lineTo(p[0],p[1]):ctx.moveTo(p[0],p[1])); ctx.closePath(); ctx.fill(); };
      const g=ctx.createLinearGradient(0,0,150,0);
      g.addColorStop(0,'#65B90A'); g.addColorStop(1,'#A8EF16');
      poly([[0,0],[112,0],[0,132]],g);
      poly([[137,0],[174,0],[0,204],[0,161]],'#91E514');
      poly([[190,0],[201,0],[0,236],[0,223]],'rgba(160,240,35,.16)');
      ctx.restore();
    };
    draw(x,y,1); draw(x+w,y+h,-1);
  }

  if(hasPhoto){
    drawText(ty);
    ctx.save(); xRoundRect(ctx,IL,iy,IW,ih,34); ctx.clip();
    ctx.fillStyle='#0b1110'; ctx.fillRect(IL,iy,IW,ih);
    const box=IW/ih;
    const crop=1-Math.min(ratio/box,box/ratio);
    if(crop<=.38){
      cover(photo,IL,iy,IW,ih,.35);
    }else{
      // תמונה ביחס שונה: רקע מטושטש מאותה תמונה, והתמונה המלאה במרכז
      const tiny=document.createElement('canvas'); tiny.width=28; tiny.height=Math.max(8,Math.round(28/box));
      const tc=tiny.getContext('2d');
      const s=Math.max(tiny.width/photo.naturalWidth,tiny.height/photo.naturalHeight);
      const sw=tiny.width/s, sh=tiny.height/s;
      tc.drawImage(photo,(photo.naturalWidth-sw)/2,(photo.naturalHeight-sh)/2,sw,sh,0,0,tiny.width,tiny.height);
      const mid=document.createElement('canvas'); mid.width=112; mid.height=Math.max(8,Math.round(112/box));
      const mc=mid.getContext('2d'); mc.imageSmoothingEnabled=true; mc.imageSmoothingQuality='high'; mc.drawImage(tiny,0,0,mid.width,mid.height);
      ctx.drawImage(mid,IL,iy,IW,ih);
      ctx.fillStyle='rgba(0,5,4,.38)'; ctx.fillRect(IL,iy,IW,ih);
      const fs2=Math.min(IW/photo.naturalWidth,ih/photo.naturalHeight);
      const pw=photo.naturalWidth*fs2, ph=photo.naturalHeight*fs2;
      ctx.drawImage(photo,IL+(IW-pw)/2,iy+(ih-ph)/2,pw,ph);
    }
    accents(IL,iy,IW,ih);
    const kind=typeof xMediaKind==='function'?xMediaKind(t):'';
    if(kind==='video'||kind==='gif'){
      const vx=IL+IW/2, vy=iy+ih/2;
      ctx.fillStyle='rgba(3,10,7,.62)'; ctx.beginPath(); ctx.arc(vx,vy,49,0,Math.PI*2); ctx.fill();
      ctx.strokeStyle='rgba(180,248,50,.9)'; ctx.lineWidth=2.5; ctx.stroke();
      ctx.fillStyle='#fff'; ctx.beginPath(); ctx.moveTo(vx-13,vy-23); ctx.lineTo(vx+25,vy); ctx.lineTo(vx-13,vy+23); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
    ctx.strokeStyle='rgba(160,205,120,.38)'; ctx.lineWidth=1.8; xRoundRect(ctx,IL,iy,IW,ih,34); ctx.stroke();
  }else if(text){
    /* ללא מדיה: רק הטקסט, בלי פאנל קישוט */
    drawText(topText);
  }

  return await new Promise(res=>c.toBlob(b=>res(b),'image/jpeg',.9));
}

function xDownloadBlob(blob, name){
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');
  a.href=url; a.download=name; a.rel='noopener';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url), 30000);
}
function showXSharePreview(t, blob, file, state){
  const had=!!document.getElementById('share-preview');
  sbbHidePreview();
  const previous=document.activeElement;
  const url=URL.createObjectURL(blob);
  const wrap=document.createElement('div');
  wrap.id='share-preview';
  wrap.className='xs-preview';
  wrap.setAttribute('dir','rtl');
  wrap.setAttribute('role','dialog');
  wrap.setAttribute('aria-modal','true');
  wrap.setAttribute('aria-label','תצוגה מקדימה של כרטיס השיתוף');
  let can=false;
  try{ can=!!(navigator.share && navigator.canShare && navigator.canShare({files:[file]})); }catch(e){ can=false; }
  wrap.innerHTML='<div class="xs-stage"><img src="'+url+'" alt="כרטיס שיתוף של העדכון"></div>'+
    '<button type="button" class="xs-x" aria-label="סגירה"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>'+
    '<div class="xs-actions"><button type="button" class="xs-share"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3m0 0L8 7m4-4 4 4M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg><span>'+(can?'שתף':'שמירת תמונה')+'</span></button>'+
    '<button type="button" class="xs-cancel">ביטול</button></div>'+
    '<div class="xs-msg" role="status" aria-live="polite"></div>';
  const close=()=>{
    if(!wrap.isConnected) return;
    closeSharePreview();
    try{ if(previous && previous.isConnected && previous.focus) previous.focus({preventScroll:true}); }catch(e){}
  };
  const msg=wrap.querySelector('.xs-msg');
  const main=wrap.querySelector('.xs-share'), cancel=wrap.querySelector('.xs-cancel'), x=wrap.querySelector('.xs-x');
  const save=()=>{
    try{
      xDownloadBlob(blob,file.name);
      state.result='download';
      msg.textContent='התמונה נשמרה';
    }catch(e){
      state.result='open';
      const a=document.createElement('a');
      a.href=url; a.target='_blank'; a.rel='noopener'; a.textContent='פתיחת התמונה לשמירה';
      msg.textContent=''; msg.appendChild(a);
      a.click();
    }
  };
  wrap.addEventListener('click',e=>{
    if(e.target===wrap || e.target.classList.contains('xs-stage')) close();
  });
  wrap.addEventListener('keydown',e=>{
    if(e.key!=='Tab') return;
    const focus=[x,main,cancel,...Array.from(wrap.querySelectorAll('.xs-msg a'))];
    const i=focus.indexOf(document.activeElement);
    if(e.shiftKey && i<=0){ e.preventDefault(); focus[focus.length-1].focus(); }
    else if(!e.shiftKey && (i===focus.length-1||i<0)){ e.preventDefault(); focus[0].focus(); }
  });
  x.onclick=close; cancel.onclick=close;
  let sharing=false;
  main.onclick=()=>{
    if(sharing) return;
    msg.textContent='';
    if(!can){ save(); return; }
    sharing=true; main.disabled=true;
    const finish=()=>{ sharing=false; main.disabled=false; };
    try{
      // נקרא ישירות מתוך הלחיצה, עם הקובץ שהוכן מראש.
      const p=navigator.share({files:[file]});
      Promise.resolve(p).then(()=>{ state.result='shared'; finish(); },e=>{
        finish();
        if(e && e.name==='AbortError'){ state.result='abort'; return; }
        state.result='error';
        save();
      });
    }catch(e){ finish(); save(); }
  };
  document.body.appendChild(wrap);
  if(!had) sbbPushLayer();
  try{ x.focus({preventScroll:true}); }catch(e){}
}
async function shareXItem(t, btn){
  if(!t || (btn && btn.disabled)) return;
  if(btn){ btn.disabled=true; btn.classList.add('busy'); }
  xFlash(btn,'מכין…');
  let blob=null;
  try{ blob=await buildXShareBlob(t); }catch(e){ blob=null; }
  if(btn){ btn.disabled=false; btn.classList.remove('busy'); }
  if(!blob){ xFlash(btn,'נכשל'); return; }
  const file=new File([blob], 'sportbb.jpg', {type:'image/jpeg'});
  const state={id:t.id, blob, size:blob.size, type:blob.type, at:Date.now(), result:'preview'};
  window.__xLastShare=state;
  showXSharePreview(t,blob,file,state);
}
function openXZoom(src){
  if(!src) return;
  let z=document.getElementById('x-zoom');
  if(!z){
    z=document.createElement('div');
    z.id='x-zoom';
    z.className='x-zoom';
    z.innerHTML='<button type="button" class="x-zoom-x" aria-label="סגירה">✕</button><img alt="">';
    z.addEventListener('click',()=>closeXZoom());
    document.body.appendChild(z);
  }
  const img=z.querySelector('img');
  img.src=src;
  if(!z.classList.contains('open')) sbbPushLayer();
  z.classList.add('open');
  document.body.classList.add('x-zoom-open');
}
function sbbHideZoom(){
  const z=document.getElementById('x-zoom');
  if(z) z.classList.remove('open');
  document.body.classList.remove('x-zoom-open');
}
function closeXZoom(){
  const z=document.getElementById('x-zoom');
  const was=!!(z&&z.classList.contains('open'));
  sbbHideZoom();
  if(was) sbbPopLayer();
}
document.addEventListener('keydown',e=>{ if(e.key==='Escape') sbbBack(); });
/* ---------- v193: layer history ---------- */
const SBB_SID=String(Date.now())+Math.random();
let sbbDepth=0;          /* layer history entries this page session owns */
let sbbSkipping=0;       /* a popstate caused by our own history.go is pending */
let sbbAfterSkip=[];
let sbbDirect=false;     /* bottom layer was opened straight from a link (no entry of ours under it) */
let sbbNotifyHash=function(){};
function sbbLayerDepth(){ return sbbDepth; }
function sbbEntryDepth(st){ return (st&&st.sbb===SBB_SID)?(st.sbbDepth||0):0; }
function sbbPageHash(){ return '#'+sbbCurPage(); }
function sbbPushLayer(hash){
  sbbDepth++;
  const d=sbbDepth;
  const put=()=>{ try{ history.pushState(sbbHistState({sbb:SBB_SID,sbbDepth:d}),'',hash||(location.pathname+location.search+location.hash)); }catch(e){} };
  if(sbbSkipping) sbbAfterSkip.push(put); else put();
  return true;
}
function sbbGoBack(n, then){
  if(!n){ if(then) then(); return; }
  if(sbbSkipping){ sbbAfterSkip.push(()=>sbbGoBack(n,then)); return; }
  const mark=sbbSkipping=Math.random()||1;
  if(then) sbbAfterSkip.push(then);
  history.go(-n);
  setTimeout(()=>{ if(sbbSkipping===mark) sbbSkipDone(); },2500);
}
function sbbSkipDone(){
  sbbSkipping=0;
  sbbFixUrl();
  const fs=sbbAfterSkip; sbbAfterSkip=[];
  fs.forEach(f=>f());
}
function sbbFixUrl(){
  /* after the layers are gone the URL must name the visible page */
  if(!modal.classList.contains('open') && /^#match\//.test(location.hash)){
    try{ history.replaceState(sbbHistState(),'',sbbPageHash()); }catch(e){}
  }
}
function sbbPopLayer(){
  if(!modal.classList.contains('open') && !sbbDepth) sbbDirect=false;
  if(sbbDepth>0){ sbbDepth--; sbbGoBack(1); }
  else sbbFixUrl();
}
function sbbCloseTopUi(){
  if(document.getElementById('share-preview')){ sbbHidePreview(); return true; }
  if(document.querySelector('#x-zoom.open')){ sbbHideZoom(); return true; }
  if(modal.classList.contains('open')){ sbbCloseSheetUi(); return true; }
  return false;
}
function sbbDropLayers(then){
  const n=sbbDepth; sbbDepth=0;
  sbbHidePreview();
  sbbHideZoom();
  if(modal.classList.contains('open')){ sheetStack.length=0; sbbCloseSheetUi(); }
  sbbDirect=false;
  if(n) sbbGoBack(n,then);
  else { sbbFixUrl(); if(then) then(); }
}
function sbbBack(){
  if(sbbCloseMenu()) return;
  if(document.getElementById('share-preview')){ closeSharePreview(); return; }
  if(document.querySelector('#x-zoom.open')){ closeXZoom(); return; }
  const pm=document.querySelector('.lp-menu:not([hidden])');
  if(pm&&!modal.classList.contains('open')){ pm.setAttribute('hidden',''); const b=pm.parentElement.querySelector('.lp-btn'); if(b) b.setAttribute('aria-expanded','false'); return; }
  if(modal.classList.contains('open')) closeTeam();
}
function sbbOnNav(){
  if(sbbSkipping){ sbbSkipDone(); return; }
  if(BKX.nav()) return;
  const d=sbbEntryDepth(history.state);
  const raw=location.hash.slice(1);
  const n=raw.split('/')[0]||'home';
  const id=raw.split('/')[1];
  if(d<sbbDepth){
    while(sbbDepth>d){ sbbDepth--; sbbCloseTopUi(); }
    if(sbbDepth>0||sbbDirect) return;
  }
  if(d>sbbDepth){
    /* forward into a layer entry that was closed: reopen a match, step over anything else */
    if(n==='match'&&id&&String(openingId)!==String(id)&&d===sbbDepth+1){ sbbDepth=d; openMatch(id,{reuse:true}); return; }
    sbbGoBack(d-sbbDepth); return;
  }
  if(d>0) return;
  if(n==='match' && id){
    if(openingId===id && modal.classList.contains('open')) return;
    if(modal.classList.contains('open')){ sheetStack.length=0; sbbCloseSheetUi(); }
    openMatch(id,{direct:true});
    return;
  }
  if(modal.classList.contains('open')||document.getElementById('share-preview')||document.querySelector('#x-zoom.open')) sbbDropLayers();
  if(n==='main-content') return;
  const want=n==='calendar'?'results':(document.getElementById('page-'+n)?n:'home');
  if(want!==sbbCurPage()) showPage(want,false);
}
window.addEventListener('popstate',()=>{ if(sbbReady) sbbOnNav(); });
window.addEventListener('hashchange',()=>{ if(sbbReady && !sbbSkipping) sbbOnNav(); });
document.querySelector('.logo').addEventListener('click',e=>{e.preventDefault();showPage('home')});
document.querySelectorAll('.sbb-hit').forEach(a=>a.addEventListener('click',e=>{e.preventDefault(); if(modal && modal.classList.contains('open')){ sbbDropLayers(()=>showPage('home')); return; } showPage('home')}));
(function(){ const v=document.querySelector('.page.visible'); sbbSetHeroTitle(v?v.id.replace('page-',''):'home'); })();
document.getElementById('abroad-open')&&document.getElementById('abroad-open').addEventListener('click',()=>showPage('abroad'));
document.getElementById('abroad-back')&&document.getElementById('abroad-back').addEventListener('click',()=>{ if(history.state&&history.state.sbbFrom==='home') history.back(); else showPage('home'); });
document.getElementById('home-all')&&document.getElementById('home-all').addEventListener('click',()=>showPage('results'));
document.getElementById('abroad-all')&&document.getElementById('abroad-all').addEventListener('click',()=>showPage('abroad'));
document.addEventListener('click',e=>{
  const exp=e.target.closest('#abroad-expand, .ab-expand');
  if(exp){
    e.preventDefault();
    abroadHomeOpen=!abroadHomeOpen;
    paintAbroadHome();
    return;
  }
  if(e.target.closest('.js-abroad-retry')){
    abroadLoadedAt=0; lastAbroadMatches=[];
    loadIsraelisAbroad().then(()=>renderAbroadPage());
  }
});
function bootFromHash(){
  sbbReady=true;
  const raw=location.hash.slice(1);
  const n=raw.split('/')[0]||'home';
  if(history.state&&history.state.sbb){ try{ history.replaceState(sbbHistState(),''); }catch(e){} }
  if(BKX.boot()) return;
  if(n==='match' && raw.split('/')[1]) openMatch(raw.split('/')[1],{direct:true});
  else if(n && n!=='home') showPage(n,false);
}

/* ===== תאריך לפי שעון ישראל ===== */
const TZ='Asia/Jerusalem';
function jerYmd(offsetDays=0){
  return new Intl.DateTimeFormat('en-CA',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(Date.now()+offsetDays*86400000));
}
let _ldn=0;
function kickLoader(sm){
  return '<div class="kick-loader'+(sm?' sm':'')+'" role="status" aria-label="טוען"><div class="b3" aria-hidden="true"><i class="b3-glow"></i><span class="b3-stage"><span class="b3-ball"><span class="b3-roll"><svg class="b3-pat" viewBox="0 0 100 100" aria-hidden="true"><g class="b3-hx"><polygon points="14.8,63.2 7.5,59.9 9.5,69.6 18.8,82.5 26.2,85.7 24.2,76.1"/><polygon points="24.4,18.1 26.4,11.9 19,18.4 9.6,31.2 7.6,37.3 14.9,30.8"/><polygon points="78.2,83.3 70.3,81.6 55.2,86.3 47.8,92.9 55.6,94.7 70.8,89.9"/><polygon points="21.4,47.6 16.8,61.4 26.1,74.3 40,73.4 44.6,59.5 35.3,46.7"/><polygon points="63.8,56.1 48.6,60.9 44,74.7 54.6,83.8 69.8,79 74.4,65.2"/><polygon points="35.3,42.5 44.7,29.8 40.2,18 26.3,18.9 16.9,31.6 21.4,43.4"/><polygon points="70,15 54.9,9.9 44.2,16.7 48.7,28.5 63.9,33.5 74.5,26.8"/><polygon points="91.6,65.2 93.6,59 93.7,43.2 91.7,33.5 89.6,39.7 89.6,55.5"/><polygon points="87.6,39.2 77,30.2 66.3,36.9 66.3,52.8 76.9,61.8 87.5,55.1"/></g><g class="b3-pn"><polygon points="27.2,77.6 29.2,87.3 44.4,92.3 51.8,85.7 41.2,76.7"/><polygon points="41.4,15.2 52,8.4 44.7,5.2 29.5,10 27.4,16.2"/><polygon points="6.9,56.3 14.2,59.6 18.8,45.7 14.3,34 6.9,40.5"/><polygon points="47.6,57.3 62.8,52.5 62.8,36.7 47.7,31.7 38.2,44.4"/><polygon points="73.2,15.5 77.7,27.3 88.3,36.3 90.4,30.1 81,17.3"/><polygon points="88.2,58.5 77.6,65.2 73,79.1 80.8,80.9 90.2,68.1"/></g></svg></span><i class="b3-shade"></i></span></span><i class="b3-shadow"></i><i class="b3-pitch"></i></div></div>';
}
function goalLoaderHtml(){
  return '<div class="goal-loader" role="status" aria-label="טוען משחקים" style="--p:8%">'+
    '<div class="gl-stage">'+
      '<video class="gl-vid gl-bw" src="/goal-load.mp4?v=1" muted loop playsinline autoplay preload="auto"></video>'+
      '<div class="gl-color-mask">'+
        '<video class="gl-vid gl-color" src="/goal-load.mp4?v=1" muted loop playsinline autoplay preload="auto"></video>'+
      '</div>'+
      '<div class="gl-vignette"></div>'+
    '</div>'+
    '<div class="gl-bar"><i></i></div>'+
    '<div class="gl-txt">טוען משחקים…</div>'+
  '</div>';
}
function bindGoalLoader(root){
  const vids=[...((root&&root.querySelectorAll)?root.querySelectorAll('.goal-loader video'):[])];
  if(!vids.length) return;
  const master=vids[0];
  vids.forEach(v=>{ try{ v.play(); }catch(e){} });
  master.ontimeupdate=()=>{
    vids.slice(1).forEach(v=>{
      if(Math.abs((v.currentTime||0)-(master.currentTime||0))>0.15){
        try{ v.currentTime=master.currentTime; }catch(e){}
      }
    });
  };
}
function setGoalProgress(p){
  const el=document.querySelector('.goal-loader');
  if(!el) return;
  p=Math.max(0,Math.min(100,Number(p)||0));
  el.style.setProperty('--p', p+'%');
  const t=el.querySelector('.gl-txt');
  if(t) t.textContent=p>=100?'מוכן':'טוען משחקים… '+Math.round(p)+'%';
}
function showResultsLoader(box){
  if(!box) return;
  box.innerHTML=kickLoader();
}
function dateStr(offsetDays){const [y,m,d]=jerYmd(offsetDays).split('-');return d+'/'+m+'/'+y}
function todayStr(){return dateStr(0)}
function ymdOffset(y,m,d){
  const [ty,tm,td]=jerYmd(0).split('-').map(Number);
  const a=Date.UTC(ty,tm-1,td);
  const b=Date.UTC(y,m-1,d);
  return Math.round((b-a)/86400000);
}
function monthLastDay(y,m){return new Date(y,m,0).getDate()}
(function(){
  const d=new Date();
  document.getElementById('header-date').innerHTML=
    '<div class="hd-day">'+d.toLocaleDateString('he-IL',{weekday:'long',timeZone:TZ})+'</div>'+
    '<div class="hd-full">'+d.toLocaleDateString('he-IL',{day:'numeric',month:'long',year:'numeric',timeZone:TZ})+'</div>';
  const h=document.querySelector('header.site-header');
  if(h) document.documentElement.style.setProperty('--header-h', h.offsetHeight+'px');
})();

/* ===== מנוע רקעים =====
   הרקעים המובנים הם כדורגל מצויר בקוד (מגרש / אצטדיון / לוח טקטיקה) —
   עובדים תמיד, בלי תלות במקור חיצוני.
   כשתאסוף GIF/MP4 אמיתיים של רגעים היסטוריים — הדבק כתובות כאן,
   והם יחליפו את הרקע המצויר אוטומטית:
   ffmpeg -i in.gif -movflags faststart -pix_fmt yuv420p -an -b:v 800k out.mp4 */
/* 🎬 רקעי וידאו — מדריך איסוף (5 דקות):
   1. pexels.com/search/videos/soccer%20stadium — חינם, בלי קרדיט חובה
   2. בכל סרטון: Free Download → 540p או 720p (לא יותר — משקל!)
   3. מעלים את הקבצים לתיקיית האתר ב-Netlify (גוררים לצד index.html)
   4. מדביקים כאן את שמות הקבצים, למשל: 'stadium1.mp4'
   כתובות https מלאות עובדות גם. שמור על 2-4 סרטונים לכל אזור. */
const GIF_LIBRARY={hero:[],content:[],ambient:[]};
const SWAP_EVERY_MS=25000;
const zones=[];
function shuffle(a){a=[...a];for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a}
function isVideo(s){return /\.(mp4|webm)(\?|$)/i.test(s)}
function createFrame(src,onFail){
  let el;
  if(isVideo(src)){el=document.createElement('video');el.muted=true;el.loop=true;el.autoplay=true;el.playsInline=true;el.setAttribute('playsinline','');el.src=src;el.onerror=onFail}
  else{el=document.createElement('img');el.loading='lazy';el.decoding='async';el.alt='';el.src=src;el.onerror=onFail}
  const f=document.createElement('div');f.className='bg-frame';f.appendChild(el);return f;
}
function initZone(z){
  const set=z.dataset.gifs||'ambient';
  const sources=shuffle(GIF_LIBRARY[set]||[]);
  const bg=document.createElement('div');
  bg.className='zone-bg fallback f-'+set;
  z.prepend(bg);
  if(!sources.length)return;
  const st={bg,sources,idx:0,current:null,failed:0};zones.push(st);showNext(st,true);
}
function showNext(st,first=false){
  if(st.failed>=st.sources.length)return;
  const src=st.sources[st.idx%st.sources.length];st.idx++;
  const frame=createFrame(src,()=>{st.failed++;frame.remove();showNext(st)});
  const media=frame.firstChild;
  const reveal=()=>{st.bg.classList.remove('fallback');
    if(st.current){const old=st.current;old.classList.add('fade-out');setTimeout(()=>old.remove(),1400)}
    st.current=frame};
  if(media.tagName==='VIDEO')media.oncanplay=reveal;else media.onload=reveal;
  frame.style.opacity=first?'1':'0';
  st.bg.appendChild(frame);
  requestAnimationFrame(()=>{frame.style.transition='opacity 1.2s';frame.style.opacity='1'});
}
document.addEventListener('visibilitychange',()=>{
  document.querySelectorAll('.zone-bg video').forEach(v=>document.hidden?v.pause():v.play().catch(()=>{}))
});
const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
document.querySelectorAll('.live-zone').forEach(initZone);
if(!reduced)setInterval(()=>zones.forEach(z=>showNext(z)),SWAP_EVERY_MS);

/* ===== שכבת נתונים: 365Scores =====
   שרשרת מסלולים: ישיר → פרוקסי חינמי 1 → פרוקסי חינמי 2 → Worker (אם הוגדר)
   הראשון שמצליח מנצח, והמסלול המנצח נשמר לפעם הבאה. */
const WORKER_URL=''; // אופציונלי: כתובת ה-Worker שלך מ-Cloudflare
const API_BASE='https://webws.365scores.com/web';
const COMMON='appTypeId=5&langId=2&timezoneName=Asia/Jerusalem&userCountryId=6';
const CACHE_KEY='sportbb_games_cache';
const ROUTE_KEY='sportbb_best_route';
const ROUTES=[
  u=>{
    try{ if(new URL(u).hostname==='webws.365scores.com') return '/api/scores?u='+encodeURIComponent(u); }catch(e){}
    return u;
  },
  u=>u,
];
if(WORKER_URL)ROUTES.unshift(u=>WORKER_URL+'?u='+encodeURIComponent(u));
/* נתוני הדגמה — מוצגים רק כשאף מקור לא זמין, ומסומנים בבירור */
const DEMO_GAMES=[
  {id:'d1',competition:'ליגת העל (דמו)',home:{name:'מכבי תל אביב',score:2},away:{name:'הפועל באר שבע',score:1},statusText:'סיום',gameTimeDisplay:'',isLive:false,isDone:true,startTime:null,started:true},
  {id:'d2',competition:'ליגת העל (דמו)',home:{name:'בית"ר ירושלים',score:1},away:{name:'מכבי חיפה',score:1},statusText:'מחצית שנייה',gameTimeDisplay:"67'",isLive:true,isDone:false,startTime:null,started:true},
  {id:'d3',competition:'פרמייר ליג (דמו)',home:{name:'ארסנל',score:null},away:{name:"צ'לסי",score:null},statusText:'22:00',gameTimeDisplay:'',isLive:false,isDone:false,startTime:null,started:false},
];
const gamesById=new Map(); /* מרשם כל המשחקים שנטענו — לפתיחת דף משחק */
function parseOdds(odds){
  if(!odds||!Array.isArray(odds.options)) return null;
  const out={home:null,draw:null,away:null,homeT:0,drawT:0,awayT:0};
  const read=o=>{
    const v=o.rate&&o.rate.decimal;
    if(v==null) return {v:null,t:0};
    const old=o.oldRate&&o.oldRate.decimal;
    let t=0;
    if(old!=null){
      if(v>old+0.005) t=1;
      else if(v<old-0.005) t=-1;
    }
    return {v,t};
  };
  for(const o of odds.options){
    const n=String(o.name||'').toUpperCase();
    const r=read(o);
    if(n==='1'){ out.home=r.v; out.homeT=r.t; }
    else if(n==='X'){ out.draw=r.v; out.drawT=r.t; }
    else if(n==='2'){ out.away=r.v; out.awayT=r.t; }
  }
  if(out.home==null && out.draw==null && out.away==null) return null;
  return out;
}
function oddsArrow(t){
  if(t>0) return '<span class="arr up">▲</span>';
  if(t<0) return '<span class="arr dn">▼</span>';
  return '<span class="arr">–</span>';
}
function oddsPillsHtml(o){
  if(!o) return '';
  const n=v=>v==null?'–':String(v);
  /* v165: שורות המשחקים מציגות את הבית מימין והחוץ משמאל — 1 (בית) מימין, 2 (חוץ) משמאל */
  return '<div class="odds-line" dir="ltr"><span class="odds-tag">יחס</span><span><b>2</b>'+n(o.away)+'</span><span><b>X</b>'+n(o.draw)+'</span><span><b>1</b>'+n(o.home)+'</span></div>';
}
function fmtOdds(o){
  if(!o) return '';
  const n=v=>v==null?'–':String(v);
  return '1 '+n(o.home)+'   X '+n(o.draw)+'   2 '+n(o.away);
}
function tvNames(list){
  return tvList(list).map(t=>t.name).join(' · ');
}
const TV_FAM={sport1:4,sport2:1,sport3:5273,sport4:5272,sport5:3,sport5plus:5,sport5live:2,sport5stars:5549,sport5gold:8867,one:63,one2:5550};
const TV_HE={
  sport1:'ספורט 1',sport2:'ספורט 2',sport3:'ספורט 3',sport4:'ספורט 4',
  sport5:'ספורט 5',sport5plus:'ספורט 5+',sport5live:'ספורט 5 לייב',sport5stars:'ספורט 5 Stars',
  sport5gold:'ספורט 5 Gold',sport5max:'ספורט 5 MAX',sport54k:'ספורט 5 4K',
  one:'ערוץ ONE',one2:'ONE 2'
};
const TV_LOCAL={
  sport1:'/tv/bb1.png?v=165', /* v165: bb1.png תוקן — הכיל לוגו ספורט 4 */
  sport2:'/tv/bb2.png?v=165', /* v165: bb2.png תוקן — הכיל לוגו ספורט 3 */
  sport3:'/tv/bb3.png?v=165', /* v165: bb3.png תוקן — הכיל לוגו ספורט 2 */
  sport4:'/tv/bb4.png?v=25',
  sport5:'/tv/sport5.png?v=176',
  sport5plus:'/tv/sport5plus.png?v=176',
  sport5live:'/tv/sport5live.png?v=176',
  sport5stars:'/tv/sport5stars.png?v=176',
  sport5gold:'/tv/sport5gold.png?v=176',
  sport5max:'/tv/sport5max.png?v=176',
  sport54k:'/tv/sport54k.png?v=176',
  one:'/tv/one.png?v=176',
  one2:'/tv/one2.png?v=176'
};
const TV_BY_ID={
  4:'sport1',
  1:'sport2',
  5273:'sport3',
  5272:'sport4',
  3:'sport5', 5:'sport5plus', 2:'sport5live', 5549:'sport5stars', 8867:'sport5gold',
  63:'one', 5550:'one2'
};
function normTvName(name){
  return String(name||'').toLowerCase()
    .replace(/[״"'׳`]/g,'')
    .replace(/[־–—_-]+/g,' ')
    .replace(/\s+/g,' ')
    .trim();
}
function tvKeyFromName(name){
  const n=normTvName(name);
  if(!n) return null;
  if(/(?:one|וואן)\s*(?:doco|דוקו)/.test(n)) return null;
  if(/(?:^|\s)(?:one|וואן)\s*2(?:\s|$)/.test(n)) return 'one2';
  if(/(?:^|\s)(?:ערוץ\s*)?(?:one|וואן)(?!\s*2)(?:\s|$)/.test(n)) return 'one';
  if(/5\s*sport\s*4k|(?:ספורט|sport)?\s*5\s*4k|4k\s*(?:ספורט|sport)?\s*5/.test(n)) return 'sport54k';
  if(/(?:ספורט|sport)?\s*5\s*(?:plus|פלוס|\+)/.test(n)) return 'sport5plus';
  if(/(?:ספורט|sport)?\s*5\s*(?:live|לייב)/.test(n)) return 'sport5live';
  if(/(?:ספורט|sport)?\s*5\s*(?:stars|סטארס)/.test(n)) return 'sport5stars';
  if(/(?:ספורט|sport)?\s*5\s*(?:gold|גולד)/.test(n)) return 'sport5gold';
  if(/(?:ספורט|sport)?\s*5\s*(?:max|מקס)/.test(n)) return 'sport5max';
  const num=n.match(/(?:ספורט|sport)\s*([1-5])(?!\d)/);
  if(num) return 'sport'+num[1];
  if(/ערוץ\s*הספורט|sport5|ספורט5/.test(n)) return 'sport5';
  return null;
}
function tvKeyFromId(id){
  return TV_BY_ID[Number(id)]||null;
}
function resolveTv(raw){
  if(!raw) return null;
  const name=typeof raw==='string'?raw:(raw.rawName||raw.name||'');
  const id=typeof raw==='object'&&raw?(raw.rawId!=null?raw.rawId:raw.id):null;
  const country=typeof raw==='object'&&raw?raw.countryId:null;
  const kn=tvKeyFromName(name);
  const ki=tvKeyFromId(id);
  // שם עם מספר ערוץ מנצח: ה-CDN של 365scores שם לוגו ספורט 1 על מזהה 5272 (ספורט 4)
  let key=kn||ki||null;
  if(country!=null && Number(country)!==6 && !kn && !ki){
    if(!name) return null;
    return {id:null, name:String(name), key:null, ver:1, rawId:id, rawName:String(name)};
  }
  const display=(key&&TV_HE[key])||name||'';
  if(!display) return null;
  return {id:(key&&TV_FAM[key])||id||null, name:display, key, ver:(typeof raw==='object'&&raw&&raw.imageVersion)||1, rawId:id, rawName:name||display};
}
function tvList(list){
  const out=[];
  const seen=new Set();
  (list||[]).forEach(n=>{
    const t=resolveTv(n);
    if(!t) return;
    const k=t.key||('n:'+t.name);
    if(seen.has(k)) return;
    seen.add(k);
    out.push(t);
  });
  return out;
}
function tvAssetOf(id, name){
  const t=resolveTv({id, name});
  return (t&&t.key&&TV_LOCAL[t.key])||'';
}
function canonicalTvId(id, name){
  const t=resolveTv({id, name});
  return (t&&t.id)||id||null;
}
function tvIdFromName(name){ return canonicalTvId(null, name); }
const TV_ASSET=Object.fromEntries(Object.entries(TV_BY_ID).map(([id,key])=>[id, TV_LOCAL[key]]));
function tvLogo(id,size=96,name){
  return tvAssetOf(id, name);
}
function tvCdn(id, ver){
  if(!id) return '';
  const n=Number(id);
  // לוגואים 1/2/3/4 ב-CDN שגויים (5272 = לוגו ספורט 1). רק קבצים מקומיים.
  if(n===1||n===4||n===5272||n===5273) return '';
  return 'https://imagescache.365scores.com/image/upload/f_png,w_240,h_72,c_limit,q_auto:eco,dpr_2,d_TVNetworks:default.png/v'+(ver||1)+'/TVNetworks/'+id;
}
function tvSrcOf(t){
  if(!t) return '';
  return (t.key&&TV_LOCAL[t.key])||tvAssetOf(t.id, t.name)||'';
}
function applyTv(g, networks, fromId){
  if(!g) return;
  if(fromId!=null && String(fromId)!==String(g.id)) return;
  const tvs=tvList(networks);
  if(!tvs.length) return;
  g.tvs=tvs;
  g.tv=tvs.map(t=>t.name).join(' · ');
  g.hasTV=true;
}
function tvsOf(g){
  if(g&&g.tvs&&g.tvs.length) return tvList(g.tvs);
  if(g&&g.tv) return tvList(String(g.tv).split(/\s*·\s*/));
  return [];
}
function tvHtml(g){
  const list=tvsOf(g);
  if(!list.length) return '';
  return '<div class="tv-row">'+list.map(t=>{
    const src=tvSrcOf(t);
    const name=t.name||t.rawName||'';
    if(!src && !name) return '';
    if(!src) return '<span class="tv-chip">'+esc(name)+'</span>';
    return '<span class="tv-item" data-tv="'+(t.key||'')+'">'+
      '<img class="tv-logo" src="'+src+'" alt="'+esc(name)+'" title="'+esc(name)+'" data-n="'+esc(name)+'" data-key="'+(t.key||'')+'" height="28" loading="lazy" decoding="async" onerror="window.tvImgErr&&window.tvImgErr(this)">'+
      '</span>';
  }).join('')+'</div>';
}
window.tvImgErr=function(img){
  const n=img.dataset.n||'';
  if(!n){ img.remove(); return; }
  img.replaceWith(Object.assign(document.createElement('span'),{className:'tv-chip',textContent:n}));
};
function isStoppedGame(g){ return /מושהה|הופסק|נעצר|נדחה|בוטל|Abandoned|Suspended|Postponed|Cancelled|Canceled/i.test(String((g&&g.statusText)||'')); }
function mapGame(g){
  const home=g.homeCompetitor||{},away=g.awayCompetitor||{};
  const hs=home.score, as=away.score;
  const scoreOk=v=>v!=null && Number(v)>=0;
  const started=!!g.justEnded||g.statusGroup>=3||scoreOk(hs)||scoreOk(as);
  const tvs=tvList(g.tvNetworks);
  const tv=tvs.map(t=>t.name).join(' · ');
  const cid=g.competitionId||null;
  const meta=LEAGUES[cid];
  const m={id:g.id,competition:(meta&&meta.name)||g.competitionDisplayName||'',competitionId:cid,
    home:{name:home.name||'?',score:scoreOk(hs)?Math.round(Number(hs)):null,id:home.id||null,pop:Number(home.popularityRank)||0,cc:home.countryId||null,color:home.color||null,color2:home.awayColor||null},
    away:{name:away.name||'?',score:scoreOk(as)?Math.round(Number(as)):null,id:away.id||null,pop:Number(away.popularityRank)||0,cc:away.countryId||null,color:away.color||null,color2:away.awayColor||null},
    statusText:g.statusText||'',gameTimeDisplay:g.gameTimeDisplay||'',
    gameTime:g.gameTime!=null?Number(g.gameTime):null,
    isLive:g.statusGroup===3,isDone:g.statusGroup===4&&!isStoppedGame(g),isStopped:isStoppedGame(g),startTime:g.startTime||null,started,tv,tvs,
    hasTV:!!(g.hasTVNetworks||tv),
    odds:parseOdds(g.odds),
    lineupText:g.lineupsStatusText||'',
    lineupStatus:g.lineupsStatus||null,
    roundName:g.roundName||'',
    roundNum:g.roundNum||null,
    venue:g.venueName||g.stadiumName||(g.venue&&(g.venue.name||g.venue.stadiumName))||g.fieldName||''
  };
  if(m.id){
    const prev=gamesById.get(String(m.id));
    if(prev){
      if(!m.tv && prev.tv) m.tv=prev.tv;
      if((!m.tvs||!m.tvs.length) && prev.tvs&&prev.tvs.length) m.tvs=prev.tvs;
      if(prev._tvChecked) m._tvChecked=prev._tvChecked;
      if(!m.odds && prev.odds) m.odds=prev.odds;
      if(prev._clk) m._clk=prev._clk;
    }
    const hxS=hxTvStore.get(String(m.id)); /* v161: ערוצי שידור לכרטיסי דף הבית */
    if(hxS){
      if((!m.tvs||!m.tvs.length) && hxS.tvs && hxS.tvs.length){ m.tvs=hxS.tvs; m.tv=hxS.tv; m.hasTV=true; }
      if(!m.odds && hxS.odds) m.odds=hxS.odds;
    }
    if(m.isLive) armClock(m);
    else m._clk=null;
    gamesById.set(String(m.id),m);
  }
  rememberTeam(m.home.id, m.home.name);
  rememberTeam(m.away.id, m.away.name);
  return m;
}
const NT_COMPS=new Set([7016,5421,6071,570]);
const NT_ISRAEL_ONLY=new Set([5421,6071,570]);
function nameIsIsraelNt(n){
  const s=String(n||'').trim();
  return s==='ישראל' || /^israel$/i.test(s) || s.indexOf('נבחרת ישראל')===0 || /^ישראל[\s־-]/.test(s);
}
function rawKeepGame(g){
  if(!NT_ISRAEL_ONLY.has(Number(g&&g.competitionId))) return true;
  const h=g.homeCompetitor||{}, a=g.awayCompetitor||{};
  return nameIsIsraelNt(h.name)||nameIsIsraelNt(a.name);
}
function isIsraelNtGame(g){
  if(!g||!NT_COMPS.has(Number(g.competitionId))) return false;
  return nameIsIsraelNt(g.home&&g.home.name)||nameIsIsraelNt(g.away&&g.away.name);
}
const LEAGUES={
  42:{name:'ליגת העל',group:'il',flag:'🇮🇱',rank:100},
  43:{name:'הליגה הלאומית',group:'il',flag:'🇮🇱',rank:91},
  6285:{name:'אלוף האלופים',group:'il',flag:'🇮🇱',rank:96},
  572:{name:'ליגת האלופות',group:'eu',flag:'🏆',rank:95},
  332:{name:'מוקדמות ליגת האלופות',group:'eu',flag:'🏆',rank:93},
  573:{name:'הליגה האירופית',group:'eu',flag:'🏆',rank:88},
  596:{name:'מוקדמות הליגה האירופית',group:'eu',flag:'🏆',rank:86},
  7685:{name:'קונפרנס ליג',group:'eu',flag:'🏆',rank:82},
  472:{name:'סופר קאפ אירופי',group:'eu',flag:'⭐',rank:84},
  7:{name:'פרמייר ליג',group:'en',flag:'🇬🇧',rank:85},
  10:{name:'מגן הקהילה',group:'en',flag:'🇬🇧',rank:69},
  9:{name:'גביע הליגה האנגלי',group:'en',flag:'🇬🇧',rank:67},
  8:{name:'הגביע האנגלי',group:'en',flag:'🇬🇧',rank:66},
  11:{name:'לה ליגה',group:'es',flag:'🇪🇸',rank:80},
  15:{name:'סופר קאפ ספרד',group:'es',flag:'🇪🇸',rank:68},
  13:{name:'גביע המלך',group:'es',flag:'🇪🇸',rank:61},
  17:{name:'סרייה א׳',group:'it',flag:'🇮🇹',rank:76},
  23:{name:'סופר קאפ איטליה',group:'it',flag:'🇮🇹',rank:67},
  20:{name:'הגביע האיטלקי',group:'it',flag:'🇮🇹',rank:59},
  25:{name:'בונדסליגה',group:'de',flag:'🇩🇪',rank:74},
  32:{name:'סופר קאפ גרמני',group:'de',flag:'🇩🇪',rank:72},
  28:{name:'הגביע הגרמני',group:'de',flag:'🇩🇪',rank:60},
  35:{name:'ליג 1',group:'fr',flag:'🇫🇷',rank:70},
  40:{name:'סופר קאפ צרפת',group:'fr',flag:'🇫🇷',rank:64},
  37:{name:'הגביע הצרפתי',group:'fr',flag:'🇫🇷',rank:55},
  57:{name:'הליגה ההולנדית',group:'nl',flag:'🇳🇱',rank:63},
  73:{name:'הליגה הפורטוגלית',group:'pt',flag:'🇵🇹',rank:62},
  78:{name:'הסופר ליג',group:'tr',flag:'🇹🇷',rank:58},
  98:{name:'הליגה הבלגית',group:'be',flag:'🇧🇪',rank:56},
  61:{name:'הפרמיירשיפ הסקוטית',group:'sc',flag:'🏴󠁧󠁢󠁳󠁣󠁴󠁿',rank:54},
  7016:{name:'ליגת האומות',group:'eu',flag:'🌍',rank:68},
  5421:{name:'מוקדמות המונדיאל',group:'eu',flag:'🌍',rank:66},
  6071:{name:'מוקדמות היורו',group:'eu',flag:'🌍',rank:65},
  570:{name:'ידידות נבחרות',group:'eu',flag:'🌍',rank:64},
  1:{name:'צ׳מפיונשיפ',group:'en',flag:'🇬🇧',rank:52},
  26:{name:'בונדסליגה 2',group:'de',flag:'🇩🇪',rank:50},
  18:{name:'סרייה ב׳',group:'it',flag:'🇮🇹',rank:48},
  8248:{name:'ליגה א׳',group:'il',flag:'🇮🇱',rank:40},
  49:{name:'גביע המדינה',group:'il',flag:'🇮🇱',rank:20},
  546:{name:'גביע הטוטו',group:'il',flag:'🇮🇱',rank:18},
  53:{name:'גביע הטוטו לאומית',group:'il',flag:'🇮🇱',rank:17}
};
const ALLOW=new Set(Object.keys(LEAGUES).map(Number));
const IL_NT=5034;
const FAST_IDS=[42,43,49,546,53,6285,8248,332,572,573,596,7685,472,7,9,8,10,11,13,15,17,20,23,25,28,32,35,40,570,7016,5421,6071];
const CORE_IDS=[42,43,49,546,7,11,17,25,35,8,572,332];
function chunkIds(arr,n){const o=[];for(let i=0;i<arr.length;i+=n)o.push(arr.slice(i,i+n));return o}
function isTopLeague(g){ return ALLOW.has(Number(g.competitionId||g)); }
const teamByName=new Map();
const CLUB_KEY='sportbb_club_ids';
try{JSON.parse(localStorage.getItem(CLUB_KEY)||'[]').forEach(([k,v])=>teamByName.set(k,v))}catch{}
function normClub(s){
  return String(s||'').toLowerCase()
    .replace(/['"״׳`]/g,'')
    .replace(/מועדון הכדורגל|מועדון כדורגל|כדורגל|football club|calcio|cf |fc |afc |sc /gi,'')
    .replace(/\s+/g,' ').trim();
}
function rememberTeam(id,name){
  if(!id||!name)return;
  const n=normClub(name);
  if(!n || n.length<2)return;
  if(!teamByName.has(n)) teamByName.set(n,id);
}
function clubIdOf(name){
  const n=normClub(name);
  if(!n)return null;
  if(teamByName.has(n)) return teamByName.get(n);
  let best=null, bestLen=0;
  for(const [k,id] of teamByName){
    if(k.length<4 || n.length<4) continue;
    if(k.startsWith(n) || n.startsWith(k)){
      const L=Math.min(k.length,n.length);
      if(L>bestLen){ bestLen=L; best=id; }
    }
  }
  return bestLen>=5 ? best : null;
}
async function searchClubId(name){
  const raw=String(name||'');
  let q=raw;
  if(/עד גיל|u-?\d+|נבחרת|under/i.test(raw)){
    const country=raw.replace(/נבחרת|עד גיל \d+|u-?\d+|youth|under-?\d+/gi,'').trim();
    if(country) q='נבחרת '+country;
  }
  const n=normClub(q);
  if(!n || /סה.?כ|total|^-+$/.test(n)) return null;
  const known=clubIdOf(q)||clubIdOf(raw);
  if(known) return known;
  try{
    const data=await fetchJson(API_BASE+'/search/?'+COMMON+'&query='+encodeURIComponent(q), 24*60*60*1000);
    const list=((data&&data.competitors)||[]).filter(c=>c&&c.id);
    const hit=list.find(c=>normClub(c.name)===n)
      || list.find(c=>!/(נשים|נוער|חובב|נערות)/.test(c.name||''))
      || list[0];
    if(hit&&hit.id){
      rememberTeam(hit.id, hit.name);
      rememberTeam(hit.id, raw);
      try{localStorage.setItem(CLUB_KEY, JSON.stringify([...teamByName].slice(-400)))}catch{}
      return hit.id;
    }
  }catch(e){}
  return null;
}
async function resolveCareerLogos(wiki){
  if(!wiki||!wiki.sections)return wiki;
  const need=[];
  for(const sec of wiki.sections){
    for(const r of sec.rows){
      if(r.logo || r.tid) continue;
      const id=clubIdOf(r.club);
      if(id){ r.tid=id; continue; }
      need.push(r);
    }
  }
  const names=[...new Set(need.map(r=>r.club).filter(Boolean))].slice(0,12);
  await Promise.all(names.map(async nm=>{
    const id=await searchClubId(nm);
    if(id) need.filter(r=>r.club===nm).forEach(r=>{ r.tid=id; });
  }));
  return wiki;
}
const TEAM_SHORT={
  'הפועל באר שבע':'הפועל ב״ש','מכבי תל אביב':'מכבי ת״א','הפועל תל אביב':'הפועל ת״א',
  'הפועל ירושלים':'הפועל י-ם','בית"ר ירושלים':'בית״ר י-ם','בית׳ר ירושלים':'בית״ר י-ם',
  'דפורטיבו אה קורוניה':'דפורטיבו קורוניה','דפורטיבו לה קורוניה':'דפורטיבו קורוניה','דפורטיבו לא קורוניה':'דפורטיבו קורוניה',
  'מנצ\'סטר יונייטד':'מנצ׳סטר יונ׳','מנצ\'סטר סיטי':'מנצ׳סטר סיטי',
  'אתלטיקו מדריד':'אתלטיקו','בורוסיה דורטמונד':'דורטמונד',
  'פריס סן ז\'רמן':'PSG','פריז סן ז\'רמן':'PSG','באיירן מינכן':'באיירן',
  'אינטר מילאנו':'אינטר','אולימפיק מרסיי':'מרסיי',
  'ספורטינג ליסבון':'ספורטינג','טוטנהאם הוטספר':'טוטנהאם',
  "סאות'המפטון":'סאותהמפטון',
  'אתלטיק בילבאו':'אתלטיק','אתלטיקו בילבאו':'אתלטיק',
  'ראיו ואיקאנו':'ראיו','ראיו ואייקאנו':'ראיו',
  'בנפיקה ליסבון':'בנפיקה','אסטוריל פראייה':'אסטוריל','אשטוריל':'אסטוריל',
  'הפועל אום אל פחם':'הפועל אום אל-פחם','הפועל מגדל העמק':'הפועל מגדל העמק',
  'מכבי בני אילת':'מכבי בני אילת','הפועל עירוני כרמיאל':'עירוני כרמיאל'
};
function shortName(n,max){
  n=String(n||'').trim();
  if(TEAM_SHORT[n]) return TEAM_SHORT[n];
  if(max && n.length>max){
    const parts=n.split(/\s+/);
    if(parts.length>=3 && parts[0].length<=6) return parts[0]+' '+parts[parts.length-1];
  }
  return n;
}
/* לוגו קבוצה ותמונת שחקן מה-CDN של 365Scores */
function teamLogo(id,size=44){
  return id?'https://imagescache.365scores.com/image/upload/f_png,w_'+size+',h_'+size+',c_limit,q_auto:eco,dpr_2,d_Competitors:default1.png/v3/Competitors/'+id:'';
}
function leagueLogo(id,size=64){
  if(LEAGUE_ASSET[id]) return LEAGUE_ASSET[id];
  return id?'https://imagescache.365scores.com/image/upload/f_png,w_'+size+',h_'+size+',c_limit,q_auto:eco,dpr_2,d_Competitions:default1.png/v3/Competitions/'+id:'';
}
const LEAGUE_ASSET={
  572:'/leagues/ucl.png',
  332:'/leagues/ucl.png'
};
function leagueLogoImg(id){
  if(!id) return '';
  return '<img class="lg-logo" src="'+leagueLogo(id)+'" alt="" width="28" height="28" loading="lazy" decoding="async" onerror="this.remove()">';
}
const NT_CC={'ספרד':'es','spain':'es','גרמניה':'de','germany':'de','אנגליה':'gb-eng','england':'gb-eng','צרפת':'fr','france':'fr','איטליה':'it','italy':'it','פורטוגל':'pt','הולנד':'nl','netherlands':'nl','בלגיה':'be','טורקיה':'tr','ישראל':'il','israel':'il','ארגנטינה':'ar','ברזיל':'br','קרואטיה':'hr','מרוקו':'ma','שווייץ':'ch','אוסטריה':'at','דנמרק':'dk','שוודיה':'se','פולין':'pl','אוקראינה':'ua','יוון':'gr','סקוטלנד':'gb-sct'};
function ntFlag(name){
  const n=String(name||'').toLowerCase();
  if(!/נבחרת|עד גיל|u-?\d+|under|youth|ספרד|אנגליה|גרמניה|צרפת|איטליה|ישראל|spain|england|germany/i.test(n) && !NT_CC[n]) return '';
  for(const [k,cc] of Object.entries(NT_CC)){
    if(n.includes(k)) return 'https://flagcdn.com/w40/'+cc+'.png';
  }
  return '';
}
window.clubLogoErr=function(img){
  const fb=img.getAttribute('data-fallback');
  if(fb && img.dataset.tried!=='1'){ img.dataset.tried='1'; img.referrerPolicy='no-referrer'; img.src=fb; return; }
  const row=img.closest('.career-row');
  img.remove();
  if(row) row.classList.add('no-logo');
};
function athletePhotoAlts(id){
  if(!id)return[];
  const base='https://imagescache.365scores.com/image/upload/';
  return[
    base+'f_png,w_120,h_120,c_limit,q_auto:eco,dpr_2,d_Athletes:default.png/v3/Athletes/'+id,
    base+'f_png,w_76,h_76,c_limit,q_auto:eco,dpr_2,d_Athletes:default.png/Athletes/'+id,
    base+'f_png,w_150,h_150,c_limit,q_auto:eco,d_Athletes:default.png/v1/Athletes/'+id
  ];
}
function athletePhoto(id){const a=athletePhotoAlts(id);return a[0]||''}
/* שרשרת גיבוי לתמונות שחקן: מנסה את כל התבניות, ואז ראשי תיבות */
window.photoErr=function(img){
  const alts=JSON.parse(img.dataset.alts||'[]');
  const step=+(img.dataset.step||0)+1;
  if(step<alts.length){img.dataset.step=step;img.src=alts[step];return}
  const init=img.dataset.init||'?';
  const size=img.dataset.size||'37';
  const d=document.createElement('div');
  d.className='avatar-fallback';
  d.style.cssText='width:'+size+'px;height:'+size+'px;border-radius:50%';
  d.textContent=init;
  img.replaceWith(d);
};
function playerImg(id,name,size){
  const alts=athletePhotoAlts(id);
  const init=esc((name||'').split(' ').map(w=>w[0]||'').join('').slice(0,2)||'?');
  return '<img src="'+(alts[0]||'')+'" data-alts=\''+JSON.stringify(alts)+'\' data-init="'+init+'" data-size="'+size+'" alt="'+esc(name||'')+'" loading="lazy" decoding="async" onerror="photoErr(this)" style="width:'+size+'px;height:'+size+'px;border-radius:50%;object-fit:cover;background:var(--bg-panel)">';
}
function logoImg(id,cls){
  if(!id)return '';
  const big=cls==='tlogo';
  return '<img class="'+cls+'" src="'+teamLogo(id, big?96:44)+'" alt="" width="'+(big?36:28)+'" height="'+(big?36:28)+'" loading="lazy" decoding="async" onerror="this.style.display=\'none\'">';
}
function isIsraeli(c){
  if(typeof c==='object'&&c&&c.competitionId) return (LEAGUES[c.competitionId]||{}).group==='il';
  const id=Number(c);
  if(ALLOW.has(id)) return LEAGUES[id].group==='il';
  return /ליגת העל|גביע המדינה|גביע הטוטו|ישראל|Ligat|Israel/i.test(String(c||''));
}
const jsonCache=new Map();
const jsonInflight=new Map();
async function fetchJson(url, ttlMs){
  ttlMs=ttlMs==null?120000:ttlMs;
  const hit=jsonCache.get(url);
  if(hit && Date.now()-hit.t < hit.ttl) return hit.data;
  if(jsonInflight.has(url)) return jsonInflight.get(url);
  const job=(async()=>{
    let order=[...ROUTES.keys()];
    const best=+localStorage.getItem(ROUTE_KEY);
    if(!isNaN(best)&&best<ROUTES.length)order=[best,...order.filter(i=>i!==best)];
    for(const i of order){
      try{
        const ctrl=new AbortController();
        const heavy=/\/game\/\?/.test(url);
        const list=/\/games\/\?/.test(url);
        const fat=/\/standings\/|\/h2h\//.test(url);
        const ms=heavy?(i===0?8000:10000):list?(i===0?8000:10000):fat?(i===0?5000:7000):(i===0?2200:3500);
        const timer=setTimeout(()=>ctrl.abort(),ms);
        try{
          const res=await fetch(ROUTES[i](url),{headers:{accept:'application/json'},signal:ctrl.signal});
          if(!res.ok)throw new Error('HTTP '+res.status);
          const data=await res.json();
          if(!data||typeof data!=='object')throw new Error('מבנה לא צפוי');
          if(heavy){
            const gm=data.game||((data.games||[])[0]);
            if(!gm||!gm.id) throw new Error('thin-game');
          }
          try{localStorage.setItem(ROUTE_KEY,String(i))}catch{}
          jsonCache.set(url,{data,t:Date.now(),ttl:ttlMs});
          return data;
        }finally{clearTimeout(timer)}
      }catch(err){console.warn('ספורט BB: מסלול '+(i+1)+' נכשל')}
    }
    return hit?hit.data:null;
  })();
  jsonInflight.set(url,job);
  try{return await job}finally{jsonInflight.delete(url)}
}
/* מילון ליגות שמתגלה אוטומטית מהמשחקים: שם ← מזהה */
const compIds=new Map(JSON.parse(localStorage.getItem('sportbb_comp_ids')||'[]'));
function learnCompetitions(games){
  for(const g of games)if(g.competitionId&&g.competition)compIds.set(g.competition,g.competitionId);
  try{localStorage.setItem('sportbb_comp_ids',JSON.stringify([...compIds]))}catch{}
}
/* 365 may also list a previous-day game under today while it is live or just ended. */
const todayCarryGames=new Map();
let todayCarryDay='';
async function fetchGamesRange(fromOff,toOff,ttlMs,mode){
  ttlMs=ttlMs==null?60000:ttlMs;
  mode=mode||'full';
  const step=ttlMs<=10000?8000:Math.max(15000,Math.min(ttlMs,30000));
  const bust='&_='+Math.floor(Date.now()/step);
  const byId=new Map();
  let ok=false;
  const requestedDay=jerYmd(fromOff);
  const ingest=(raw,ids)=>{
    if(!raw||typeof raw!=='object')return;
    const list=Array.isArray(raw.games)?raw.games:(raw.lastUpdateId!=null?[]:null);
    if(!list)return;
    ok=true;
    const trackToday=fromOff===0&&toOff===0&&requestedDay===jerYmd(0);
    if(trackToday){
      if(todayCarryDay!==requestedDay){todayCarryGames.clear();todayCarryDay=requestedDay;}
      const fetched=new Set(ids.map(Number));
      for(const [id,c] of todayCarryGames) if(fetched.has(c)) todayCarryGames.delete(id);
    }
    for(const g of list){
      if(!ALLOW.has(Number(g.competitionId))) continue;
      if(!rawKeepGame(g)) continue;
      const m=mapGame(g);
      byId.set(String(m.id),m);
      if(trackToday&&m.startTime&&dayKey(m.startTime)===jerYmd(-1))
        todayCarryGames.set(String(m.id),Number(g.competitionId));
    }
  };
  const pull=ids=>fetchJson(
    API_BASE+'/games/?'+COMMON+'&competitions='+ids.join(',')+'&startDate='+dateStr(fromOff)+'&endDate='+dateStr(toOff)+'&showOdds=true'+bust,
    ttlMs
  );
  const pullChunks=async ids=>{
    const chunks=chunkIds(ids.filter(id=>ALLOW.has(Number(id))),16);
    for(let i=0;i<chunks.length;i+=4){
      const batch=chunks.slice(i,i+4);
      (await Promise.all(batch.map(c=>pull(c)))).forEach((raw,j)=>ingest(raw,batch[j]));
    }
  };
  if(fromOff===toOff && mode==='fast'){
    await pullChunks([...new Set(FAST_IDS.filter(id=>ALLOW.has(id)))]);
  } else if(fromOff===toOff && mode==='rest'){
    const fastSet=new Set(FAST_IDS);
    const rest=[...ALLOW].filter(id=>!fastSet.has(id));
    if(rest.length) await pullChunks(rest);
  } else if(fromOff===toOff){
    await pullChunks([...new Set([...FAST_IDS, ...ALLOW])]);
  } else {
    await pullChunks([...ALLOW]);
  }
  const games=[...byId.values()];
  learnCompetitions(games);
  games.ok=ok;
  return games;
}
/* משיכת טקסט (ל-RSS של כותרות) דרך אותה שרשרת מסלולים */
async function fetchText(url){
  for(const route of ROUTES){
    try{
      const ctrl=new AbortController();
      const timer=setTimeout(()=>ctrl.abort(),8000);
      try{
        const res=await fetch(route(url),{signal:ctrl.signal});
        if(!res.ok)throw new Error('HTTP '+res.status);
        return await res.text();
      }finally{clearTimeout(timer)}
    }catch(e){}
  }
  return null;
}
/* === sportbb Leumit goals override (OPTIONAL, NOT PART OF v157, needs Pini's separate approval).
   Game 4739139 (10.09.2026, Leumit r5) ended 4-2 (IFA 2-4 away-home, ONE, ynet, Walla, Sport5 table, and 365's own game page);
   365's standings table still counts it as 4-1. Rules fire only on the exact current wrong rows (P13),
   so they switch off by themselves once 365 corrects the table or a further match is played (or after OVR_UNTIL). Goals only; points and positions unchanged. */
const OVR_UNTIL='2026-12-31T23:59:59+02:00';
const STANDING_OVERRIDES=[
  {comp:43,team:578,note:'הפועל ראשון לציון–מ.ס קרית ים הסתיים 4:2',
   when:r=>r.played===13&&r.won===6&&r.drawn===4&&r.lost===3&&r.gf===22&&r.ga===16&&r.points===22,
   set:r=>({ga:r.ga+1})},
  {comp:43,team:71360,note:'הפועל ראשון לציון–מ.ס קרית ים הסתיים 4:2',
   when:r=>r.played===13&&r.won===7&&r.drawn===1&&r.lost===5&&r.gf===33&&r.ga===24&&r.points===22,
   set:r=>({gf:r.gf+1})},
];
function applyStandingOverrides(compId,rows,now){
  if(!Array.isArray(rows)||(now||new Date())>new Date(OVR_UNTIL)) return rows;
  let hit=false;
  for(const o of STANDING_OVERRIDES){
    if(o.comp!==Number(compId)) continue;
    const r=rows.find(x=>Number(x.id)===o.team);
    if(r&&o.when(r)){Object.assign(r,o.set(r),{ovr:o.note});hit=true;}
  }
  if(!hit) return rows;
  const groups={};rows.forEach((r,i)=>{r._i=i;(groups[r.group??0]=groups[r.group??0]||[]).push(r);});
  const out=[];
  for(const g of Object.values(groups)){
    const base=Math.min(...g.map(r=>Number(r.pos)||1e9));
    g.sort((a,b)=>b.points-a.points||(b.gf-b.ga)-(a.gf-a.ga)||b.won-a.won||b.gf-a.gf||a._i-b._i)
     .forEach((r,i)=>{if(base<1e9) r.pos=base+i;});
    out.push(...g);
  }
  out.forEach(r=>delete r._i);
  return out;
}
/* v193: group names and the competition's own zones, kept beside the rows */
const sbbTableInfo=new Map();
const sbbTableFailed=new Set();
async function fetchStandings(compId, live){
  const url=API_BASE+'/standings/?'+COMMON+'&competitions='+compId+'&live='+(live===false?'false':'true');
  const data=await fetchJson(url);
  if(data) sbbTableFailed.delete(Number(compId)); else sbbTableFailed.add(Number(compId));
  const st0=data&&data.standings&&data.standings[0];
  const rows=st0&&st0.rows;
  if(!Array.isArray(rows))return null;
  sbbTableInfo.set(Number(compId),{
    groups:new Map((st0.groups||[]).filter(x=>x&&x.num!=null).map(x=>[Number(x.num),String(x.name||'').trim()])),
    dests:new Map((st0.destinations||[]).filter(x=>x&&x.num!=null&&x.name).map(x=>[Number(x.num),{name:String(x.name).trim(),type:Number(x.type)||0}])),
    groupOf:new Map(rows.filter(r=>r&&r.competitor&&r.groupNum!=null).map(r=>[String(r.competitor.id),Number(r.groupNum)]))
  });
  // 365 sometimes lists a points deduction (standings[0].pointsDeductions) without applying it to row.points
  // (e.g. Marseille, Ligue 1, -1 on 17/12/2026). Apply it only when the row still equals 3W+D.
  const dedBy={};
  for(const d of (Array.isArray(st0.pointsDeductions)?st0.pointsDeductions:[])){ if(d&&d.competitorId!=null) dedBy[d.competitorId]=(dedBy[d.competitorId]||0)+(Number(d.points)||0); }
  const adjPts=r=>{ const pts=r.points??0; const id=r.competitor&&r.competitor.id; const dd=id!=null?dedBy[id]:undefined;
    if(!dd) return pts; const earned=3*(r.gamesWon??r.won??0)+(r.gamesEven??r.drawn??0);
    return pts===earned ? pts+dd : pts; };
  const mapped=rows.map(r=>{
    const id=(r.competitor&&r.competitor.id)||null;
    const name=(r.competitor&&r.competitor.name)||'?';
    rememberTeam(id,name);
    return {
    pos:r.position??'',name,id,
    played:r.gamePlayed??r.played??0,won:r.gamesWon??r.won??0,
    drawn:r.gamesEven??r.drawn??0,lost:r.gamesLost??r.lost??0,
    gf:r.for??r.goalsFor??0,ga:r.against??r.goalsAgainst??0,points:adjPts(r),
    form:Array.isArray(r.recentForm)?r.recentForm.slice(0,5):[],
    dest:r.destinationNum??null,
    next:oppOf(r.nextMatch,id),
    grp:r.groupNum??null
  }});
  // 365 data fix (18/12/2026): Liga Alef South — duplicate game 4921469 ("הפועל שדרות" 0–3 Ashdod, same as 4848254 "מ.כ שדרות" 0–3)
  // was counted twice for Maccabi Ironi Ashdod (id 27705): 16 games / 25 pts instead of 15 / 22. Apply only while 365 still shows exactly that.
  if(Number(compId)===8248){
    const a=mapped.find(x=>Number(x.id)===27705);
    if(a&&a.played===16&&a.won===6&&a.drawn===7&&a.lost===3&&a.gf===28&&a.ga===15&&Number(a.points)===25){
      a.played=15;a.won=5;a.gf=25;a.points=22;
      const idx=mapped.map((x,i)=>i).filter(i=>mapped[i].grp===a.grp);
      const sub=idx.map(i=>mapped[i]).sort((p,q)=>(q.points-p.points)||(((q.gf-q.ga)-(p.gf-p.ga)))||(q.gf-p.gf));
      sub.forEach((x,k)=>{x.pos=k+1});
      idx.forEach((i,k)=>{mapped[i]=sub[k]});
    }
  }
  return applyStandingOverrides(compId, mapped.map(({grp,...x})=>x));
}
function oppOf(m,tid){
  if(!m) return null;
  const h=m.homeCompetitor||{}, a=m.awayCompetitor||{};
  if(!h.name&&!a.name) return null;
  let opp=a;
  if(String(h.id)===String(tid)) opp=a;
  else if(String(a.id)===String(tid)) opp=h;
  else opp=a.name?a:h;
  if(!opp||!opp.name) return null;
  return {id:opp.id||null,name:opp.name,t:m.startTime||''};
}
function formDotsHtml(form){
  const arr=Array.isArray(form)?form.slice(0,5):[];
  if(!arr.length) return '';
  const map={1:['w','ניצחון'],2:['d','תיקו'],0:['l','הפסד']};
  return '<span class="br-form" aria-hidden="true">'+arr.map(n=>{
    const m=map[Number(n)]||['u',''];
    return '<i class="fd '+m[0]+'"></i>';
  }).join('')+'</span>';
}
function zoneInfo(meta,dest,pos,total){
  const d=Number(dest);
  if(!d) return null;
  const il=meta&&meta.group==='il';
  if(il&&d===1) return {cls:'z1',label:'פלייאוף עליון'};
  if(il&&d===2) return {cls:'z2',label:'פלייאוף תחתון'};
  if(d===1) return {cls:'z1',label:'צמרת'};
  if(d===2) return {cls:'z2',label:'אירופה'};
  if(d===3 && pos<=Math.ceil(total*0.45)) return {cls:'z3',label:'קונפרנס'};
  if(d===3||d===4) return {cls:'zrel',label:'ירידה'};
  return null;
}
/* v161: footnotes only — points in the table are unchanged.
   Official IFA decision page for the Tiberias −9 was not found; cite press reports of the court. */
const POINTS_DEDUCTIONS=[
  {comp:42, team:606, points:-9, name:'עירוני טבריה',
    text:'עירוני טבריה: הופחתו 9 נק׳ בהחלטת בית הדין המשמעתי של ההתאחדות (6 בפרשת החוזים הכפולים, 3 בפרשת העירויים שאושרו ב-22.11.2026). הנקודות בטבלה כבר כוללות את ההפחתה.',
    sourceLabel:'ספורט 5 — דיווח על פסק הדין, לא העמוד הרשמי באתר ההתאחדות',
    url:'https://www.sport5.co.il/articles.aspx?FolderID=64&docID=568591'}
];
function matchFixStyle(){
  if(document.getElementById('sportbb-match-fix-v161')) return;
  try{
    const st=document.createElement('style');
    st.id='sportbb-match-fix-v161';
    st.textContent=
      '.board-fn{margin:8px 4px 4px;padding:10px 12px;font-size:.72rem;line-height:1.5;color:var(--text-dim,#A7B2C2);background:var(--inset,#0C1118);border-radius:12px}'+'#page-stats .board-fn,#standings-box .board-fn{margin-bottom:96px}'+
      '.board-fn a{color:inherit;text-decoration:underline}'+
      '.board-fn b{color:var(--text,#F4F6F8);font-weight:700}';
    document.head.appendChild(st);
  }catch(e){}
}
function deductFootnoteHtml(cid, rows){
  const list=POINTS_DEDUCTIONS.filter(d=>d.comp===Number(cid));
  if(!list.length) return '';
  const present=new Set((rows||[]).map(r=>Number(r.id)));
  const bits=list.filter(d=>!d.team||present.has(Number(d.team))).map(d=>{
    const src=d.url
      ? ' <a href="'+esc(d.url)+'" target="_blank" rel="noopener noreferrer">'+esc(d.sourceLabel||d.url)+'</a>'
      : (d.sourceLabel?' '+esc(d.sourceLabel):'');
    return '<div>'+esc(d.text)+src+'</div>';
  });
  return bits.length?'<div class="board-fn">'+bits.join('')+'</div>':'';
}
function sbbZoneInfo(info,meta,dest,pos,total){
  const d=info&&dest!=null?info.dests.get(Number(dest)):null;
  if(!d) return zoneInfo(meta,dest,pos,total);
  let label=d.name.replace(/^(\d{4})\s+(.+)$/,'$2 $1');
  label=label.replace(/^UEFA Euro\s*(\d{4})?$/i,(m,y)=>'יורו'+(y?' '+y:''));
  let cls={1:'z1',2:'z1',4:'z2',6:'z2',7:'z2',8:'z1',10:'z4',9:'z2',11:'z3',3:'zrel',5:'zdown',0:'z3'}[d.type];
  if(/פלייאוף עליון/.test(label)) cls='z1';
  if(/^פלייאוף תחתון/.test(label)) cls='z2';
  if(!cls){ const f=zoneInfo(meta,dest,pos,total); cls=f?f.cls:'z3'; }
  return {cls,label};
}
function sbbGroupName(cid,name,num){
  const he=['א׳','ב׳','ג׳','ד׳','ה׳','ו׳','ז׳','ח׳','ט׳','י׳','י״א','י״ב'];
  const m=/^Group\s+([A-L])$/i.exec(name||'');
  if(m) return 'בית '+he[m[1].toUpperCase().charCodeAt(0)-65];
  if(!name) return 'בית '+num;
  if(Number(cid)===8248&&LEAGUES[8248]) return LEAGUES[8248].name+' '+name;
  return name;
}
/* splits a table into its groups; the group of a highlighted team comes first */
function sbbTableGroups(rows,info,cid,hi){
  if(!info||info.groupOf.size===0) return [{title:'',rows}];
  const by=new Map();
  rows.forEach(r=>{ const k=info.groupOf.get(String(r.id))||0; if(!by.has(k)) by.set(k,[]); by.get(k).push(r); });
  const keys=[...by.keys()].filter(k=>k).sort((a,b)=>a-b);
  if(keys.length<2) return [{title:'',rows}];
  const out=keys.map(k=>({title:sbbGroupName(cid,info.groups.get(k),k),rows:by.get(k)}));
  if(by.has(0)) out.push({title:'ללא בית',rows:by.get(0)});
  if(hi&&hi.size){ const hot=gr=>gr.rows.some(r=>hi.has(String(r.id)))?0:1; out.sort((a,b)=>hot(a)-hot(b)); }
  return out;
}
/* v193: a competition is listed when 365 reports it has a table (hasStandings).
   The stored lists below only order and group; an unknown flag falls back to its shape, then to the last known answer. */
const SBB_TABLES_KEY='sbb_tables_have';
const SBB_MAJOR=new Set([7,11,17,25,35]);
const SBB_ORDER=[42,43,8248,546,53,7,11,17,25,35];
const sbbTables=(function(){
  const no=[6285,332,596,472,10,9,8,15,13,23,20,32,28,40,37,570,49]; /* last known state, used only until 365 answers */
  const m={}; const nat=new Set([7016,6071,5421,570]);
  Object.keys(LEAGUES).forEach(id=>{ m[id]=no.includes(Number(id))?0:1; });
  try{ const c=JSON.parse(localStorage.getItem(SBB_TABLES_KEY)||'null'); if(c&&c.m){ Object.assign(m,c.m); (c.nat||[]).forEach(i=>nat.add(Number(i))); } }catch(e){}
  return {m,nat,at:0,job:null};
})();
function sbbHasTable(id){
  id=Number(id); if(id in sbbTables.m) return !!sbbTables.m[id];
  const n=(LEAGUES[id]||{}).name||'';
  return !/סופר קאפ|מגן הקהילה|אלוף האלופים|ידידות/.test(n);
}
function sbbSaveTables(){ try{ localStorage.setItem(SBB_TABLES_KEY,JSON.stringify({m:sbbTables.m,nat:[...sbbTables.nat]})); }catch(e){} }
function sbbRepaintPick(){
  document.querySelectorAll('.lp-menu[data-cid]').forEach(m=>{ const h=sbbPickItems(Number(m.dataset.cid)); if(m._h!==h){ m._h=h; m.innerHTML=h; } });
}
function sbbMarkTable(id,has){ if(!LEAGUES[id]||!!sbbTables.m[id]===has&&id in sbbTables.m) return; sbbTables.m[id]=has?1:0; sbbSaveTables(); }
function sbbCheckTables(){
  if(sbbTables.job||Date.now()-sbbTables.at<30*60*1000) return sbbTables.job;
  sbbTables.job=Promise.all(chunkIds(Object.keys(LEAGUES),50).map(ch=>fetchJson(API_BASE+'/competitions/?'+COMMON+'&competitions='+ch.join(','),30*60*1000).catch(()=>null))).then(res=>{
    let any=false;
    res.forEach(d=>((d&&d.competitions)||[]).forEach(c=>{
      if(!c||!LEAGUES[c.id]||typeof c.hasStandings!=='boolean') return;
      any=true; sbbTables.m[c.id]=c.hasStandings?1:0;
      if(c.competitorsType===2) sbbTables.nat.add(Number(c.id));
    }));
    if(any){ sbbTables.at=Date.now(); sbbSaveTables(); sbbRepaintPick(); }
  }).catch(()=>{}).finally(()=>{ sbbTables.job=null; });
  return sbbTables.job;
}
function sbbPickGroups(){
  const G={'ישראל':[],'ליגות בכירות':[],'מפעלים אירופיים':[],'עוד ליגות באירופה':[],'נבחרות':[],'מפעלים נוספים':[]};
  const pos=id=>{ const i=SBB_ORDER.indexOf(id); return i<0?99:i; };
  Object.keys(LEAGUES).map(Number).filter(sbbHasTable).sort((a,b)=>pos(a)-pos(b)||(LEAGUES[b].rank||0)-(LEAGUES[a].rank||0)).forEach(id=>{
    const g=LEAGUES[id].group;
    G[g==='il'?'ישראל':sbbTables.nat.has(id)?'נבחרות':SBB_MAJOR.has(id)?'ליגות בכירות':g==='eu'?'מפעלים אירופיים':g?'עוד ליגות באירופה':'מפעלים נוספים'].push(id);
  });
  return Object.entries(G).filter(x=>x[1].length);
}
function sbbPickMark(id){
  const flag=(LEAGUES[id]&&LEAGUES[id].flag)||'';
  return '<span class="lg-mark">'+leagueLogoImg(id)+(flag?'<span class="lg-flag">'+flag+'</span>':'')+'</span>';
}
function sbbPickItems(cid){
  return sbbPickGroups().map(([t,ids])=>'<div class="lp-group" role="group" aria-label="'+t+'"><div class="lp-group-t" aria-hidden="true">'+t+'</div>'+
    ids.map(id=>'<button type="button" class="lp-item'+(id===Number(cid)?' on':'')+'" data-league="'+id+'" role="option" aria-selected="'+(id===Number(cid))+'">'+sbbPickMark(id)+'<span>'+esc(LEAGUES[id].name)+'</span></button>').join('')+'</div>').join('');
}
function sbbLeaguePickHtml(cid,sub){
  const cur=LEAGUES[cid]||{name:'בחירת ליגה'};
  const mark=sbbPickMark;
  return '<div class="league-pick">'+
    '<button type="button" class="lp-btn" aria-expanded="false" aria-haspopup="listbox">'+
      (LEAGUES[cid]?mark(cid):'')+'<span class="lp-cur"><b>'+esc(cur.name)+'</b>'+(sub?'<small>'+esc(sub)+'</small>':'')+'</span><i class="lp-chev" aria-hidden="true"></i></button>'+
    '<div class="lp-menu" role="listbox" aria-label="בחירת ליגה" data-cid="'+esc(String(cid))+'" hidden>'+sbbPickItems(cid)+
    '</div></div>';
}
function standingsBoardHtml(rows,opts){
  opts=opts||{};
  const meta=opts.meta||{name:'ליגה',group:''};
  const cid=opts.cid||'';
  const hi=opts.highlightIds||new Set();
  const mode=opts.mode||'cards';
  const total=rows.length;
  const zones=[];
  const seen=new Set();
  const info=sbbTableInfo.get(Number(cid));
  const grps=sbbTableGroups(rows,info,cid,hi);
  const gHead=gr=>gr.title?'<div class="board-grp">'+esc(gr.title)+'</div>':'';
  const cardRow=(r,i,all)=>{
    const pos=Number(r.pos||i+1);
    const z=sbbZoneInfo(info,meta,r.dest,pos,all.length);
    if(z&&!seen.has(z.label)){ seen.add(z.label); zones.push(z); }
    const gd=(r.gf||0)-(r.ga||0);
    const id=String(r.id||'');
    const hot=id&&hi.has(id);
    const when=r.next&&r.next.t?new Date(r.next.t).toLocaleDateString('he-IL',{day:'numeric',month:'short',timeZone:TZ}):'';
    const next=r.next?'<div class="br-next"><span>הבא</span><button type="button" class="team-open" data-tid="'+(r.next.id||'')+'" data-tname="'+esc(r.next.name)+'">'+logoImg(r.next.id,'tlogo')+'<b>'+esc(shortName(r.next.name,18))+'</b></button>'+(when?'<em>'+esc(when)+'</em>':'')+'</div>':'';
    return '<article class="br'+(z?' '+z.cls:'')+(pos<=3?' rank'+pos:'')+(hot?' hi open':'')+'">'+
      '<div class="br-main">'+
        '<button type="button" class="br-hit" aria-expanded="'+(hot?'true':'false')+'" aria-label="פירוט '+esc(r.name)+'"></button>'+
        '<span class="br-pos">'+(r.pos||i+1)+'</span>'+
        '<button type="button" class="br-club team-open" data-tid="'+(r.id||'')+'" data-tname="'+esc(r.name)+'">'+
          '<span class="br-id">'+logoImg(r.id,'tlogo')+'<span class="nm">'+esc(r.name)+'</span></span>'+
        '</button>'+
        formDotsHtml(r.form)+
        '<span class="br-gd'+(gd>0?' up':gd<0?' dn':'')+'">'+(gd>0?'+':'')+gd+'</span>'+
        '<b class="br-pts">'+(r.points||0)+'</b>'+
      '</div>'+
      '<div class="br-more">'+
        '<div class="br-stats">'+
          '<div><b>'+(r.played||0)+'</b><span>משחקים</span></div>'+
          '<div><b>'+(r.won||0)+'</b><span>נצחונות</span></div>'+
          '<div><b>'+(r.drawn||0)+'</b><span>תיקו</span></div>'+
          '<div><b>'+(r.lost||0)+'</b><span>הפסדים</span></div>'+
        '</div>'+
        '<div class="br-goals"><span>שערים</span><b dir="ltr">'+(r.gf||0)+' : '+(r.ga||0)+'</b></div>'+
        next+
      '</div></article>';
  };
  grps.forEach(gr=>gr.rows.forEach((r,i)=>{ const z=sbbZoneInfo(info,meta,r.dest,Number(r.pos||i+1),gr.rows.length); if(z&&!seen.has(z.label)){ seen.add(z.label); zones.push(z); } }));
  const numRow=(r,i,all)=>{
    const gd=(r.gf||0)-(r.ga||0);
    const pos=Number(r.pos||i+1);
    const z=sbbZoneInfo(info,meta,r.dest,pos,all.length);
    const id=String(r.id||'');
    const hot=id&&hi.has(id);
    return '<div class="num-row'+(z?' '+z.cls:'')+(hot?' hi':'')+(pos<=3?' rank'+pos:'')+'">'+
      '<span class="br-pos">'+(r.pos||i+1)+'</span>'+
      '<button type="button" class="stand-team team-open" data-tid="'+(r.id||'')+'" data-tname="'+esc(r.name)+'">'+logoImg(r.id,'tlogo')+'<span class="st-name">'+esc(r.name)+'</span></button>'+
      '<span>'+(r.played||0)+'</span>'+
      '<span>'+(r.won||0)+'</span><span>'+(r.drawn||0)+'</span><span>'+(r.lost||0)+'</span>'+
      '<span class="'+(gd>0?'up':gd<0?'dn':'')+'">'+(gd>0?'+':'')+gd+'</span>'+
      '<b class="c-pts">'+(r.points||0)+'</b></div>';
  };
  const nh='<div class="num-head"><span>#</span><span>קבוצה</span><span>מש׳</span><span>נ</span><span>ת</span><span>ה</span><span>הפרש</span><span>נק׳</span></div>';
  const nums=grps.map(gr=>gHead(gr)+nh+gr.rows.map(numRow).join('')).join('');
  const ord={z1:0,z4:1,z2:2,z3:3,zdown:4,zrel:5};
  if(info&&info.dests.size) zones.sort((a,b)=>ord[a.cls]-ord[b.cls]);
  const legend=zones.length?'<div class="board-legend">'+zones.map(z=>'<span class="lg '+z.cls+'">'+esc(z.label)+'</span>').join('')+'</div>':'';
  const cardsHead='<div class="br-head" aria-hidden="true"><span class="bh-gd">הפרש</span><span class="bh-pts">נק׳</span></div>';
  return '<section class="board'+(opts.picker===false?'':' has-pick')+'" data-mode="'+mode+'">'+
    '<div class="board-top">'+
      (opts.picker===false?'<div class="board-name">'+leagueLogoImg(cid)+'<div><b>'+esc(meta.name)+'</b><small>'+total+' קבוצות</small></div></div>':sbbLeaguePickHtml(Number(cid),total+' קבוצות'))+
      '<div class="board-modes" role="tablist">'+
        '<button type="button" data-tmode="cards"'+(mode==='cards'?' class="on"':'')+'>לוח</button>'+
        '<button type="button" data-tmode="full"'+(mode==='full'?' class="on"':'')+'>מספרים</button>'+
      '</div></div>'+
    legend+
    '<div class="board-cards">'+grps.map(gr=>gHead(gr)+cardsHead+gr.rows.map(cardRow).join('')).join('')+'</div>'+
    '<div class="num-list">'+
      nums+'</div>'+
      (matchFixStyle(), deductFootnoteHtml(cid, rows))+'</section>';
}
function tableMode(){
  try{return localStorage.getItem('sportbb_tmode')==='full'?'full':'cards'}catch(e){return 'cards'}
}
document.addEventListener('click',e=>{
  const lpItem=e.target.closest('.lp-item');
  if(lpItem){
    e.preventDefault();
    loadStats(+lpItem.dataset.league);
    return;
  }
  const lpBtn=e.target.closest('.lp-btn');
  if(lpBtn){
    e.preventDefault();
    const menu=lpBtn.parentElement.querySelector('.lp-menu');
    const willOpen=menu.hasAttribute('hidden');
    menu.toggleAttribute('hidden', !willOpen);
    lpBtn.setAttribute('aria-expanded', willOpen?'true':'false');
    return;
  }
  document.querySelectorAll('.lp-menu').forEach(m=>{
    if(!m.hasAttribute('hidden')){
      m.setAttribute('hidden','');
      const b=m.parentElement&&m.parentElement.querySelector('.lp-btn');
      if(b) b.setAttribute('aria-expanded','false');
    }
  });
  const modeBtn=e.target.closest('[data-tmode]');
  if(modeBtn){
    const board=modeBtn.closest('.board');
    if(!board) return;
    const mode=modeBtn.dataset.tmode==='full'?'full':'cards';
    board.dataset.mode=mode;
    board.querySelectorAll('[data-tmode]').forEach(b=>b.classList.toggle('on', b===modeBtn));
    try{localStorage.setItem('sportbb_tmode', mode)}catch(err){}
    return;
  }
  const hit=e.target.closest('.br-hit');
  if(!hit || e.target.closest('.team-open')) return;
  const br=hit.closest('.br');
  if(!br) return;
  br.classList.toggle('open');
  hit.setAttribute('aria-expanded', br.classList.contains('open')?'true':'false');
});
document.addEventListener('change',e=>{
  const sel=e.target.closest('[data-league-pick]');
  if(!sel) return;
  loadStats(+sel.value);
});
async function fetchTodayGames(ttlMs){
  ttlMs=ttlMs==null?((lastTodayGames||[]).some(g=>g.isLive)?8000:20000):ttlMs;
  const games=await fetchGamesRange(0,0,ttlMs,'fast');
  if(games&&(games.length||games.ok)){
    const payload={games,fetchedAt:Date.now(),source:'live'};
    if(games.length){
      try{localStorage.setItem(CACHE_KEY,JSON.stringify(payload))}catch{}
    }
    fetchGamesRange(0,0,45000,'rest').then(full=>{
      if(!full||!full.length) return;
      const byId=new Map((lastTodayGames||[]).map(g=>[String(g.id),g]));
      full.forEach(g=>byId.set(String(g.id),g));
      lastTodayGames=[...byId.values()];
      if(!calGames) calGames=[];
      lastTodayGames.forEach(g=>calGames.find(x=>String(x.id)===String(g.id))?0:calGames.push(g));
      try{localStorage.setItem(CACHE_KEY,JSON.stringify({games:lastTodayGames,fetchedAt:Date.now(),source:'live'}))}catch{}
      featuredGame=pickFeatured(lastTodayGames);
      renderFeaturedBanner();
      applyHomeFilter();
      if(document.getElementById('page-results').classList.contains('visible')) renderResults();
    });
    return payload;
  }
  try{
    const c=JSON.parse(localStorage.getItem(CACHE_KEY));
    const today=(c&&c.games||[]).filter(g=>g&&g.startTime&&dayKey(g.startTime)===dayKey(Date.now()));
    if(today.length) return {...c, games:today, source:'cache'};
  }catch{}
  return{games:[],fetchedAt:0,source:'down'};
}
function groupByCompetition(games){
  const m=new Map();
  for(const g of games){if(!m.has(g.competition))m.set(g.competition,[]);m.get(g.competition).push(g)}
  return[...m.entries()].map(([name,list])=>({name,games:list,israeli:isIsraeli(name)||(list[0]&&isIsraeli(list[0]))}))
    .sort((a,b)=>(b.israeli-a.israeli)||(compWeight(b.games[0]&&b.games[0].competitionId)-compWeight(a.games[0]&&a.games[0].competitionId))||(b.games.some(x=>x.isLive)-a.games.some(x=>x.isLive)));
}
/* משקל פופולריות: מפעל + מועדוני ענק */
function compWeight(nameOrId){
  const id=Number(nameOrId);
  if(ALLOW.has(id)) return LEAGUES[id].rank;
  const name=String(nameOrId||'');
  for(const [k,v] of Object.entries(LEAGUES)){ if(v.name===name) return v.rank; }
  if(/ליגת האלופות|Champions/i.test(name))return 95;
  if(/ליגת העל|גביע המדינה|גביע הטוטו/.test(name))return 100;
  if(/פרמייר ליג|Premier/i.test(name))return 80;
  return 10;
}
const BIG_CLUBS=/ריאל מדריד|ברצלונה|מנצ'סטר|ליברפול|ארסנל|צ'לסי|טוטנהאם|באיירן|יובנטוס|מילאן|אינטר|פ\.ס\.ז|פאריס|מכבי תל אביב|מכבי חיפה|הפועל באר שבע|בית"ר ירושלים|הפועל תל אביב|הפועל חיפה|מכבי נתניה|בני סכנין|Real Madrid|Barcelona|Manchester|Liverpool|Arsenal|Chelsea|Bayern|Juventus|Milan|Inter|PSG/i;
function clubHeat(name){
  const n=String(name||'');
  if(/מכבי תל אביב|מכבי חיפה|הפועל באר שבע|בית"?ר ירושלים|הפועל תל אביב/.test(n)) return 640;
  if(/דורטמונד|ברצלונה|ריאל מדריד|אתלטיקו|באיירן|ליברפול|מנצ'סטר סיטי|מנצ'סטר יונייטד|ארסנל|צ'לסי|טוטנהאם|יובנטוס|נפולי|פאריס|ליון|אייאקס|איינדהובן|פ\.ס\.ו|ספורטינג|בנפיקה|לייפציג|לברקוזן|מארסיי|מרסיי/.test(n)) return 520;
  if(/מילאן|אינטר |פורטו(?!ג)|סביליה|ולנסיה|אתלטיק|רומא|לאציו|אטאלנטה/.test(n)) return 360;
  return 0;
}
function gamePopularity(g){
  const cid=Number(g.competitionId);
  let s=0;
  const TIER={
    42:1400, 572:1100, 332:980, 7:900, 11:860, 17:850, 25:840, 35:820,
    573:780, 596:700, 7685:720, 472:740,
    10:520, 8:480, 9:460, 15:500, 13:440, 23:500, 20:430, 32:500, 28:430, 40:500, 37:420,
    57:340, 73:330, 78:90, 98:90, 61:80,
    49:240, 546:160, 53:140, 43:260, 8248:40, 6285:0
  };
  s += TIER[cid] != null ? TIER[cid] : Math.min((LEAGUES[cid]&&LEAGUES[cid].rank)||8, 40);
  const hn=g.home&&g.home.name||'', an=g.away&&g.away.name||'';
  const names=hn+' '+an;
  const hb=clubHeat(hn), ab=clubHeat(an);
  s += hb+ab;
  if(hb>=520 && ab>=520) s+=180;
  if(BIG_CLUBS.test(names) && hb+ab<200) s+=180;
  if(g.isLive) s += (cid===42||cid===7||cid===11||cid===17||cid===25||cid===35||cid===572||cid===332)?220:40;
  else if(!g.isDone&&g.startTime){
    const hrs=(new Date(g.startTime)-Date.now())/36e5;
    if((cid===42||hb+ab>=520) && hrs>=-1 && hrs<16) s+=80;
    else if(hrs>=0&&hrs<3 && cid!==8248) s+=36;
  }
  if(g.isDone) s-=420;
  const rname=String(g.roundName||'')+' '+String(g.roundNum||'');
  if(cid===49||cid===546||cid===53){
    if(/סיבוב|מוקדמות|32|64|1\/16|1\/32|שמינית|שמיניות|ראשון|שני/i.test(rname) || (Number(g.roundNum)>0 && Number(g.roundNum)<=3)) s-=280;
  }
  if(isIsraelNtGame(g)){
    s+=2600;
    if(g.isLive) s+=600;
    else if(!g.isDone) s+=400;
  }
  if(g.tv||(g.tvs&&g.tvs.length)) s+=12;
  return s;
}
function fanInterest(g){
  let s=gamePopularity(g);
  const cid=Number(g.competitionId);
  const hn=g.home&&g.home.name||'', an=g.away&&g.away.name||'';
  const names=hn+' '+an;
  if(/מכבי תל אביב/.test(names)&&/הפועל תל אביב/.test(names)) s+=980;
  else if(/מכבי חיפה/.test(names)&&/הפועל חיפה/.test(names)) s+=760;
  else if(/מכבי תל אביב|מכבי חיפה|הפועל באר שבע/.test(hn)&&/מכבי תל אביב|מכבי חיפה|הפועל באר שבע|בית"?ר/.test(an)) s+=380;
  if((cid===572||cid===573||cid===332||cid===596)&&/מכבי|הפועל|בית"?ר/.test(names)) s+=560;
  const tv=[g.tv].concat(g.tvs||[]).map(t=>typeof t==='string'?t:(t&&(t.name||t.channel||''))||'').join(' ');
  if(/ספורט|וואן|one|ערוץ/i.test(tv)) s+=180;
  if(g.startTime&&!g.isDone){
    const h=Number(new Date(g.startTime).toLocaleString('en-GB',{hour:'2-digit',hourCycle:'h23',timeZone:TZ}));
    if(h>=19&&h<=23) s+=260;
    else if(h>=16&&h<19) s+=90;
    else if(h<8) s-=220;
  }
  if(g.isLive&&(cid===42||isIsraelNtGame(g))) s+=240;
  if(cid===8248) s-=800;
  return s;
}
function pickHomeSpotlight(games,max=5){
  const heat=g=>clubHeat(g.home&&g.home.name)+clubHeat(g.away&&g.away.name);
  const big=new Set([42,572,332,7,11,17,25,35,573]);
  const watchable=g=>{
    const cid=Number(g.competitionId);
    if(cid===8248||cid===6285) return false;
    if(isIsraelNtGame(g)||cid===42) return true;
    if(heat(g)>=360) return true;
    if(big.has(cid)&&heat(g)>0) return true;
    return false;
  };
  const ranked=[...games].filter(g=>Number(g.competitionId)!==6285).sort((a,b)=>{
    const d=fanInterest(b)-fanInterest(a);
    if(d) return d;
    return new Date(a.startTime||0)-new Date(b.startTime||0);
  });
  const out=[];
  for(const g of ranked){
    if(out.length>=max) break;
    if(!watchable(g)) continue;
    out.push(g);
  }
  if(out.length<3){
    for(const g of ranked){
      if(out.length>=3) break;
      if(out.includes(g)||Number(g.competitionId)===8248) continue;
      out.push(g);
    }
  }
  return out;
}
function pickForStrip(games,max=12){
  const ranked=[...games].filter(g=>Number(g.competitionId)!==6285).sort((a,b)=>{
    const ds=gamePopularity(b)-gamePopularity(a);
    if(ds) return ds;
    const ta=new Date(a.startTime||0).getTime(), tb=new Date(b.startTime||0).getTime();
    return ta-tb;
  });
  const out=[];
  let low=0;
  for(const g of ranked){
    if(out.length>=max) break;
    if(Number(g.competitionId)===8248){
      if(low>=2) continue;
      low++;
    }
    out.push(g);
  }
  return out;
}
/* ===== v160 · דירוג חכם לדף הבית: "מה הכי מעניין לצופה הישראלי" =====
   כל המשקלות כאן, בטבלה אחת. ציון גבוה = יותר למעלה. אפשר לשנות מספר ולהעלות שוב.
   מקורות: רק מה שכבר נטען מ-365 (מפעל, קבוצות, פופולריות 365, מדינה, שעה, סטטוס, ערוץ)
   + רשימת "ישראלים באירופה" שכבר קיימת באתר + טבלה (עד 3 ליגות, פעם ב-45 דק׳, אם נכשל — מתעלמים). */
const HOME_W={
  comp:{ /* בסיס לפי מפעל */
    42:70, 572:70, 332:45, 573:50, 596:35, 7685:40, 472:60,
    7:55, 11:50, 17:42, 25:42, 35:35,
    10:45, 15:45, 23:45, 32:45, 40:40, 8:30, 9:22, 13:28, 20:22, 28:28, 37:6,
    7016:50, 5421:55, 6071:55, 570:35,
    43:22, 49:30, 546:12, 53:6, 8248:-20,
    57:24, 73:24, 78:16, 98:14, 61:14, 1:12, 26:8, 18:8
  },
  compDefault:5,
  israelNt:300,        /* נבחרת ישראל משחקת — תמיד למעלה */
  ilClubEurope:120,    /* קבוצה ישראלית במפעל אירופי */
  ilBigClub:90,        /* v187: מכבי ת"א / מכבי חיפה / ב"ש / בית"ר / הפועל ת"א — לכל קבוצה (הוגדל מ-50 כדי שגדולה ישראלית תקדים משחק של ענקית אירופית) */
  ilClubAny:10,        /* כל קבוצה ישראלית אחרת */
  ilClassic:25,        /* שתי גדולות ישראליות זו מול זו */
  ilPlayer:35, ilPlayerMax:2, /* שחקן ישראלי בקבוצה (רשימת "ישראלים באירופה"), עד 2 */
  popPerLog:30, popFloor:2.5, popMaxTeam:75, /* פופולריות 365 לכל קבוצה: 30×(log10(pop)−2.5), תקרה 75 */
  bigClash:30, bigClashMin:45, /* שתי קבוצות ענק (כל אחת ≥45 נק׳ פופולריות) */
  derby:40,            /* דרבי/קלאסיקו מוכר */
  tableTop:35, tableTopN:4, tableLeader:10, /* שתיהן ב-4 הראשונות / המוליכה משחקת */
  live:45,             /* חי עכשיו */
  soon:15, soonMin:90, /* מתחיל בתוך 90 דק׳ */
  prime:10,            /* שריקה 19:00–22:59 שעון ישראל */
  night:-25,           /* שריקה לפני 08:00 */
  done:-160,           /* הסתיים — יורד מתחת לכל מה שעוד לא נגמר */
  earlyCupRound:-40,   /* סיבובים מוקדמים בגביעים הישראליים */
  tv:8                 /* יש שידור בישראל */
};
const HOME_LAYOUT={
  list:6,              /* v187: רשימה אחת מדורגת של עד 6 כרטיסים (במקום «משחק מרכזי» + 3 כרטיסים) */
  listMin:3,           /* אם הסינון משאיר פחות מ-3, משלימים מהדירוג */
  listFloor:110        /* ליגת משנה נכנסת רק מעל ציון זה (למשל כשישראלי משחק בה) */
};
const HOME_SKIP=new Set([6285]);        /* כמו קודם: אלוף האלופים לא בדף הבית */
const HOME_HIDE_LIST=new Set([8248,37]);  /* ליגה א׳ / גביע צרפת חובבים: אף פעם לא ברשימה הקומפקטית (כמו קודם) */
const HOME_LOWLY=new Set([8248,37,26,18]); /* ליגות משנה: ברשימה רק כשהן חיות */
const HOME_IL_BIG=/מכבי תל אביב|מכבי ת["״]א|מכבי חיפה|הפועל באר שבע|בית["״]?ר ירושלים|הפועל תל אביב|הפועל ת["״]א/;
/* דרביז מוכרים: שני צדדים מדויקים (לא "ריאל" בתוך "ויאריאל") */
const HOME_DERBIES=[
  [/^מכבי (תל אביב|ת["״]א)$/,/^הפועל (תל אביב|ת["״]א)$/,'הדרבי של תל אביב'],
  [/^מכבי חיפה$/,/^מכבי (תל אביב|ת["״]א)$/,'הקלאסיקו הישראלי'],
  [/^בית["״]?ר ירושלים$/,/^הפועל ירושלים$/,'דרבי ירושלים'],
  [/^מכבי חיפה$/,/^הפועל חיפה$/,'דרבי חיפה'],
  [/^ברצלונה$/,/^ריאל מדריד$/,'הקלאסיקו בספרד'],
  [/^ריאל מדריד$/,/^אתלטיקו מדריד$/,'דרבי מדריד'],
  [/^ליברפול$/,/^אברטון$/,'דרבי המרזיסייד'],
  [/^מנצ'סטר סיטי$/,/^מנצ'סטר יונייטד$/,'דרבי מנצ׳סטר'],
  [/^ארסנל$/,/^טוטנהאם$/,'דרבי צפון לונדון'],
  [/^ליברפול$/,/^מנצ'סטר יונייטד$/,'ליברפול–יונייטד'],
  [/^אינטר$/,/^מילאן$/,'דרבי מילאנו'],
  [/^רומא$/,/^לאציו$/,'דרבי רומא'],
  [/^יובנטוס$/,/^אינטר$/,'דרבי איטליה'],
  [/^באיירן מינכן$/,/^בורוסיה דורטמונד$/,'הקלאסיקר בגרמניה'],
  [/^פסז'$/,/^מארסיי$/,'הקלאסיקו בצרפת'],
  [/^פיינורד$/,/^אייאקס$/,'הקלאסיקר בהולנד'],
  [/^פנרבחצ'ה$/,/^(גלאטסראיי|בשיקטאש)$/,'דרבי איסטנבול'],
  [/^גלאטסראיי$/,/^בשיקטאש$/,'דרבי איסטנבול'],
  [/^פורטו$/,/^(בנפיקה ליסבון|בנפיקה|ספורטינג ליסבון)$/,'הקלאסיקו בפורטוגל'],
  [/^(בנפיקה ליסבון|בנפיקה)$/,/^ספורטינג ליסבון$/,'דרבי ליסבון'],
  [/^סלטיק$/,/^ריינג׳?'?רס$/,'דרבי גלזגו']
];
function homeIsIlClub(t){
  if(!t) return false;
  if(Number(t.cc)===6) return true;
  try{ if(IL_CLUB_SEED.has(String(t.id))) return true; }catch(e){}
  return HOME_IL_BIG.test(t.name||'');
}
function homeDerby(g){
  const h=String(g.home&&g.home.name||'').trim(), a=String(g.away&&g.away.name||'').trim();
  for(const [x,y,label] of HOME_DERBIES){
    if((x.test(h)&&y.test(a))||(x.test(a)&&y.test(h))) return label;
  }
  return '';
}
function homeTeamPop(t){
  const W=HOME_W, p=Number(t&&t.pop)||0;
  if(p>0) return Math.max(0,Math.min(W.popMaxTeam, W.popPerLog*(Math.log10(p)-W.popFloor)));
  return Math.min(W.popMaxTeam, clubHeat(t&&t.name)/12); /* נתוני מטמון ישנים בלי פופולריות */
}
const homeTable={rows:new Map(), at:new Map(), busy:false};
function homeTablePos(g){
  const m=homeTable.rows.get(Number(g.competitionId));
  if(!m) return null;
  return {h:m.get(String(g.home&&g.home.id))||0, a:m.get(String(g.away&&g.away.id))||0};
}
/* ציון + נימוקים לכל משחק. now אופציונלי (לבדיקות). */
function homeScore(g,now){
  now=now||Date.now();
  const W=HOME_W, cid=Number(g.competitionId), why=[];
  let s=0;
  const add=(v,tag,label)=>{ if(!v) return; v=Math.round(v); s+=v; why.push({tag,v,label:label||''}); };
  add(W.comp[cid]!=null?W.comp[cid]:W.compDefault,'comp');
  const h=g.home||{}, a=g.away||{};
  if(isIsraelNtGame(g)) add(W.israelNt,'nt','נבחרת ישראל');
  const ilH=homeIsIlClub(h), ilA=homeIsIlClub(a);
  const meta=LEAGUES[cid]||{};
  if((ilH||ilA) && meta.group==='eu' && !NT_COMPS.has(cid)) add(W.ilClubEurope,'ilEurope','ישראלית באירופה');
  const bigH=HOME_IL_BIG.test(h.name||''), bigA=HOME_IL_BIG.test(a.name||'');
  if(bigH) add(W.ilBigClub,'ilBig'); else if(ilH) add(W.ilClubAny,'il');
  if(bigA) add(W.ilBigClub,'ilBig'); else if(ilA) add(W.ilClubAny,'il');
  if(bigH&&bigA) add(W.ilClassic,'ilClassic','שלאגר ישראלי');
  let pl=[];
  try{ pl=(israelisOnPitch(g)||[]).filter((p,i,arr)=>arr.findIndex(q=>q.id===p.id)===i); }catch(e){}
  if(pl.length) add(W.ilPlayer*Math.min(pl.length,W.ilPlayerMax),'ilPlayer','🇮🇱 '+pl.slice(0,2).map(p=>p.short||p.name).join(' · '));
  const ph=homeTeamPop(h), pa=homeTeamPop(a);
  add(ph+pa,'pop');
  if(ph>=W.bigClashMin&&pa>=W.bigClashMin) add(W.bigClash,'bigClash','ענקיות');
  const d=homeDerby(g);
  if(d) add(W.derby,'derby',d);
  const tp=homeTablePos(g);
  if(tp&&tp.h&&tp.a){
    if(tp.h<=W.tableTopN&&tp.a<=W.tableTopN) add(W.tableTop,'tableTop','קרב צמרת');
    else if(tp.h===1||tp.a===1) add(W.tableLeader,'leader','המוליכה בטבלה');
  }
  const t=g.startTime?new Date(g.startTime).getTime():0;
  if(g.isLive) add(W.live,'live','חי עכשיו');
  else if(g.isDone) add(W.done,'done');
  else if(t){
    const min=(t-now)/6e4;
    if(min>=-5&&min<=W.soonMin) add(W.soon,'soon');
    const hr=Number(new Date(t).toLocaleString('en-GB',{hour:'2-digit',hourCycle:'h23',timeZone:TZ}));
    if(hr>=19&&hr<=22) add(W.prime,'prime');
    else if(hr<8) add(W.night,'night');
  }
  if(cid===49||cid===546||cid===53){
    const rname=String(g.roundName||'')+' '+String(g.roundNum||'');
    if(/סיבוב|מוקדמות|32|64|1\/16|1\/32|שמינית|שמיניות|ראשון|שני/i.test(rname)||(Number(g.roundNum)>0&&Number(g.roundNum)<=3)) add(W.earlyCupRound,'earlyCup');
  }
  try{ if(tvsOf(g).length) add(W.tv,'tv'); }catch(e){ if(g.tv) add(W.tv,'tv'); }
  return {s,why};
}
function homeBadge(why){
  const order=['nt','ilEurope','derby','ilPlayer','tableTop','ilClassic','leader','bigClash'];
  for(const k of order){ const w=why.find(x=>x.tag===k&&x.label); if(w) return w.label; }
  return '';
}
/* v187 (בקשת פיני 29.12): בלי «משחק מרכזי». רשימה אחת של משחקי היום לפי ציון העניין לצופה הישראלי, מהגבוה לנמוך.
   משחק חי מקבל תוספת ציון בלבד (HOME_W.live) ולא קופץ לראש הרשימה. משחק שהסתיים יורד (HOME_W.done). */
function pickHomeRanked(games,now){
  now=now||Date.now();
  const L=HOME_LAYOUT, seen=new Set();
  const list=(games||[]).filter(g=>{
    if(!g||g.id==null||HOME_SKIP.has(Number(g.competitionId))) return false;
    if(String(g.id).charAt(0)==='d'||/\(דמו\)/.test(String(g.competition||''))) return false;
    const k=String(g.id); if(seen.has(k)) return false; seen.add(k); return true;
  });
  const ranked=list.map(g=>({g,...homeScore(g,now)})).sort((x,y)=>
    (y.s-x.s)||(new Date(x.g.startTime||0)-new Date(y.g.startTime||0))||(String(x.g.id)<String(y.g.id)?-1:1));
  const eligible=ranked.filter(x=>{
    const c=Number(x.g.competitionId);
    if(HOME_HIDE_LIST.has(c)&&!x.g.isLive) return false;   /* ליגה א׳ / גביע צרפת חובבים */
    if(HOME_LOWLY.has(c)&&!x.g.isLive&&x.s<L.listFloor) return false; /* ליגות משנה, אלא אם מעניינות במיוחד (למשל ישראלי משחק) */
    return true;
  });
  const want=Math.min(L.list,ranked.length);
  const shown=eligible.slice(0,L.list);
  if(shown.length<want){ /* משלימים לפי הדירוג כדי שהרשימה לא תתקצר ביום דל */
    for(const x of ranked){
      if(shown.length>=want) break;
      if(shown.includes(x)||(Number(x.g.competitionId)===8248&&!x.g.isLive)) continue;
      shown.push(x);
    }
    shown.sort((x,y)=>ranked.indexOf(x)-ranked.indexOf(y));
  }
  /* אם אין אף משחק אחר היום, מציגים את משחקי ליגה א׳ במקום הודעה שגויה שאין משחקים */
  if(!shown.length && ranked.length){
    shown.push(...ranked.slice(0,L.list));
  }
  return {shown,ranked};
}
let homeStyleDone=false;
function homeSmartStyle(){
  if(homeStyleDone) return; homeStyleDone=true;
  try{
    const st=document.createElement('style');
    st.id='sportbb-smart-home-v160';
    st.textContent=
      '.tk-top .sh-why{flex-shrink:0;font-size:.68rem;font-weight:800;line-height:1.5;color:#0A0E14;background:var(--lime,#C4FF2A);border-radius:999px;padding:1px 9px;white-space:nowrap;max-width:60%;overflow:hidden;text-overflow:ellipsis}'+
      '#home-more{margin:12px 0 2px;background:var(--inset,#0C1118);border-radius:20px;overflow:hidden}'+
      '#home-more .sh-more-title{font-size:.78rem;font-weight:800;color:var(--text-dim,#A7B2C2);padding:11px 14px 2px;text-align:right}'+
      '#home-more .hour-row{min-height:50px;padding:9px 10px;grid-template-columns:50px minmax(0,1fr) auto;gap:6px}'+
      '#home-more .hr-side:empty{display:none}'+
      '#home-more .hr-time{font-size:.95rem}'+
      '#home-more .hr-teams{grid-template-columns:22px minmax(0,1fr) auto minmax(0,1fr) 22px;gap:5px}'+
      '#home-more .hr-teams .tlogo{width:22px;height:22px}'+
      '#home-more .hr-name{font-size:.78rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}';
    document.head.appendChild(st);
  }catch(e){}
}

/* ===== v161: עיצוב חדש לכרטיסי "משחקי היום" בדף הבית (לפי הסקיצה של פיני, 20.12.2026) ===== */
const HX_FLAG_CC={il:'il',en:'gb-eng',es:'es',it:'it',de:'de',fr:'fr',nl:'nl',pt:'pt',tr:'tr',be:'be',sc:'gb-sct'};
const hxColorCache=new Map();
const hxTvTried=new Set();
const hxTvStore=new Map(); /* gameId -> {tvs,tv,odds} שנמשכו מדף המשחק */
function hxLeagueMark(g){
  const meta=LEAGUES[Number(g.competitionId)]||{};
  const cc=HX_FLAG_CC[meta.group];
  if(cc) return '<img class="hx-flag" src="https://flagcdn.com/w40/'+cc+'.png" alt="" width="22" height="16" loading="lazy" decoding="async" onerror="this.remove()">';
  if(g.competitionId) return '<img class="hx-flag hx-lg" src="'+leagueLogo(g.competitionId,48)+'" alt="" width="18" height="18" loading="lazy" decoding="async" onerror="this.remove()">';
  return '';
}
function hxTeamHtml(t,side){
  const logo=t.id?'<img class="hx-logo" src="'+teamLogo(t.id,128)+'" alt="" width="58" height="58" loading="lazy" decoding="async" onerror="this.style.visibility=\'hidden\'">':'<span class="hx-logo"></span>';
  return '<div class="hx-team hx-'+side+'">'+logo+'<span class="hx-name">'+esc(shortName(t.name))+'</span></div>';
}
function hxScoreTxt(v){ return v!=null&&v>=0?String(v):'0'; }
function hxCenterHtml(g){
  let main='', sub='';
  if(g.started){
    /* dir=ltr + away–home => הבית מימין, כמו בשורות התוצאות */
    main='<div class="hx-score" dir="ltr"><span>'+hxScoreTxt(g.away.score)+'</span><i>–</i><span>'+hxScoreTxt(g.home.score)+'</span></div>';
    if(g.isLive) sub='<div class="hx-status live" data-live-clk="'+g.id+'">'+esc(liveClock(g)||'חי')+'</div>';
    else if(g.isStopped||isStoppedGame(g)) sub='<div class="hx-status">'+esc(g.statusText||'מושהה')+'</div>';
    else if(g.isDone) sub='<div class="hx-status">סיום</div>';
    else sub='<div class="hx-status">'+esc(g.statusText||'')+'</div>';
  }else{
    main='<div class="hx-time" dir="ltr">'+esc(kickoffOf(g)||g.statusText||'')+'</div>';
  }
  const tv=tvsOf(g).length?'<div class="hx-tv">'+tvHtml(g)+'</div>':'';
  return '<div class="hx-center">'+main+sub+tv+'</div>';
}
function hxOddsHtml(g){
  if(!g.odds||g.started) return '';
  const o=g.odds;
  const n=v=>v==null?'–':esc(String(v));
  /* v165: בכרטיס הבית קבוצת הבית מימין והחוץ משמאל (RTL), לכן 1 (בית) מימין ו-2 (חוץ) משמאל.
     dir=ltr נשמר כדי שבתוך כל תא התווית תישאר משמאל לערך (1 3.4) */
  return '<div class="hx-odds" dir="ltr">'+
    '<span class="hx-odd"><b>2</b><em>'+n(o.away)+'</em></span>'+
    '<span class="hx-odd"><b>X</b><em>'+n(o.draw)+'</em></span>'+
    '<span class="hx-odd"><b>1</b><em>'+n(o.home)+'</em></span>'+
  '</div>';
}
function hxCardHtml(g){
  const label=esc((g.home.name||'')+' נגד '+(g.away.name||''));
  const d=(k,v)=>v?' data-'+k+'="'+esc(v)+'"':'';
  return '<button type="button" class="ticket match-open hx-card'+(g.isLive?' live':'')+(g.isDone?' done':'')+'" data-gid="'+g.id+'"'+
    d('hid',g.home.id)+d('aid',g.away.id)+d('hc',g.home.color)+d('hc2',g.home.color2)+d('ac',g.away.color)+d('ac2',g.away.color2)+
    ' aria-label="'+label+'">'+
    '<div class="hx-league">'+hxLeagueMark(g)+'<span>'+esc(g.competition||'')+'</span></div>'+
    '<div class="hx-mid">'+hxTeamHtml(g.home,'home')+hxCenterHtml(g)+hxTeamHtml(g.away,'away')+'</div>'+
    hxOddsHtml(g)+
  '</button>';
}
function hxHex(hex){
  const m=String(hex||'').trim().match(/^#?([0-9a-f]{6})$/i);
  if(!m) return null;
  const n=parseInt(m[1],16);
  return [(n>>16)&255,(n>>8)&255,n&255];
}
function hxLum(c){ return (0.2126*c[0]+0.7152*c[1]+0.0722*c[2])/255; }
function hxSat(c){ const mx=Math.max(...c), mn=Math.min(...c); return mx?(mx-mn)/mx:0; }
function hxGlowify(c){
  /* צבע כהה מדי לא ייראה על רקע שחור — מבהירים */
  let [r,g,b]=c;
  const mx=Math.max(r,g,b);
  if(mx>0 && mx<150){ const k=150/mx; r=Math.min(255,r*k); g=Math.min(255,g*k); b=Math.min(255,b*k); }
  return [Math.round(r),Math.round(g),Math.round(b)];
}
function hxFrom365(c1,c2){
  for(const c of [hxHex(c1),hxHex(c2)]){
    if(!c) continue;
    if(hxSat(c)<0.22) continue; /* לבן/אפור/שחור — לא צבע זוהר */
    return hxGlowify(c);
  }
  return null;
}
function hxLogoColor(id){
  if(!id) return Promise.resolve(null);
  const k=String(id);
  if(hxColorCache.has(k)) return Promise.resolve(hxColorCache.get(k));
  const p=new Promise(res=>{
    const img=new Image();
    img.crossOrigin='anonymous';
    img.onload=()=>{
      let out=null;
      try{
        const s=48, c=document.createElement('canvas');
        c.width=s; c.height=s;
        const ctx=c.getContext('2d',{willReadFrequently:true});
        ctx.drawImage(img,0,0,s,s);
        const d=ctx.getImageData(0,0,s,s).data;
        const buckets=new Map();
        let opaque=0, light=0;
        for(let i=0;i<d.length;i+=4){
          if(d[i+3]<140) continue;
          const r=d[i],g=d[i+1],b=d[i+2];
          opaque++;
          const mx=Math.max(r,g,b), mn=Math.min(r,g,b);
          const sat=mx?(mx-mn)/mx:0;
          if(mx>225 && sat<0.18) light++;
          if(mx<36 || sat<0.3) continue;
          const key=(r>>5)+','+(g>>5)+','+(b>>5);
          const cur=buckets.get(key)||{w:0,r:0,g:0,b:0};
          const w=0.6+sat;
          cur.w+=w; cur.r+=r*w; cur.g+=g*w; cur.b+=b*w;
          buckets.set(key,cur);
        }
        let best=null;
        for(const v of buckets.values()) if(!best||v.w>best.w) best=v;
        if(best && best.w>=opaque*0.04) out=hxGlowify([best.r/best.w,best.g/best.w,best.b/best.w].map(Math.round));
        else if(opaque && light/opaque>0.45) out=[214,222,236]; /* לוגו לבן/כסוף */
      }catch(e){ out=null; }
      hxColorCache.set(k,out);
      res(out);
    };
    img.onerror=()=>{ hxColorCache.set(k,null); res(null); };
    img.src=teamLogo(id,96);
  });
  hxColorCache.set(k,p);
  return p;
}
function hxPaintColors(root){
  (root||document).querySelectorAll('.hx-card').forEach(card=>{
    const set=(prop,c)=>{ if(c) card.style.setProperty(prop,'rgb('+c.join(',')+')'); };
    Promise.all([Promise.resolve(hxLogoColor(card.dataset.hid)),Promise.resolve(hxLogoColor(card.dataset.aid))]).then(([h,a])=>{
      if(!h) h=hxFrom365(card.dataset.hc,card.dataset.hc2);
      if(!a) a=hxFrom365(card.dataset.ac,card.dataset.ac2);
      set('--hc',h||[120,140,170]);
      set('--ac',a||[120,140,170]);
    }).catch(()=>{});
  });
}
function hxHydrateHeroes(heroes){
  const need=(heroes||[]).filter(g=>g&&g.id&&String(g.id).charAt(0)!=='d'&&!tvsOf(g).length&&!hxTvTried.has(String(g.id)));
  if(!need.length) return;
  need.forEach(g=>hxTvTried.add(String(g.id)));
  hydrateGamesMeta(need).then(()=>{
    need.forEach(g=>{
      if(!tvsOf(g).length && !g.odds) return;
      const rec={tvs:g.tvs,tv:g.tv,odds:g.odds||null};
      hxTvStore.set(String(g.id),rec);
      const cur=gamesById.get(String(g.id));
      const apply=x=>{ if(!x||x===g) return; if((!x.tvs||!x.tvs.length)&&rec.tvs&&rec.tvs.length){ x.tvs=rec.tvs; x.tv=rec.tv; x.hasTV=true; } if(!x.odds&&rec.odds) x.odds=rec.odds; };
      apply(cur);
      (lastTodayGames||[]).forEach(x=>{ if(String(x.id)===String(g.id)) apply(x); });
    });
    const hp=document.getElementById('page-home');
    if(!hp||!hp.classList.contains('visible')) return;
    if(need.some(g=>tvsOf(g).length||g.odds)) applyHomeFilter();
    if(need.some(g=>(lastAbroadMatches||[]).slice(0,2).some(r=>r&&r.g&&String(r.g.id)===String(g.id)))) paintAbroadHome();
  }).catch(()=>{});
}
/* ===== סוף v161 עיצוב דף הבית ===== */

function homeHeroHtml(x){
  return hxCardHtml(x.g); /* v161: כרטיס בעיצוב החדש */
}
function paintHomeMore(anchor,items){
  let box=document.getElementById('home-more');
  if(!items||!items.length){ if(box) box.remove(); return; }
  if(!box){
    box=document.createElement('div');
    box.id='home-more';
    box.setAttribute('aria-label','עוד משחקים שכדאי לראות');
    const all=document.getElementById('home-all');
    if(all&&all.parentNode) all.parentNode.insertBefore(box,all.nextSibling); /* v161: מתחת לכפתור "לכל המשחקים" */
    else if(anchor&&anchor.parentNode) anchor.parentNode.insertBefore(box,anchor.nextSibling);
    else return;
  }
  box.innerHTML='<div class="sh-more-title">עוד משחקים שכדאי לראות</div>'+
    items.map(x=>hourRowHtml(Object.assign({},x.g,{odds:null}))).join('');
}
function homeTablePeek(games){
  if(homeTable.busy) return;
  const LEAGUE_IDS=new Set([42,7,11,17,25,35,43,57,73,78]);
  const want=[...new Set((games||[]).filter(g=>g&&!g.isDone&&LEAGUE_IDS.has(Number(g.competitionId)))
      .map(g=>({g,s:homeScore(g).s})).sort((x,y)=>y.s-x.s).slice(0,8).map(x=>Number(x.g.competitionId)))]
    .filter(c=>Date.now()-(homeTable.at.get(c)||0)>45*60*1000).slice(0,3);
  if(!want.length) return;
  homeTable.busy=true;
  Promise.all(want.map(c=>fetchStandings(c,false).then(rows=>{
    homeTable.at.set(c,Date.now());
    if(!rows||!rows.length) return false;
    const m=new Map(); rows.forEach(r=>{ if(r&&r.id!=null) m.set(String(r.id),Number(r.pos)||0); });
    homeTable.rows.set(c,m); return true;
  }).catch(()=>{ homeTable.at.set(c,Date.now()); return false; })))
  .then(r=>{ homeTable.busy=false; if(r.some(Boolean)) applyHomeFilter(); })
  .catch(()=>{ homeTable.busy=false; });
}
function renderRankedHome(el,games){
  const pick=pickHomeRanked(games);
  const more=document.getElementById('home-more'); if(more) more.remove();
  if(!pick.shown.length){ renderStrip(el,[]); return; }
  const picks=pick.shown.map(x=>x.g);
  el.innerHTML=picks.map(hxCardHtml).join('');
  pinStripStart(el);
  try{ hxPaintColors(el); }catch(e){}
  try{ hxHydrateHeroes(picks); }catch(e){}
  setTimeout(()=>{ try{ homeTablePeek(games); }catch(e){} },0);
}
/* לבדיקה מהקונסול: sportbbHomeExplain() — למה כל משחק במקומו */
window.sportbbHomeExplain=function(){
  const p=pickHomeRanked(lastTodayGames||[]);
  const pos=new Map(p.shown.map((x,i)=>[String(x.g.id),i+1]));
  return p.ranked.map((x,i)=>({rank:i+1,id:x.g.id,game:(x.g.home&&x.g.home.name)+' – '+(x.g.away&&x.g.away.name),
    comp:x.g.competition,time:kickoffOf(x.g),status:x.g.isLive?'live':(x.g.isDone?'done':''),score:x.s,
    place:pos.has(String(x.g.id))?('#'+pos.get(String(x.g.id))):'',why:x.why.map(w=>w.tag+(w.v>0?'+':'')+w.v+(w.label?' ('+w.label+')':'')).join(' ')}));
};
/* ===== סוף v160 ===== */

function pinStripStart(el){
  const first=el&&el.querySelector('.ticket');
  if(!first) return;
  const place=()=>{
    const er=el.getBoundingClientRect();
    const fr=first.getBoundingClientRect();
    if(fr.left<er.right-24 && fr.right>er.left+24) return;
    const max=Math.max(0, el.scrollWidth-el.clientWidth);
    for(const v of [0, max, -max, el.scrollWidth, -el.scrollWidth]){
      el.scrollLeft=v;
      const fr2=first.getBoundingClientRect();
      if(fr2.left<er.right-24 && fr2.right>er.left+24) return;
    }
  };
  requestAnimationFrame(place);
  setTimeout(place, 80);
}
function pickFeatured(games){
  if(!games||!games.length)return null;
  const real=games.filter(g=>String(g.id).charAt(0)!=='d' && !/\(דמו\)/.test(String(g.competition||'')));
  const src=real.length?real:games;
  const nt=src.filter(isIsraelNtGame).sort((a,b)=>{
    const r=x=>x.isLive?0:(x.isDone?2:1);
    return r(a)-r(b)||new Date(a.startTime||0)-new Date(b.startTime||0);
  });
  const hot=nt.find(g=>g.isLive||!g.isDone);
  if(hot) return hot;
  return[...src].sort((a,b)=>gamePopularity(b)-gamePopularity(a))[0];
}

/* ===== מנוע שידור חי ===== */
const prevScores=new Map();
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&','<':'<','>':'>','"':'&quot;',"'":'&#39;'}[c]));
function applyLiveGame(g, raw){
  if(!g||!raw)return g;
  const m=mapGame(raw);
  g.home.score=m.home.score; g.away.score=m.away.score;
  g.gameTimeDisplay=m.gameTimeDisplay; g.statusText=m.statusText;
  g.gameTime=m.gameTime;
  g.isLive=m.isLive; g.isDone=m.isDone; g.isStopped=m.isStopped; g.started=m.started;
  if(m.tv) g.tv=m.tv;
  if(m.tvs && m.tvs.length) g.tvs=m.tvs;
  if(m.odds) g.odds=m.odds;
  if(g.isLive) armClock(g); else g._clk=null;
  return g;
}
function liveScoreText(g){return (g.away.score??0)+' - '+(g.home.score??0)}
function liveClock(g){
  if(!g) return '';
  if(!g.isLive) return g.gameTimeDisplay||'';
  const c=g._clk;
  if(!c) return g.gameTimeDisplay||g.statusText||'חי';
  if(c.pause) return c.label||g.statusText||'מחצית';
  const elapsed=Math.max(0, Math.floor((Date.now()-c.t)/1000));
  const ss=String(elapsed%60).padStart(2,'0');
  if(c.stoppage){
    const extra=(c.extra||0)+Math.floor(elapsed/60);
    return c.min+'+'+extra+':'+ss;
  }
  return (c.min+Math.floor(elapsed/60))+':'+ss;
}
function armClock(g){
  if(!g||!g.isLive){ if(g) g._clk=null; return; }
  const disp=String(g.gameTimeDisplay||'');
  const st=String(g.statusText||'');
  if(/הפסקה|^HT$|Break/i.test(disp) || /הפסקה בין|הפסקת מחצית/.test(st) || /^\s*(מחצית|HT|Half[\s-]?time)\s*$/i.test(st) || (/מחצית/.test(st)&&!/\d/.test(disp))){
    g._clk={pause:true,label:(/מחצית/.test(st)?'מחצית':disp||st||'הפסקה')};
    return;
  }
  let min=null, extra=0, stoppage=false;
  const plus=disp.match(/(\d+)\s*\+\s*(\d+)/);
  if(plus){ min=+plus[1]; extra=+plus[2]; stoppage=true; }
  else {
    const mm=disp.match(/(\d+)/);
    if(mm) min=+mm[1];
  }
  if(!stoppage && g.gameTime!=null && !isNaN(Number(g.gameTime))){
    const t=Number(g.gameTime);
    min=Math.floor(t);
  }
  if(min==null){ g._clk={pause:true,label:disp||st||'חי'}; return; }
  const prev=g._clk;
  if(prev && !prev.pause && prev.min===min && prev.extra===extra && prev.stoppage===stoppage) return;
  g._clk={pause:false,min,extra,stoppage,t:Date.now()};
}
function paintClock(g){
  if(!g||!g.id||!g.isLive) return;
  const t=liveClock(g);
  document.querySelectorAll('[data-live-clk="'+g.id+'"]').forEach(el=>{
    const prefix=el.getAttribute('data-clk-pre')||'';
    if(el.querySelector('i')) el.innerHTML='<i></i>'+esc(t);
    else el.textContent=prefix+t;
  });
}
const scoreSnap=new Map();
function celebrateGoal(g){
  const id=String(g.id);
  document.querySelectorAll('[data-gid="'+id+'"]').forEach(el=>{
    el.classList.remove('goal-flash');
    void el.offsetWidth;
    el.classList.add('goal-flash');
  });
}
function detectGoals(games){
  (games||[]).forEach(g=>{
    if(!g||!g.id) return;
    const k=String(g.id);
    const prev=scoreSnap.get(k);
    const cur={h:g.home&&g.home.score, a:g.away&&g.away.score};
    if(prev && g.started){
      const up=(Number(cur.h)||0)>(Number(prev.h)||0) || (Number(cur.a)||0)>(Number(prev.a)||0);
      if(up) celebrateGoal(g);
    }
    scoreSnap.set(k, cur);
  });
}
function patchLiveScore(g){
  if(!g||!g.id)return;
  const id=String(g.id);
  const score=g.started?liveScoreText(g):'';
  const paintHero=root=>{
    if(!root)return;
    const mid=root.querySelector('.fx-hero .fx-mid');
    if(mid&&score) mid.textContent=score;
    const st=root.querySelector('.fx-hero .fx-status');
    if(st){
      if(g.isLive){ st.className='fx-status live'; st.setAttribute('data-live-clk',id); st.setAttribute('data-clk-pre','● '); st.textContent='● '+liveClock(g); }
      else if(g.isStopped||isStoppedGame(g)){ st.className='fx-status'; st.removeAttribute('data-live-clk'); st.textContent=g.statusText||'מושהה'; }
      else if(g.isDone){ st.className='fx-status'; st.textContent='סיום'; }
    }
  };
  if(featuredGame&&String(featuredGame.id)===id) paintHero(document.getElementById('featured-box'));
  if(openingId&&String(openingId)===id) paintHero(document.getElementById('team-sheet'));
  document.querySelectorAll('.fx-wrap[data-gid="'+id+'"] .fx-mid').forEach(el=>{ if(score) el.textContent=score; });
  document.querySelectorAll('.fx-wrap[data-gid="'+id+'"] .fx-status').forEach(el=>{
    if(g.isLive){ el.className='fx-status live'; el.setAttribute('data-live-clk',id); el.setAttribute('data-clk-pre','● '); el.textContent='● '+liveClock(g); }
    else if(g.isStopped||isStoppedGame(g)){ el.className='fx-status'; el.removeAttribute('data-live-clk'); el.textContent=g.statusText||'מושהה'; }
    else if(g.isDone){ el.className='fx-status'; el.textContent='סיום'; }
  });
  document.querySelectorAll('.match-open[data-gid="'+id+'"] .score').forEach(el=>{ if(score) el.textContent=score; });
  document.querySelectorAll('.match-open[data-gid="'+id+'"] .minute').forEach(el=>{
    if(g.isLive){ el.setAttribute('data-live-clk',id); el.setAttribute('data-clk-pre','● '); el.textContent='● '+liveClock(g); }
  });
  document.querySelectorAll('.abx-card[data-abx="'+id+'"]').forEach(c=>{
    const sc=c.querySelector('.abx-score');
    if(sc&&score) sc.textContent=score; else if(g.started&&!sc) setTimeout(paintAbroadHome,0);
    if(sc&&!g.isLive&&c.classList.contains('is-live')) setTimeout(paintAbroadHome,0);
  });
  document.querySelectorAll('.rc-card[data-gid="'+id+'"]').forEach(rc=>{
    if(g.started){
      const sh=rc.querySelector('.rc-sc-h'), sa=rc.querySelector('.rc-sc-a');
      if(sh) sh.textContent=g.home.score??0;
      if(sa) sa.textContent=g.away.score??0;
    }
    const pf=rc.querySelector('.rc-prog-fill');
    if(pf&&g.isLive) pf.style.width=liveProgressPct(g)+'%';
  });
  const tk=document.querySelector('.ticket.match-open[data-gid="'+id+'"]');
  if(tk&&g.started){
    const ss=tk.querySelectorAll('.tk-score');
    if(ss[0]) ss[0].textContent=g.home.score??'–';
    if(ss[1]) ss[1].textContent=g.away.score??'–';
    const live=tk.querySelector('.tk-live');
    if(live&&g.isLive){ live.setAttribute('data-live-clk',id); live.innerHTML='<i></i>'+esc(liveClock(g)); }
  }
  const fb=document.getElementById('featured-banner');
  if(fb&&featuredGame&&String(featuredGame.id)===id&&g.started){
    const sc=fb.querySelector('.fb-score');
    if(sc&&!sc.classList.contains('soon')){
      const min=g.isLive?liveClock(g):((g.isStopped||isStoppedGame(g))?(g.statusText||'מושהה'):'סיום');
      sc.innerHTML=(g.home.score??0)+'–'+(g.away.score??0)+'<span class="min">'+esc(min)+'</span>';
    }
  }
}

const FAV_KEY='sportbb_favs';
function getFavs(){try{return JSON.parse(localStorage.getItem(FAV_KEY)||'[]')}catch{return[]}}
function isFav(id){return !!id && getFavs().some(f=>String(f.id)===String(id))}
function toggleFav(id,name){
  if(!id)return;
  let favs=getFavs();
  if(isFav(id)) favs=favs.filter(f=>String(f.id)!==String(id));
  else favs.push({id:String(id),name:name||''});
  try{localStorage.setItem(FAV_KEY,JSON.stringify(favs))}catch{}
  renderFavBar();
}
function renderFavBar(){
  const bar=document.getElementById('fav-bar');
  if(!bar)return;
  bar.innerHTML=getFavs().map(f=>'<button class="fav-pill team-open" data-tid="'+esc(f.id)+'" data-tname="'+esc(f.name)+'">'+logoImg(f.id,'tlogo')+'<span>'+esc(f.name)+'</span></button>').join('');
}
function teamHeroHtml(tid,tname){
  return '<div class="team-hero"><img src="'+teamLogo(tid,58)+'" alt="" onerror="this.style.visibility=\'hidden\'">'+
    '<h3 id="sheet-title">'+esc(tname)+'</h3>'+
    '<button class="star-btn'+(isFav(tid)?' on':'')+'" data-fav-id="'+(tid||'')+'" data-fav-name="'+esc(tname)+'" aria-label="הוסף למועדפים">'+(isFav(tid)?'★':'☆')+'</button>'+
    '<button class="team-close" onclick="closeTeam()" aria-label="סגור">✕</button></div>';
}
document.addEventListener('click',e=>{
  const s=e.target.closest('[data-fav-id]');
  if(!s)return;
  e.preventDefault();e.stopPropagation();
  toggleFav(s.dataset.favId,s.dataset.favName);
  s.classList.toggle('on',isFav(s.dataset.favId));
  s.textContent=isFav(s.dataset.favId)?'★':'☆';
});
let homeFilter=0, lastTodayGames=[], calGames=null, calDay=0;
const HLV_PRIORITY='4739255';
const hlvDetail=new Map(); /* gid -> {t, game, stats, busy} */
let hlvShownId='';
const HLV_IL_BIG=new Set(['566','567','562','559','565']);
const fetchedDays=new Set();
const dayFetchedAt=new Map();
const STADIUM_FILE=[
  [/בלומפילד|bloomfield/i,'/share/stadiums/bloomfield.jpg'],
  [/סמי.?עופר|sammy.?ofer/i,'/share/stadiums/sammy-ofer.jpg'],
  [/טדי|teddy/i,'/share/stadiums/teddy.jpg'],
  [/טרנר|turner/i,'/share/stadiums/turner.jpg'],
  [/נתניה/i,'/share/stadiums/netanya.jpg'],
  [/המושבה|הברפלד/i,'/share/stadiums/hamoshava.jpg'],
  [/רמת.?גן/i,'/share/stadiums/ramat-gan.jpg']
];
function leagueList(){
  return Object.entries(LEAGUES).filter(([id])=>{
    const n=Number(id);
    return n!==6285 && n!==546;
  }).map(([id,m])=>({id:+id,...m})).sort((a,b)=>b.rank-a.rank);
}
function renderHomeChips(){
  homeFilter=0;
  const box=document.getElementById('home-chips');
  if(box) box.remove();
}
function applyHomeFilter(){
  const el=document.getElementById('live-strip');
  if(!el)return;
  let games=lastTodayGames||[];
  if(homeFilter) games=games.filter(g=>Number(g.competitionId)===homeFilter);
  if(!games.length){
    const nm=(LEAGUES[homeFilter]||{}).name;
hlvRestore(el);
    el.innerHTML='<div class="ticket" style="min-width:260px;text-align:center;color:var(--text-dim);padding:22px 16px;cursor:default">'+(nm?'אין משחקים ב'+nm+' היום':'אין משחקים כרגע — מתעדכן לבד')+'</div>';
    return;
  }
  hlvRestore(el);
  /* v187 (בקשת פיני 29.12): «אל תבחר משחק מרכזי בדף הראשי» — כרטיס «משחק מרכזי» (hlv) לא מוצג יותר */
  hlvClearSlot();
  if(homeFilter){ renderStrip(el,games); return; }
  /* v187: רשימה אחת של משחקי היום, מדורגת לפי העניין לצופה הישראלי, המעניין ביותר למעלה */
  renderRankedHome(el,games);
}
function scoreCell(g,side){
  const val=g[side].score;
  const show=g.started&&val!=null&&val>=0?val:'–';
  const key=g.id+'-'+side;
  const changed=prevScores.has(key)&&prevScores.get(key)!==show&&show!=='–';
  prevScores.set(key,show);
  return '<span class="score-flip '+(changed?'flipping':'')+'">'+show+'</span>';
}
function kickoffOf(g){
  return g.startTime?new Date(g.startTime).toLocaleTimeString('he-IL',{hour:'2-digit',minute:'2-digit',timeZone:TZ}):'';
}
function untilKick(g){
  if(!g.startTime||g.started)return'';
  const start=new Date(g.startTime);
  const ms=start-Date.now();
  if(ms<0)return'';
  const kickYmd=new Intl.DateTimeFormat('en-CA',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit'}).format(start);
  const [ky,km,kd]=kickYmd.split('-').map(Number);
  const days=ymdOffset(ky,km,kd);
  if(days<=0){
    if(ms>=36e5){
      const hhmm=start.toLocaleTimeString('he-IL',{hour:'2-digit',minute:'2-digit',timeZone:TZ});
      return 'היום ב-'+hhmm;
    }
    const m=Math.max(1,Math.round(ms/6e4));
    if(m===1) return 'בעוד דקה';
    if(m===2) return 'בעוד שתי דקות';
    return 'בעוד '+m+' דקות';
  }
  if(days===1) return 'מחר';
  if(days===2) return 'בעוד יומיים';
  return 'בעוד '+days+' ימים';
}
/* v161: verified Israeli stadium → city only. Unknown venues stay empty. */
const IL_VENUE_CITY=[
  [/מרים|miriam|netanya|נתניה/i,'נתניה'],
  [/בלומפילד|bloomfield/i,'תל אביב'],
  [/סמי.?עופר|sammy.?ofer/i,'חיפה'],
  [/הייצוגי|העירוני חיפה|municipal stadium haifa/i,'חיפה'],
  [/teddy|teddi|kollek|קולק|אצטדיון טדי|(?:^|\s)טדי(?:\s|$)/i,'ירושלים'],
  [/טרנר|turner/i,'באר שבע'],
  [/המושבה|hamoshava|ha-?moshava/i,'פתח תקווה'],
  [/הברפלד|haberfeld/i,'ראשון לציון'],
  [/דוח[אה]|doha/i,'סכנין'],
  [/רמת.?גן|ramat.?gan/i,'רמת גן'],
  [/רחובות|rehovot/i,'רחובות'],
  [/נוף.?הגליל|nof.?ha-?galil/i,'נוף הגליל'],
  [/גרין|green stadium/i,'נוף הגליל'],
  [/י["״']א|yud.?alef/i,'אשדוד']
];
function cityFromStadiumName(name){
  const n=String(name||'').replace(/\s+/g,' ').trim();
  if(!n) return '';
  for(const [re,city] of IL_VENUE_CITY) if(re.test(n)) return city;
  return '';
}
function venueCityOf(venue, vName){
  venue=venue||{};
  const from365=venue.city||(venue.location&&(venue.location.name||venue.location.city))||venue.cityName||'';
  if(from365) return String(from365).trim();
  return cityFromStadiumName(vName||venue.name||venue.shortName||venue.stadiumName||'');
}
function statusBadge(g){
  if(g.isLive)return'<div class="match-status live" data-live-clk="'+g.id+'" data-clk-pre="● ">● '+esc(liveClock(g))+'</div>';
  if(g.isStopped||isStoppedGame(g))return'<div class="match-status">'+esc(g.statusText||'מושהה')+'</div>';
  if(g.isDone)return'<div class="match-status done">סיום</div>';
  const t=kickoffOf(g);
  return'<div class="match-status">'+esc(t||g.statusText||'טרם החל')+'</div>';
}
function teamBtn(t,extraCls){
  return '<button type="button" class="team-open '+(extraCls||'')+'" data-tid="'+(t.id||'')+'" data-tname="'+esc(t.name)+'">'+
    logoImg(t.id,'tlogo')+'<span>'+esc(t.name)+'</span></button>';
}
function ticketCardHtml(g){
  const hW=g.isDone&&g.home.score>g.away.score,aW=g.isDone&&g.away.score>g.home.score;
  const hs=g.started&&g.home.score!=null&&g.home.score>=0?g.home.score:'–';
  const as=g.started&&g.away.score!=null&&g.away.score>=0?g.away.score:'–';
  const when=g.isLive
    ? '<span class="tk-when live" data-live-clk="'+g.id+'">'+esc(liveClock(g))+'</span>'
    : (g.isStopped||isStoppedGame(g))
      ? '<span class="tk-when">'+esc(g.statusText||'מושהה')+'</span>'
      : g.isDone
      ? '<span class="tk-when done">סיום</span>'
      : '<span class="tk-when">'+esc(kickoffOf(g)||g.statusText||'')+'</span>';
  const label=esc((g.home.name||'')+' נגד '+(g.away.name||''));
  const row=(t,win,sc)=>'<div class="tk-row"><div class="tk-team'+(win?' winner':'')+'">'+logoImg(t.id,'tlogo')+'<span>'+esc(shortName(t.name))+'</span></div>'+(g.started?'<span class="tk-score">'+sc+'</span>':'')+'</div>';
  const hasTv=!!tvsOf(g).length;
  const showOdds=!!(g.odds&&!g.started);
  const foot=(hasTv||showOdds)
    ? '<div class="tk-foot">'+(hasTv?'<div class="tk-tv">'+tvHtml(g)+'</div>':'<span></span>')+(showOdds?oddsPillsHtml(g.odds):'')+'</div>'
    : '';
  return '<button type="button" class="ticket match-open'+(g.isLive?' live':'')+'" data-gid="'+g.id+'" aria-label="'+label+'">'+
    '<div class="tk-top"><span class="tk-comp">'+esc(g.competition)+'</span></div>'+
    '<div class="tk-main"><div class="tk-teams">'+row(g.home,hW,hs)+row(g.away,aW,as)+'</div>'+when+'</div>'+
    foot+'</button>';
}
function renderStrip(el,games){
  if(!games||!games.length){el.innerHTML='<div class="ticket" style="min-width:260px;text-align:center;color:var(--text-dim);padding:22px 16px;cursor:default">אין משחקים כרגע — מתעדכן לבד</div>';return}
  el.innerHTML=games.map(ticketCardHtml).join('');
  pinStripStart(el);
}
function renderFull(el,games){
  if(el&&el.id==='results-full'){ renderResults(); return; }
  if(!el)return;
  el.innerHTML=(games||[]).map(gameRowHtml).join('');
}
/* האזנה גלובלית ללחיצה על קבוצה → דף קבוצה */
document.addEventListener('click',e=>{
  const b=e.target.closest('.team-open');
  if(!b)return;
  if(b.closest('.match-open')) return;
  e.preventDefault();e.stopPropagation();
  openTeam(b.dataset.tid,b.dataset.tname);
}, true);
function stampUpdated(){}
/* ===================================================
   דף קבוצה — מודאל עם סגל מלא, תמונות ומשחקים
   =================================================== */
const modal=document.getElementById('team-modal');
const sheet=document.getElementById('team-sheet');
modal.addEventListener('click',e=>{if(e.target===modal)closeTeam()});
/* v193: one history entry per sheet level; Back closes the top level only */
function sbbCloseSheetUi(){
  sbbCloseMenu();
  sbbSheetGen++;
  if(sheetStack.length){
    const prev=sheetStack.pop();
    sheet.innerHTML=prev.html;
    sheet.classList.toggle('ov2-sheet', !!prev.html && prev.html.indexOf('data-mtop')>=0);
    sheet.scrollTop=prev.scroll||0;
    openingId=prev.openingId!=null?prev.openingId:null;
    if(prev.detail) lastDetail=prev.detail;
    return;
  }
  openingId=null;
  sheet.classList.remove('ov2-sheet');
  modal.classList.remove('open');
  modal.setAttribute('aria-hidden','true');
  document.body.style.overflow='';
  document.body.classList.remove('sheet-open');
  if(sbbPageY!=null && Math.abs((window.scrollY||0)-sbbPageY)>2) sbbJump(sbbPageY);
  if(lastFocus) try{lastFocus.focus({preventScroll:true})}catch{}
}
function closeTeam(){
  if(!modal.classList.contains('open')) return;
  sbbCloseSheetUi();
  sbbPopLayer();
}
const sheetStack=[];
let sbbSheetGen=0, sbbPageY=null;
function sbbOpenSheet(hash){
  sbbSheetGen++;
  if(!modal.classList.contains('open')){ sheetStack.length=0; sbbDirect=false; sbbPageY=window.scrollY||0; }
  else pushSheet();
  sbbPushLayer(hash);
  return sbbSheetGen;
}
function pushSheet(){
  if(modal.classList.contains('open') && sheet.innerHTML){
    sbbCloseMenu();
    sheetStack.push({html:sheet.innerHTML, scroll:sheet.scrollTop, openingId, hash:location.hash, detail:lastDetail, gen:sbbSheetGen});
  }
}
/* paint a late result into the level that asked for it, even if another level is on top */
function sbbPaint(gen, html, resetScroll){
  if(gen===sbbSheetGen && modal.classList.contains('open')){ sheet.innerHTML=html; if(resetScroll) sheet.scrollTop=0; return true; }
  const lv=sheetStack.find(x=>x.gen===gen);
  if(lv){ lv.html=html; if(resetScroll) lv.scroll=0; }
  return false;
}
let lastFocus=null;
document.addEventListener('keydown',e=>{
  if(!modal.classList.contains('open')||e.key!=='Tab')return;
  const f=[...modal.querySelectorAll('button,a,input,[tabindex]:not([tabindex="-1"])')];
  if(!f.length)return;
  const first=f[0], last=f[f.length-1];
  if(e.shiftKey && document.activeElement===first){e.preventDefault();last.focus()}
  else if(!e.shiftKey && document.activeElement===last){e.preventDefault();first.focus()}
});
async function fetchWiki(tname){
  try{
    const hit=await wikiFindPage(tname, 'club');
    if(!hit)return null;
    const sum=await wikiSummary(hit);
    if(!sum) return null;
    const blob=(sum.desc||'')+' '+(sum.extract||'')+' '+(sum.title||'');
    if(/פירושונים|disambiguation/i.test(blob)) return null;
    if(/אגודת ספורט/i.test(sum.desc||'') && !/מועדון כדורגל/i.test(blob)) return null;
    if(/כדורגלן|footballer|מאמן כדורגל|football manager|שחקן עבר/i.test(sum.desc||'') && !/מועדון|football club/i.test(blob)) return null;
    return sum;
  }catch(e){return null}
}
const wikiPageCache=new Map();
const CLUB_WIKI={
  'מכבי תל אביב':{he:'מכבי תל אביב (כדורגל)',en:'Maccabi Tel Aviv F.C.'},
  'מכבי ת"א':{he:'מכבי תל אביב (כדורגל)',en:'Maccabi Tel Aviv F.C.'},
  'מכבי ת״א':{he:'מכבי תל אביב (כדורגל)',en:'Maccabi Tel Aviv F.C.'},
  'מכבי חיפה':{he:'מכבי חיפה (כדורגל)',en:'Maccabi Haifa F.C.'},
  'הפועל תל אביב':{he:'הפועל תל אביב (כדורגל)',en:'Hapoel Tel Aviv F.C.'},
  'הפועל ת"א':{he:'הפועל תל אביב (כדורגל)',en:'Hapoel Tel Aviv F.C.'},
  'הפועל באר שבע':{he:'הפועל באר שבע',en:'Hapoel Be\'er Sheva F.C.'},
  'הפועל חיפה':{he:'הפועל חיפה',en:'Hapoel Haifa F.C.'},
  'בית"ר ירושלים':{he:'בית"ר ירושלים',en:'Beitar Jerusalem F.C.'},
  'בית׳ר ירושלים':{he:'בית"ר ירושלים',en:'Beitar Jerusalem F.C.'},
  'מכבי נתניה':{he:'מכבי נתניה',en:'Maccabi Netanya F.C.'},
  'בני סכנין':{he:'בני סכנין',en:'Bnei Sakhnin F.C.'},
  'הפועל ירושלים':{he:'הפועל ירושלים (כדורגל)',en:'Hapoel Jerusalem F.C.'},
  'מכבי בני ריינה':{he:'מכבי בני ריינה',en:'Maccabi Bnei Reineh F.C.'},
  'עירוני טבריה':{he:'עירוני טבריה',en:'Ironi Tiberias F.C.'},
  'הפועל פתח תקווה':{he:'הפועל פתח תקווה',en:'Hapoel Petah Tikva F.C.'}
};
const PEOPLE_WIKI={
  'קני מילר':{he:'קני מילר',en:'Kenny Miller'},
  'kenny miller':{he:'קני מילר',en:'Kenny Miller'},
  'ניר קלינגר':{he:'ניר קלינגר',en:'Nir Klinger'},
  'nir klinger':{he:'ניר קלינגר',en:'Nir Klinger'}
};
function wikiNormName(s){
  return String(s||'').replace(/['׳`"״]/g,'"').replace(/[-–]/g,' ').replace(/\s+/g,' ').trim();
}
function clubWikiMapped(name){
  const raw=wikiNormName(name);
  if(CLUB_WIKI[raw]) return CLUB_WIKI[raw];
  if(CLUB_WIKI[name]) return CLUB_WIKI[name];
  const stripped=raw.replace(/\s*\(כדורגל\)\s*/g,'').replace(/\s+F\.?C\.?\s*$/i,'').trim();
  return CLUB_WIKI[stripped]||null;
}
function peopleWikiMapped(name){
  const raw=wikiNormName(name);
  return PEOPLE_WIKI[raw]||PEOPLE_WIKI[raw.toLowerCase()]||PEOPLE_WIKI[String(name||'').toLowerCase()]||null;
}
function wikiBlob(p){ return (p.title||'')+' '+(p.description||'')+' '+(p.excerpt||''); }
function wikiNameHit(title, name){
  const norm=s=>String(s||'').toLowerCase().replace(/['׳`"().]/g,' ').replace(/\s+/g,' ').trim();
  const nt=norm(title), nn=norm(name);
  if(!nn||!nt) return false;
  if(nt===nn || nt.startsWith(nn+' ') || nt.includes(' '+nn+' ') || nt.includes(nn+' (')) return true;
  const toks=nn.split(' ').filter(t=>t.length>2);
  if(!toks.length) return false;
  const last=toks[toks.length-1];
  if(last && !nt.includes(last)) return false;
  if(toks.length>=2) return toks.every(t=>nt.includes(t));
  return nt===toks[0] || nt.startsWith(toks[0]+' ') || nt.includes(' '+toks[0]+' ');
}
async function wikiFindPage(name, kind){
  const isCoach=kind===true||kind==='coach';
  const isClub=kind==='club';
  const key=(isClub?'t:':isCoach?'c:':'p:')+name;
  if(wikiPageCache.has(key)) return wikiPageCache.get(key);
  if(isClub){
    const mapped=clubWikiMapped(name);
    if(mapped){
      const hit={lang:'he',key:mapped.he,title:mapped.he};
      wikiPageCache.set(key,hit);
      return hit;
    }
  }else{
    const mapped=peopleWikiMapped(name);
    if(mapped){
      const hit={lang:'he',key:mapped.he,title:mapped.he};
      wikiPageCache.set(key,hit);
      return hit;
    }
  }
  const tries=isClub
    ?[{lang:'he',q:name+' (כדורגל)'},{lang:'he',q:name+' מועדון כדורגל'},{lang:'he',q:name},{lang:'en',q:name+' football club'},{lang:'en',q:name+' F.C.'}]
    :isCoach
    ?[{lang:'he',q:name+' מאמן כדורגל'},{lang:'he',q:name+' מאמן'},{lang:'en',q:name+' football manager'},{lang:'en',q:name+' football coach'}]
    :[{lang:'he',q:name+' כדורגלן'},{lang:'he',q:name+' כדורגל'},{lang:'en',q:name+' footballer'},{lang:'en',q:name+' football'}];
  for(const t of tries){
    try{
      const s=await fetch('https://'+t.lang+'.wikipedia.org/w/rest.php/v1/search/page?q='+encodeURIComponent(t.q)+'&limit=8');
      const sd=await s.json();
      const pages=sd.pages||[];
      const notDis=p=>{
        const b=wikiBlob(p);
        if(/פירושונים|disambiguation|תלבושת/i.test(b)) return false;
        if(isClub && /אגודת ספורט/i.test(p.description||'') && !/מועדון כדורגל|football club/i.test(b)) return false;
        return true;
      };
      let page=null;
      if(isClub){
        page=pages.find(p=>notDis(p) && wikiNameHit(p.title, name) && /מועדון|football club|association football|F\.C|כדורגל/i.test(wikiBlob(p)) && !/כדורגלן|footballer|מאמן|manager|שחקן עבר|אגודת ספורט/i.test((p.description||'')+(p.excerpt||'')))
          || pages.find(p=>notDis(p) && wikiNameHit(p.title, name) && /מועדון כדורגל|football club|F\.C/i.test(wikiBlob(p)));
      }else if(isCoach){
        page=pages.find(p=>notDis(p) && wikiNameHit(p.title, name) && /מאמן|manager|coach|כדורגלן|footballer/i.test(wikiBlob(p)))
          || pages.find(p=>notDis(p) && wikiNameHit(p.title, name) && !/מועדון כדורגל|football club|אגודת ספורט/i.test(wikiBlob(p)));
      }else{
        page=pages.find(p=>notDis(p) && wikiNameHit(p.title, name) && /כדורגלן|footballer|soccer player|שחקן|מאמן/i.test(wikiBlob(p)))
          || pages.find(p=>notDis(p) && wikiNameHit(p.title, name) && !/מועדון כדורגל|football club|אגודת ספורט/i.test(wikiBlob(p)));
      }
      if(page&&page.key){
        const hit={lang:t.lang,key:page.key,title:page.title};
        wikiPageCache.set(key,hit);
        return hit;
      }
    }catch(e){}
  }
  wikiPageCache.set(key,null);
  return null;
}
async function toHebrewHit(hit){
  if(!hit||hit.lang==='he') return hit;
  try{
    const j=await (await fetch('https://'+hit.lang+'.wikipedia.org/w/api.php?action=query&prop=langlinks&lllang=he&titles='+encodeURIComponent(hit.title||hit.key)+'&format=json&origin=*')).json();
    const pages=(j.query&&j.query.pages)||{};
    const ll=(Object.values(pages)[0]||{}).langlinks;
    if(ll&&ll[0]&&ll[0]['*']) return {lang:'he',key:ll[0]['*'],title:ll[0]['*']};
  }catch(e){}
  return hit;
}
async function wikiSummary(hit){
  const r=await fetch('https://'+hit.lang+'.wikipedia.org/api/rest_v1/page/summary/'+encodeURIComponent(hit.key));
  const w=await r.json();
  if(!w||!w.extract)return null;
  if(w.type==='disambiguation' || /פירושונים/i.test(w.title||'')) return null;
  return{title:w.title,desc:w.description||'',extract:w.extract,
    img:(w.originalimage&&w.originalimage.source)||(w.thumbnail&&w.thumbnail.source)||'',
    url:(w.content_urls&&w.content_urls.desktop&&w.content_urls.desktop.page)||'',
    lang:hit.lang,key:hit.key};
}
function wikiLines(el){
  const html=String(el.innerHTML||'').replace(/<br\s*\/?>/gi,'\n').replace(/<sup[\s\S]*?<\/sup>/gi,'').replace(/<style[\s\S]*?<\/style>/gi,'');
  const d=document.createElement('div'); d.innerHTML=html;
  return (d.textContent||'').split('\n').map(s=>s.replace(/\s+/g,' ').trim()).filter(s=>s && !s.startsWith('.mw-parser') && s.length<80);
}
function wikiImgSrc(img){
  if(!img)return'';
  let u=img.getAttribute('data-src')||img.getAttribute('src')||'';
  const srcset=img.getAttribute('srcset')||img.getAttribute('data-srcset')||'';
  if(srcset){
    const last=srcset.split(',').pop().trim().split(/\s+/)[0];
    if(last) u=last;
  }
  if(u.startsWith('//')) u='https:'+u;
  if(!u || /^(data:|blob:)/i.test(u) || /1px|transparent|spacer/i.test(u)) return '';
  if(u.startsWith('/')) u='https://upload.wikimedia.org'+u;
  return u.replace(/\/\d+px-/,'/40px-');
}
function wikiClubFromTd(td){
  const imgs=[...td.querySelectorAll('img')].map(wikiImgSrc).filter(Boolean);
  const lines=wikiLines(td);
  return {club:lines.join(' '), logo:imgs[0]||'', logos:imgs};
}
function parseSoccerTable(table){
  const rows=[...table.querySelectorAll(':scope > tbody > tr, :scope > tr')];
  const out=[];
  const data=rows.filter(r=>r.querySelectorAll(':scope > td').length>=2);
  if(!data.length)return out;
  if(data.length===1){
    const tds=[...data[0].querySelectorAll(':scope > td')];
    const cols=tds.map(wikiLines);
    const logos=tds.map(td=>[...td.querySelectorAll('img')].map(wikiImgSrc).filter(Boolean));
    if(cols[0] && /^(שנים|Years|Team|מועדונים)$/i.test(cols[0][0]||'')) return out;
    const n=Math.max(...cols.map(c=>c.length));
    for(let i=0;i<n;i++) out.push({years:cols[0][i]||'', club:(cols[1]&&cols[1][i])||'', apps:(cols[2]&&cols[2][i])||'', logo:(logos[1]&&logos[1][i])||''});
    return out;
  }
  for(const r of data){
    const tds=[...r.querySelectorAll(':scope > td')];
    const t=tds.map(td=>wikiLines(td).join(' '));
    if(t.length>=2 && !/^(שנים|Years|מועדונים|Team|Apps)$/i.test(t[0])){
      const cell=wikiClubFromTd(tds[1]||tds[0]);
      const any=[...r.querySelectorAll('img')].map(wikiImgSrc).filter(Boolean)[0]||'';
      out.push({years:t[0], club:cell.club||t[1], apps:t[2]||'', logo:cell.logo||any||''});
    }
  }
  return out;
}
function parseWikiInfobox(html){
  const doc=new DOMParser().parseFromString(html,'text/html');
  const box=doc.querySelector('table.infobox');
  if(!box)return {facts:[],sections:[]};
  const facts=[], sections=[];
  const skip=/חתימה|signature|מדלי|medal|ויקיפדיה/i;
  const titleMap={
    'מועדוני נוער':'נוער','youth career':'נוער','youth clubs':'נוער',
    'מועדונים מקצועיים כשחקן':'קריירת מועדונים','senior career':'קריירת מועדונים',
    'נבחרת לאומית כשחקן':'נבחרת','international career':'נבחרת','national team':'נבחרת',
    'קריירת אימון':'קריירת אימון','managerial career':'קריירת אימון','תפקידי אימון':'קריירת אימון',
    'teams managed':'קריירת אימון'
  };
  const rows=[...box.querySelectorAll(':scope > tbody > tr, :scope > tr')];
  rows.forEach(tr=>{
    const th=tr.querySelector(':scope > th');
    const td=tr.querySelector(':scope > td');
    const nested=tr.querySelector('table.infobox-soccer-nowrap') || (tr.querySelectorAll(':scope > td table').length?tr.querySelector('td table'):null);
    if(th && (!td || Number(th.colSpan||th.getAttribute('colspan')||1)>=2 || tr.children.length===1)){
      const raw=(th.textContent||'').replace(/\*+/g,'').trim();
      if(skip.test(raw) || /תלבושת|kit|honou?rs|פרסים|עיטורים/i.test(raw)) return;
      const mapped=titleMap[raw.toLowerCase()]||titleMap[raw]||(/נוער|youth/i.test(raw)?'נוער':/נבחרת|international/i.test(raw)?'נבחרת':/אימון|מאמן|manag|coach/i.test(raw)?'קריירת אימון':/מועדון|senior|career/i.test(raw)?'קריירת מועדונים':raw);
      sections.push({title:mapped, rows:[]});
      return;
    }
    if(nested && sections.length){
      const parsed=parseSoccerTable(nested);
      if(parsed.length) sections[sections.length-1].rows.push(...parsed);
      return;
    }
    if(th && td){
      const k=(th.textContent||'').replace(/\s+/g,' ').trim();
      const v=wikiLines(td).join(' · ');
      if(k && v && !skip.test(k) && !/חתימה/.test(k)) facts.push({k,v});
    }
  });
  return {facts, sections:sections.filter(s=>s.rows.length && !/תלבושת|kit/i.test(s.title))};
}
async function fetchWikiCareer(name, isCoach){
  try{
    let hit=await wikiFindPage(name, !!isCoach);
    if(!hit)return null;
    hit=await toHebrewHit(hit);
    const parseBox=async h=>{
      const j=await (await fetch('https://'+h.lang+'.wikipedia.org/w/api.php?action=parse&page='+encodeURIComponent(h.title||h.key)+'&prop=text&section=0&redirects=1&format=json&origin=*')).json();
      const html=j&&j.parse&&j.parse.text&&(j.parse.text['*']||j.parse.text);
      return html?parseWikiInfobox(html):{facts:[],sections:[]};
    };
    const [sum, parsed]=await Promise.all([
      wikiSummary(hit),
      parseBox(hit).catch(()=>({facts:[],sections:[]}))
    ]);
    if((!parsed.sections||!parsed.sections.length) && hit.lang==='he'){
      try{
        const en=await wikiFindPage(name, isCoach?'coach':'player');
        if(en && en.lang==='en' && wikiNameHit(en.title, name)){
          const extra=await parseBox(en);
          if(extra&&extra.sections&&extra.sections.length) parsed.sections=extra.sections;
        }
      }catch(e){}
    }
    const out=Object.assign({facts:[],sections:[]}, sum||{}, parsed, {lang:hit.lang});
    if(out.lang!=='he'){
      out.extract='';
      out.desc='';
    }
    return out;
  }catch(e){return null}
}
function careerHtml(wiki){
  if(!wiki||!wiki.sections||!wiki.sections.length)return'';
  return wiki.sections.map(sec=>
    '<div class="pos-title" style="padding-inline:18px">'+esc(sec.title)+'</div>'+
    '<div class="glass career-box">'+sec.rows.filter(r=>r.club && !/סה.?כ|total|^-+$/i.test(r.club)).map(r=>{
      const fb=esc(r.logo||ntFlag(r.club)||'');
      let logo='';
      if(r.tid) logo='<img class="clogo" src="'+teamLogo(r.tid)+'" alt="" width="22" height="22" loading="lazy" referrerpolicy="no-referrer" data-fallback="'+fb+'" onerror="clubLogoErr(this)">';
      else if(r.logo||ntFlag(r.club)) logo='<img class="clogo" src="'+(r.logo||ntFlag(r.club))+'" alt="" width="22" height="22" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">';
      const name=r.tid
        ? '<button type="button" class="team-open" data-tid="'+r.tid+'" data-tname="'+esc(r.club)+'" style="background:none;border:none;padding:0;font:inherit;color:inherit;font-weight:700;text-align:right">'+esc(r.club)+'</button>'
        : esc(r.club);
      return '<div class="career-row'+(logo?'':' no-logo')+'"><span class="cy">'+esc(r.years)+'</span>'+logo+'<span class="cn">'+name+'</span><span class="ca">'+esc(r.apps)+'</span></div>';
    }).join('')+'</div>'
  ).join('');
}
async function openTeam(tid,tname){
  if(!modal.classList.contains('open')) lastFocus=document.activeElement;
  const gen=sbbOpenSheet(); openingId=null; sheet.classList.remove('ov2-sheet'); sheet.scrollTop=0;
  modal.classList.add('open'); modal.setAttribute('aria-hidden','false');
  document.body.style.overflow='hidden';
  document.body.classList.add('sheet-open');
  sheet.innerHTML=teamHeroHtml(tid,tname)+kickLoader();
  const wikiPromise=fetchWiki(tname);
  let teamGames=[...(calGames||[]), ...(lastTodayGames||[])].filter(g=>g&&(String(g.home.id)===String(tid)||String(g.away.id)===String(tid)));
  try{
    const raw=await fetchJson(API_BASE+'/games/?'+COMMON+'&competitors='+tid+'&startDate='+dateStr(-3)+'&endDate='+dateStr(40)+'&showOdds=true', 5*60*1000);
    (raw&&raw.games||[]).forEach(x=>{
      const hid=(x.homeCompetitor||{}).id, aid=(x.awayCompetitor||{}).id;
      if(String(hid)!==String(tid) && String(aid)!==String(tid)) return;
      teamGames.push(mapGame(x));
    });
  }catch(e){}
  const seenG=new Set();
  teamGames=teamGames.filter(g=>{
    if(!g||!g.id||seenG.has(String(g.id))) return false;
    seenG.add(String(g.id)); return true;
  });
  const nowT=Date.now()-90*60*1000;
  const upcoming=teamGames.filter(g=>g.isLive || (!g.isDone && g.startTime && new Date(g.startTime).getTime()>=nowT))
    .sort((a,b)=>new Date(a.startTime||0)-new Date(b.startTime||0)).slice(0,8);
  const recent=teamGames.filter(g=>g.isDone).sort((a,b)=>new Date(b.startTime||0)-new Date(a.startTime||0)).slice(0,5);
  /* סגל מלא */
  const data=await fetchJson(API_BASE+'/squads/?'+COMMON+'&competitors='+tid);
  let athletes=null;
  if(data){
    const sq=(data.squads&&data.squads[0])||data;
    athletes=sq.athletes||sq.players||null;
  }
  const wiki=await wikiPromise;
  let html=teamHeroHtml(tid,tname);
  if(wiki){
    html+='<div class="glass wiki-card">'+
      (wiki.img?'<img class="wiki-banner" src="'+esc(wiki.img)+'" alt="" loading="lazy" onerror="this.remove()">':'')+
      '<div class="wiki-body">'+
      (wiki.desc?'<div class="wiki-desc">'+esc(wiki.desc)+'</div>':'')+
      '<div class="wiki-extract">'+esc(wiki.extract)+'</div>'+
      (wiki.url?'<a class="wiki-link" href="'+esc(wiki.url)+'" target="_blank" rel="noopener">לערך המלא בוויקיפדיה ←</a>':'')+
      '</div></div>';
  }
  /* משחקים קרובים */
  if(upcoming.length){
    html+='<div class="pos-title">משחקים קרובים</div>'+
      '<section class="glass league-group" style="margin-top:4px">'+upcoming.map(gameRowHtml).join('')+'</section>';
  }
  if(recent.length){
    html+='<div class="pos-title">תוצאות אחרונות</div>'+
      '<section class="glass league-group" style="margin-top:4px">'+recent.map(gameRowHtml).join('')+'</section>';
  }
  /* סגל לפי תפקידים — שוער → הגנה → קישור → התקפה */
  if(athletes&&athletes.length){
    const groupOf=a=>{
      const pid=Number((a.position&&a.position.id)||a.positionId||0);
      if(pid===1) return {ord:0,title:'שוערים',role:'שוער'};
      if(pid===2) return {ord:1,title:'הגנה',role:'מגן'};
      if(pid===3) return {ord:2,title:'קישור',role:'קשר'};
      if(pid===4) return {ord:3,title:'התקפה',role:'חלוץ'};
      const p=String((a.position&&(a.position.name||a.position.shortName))||a.positionName||a.formationPosition||'').toLowerCase();
      if(/שוער|goalkeeper|^gk$/.test(p)) return {ord:0,title:'שוערים',role:'שוער'};
      if(/בלם|מגן|הגנה|defen|full[- ]?back|centre-?back|center back|\bcb\b|\blb\b|\brb\b|wing[- ]?back/.test(p)) return {ord:1,title:'הגנה',role:'מגן'};
      if(/קשר|קישור|midfield|מקשר/.test(p)) return {ord:2,title:'קישור',role:'קשר'};
      if(/חלוץ|התקפ|forward|striker|winger|attack|wing/.test(p)) return {ord:3,title:'התקפה',role:'חלוץ'};
      return {ord:4,title:'שחקנים',role:''};
    };
    const byPos=new Map();
    for(const a of athletes){
      const g=groupOf(a);
      if(!byPos.has(g.title)) byPos.set(g.title,{ord:g.ord,role:g.role,list:[]});
      byPos.get(g.title).list.push(a);
    }
    const order=['שוערים','הגנה','קישור','התקפה','שחקנים'];
    order.filter(t=>byPos.has(t)).forEach(title=>{
      const pack=byPos.get(title);
      const list=pack.list.slice().sort((a,b)=>{
        const na=Number(a.jerseyNum??a.jerseyNumber); const nb=Number(b.jerseyNum??b.jerseyNumber);
        const aOk=na>0, bOk=nb>0;
        if(aOk&&bOk) return na-nb;
        if(aOk) return -1; if(bOk) return 1;
        return String(a.name||'').localeCompare(String(b.name||''),'he');
      });
      html+='<div class="pos-title">'+esc(title)+' ('+list.length+')</div><div class="squad-grid">'+
        list.map(a=>{
          const nm=a.name||(a.athlete&&a.athlete.name)||'?';
          const aid=a.id||(a.athlete&&a.athlete.id)||null;
          const num=a.jerseyNumber??a.jerseyNum??'';
          const role=pack.role||((a.position&&a.position.name)||'');
          return '<button type="button" class="glass player-card player-open" data-aid="'+(aid||'')+'" data-aname="'+esc(nm)+'">'+
            playerImg(aid,nm,56)+
            '<div class="pname">'+esc(nm)+'</div>'+
            '<div class="ppos">'+(num!==''&&Number(num)>0?'#'+num+' · ':'')+esc(role)+'</div></button>';
        }).join('')+'</div>';
    });
  }else{
    html+='<div class="glass state-msg" style="margin-bottom:24px">אין סגל זמין</div>';
  }
  sbbPaint(gen,html,true);
}
window.closeTeam=closeTeam;

/* ===================================================
   משחק מרכזי — באנר + דף מלא עם הרכבים בתלת-ממד
   =================================================== */
let featuredGame=null;
function renderFeaturedBanner(){
  const b=document.getElementById('featured-banner');
  const shell=document.getElementById('featured-shell');
  if(!b) return;
  if(!featuredGame){
    b.style.display='none';
    if(shell) shell.hidden=true;
    return;
  }
  const g=featuredGame;
  const when=g.started
    ? (g.isLive?liveClock(g):((g.isStopped||isStoppedGame(g))?(g.statusText||'מושהה'):'סיום'))
    : (kickoffOf(g)||untilKick(g)||g.statusText||'');
  const score=g.started
    ? '<div class="fb-score">'+(g.home.score??0)+'–'+(g.away.score??0)+
      '<span class="min" data-live-clk="'+g.id+'">'+esc(g.isLive?liveClock(g):((g.isStopped||isStoppedGame(g))?(g.statusText||'מושהה'):'סיום'))+'</span></div>'
    : '';
  b.innerHTML=
    '<div class="fb-copy">'+
      '<div class="fb-title">'+esc(g.competition||'המשחק המרכזי')+'</div>'+
      '<div class="fb-names">'+esc(shortName(g.home.name,16))+' <span>נגד</span> '+esc(shortName(g.away.name,16))+'</div>'+
      (when?'<p class="fb-when">'+esc(when)+'</p>':'')+
      '<span class="pill-cta">לסקירת המשחק</span>'+
    '</div>'+
    '<div class="fb-visual">'+
      logoImg(g.home.id,'fb-logo')+
      logoImg(g.away.id,'fb-logo')+
      score+
    '</div>';
  b.style.display='flex';
  if(shell) shell.hidden=false;
  b.onclick=()=>openMatch(String(g.id));
}
function formationRows(count,formationStr){
  let rows=(formationStr||'').split(/[-\u2013]/).map(n=>parseInt(n)).filter(n=>n>0);
  const sum=rows.reduce((a,b)=>a+b,0);
  if(!rows.length||sum!==count-1){
    rows=count===11?[4,3,3]:count>=9?[3,3,count-7]:[Math.max(count-1,1)];
  }
  return rows;
}
function memberIndex(game){
  const map=new Map();
  (game&&game.members||[]).forEach(m=>{
    if(!m)return;
    [m.id,m.athleteId].forEach(id=>{
      if(id==null)return;
      map.set(id,m);
      map.set(String(id),m);
    });
  });
  return map;
}
function athleteOf(memMap,id){
  if(!memMap||id==null)return{id:id||'',name:''};
  const m=memMap.get(id)||memMap.get(String(id))||memMap.get(Number(id));
  return {id:(m&&(m.athleteId||m.id))||id||'', name:(m&&(m.name||m.shortName))||''};
}
function enrichLineupMember(m, memMap){
  const info=(memMap&&(memMap.get(m.id)||memMap.get(String(m.id))||memMap.get(m.athleteId)||memMap.get(String(m.athleteId))))||{};
  return{
    id:info.athleteId||m.athleteId||info.id||m.id||null,
    pid:m.id,
    name:String(m.name||info.name||info.shortName||'').replace(/`/g,"'"),
    num:m.jerseyNumber??info.jerseyNumber??m.jerseyNum??info.jerseyNum??'',
    captain:!!(m.isCaptain||m.captain||info.isCaptain||info.captain),
    pos:(m.position&&m.position.name)||'',
    formPos:(m.formation&&m.formation.name)||'',
    doubtful:!!m.isDoubtful || /ספק|Doubt|שאלה/i.test(m.statusText||''),
    status:m.status??m.statusId??1,
    statusText:m.statusText||'',
    reason:m.reason||m.unavailableReason||m.injuryName||(m.injury&&(m.injury.reason||m.injury.name||m.injury.type))||'',
    injuryName:(m.injury&&(m.injury.reason||m.injury.name||m.injury.type))||m.injuryName||'',
    susp:(m.suspension&&(m.suspension.name||m.suspension.text||m.suspension.reason))||'',
    yard:m.yardFormation||null,
    stats:m.stats||info.stats||[]
  };
}
function statOf(p,type){
  const s=(p.stats||[]).find(x=>x.type===type);
  if(!s)return 0;
  const raw=String(s.value||'0');
  const pair=raw.match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+)/);
  if(pair)return +pair[1];
  const n=parseFloat(raw);
  return isNaN(n)?0:n;
}
function ratePlayer(p){
  const gk=/שוער|GK|Goal/i.test(p.pos||p.formPos||'');
  let r=gk?6.2:6.45;
  r+=statOf(p,27)*1.15;
  r+=statOf(p,26)*0.7;
  r+=statOf(p,76)*0.35;
  r+=statOf(p,4)*0.12;
  r+=statOf(p,46)*0.1;
  r+=statOf(p,41)*0.08;
  r+=statOf(p,23)*0.22;
  r+=statOf(p,87)*0.25;
  r+=Math.min(0.3,statOf(p,54)*0.08);
  r+=Math.min(0.25,statOf(p,39)*0.06);
  r-=statOf(p,36)*0.15;
  r-=statOf(p,42)*0.04;
  if(gk) r-=statOf(p,35)*0.35;
  return Math.round(Math.max(4.2,Math.min(9.9,r))*10)/10;
}
function rateClass(r){return r>=8?'hi':r>=7?'ok':r>=6.5?'mid':'lo'}
let lastMatchCtx=null;
let lastDetail=null;
let abroadLoadedAt=0;
let lastAbroadMatches=[];
let abroadLoading=false;
function parseMinute(t){
  const s=String(t||'');
  const m=s.match(/(\d+)/);
  const extra=s.match(/\+\s*(\d+)/);
  return (m?+m[1]:0)+(extra?+extra[1]:0);
}
function xgChartHtml(shots,totH,totA){
  if(!shots||!shots.length)return'';
  const pts=shots.map(s=>({m:parseMinute(s.time),xg:+s.xg||0,n:s.competitorNum})).sort((a,b)=>a.m-b.m);
  const maxM=Math.max(45,...pts.map(p=>p.m),1);
  let h=0,a=0;
  const H=[[0,0]],A=[[0,0]];
  /* v193: scale the curves so they end on the same xG totals shown in the table */
  if(totH!=null&&totA!=null){
    const sh=xgFromShots(shots,1), sa=xgFromShots(shots,2);
    pts.forEach(p=>{ const s=p.n===1?sh:sa; p.xg=s?p.xg*((p.n===1?totH:totA)/s):0; });
  }
  pts.forEach(p=>{
    if(p.n===1){h+=p.xg;H.push([p.m,h]);A.push([p.m,a])}
    else {a+=p.xg;A.push([p.m,a]);H.push([p.m,h])}
  });
  if(totH!=null&&totA!=null){ h=+totH||0; a=+totA||0; }
  H.push([maxM,h]);A.push([maxM,a]);
  const maxY=Math.max(h,a,0.4);
  const W=320,Ht=118;
  const xy=(m,v)=>[(m/maxM)*(W-18)+8, Ht-14-(v/maxY)*(Ht-28)];
  const path=arr=>'M '+arr.map(p=>xy(p[0],p[1]).map(n=>n.toFixed(1)).join(' ')).join(' L ');
  return '<div class="glass xg-wrap"><div class="st-lab">xG לפי דקה</div>'+
    '<svg class="xg-svg" viewBox="0 0 '+W+' '+Ht+'" aria-label="גרף שערים צפויים">'+
    '<line x1="8" y1="'+(Ht-14)+'" x2="'+(W-8)+'" y2="'+(Ht-14)+'" stroke="rgba(244,246,248,.12)"/>'+
    '<path d="'+path(H)+'" fill="none" stroke="#F5C518" stroke-width="2.2" stroke-linejoin="round"/>'+
    '<path d="'+path(A)+'" fill="none" stroke="#93B5FF" stroke-width="2.2" stroke-linejoin="round"/>'+
    '<text x="8" y="14" fill="#F5C518" font-size="11" font-family="Heebo">'+h.toFixed(2)+'</text>'+
    '<text x="'+(W-8)+'" y="14" text-anchor="end" fill="#93B5FF" font-size="11" font-family="Heebo">'+a.toFixed(2)+'</text>'+
    '</svg></div>';
}
function ratingsHtml(homeL,awayL,g){
  const pack=(lu,team)=>(lu&&lu.players||[]).filter(p=>p.stats&&p.stats.length>2).map(p=>({p,r:ratePlayer(p),team}));
  const all=[...pack(homeL,g.home),...pack(awayL,g.away)].sort((a,b)=>b.r-a.r);
  if(!all.length){lastMatchCtx=null;return''}
  lastMatchCtx={byId:new Map(all.map(x=>[String(x.p.id),x])),game:g};
  const motm=all[0];
  const top=all.slice(0,8);
  return '<button type="button" class="glass motm player-open" data-aid="'+(motm.p.id||'')+'" data-aname="'+esc(motm.p.name)+'">'+playerImg(motm.p.id,motm.p.name,44)+
    '<div><span class="tag">שחקן המשחק</span><div style="font-weight:800;margin-top:4px">'+esc(motm.p.name)+'</div>'+
    '<div style="font-size:.72rem;color:var(--text-dim)">'+esc(motm.team.name)+' · '+motm.r.toFixed(1)+'</div></div></button>'+
    '<div class="glass rate-list">'+top.map(x=>
      '<button type="button" class="rate-row player-open" data-aid="'+(x.p.id||'')+'" data-aname="'+esc(x.p.name)+'" style="width:100%;background:none;border:none;color:inherit;text-align:right">'+
      '<span class="rv '+rateClass(x.r)+'">'+x.r.toFixed(1)+'</span>'+playerImg(x.p.id,x.p.name,28)+
      '<span style="flex:1;font-weight:700">'+esc(x.p.name)+'</span>'+
      '<span style="font-size:.68rem;color:var(--text-dim)">'+esc(shortPlayerName(x.team.name))+'</span></button>'
    ).join('')+'</div>';
}
function extractLineup(comp, memMap){
  const l=comp&&comp.lineups;
  if(!l)return null;
  const members=l.members||l.athletes||(Array.isArray(l)?l:null);
  if(!members||!members.length)return null;
  const st=m=>Number(m.statusId??m.status??0);
  const starters=members.filter(m=>st(m)===1).slice(0,11).map(m=>enrichLineupMember(m,memMap));
  const bench=members.filter(m=>st(m)===2).map(m=>enrichLineupMember(m,memMap));
  const missing=members.filter(m=>{
    const s=st(m);
    return s===3||/Missing|חסר|פצוע|מושהה|מושעה/i.test(m.statusText||'');
  }).map(m=>enrichLineupMember(m,memMap));
  const coachRaw=members.find(m=>st(m)===4||/Management|מאמן|Coach/i.test(m.statusText||'')||(m.formation&&/מאמן|Coach/i.test(m.formation.name||'')));
  if(!starters.length && !bench.length && !missing.length && !coachRaw) return null;
  return{
    formation:l.formation||'',
    probable:!!(l.isProbable||/משוער|Expected|Probable/i.test(l.status||'')),
    status:l.status||'',
    players:starters,
    bench, missing,
    coach:coachRaw?enrichLineupMember(coachRaw,memMap):null
  };
}
function squadAthletes(tid){
  if(!tid)return Promise.resolve([]);
  return fetchJson(API_BASE+'/squads/?'+COMMON+'&competitors='+tid, 30*60*1000).then(data=>{
    const sq=(data&&data.squads&&data.squads[0])||data||{};
    return sq.athletes||sq.players||[];
  }).catch(()=>[]);
}
function mergeSquadNames(lineup, athletes){
  if(!lineup||!athletes||!athletes.length) return lineup;
  const byId=new Map();
  athletes.forEach(a=>{
    if(!a)return;
    const id=a.id||(a.athlete&&a.athlete.id);
    if(id==null)return;
    byId.set(id,a); byId.set(String(id),a);
  });
  const fill=p=>{
    const a=byId.get(p.id)||byId.get(String(p.id));
    if(!a)return p;
    if(!p.name) p.name=a.name||(a.athlete&&a.athlete.name)||'';
    if(p.num===''||p.num==null) p.num=a.jerseyNum??a.jerseyNumber??'';
    if(!p.pos) p.pos=(a.position&&(a.position.name||a.position.shortName))||a.positionName||'';
    return p;
  };
  lineup.players=(lineup.players||[]).map(fill);
  lineup.bench=(lineup.bench||[]).map(fill);
  lineup.missing=(lineup.missing||[]).map(fill);
  if(lineup.coach) lineup.coach=fill(lineup.coach);
  return lineup;
}
function athleteToPlayer(a){
  if(!a) return null;
  const pos=(a.position&&(a.position.name||a.position.shortName))||a.positionName||'';
  const formPos=(a.formationPosition&&a.formationPosition.name)||'';
  return {id:a.id, name:a.name||a.shortName||'', num:a.jerseyNum??a.jerseyNumber??'', pos:String(pos), formPos:String(formPos), doubtful:false, status:1, statusText:'Starting', yard:null};
}
function posBucket(p){
  const s=String((p&&(p.formPos||p.pos))||'');
  if(/שוער|GK|Goal/i.test(s)) return 'gk';
  if(/מגן|בלם|Def|Back/i.test(s)) return 'def';
  if(/קשר|Mid/i.test(s)) return 'mid';
  if(/חלוץ|Forw|Wing|Striker|קיצוני/i.test(s)) return 'fwd';
  return 'other';
}
const lastLineupCache=new Map();
async function fetchLastTeamLineup(tid, skipGid){
  if(!tid) return {last:null, appear:new Map()};
  const key=String(tid)+':'+String(skipGid||'');
  const hit=lastLineupCache.get(key);
  if(hit && Date.now()-hit.t<8*60*1000) return hit.data;
  try{
    const raw=await fetchJson(API_BASE+'/games/?'+COMMON+'&sports=1&competitions=42&competitors='+tid+'&startDate='+dateStr(-21)+'&endDate='+dateStr(1), 8*60*1000);
    const belongs=x=>{
      if(!x||x.statusGroup!==4||String(x.id)===String(skipGid)) return false;
      const hid=x.homeCompetitor&&x.homeCompetitor.id;
      const aid=x.awayCompetitor&&x.awayCompetitor.id;
      return String(hid)===String(tid)||String(aid)===String(tid);
    };
    let pool=(raw&&raw.games||[]).filter(belongs).sort((a,b)=>new Date(b.startTime||0)-new Date(a.startTime||0));
    if(!pool.length){
      const raw2=await fetchJson(API_BASE+'/games/?'+COMMON+'&sports=1&competitors='+tid+'&startDate='+dateStr(-21)+'&endDate='+dateStr(1), 8*60*1000);
      pool=(raw2&&raw2.games||[]).filter(belongs).sort((a,b)=>new Date(b.startTime||0)-new Date(a.startTime||0));
    }
    pool=pool.slice(0,2);
    const appear=new Map();
    let last=null;
    for(const x of pool){
      const data=await fetchJson(API_BASE+'/game/?'+COMMON+'&gameId='+x.id, 20*60*1000);
      const gm=data&&(data.game||((data.games||[])[0]));
      if(!gm) continue;
      const isHome=String((gm.homeCompetitor||{}).id)===String(tid);
      const isAway=String((gm.awayCompetitor||{}).id)===String(tid);
      if(!isHome && !isAway) continue;
      const memMap=memberIndex(gm);
      const lu=extractLineup(isHome?gm.homeCompetitor:gm.awayCompetitor, memMap);
      if(!lu) continue;
      const bump=(p,w)=>{ if(p&&p.id!=null) appear.set(String(p.id),(appear.get(String(p.id))||0)+w); };
      (lu.players||[]).forEach(p=>bump(p,3));
      (lu.bench||[]).forEach(p=>bump(p,1));
      if(!last && (lu.players||[]).filter(p=>p&&p.name).length>=7) last=lu;
    }
    const data={last, appear};
    lastLineupCache.set(key,{t:Date.now(), data});
    return data;
  }catch(e){
    return {last:null, appear:new Map()};
  }
}
function predictLineup(pack, athletes, currentLu){
  const miss=new Set(((currentLu&&currentLu.missing)||[]).map(p=>String(p.id)));
  const appear=(pack&&pack.appear)||new Map();
  const last=pack&&pack.last;
  const used=new Set();
  const keep=[];
  const pool=(athletes||[]).map(athleteToPlayer).filter(p=>p&&p.id&&p.name&&!miss.has(String(p.id)));
  pool.sort((a,b)=>(appear.get(String(b.id))||0)-(appear.get(String(a.id))||0));
  const take=(bucket)=>{
    const i=pool.findIndex(p=>!used.has(String(p.id)) && (!bucket || posBucket(p)===bucket));
    if(i<0) return null;
    const n=pool[i];
    used.add(String(n.id));
    return n;
  };
  if(last&&last.players&&last.players.length){
    for(const slot of last.players){
      if(!slot) continue;
      const sid=String(slot.id||'');
      if(sid && !miss.has(sid)){
        used.add(sid);
        keep.push(Object.assign({}, slot, {status:1, statusText:'Starting'}));
        continue;
      }
      const n=take(posBucket(slot))||take(null);
      if(n) keep.push(Object.assign({}, n, {yard:slot.yard||null, formPos:slot.formPos||n.formPos, pos:slot.pos||n.pos}));
    }
  }
  while(keep.length<11){
    const n=take(null);
    if(!n) break;
    keep.push(n);
  }
  if(keep.length<7) return currentLu||null;
  const bench=[], bUsed=new Set(keep.map(p=>String(p.id)));
  const benchSrc=[...((last&&last.bench)||[]), ...pool];
  for(const p of benchSrc){
    if(!p||p.id==null) continue;
    const id=String(p.id);
    if(bUsed.has(id)||miss.has(id)) continue;
    bUsed.add(id);
    bench.push(Object.assign({}, p, {status:2, statusText:'Substitute'}));
    if(bench.length>=8) break;
  }
  return {
    formation:(last&&last.formation)||'4-3-3',
    probable:true,
    fromPredict:true,
    status:'משוער',
    players:keep.slice(0,11),
    bench,
    missing:(currentLu&&currentLu.missing)||[],
    coach:(last&&last.coach)||(currentLu&&currentLu.coach)||null
  };
}
function shortPlayerName(name){
  const p=String(name||'').trim().split(/\s+/).filter(Boolean);
  if(!p.length)return'';
  if(p.length===1)return p[0];
  const prev=p[p.length-2];
  if(p.length>=3 && /^(בן|בר|אבו|אל|דה|ואן|די|לה|סן|דל)$/.test(prev)) return prev+' '+p[p.length-1];
  return p[p.length-1];
}
function layoutPitch(players,side,formation){
  const band=side==='home'?{y0:54,y1:91}:{y0:9,y1:46};
  const isGk=p=>/שוער|GK|Goal/i.test(String((p&&(p.formPos||p.pos))||''));
  let pts=[];
  const yardKeys=new Set(players.filter(p=>p.yard&&(p.yard.fieldLine!=null||p.yard.fieldSide!=null)).map(p=>p.yard.fieldLine+':'+p.yard.fieldSide));
  const hasYard=yardKeys.size>0&&yardKeys.size>=players.length-2;
  if(hasYard){
    players.forEach(p=>{
      const fl=p.yard&&p.yard.fieldLine!=null?Number(p.yard.fieldLine):50;
      const fs=p.yard&&p.yard.fieldSide!=null?Number(p.yard.fieldSide):50;
      const x=side==='home'?12+(fs/100)*76:12+((100-fs)/100)*76;
      const y=side==='home'?band.y1-(fl/100)*(band.y1-band.y0):band.y0+(fl/100)*(band.y1-band.y0);
      pts.push({p,x,y});
    });
  }else{
    const rank=p=>{
      const s=String(p.formPos||p.pos||'');
      if(/שוער|GK|Goal/i.test(s)) return 0;
      if(/בלם|מגן|Back|Defender/i.test(s)) return 1;
      if(/קשר|Mid/i.test(s)) return 2;
      return 3;
    };
    const sorted=[...players].sort((a,b)=>rank(a)-rank(b));
    const counts=formationRows(sorted.length,formation);
    const rows=[];
    let idx=0;
    /* formationRows assumes one goalkeeper before the outfield rows */
    if(sorted[idx]&&(rank(sorted[idx])===0||counts.reduce((a,b)=>a+b,0)===sorted.length-1)) rows.push([sorted[idx++]]);
    counts.forEach(cnt=>{
      const slice=sorted.slice(idx,idx+cnt);
      if(slice.length) rows.push(slice);
      idx+=cnt;
    });
    if(idx<sorted.length) rows.push(sorted.slice(idx));
    const rn=Math.max(rows.length,1);
    rows.forEach((ps,r)=>{
      const t=rn===1?0:r/(rn-1);
      const y=side==='home'?band.y1-t*(band.y1-band.y0):band.y0+t*(band.y1-band.y0);
      ps.forEach((p,i)=>{
        let x=ps.length===1?50:13+(i/(ps.length-1))*74;
        if(side==='away') x=100-x;
        pts.push({p,x,y});
      });
    });
  }
  const minX=16, minY=11;
  for(let it=0; it<10; it++){
    for(let i=0;i<pts.length;i++){
      for(let j=i+1;j<pts.length;j++){
        if(isGk(pts[i].p)||isGk(pts[j].p)) continue;
        let dx=pts[j].x-pts[i].x; const dy=pts[j].y-pts[i].y;
        if(!dx&&!dy) dx=0.5;
        const nx=dx/minX, ny=dy/minY;
        const d=Math.hypot(nx,ny)||0.01;
        if(d<1){
          const push=(1-d)*0.45;
          pts[i].x-=(nx/d)*push*minX; pts[i].y-=(ny/d)*push*minY;
          pts[j].x+=(nx/d)*push*minX; pts[j].y+=(ny/d)*push*minY;
        }
      }
    }
    pts.forEach(pt=>{
      pt.x=Math.max(10,Math.min(90,pt.x));
      pt.y=Math.max(band.y0,Math.min(band.y1,pt.y));
    });
  }
  return pts;
}
function pitchSide(lineup,side){
  const players=(lineup.players||[]).slice(0,11);
  const html=[];
  const pts=layoutPitch(players,side,lineup.formation);
  pts.forEach(({p,x,y})=>{
    const has=p.stats&&p.stats.length>2;
    const rt=has?ratePlayer(p):null;
    html.push('<button type="button" class="pp '+side+' player-open'+(p.doubtful?' doubt':'')+'" data-aid="'+(p.id||'')+'" data-aname="'+esc(p.name||'')+'" style="left:'+x+'%;top:'+y+'%;z-index:'+Math.round(y)+'">'+
      '<span class="pp-face">'+playerImg(p.id,p.name,42)+
      (p.num!==''&&p.num!=null?'<span class="pn-num">'+esc(String(p.num))+'</span>':'')+
      (p.captain?'<span class="pp-cap" title="קפטן">C</span>':'')+
      (rt!=null?'<span class="rt '+rateClass(rt)+'">'+rt.toFixed(1)+'</span>':'')+
      (p.doubtful?'<span class="pp-doubt">ספק</span>':'')+
      '</span>'+
      '<div class="pn">'+esc(shortPlayerName(p.name||''))+'</div></button>');
  });
  return html.join('');
}
/* ===== בונה דף משחק מלא (משותף למרכזי ולכל משחק) ===== */
function matchHeroHtml(g, game){
  if(typeof ov2HeroHtml==='function') return ov2HeroHtml(g, game);
  const statusHtml=g.isLive?'<div class="fx-status live" data-live-clk="'+g.id+'" data-clk-pre="● ">\u25CF '+esc(liveClock(g))+'</div>'
    :(g.isStopped||isStoppedGame(g))?'<div class="fx-status">'+esc(g.statusText||'מושהה')+'</div>'
    :g.isDone?'<div class="fx-status">המשחק הסתיים</div>'
    :'<div class="fx-status">'+(g.startTime?new Date(g.startTime).toLocaleString('he-IL',{weekday:'long',hour:'2-digit',minute:'2-digit',timeZone:TZ}):esc(g.statusText))+(untilKick(g)?' · '+untilKick(g):'')+'</div>';
  const mid=g.started?(g.away.score??0)+' - '+(g.home.score??0):'VS';
  const lu='';
  return '<div class="glass fx-hero"><div class="fx-comp">'+esc(g.competition)+(g.roundNum?' · מחזור '+g.roundNum:'')+'</div>'+
    '<div class="fx-row">'+
    '<button type="button" class="fx-team team-open" data-tid="'+(g.home.id||'')+'" data-tname="'+esc(g.home.name)+'"><img src="'+teamLogo(g.home.id,52)+'" alt="" onerror="this.style.visibility=\'hidden\'"><span class="n">'+esc(g.home.name)+'</span></button>'+
    '<div class="fx-mid">'+mid+'</div>'+
    '<button type="button" class="fx-team team-open" data-tid="'+(g.away.id||'')+'" data-tname="'+esc(g.away.name)+'"><img src="'+teamLogo(g.away.id,52)+'" alt="" onerror="this.style.visibility=\'hidden\'"><span class="n">'+esc(g.away.name)+'</span></button>'+
    '</div>'+statusHtml+lu+'</div>';
}
function recentPulse(recent, teamId){
  const list=(recent||[]).filter(sbbPlayed).slice(0,5);
  let gf=0,ga=0,w=0,d=0,l=0,cs=0;
  const lines=list.map(rg=>{
    const h=rg.homeCompetitor||{}, a=rg.awayCompetitor||{};
    const isHome=String(h.id)===String(teamId);
    const my=isHome?Number(h.score):Number(a.score);
    const op=isHome?Number(a.score):Number(h.score);
    gf+=my||0; ga+=op||0;
    if(my>op) w++; else if(my<op) l++; else d++;
    if(op===0) cs++;
    return {cls:my>op?'w':my<op?'l':'d', txt:my+'–'+op, opp:shortName(isHome?(a.name||''):(h.name||''),10), oppId:isHome?a.id:h.id};
  });
  const n=list.length||1;
  return {n:list.length, gf, ga, w, d, l, cs, avgGf:(list.length?(gf/n).toFixed(1):'—'), avgGa:(list.length?(ga/n).toFixed(1):'—'), lines};
}
function formDots(recent, teamId){
  recent=(recent||[]).filter(sbbPlayed);
  if(!recent.length)return'';
  return '<div class="form-row" dir="ltr">'+recent.slice(0,5).map(rg=>{
    const h=rg.homeCompetitor||{},a=rg.awayCompetitor||{};
    const isHome=String(h.id)===String(teamId);
    const my=isHome?h.score:a.score, op=isHome?a.score:h.score;
    const w=rg.winner;
    let cls='d',ch='ת';
    if(w===-1||(my===op)){cls='d';ch='ת'}
    else if((isHome&&w===1)||(!isHome&&w===2)||(my>op)){cls='w';ch='נ'}
    else {cls='l';ch='ה'}
    return '<span class="form-dot '+cls+'">'+ch+'</span>';
  }).join('')+'</div>';
}
function h2hMeetingsOf(g, meetings){
  const hid=String(g.home&&g.home.id), aid=String(g.away&&g.away.id);
  return (meetings||[]).filter(m=>{
    if(!m||String(m.id)===String(g.id)) return false;
    const h=m.homeCompetitor||{}, a=m.awayCompetitor||{};
    const ids=new Set([String(h.id),String(a.id)]);
    if(!ids.has(hid)||!ids.has(aid)) return false;
    return sbbPlayed(m);
  }).sort((x,y)=>new Date(y.startTime||0)-new Date(x.startTime||0));
}
/* v193: only games that were actually played (365 sends -1 for scheduled ones) */
function sbbPlayed(m){
  if(!m) return false;
  const h=m.homeCompetitor||{}, a=m.awayCompetitor||{};
  if(h.score==null||a.score==null||!(Number(h.score)>=0)||!(Number(a.score)>=0)) return false;
  if(m.statusGroup!=null && Number(m.statusGroup)!==4) return false;
  if(isStoppedGame(m)) return false;
  return !(m.startTime && new Date(m.startTime).getTime()>Date.now());
}
function h2hRowHtml(m){
  const h=m.homeCompetitor||{}, a=m.awayCompetitor||{};
  const dt=m.startTime?new Date(m.startTime).toLocaleDateString('he-IL',{year:'numeric',month:'short',day:'numeric',timeZone:TZ}):'';
  const comp=m.competitionDisplayName||'';
  return '<div class="h2h-row">'+
    '<span class="h2h-home">'+esc(shortName(h.name||'',16))+'</span>'+
    '<span class="num" dir="ltr">'+(a.score??'-')+' – '+(h.score??'-')+'</span>'+
    '<span class="h2h-away">'+esc(shortName(a.name||'',16))+'</span></div>'+
    (dt||comp?'<div class="h2h-meta">'+esc([dt,comp].filter(Boolean).join(' · '))+'</div>':'');
}
const ABSENCE_HE={
  missing:'חסר', out:'לא ישחק', unavailable:'לא ישחק', 'not available':'לא ישחק',
  injured:'פצוע', injury:'פצוע', 'long-term injury':'פצוע', 'long term injury':'פצוע',
  doubtful:'בספק', doubt:'בספק', questionable:'בספק', 'fitness doubt':'בספק',
  suspended:'מושעה', suspension:'מושעה', disciplinary:'מושעה',
  'red card':'מושעה', 'red-card':'מושעה', 'yellow card':'מושעה',
  ineligible:'לא כשיר', 'cup-tied':'לא כשיר', cuptied:'לא כשיר', 'cup tied':'לא כשיר',
  illness:'מחלה', sick:'מחלה', virus:'מחלה', flu:'מחלה', covid:'מחלה', 'covid-19':'מחלה',
  personal:'אישי', family:'אישי', 'personal reasons':'אישי', 'family reasons':'אישי',
  'international duty':'נבחרת', international:'נבחרת', 'national team':'נבחרת',
  rest:'מנוחה', rotation:'מנוחה', 'not in squad':'לא בסגל', 'not in the squad':'לא בסגל'
};
function heAbsenceLabel(raw){
  const s=String(raw||'').replace(/[_]+/g,' ').replace(/\s+/g,' ').trim();
  if(!s) return '';
  const hit=ABSENCE_HE[s.toLowerCase()];
  if(hit) return hit;
  if(/[\u0590-\u05FF]/.test(s) && !/[A-Za-z]{4,}/.test(s)) return s;
  return '';
}
function missMeta(p){
  const status=String(p.statusText||'').replace(/\s+/g,' ').trim();
  const detail=String(p.injuryName||p.reason||p.susp||'').replace(/\s+/g,' ').trim();
  const t=(status+' '+detail+' '+(p.doubtful?'doubtful':'')).replace(/\s+/g,' ').trim();
  let ico='🚫', cat='';
  if(/Disciplinary|כרטיס|red card|אדום|מושהה|מושעה|suspend/i.test(t)) { ico:'🟥'; cat='מושעה'; }
  else if(/פצוע|injur|כאב|knee|hamstring|ankle|muscle|fracture|קרע|שריר|קרסול|ברך/i.test(t)) { ico='🩹'; cat='פצוע'; }
  else if(/ספק|doubt|question/i.test(t)||p.doubtful) { ico='❓'; cat='בספק'; }
  else if(/לא כשיר|ineligib|cup[- ]tied/i.test(t)) { ico='⛔'; cat='לא כשיר'; }
  else if(/חופשה|personal|משפח|family/i.test(t)) { ico='🏠'; cat='אישי'; }
  else if(/illness|sick|virus|covid|מחלה/i.test(t)) { ico='🤒'; cat='מחלה'; }
  else if(/international|national team|נבחרת/i.test(t)) { ico='🌍'; cat='נבחרת'; }
  const heDetail=heAbsenceLabel(detail);
  const heStatus=heAbsenceLabel(status);
  const lab=heDetail||cat||heStatus||(status&&!/^missing$/i.test(status)?status:'חסר');
  return {ico, lab};
}
function missItemHtml(p, teamName){
  const m=missMeta(p);
  return '<button type="button" class="glass bench-item player-open" data-aid="'+(p.id||'')+'" data-aname="'+esc(p.name)+'">'+
    playerImg(p.id,p.name,36)+
    '<span>'+esc(p.name)+'<span class="ev-sub">'+esc(teamName)+'</span></span>'+
    '<span class="miss-why" title="'+esc(m.lab)+'">'+m.ico+' '+esc(m.lab)+'</span></button>';
}
function keyPlayersHtml(g, game, homeL, awayL){
  const starterIds=new Set();
  const squadIds=new Set();
  const missIds=new Set();
  [homeL,awayL].forEach(lu=>{
    (lu&&lu.players||[]).forEach(p=>{ if(p&&p.id){ starterIds.add(String(p.id)); squadIds.add(String(p.id)); } });
    (lu&&lu.bench||[]).forEach(p=>{ if(p&&p.id) squadIds.add(String(p.id)); });
    (lu&&lu.missing||[]).forEach(p=>{ if(p&&p.id) missIds.add(String(p.id)); });
  });
  const ranked=[];
  const cats=((game&&game.topPerformers&&game.topPerformers.categories)||[]);
  const prefer=/דירוג|ציון|rating|שער|goal|בישול|assist|key player|מפתח|כיבוש/i;
  cats.forEach((c,i)=>{
    const w=prefer.test(c.name||'')?22-i:3-i;
    [['homePlayer',g.home],['awayPlayer',g.away]].forEach(([k,team])=>{
      const p=c[k]; if(!p||!p.name) return;
      const aid=String(p.athleteId||p.id||'');
      if(missIds.has(aid)) return;
      if(squadIds.size && aid && !squadIds.has(aid)) return;
      const st=(p.stats||[]).slice(0,2).map(s=>[(s.name||''),(s.value||'')].filter(Boolean).join(' ')).filter(Boolean).join(' · ');
      ranked.push({id:p.athleteId||p.id,name:p.name,team,stat:st||c.name||'',w:w+(starterIds.has(aid)?10:0),starter:starterIds.has(aid)});
    });
  });
  if(homeL||awayL){
    const fromXi=(lu,team)=>(lu&&lu.players||[]).filter(p=>p&&p.name).map(p=>{
      const r=ratePlayer(p);
      const has=p.stats&&p.stats.length>2;
      return {id:p.id,name:p.name,team,stat:has?r.toFixed(1):'',w:(has?6+r:1),starter:true};
    });
    ranked.push(...fromXi(homeL,g.home), ...fromXi(awayL,g.away));
  }
  const best=new Map();
  ranked.forEach(x=>{
    const k=String(x.id||x.name);
    const prev=best.get(k);
    if(!prev || x.w>prev.w) best.set(k,x);
  });
  const perTeam={};
  [...best.values()].sort((a,b)=>b.w-a.w).forEach(x=>{
    const tid=String(x.team&&x.team.id||x.team&&x.team.name);
    const arr=perTeam[tid]||[];
    if(arr.length>=2) return;
    arr.push(x); perTeam[tid]=arr;
  });
  const picks=[].concat(...Object.values(perTeam)).slice(0,4);
  if(!picks.length) return '';
  return '<div class="pos-title" style="padding-inline:18px">שחקני מפתח</div><div class="stars-grid">'+
    picks.map(x=>
      '<button type="button" class="glass star-card player-open" data-aid="'+(x.id||'')+'" data-aname="'+esc(x.name||'')+'">'+
      playerImg(x.id,x.name,56)+
      '<div class="sn">'+esc(x.name||'')+'</div>'+
      '<div class="sp">'+esc(x.team.name)+(x.stat?(' · '+x.stat):'')+'</div></button>'
    ).join('')+'</div>';
}
function benchList(lineup){
  if(!lineup||!lineup.bench||!lineup.bench.length)return'';
  return lineup.bench.map(p=>
    '<button class="glass bench-item player-open" data-aid="'+(p.id||'')+'" data-aname="'+esc(p.name||'')+'">'+
    playerImg(p.id,p.name,36)+
    '<span>'+(p.num!==''&&p.num!=null?'<b>'+esc(String(p.num))+'</b> ':'')+esc(p.name||'')+
    (p.pos?'<span class="ev-sub">'+esc(p.pos)+'</span>':'')+'</span></button>'
  ).join('');
}
function shotMapHtml(shots,g,memMap){
  if(!shots||!shots.length)return'';
  const pitch=
    '<svg viewBox="0 0 70 108" preserveAspectRatio="none" aria-hidden="true">'+
    '<rect width="70" height="108" fill="#123020"/>'+
    '<rect x="1" y="1" width="68" height="106" fill="none" stroke="rgba(242,244,248,.55)" stroke-width="0.7"/>'+
    '<line x1="1" y1="54" x2="69" y2="54" stroke="rgba(242,244,248,.45)" stroke-width="0.5"/>'+
    '<circle cx="35" cy="54" r="9" fill="none" stroke="rgba(242,244,248,.45)" stroke-width="0.5"/>'+
    '<circle cx="35" cy="54" r="0.8" fill="rgba(242,244,248,.7)"/>'+
    '<rect x="13" y="1" width="44" height="16.5" fill="none" stroke="rgba(242,244,248,.5)" stroke-width="0.5"/>'+
    '<rect x="22" y="1" width="26" height="6" fill="none" stroke="rgba(242,244,248,.5)" stroke-width="0.5"/>'+
    '<circle cx="35" cy="12" r="0.7" fill="rgba(242,244,248,.7)"/>'+
    '<rect x="13" y="90.5" width="44" height="16.5" fill="none" stroke="rgba(242,244,248,.5)" stroke-width="0.5"/>'+
    '<rect x="22" y="101" width="26" height="6" fill="none" stroke="rgba(242,244,248,.5)" stroke-width="0.5"/>'+
    '<circle cx="35" cy="96" r="0.7" fill="rgba(242,244,248,.7)"/>'+
    '<rect x="29" y="0" width="12" height="1.4" fill="none" stroke="rgba(242,244,248,.8)" stroke-width="0.6"/>'+
    '<rect x="29" y="106.6" width="12" height="1.4" fill="none" stroke="rgba(242,244,248,.8)" stroke-width="0.6"/>'+
    '</svg>';
  const dots=shots.map(s=>{
    const line=Math.max(4,Math.min(96, Number(s.line)||50));
    const side=Math.max(3,Math.min(97, Number(s.side)||50));
    const home=s.competitorNum===1;
    const x=home?line:(100-line);
    const y=home?(100-side):side;
    const oid=s.outcome&&s.outcome.id;
    const oname=(s.outcome&&s.outcome.name)||'';
    const goal=oid===0||/גול|Goal/i.test(oname);
    const on=oid===2||/הצלה|Save/i.test(oname);
    const blk=oid===4||/נחסמ|Block/i.test(oname);
    const size=goal?12: Math.max(7, Math.min(11, 6+Number(s.xg||0)*10));
    const who=athleteOf(memMap,s.playerId);
    const kind=goal?'goal':on?'on':blk?'blk':'off';
    const title=esc((s.time||'')+' '+(who.name||'')+' xG '+(s.xg||'')+' · '+oname);
    const cls='shot-dot '+(home?'home':'away')+' '+kind+(who.id?' player-open':'');
    return '<button type="button" class="'+cls+'"'+(who.id?' data-aid="'+who.id+'" data-aname="'+esc(who.name)+'"':'')+
      ' style="left:'+x+'%;top:'+y+'%;width:'+size+'px;height:'+size+'px" title="'+title+'"></button>';
  }).join('');
  return '<div class="pos-title" style="padding-inline:18px">מפת בעיטות</div>'+
    '<div class="shot-pitch">'+
    '<div class="shot-end">'+logoImg(g.away.id,'tlogo')+esc(g.away.name)+'</div>'+
    '<div class="shot-field">'+pitch+dots+'</div>'+
    '<div class="shot-end">'+logoImg(g.home.id,'tlogo')+esc(g.home.name)+'</div>'+
    '</div>'+
    '<div class="shot-leg">'+
    '<span><i style="background:var(--lime)"></i>גול</span>'+
    '<span><i style="background:var(--gold)"></i>למסגרת</span>'+
    '<span><i style="background:transparent;border:2px solid var(--gold);box-sizing:border-box"></i>מחוץ</span>'+
    '<span><i style="background:var(--gold);border-radius:2px"></i>נחסם</span>'+
    '</div>';
}
function teamStatBag(comp){
  const bag={};
  const mem=(comp&&comp.lineups&&comp.lineups.members)||[];
  for(const m of mem){
    for(const s of (m.stats||[])){
      const t=s.type;
      if(!bag[t]) bag[t]={n:0,ok:0,att:0,name:s.name};
      const raw=String(s.value==null?'':s.value);
      const pair=raw.match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/);
      if(pair){ bag[t].ok+=+pair[1]; bag[t].att+=+pair[2]; bag[t].n+=+pair[1]; }
      else { const n=parseFloat(raw); if(!isNaN(n)) bag[t].n+=n; }
    }
  }
  return bag;
}
function stNum(bag,type){return (bag[type]&&bag[type].n)||0}
function xgFromShots(shots,num){
  return (shots||[]).filter(s=>Number(s.competitorNum)===num).reduce((a,s)=>a+(parseFloat(s.xg)||0),0);
}
/* Official 365 team statistics (/game/stats/). Summing per-player stats is wrong for a team:
   player stat 25 is woodwork (not corners), touches are not possession, and games without
   per-player stats (cups, Liga Alef) rendered as all zeros. */
const teamGameStats=new Map();
function loadTeamGameStats(g, ttl, expect){
  if(!g||!g.id||(!g.started&&!g.isLive&&!g.isDone)) return Promise.resolve(null);
  const key=String(g.id);
  const url=API_BASE+'/game/stats/?'+COMMON+'&games='+g.id;
  const get=async n=>{ const d=await fetchJson(url+(n?'&_='+Date.now()+n:g.isLive?'&_='+Math.floor(Date.now()/ttl):''), ttl).catch(()=>null); return (d&&Array.isArray(d.statistics))?d.statistics:[]; };
  const job=(async()=>{
    let list=await get(0);
    /* 365 now and then answers with an empty body for a game that has stats */
    for(let n=1;!list.length&&expect&&n<=2;n++) list=await get(n);
    return list;
  })().then(list=>{
    if(!list.length) return null;
    const bags={};
    for(const s of list){
      const n=parseFloat(String(s.value==null?'':s.value));
      if(!isFinite(n)) continue;
      (bags[String(s.competitorId)]=bags[String(s.competitorId)]||{})[s.id]=n;
    }
    teamGameStats.set(key,bags);
    return bags;
  }).catch(()=>null);
  return Promise.race([job,new Promise(r=>setTimeout(()=>r(null),4000))]);
}
function matchStatModel(g, game, c){
  const bags=teamGameStats.get(String(g&&g.id));
  const hid=String((game&&game.homeCompetitor&&game.homeCompetitor.id)||(g.home&&g.home.id));
  const aid=String((game&&game.awayCompetitor&&game.awayCompetitor.id)||(g.away&&g.away.id));
  const H=(bags&&bags[hid])||{}, A=(bags&&bags[aid])||{};
  const has=id=>H[id]!=null||A[id]!=null;
  const pair=id=>has(id)?[H[id]||0,A[id]||0]:null;
  const {hBag,aBag}=c;
  const players=Object.keys(hBag).length+Object.keys(aBag).length>0;
  const calc=c.touchH+c.touchA+c.xgH+c.xgA+c.shH+c.shA+c.shots>0;
  const official=(H[10]||0)+(A[10]||0)+(H[3]||0)+(A[3]||0)+(H[8]||0)+(A[8]||0)>0;
  if(!official&&!calc) return null;
  const pick=(id,h,a,ok)=>official&&has(id)?pair(id):(ok?[h,a]:null);
  const fromBag=(id,t)=>pick(id,stNum(hBag,t),stNum(aBag,t),players);
  let xg=official&&(H[76]||A[76])?pair(76):((c.xgH+c.xgA)?[c.xgH,c.xgA]:null);
  let poss=(official&&(H[10]||A[10]))?pair(10):(c.touchH+c.touchA?[c.possH,c.possA]:null);
  const sh=pick(3,c.shH,c.shA,calc), sot=pick(4,c.sotH,c.sotA,calc);
  let off=fromBag(5,5);
  /* some feeds send 0-0 for shots off target although other shots were taken */
  if(off&&!players&&!off[0]&&!off[1]&&sh&&sot&&(sh[0]+sh[1])>(sot[0]+sot[1])) off=null;
  let pass=(c.passH!=null||c.passA!=null)?[c.passH||0,c.passA||0]:null;
  if(official&&H[21]>0&&A[21]>0&&has(19)) pass=[Math.round((H[19]||0)/H[21]*100),Math.round((A[19]||0)/A[21]*100)];
  const rows=[
    ['שערים צפויים (xG)',xg,2,'xg'],
    ['שליטה בכדור %',poss,0,'poss'],
    ['בעיטות',sh,0,'sh'],
    ['בעיטות למסגרת',sot,0],
    ['בעיטות מחוץ',off,0],
    ['קרנות',official?pair(8):null,0],
    ['עבירות',fromBag(12,42),0],
    ['נבדלים',fromBag(9,9),0],
    ['דיוק מסירות %',pass,0],
    ['הצלות',fromBag(23,23),0],
    ['כרטיסים צהובים',pick(1,c.yH,c.yA,true),0],
    ['כרטיסים אדומים',(official&&(H[2]||A[2]))?pair(2):null,0],
    ['התקפות',(official&&!players&&(H[11]||A[11]))?pair(11):null,0],
    ['בעיטות חופשיות',(official&&!players&&has(13)&&!has(12))?pair(13):null,0]
  ].filter(r=>r[1]).map(r=>({label:r[0],h:r[1][0],a:r[1][1],dec:r[2]||undefined,k:r[3]}));
  let bc=null;
  const scored=[Math.round(stNum(hBag,87)),Math.round(stNum(aBag,87))];
  const missed=fromBag(36,36);
  if(official?has(24):players){
    const m=(missed||[0,0]).map(Math.round);
    const tot=(official&&has(24))?pair(24):[0,1].map(i=>Math.max(scored[i]+m[i],Math.round(stNum(i?aBag:hBag,24))));
    const consistent=players&&[0,1].every(i=>scored[i]+m[i]===tot[i]);
    bc={tot,scored:consistent?scored:null,missed:missed?m:null};
  }
  return {rows,xg:xg||[0,0],poss:poss||[0,0],sh:sh||[0,0],bc};
}
function seedBigChanceBags(bc,hBag,aBag){
  if(!bc) return;
  [[hBag,0],[aBag,1]].forEach(([b,i])=>{ const s=(bc.scored||[0,0])[i]; b[87]={n:s}; b[24]={n:bc.tot[i]-s}; b[36]={n:(bc.missed||[0,0])[i]}; });
}
function trimBigChances(html,bc){
  if(!bc) return '';
  return html.replace(/<div class="glass bc-cell"><div class="k">(הובקעו|הוחמצו)<\/div>.*?<\/div><\/div>/g,(x,k)=>(k==='הובקעו'?bc.scored:bc.missed)?x:'');
}
function teamStatModelArgs(hBag,aBag,shots,cards){
  const shotOnly=shots.filter(s=>s.type===0 || s.xg!=null);
  const touchH=stNum(hBag,45), touchA=stNum(aBag,45), t=touchH+touchA;
  const possH=t?Math.round(touchH/t*100):0;
  const isSot=s=>s.outcome&&(s.outcome.id===0||s.outcome.id===2||/גול|הצלה|Goal|Save/i.test(s.outcome.name||''));
  const n=(k,f)=>shotOnly.filter(s=>s.competitorNum===k&&(!f||f(s))).length;
  return {hBag,aBag,touchH,touchA,possH,possA:t?100-possH:0,shots:shotOnly.length,
    passH:hBag[19]&&hBag[19].att?Math.round(hBag[19].ok/hBag[19].att*100):null,
    passA:aBag[19]&&aBag[19].att?Math.round(aBag[19].ok/aBag[19].att*100):null,
    xgH:stNum(hBag,76)||xgFromShots(shotOnly,1), xgA:stNum(aBag,76)||xgFromShots(shotOnly,2),
    shH:stNum(hBag,3)||n(1), shA:stNum(aBag,3)||n(2),
    sotH:stNum(hBag,4)||n(1,isSot), sotA:stNum(aBag,4)||n(2,isSot),
    yH:cards('h',/צהוב|Yellow/i), yA:cards('a',/צהוב|Yellow/i)};
}
function buildMatchStats(g, game, memMap){
  const hBag=teamStatBag(game&&game.homeCompetitor);
  const aBag=teamStatBag(game&&game.awayCompetitor);
  const shots=(game&&game.chartEvents&&game.chartEvents.events)||[];
  const shotOnly=shots.filter(s=>s.type===0 || s.xg!=null);
  const evs=(game&&game.events)||[];
  const cards=(side,re)=>evs.filter(e=>{
    const n=((e.eventType&&e.eventType.name)||'')+((e.eventType&&e.eventType.subTypeName)||'');
    const isH=String(e.competitorId)===String(g.home.id);
    return re.test(n) && (side==='h'?isH:!isH);
  }).length;
  const model=matchStatModel(g, game, teamStatModelArgs(hBag,aBag,shots,cards));
  if(!model){
    return {html:'', strip:'', has:false};
  }
  const [xgH,xgA]=model.xg, [possH,possA]=model.poss, [shH,shA]=model.sh;
  const fmt=(v,dec)=>dec?Number(v).toFixed(dec):String(Math.round(v));
  const row=(label,hv,av,dec)=>{
    const h=+hv||0,a=+av||0,t=h+a;
    const hp=t? (h/t*100) : 50;
    const ap=t? (a/t*100) : 50;
    return '<div class="st-row"><div class="st-lab">'+label+'</div><div class="st-nums">'+
      '<b class="h">'+fmt(h,dec)+'</b>'+
      '<div class="st-track"><i class="af" style="width:'+ap+'%"></i><i class="hf" style="width:'+hp+'%"></i></div>'+
      '<b class="a">'+fmt(a,dec)+'</b></div></div>';
  };
  const rows=model.rows.map(r=>row(r.label,r.h,r.a,r.dec)).join('');
  const hasK=k=>model.rows.some(r=>r.k===k);
  const strip='<div class="live-strip-stats">'+
    (!hasK('xg')?'':'<div class="glass ls-cell"><div class="k">xG</div><div class="v"><span>'+fmt(xgH,2)+'</span><span>'+fmt(xgA,2)+'</span></div></div>')+
    (!hasK('poss')?'':'<div class="glass ls-cell"><div class="k">שליטה</div><div class="v"><span>'+possH+'%</span><span>'+possA+'%</span></div></div>')+
    (!hasK('sh')?'':'<div class="glass ls-cell"><div class="k">בעיטות</div><div class="v"><span>'+Math.round(shH)+'</span><span>'+Math.round(shA)+'</span></div></div>')+
    '</div>';
  const map=shotMapHtml(shots,g,memMap);
  const head='<div class="st-head">'+
    '<span>'+logoImg(g.home.id,'tlogo')+esc(g.home.name)+'</span>'+
    '<span>'+logoImg(g.away.id,'tlogo')+esc(g.away.name)+'</span></div>';
  /* the cells below read types 24+87 (total), 87 (scored) and 36 (missed) */
  seedBigChanceBags(model.bc,hBag,aBag);
  let bc='<div class="bc-row">'+
    '<div class="glass bc-cell"><div class="k">מצבים גדולים</div><div class="v" dir="ltr">'+Math.round(stNum(aBag,24)+stNum(aBag,87))+' – '+Math.round(stNum(hBag,24)+stNum(hBag,87))+'</div></div>'+
    '<div class="glass bc-cell"><div class="k">הובקעו</div><div class="v" dir="ltr">'+Math.round(stNum(aBag,87))+' – '+Math.round(stNum(hBag,87))+'</div></div>'+
    '<div class="glass bc-cell"><div class="k">הוחמצו</div><div class="v" dir="ltr">'+Math.round(stNum(aBag,36))+' – '+Math.round(stNum(hBag,36))+'</div></div>'+
    '</div>';
  bc=trimBigChances(bc,model.bc);
  return {html:'<div class="glass st-box">'+head+rows+'</div>'+xgChartHtml(shotOnly.filter(s=>+s.xg>0),xgH,xgA)+bc+map, strip:'', has:true, live:true};
}
async function loadPreMatchBundle(g){
  try{
    const rowsP=g.competitionId?fetchStandings(g.competitionId,false).catch(()=>null):Promise.resolve(null);
    const h2hP=fetchJson(API_BASE+'/games/h2h/?'+COMMON+'&gameId='+g.id, 120000).then(d=>d&&d.game).catch(()=>null);
    const to=ms=>new Promise(r=>setTimeout(()=>r(null),ms));
    const [rows,h2hGame]=await Promise.all([
      Promise.race([rowsP, to(6000)]),
      Promise.race([h2hP, to(6000)])
    ]);
    return {rows:rows||null, h2hGame:h2hGame||null};
  }catch(e){ return {rows:null,h2hGame:null}; }
}
function preMatchStatsHtml(g, game, bundle){
  const rows=(bundle&&bundle.rows)||[];
  const h2hGame=bundle&&bundle.h2hGame;
  const hr=rows.find(r=>String(r.id)===String(g.home.id));
  const ar=rows.find(r=>String(r.id)===String(g.away.id));
  const meetings=(h2hGame&&h2hGame.h2hGames)||[];
  const doneH2h=h2hMeetingsOf(g, meetings);
  const rec=h2hRecord(doneH2h, g.home.id);
  const last=doneH2h[0];
  const homeRecent=(h2hGame&&h2hGame.homeCompetitor&&h2hGame.homeCompetitor.recentGames)||[];
  const awayRecent=(h2hGame&&h2hGame.awayCompetitor&&h2hGame.awayCompetitor.recentGames)||[];
  const formH=homeRecent.length?formDots(homeRecent,g.home.id):(hr&&hr.form?'<div class="form-row" dir="ltr">'+formFromStr(hr.form).map(f=>'<span class="form-dot '+(f.ch==='נ'?'w':f.ch==='ה'?'l':'d')+'">'+f.ch+'</span>').join('')+'</div>':'');
  const formA=awayRecent.length?formDots(awayRecent,g.away.id):(ar&&ar.form?'<div class="form-row" dir="ltr">'+formFromStr(ar.form).map(f=>'<span class="form-dot '+(f.ch==='נ'?'w':f.ch==='ה'?'l':'d')+'">'+f.ch+'</span>').join('')+'</div>':'');
  const fmtN=v=>v==null||v===''?'—':String(v);
  const gpg=r=>r&&r.played? (r.gf/r.played).toFixed(2) : '—';
  const gap=r=>r&&r.played? (r.ga/r.played).toFixed(2) : '—';
  const ppg=r=>r&&r.played? (r.points/r.played).toFixed(2) : '—';
  const gd=r=>r==null?'—':((r.gf-r.ga)>0?'+':'')+(r.gf-r.ga);
  const row=(label,hv,av,opts)=>{
    const invert=opts&&opts.invert;
    const noBar=opts&&opts.noBar;
    const hN=parseFloat(hv), aN=parseFloat(av);
    const hOk=!isNaN(hN), aOk=!isNaN(aN);
    let hp=50, ap=50;
    if(hOk&&aOk){
      if(opts&&opts.signed){
        const span=Math.max(Math.abs(hN), Math.abs(aN), 1);
        const hs=hN+span, as=aN+span, tot=hs+as;
        if(tot){ hp=hs/tot*100; ap=as/tot*100; }
      }else{
        const t=Math.abs(hN)+Math.abs(aN);
        if(t){ hp=Math.abs(hN)/t*100; ap=Math.abs(aN)/t*100; }
      }
      if(invert){ const tmp=hp; hp=ap; ap=tmp; }
    }
    return '<div class="st-row"><div class="st-lab">'+label+'</div><div class="st-nums">'+
      '<b class="h">'+fmtN(hv)+'</b>'+
      (noBar?'<div class="st-track st-track-empty"></div>':'<div class="st-track"><i class="af" style="width:'+ap+'%"></i><i class="hf" style="width:'+hp+'%"></i></div>')+
      '<b class="a">'+fmtN(av)+'</b></div></div>';
  };
  const head='<div class="st-head">'+
    '<span>'+logoImg(g.home.id,'tlogo')+esc(shortName(g.home.name,16))+'</span>'+
    '<span>'+logoImg(g.away.id,'tlogo')+esc(shortName(g.away.name,16))+'</span></div>';
  let body='';
  if(hr||ar){
    body+=row('מקום בטבלה', hr?hr.pos:'—', ar?ar.pos:'—', {invert:true})+
      row('נקודות', hr?hr.points:'—', ar?ar.points:'—')+
      row('משחקים', hr?hr.played:'—', ar?ar.played:'—')+
      row('ניצחונות', hr?hr.won:'—', ar?ar.won:'—')+
      row('תיקו', hr?hr.drawn:'—', ar?ar.drawn:'—')+
      row('הפסדים', hr?hr.lost:'—', ar?ar.lost:'—', {invert:true})+
      row('שערי זכות', hr?hr.gf:'—', ar?ar.gf:'—')+
      row('שערי חובה', hr?hr.ga:'—', ar?ar.ga:'—', {invert:true})+
      row('הפרש שערים', hr?gd(hr):'—', ar?gd(ar):'—', {signed:true})+
      row('שערים למשחק', gpg(hr), gpg(ar))+
      row('ספיגה למשחק', gap(hr), gap(ar), {invert:true})+
      row('נקודות למשחק', ppg(hr), ppg(ar));
  }
  const strip=(hr||ar)?'<div class="live-strip-stats">'+
    '<div class="glass ls-cell"><div class="k">מקום</div><div class="v"><span>'+(hr?hr.pos:'—')+'</span><span>'+(ar?ar.pos:'—')+'</span></div></div>'+
    '<div class="glass ls-cell"><div class="k">נק׳</div><div class="v"><span>'+(hr?hr.points:'—')+'</span><span>'+(ar?ar.points:'—')+'</span></div></div>'+
    '<div class="glass ls-cell"><div class="k">שערים</div><div class="v"><span>'+(hr?hr.gf:'—')+'</span><span>'+(ar?ar.gf:'—')+'</span></div></div>'+
    '</div>':'';
  let extra='';
  const pulseH=recentPulse(homeRecent, g.home.id);
  const pulseA=recentPulse(awayRecent, g.away.id);
  if((formH||formA)&&!(pulseH.lines.length||pulseA.lines.length)){
    extra+='<div class="glass pre-form">'+
      '<div class="form-team"><button type="button" class="form-who team-open" data-tid="'+(g.home.id||'')+'" data-tname="'+esc(g.home.name)+'">'+logoImg(g.home.id,'tlogo')+'<span>'+esc(g.home.name)+'</span></button>'+(formH||'')+'</div>'+
      '<div class="form-team"><button type="button" class="form-who team-open" data-tid="'+(g.away.id||'')+'" data-tname="'+esc(g.away.name)+'">'+logoImg(g.away.id,'tlogo')+'<span>'+esc(g.away.name)+'</span></button>'+(formA||'')+'</div>'+
      '</div>';
  }
  if(rec.w+rec.d+rec.l){
    extra+='<div class="pos-title" style="padding-inline:18px">מאזן המפגשים</div><div class="bc-row">'+
      '<div class="glass bc-cell"><div class="k">נצ׳ '+esc(shortName(g.home.name,10))+'</div><div class="v">'+rec.w+'</div></div>'+
      '<div class="glass bc-cell"><div class="k">תיקו</div><div class="v">'+rec.d+'</div></div>'+
      '<div class="glass bc-cell"><div class="k">נצ׳ '+esc(shortName(g.away.name,10))+'</div><div class="v">'+rec.l+'</div></div>'+
      '</div>';
  }

  const bo=(game&&game.bestOdds&&game.bestOdds[0])||null;
  if(bo&&bo.options&&bo.options.length>=3){
    /* v165: הגריד RTL — התא הראשון מימין = הבית */
    const byN={}; bo.options.forEach(x=>{ byN[String(x.name||'').trim()]=x; });
    const o3=bo.options.slice(0,3);
    const labs=[g.home.name,'תיקו',g.away.name];
    const ordered=[byN['1']||o3[0], byN['X']||o3[1], byN['2']||o3[2]];
    extra+='<div class="odds-row">'+ordered.map((o,i)=>
      '<div class="glass odds-cell"><div class="ol">'+esc(labs[i]||o.name)+'</div><div class="ov">'+(o.rate&&o.rate.decimal!=null?o.rate.decimal:'—')+'</div></div>'
    ).join('')+'</div>';
  }else if(g.odds){
    extra+='<div class="odds-row">'+
      '<div class="glass odds-cell"><div class="ol">'+esc(g.home.name)+'</div><div class="ov">'+(g.odds.home??'—')+'</div></div>'+
      '<div class="glass odds-cell"><div class="ol">תיקו</div><div class="ov">'+(g.odds.draw??'—')+'</div></div>'+
      '<div class="glass odds-cell"><div class="ol">'+esc(g.away.name)+'</div><div class="ov">'+(g.odds.away??'—')+'</div></div>'+
      '</div>';
  }
  if(pulseH.n||pulseA.n){
    if(!body){
      body+=row('שערים ב־5 האחרונים', pulseH.gf, pulseA.gf)+
        row('ספיגה ב־5 האחרונים', pulseH.ga, pulseA.ga, {invert:true})+
        row('ממוצע שערים', pulseH.avgGf, pulseA.avgGf)+
        row('רשת נקייה', pulseH.cs, pulseA.cs);
    }else{
      body+=row('ממוצע 5 אחרונים', pulseH.avgGf, pulseA.avgGf)+
        row('רשת נקייה (5)', pulseH.cs, pulseA.cs);
    }
  }
  const doneMeets=doneH2h.slice(0,5);
  if(doneMeets.length){
    let tot=0;
    extra+='<div class="pos-title" style="padding-inline:18px">מפגשים אחרונים</div><div class="glass pre-meets">'+
      doneMeets.map(m=>{
        tot+=(Number((m.homeCompetitor||{}).score)||0)+(Number((m.awayCompetitor||{}).score)||0);
        return h2hRowHtml(m);
      }).join('')+
      '<div class="pm-avg">ממוצע שערים במפגש: '+(tot/doneMeets.length).toFixed(1)+'</div></div>';
  }
  if(pulseH.lines.length||pulseA.lines.length){
    const chip=p=>p.n?'<div class="form-team"><button type="button" class="form-who team-open" data-tid="'+(p.id||'')+'" data-tname="'+esc(p.name)+'">'+logoImg(p.id,'tlogo')+'<span>'+esc(p.name)+'</span></button><div class="score-chips">'+p.lines.map(l=>'<span class="sc '+l.cls+'" title="'+esc(l.opp)+'">'+l.txt+'</span>').join('')+'</div></div>':'';
    extra+='<div class="pos-title" style="padding-inline:18px">5 האחרונים</div><div class="glass pre-form">'+
      chip({id:g.home.id,name:g.home.name,n:pulseH.n,lines:pulseH.lines})+
      chip({id:g.away.id,name:g.away.name,n:pulseA.n,lines:pulseA.lines})+
      '</div>';
  }
  const tp=((game&&game.topPerformers&&game.topPerformers.categories)||[]).slice(0,3);
  if(tp.length){
    extra+='<div class="pos-title" style="padding-inline:18px">שחקני מפתח העונה</div><div class="stars-grid">'+
      tp.map(c=>{
        const cards=[];
        [['homePlayer',g.home.name],['awayPlayer',g.away.name]].forEach(([k,tn])=>{
          const p=c[k]; if(!p)return;
          const st=(p.stats||[]).map(s=>esc(s.name)+' '+esc(s.value)).join(' · ');
          cards.push('<button type="button" class="glass star-card player-open" data-aid="'+(p.athleteId||p.id||'')+'" data-aname="'+esc(p.name||'')+'">'+
            playerImg(p.athleteId||p.id,p.name,48)+
            '<div class="sn">'+esc(p.shortName||p.name||'')+'</div>'+
            '<div class="ev-sub">'+esc(tn)+'</div>'+
            (st?'<div class="ev-sub">'+st+'</div>':'')+
            '</button>');
        });
        return cards.join('');
      }).join('')+'</div>';
  }
  const extraMk=winnerExtraMarkets(game);
  extraMk.forEach(mk=>{
    extra+='<div class="glass pre-last"><div class="k">'+esc(mk.title)+'</div><div class="v">'+
      mk.opts.map(o=>esc(o.n||'')+' '+ (o.v==null?'—':o.v)).join('  ·  ')+'</div></div>';
  });
  const pred=(game&&game.promotedPredictions&&game.promotedPredictions.predictions&&game.promotedPredictions.predictions[0])||null;
  if(pred&&pred.options&&pred.showVotes){
    extra+='<div class="glass vote-wrap"><div class="vote-title">'+esc(pred.title||'מי תנצח?')+' · '+(pred.totalVotes||0).toLocaleString('he-IL')+' הצבעות</div>'+
      pred.options.map((o,i)=>{
        const pct=Math.max(0,Math.min(100,(o.vote&&o.vote.percentage)||0));
        const fill=i===0?'':(i===1?' mid':' away');
        return '<div class="vote-line"><span>'+esc(o.name)+'</span><b>'+pct+'%</b><div class="vote-track"><div class="vote-fill'+fill+'" style="width:'+pct+'%"></div></div></div>';
      }).join('')+'</div>';
  }
  if(!body && !extra) return {html:'<div class="glass state-msg">אין סטטיסטיקה עדיין</div>', strip:'', has:false};
  const title=body?'<div class="pos-title" style="padding-inline:18px">לפני השריקה</div>':'';
  return {html:title+(body?'<div class="glass st-box">'+head+body+'</div>':'')+extra, strip:'', has:true, votes:!!(pred&&pred.options&&pred.showVotes), odds:!!((bo&&bo.options&&bo.options.length>=3)||g.odds)};
}
async function buildMatchDetail(g, inSheet){
  const ttl=g.isLive?8000:60000;
  const preP=loadPreMatchBundle(g); /* v162: כושר וראש-בראש גם בסקירה של משחק חי/שהסתיים */
  const data = await fetchJson(API_BASE+'/game/?'+COMMON+'&gameId='+g.id+(g.isLive?'&_='+Math.floor(Date.now()/ttl):''), ttl);
  const game=(data&&(data.game||((data.games||[])[0])))||null;
  if(game) applyLiveGame(g, game);
  const h2hGame=null;
  const teamStatsP=loadTeamGameStats(g, ttl, !!(game&&game.hasStats));
  const nets=game&&(game.tvNetworks||game.tvNetwork||game.broadcasts);
  if(nets&&(Array.isArray(nets)?nets.length:nets)){
    applyTv(g, Array.isArray(nets)?nets:[nets], game.id);
  }
  const memMap=memberIndex(game);
  const evName=id=>{
    const m=memMap.get(id); return (m&&(m.name||m.shortName))||'';
  };

  const rows=[];
  const venue=(game&&game.venue)||{};
  const vName=venue.name||(game&&game.venueName)||'';
  const vCity=venueCityOf(venue, vName);
  const cap=venue.capacity||venue.seats||'';
  const tv=g.tv||(game&&(game.tvNetworks||[]).map(n=>n&&n.name).filter(Boolean).join(' · '))||'';
  const att=game&&(game.attendance||game.crowd||venue.attendance);
  const weather=(game&&(game.weather||game.weatherCondition))||null;
  const ref=(game&&game.officials&&game.officials[0]&&game.officials[0].name)||(game&&game.refereeName)||'';
  if(vName)rows.push('<div class="m-row"><span class="m-ico">🏟</span><b>אצטדיון:</b> '+esc(vName)+(cap?' · '+Number(cap).toLocaleString('he-IL')+' מקומות':'')+'</div>');
  if(vCity)rows.push('<div class="m-row"><span class="m-ico">📍</span><b>מיקום:</b> '+esc(vCity)+'</div>');
  if(att)rows.push('<div class="m-row"><span class="m-ico">👥</span><b>קהל:</b> '+Number(att).toLocaleString('he-IL')+'</div>');
  if(weather){
    const wName=weather.name||weather.condition||weather.text||'';
    const tmp=weather.temperature||weather.temp;
    rows.push('<div class="m-row"><span class="m-ico">🌤</span><b>מזג אוויר:</b> '+esc([wName, tmp!=null?tmp+'°':' '].filter(Boolean).join(' · '))+'</div>');
  }
  rows.push('<div class="m-row m-tv"><span class="m-ico">📺</span><b>שידור:</b>'+(tvsOf(g).length?tvHtml(g):' טרם פורסם')+'</div>');
  if(game&&(game.roundName||game.roundNum))rows.push('<div class="m-row"><span class="m-ico">🗓</span><b>מחזור:</b> '+esc(String((game.roundName||'מחזור')+(game.roundNum?' '+game.roundNum:'')))+'</div>');
  if(g.startTime)rows.push('<div class="m-row"><span class="m-ico">🕐</span><b>שריקה:</b> '+esc(new Date(g.startTime).toLocaleString('he-IL',{weekday:'long',day:'numeric',month:'long',hour:'2-digit',minute:'2-digit',timeZone:TZ}))+'</div>');
  if(ref)rows.push('<div class="m-row"><span class="m-ico">🟨</span><b>שופט:</b> '+esc(ref)+'</div>');
  g.referee=ref||g.referee||'';
  g.attendance=att||g.attendance||'';
  g.capacity=cap||g.capacity||'';
  if(vName) g.venue=g.venue||vName;
  try{ await hydrateReturnLegs([g]); }catch(e){}
  const legSc=firstLegScores(g);
  if(legSc){
    rows.push('<div class="m-row"><span class="m-ico">🔁</span><b>גומלין:</b> '+esc(shortName(g.home.name,14))+' <b dir="ltr">'+legSc.away+' – '+legSc.home+'</b> '+esc(shortName(g.away.name,14))+'</div>');
  }
  const meta=rows.length?'<div class="glass fx-meta">'+rows.join('')+'</div>':'';

  let events='';
  if(game){
    const evs=game.events||game.gameEvents||[];
    const homeId=game.homeCompetitor&&game.homeCompetitor.id;
    const evRows=[];
    for(const ev of evs){
      const typeName=((ev.eventType&&(ev.eventType.name||ev.eventType.subTypeName))||ev.name||'').toString();
      let ico='•';
      if(/שער|גול|Goal/i.test(typeName))ico=/עצמי|Own/i.test(typeName)?'⚽🔻':'⚽';
      else if(/צהוב|Yellow/i.test(typeName))ico='🟨';
      else if(/אדום|Red/i.test(typeName))ico='🟥';
      else if(/חילוף|Sub/i.test(typeName))ico='🔁';
      else if(/פנדל|Penalty/i.test(typeName))ico='⚽(פ)';
      else continue;
      const min=ev.gameTimeDisplay||((ev.gameTime!=null&&ev.gameTime>=0)?Math.round(ev.gameTime)+"'":'');
      const who=athleteOf(memMap, ev.playerId||ev.athleteId);
      const pName=ev.playerName||who.name||evName(ev.playerId)||evName(ev.athleteId)||'';
      let extra='';
      if(ev.extraPlayers&&ev.extraPlayers.length){
        const ep=ev.extraPlayers[0];
        extra=typeof ep==='string'?ep:(evName(ep)||evName(ep&&ep.id)||(ep&&ep.name)||'');
      }
      if(!extra&&ev.assistName)extra=ev.assistName;
      if(!extra&&ev.assists&&ev.assists.length)extra=evName(ev.assists[0])||(ev.assists[0]&&ev.assists[0].name)||'';
      const isHome=String(ev.competitorId)===String(homeId);
      const isGoal=/שער|גול|Goal/i.test(typeName)&&!/עצמי|Own/i.test(typeName);
      const sub=/שער|Goal/i.test(typeName)&&extra?'בישול: '+extra:(/חילוף|Sub/i.test(typeName)&&extra?'יצא: '+extra:'');
      evRows.push({min,ico,pName,sub,isHome,t:ev.gameTime??0,isGoal,aid:who.id});
    }
    if(evRows.length){
      evRows.sort((a,b)=>a.t-b.t);
      events='<div class="live-events-title">אירועי המשחק</div>'+
        '<div class="glass events-wrap">'+evRows.map(r=>{
          const shown=r.pName&&r.pName.length>22?shortPlayerName(r.pName):r.pName;
          const name=r.aid
            ?'<button type="button" class="player-open ev-name" data-aid="'+r.aid+'" data-aname="'+esc(r.pName)+'">'+esc(shown)+'</button>'
            :esc(shown);
          const txt=name+(r.sub?'<span class="ev-sub">'+esc(r.sub)+'</span>':'');
          return '<div class="ev-row'+(r.isGoal?' goal-pop':'')+'">'+
          '<div class="ev-side home">'+(r.isHome?'<span class="ev-ico">'+r.ico+'</span><span class="ev-txt">'+txt+'</span>':'')+'</div>'+
          '<div class="ev-min">'+esc(r.min||'')+'</div>'+
          '<div class="ev-side away">'+(!r.isHome?'<span class="ev-txt">'+txt+'</span><span class="ev-ico">'+r.ico+'</span>':'')+'</div>'+
          '</div>';
        }).join('')+'</div>';
    }
  }

  let homeL=game?extractLineup(game.homeCompetitor, memMap):null;
  let awayL=game?extractLineup(game.awayCompetitor, memMap):null;
  /* v178: official captains fallback for derby 4886926 when 365 omits isCaptain */
  const offCaps={'4886926':{home:5,away:42}}[String(g.id)];
  if(offCaps){
    if(homeL&&homeL.players&&!homeL.players.some(p=>p.captain)){
      const c=homeL.players.find(p=>Number(p.num)===offCaps.home); if(c) c.captain=true;
    }
    if(awayL&&awayL.players&&!awayL.players.some(p=>p.captain)){
      const c=awayL.players.find(p=>Number(p.num)===offCaps.away); if(c) c.captain=true;
    }
  }
  const hasXI=l=>!!(l&&l.players&&l.players.filter(p=>p&&p.name).length>=7);
  /* a guessed lineup only makes sense before or during a match */
  const luOver=!!(g.isDone||(game&&Number(game.statusGroup)===4));
  const needH=!luOver&&!hasXI(homeL), needA=!luOver&&!hasXI(awayL);
  if(needH||needA){
    const [hs,as,hLast,aLast]=await Promise.all([
      needH?squadAthletes(g.home.id):Promise.resolve([]),
      needA?squadAthletes(g.away.id):Promise.resolve([]),
      needH?fetchLastTeamLineup(g.home.id, g.id):Promise.resolve(null),
      needA?fetchLastTeamLineup(g.away.id, g.id):Promise.resolve(null)
    ]);
    if(needH){
      if(homeL) homeL=mergeSquadNames(homeL, hs);
      homeL=predictLineup(hLast||{last:null,appear:new Map()}, hs, homeL)||homeL;
    }
    if(needA){
      if(awayL) awayL=mergeSquadNames(awayL, as);
      awayL=predictLineup(aLast||{last:null,appear:new Map()}, as, awayL)||awayL;
    }
  }
  const predicted=!!((homeL&&homeL.fromPredict)||(awayL&&awayL.fromPredict));
  const probable=!!predicted||!!((homeL&&homeL.probable)||(awayL&&awayL.probable));
  const hasPitch=hasXI(homeL)||hasXI(awayL);
  const lineupBanner=hasPitch
    ?(predicted
      ?'<div class="probable-banner predicted">הרכב משוער · לפי המשחק האחרון והחיסורים</div>'
      : probable
        ?'<div class="probable-banner">הרכב משוער</div>'
        :'<div class="probable-banner official">הרכב רשמי</div>')
    :'';
  let pitch='';
  if(hasPitch){
    pitch=lineupBanner+
      '<div class="pitch-stage"><div class="pitch3d">'+
      '<div class="box top"></div><div class="box bottom"></div>'+
      (awayL?pitchSide(awayL,'away'):'')+
      (homeL?pitchSide(homeL,'home'):'')+
      '</div></div>'+
      '<div class="lineup-legend">'+
      '<span><span class="dot" style="background:#F5C518"></span>'+esc(g.home.name)+(homeL&&homeL.formation?' · '+esc(homeL.formation):'')+'</span>'+
      '<span><span class="dot" style="background:#93B5FF"></span>'+esc(g.away.name)+(awayL&&awayL.formation?' · '+esc(awayL.formation):'')+'</span></div>';
    const coaches=[];
    if(homeL&&homeL.coach)coaches.push('<button type="button" class="player-open" data-aid="'+(homeL.coach.id||'')+'" data-aname="'+esc(homeL.coach.name)+'" data-role="coach" style="display:flex;align-items:center;gap:8px;background:none;border:none;color:inherit">'+playerImg(homeL.coach.id,homeL.coach.name,36)+' <span>'+esc(homeL.coach.name)+'<span class="ev-sub">'+esc(g.home.name)+'</span></span></button>');
    if(awayL&&awayL.coach)coaches.push('<button type="button" class="player-open" data-aid="'+(awayL.coach.id||'')+'" data-aname="'+esc(awayL.coach.name)+'" data-role="coach" style="display:flex;align-items:center;gap:8px;background:none;border:none;color:inherit">'+playerImg(awayL.coach.id,awayL.coach.name,36)+' <span>'+esc(awayL.coach.name)+'<span class="ev-sub">'+esc(g.away.name)+'</span></span></button>');
    if(coaches.length) pitch+='<div class="coach-row">'+coaches.join('')+'</div>';
  }else{
    pitch='<div class="glass state-msg">'+(luOver?'הרכבי הקבוצות למשחק הזה לא זמינים':'ההרכב המשוער טרם פורסם')+'</div>';
  }

  const pred=(game&&game.promotedPredictions&&game.promotedPredictions.predictions&&game.promotedPredictions.predictions[0])||null;
  let votes='';
  if(pred&&pred.options&&pred.showVotes){
    votes='<div class="glass vote-wrap"><div class="vote-title">'+esc(pred.title||'מי תנצח?')+' · '+(pred.totalVotes||0).toLocaleString('he-IL')+' הצבעות</div>'+
      pred.options.map((o,i)=>{
        const pct=Math.max(0,Math.min(100,(o.vote&&o.vote.percentage)||0));
        const fill=i===0?'':(i===1?' mid':' away');
        return '<div class="vote-line"><span>'+esc(o.name)+'</span><b>'+pct+'%</b><div class="vote-track"><div class="vote-fill'+fill+'" style="width:'+pct+'%"></div></div></div>';
      }).join('')+'</div>';
  }
  let odds='';
  const bo=(game&&game.bestOdds&&game.bestOdds[0])||null;
  if(bo&&bo.options&&bo.options.length>=3){
    /* v165: הגריד RTL — התא הראשון מימין = הבית */
    const byN={}; bo.options.forEach(x=>{ byN[String(x.name||'').trim()]=x; });
    const opts=bo.options.slice(0,3);
    const labs=[g.home.name,'תיקו',g.away.name];
    const ordered=opts.length>=3?[byN['1']||opts[0], byN['X']||opts[1], byN['2']||opts[2]]:opts;
    odds='<div class="odds-row">'+ordered.map((o,i)=>
      '<div class="glass odds-cell"><div class="ol">'+esc(labs[i]||o.name)+'</div><div class="ov">'+(o.rate&&o.rate.decimal!=null?o.rate.decimal:'—')+'</div></div>'
    ).join('')+'</div>';
  }

  const stars=keyPlayersHtml(g, game, homeL, awayL);

  const homeRecent=(h2hGame&&h2hGame.homeCompetitor&&h2hGame.homeCompetitor.recentGames)||[];
  const awayRecent=(h2hGame&&h2hGame.awayCompetitor&&h2hGame.awayCompetitor.recentGames)||[];
  const meetings=(h2hGame&&h2hGame.h2hGames)||[];
  let h2h='';
  if(homeRecent.length||awayRecent.length){
    h2h+='<div class="pos-title" style="padding-inline:18px">רצף תוצאות</div>'+
      '<div class="glass fx-meta">'+
      '<div class="form-team"><button type="button" class="form-who team-open" data-tid="'+(g.home.id||'')+'" data-tname="'+esc(g.home.name)+'">'+logoImg(g.home.id,'tlogo')+'<span>'+esc(g.home.name)+'</span></button>'+formDots(homeRecent,g.home.id)+'</div>'+
      '<div class="form-team"><button type="button" class="form-who team-open" data-tid="'+(g.away.id||'')+'" data-tname="'+esc(g.away.name)+'">'+logoImg(g.away.id,'tlogo')+'<span>'+esc(g.away.name)+'</span></button>'+formDots(awayRecent,g.away.id)+'</div>'+
      '</div>';
  }
  if(meetings.length){
    h2h+='<div class="pos-title" style="padding-inline:18px">מפגשים קודמים</div><section class="glass league-group">'+
      h2hMeetingsOf(g, meetings).slice(0,8).map(h2hRowHtml).join('')+'</section>';
  }
  if(!h2h) h2h='<div data-lazy-h2h="1">'+kickLoader(1)+'</div>';

  let missing='';
  const missH=(homeL&&homeL.missing)||[], missA=(awayL&&awayL.missing)||[];
  if(missH.length||missA.length){
    missing='<div class="pos-title" style="padding-inline:18px">חסרים / פצועים</div><div class="bench-col">'+
      '<div>'+missH.map(p=>missItemHtml(p, g.home.name)).join('')+'</div>'+
      '<div>'+missA.map(p=>missItemHtml(p, g.away.name)).join('')+'</div></div>';
  }

  const benchH=benchList(homeL), benchA=benchList(awayL);
  const bench=(hasPitch&&(benchH||benchA))
    ? '<div class="pos-title" style="padding-inline:18px">ספסל</div><div class="bench-col"><div>'+
      '<div class="hour-head">'+esc(g.home.name)+'</div>'+(benchH||'<div class="state-msg" style="margin:8px 0">אין ספסל עדיין</div>')+'</div><div>'+
      '<div class="hour-head">'+esc(g.away.name)+'</div>'+(benchA||'<div class="state-msg" style="margin:8px 0">אין ספסל עדיין</div>')+'</div></div>'
    : '';
  const lineupExtras=bench+missing;

  await teamStatsP;
  const liveStats=buildMatchStats(g, game, memMap);
  const preBundle=await preP;
  const stats=liveStats.has?liveStats:preMatchStatsHtml(g, game, preBundle);
  const ratings=ratingsHtml(homeL,awayL,g);
  if(lastMatchCtx){
    lastMatchCtx.shots=(game&&game.chartEvents&&game.chartEvents.events)||[];
    lastMatchCtx.memMap=memMap;
  }
  const ifTable='';
  lastDetail = {g, game, memMap, homeL, awayL, pitch, ratings, bench:lineupExtras, spicy:spicyStatsLines(g, game)};
  ov2Store.set(String(g.id), {g, game, bundle:preBundle});
  const startTab = 'overview';
  lastDetail.statsOk=!!stats.has; lastDetail.lineupOk=!!hasPitch;
  /* v193: each fact once per view — drop summary lines that repeat a block of the same view */
  const spicySeen=(lastDetail.spicy||[]).filter(t=>!((stats.live||stats.votes)&&/מהמצביעים עם/.test(t)) && !(stats.odds&&/פייבוריטית בווינר/.test(t)));
  const spicyHtml=spicySeen.length
    ? '<div class="glass spicy-box">'+spicySeen.map(t=>'<div class="spicy-line">'+esc(t)+'</div>').join('')+'</div>'
    : '';
  return '<div class="fx-wrap" data-gid="'+g.id+'">'+
    '<div class="fx-tabs">'+
      '<button type="button" class="fx-tab'+(startTab==='overview'?' on':'')+'" data-fx-tab="overview">סקירה</button>'+
      '<button type="button" class="fx-tab'+(startTab==='stats'?' on':'')+'" data-fx-tab="stats">סטטיסטיקה</button>'+
      '<button type="button" class="fx-tab'+(startTab==='lineup'?' on':'')+'" data-fx-tab="lineup">הרכב</button>'+
      '<button type="button" class="fx-tab" data-fx-tab="h2h">מפגשים</button>'+
      '<button type="button" class="fx-tab" data-fx-tab="table">טבלה</button>'+
    '</div>'+
    '<div class="fx-panel'+(startTab==='overview'?' on':'')+'" data-fx-panel="overview">'+ov2OverviewHtml(g, game, preBundle, events, meta)+ifTable+'</div>'+
    '<div class="fx-panel'+(startTab==='stats'?' on':'')+'" data-fx-panel="stats">'+(inSheet?'':tabShareBtn('stats'))+spicyHtml+(stats.strip||'')+stats.html+'</div>'+
    '<div class="fx-panel'+(startTab==='lineup'?' on':'')+'" data-fx-panel="lineup"'+(startTab==='lineup'?'':' data-lazy="lineup"')+'>'+(startTab==='lineup'?lineupHead(tabShareBtn('lineup'),pitch)+ratings+lineupExtras:'')+'</div>'+
    '<div class="fx-panel" data-fx-panel="h2h">'+h2h+'</div>'+
    '<div class="fx-panel" data-fx-panel="table" data-lazy-table="1">'+kickLoader(1)+'</div>'+
    '</div>';
}
async function loadFeatured(quiet){
  const box=document.getElementById('featured-box');
  if(!featuredGame){
    box.innerHTML='<div class="glass state-msg">אין משחק מרכזי כרגע</div>';
    return;
  }
  if(quiet && box.querySelector('.fx-wrap[data-gid="'+featuredGame.id+'"]')){
    await buildMatchDetail(featuredGame);
    patchLiveScore(featuredGame);
    const tvRow=box.querySelector('.m-row.m-tv');
    if(tvRow) tvRow.innerHTML='<span class="m-ico">📺</span><b>שידור:</b>'+(tvsOf(featuredGame).length?tvHtml(featuredGame):' טרם פורסם');
    const mid=box.querySelector('.fx-mid');
    if(mid&&featuredGame.started) mid.textContent=liveScoreText(featuredGame);
    const st=box.querySelector('.fx-status');
    if(st&&featuredGame.isLive){ st.className='fx-status live'; st.setAttribute('data-live-clk',featuredGame.id); st.setAttribute('data-clk-pre','● '); st.textContent='● '+liveClock(featuredGame); }
    return;
  }
  if(!quiet) box.innerHTML=matchHeroHtml(featuredGame)+kickLoader();
  const detail=await buildMatchDetail(featuredGame);
  box.innerHTML=matchHeroHtml(featuredGame, lastDetail&&String(lastDetail.g&&lastDetail.g.id)===String(featuredGame.id)?lastDetail.game:null)+detail+ov2FootHtml();
}
/* ===== דף משחק בלחיצה — לכל משחק באתר ===== */
const matchHtmlCache=new Map();
let openingId=null;
function sbbErrHtml(msg, kind, id){
  return '<div class="glass state-msg sbb-err" role="alert"><p>'+esc(msg)+'</p><button type="button" class="chip on" data-sbb-retry="'+kind+'" data-sbb-id="'+esc(id==null?'':String(id))+'">נסה שוב</button></div>';
}
function matchFallback(g, gid, msg){
  const names=g&&g.home&&g.away?'<h2 class="mtop-fallback-title" id="sheet-title">'+esc(g.home.name||'')+' – '+esc(g.away.name||'')+'</h2>':'';
  return mtopHtml(g,false)+'<div class="mtop-fallback">'+names+sbbErrHtml(msg,'match',gid)+'</div>';
}
function matchLoading(g){
  let hero='';
  if(g){ try{ hero=matchHeroHtml(g); }catch(e){ console.warn('match hero', e); hero=''; } }
  return mtopHtml(g,false)+hero+kickLoader();
}
async function openMatch(gid, how){
  gid=String(gid||'');
  if(!gid)return;
  how=how&&how.target?{}:(how||{});
  const open=modal.classList.contains('open');
  if(openingId===gid && open && sheet.querySelector('.fx-wrap') && !how.retry) return;
  if(!open){ lastFocus=document.activeElement; sheetStack.length=0; sbbPageY=window.scrollY||0; sbbDirect=false; }
  let gen;
  if(how.retry && open){ gen=++sbbSheetGen; }
  else if(how.direct){ gen=++sbbSheetGen; sbbDirect=true; }
  else if(how.reuse){ gen=++sbbSheetGen; if(open) pushSheet(); }
  else gen=sbbOpenSheet('#match/'+gid);
  openingId=gid;
  sheet.classList.add('ov2-sheet');
  modal.classList.add('open'); modal.setAttribute('aria-hidden','false');
  document.body.style.overflow='hidden';
  document.body.classList.add('sheet-open');
  let g=gamesById.get(gid);
  try{
    if(!g){
      sbbPaint(gen,matchLoading(null),true);
      const data=await fetchJson(API_BASE+'/game/?'+COMMON+'&gameId='+gid+'&_='+Math.floor(Date.now()/8000), 8000);
      const raw=data&&(data.game||((data.games||[])[0]));
      if(raw) g=mapGame(raw);
    }
    if(!g){ sbbPaint(gen,matchFallback(null,gid,'לא הצלחנו לטעון את המשחק'),true); return; }
    const cached=matchHtmlCache.get(gid);
    if(cached && !g.isLive && Date.now()-cached.t<8000 && cached.tv===(g.tv||'')){
      if(sbbPaint(gen,cached.html,true)){ if(cached.detail) lastDetail=cached.detail; fillIpflIfNeeded(); }
      else sbbKeepDetail(gen,cached.detail);
      return;
    }
    sbbPaint(gen,matchLoading(g),true);
    const detail=await buildMatchDetail(g, true);
    const det=(lastDetail&&String(lastDetail.g&&lastDetail.g.id)===gid)?lastDetail:null;
    const html=mtopHtml(g,true)+matchHeroHtml(g, det?det.game:null)+detail+ov2FootHtml();
    if(!g.isLive && det && !/אין הרכב עדיין/.test(html)) matchHtmlCache.set(gid,{t:Date.now(),html,detail:det,tv:(g.tv||'')});
    if(sbbPaint(gen,html,false)) fillIpflIfNeeded();
    else sbbKeepDetail(gen,det);
  }catch(err){
    console.warn('openMatch', err);
    matchHtmlCache.delete(gid);
    sbbPaint(gen,matchFallback(g,gid,'לא הצלחנו לפתוח את המשחק'),true);
  }
}
function sbbKeepDetail(gen,det){ const lv=sheetStack.find(x=>x.gen===gen); if(lv&&det) lv.detail=det; }
document.addEventListener('click',e=>{
  const b=e.target.closest('.match-open');
  if(!b||!b.dataset.gid)return;
  openMatch(b.dataset.gid);
});
document.addEventListener('click',e=>{
  const t=e.target.closest('[data-fx-tab]');
  if(!t)return;
  const wrap=t.closest('.fx-wrap')||sheet;
  wrap.querySelectorAll('[data-fx-tab]').forEach(x=>x.classList.toggle('on',x===t));
  wrap.querySelectorAll('[data-fx-panel]').forEach(x=>x.classList.toggle('on',x.dataset.fxPanel===t.dataset.fxTab));
  const tab=t.dataset.fxTab;
  const pan=wrap.querySelector('[data-fx-panel="'+tab+'"]');
  if(tab==='lineup' && pan && pan.dataset.lazy==='lineup' && lastDetail){
    pan.innerHTML=lineupHead(sheet.contains(pan)?'':tabShareBtn('lineup'),lastDetail.pitch||'')+(lastDetail.ratings||'')+(lastDetail.bench||'');
    delete pan.dataset.lazy;
  }
  if(tab==='h2h' && pan && pan.querySelector('[data-lazy-h2h]')) fillH2h(wrap.dataset.gid, pan);
  if(tab==='table' && pan && pan.dataset.lazyTable){ delete pan.dataset.lazyTable; fillMatchTable(wrap.dataset.gid, pan); }
  fillIpflIfNeeded();
  if(sheet.contains(t)){
    const tabs=wrap.querySelector('.fx-tabs');
    const off=tabs?tabs.getBoundingClientRect().top-wrap.getBoundingClientRect().top:0;
    if(off>1) sheet.scrollTop-=off;
  }
});
function fillIpflIfNeeded(){
  const pan=sheet.querySelector('[data-fx-panel="stats"].on');
  if(!pan || pan.querySelector('.ipfl-stats')) return;
  const g=lastDetail&&lastDetail.g;
  if(!g || Number(g.competitionId)!==42) return;
  ipflLeaders().then(d=>{ if(d&&pan.isConnected) pan.insertAdjacentHTML('beforeend', ipflLeadersHtml(d)); }).catch(()=>{});
}
async function fillH2h(gid, pan){
  if(!gid||!pan)return;
  const h2hData=await fetchJson(API_BASE+'/games/h2h/?'+COMMON+'&gameId='+gid, 120000);
  const h2hGame=h2hData&&h2hData.game;
  const g=(lastDetail&&lastDetail.g)||gamesById.get(String(gid));
  if(!h2hData&&g){pan.innerHTML=sbbErrHtml('לא הצלחנו לטעון את המפגשים','h2h',gid);return}
  if(!h2hGame||!g){pan.innerHTML='<div class="glass state-msg">אין מפגשים</div>';return}
  const homeRecent=((h2hGame.homeCompetitor&&h2hGame.homeCompetitor.recentGames)||[]).filter(sbbPlayed);
  const awayRecent=((h2hGame.awayCompetitor&&h2hGame.awayCompetitor.recentGames)||[]).filter(sbbPlayed);
  const meetings=h2hMeetingsOf(g, h2hGame.h2hGames||[]);
  let h2h='';
  if(homeRecent.length||awayRecent.length){
    h2h+='<div class="pos-title" style="padding-inline:18px">רצף תוצאות</div>'+
      '<div class="glass fx-meta">'+
      '<div class="form-team"><button type="button" class="form-who team-open" data-tid="'+(g.home.id||'')+'" data-tname="'+esc(g.home.name)+'">'+logoImg(g.home.id,'tlogo')+'<span>'+esc(shortName(g.home.name))+'</span></button>'+formDots(homeRecent,g.home.id)+'</div>'+
      '<div class="form-team"><button type="button" class="form-who team-open" data-tid="'+(g.away.id||'')+'" data-tname="'+esc(g.away.name)+'">'+logoImg(g.away.id,'tlogo')+'<span>'+esc(shortName(g.away.name))+'</span></button>'+formDots(awayRecent,g.away.id)+'</div></div>';
  }
  if(meetings.length){
    h2h+='<div class="pos-title" style="padding-inline:18px">מפגשים קודמים</div><section class="glass league-group">'+
      meetings.slice(0,8).map(h2hRowHtml).join('')+'</section>';
  }
  pan.innerHTML=h2h||'<div class="glass state-msg">אין מפגשים</div>';
}
/* ===== טאב טבלה למשחקי גביע: טבלת ליגה + הדרך לכאן + תרשים ההגרלה ===== */
function cupRoundLabel(displayName, compName){
  let s=String(displayName||'').trim();
  if(!s) return '';
  if(s.includes(' - ')) s=s.split(' - ').slice(1).join(' - ').trim();
  else if(s.includes(' – ')) s=s.split(' – ').slice(1).join(' – ').trim();
  else if(compName && s.includes(compName)) s=s.replace(compName,'').replace(/^[,\s\-–:]+/,'').trim();
  return s || String(displayName||'');
}
function cupShortDate(iso){
  if(!iso) return '';
  const d=new Date(iso);
  if(isNaN(d)) return '';
  return d.toLocaleDateString('he-IL',{day:'numeric',month:'short',timeZone:TZ});
}
function cupShortTime(iso){
  if(!iso) return '';
  const d=new Date(iso);
  if(isNaN(d)) return '';
  return d.toLocaleTimeString('he-IL',{hour:'2-digit',minute:'2-digit',timeZone:TZ});
}
function cupIsTbdName(name){
  const s=String(name||'');
  return s.includes('/') || /מנצח|טרם נקבע|TBD|Winner/i.test(s);
}
function cupMatchesTeam(comp, tid, tname){
  if(!comp) return false;
  if(tid && String(comp.id)===String(tid)) return true;
  if(tname && comp.name && cupIsTbdName(comp.name)){
    const parts=comp.name.split('/').map(x=>x.trim()).filter(Boolean);
    const norm=x=>String(x||'').replace(/["'׳״]/g,'').trim();
    const nt=norm(tname);
    if(parts.some(p=>{ const np=norm(p); return np===nt || nt.includes(np) || np.includes(nt); })) return true;
  }
  return false;
}
function cupCrestHtml(comp, curG){
  if(!comp) return '<span class="cup-tbd-crest">?</span>';
  const isTbd=cupIsTbdName(comp.name);
  if(isTbd && curG && curG.home && curG.away && (cupMatchesTeam(comp, curG.home.id, curG.home.name) || cupMatchesTeam(comp, curG.away.id, curG.away.name))){
    return '<span class="cup-split-crest" aria-hidden="true">'+logoImg(curG.home.id,'tlogo')+logoImg(curG.away.id,'tlogo')+'</span>';
  }
  if(isTbd) return '<span class="cup-tbd-crest" aria-hidden="true">?</span>';
  return logoImg(comp.id,'tlogo');
}
function cupDisplayTeamName(comp, curG){
  if(!comp) return 'טרם נקבע';
  if(cupIsTbdName(comp.name) && curG && curG.home && curG.away && (cupMatchesTeam(comp, curG.home.id, curG.home.name) && cupMatchesTeam(comp, curG.away.id, curG.away.name))){
    const h=shortName(curG.home.name), a=shortName(curG.away.name);
    const hw=h.split(' '), aw=a.split(' ');
    if(hw.length>1 && aw.length>1 && hw[hw.length-1]===aw[aw.length-1]){
      return hw.slice(0,-1).join(' ')+' / '+aw.slice(0,-1).join(' ')+' '+hw[hw.length-1];
    }
    return h+' / '+a;
  }
  return shortName(comp.name||'');
}
function cupExtraNote(m){
  const st=String(m&&(m.statusText||m.shortStatusText)||'');
  const wd=String(m&&m.winDescription||'');
  if(/פנדלים/.test(st) || /פנדלים/.test(wd)) return wd && wd.length<=40 ? wd : 'לאחר פנדלים';
  if(/הארכה/.test(st) || /הארכה/.test(wd)) return 'לאחר הארכה';
  if(/הופסק|בוטל/.test(st)) return st;
  return '';
}
function cupRoadCardHtml(team, oppTeam, prevGames, curG, rawGame, nextMatch, compName){
  const tid=String(team.id||'');
  const curRound=cupRoundLabel(rawGame&&rawGame.competitionDisplayName, compName) || 'השלב הנוכחי';
  const curIsHome=String(curG.home&&curG.home.id||'')===tid;
  const nodes=[];

  if(prevGames.length){
    prevGames.forEach(m=>{
      const hc=m.homeCompetitor||{}, ac=m.awayCompetitor||{};
      const isH=String(hc.id||'')===tid;
      const my=isH?hc:ac, op=isH?ac:hc;
      const mySc=my.score!=null&&my.score>=0?my.score:null;
      const opSc=op.score!=null&&op.score>=0?op.score:null;
      const qualified=my.isQualified===true || (mySc!=null && opSc!=null && mySc>opSc);
      const extra=cupExtraNote(m);
      const rLbl=cupRoundLabel(m.competitionDisplayName, compName)||'סיבוב קודם';
      const dt=cupShortDate(m.startTime);
      nodes.push(
        '<div class="cup-tl-item'+(qualified?' is-win':'')+'">'+
          '<span class="cup-tl-dot" aria-hidden="true"></span>'+
          '<div class="cup-tl-body">'+
            '<div class="cup-tl-top">'+
              '<span class="cup-tl-round">'+esc(rLbl)+'</span>'+
              '<span class="cup-tl-meta">'+(isH?'בית':'חוץ')+(dt?' · '+esc(dt):'')+'</span>'+
            '</div>'+
            '<div class="cup-tl-match">'+
              '<span class="cup-tl-opp">'+logoImg(op.id,'tlogo')+'<span>'+esc(shortName(op.name||''))+'</span></span>'+
              (mySc!=null&&opSc!=null?'<b class="cup-tl-score" dir="ltr">'+mySc+' - '+opSc+'</b>':'')+
            '</div>'+
            (extra?'<div class="cup-tl-note">'+esc(extra)+'</div>':'')+
          '</div>'+
        '</div>'
      );
    });
  } else {
    nodes.push(
      '<div class="cup-tl-item is-entry">'+
        '<span class="cup-tl-dot" aria-hidden="true"></span>'+
        '<div class="cup-tl-body">'+
          '<div class="cup-tl-top">'+
            '<span class="cup-tl-round">כניסה ישירה · '+esc(curRound)+'</span>'+
            '<span class="cup-tl-meta">ללא שלבים מוקדמים</span>'+
          '</div>'+
          '<div class="cup-tl-sub">הקבוצה הצטרפה לטורניר ישירות בשלב זה</div>'+
        '</div>'+
      '</div>'
    );
  }

  // Current match node
  const hasCurScore=(curG.isLive||curG.isDone)&&curG.homeScore!=null&&curG.awayScore!=null;
  const curRight=hasCurScore
    ? '<b class="cup-tl-score is-cur" dir="ltr">'+(curIsHome?curG.homeScore+' - '+curG.awayScore:curG.awayScore+' - '+curG.homeScore)+'</b>'
    : '<span class="cup-tl-time">'+esc(cupShortTime(rawGame&&rawGame.startTime)||curG.time||'')+'</span>';
  nodes.push(
    '<div class="cup-tl-item is-cur">'+
      '<span class="cup-tl-dot" aria-hidden="true"></span>'+
      '<div class="cup-tl-body">'+
        '<div class="cup-tl-top">'+
          '<span class="cup-tl-round">המשחק הנוכחי · '+esc(curRound)+'</span>'+
          '<span class="cup-tl-meta">'+(curIsHome?'בית':'חוץ')+(rawGame&&rawGame.startTime?' · '+esc(cupShortDate(rawGame.startTime)):'')+'</span>'+
        '</div>'+
        '<div class="cup-tl-match">'+
          '<span class="cup-tl-opp">'+logoImg(oppTeam.id,'tlogo')+'<span>נגד '+esc(shortName(oppTeam.name||''))+'</span></span>'+
          curRight+
        '</div>'+
      '</div>'+
    '</div>'
  );

  // Next round node if drawn
  if(nextMatch){
    const nh=nextMatch.homeCompetitor||{}, na=nextMatch.awayCompetitor||{};
    const isNextHome=cupMatchesTeam(nh, tid, team.name);
    const nextOpp=isNextHome?na:nh;
    const nextRound=cupRoundLabel(nextMatch.competitionDisplayName, compName)||'השלב הבא';
    const nextDt=cupShortDate(nextMatch.startTime);
    nodes.push(
      '<div class="cup-tl-item is-next">'+
        '<span class="cup-tl-dot" aria-hidden="true"></span>'+
        '<div class="cup-tl-body">'+
          '<div class="cup-tl-top">'+
            '<span class="cup-tl-round">השלב הבא · '+esc(nextRound)+'</span>'+
            '<span class="cup-tl-meta">'+(nextDt?esc(nextDt):'בהמשך')+'</span>'+
          '</div>'+
          '<div class="cup-tl-match">'+
            '<span class="cup-tl-opp">'+cupCrestHtml(nextOpp, curG)+'<span>המנצחת מול '+esc(cupDisplayTeamName(nextOpp, curG))+'</span></span>'+
            '<span class="cup-tl-badge">הגרלה</span>'+
          '</div>'+
        '</div>'+
      '</div>'
    );
  }

  const summaryPill=prevGames.length ? (prevGames.length+(prevGames.length===1?' שלב קודם':' שלבים קודמים')) : 'כניסה ב-'+curRound;
  return '<article class="glass cup-road-card">'+
    '<header class="cup-road-hd">'+
      '<button type="button" class="cup-road-who team-open" data-tid="'+esc(tid)+'" data-tname="'+esc(team.name||'')+'">'+
        logoImg(team.id,'tlogo')+'<b>'+esc(shortName(team.name||''))+'</b>'+
      '</button>'+
      '<span class="cup-pill">'+esc(summaryPill)+'</span>'+
    '</header>'+
    '<div class="cup-tl">'+nodes.join('')+'</div>'+
  '</article>';
}
function cupPairHtml(m, curG, compName){
  const hc=m.homeCompetitor||{}, ac=m.awayCompetitor||{};
  const hFocus=cupMatchesTeam(hc, curG.home&&curG.home.id, curG.home&&curG.home.name) || cupMatchesTeam(hc, curG.away&&curG.away.id, curG.away&&curG.away.name);
  const aFocus=cupMatchesTeam(ac, curG.home&&curG.home.id, curG.home&&curG.home.name) || cupMatchesTeam(ac, curG.away&&curG.away.id, curG.away&&curG.away.name);
  const isCur=String(m.id)===String(curG.id);
  const isFocus=isCur || hFocus || aFocus;
  const hTbd=cupIsTbdName(hc.name), aTbd=cupIsTbdName(ac.name);
  const hSc=hc.score!=null&&hc.score>=0?hc.score:null;
  const aSc=ac.score!=null&&ac.score>=0?ac.score:null;
  const done=(hSc!=null && aSc!=null);
  const extra=cupExtraNote(m);
  const dt=cupShortDate(m.startTime);
  const tm=cupShortTime(m.startTime);
  const clickable=!isCur && !hTbd && !aTbd && m.id;
  const tag=clickable?'button':'div';
  const attrs=clickable?(' type="button" class="cup-pair match-open'+(isFocus?' is-focus':'')+'" data-gid="'+esc(String(m.id))+'"'):(' class="cup-pair'+(isFocus?' is-focus':'')+'"');
  const mid=done
    ? '<span class="cup-pair-sc" dir="ltr">'+aSc+' : '+hSc+'</span>'
    : '<span class="cup-pair-vs">VS</span><span class="cup-pair-dt">'+esc(dt)+(isCur&&tm?' · '+esc(tm):'')+'</span>';
  return '<'+tag+attrs+'>'+
    (isFocus?'<span class="cup-focus-tag">'+(isCur?'המשחק הנוכחי':'מסלול המשחק')+'</span>':'')+
    '<div class="cup-pair-row">'+
      '<div class="cup-pair-tm'+(hTbd?' is-tbd':'')+(hc.isQualified?' is-q':'')+'">'+
        cupCrestHtml(hc, curG)+
        '<span>'+esc(cupDisplayTeamName(hc, curG))+'</span>'+
      '</div>'+
      '<div class="cup-pair-mid">'+mid+'</div>'+
      '<div class="cup-pair-tm is-away'+(aTbd?' is-tbd':'')+(ac.isQualified?' is-q':'')+'">'+
        cupCrestHtml(ac, curG)+
        '<span>'+esc(cupDisplayTeamName(ac, curG))+'</span>'+
      '</div>'+
    '</div>'+
    (extra?'<div class="cup-pair-note">'+esc(extra)+'</div>':'')+
  '</'+tag+'>';
}
function cupBracketTreeHtml(curG, rawGame, nextMatch, compName){
  if(!nextMatch) return '';
  const curRound=cupRoundLabel(rawGame&&rawGame.competitionDisplayName, compName)||'השלב הנוכחי';
  const nextRound=cupRoundLabel(nextMatch.competitionDisplayName, compName)||'השלב הבא';
  const nh=nextMatch.homeCompetitor||{}, na=nextMatch.awayCompetitor||{};
  const hIsSlot=cupMatchesTeam(nh, curG.home&&curG.home.id, curG.home&&curG.home.name) || cupMatchesTeam(nh, curG.away&&curG.away.id, curG.away&&curG.away.name);
  const nextOpp=hIsSlot?na:nh;
  const curWhen=cupShortDate(rawGame&&rawGame.startTime);
  const nextWhen=cupShortDate(nextMatch.startTime);
  return '<div class="glass cup-tree" aria-label="מסלול העלייה בהגרלה">'+
    '<div class="cup-tree-hd"><span>מסלול העלייה בהגרלה</span><em>'+esc(curRound)+' ← '+esc(nextRound)+'</em></div>'+
    '<div class="cup-tree-grid">'+
      '<div class="cup-tree-box is-cur">'+
        '<div class="cup-tree-lbl">'+esc(curRound)+(curWhen?' · '+esc(curWhen):'')+'</div>'+
        '<div class="cup-tree-tm">'+logoImg(curG.home.id,'tlogo')+'<span>'+esc(shortName(curG.home.name))+'</span></div>'+
        '<div class="cup-tree-tm">'+logoImg(curG.away.id,'tlogo')+'<span>'+esc(shortName(curG.away.name))+'</span></div>'+
      '</div>'+
      '<div class="cup-tree-conn" aria-hidden="true">'+
        '<svg viewBox="0 0 36 64" fill="none"><path d="M36 16 H20 V48 H36 M20 32 H4 M10 26 L4 32 L10 38" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>'+
        '<span>המנצחת</span>'+
      '</div>'+
      '<div class="cup-tree-box is-next">'+
        '<div class="cup-tree-lbl">'+esc(nextRound)+(nextWhen?' · '+esc(nextWhen):'')+'</div>'+
        '<div class="cup-tree-tm is-tbd">'+
          '<span class="cup-split-crest" aria-hidden="true">'+logoImg(curG.home.id,'tlogo')+logoImg(curG.away.id,'tlogo')+'</span>'+
          '<span>המנצחת</span>'+
        '</div>'+
        '<div class="cup-tree-tm">'+cupCrestHtml(nextOpp, curG)+'<span>'+esc(cupDisplayTeamName(nextOpp, curG))+'</span></div>'+
      '</div>'+
    '</div>'+
  '</div>';
}
async function fillCupTable(gid, g, pan){
  pan.innerHTML=kickLoader(true);
  const cid=g.competitionId;
  const compName=(LEAGUES[cid]&&LEAGUES[cid].name)||g.competition||'גביע';
  const hid=g.home&&g.home.id, aid=g.away&&g.away.id;
  const hi=new Set([String(hid||''), String(aid||'')].filter(Boolean));

  let rawGame=(lastDetail&&lastDetail.game&&String(lastDetail.game.id)===String(gid)) ? lastDetail.game : null;
  if(!rawGame){
    const gd=await fetchJson(API_BASE+'/game/?'+COMMON+'&gameId='+gid, 60000).catch(()=>null);
    rawGame=gd&&(gd.game||(gd.games&&gd.games[0]))||null;
  }

  let hLeague=rawGame&&rawGame.homeCompetitor&&rawGame.homeCompetitor.mainCompetitionId;
  let aLeague=rawGame&&rawGame.awayCompetitor&&rawGame.awayCompetitor.mainCompetitionId;
  if((!hLeague||!aLeague) && (hid||aid)){
    const cids=[hid,aid].filter(Boolean).join(',');
    const cd=await fetchJson(API_BASE+'/competitors/?'+COMMON+'&competitors='+cids, 30*60*1000).catch(()=>null);
    for(const c of (cd&&cd.competitors||[])){
      if(String(c.id)===String(hid) && !hLeague) hLeague=c.mainCompetitionId;
      if(String(c.id)===String(aid) && !aLeague) aLeague=c.mainCompetitionId;
    }
  }
  const leagueIds=[...new Set([hLeague,aLeague].map(Number).filter(id=>id>0 && id!==Number(cid)))];

  const [leagueResults, hResData, aResData, compFixData, compResData]=await Promise.all([
    Promise.all(leagueIds.map(async lid=>{
      const url=API_BASE+'/standings/?'+COMMON+'&competitions='+lid+'&live=false';
      const [rows, rawSt]=await Promise.all([
        fetchStandings(lid, false).catch(()=>null),
        LEAGUES[lid]?Promise.resolve(null):fetchJson(url).catch(()=>null),
      ]);
      if(!rows||!rows.length) return null;
      const dn=rawSt&&rawSt.standings&&rawSt.standings[0]&&rawSt.standings[0].displayName;
      const meta=LEAGUES[lid]||{name:dn||'ליגה מקומית',group:''};
      return {lid, rows, meta, rank:(LEAGUES[lid]&&LEAGUES[lid].rank)||0};
    })),
    hid ? fetchJson(API_BASE+'/games/results/?'+COMMON+'&competitors='+hid+'&competitions='+cid, 5*60*1000).catch(()=>null) : Promise.resolve(null),
    aid ? fetchJson(API_BASE+'/games/results/?'+COMMON+'&competitors='+aid+'&competitions='+cid, 5*60*1000).catch(()=>null) : Promise.resolve(null),
    fetchJson(API_BASE+'/games/fixtures/?'+COMMON+'&competitions='+cid, 5*60*1000).catch(()=>null),
    fetchJson(API_BASE+'/games/results/?'+COMMON+'&competitions='+cid, 5*60*1000).catch(()=>null),
  ]);

  if(!pan.isConnected) return;

  const leagues=leagueResults.filter(Boolean).sort((a,b)=>b.rank-a.rank);
  const curSeason=rawGame&&rawGame.seasonNum;
  const curStage=rawGame&&rawGame.stageNum;
  const curStartMs=rawGame&&rawGame.startTime ? new Date(rawGame.startTime).getTime() : Date.now();

  const filterPrev=(data)=>{
    const arr=(data&&Array.isArray(data.games))?data.games:[];
    return arr.filter(m=>{
      if(!m || String(m.id)===String(gid)) return false;
      if(curSeason!=null && m.seasonNum!=null && Number(m.seasonNum)!==Number(curSeason)) return false;
      if(curStage!=null && m.stageNum!=null && Number(m.stageNum)>Number(curStage)) return false;
      if(curSeason==null && m.startTime){
        const diff=curStartMs - new Date(m.startTime).getTime();
        if(diff<0 || diff>270*86400000) return false;
      }
      return true;
    }).sort((a,b)=>(Number(a.stageNum||0)-Number(b.stageNum||0)) || (new Date(a.startTime||0)-new Date(b.startTime||0)));
  };
  const hPrev=filterPrev(hResData);
  const aPrev=filterPrev(aResData);

  // Merge competition fixtures + results for this season (deduped by game id)
  const allCupMap=new Map();
  for(const src of [compResData, compFixData]){
    for(const m of (src&&Array.isArray(src.games)?src.games:[])){
      if(!m||!m.id) continue;
      if(curSeason!=null && m.seasonNum!=null && Number(m.seasonNum)!==Number(curSeason)) continue;
      allCupMap.set(String(m.id), m);
    }
  }
  const allCup=[...allCupMap.values()];
  const stagesMap=new Map();
  for(const m of allCup){
    const sn=Number(m.stageNum||0);
    if(!stagesMap.has(sn)) stagesMap.set(sn, []);
    stagesMap.get(sn).push(m);
  }
  const stageNums=[...stagesMap.keys()].sort((a,b)=>b-a);
  const nextStageNum=(curStage!=null && stageNums.find(sn=>sn>Number(curStage))) || null;
  const nextStageGames=nextStageNum!=null ? (stagesMap.get(nextStageNum)||[]) : [];
  const nextMatch=nextStageGames.find(m=>
    cupMatchesTeam(m.homeCompetitor, hid, g.home&&g.home.name) ||
    cupMatchesTeam(m.awayCompetitor, hid, g.home&&g.home.name) ||
    cupMatchesTeam(m.homeCompetitor, aid, g.away&&g.away.name) ||
    cupMatchesTeam(m.awayCompetitor, aid, g.away&&g.away.name)
  ) || null;

  const sections=[];
  const navItems=[];

  // 1. Domestic League Table
  if(leagues.length){
    const primaryName=leagues[0].meta.name||'הליגה המקומית';
    navItems.push({id:'cup-sec-table', label:'טבלת '+primaryName});
    const switcher=leagues.length>1
      ? '<div class="cup-seg" role="tablist">'+leagues.map((lg,idx)=>
          '<button type="button" class="cup-seg-btn'+(idx===0?' on':'')+'" data-cup-lg="'+idx+'" role="tab" aria-selected="'+(idx===0?'true':'false')+'">'+esc(lg.meta.name)+'</button>'
        ).join('')+'</div>'
      : '';
    const boards=leagues.map((lg,idx)=>
      '<div class="cup-lg-pane'+(idx===0?' on':'')+'" data-cup-lg-pane="'+idx+'">'+
        standingsBoardHtml(lg.rows,{cid:lg.lid,meta:lg.meta,highlightIds:hi,mode:tableMode(),picker:false})+
      '</div>'
    ).join('');
    sections.push(
      '<section class="cup-sec" id="cup-sec-table">'+
        '<div class="cup-sec-hd">'+
          '<div><h3>טבלת '+esc(primaryName)+'</h3><p>דירוג הקבוצות בליגה המקומית</p></div>'+
          switcher+
        '</div>'+
        boards+
      '</section>'
    );
  }

  // 2. Road in the Cup
  if(g.home && g.away){
    const curRound=cupRoundLabel(rawGame&&rawGame.competitionDisplayName, compName);
    navItems.push({id:'cup-sec-road', label:'הדרך לכאן'});
    sections.push(
      '<section class="cup-sec" id="cup-sec-road">'+
        '<div class="cup-sec-hd">'+
          '<div><h3>הדרך לכאן</h3><p>'+esc(compName)+(curRound?' · '+esc(curRound):'')+'</p></div>'+
        '</div>'+
        '<div class="cup-road-list">'+
          cupRoadCardHtml(g.home, g.away, hPrev, g, rawGame, nextMatch, compName)+
          cupRoadCardHtml(g.away, g.home, aPrev, g, rawGame, nextMatch, compName)+
        '</div>'+
      '</section>'
    );
  }

  // 3. Draw Bracket Chart
  if(stageNums.length){
    const defaultStage=nextStageNum!=null ? nextStageNum : (curStage!=null && stagesMap.has(Number(curStage)) ? Number(curStage) : stageNums[0]);
    const defGames=stagesMap.get(defaultStage)||[];
    const defLabel=cupRoundLabel(defGames[0]&&defGames[0].competitionDisplayName, compName) || 'שלב הנוק־אאוט';
    navItems.push({id:'cup-sec-draw', label:'תרשים ההגרלה'});

    const stageTabs=stageNums.length>1
      ? '<div class="cup-seg" role="tablist">'+stageNums.slice(0,3).map(sn=>{
          const sg=stagesMap.get(sn)||[];
          const lbl=cupRoundLabel(sg[0]&&sg[0].competitionDisplayName, compName)||('שלב '+sn);
          const on=sn===defaultStage;
          return '<button type="button" class="cup-seg-btn'+(on?' on':'')+'" data-cup-stage="'+sn+'" role="tab" aria-selected="'+(on?'true':'false')+'">'+esc(lbl)+' <em>'+sg.length+'</em></button>';
        }).join('')+'</div>'
      : '';

    const stagePanes=stageNums.slice(0,3).map(sn=>{
      const sg=(stagesMap.get(sn)||[]).slice().sort((a,b)=>{
        const af=cupMatchesTeam(a.homeCompetitor,hid,g.home&&g.home.name)||cupMatchesTeam(a.awayCompetitor,hid,g.home&&g.home.name)||cupMatchesTeam(a.homeCompetitor,aid,g.away&&g.away.name)||cupMatchesTeam(a.awayCompetitor,aid,g.away&&g.away.name)||String(a.id)===String(gid);
        const bf=cupMatchesTeam(b.homeCompetitor,hid,g.home&&g.home.name)||cupMatchesTeam(b.awayCompetitor,hid,g.home&&g.home.name)||cupMatchesTeam(b.homeCompetitor,aid,g.away&&g.away.name)||cupMatchesTeam(b.awayCompetitor,aid,g.away&&g.away.name)||String(b.id)===String(gid);
        if(af!==bf) return af?-1:1;
        return new Date(a.startTime||0)-new Date(b.startTime||0);
      });
      const on=sn===defaultStage;
      return '<div class="cup-stage-pane'+(on?' on':'')+'" data-cup-stage-pane="'+sn+'">'+
        '<div class="cup-pairs">'+sg.map(m=>cupPairHtml(m, g, compName)).join('')+'</div>'+
      '</div>';
    }).join('');

    sections.push(
      '<section class="cup-sec" id="cup-sec-draw">'+
        '<div class="cup-sec-hd">'+
          '<div><h3>תרשים ההגרלה · '+esc(defLabel)+'</h3><p>'+esc(compName)+' · '+defGames.length+' משחקים</p></div>'+
        '</div>'+
        cupBracketTreeHtml(g, rawGame, nextMatch, compName)+
        stageTabs+
        stagePanes+
      '</section>'
    );
  }

  if(!sections.length){
    pan.innerHTML='<div class="glass state-msg">אין טבלה</div>';
    return;
  }

  const navHtml=navItems.length>1
    ? '<nav class="cup-nav" aria-label="מעבר בין חלקי הטבלה">'+navItems.map((it,idx)=>
        '<button type="button" class="cup-nav-pill'+(idx===0?' on':'')+'" data-cup-jump="'+it.id+'">'+esc(it.label)+'</button>'
      ).join('')+'</nav>'
    : '';

  pan.innerHTML='<div class="cup-wrap">'+navHtml+sections.join('')+'</div>';
}
document.addEventListener('click',e=>{
  const jmp=e.target.closest('[data-cup-jump]');
  if(jmp){
    const wrap=jmp.closest('.cup-wrap');
    if(wrap) wrap.querySelectorAll('[data-cup-jump]').forEach(x=>x.classList.toggle('on',x===jmp));
    const el=document.getElementById(jmp.dataset.cupJump);
    if(el) el.scrollIntoView({behavior:'smooth',block:'start'});
    return;
  }
  const lg=e.target.closest('[data-cup-lg]');
  if(lg){
    const sec=lg.closest('.cup-sec');
    if(!sec) return;
    sec.querySelectorAll('[data-cup-lg]').forEach(x=>{ x.classList.toggle('on',x===lg); x.setAttribute('aria-selected',x===lg?'true':'false'); });
    sec.querySelectorAll('[data-cup-lg-pane]').forEach(p=>p.classList.toggle('on',p.dataset.cupLgPane===lg.dataset.cupLg));
    return;
  }
  const st=e.target.closest('[data-cup-stage]');
  if(st){
    const sec=st.closest('.cup-sec');
    if(!sec) return;
    sec.querySelectorAll('[data-cup-stage]').forEach(x=>{ x.classList.toggle('on',x===st); x.setAttribute('aria-selected',x===st?'true':'false'); });
    sec.querySelectorAll('[data-cup-stage-pane]').forEach(p=>p.classList.toggle('on',p.dataset.cupStagePane===st.dataset.cupStage));
    const h3=sec.querySelector('.cup-sec-hd h3');
    const lbl=st.textContent.replace(/\d+\s*$/,'').trim();
    if(h3 && lbl) h3.textContent='תרשים ההגרלה · '+lbl;
  }
});
async function fillMatchTable(gid, pan){
  if(!gid||!pan) return;
  const g=(lastDetail&&lastDetail.g)||gamesById.get(String(gid));
  const cid=g&&g.competitionId;
  if(!cid){ pan.innerHTML='<div class="glass state-msg">אין טבלה למשחק הזה</div>'; return; }
  const rows=await fetchStandings(cid, false).catch(()=>{ sbbTableFailed.add(Number(cid)); return null; });
  if((!rows||!rows.length)&&sbbTableFailed.has(Number(cid))){ pan.innerHTML=sbbErrHtml('לא הצלחנו לטעון את הטבלה','mtable',gid); return; }
  if(!rows||!rows.length){ return fillCupTable(gid, g, pan); }
  const meta=LEAGUES[cid]||{name:g.competition||'ליגה',group:''};
  const hi=new Set([String(g.home&&g.home.id||''), String(g.away&&g.away.id||'')].filter(Boolean));
  pan.innerHTML=standingsBoardHtml(rows,{cid,meta,highlightIds:hi,mode:tableMode(),picker:false});
}

/* ===================================================
   כרטיס שחקן — פרטים מלאים + ויקיפדיה
   =================================================== */
function calcAge(birth){
  if(!birth)return null;
  const b=new Date(birth);if(isNaN(b))return null;
  const now=new Date();
  let a=now.getFullYear()-b.getFullYear();
  if(now.getMonth()<b.getMonth()||(now.getMonth()===b.getMonth()&&now.getDate()<b.getDate()))a--;
  return a;
}
async function openPlayer(aid,aname,role){
  if(!aid)return;
  if(!modal.classList.contains('open')) lastFocus=document.activeElement;
  const gen=sbbOpenSheet(); openingId=null; sheet.classList.remove('ov2-sheet');
  modal.classList.add('open'); modal.setAttribute('aria-hidden','false');
  document.body.style.overflow='hidden';
  document.body.classList.add('sheet-open');
  const closeBtn='<button class="team-close" onclick="closeTeam()" aria-label="סגור">✕</button>';
  sheet.innerHTML='<div class="team-hero">'+playerImg(aid,aname,58)+'<h3>'+esc(aname)+'</h3>'+closeBtn+'</div>'+kickLoader();
  sheet.scrollTop=0;
  const wikiPromise=fetchWikiCareer(aname, role==='coach');
  let a=null;
  const data=await fetchJson(API_BASE+'/athletes/?'+COMMON+'&athletes='+aid, 120000);
  if(data)a=(data.athletes&&data.athletes[0])||data.athlete||null;
  let facts='';
  if(a){
    const rows=[];
    const age=calcAge(a.birthDate||a.dateOfBirth);
    if(age)rows.push('<div class="m-row"><span class="m-ico">🎂</span><b>גיל:</b> '+age+'</div>');
    const nat=a.nationalityName||(a.nationality&&a.nationality.name)||a.countryName||'';
    if(nat)rows.push('<div class="m-row"><span class="m-ico">🌍</span><b>לאום:</b> '+esc(nat)+'</div>');
    const club=a.clubName||(a.club&&a.club.name)||(a.competitor&&a.competitor.name)||'';
    if(club)rows.push('<div class="m-row"><span class="m-ico">🏟</span><b>קבוצה:</b> '+esc(shortName(club))+'</div>');
    const pos=a.positionName||(a.position&&a.position.name)||'';
    if(pos)rows.push('<div class="m-row"><span class="m-ico">🎯</span><b>עמדה:</b> '+esc(pos)+'</div>');
    if(a.height)rows.push('<div class="m-row"><span class="m-ico">📏</span><b>גובה:</b> '+esc(String(a.height))+' ס"מ</div>');
    if(a.jerseyNumber!=null)rows.push('<div class="m-row"><span class="m-ico">👕</span><b>מספר:</b> '+esc(String(a.jerseyNumber))+'</div>');
    const stats=a.stats||a.seasonStats||a.statistics||null;
    if(stats&&typeof stats==='object'&&!Array.isArray(stats)){
      const known={goals:'שערים',assists:'בישולים',games:'הופעות',appearances:'הופעות',yellowCards:'צהובים',redCards:'אדומים',minutes:'דקות'};
      for(const[k,label]of Object.entries(known)){
        if(stats[k]!=null)rows.push('<div class="m-row"><b>'+label+':</b> '+esc(String(stats[k]))+'</div>');
      }
    }
    if(Array.isArray(a.stats)){
      a.stats.slice(0,8).forEach(s=>{
        if(s&&s.name&&s.value!=null) rows.push('<div class="m-row"><b>'+esc(s.name)+':</b> '+esc(String(s.value))+'</div>');
      });
    }
    if(rows.length)facts='<div class="glass fx-meta">'+rows.join('')+'</div>';
  }
  let wiki=await wikiPromise;
  const latin=(a&&a.nameForURL||'').replace(/-/g,' ').trim();
  const clubPage=wiki&&/מועדון כדורגל הוא|is an? .*football club/i.test(wiki.extract||'');
  if((!wiki||!wiki.sections||!wiki.sections.length||clubPage) && (latin|| (a&&(a.englishName||a.nameEng)))){
    const alt=latin||a.englishName||a.nameEng;
    if(alt && alt.toLowerCase()!==String(aname).toLowerCase()){
      const w2=await fetchWikiCareer(alt, role==='coach');
      if(w2&&((w2.sections&&w2.sections.length)||w2.extract) && !/מועדון כדורגל הוא|is an? .*football club/i.test(w2.extract||'')) wiki=w2;
    }
  }
  if(wiki&&wiki.facts&&wiki.facts.length){
    const FACT_HE={'full name':'שם מלא','date of birth':'לידה','place of birth':'מקום לידה','height':'גובה','position':'עמדה','birth name':'שם לידה'};
    const extra=wiki.facts.map(f=>{
      const k=(f.k||'').replace(/[:\s]+$/,'').trim();
      const he=FACT_HE[k.toLowerCase()] || (/[א-ת]/.test(k)?k:null);
      if(!he) return null;
      let v=String(f.v||'').replace(/\s+/g,' ').trim();
      const iso=v.match(/(\d{4}-\d{2}-\d{2})/);
      if(he==='לידה' && iso){
        v=new Date(iso[1]+'T12:00:00').toLocaleDateString('he-IL',{day:'numeric',month:'long',year:'numeric'});
      }
      if(he!=='שם מלא' && /[A-Za-z]{4,}/.test(v) && !/[א-ת]/.test(v)) return null;
      return {k:he,v};
    }).filter(Boolean).filter(f=>/לידה|שם מלא|מדינה|מקום/.test(f.k)).slice(0,6);
    if(extra.length){
      facts+=(facts?'':'')+'<div class="glass fx-meta">'+extra.map(f=>'<div class="m-row"><b>'+esc(f.k)+':</b> '+esc(f.v)+'</div>').join('')+'</div>';
    }
  }
  if(wiki) await resolveCareerLogos(wiki);
  const career=careerHtml(wiki);
  let wikiHtml='';
  const heText=wiki&&wiki.lang==='he' && /[א-ת]/.test((wiki.extract||'')+(wiki.desc||''));
  if(wiki&&heText){
    wikiHtml='<div class="glass wiki-card">'+
      (wiki.img?'<img class="wiki-banner" src="'+esc(wiki.img)+'" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">':'')+
      '<div class="wiki-body">'+
      (wiki.desc?'<div class="wiki-desc">'+esc(wiki.desc)+'</div>':'')+
      '<div class="wiki-extract">'+esc(wiki.extract)+'</div>'+
      (wiki.url?'<a class="wiki-link" href="'+esc(wiki.url)+'" target="_blank" rel="noopener">ויקיפדיה ←</a>':'')+
      '</div></div>';
  }
  let matchPerf='';
  const ctx=lastMatchCtx&&lastMatchCtx.byId&&lastMatchCtx.byId.get(String(aid));
  if(ctx){
    const want=[[27,'שערים'],[26,'בישולים'],[76,'xG'],[79,'xGOT'],[3,'בעיטות'],[4,'למסגרת'],[46,'מסירות מפתח'],[19,'מסירות'],[45,'נגיעות'],[23,'הצלות'],[41,'חטיפות'],[42,'עבירות']];
    const cells=want.map(([t,lab])=>{
      const s=(ctx.p.stats||[]).find(x=>x.type===t);
      if(!s||s.value==null||s.value===''||s.value==='0')return'';
      return '<div class="mp-cell"><div class="k">'+lab+'</div><div class="v">'+esc(String(s.value))+'</div></div>';
    }).filter(Boolean).join('');
    matchPerf='<div class="glass mp-box"><div class="mp-rate '+rateClass(ctx.r)+'">'+ctx.r.toFixed(1)+'</div>'+
      '<div class="mp-sub">'+esc(shortName(ctx.team.name))+' · '+ctx.r.toFixed(1)+'</div>'+
      (cells?'<div class="mp-grid">'+cells+'</div>':'')+'</div>';
  }
  let heat='';
  const shots=(lastMatchCtx&&lastMatchCtx.shots)||[];
  const mine=shots.filter(s=>{
    const who=athleteOf(lastMatchCtx&&lastMatchCtx.memMap, s.playerId);
    return String(who.id)===String(aid);
  });
  if(mine.length){
    heat='<div class="pos-title" style="padding-inline:18px">מפת חום במשחק</div><div class="heat-map">'+
      '<svg viewBox="0 0 70 108" preserveAspectRatio="none"><rect width="70" height="108" fill="#123020"/><rect x="1" y="1" width="68" height="106" fill="none" stroke="rgba(242,244,248,.4)" stroke-width=".6"/><line x1="1" y1="54" x2="69" y2="54" stroke="rgba(242,244,248,.35)" stroke-width=".5"/></svg>'+
      mine.map(s=>{
        const home=s.competitorNum===1;
        const x=home?(Number(s.line)||50):(100-(Number(s.line)||50));
        const y=home?(100-(Number(s.side)||50)):(Number(s.side)||50);
        return '<span class="heat-blob" style="left:'+x+'%;top:'+y+'%"></span>';
      }).join('')+'</div>';
  }
  let recent='';
  let rec=a&&(a.recentGames||a.lastMatches||a.games||a.recentMatches)||[];
  if(!rec.length && a&&a.clubId){
    try{
      const raw=await fetchJson(API_BASE+'/games/?'+COMMON+'&competitors='+a.clubId+'&startDate='+dateStr(-45)+'&endDate='+dateStr(1), 10*60*1000);
      rec=(raw&&raw.games||[]).filter(m=>m&&(m.statusGroup===4)).sort((x,y)=>new Date(y.startTime||0)-new Date(x.startTime||0)).slice(0,6);
    }catch(e){}
  }
  if(Array.isArray(rec)&&rec.length){
    recent='<div class="pos-title" style="padding-inline:18px">משחקים אחרונים</div><section class="glass league-group">'+
      rec.slice(0,6).map(m=>{
        const h=m.homeCompetitor||m.home||{}, aw=m.awayCompetitor||m.away||{};
        return '<div class="h2h-row"><span>'+esc(shortName(h.name||'',12))+'</span><span class="num" style="direction:ltr">'+(aw.score??'-')+' - '+(h.score??'-')+'</span><span style="text-align:left">'+esc(shortName(aw.name||'',12))+'</span></div>';
      }).join('')+'</section>';
  }
  let cmp='';
  if(lastMatchCtx&&lastMatchCtx.byId){
    const others=[...lastMatchCtx.byId.values()].filter(x=>String(x.p.id)!==String(aid)).slice(0,8);
    if(others.length){
      cmp='<div class="pos-title" style="padding-inline:18px">השווה במשחק</div><div class="cmp-chips">'+
        others.map(x=>'<button type="button" class="chip player-open" data-aid="'+x.p.id+'" data-aname="'+esc(x.p.name)+'">'+esc(shortPlayerName(x.p.name))+' '+x.r.toFixed(1)+'</button>').join('')+'</div>';
    }
  }
  const empty=(!facts&&!wikiHtml&&!matchPerf&&!career)?'<div class="glass state-msg">אין מידע נוסף</div>':'';
  sbbPaint(gen,'<div class="team-hero">'+playerImg(aid,aname,58)+'<h3>'+esc(aname)+'</h3>'+closeBtn+'</div>'+matchPerf+heat+cmp+facts+career+recent+wikiHtml+empty+'<div style="height:20px"></div>',false);
}
document.addEventListener('click',e=>{
  const p=e.target.closest('.player-open');
  if(p&&p.dataset.aid){e.stopPropagation();openPlayer(p.dataset.aid,p.dataset.aname,p.dataset.role)}
});
function sbbSyncHome(){
  const down=sbbDown&&!(lastTodayGames||[]).length;
  const home=document.getElementById('page-home');
  if(home) home.classList.toggle('sbb-down',down);
  const ab=document.getElementById('abroad-all');
  if(ab) ab.classList.toggle('sbb-off',!(lastAbroadMatches||[]).length);
}
async function tick(){
  const p=await fetchTodayGames();
  const wasDown=sbbDown;
  sbbDown=!!p&&p.source==='down';
  lastTodayGames=p.games||[];
  if(lastTodayGames.length){
    const byId=new Map((calGames||[]).map(g=>[String(g.id),g]));
    lastTodayGames.forEach(g=>byId.set(String(g.id),g));
    calGames=[...byId.values()];
  }
  applyHomeFilter();
  detectGoals(lastTodayGames);
  (lastTodayGames||[]).forEach(patchLiveScore);
  if(document.getElementById('page-results').classList.contains('visible')) renderResults();
  featuredGame=pickFeatured(p.games);
  renderFeaturedBanner();
  if(document.getElementById('page-featured').classList.contains('visible')) loadFeatured(true);
  if(modal.classList.contains('open') && openingId){
    const og=gamesById.get(String(openingId));
    if(og&&og.isLive){
      const data=await fetchJson(API_BASE+'/game/?'+COMMON+'&gameId='+openingId+'&_='+Math.floor(Date.now()/8000), 8000);
      const raw=data&&(data.game||((data.games||[])[0]));
      if(raw){ applyLiveGame(og, raw); patchLiveScore(og); }
    }
  }
  stampUpdated(p);
  sbbSyncHome();
  if(wasDown&&!sbbDown) sbbReloadSide();
  const stale=document.getElementById('stale-bar');
  if(stale) stale.classList.toggle('on', !p || p.source==='demo' || p.source==='down' || (p.source==='cache' && Date.now()-(p.fetchedAt||0)>10*60*1000));
}
renderHomeChips();
renderFavBar();
(function paintCache(){
  try{
    const c=JSON.parse(localStorage.getItem(CACHE_KEY));
    if(c&&c.games&&c.games.length){
      lastTodayGames=(c.games||[]).filter(g=>g&&g.startTime&&dayKey(g.startTime)===dayKey(Date.now()));
      lastTodayGames.forEach(g=>{
        if(g&&g.id){
          g.tvs=null; g.tv=''; g._tvChecked=false;
          gamesById.set(String(g.id),g);
          if(g.isLive) armClock(g);
        }
      });
      applyHomeFilter();
      stampUpdated({...c,source:'cache'});
    }
  }catch{}
})();
tick();
/* v193: bootFromHash() runs at the end of startSportbb, after every declaration is initialised */
(function liveLoop(){
  const delay=(lastTodayGames||[]).some(g=>g.isLive)?8000:22000;
  setTimeout(async()=>{
    if(!document.hidden) await tick();
    liveLoop();
  }, delay);
})();
setInterval(()=>{
  if(document.hidden) return;
  const seen=new Set();
  (lastTodayGames||[]).concat(calGames||[]).forEach(g=>{
    if(g&&g.isLive&&g.id&&!seen.has(String(g.id))){ seen.add(String(g.id)); paintClock(g); }
  });
},1000);
function refreshVisit(){
  tick();
  loadHeadlines();
}
document.addEventListener('visibilitychange',()=>{ if(!document.hidden) refreshVisit(); });
window.addEventListener('pageshow', e=>{ if(e && e.persisted) refreshVisit(); });
window.addEventListener('focus',()=>{ if(!document.hidden) refreshVisit(); });

/* ===================================================
   דף תוצאות מאוחד — חלוקות + עיצובים
   =================================================== */

function dayKey(dt){return new Intl.DateTimeFormat('en-CA',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(dt))}
function isResultsDayGame(g,key){
  if(!g||!g.startTime)return false;
  const start=dayKey(g.startTime);
  if(start===key)return true;
  return key===jerYmd(0)&&todayCarryDay===key&&start===jerYmd(-1)&&todayCarryGames.has(String(g.id));
}
function matchCenterHtml(g){
  const t=kickoffOf(g);
  return (g.started
    ?'<div class="score">'+(g.away.score??0)+' – '+(g.home.score??0)+'</div>'+(g.isLive?'<div class="minute" data-live-clk="'+g.id+'" data-clk-pre="● ">● '+esc(liveClock(g))+'</div>':(g.isStopped||isStoppedGame(g))?'<div class="kickoff">'+esc(g.statusText||'מושהה')+'</div>':'<div class="kickoff">סיום</div>')
    :'<div class="kickoff time">'+(t||esc(g.statusText))+'</div>');
}
function gameRowHtml(g){
  const cell=(side,cls,logoFirst)=>'<div class="fx-team '+cls+'">'+
    (logoFirst?logoImg(g[side].id,'tlogo'):'')+
    '<span>'+esc(shortName(g[side].name))+'</span>'+
    (logoFirst?'':logoImg(g[side].id,'tlogo'))+
    '</div>';
  const label=esc((g.home.name||'')+' נגד '+(g.away.name||''));
  return '<button type="button" class="fx-card match-open'+(g.isLive?' live':'')+'" data-gid="'+g.id+'" aria-label="'+label+'">'+
    '<div class="fx-teams">'+
      cell('away','away',false)+
      '<div class="fx-mid">'+matchCenterHtml(g)+'</div>'+
      cell('home','home',true)+
    '</div>'+
    (tvsOf(g).length?'<div class="fx-tv">'+tvHtml(g)+'</div>':'')+
    (g.odds && !g.started ? '<div class="odds-wrap">'+oddsPillsHtml(g.odds)+'</div>' : '')+
    '</button>';
}
function renderDayStrip(){
  const strip=document.getElementById('day-strip');
  if(!strip)return;
  const liveDays=new Set((calGames||[]).filter(g=>g.isLive&&g.startTime).map(g=>dayKey(g.startTime)));
  if((calGames||[]).some(g=>g&&g.isLive&&isResultsDayGame(g,jerYmd(0)))) liveDays.add(jerYmd(0));
  let out='';
  for(let i=-1;i<=12;i++){
    const [y,m,dd]=jerYmd(i).split('-').map(Number);
    const d=new Date(y,m-1,dd,12);
    const dw=i===0?'היום':i===1?'מחר':i===-1?'אתמול':d.toLocaleDateString('he-IL',{weekday:'short'});
    const on=i===calDay;
    out+='<button type="button" class="day-chip'+(on?' active':'')+'" data-day="'+i+'" role="tab" aria-selected="'+(on?'true':'false')+'">'+
      (liveDays.has(jerYmd(i))?'<span class="live-mark" aria-label="יש משחק חי"></span>':'')+
      '<div class="dw">'+dw+'</div><div class="dn">'+dd+'</div>'+
      '<div class="dm">'+d.toLocaleDateString('he-IL',{month:'short'})+'</div></button>';
  }
  const keepX=strip.scrollLeft, sameDay=String(strip.dataset.day)===String(calDay);
  strip.dataset.day=String(calDay);
  strip.innerHTML=out;
  strip.querySelectorAll('.day-chip').forEach(b=>b.addEventListener('click',()=>{
    calDay=+b.dataset.day;renderDayStrip();
    const box=document.getElementById('results-full');
    if(box) showResultsLoader(box);
    loadDay(calDay,true).then(()=>{renderDayStrip();renderCal();renderResults()});
  }));
  const on=strip.querySelector('.day-chip.active');
  /* v193: scroll the strip sideways only; scrollIntoView also dragged the page back to the top */
  if(sameDay && keepX) strip.scrollLeft=keepX;
  else if(on && strip.clientWidth){
    const a=on.getBoundingClientRect(), b=strip.getBoundingClientRect();
    strip.scrollLeft+=(a.left+a.width/2)-(b.left+b.width/2);
  } else if(on) delete strip.dataset.day;
}
function filterBySearch(games,q){
  if(!q)return games;
  const n=q.toLowerCase();
  return games.filter(g=>
    (g.home.name||'').toLowerCase().includes(n)||
    (g.away.name||'').toLowerCase().includes(n)||
    (g.competition||'').toLowerCase().includes(n)||
    (g.tv||'').toLowerCase().includes(n)
  );
}
function emptyResults(q){
  return '<div class="glass state-msg">אין משחקים ביום הזה</div>';
}
function liveProgressPct(g){
  if(!g||!g.isLive) return 0;
  const disp=String(g.gameTimeDisplay||'');
  const st=String(g.statusText||'');
  if(/מחצית|הפסקה|^HT$|Break/i.test(disp)||/מחצית|הפסקה/.test(st)) return 50;
  let mins=null;
  const c=g._clk;
  if(c&&!c.pause){
    const elapsed=Math.max(0,Math.floor((Date.now()-c.t)/60000));
    mins=(c.min||0)+(c.stoppage?(c.extra||0):0)+elapsed;
  }
  if(mins==null&&g.gameTime!=null&&!isNaN(Number(g.gameTime))) mins=Number(g.gameTime);
  if(mins==null){
    const m=disp.match(/(d+)/);
    if(m) mins=+m[1];
  }
  if(mins==null||mins<0) mins=5;
  return Math.max(4,Math.min(100,Math.round((mins/90)*100)));
}
function resultsCardHtml(g, withLeague){
  const isLive=!!g.isLive;
  const started=!!g.started;
  const stopped=!!g.isStopped||isStoppedGame(g);
  const isDone=!stopped&&(!!g.isDone||(started&&!isLive));
  const label=esc((g.home.name||'')+' נגד '+(g.away.name||''));
  const hasTv=tvsOf(g).length>0;
  const tvBlock=hasTv?'<span class="rc-tv">'+tvHtml(g)+'</span>':'';

  let statusInner='';
  if(isLive){
    statusInner='<span class="rc-live-pill"><i class="rc-live-dot"></i>LIVE</span>'+
      '<span class="rc-live-time" dir="ltr" data-live-clk="'+g.id+'">'+esc(liveClock(g)||'חי')+'</span>'+
      tvBlock;
  }else if(stopped){
    statusInner='<span class="rc-done-label">'+esc(g.statusText||'מושהה')+'</span>'+tvBlock;
  }else if(isDone){
    const ko=kickoffOf(g);
    statusInner='<span class="rc-done-label">הסתיים</span>'+
      (ko?'<span class="rc-done-time" dir="ltr">'+esc(ko)+'</span>':'')+
      tvBlock;
  }else{
    statusInner=      '<span class="rc-kickoff" dir="ltr">'+esc(kickoffOf(g)||g.statusText||'—')+'</span>'+
      tvBlock;
  }

  const hScore=g.home&&g.home.score!=null?g.home.score:0;
  const aScore=g.away&&g.away.score!=null?g.away.score:0;
  const hWin=isDone&&hScore>aScore;
  const aWin=isDone&&aScore>hScore;

  const teamsHtml='<span class="rc-teams">'+
    '<span class="rc-team'+(hWin?' is-win':'')+(aWin?' is-lose':'')+'">'+
      logoImg(g.home.id,'tlogo rc-crest')+
      '<span class="rc-tname">'+esc(shortName(g.home.name))+'</span>'+
    '</span>'+
    '<span class="rc-team'+(aWin?' is-win':'')+(hWin?' is-lose':'')+'">'+
      logoImg(g.away.id,'tlogo rc-crest')+
      '<span class="rc-tname">'+esc(shortName(g.away.name))+'</span>'+
    '</span>'+
  '</span>';

  let leftHtml='', oddsHtml='';
  if(started){
    leftHtml='<span class="rc-left"><span class="rc-score-box" dir="ltr">'+
      '<span class="rc-sc rc-sc-h'+(hWin?' is-win':'')+'">'+hScore+'</span>'+
      '<span class="rc-sc-div"></span>'+
      '<span class="rc-sc rc-sc-a'+(aWin?' is-win':'')+'">'+aScore+'</span>'+
    '</span></span>';
  }else if(g.odds&&(g.odds.home!=null||g.odds.draw!=null||g.odds.away!=null)){
    const fv=v=>v==null?'–':String(v);
    oddsHtml='<span class="rc-odds" dir="ltr">'+
      '<span class="rc-odd-pill"><span class="rc-odd-k">1</span><span class="rc-odd-v">'+esc(fv(g.odds.home))+'</span></span>'+
      '<span class="rc-odd-pill"><span class="rc-odd-k">X</span><span class="rc-odd-v">'+esc(fv(g.odds.draw))+'</span></span>'+
      '<span class="rc-odd-pill"><span class="rc-odd-k">2</span><span class="rc-odd-v">'+esc(fv(g.odds.away))+'</span></span>'+
    '</span>';
  }

  const progHtml=isLive
    ?'<span class="rc-prog-track"><span class="rc-prog-fill" style="width:'+liveProgressPct(g)+'%"></span></span>'
    :'';

  const lgHtml=withLeague===true&&g.competition?'<span class="rc-lg'+(started?'':' side')+'">'+hxLeagueMark(g)+'<span>'+esc(g.competition)+'</span></span>':'';
  return '<button type="button" class="rc-card match-open'+(isLive?' is-live':'')+(isDone?' is-done':'')+'" data-gid="'+g.id+'" aria-label="'+label+'">'+
(started?lgHtml:'')+
    '<span class="rc-main">'+
      '<span class="rc-status">'+statusInner+'</span>'+
      teamsHtml+
      /* before kickoff the left side is free, so the league sits there at no extra height */
      (started?'':lgHtml)+
      leftHtml+
    '</span>'+
    oddsHtml+
    progHtml+
  '</button>';
}
function sectionByLeague(games){
  const groups=groupByCompetition(games);
  return groups.map(gr=>{
    const cid=gr.games[0]&&gr.games[0].competitionId;
    return '<section class="rc-league-group"><div class="league-header rc-league-head '+(gr.israeli?'israel':'')+'">'+
    leagueLogoImg(cid)+'<span>'+esc(gr.name)+'</span></div><div class="rc-list">'+
    gr.games.sort((a,b)=>new Date(a.startTime)-new Date(b.startTime)).map(resultsCardHtml).join('')+
    '</div></section>';
  }).join('');
}
function hourRowHtml(g){
  const time=g.isLive?(liveClock(g)||'חי'):(kickoffOf(g)||'—');
  const mid=g.started
    ? '<span class="hr-score" dir="ltr">'+(g.away.score??0)+' – '+(g.home.score??0)+'</span>'
    : '<span class="hr-vs">–</span>';
  return '<button type="button" class="hour-row match-open'+(g.isLive?' live':'')+(g.isDone?' done':'')+'" data-gid="'+g.id+'">'+
    '<span class="hr-time" dir="ltr">'+esc(time)+'</span>'+
    '<span class="hr-body">'+
      '<span class="hr-teams">'+
        logoImg(g.home.id,'tlogo')+
        '<span class="hr-name">'+esc(shortName(g.home.name))+'</span>'+
        mid+
        '<span class="hr-name away">'+esc(shortName(g.away.name))+'</span>'+
        logoImg(g.away.id,'tlogo')+
      '</span>'+
      (g.odds&&!g.started?oddsPillsHtml(g.odds):'')+
    '</span>'+
    '<span class="hr-side">'+(g.isLive?'<span class="hr-live">● חי</span>':'')+(tvsOf(g).length?tvHtml(g):'')+'</span>'+
    '</button>';
}
function rcSectionHead(title, count, kind){
  const pulseSvg='<svg class="rc-sec-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="2 12 6 12 9 4 15 20 18 12 22 12"/></svg>';
  const clockSvg='<svg class="rc-sec-ico is-muted" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>';
  const checkSvg='<svg class="rc-sec-ico is-muted" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';
  const ico=kind==='live'?pulseSvg:(kind==='upcoming'?clockSvg:checkSvg);
  const rightTag=kind==='live'?'<span class="rc-sec-live"><span>LIVE</span><i class="rc-sec-dot"></i></span>':'';
  return '<div class="rc-sec-head'+(kind==='live'?' is-live':'')+'">'+
    '<span class="rc-sec-title">'+ico+'<span>'+esc(title)+'</span><span class="rc-sec-cnt">'+count+'</span></span>'+
    '<span class="rc-sec-line"></span>'+
    rightTag+
  '</div>';
}
function sectionByHour(games){
  const list=(games||[]).slice().sort((a,b)=>{
    if(a.isLive!==b.isLive) return a.isLive?-1:1;
    if(a.isDone!==b.isDone) return a.isDone?1:-1;
    return new Date(a.startTime||0)-new Date(b.startTime||0);
  });
  if(!list.length) return '';
  const live=list.filter(g=>g.isLive);
  const stopped=list.filter(g=>!g.isLive&&(g.isStopped||isStoppedGame(g)));
  const upcoming=list.filter(g=>!g.isLive&&!g.isDone&&!g.started&&!(g.isStopped||isStoppedGame(g)));
  const done=list.filter(g=>!g.isLive&&!(g.isStopped||isStoppedGame(g))&&(g.isDone||g.started));
  let out='';
  const card=g=>resultsCardHtml(g,true);
  let dayTitle='';
  if(calDay!==0){
    const [y,m,d]=jerYmd(calDay).split('-').map(Number);
    dayTitle=new Date(y,m-1,d,12).toLocaleDateString('he-IL',{weekday:'long',day:'numeric',month:'long'});
    if(calDay===1) dayTitle='מחר · '+new Date(y,m-1,d,12).toLocaleDateString('he-IL',{day:'numeric',month:'long'});
    else if(calDay===-1) dayTitle='אתמול · '+new Date(y,m-1,d,12).toLocaleDateString('he-IL',{day:'numeric',month:'long'});
  }
  if(live.length) out+=rcSectionHead('עכשיו במגרשים', live.length, 'live')+'<div class="rc-list">'+live.map(card).join('')+'</div>';
  if(upcoming.length) out+=rcSectionHead(dayTitle||'בהמשך היום', upcoming.length, 'upcoming')+'<div class="rc-list">'+upcoming.map(card).join('')+'</div>';
  if(stopped.length) out+=rcSectionHead('מושהים', stopped.length, 'upcoming')+'<div class="rc-list">'+stopped.map(card).join('')+'</div>';
  if(done.length) out+=rcSectionHead(dayTitle&&!upcoming.length?dayTitle:'הסתיימו', done.length, 'done')+'<div class="rc-list">'+done.map(card).join('')+'</div>';
  return out;
}
function resultsHtml(games){
  return resultsGroup==='hour'?sectionByHour(games):sectionByLeague(games);
}
function paintResultsGroupChips(){
  const trophySvg='<svg class="rg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg>';
  const clockSvg='<svg class="rg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>';
  document.querySelectorAll('[data-rgroup]').forEach(b=>{
    const rg=b.dataset.rgroup;
    if(!b.querySelector('.rg-ico')){
      if(rg==='league') b.innerHTML=trophySvg+'<span>לפי ליגה</span>';
      else if(rg==='hour') b.innerHTML=clockSvg+'<span>לפי שעה</span>';
    }
    b.classList.toggle('on', rg===resultsGroup);
  });
}
const squadCache=new Map();
async function fetchSquad(tid){
  if(!tid)return[];
  if(squadCache.has(String(tid)))return squadCache.get(String(tid));
  const data=await fetchJson(API_BASE+'/squads/?'+COMMON+'&competitors='+tid, 10*60*1000);
  const athletes=((data&&data.squads&&data.squads[0])||data||{}).athletes||[];
  if(athletes.length) squadCache.set(String(tid),athletes);
  return athletes;
}
async function renderResults(){
  const box=document.getElementById('results-full');
  if(!box)return;
  renderDayStrip();
  if(!calGames){
    showResultsLoader(box);
    return;
  }
  const tKey=jerYmd(calDay);
  let games=(calGames||[]).filter(g=>isResultsDayGame(g,tKey));
  if(!games.length){
    if(!fetchedDays.has(calDay)){
      showResultsLoader(box);
      loadDay(calDay).then(()=>{renderDayStrip();renderCal();renderResults()});
      return;
    }
    sbbResultsChrome(false);
    box.innerHTML=sbbDayFailed.has(calDay)?sbbErrHtml('לא הצלחנו לטעון את המשחקים','day',calDay):emptyResults();
    return;
  }
  setGoalProgress(82);
  sbbResultsChrome(true);
  paintResultsGroupChips();
  box.innerHTML=resultsHtml(games);
  hydrateGamesMeta(games).then(()=>{
    if(!document.getElementById('page-results').classList.contains('visible')) return;
    if(jerYmd(calDay)!==tKey) return;
    const box2=document.getElementById('results-full');
    if(box2) box2.innerHTML=resultsHtml(games);
  });
}
renderResults.gen=0;
function sbbResultsChrome(on){
  const c=document.getElementById('results-group-chips'), s=document.getElementById('share-results');
  [c,s].forEach(el=>{ if(el) el.classList.toggle('sbb-off',!on); });
}
async function loadDay(off, force){
  const age=Date.now()-(dayFetchedAt.get(off)||0);
  if(!force && fetchedDays.has(off) && age<25000) return;
  setGoalProgress(18);
  try{
    const dayGames=await fetchGamesRange(off,off,20000,'fast');
    if(dayGames&&!dayGames.ok) sbbDayFailed.add(off); else sbbDayFailed.delete(off);
    setGoalProgress(70);
    fetchedDays.add(off);
    dayFetchedAt.set(off, Date.now());
    if(!calGames) calGames=[];
    const byId=new Map(calGames.map(g=>[String(g.id),g]));
    (dayGames||[]).forEach(g=>byId.set(String(g.id),g));
    calGames=[...byId.values()];
    setGoalProgress(88);
    fetchGamesRange(off,off,45000,'full').then(full=>{
      if(!full||!full.length) return;
      const m=new Map((calGames||[]).map(g=>[String(g.id),g]));
      full.forEach(g=>m.set(String(g.id),g));
      calGames=[...m.values()];
      if(calDay===off && document.getElementById('page-results').classList.contains('visible')) renderResults();
    });
  }catch(e){
    sbbDayFailed.add(off);
    fetchedDays.add(off);
    dayFetchedAt.delete(off);
  }
}
let resultsRangeLoading=false;
async function loadResultsRange(){
  renderDayStrip();
  const box=document.getElementById('results-full');
  if(!calGames){
    if(lastTodayGames && lastTodayGames.length){
      calGames=lastTodayGames.slice();
      fetchedDays.add(0);
      dayFetchedAt.set(0, Date.now());
    }
    if(box) showResultsLoader(box);
  }
  await loadDay(calDay, true);
  renderDayStrip();
  renderCal();
  renderResults();
  const idle=window.requestIdleCallback||(fn=>setTimeout(fn,400));
  idle(()=>{ loadDay(calDay-1); loadDay(calDay+1); });
}
function resultsDayGames(){
  const tKey=jerYmd(calDay);
  return (calGames||[]).filter(g=>isResultsDayGame(g,tKey));
}
function shareScoreOf(g,side){
  const v=g[side]&&g[side].score;
  return g.started&&v!=null&&v>=0?String(v):'–';
}
function shareStatusOf(g){
  if(g.isLive) return g.gameTimeDisplay||g.statusText||'חי';
  if(g.isStopped||isStoppedGame(g)) return g.statusText||'מושהה';
  if(g.isDone) return 'סיום';
  return kickoffOf(g)||g.statusText||'';
}
function shareDetailOf(g){
  const bits=[];
  const st=shareStatusOf(g);
  if(st) bits.push(st);
  if(g.tv) bits.push(g.tv);
  return bits.join(' · ');
}
async function hydrateGamesMeta(games){
  const need=(games||[]).filter(g=>g&&g.id&&(!g._tvChecked||!(g.tvs&&g.tvs.length)));
  await Promise.all(need.slice(0,24).map(async g=>{
    g._tvChecked=true;
    g._hydrated=true;
    try{
      const data=await fetchJson(API_BASE+'/game/?'+COMMON+'&gameId='+g.id, 10*60*1000);
      const game=(data&&(data.game||((data.games||[])[0])))||null;
      if(!game) return;
      applyTv(g, game.tvNetworks, game.id);
      if(game.odds) g.odds=parseOdds(game.odds);
    }catch(e){}
  }));
}
const shareLogoCache=new Map();
const shareLogoInflight=new Map();
function loadShareLogo(id){
  if(!id) return Promise.resolve(null);
  return loadShareImg('t'+id, teamLogo(id,128));
}
function loadShareLg(id){
  if(!id) return Promise.resolve(null);
  return loadShareImg('l'+id, leagueLogo(id,96));
}
function loadShareImg(key, src){
  if(shareLogoCache.has(key)) return Promise.resolve(shareLogoCache.get(key));
  if(shareLogoInflight.has(key)) return shareLogoInflight.get(key);
  const job=(async()=>{
    const toBmp=async blob=>{
      if(!blob||blob.size<30) return null;
      const isSvg=(blob.type||'').indexOf('svg')>=0;
      if(!isSvg && typeof createImageBitmap==='function'){
        try{ return await createImageBitmap(blob); }catch(e){}
      }
      return await new Promise(resolve=>{
        const im=new Image();
        const url=URL.createObjectURL(blob);
        const t=setTimeout(()=>resolve(null),1500);
        im.onload=()=>{clearTimeout(t); resolve(im)};
        im.onerror=()=>{clearTimeout(t); resolve(null)};
        im.src=url;
      });
    };
    const pull=async url=>{
      const ctrl=new AbortController();
      const t=setTimeout(()=>ctrl.abort(),2400);
      try{
        const r=await fetch(url,{mode:'cors',signal:ctrl.signal});
        if(!r.ok) return null;
        return await toBmp(await r.blob());
      }catch(e){ return null; }
      finally{ clearTimeout(t); }
    };
    let im=await pull(src);
    if(!im) im=await pull('https://corsproxy.io/?url='+encodeURIComponent(src));
    shareLogoCache.set(key, im||null);
    return im||null;
  })();
  shareLogoInflight.set(key, job);
  return job.finally(()=>shareLogoInflight.delete(key));
}
function drawShareBadge(ctx,x,y,s,img,name){
  ctx.save();
  roundRect(ctx, x, y, s, s, Math.max(8, s*0.18));
  ctx.fillStyle='#F4F6F8';
  ctx.fill();
  if(canDraw(img)){
    try{
      const p=Math.max(3, Math.round(s*0.1));
      ctx.drawImage(img, x+p, y+p, s-p*2, s-p*2);
    }catch(e){}
  }else{
    ctx.fillStyle='#0A0E14';
    ctx.font='700 '+(s*0.34)+'px Heebo,Arial,sans-serif';
    ctx.textAlign='center';
    ctx.textBaseline='middle';
    ctx.direction='rtl';
    const ini=(name||'?').split(/\s+/).map(w=>w[0]||'').join('').slice(0,2);
    ctx.fillText(ini, x+s/2, y+s/2+1);
  }
  ctx.restore();
}
function drawHomeLogo(ctx, cx, y, size){
  const s=size||58;
  ctx.save();
  ctx.fillStyle='#C4FF2A';
  ctx.textBaseline='alphabetic';
  ctx.direction='ltr';
  ctx.textAlign='left';
  ctx.font='800 '+s+'px Heebo,Arial,sans-serif';
  const sport='ספורט';
  const sw=ctx.measureText(sport).width;
  const bbS=Math.round(s*0.93);
  ctx.font='800 '+bbS+'px "Rubik Mono One",Heebo,Arial,sans-serif';
  const bb='BB';
  const bw=ctx.measureText(bb).width;
  const gap=Math.round(s*0.18);
  const left=cx-(sw+gap+bw)/2;
  ctx.fillText(bb, left, y);
  ctx.font='800 '+s+'px Heebo,Arial,sans-serif';
  ctx.fillText(sport, left+bw+gap, y);
  ctx.restore();
}
function canDraw(im){ return !!(im && (im.width||im.naturalWidth)); }
function isUclComp(id){ const n=Number(id); return n===572||n===332; }
function drawUclBadge(ctx,x,y,s){
  ctx.save();
  const cx=x+s/2, cy=y+s/2, r=s/2;
  ctx.beginPath(); ctx.arc(cx,cy,r-0.5,0,Math.PI*2);
  ctx.fillStyle='#0B1F5B'; ctx.fill();
  ctx.strokeStyle='#D4AF37'; ctx.lineWidth=Math.max(2,s*0.055); ctx.stroke();
  ctx.fillStyle='#FFFFFF';
  const star=(sx,sy,or,ir,n)=>{
    ctx.beginPath();
    for(let i=0;i<n*2;i++){
      const a=-Math.PI/2+i*Math.PI/n;
      const rad=i%2===0?or:ir;
      const px=sx+Math.cos(a)*rad, py=sy+Math.sin(a)*rad;
      i?ctx.lineTo(px,py):ctx.moveTo(px,py);
    }
    ctx.closePath(); ctx.fill();
  };
  star(cx,cy,r*0.20,r*0.08,5);
  for(let i=0;i<8;i++){
    const a=-Math.PI/2+i*Math.PI/4;
    star(cx+Math.cos(a)*r*0.52, cy+Math.sin(a)*r*0.52, r*0.13, r*0.055, 5);
  }
  ctx.restore();
}
function canvasPng(c){
  return new Promise(res=>{
    const fromUrl=()=>{
      try{
        const url=c.toDataURL('image/jpeg',0.94);
        const bin=atob((url.split(',')[1])||'');
        const arr=new Uint8Array(bin.length);
        for(let i=0;i<bin.length;i++) arr[i]=bin.charCodeAt(i);
        res(new Blob([arr],{type:'image/jpeg'}));
      }catch(e){ res(null); }
    };
    try{
      if(typeof c.toBlob!=='function') return fromUrl();
      c.toBlob(b=>b?res(b):fromUrl(), 'image/jpeg', 0.94);
    }catch(e){ fromUrl(); }
  });
}
const ABROAD_SEED=[
  {id:46495,name:'מנור סולומון',clubId:113,shortName:'סולומון'},
  {id:109229,name:'אוסקר גלוך',clubId:690,shortName:'גלוך'},
  {id:63999,name:'דניאל פרץ',clubId:21,shortName:'פרץ'},
  {id:113402,name:'תאי עבד',clubId:150,shortName:'עבד'},
  {id:86158,name:'סתיו למקין',clubId:696,shortName:'למקין'},
  {id:50714,name:'גבי קניקובסקי',clubId:6020,shortName:'קניקובסקי'},
  {id:48569,name:'עידן נחמיאס',clubId:8528,shortName:'נחמיאס'},
  {id:71207,name:'אור בלוריאן',clubId:1335,shortName:'בלוריאן'},
  {id:98770,name:'דור תורג׳מן',clubId:1337,shortName:'תורג׳מן'},
  {id:113404,name:'עידן טוקלומטי',clubId:69188,shortName:'טוקלומטי'},
  {id:156425,name:'ניקיטה סטוינוב',clubId:2043,shortName:'סטוינוב'}
];
let abroadRoster=ABROAD_SEED.slice();
function abroadPlayers(){
  const by=new Map();
  abroadRoster.concat(ABROAD_EXTRA).concat(ABROAD_SEED).forEach(p=>{
    if(p&&p.clubId) by.set(p.id, {id:p.id, name:p.name, short:p.shortName||p.short||p.name, clubId:p.clubId});
  });
  return [...by.values()];
}
const IL_CLUB_SEED=new Set(['559','560','562','566','567','579','614','563','568','573','574','575','576','577','578','637','7954']);
function israeliClubIds(){
  const s=new Set(IL_CLUB_SEED);
  (lastTodayGames||[]).concat(calGames||[]).forEach(g=>{
    if(!g||!isIsraeli(g)) return;
    if(g.home&&g.home.id) s.add(String(g.home.id));
    if(g.away&&g.away.id) s.add(String(g.away.id));
  });
  return s;
}
function israelisOnPitch(g){
  const out=[];
  abroadPlayers().forEach(p=>{
    if(String(p.clubId)===String(g.home&&g.home.id)) out.push({...p,side:'home'});
    else if(String(p.clubId)===String(g.away&&g.away.id)) out.push({...p,side:'away'});
  });
  return out;
}
function clashBlurb(g){
  const n=(g.home&&g.home.name||'')+' '+(g.away&&g.away.name||'');
  if(/ברצלונה/.test(n) && /ריאל|מדריד/.test(n)) return 'הקלאסיקו בספרד';
  if(/ליברפול/.test(n) && /אברטון/.test(n)) return 'דרבי המרזיסייד';
  if(/יונייטד/.test(n) && /סיטי/.test(n) && /מנצ/.test(n)) return 'דרבי מנצ׳סטר';
  if(/ארסנל/.test(n) && /טוטנהאם|ספרס/.test(n)) return 'דרבי צפון לונדון';
  if(/אינטר/.test(n) && /מילאן/.test(n)) return 'דרבי מילאנו';
  if(/באיירן/.test(n) && /דורטמונד/.test(n)) return 'הקלאסיקר בגרמניה';
  if(/מכבי תל אביב|מכבי ת״א/.test(n) && /הפועל תל אביב|הפועל ת״א/.test(n)) return 'הדרבי של תל אביב';
  if(/מכבי חיפה/.test(n) && /מכבי תל אביב|מכבי ת״א/.test(n)) return 'הקלאסיקו הישראלי';
  if(/בית״ר|בית"ר/.test(n) && /הפועל ירושלים/.test(n)) return 'דרבי ירושלים';
  return '';
}
function matchBlurb(g){
  const ils=israelisOnPitch(g);
  const homeP=ils.filter(p=>p.side==='home');
  const awayP=ils.filter(p=>p.side==='away');
  if(homeP.length && awayP.length)
    return clipBlurb(homeP[0].short+' פוגש את '+awayP[0].short);
  return '';
}
function clipBlurb(s){ s=String(s||'').trim(); return s.length>42?s.slice(0,40)+'…':s; }
function drawFittedName(ctx, name, x, y, maxW, align){
  const raw=String(name||'').trim();
  const text=TEAM_SHORT[raw]||raw;
  ctx.textBaseline='alphabetic';
  ctx.textAlign=align==='right'?'right':'left';
  for(let size=26; size>=17; size--){
    ctx.font='800 '+size+'px Heebo,Arial,sans-serif';
    if(ctx.measureText(text).width<=maxW){
      ctx.fillText(text, x, y);
      return;
    }
  }
  ctx.font='800 17px Heebo,Arial,sans-serif';
  const parts=text.split(/\s+/).filter(Boolean);
  if(parts.length<2){ ctx.fillText(text, x, y); return; }
  let line1='', line2='';
  for(const w of parts){
    const try1=line1?line1+' '+w:w;
    if(!line2 && ctx.measureText(try1).width<=maxW) line1=try1;
    else line2=line2?line2+' '+w:w;
  }
  if(!line2){ ctx.fillText(line1, x, y); return; }
  ctx.fillText(line1, x, y-11);
  ctx.fillText(line2, x, y+12);
}
function firstLegScores(g){
  const L=g&&g._leg; if(!L) return null;
  const of=id=>{
    if(id==null) return null;
    if(String(L.homeId)===String(id)) return Number(L.hs);
    if(String(L.awayId)===String(id)) return Number(L.as);
    return null;
  };
  let away=of(g.away&&g.away.id), home=of(g.home&&g.home.id);
  if(away==null||home==null){
    const nn=s=>normClub(s||'');
    const aN=nn(g.away&&g.away.name), hN=nn(g.home&&g.home.name);
    const lh=nn(L.homeName), la=nn(L.awayName);
    if(away==null){ if(aN&&aN===lh) away=Number(L.hs); else if(aN&&aN===la) away=Number(L.as); }
    if(home==null){ if(hN&&hN===lh) home=Number(L.hs); else if(hN&&hN===la) home=Number(L.as); }
  }
  if(away==null||home==null||isNaN(away)||isNaN(home)) return null;
  return {away, home};
}
function firstLegCaption(g){
  const s=firstLegScores(g);
  if(!s) return '';
  return shortName(g.away.name,14)+' '+s.away+'–'+s.home+' '+shortName(g.home.name,14);
}
function tabShareBtn(kind){
  const lab={overview:'שיתוף סקירה',stats:'שיתוף נתונים',lineup:'שיתוף הרכב'}[kind]||'שיתוף';
  /* T-14: lineup share button gets the bottom-bar share icon (svg, so the label span stays the first <span>) */
  const ico=kind==='lineup'&&typeof ov2Ico==='function'?ov2Ico('share'):'';
  return '<button type="button" class="tab-share js-tab-share" data-share="'+kind+'"><span class="tab-share-3d" aria-hidden="true"></span>'+ico+'<span>'+esc(lab)+'</span></button>';
}
/* T-14: lineup share button + «הרכב משוער/רשמי» badge on one row */
function lineupHead(btn, pitchHtml){
  pitchHtml=pitchHtml||'';
  const m=/^<div class="probable-banner[^"]*">[\s\S]*?<\/div>/.exec(pitchHtml);
  if(pitchHtml.startsWith('<div class="glass state-msg">הרכבי הקבוצות')) return pitchHtml;
  if(!m) return btn+pitchHtml;
  return '<div class="lu-head">'+m[0]+btn+'</div>'+pitchHtml.slice(m[0].length);
}
function spicyStatsLines(g, game){
  const out=[];
  const sc=firstLegScores(g);
  if(sc){
    const a=shortName(g.away.name,16), h=shortName(g.home.name,16);
    if(sc.away>sc.home) out.push(a+' מגיעה ביתרון '+sc.away+'–'+sc.home+' מהמשחק הראשון');
    else if(sc.home>sc.away) out.push(h+' מגיעה ביתרון '+sc.home+'–'+sc.away+' מהמשחק הראשון');
    else out.push('תיקו '+sc.away+'–'+sc.home+' במשחק הראשון — הגומלין פתוח');
  }
  if(g.odds&&g.odds.home!=null&&g.odds.away!=null){
    const hf=+g.odds.home, af=+g.odds.away;
    if(!isNaN(hf)&&!isNaN(af)){
      if(hf<=af-0.25) out.push(shortName(g.home.name,16)+' פייבוריטית בווינר · '+hf);
      else if(af<=hf-0.25) out.push(shortName(g.away.name,16)+' פייבוריטית בווינר · '+af);
    }
  }
  const pred=(game&&game.promotedPredictions&&game.promotedPredictions.predictions&&game.promotedPredictions.predictions[0])||null;
  if(pred&&pred.options){
    const opts=pred.options.map(o=>({n:o.name,p:Math.round((o.vote&&o.vote.percentage)||0)})).sort((a,b)=>b.p-a.p);
    if(opts[0]&&opts[0].p>=58) out.push(opts[0].p+'% מהמצביעים עם '+opts[0].n);
  }
  const spicy=typeof matchBlurb==='function'?matchBlurb(g):'';
  if(spicy) out.push(spicy);
  return out;
}
function firstLegLine(g){
  const s=firstLegScores(g);
  return s?s.away+'–'+s.home:'';
}
async function hydrateReturnLegs(games){
  const euro=new Set([332,572,573,596,7685,8,13,20,28,37,49]);
  const need=(games||[]).filter(g=>g&&euro.has(Number(g.competitionId))&&g._leg===undefined);
  await Promise.race([
    Promise.all(need.slice(0,14).map(async g=>{
      try{
        const data=await fetchJson(API_BASE+'/games/h2h/?'+COMMON+'&gameId='+g.id, 20*60*1000);
        const meetings=(data&&data.game&&data.game.h2hGames)||[];
        const t0=g.startTime?new Date(g.startTime).getTime():Date.now();
        const prev=meetings.find(m=>{
          if(!m||String(m.id)===String(g.id)) return false;
          const h=m.homeCompetitor||{}, a=m.awayCompetitor||{};
          const ids=new Set([String(h.id),String(a.id)]);
          if(!ids.has(String(g.home.id))||!ids.has(String(g.away.id))) return false;
          const done=m.statusGroup===4 || (h.score!=null&&a.score!=null);
          const same=Number(m.competitionId)===Number(g.competitionId) || /אלופות|אירופ|קונפרנס|מוקדמות/i.test(m.competitionDisplayName||'');
          const recent=m.startTime && (t0-new Date(m.startTime).getTime())<1000*60*60*24*45 && new Date(m.startTime).getTime()<t0;
          return done && same && recent;
        });
        if(prev){
          const h=prev.homeCompetitor||{}, a=prev.awayCompetitor||{};
          g._leg={homeId:h.id,awayId:a.id,hs:h.score,as:a.score,homeName:h.name,awayName:a.name};
        }else g._leg=null;
      }catch(e){ g._leg=null; }
    })),
    new Promise(r=>setTimeout(r,2200))
  ]);
}
function interestScore(g){
  let s=0;
  const cid=Number(g.competitionId);
  const meta=LEAGUES[cid];
  const rank=meta?meta.rank:8;
  const ils=israelisOnPitch(g);
  const ilc=israeliClubIds();
  const homeIL=ilc.has(String(g.home&&g.home.id));
  const awayIL=ilc.has(String(g.away&&g.away.id));
  if(cid===42) s+=125;
  else if(cid===6285) s+=118;
  else if(cid===49||cid===546||cid===53) s+=72;
  else if(cid===43||cid===8248) s+=48;
  else if(cid===570||cid===7016||cid===5421||cid===6071) s+=90;
  else if(cid===10||cid===15||cid===23||cid===40||cid===32) s+=70;
  else if(meta&&meta.group==='eu') s+=58+rank/4;
  else if(meta&&['en','es','it','de','fr'].includes(meta.group)&&rank>=70) s+=58;
  else s+=Math.min(rank,22);
  if(homeIL||awayIL) s+=(meta&&meta.group==='eu')?95: (isIsraeli(g)?8:75);
  if(ils.length) s+=55*ils.length;
  if(homePHas(ils,'home') && homePHas(ils,'away')) s+=85;
  if(g.isLive) s+=28;
  if(g.tv||(g.tvs&&g.tvs.length)) s+=10;
  if(clashBlurb(g)) s+=22;
  if(!ils.length && !homeIL && !awayIL){
    if(cid===1||cid===26||cid===18||rank<55) s-=25;
    if(rank<40) s-=20;
  }
  return s;
  function homePHas(arr,side){ return arr.some(p=>p.side===side); }
}
function isShareWorthy(g,s){
  if(!g) return false;
  const cid=Number(g.competitionId);
  const ils=israelisOnPitch(g);
  const ilc=israeliClubIds();
  const homeIL=ilc.has(String(g.home&&g.home.id));
  const awayIL=ilc.has(String(g.away&&g.away.id));
  const abroadClub=(homeIL||awayIL) && !isIsraeli(g);
  if(cid===42||cid===6285) return true;
  if(abroadClub) return true;
  if(ils.length) return true;
  if(cid===570||cid===7016||cid===5421||cid===6071) return true;
  if(cid===572||cid===573||cid===7685) return s>=100;
  if(cid===11||cid===7||cid===17||cid===25||cid===35) return true;
  if(cid===10||cid===15||cid===23||cid===40||cid===32||cid===472) return true;
  return false;
}
function pickShareGames(games){
  const scored=(games||[]).map(g=>({g,s:interestScore(g)})).sort((a,b)=>b.s-a.s||new Date(a.g.startTime||0)-new Date(b.g.startTime||0));
  const out=[];
  const seen=new Set();
  const take=x=>{
    const id=String(x.g.id);
    if(seen.has(id)||out.length>=7) return;
    seen.add(id); out.push(x.g);
  };
  const big5=new Set([11,7,17,25,35]);
  scored.filter(x=>isShareWorthy(x.g,x.s) && !big5.has(Number(x.g.competitionId))).forEach(take);
  scored.filter(x=>big5.has(Number(x.g.competitionId))).slice(0,2).forEach(take);
  scored.filter(x=>isShareWorthy(x.g,x.s)).forEach(take);
  if(out.length<4){
    for(const x of scored){
      const cid=Number(x.g.competitionId);
      if(cid===8248||cid===53||cid===18||cid===26||cid===1) continue;
      if(x.s<70) continue;
      take(x);
      if(out.length>=5) break;
    }
  }
  if(!out.length) return scored.filter(x=>x.s>=80).slice(0,4).map(x=>x.g);
  return out;
}
function groupShareGames(games){
  const heat=new Map((games||[]).map(g=>[g,interestScore(g)]));
  const m=new Map();
  for(const g of games||[]){
    const k=g.competition||'';
    if(!m.has(k)) m.set(k,[]);
    m.get(k).push(g);
  }
  return [...m.entries()].map(([name,list])=>({
    name,
    games:list.slice().sort((a,b)=>(heat.get(b)-heat.get(a))||new Date(a.startTime||0)-new Date(b.startTime||0)),
    israeli:isIsraeli(name)||(list[0]&&isIsraeli(list[0])),
    cid:list[0]&&list[0].competitionId,
    heat:Math.max(0,...list.map(g=>heat.get(g)||0))
  })).sort((a,b)=>b.heat-a.heat);
}
async function buildResultsCard(games, opts){
  try{ await Promise.race([document.fonts&&document.fonts.ready, new Promise(r=>setTimeout(r,250))]); }catch(e){}
  opts=opts||{};
  const picked=opts.all?(games||[]).slice(0,10):pickShareGames(games);
  await hydrateReturnLegs(picked);
  const groups=groupShareGames(picked);
  const localTv=[...new Set(picked.flatMap(g=>tvsOf(g).map(t=>t.id).filter(Boolean)))];
  const teamIds=[...new Set(picked.flatMap(g=>[g.home.id,g.away.id].filter(Boolean)))];
  const lgIds=[...new Set(groups.map(gr=>gr.cid).filter(Boolean))];
  await Promise.race([
    Promise.all([
      ...localTv.map(id=>loadShareImg('tv'+id, tvAssetOf(id)||TV_ASSET[id]||'').catch(()=>null)),
      ...teamIds.map(id=>loadShareLogo(id).catch(()=>null)),
      ...lgIds.map(id=>loadShareLg(id).catch(()=>null))
    ]),
    new Promise(r=>setTimeout(r,2500))
  ]);
  const W=1080, H=1920, PAD=48, LOGO=56, LG=52;
  const TOP=120, BOT=150, HEAD=150, LHH=64, FOOT=24, GAP_LG=56;
  const rowH=g=>{
    let h=118;
    if(matchBlurb(g)) h+=26;
    if(tvsOf(g).length) h+=32;
    if(g.odds&&!g.started) h+=46;
    return h;
  };
  const bodyOf=gs=>gs.reduce((s,gr)=>s+LHH+GAP_LG+gr.games.reduce((n,g)=>n+rowH(g),0),0);
  let bodyH=bodyOf(groups);
  const avail=H-TOP-HEAD-BOT-FOOT;
  while(bodyH>avail && groups.length){
    const last=groups[groups.length-1];
    if(last.games.length>1) last.games.pop();
    else groups.pop();
    bodyH=bodyOf(groups);
  }
  const slack=Math.max(0, avail-bodyH);
  const leagueGap=GAP_LG + (groups.length ? slack/groups.length : slack);
  const dpr=2;
  const c=document.createElement('canvas');
  c.width=Math.round(W*dpr); c.height=Math.round(H*dpr);
  const ctx=c.getContext('2d');
  ctx.scale(dpr,dpr);
  ctx.imageSmoothingEnabled=true;
  ctx.imageSmoothingQuality='high';
  ctx.textBaseline='alphabetic';
  ctx.fillStyle='#07090D';
  ctx.fillRect(0,0,W,H);
  const glow=ctx.createLinearGradient(0,0,0,420);
  glow.addColorStop(0,'rgba(196,255,42,.18)');
  glow.addColorStop(1,'rgba(196,255,42,0)');
  ctx.fillStyle=glow; ctx.fillRect(0,0,W,420);
  ctx.direction='rtl'; ctx.textAlign='right';
  ctx.fillStyle='#C4FF2A';
  ctx.font='800 52px Heebo,Arial,sans-serif';
  ctx.fillText('ספורט BB', W-PAD, TOP+44);
  const [yy,mm,dd]=jerYmd(calDay).split('-').map(Number);
  const dateLabel=opts.title||new Date(yy,mm-1,dd).toLocaleDateString('he-IL',{weekday:'long',day:'numeric',month:'long'});
  ctx.fillStyle='#F4F6F8';
  ctx.font='700 28px Heebo,Arial,sans-serif';
  ctx.fillText(dateLabel, W-PAD, TOP+88);
  ctx.fillStyle='#9AA6B4';
  ctx.font='700 20px Heebo,Arial,sans-serif';
  ctx.fillText(opts.kicker||'המשחקים החמים', W-PAD, TOP+122);
  let y=TOP+HEAD;
  for(const gr of groups){
    ctx.fillStyle='#101820';
    roundRect(ctx, PAD, y, W-PAD*2, LHH-10, 18); ctx.fill();
    ctx.fillStyle=gr.israeli?'#C4FF2A':'#F5C518';
    roundRect(ctx, W-PAD-8, y+16, 8, LHH-42, 4); ctx.fill();
    const lg=shareLogoCache.get('l'+gr.cid);
    const lx=W-PAD-20-LG, ly=y+11;
    if(isUclComp(gr.cid)){
      drawUclBadge(ctx, lx, ly, LG);
    }else{
      roundRect(ctx, lx, ly, LG, LG, 12);
      ctx.fillStyle='#FFFFFF'; ctx.fill();
      if(canDraw(lg)){
        try{ ctx.drawImage(lg, lx+4, ly+4, LG-8, LG-8); }catch(e){}
      }
    }
    ctx.fillStyle='#FFFFFF';
    ctx.font='800 28px Heebo,Arial,sans-serif';
    ctx.textAlign='right'; ctx.direction='rtl';
    ctx.fillText(gr.name, W-PAD-(20+LG+12), y+42);
    y+=LHH;
    for(const g of gr.games){
      const rh=rowH(g);
      ctx.fillStyle='#141C27';
      roundRect(ctx, PAD, y, W-PAD*2, rh-12, 22); ctx.fill();
      const innerTop=y+20, ax=PAD+22, hx=W-PAD-22-LOGO;
      drawShareBadge(ctx, ax, innerTop, LOGO, shareLogoCache.get('t'+g.away.id), g.away.name);
      drawShareBadge(ctx, hx, innerTop, LOGO, shareLogoCache.get('t'+g.home.id), g.home.name);
      const nameMax=(W/2)-90-LOGO-PAD;
      ctx.fillStyle='#F4F6F8';
      ctx.direction='rtl';
      drawFittedName(ctx, g.home.name, hx-12, innerTop+36, nameMax, 'right');
      ctx.direction='ltr';
      drawFittedName(ctx, g.away.name, ax+LOGO+12, innerTop+36, nameMax, 'left');
      ctx.textAlign='center'; ctx.direction='rtl';
      const hs=shareScoreOf(g,'home'), as=shareScoreOf(g,'away');
      const mid=g.started?(as+' – '+hs):(kickoffOf(g)||'–');
      ctx.fillStyle=g.isLive?'#FF8A7A':'#FFFFFF';
      ctx.font='800 34px Heebo,Arial,sans-serif';
      ctx.fillText(mid, W/2, innerTop+28);
      const leg=firstLegLine(g);
      const spicy=matchBlurb(g);
      let lineY=innerTop+52;
      if(g.isLive){
        ctx.fillStyle='#FF8A7A';
        ctx.font='700 16px Heebo,Arial,sans-serif';
        ctx.fillText('● חי '+(g.gameTimeDisplay||''), W/2, lineY);
        lineY+=22;
      }else if(leg){
        ctx.save();
        ctx.direction='ltr';
        ctx.textAlign='center';
        ctx.fillStyle='#F5C518';
        ctx.font='800 20px Heebo,Arial,sans-serif';
        const sc=firstLegScores(g);
        ctx.fillText(String(sc.away)+' – '+String(sc.home), W/2, lineY);
        ctx.restore();
        lineY+=22;
      }
      const tvs=tvsOf(g);
      const tvImgs=tvs.map(t=>t.id&&shareLogoCache.get('tv'+t.id)).filter(canDraw);
      if(tvImgs.length){
        const th=28;
        const widths=tvImgs.map(im=>{
          const iw=im.width||120, ih=im.height||28;
          return Math.min(120, Math.max(36, th*iw/ih));
        });
        const total=widths.reduce((s,w)=>s+w,0)+8*(tvImgs.length-1);
        let tx=W/2-total/2;
        tvImgs.forEach((im,i)=>{
          try{ ctx.drawImage(im, tx, lineY-6, widths[i], th); }catch(e){}
          tx+=widths[i]+8;
        });
        lineY+=th+6;
      }else if(g.tv){
        ctx.fillStyle='#9AA6B4';
        ctx.font='700 16px Heebo,Arial,sans-serif';
        ctx.fillText(g.tv, W/2, lineY+8);
        lineY+=24;
      }
      if(spicy){
        ctx.fillStyle='#C4FF2A';
        ctx.font='700 22px Heebo,Arial,sans-serif';
        ctx.fillText(spicy, W/2, lineY+10);
      }
      if(g.odds && !g.started){
        const pills=[['2',g.odds.away,g.odds.awayT],['X',g.odds.draw,g.odds.drawT],['1',g.odds.home,g.odds.homeT]];
        const gap=12, pw=((W-PAD*2-40)-gap*2)/3, ph=38, py=y+rh-54;
        pills.forEach((item,i)=>{
          const x=PAD+20+i*(pw+gap);
          ctx.fillStyle='#0A0F16';
          roundRect(ctx,x,py,pw,ph,18); ctx.fill();
          const [lab,v,t]=item;
          ctx.textAlign='center';
          ctx.font='800 20px Heebo,Arial,sans-serif';
          const col=t>0?'#3DDC84':t<0?'#FF6B6B':'#F4F6F8';
          ctx.fillStyle='#8B98A8';
          ctx.fillText(lab, x+pw*0.22, py+26);
          ctx.fillStyle=col;
          ctx.fillText((t>0?'▲ ':t<0?'▼ ':'')+(v==null?'–':v), x+pw*0.62, py+26);
        });
      }
      y+=rh;
    }
    y+=leagueGap;
  }
  ctx.direction='ltr'; ctx.textAlign='center';
  ctx.fillStyle='#C4FF2A';
  ctx.font='800 28px Heebo,Arial,sans-serif';
  ctx.fillText('sportbblive.com', W/2, H-BOT+8);
  try{
    return await canvasPng(c);
  }catch(e){
    const c2=document.createElement('canvas');
    c2.width=c.width; c2.height=c.height;
    const x=c2.getContext('2d');
    x.fillStyle='#07090D'; x.fillRect(0,0,c2.width,c2.height);
    x.fillStyle='#C4FF2A'; x.font='800 72px Heebo,Arial,sans-serif'; x.textAlign='center';
    x.fillText('ספורט BB', c2.width/2, c2.height/2);
    return await canvasPng(c2);
  }
}
function roundRect(ctx,x,y,w,h,r){
  if(!(w>0)||!(h>0)) return;
  r=Math.max(0,Math.min(r||0,w/2,h/2));
  ctx.beginPath();
  if(typeof ctx.roundRect==='function'){ ctx.roundRect(x,y,w,h,r); return; }
  ctx.moveTo(x+r,y);
  ctx.arcTo(x+w,y,x+w,y+h,r);
  ctx.arcTo(x+w,y+h,x,y+h,r);
  ctx.arcTo(x,y+h,x,y,r);
  ctx.arcTo(x,y,x+w,y,r);
  ctx.closePath();
}
function closeSharePreview(){
  if(!document.getElementById('share-preview')) return;
  sbbHidePreview();
  sbbPopLayer();
}
function sbbHidePreview(){
  const el=document.getElementById('share-preview');
  if(!el) return;
  const img=el.querySelector('img');
  if(img&&img.src&&img.src.startsWith('blob:')) URL.revokeObjectURL(img.src);
  el.remove();
}
function showSharePreview(blob, file, title){
  if(!blob) throw new Error('no-blob');
  let fname='sportbb.jpg';
  try{
    if(!(file instanceof File)){
      file=new File([blob],'sportbb.jpg',{type:blob.type||'image/jpeg'});
    }
    fname=file.name||fname;
  }catch(e){ file=blob; }
  const hadPreview=!!document.getElementById('share-preview');
  sbbHidePreview();
  const url=URL.createObjectURL(blob);
  const wrap=document.createElement('div');
  wrap.id='share-preview';
  wrap.className='share-preview';
  wrap.style.zIndex='400';
  wrap.innerHTML='<div class="share-preview-card">'+
    '<img src="'+url+'" alt="שיתוף">'+
    '<div class="share-preview-actions">'+
    '<button type="button" id="sp-share">שתף</button>'+
    '<a class="ghost" id="sp-save" href="'+url+'" download="'+esc(fname)+'">שמור</a>'+
    '<button type="button" class="ghost" id="sp-close">סגור</button>'+
    '</div></div>';
  wrap.addEventListener('click',e=>{ if(e.target===wrap) closeSharePreview(); });
  document.body.appendChild(wrap);
  if(!hadPreview) sbbPushLayer();
  document.getElementById('sp-close').onclick=closeSharePreview;
  document.getElementById('sp-share').onclick=async()=>{
    const payload={files:[file], title, text:title+' · ספורט BB\nhttps://sportbblive.com/'};
    try{
      if(navigator.canShare && file instanceof File && navigator.canShare({files:[file]})) await navigator.share(payload);
      else if(navigator.share) await navigator.share({title, text:payload.text, files: file instanceof File?[file]:undefined});
    }catch(e){ if(e&&e.name!=='AbortError') console.warn('share',e); }
  };
}
let shareBusy=false, shareBusyAt=0;
async function shareLineup(ev){
  if(ev){ try{ ev.preventDefault(); ev.stopPropagation(); }catch(e){} }
  if(shareBusy) return;
  const btn=(ev&&ev.currentTarget&&ev.currentTarget.closest&&ev.currentTarget.closest('.js-share-lineup'))||document.querySelector('.js-share-lineup')||document.getElementById('share-lineup')||document.querySelector('#team-sheet .mtop-item[data-share="lineup"]');
  const has=l=>l&&l.players&&l.players.length;
  let ctx=lastDetail;
  let g=ctx&&ctx.g;
  if(!g && openingId) g=gamesById.get(String(openingId));
  shareBusy=true;
  const lab=btn&&btn.querySelector('span:not(.tab-share-3d)');
  if(btn){ btn.disabled=true; if(lab) lab.textContent='מכין…'; else btn.textContent='מכין…'; }
  try{
    if(g && (!ctx || String(ctx.g&&ctx.g.id)!==String(g.id) || (!has(ctx.homeL)&&!has(ctx.awayL)))){
      await buildMatchDetail(g);
      ctx=lastDetail;
    }
    g=ctx&&ctx.g;
    const homeL=ctx&&ctx.homeL, awayL=ctx&&ctx.awayL;
    if(!g){ throw new Error('no-game'); }
    try{ await hydrateReturnLegs([g]); }catch(e){}
    let blob=null;
    try{ blob=await captureLineupShot(); }catch(e){ blob=null; }
    if(!blob){ try{ blob=await buildLineupCard(g, homeL, awayL, false); }catch(e){ blob=null; } }
    if(!blob){ try{ blob=await buildLineupCard(g, homeL, awayL, true); }catch(e){ blob=null; } }
    if(!blob) throw new Error('no-blob');
    let file;
    try{ file=new File([blob],'sportbb-lineup-'+(g.id||'match')+'.jpg',{type:blob.type||'image/jpeg'}); }
    catch(e){ file=blob; }
    const title=(g.home&&g.home.name||'')+' נגד '+(g.away&&g.away.name||'');
    showSharePreview(blob, file, title);
  }catch(e){
    if(e&&e.name==='AbortError') return;
    console.warn('share lineup', e);
    if(btn){ if(lab) lab.textContent='שגיאה'; else btn.textContent='שגיאה'; }
    setTimeout(()=>{ if(btn){ if(lab) lab.textContent='שיתוף הרכב'; else btn.textContent='שיתוף הרכב'; } },1800);
  }finally{
    shareBusy=false;
    if(btn){ btn.disabled=false; if(lab&&lab.textContent==='מכין…') lab.textContent='שיתוף הרכב'; else if(!lab&&btn.textContent==='מכין…') btn.textContent='שיתוף הרכב'; }
  }
}
window.shareLineup=shareLineup;
function ensureHtml2Canvas(){
  if(window.html2canvas) return Promise.resolve(window.html2canvas);
  /* v166: html2canvas 1.4.1 is bundled below (with the iOS Safari clone-iframe fix) — no CDN dependency */
  return Promise.reject(new Error('h2c-missing'));
}
async function imgToDataUrl(im){
  if(!canDraw(im)) return '';
  try{
    const c=document.createElement('canvas');
    const w=im.width||im.naturalWidth||96, h=im.height||im.naturalHeight||96;
    c.width=w; c.height=h;
    c.getContext('2d').drawImage(im,0,0,w,h);
    return c.toDataURL('image/png');
  }catch(e){ return ''; }
}
function ov2WithTimeout(p, ms, fallback){
  return Promise.race([Promise.resolve(p).catch(()=>fallback), new Promise(r=>setTimeout(()=>r(fallback), ms))]);
}
function ov2BlobToDataUrl(blob){
  return new Promise(res=>{
    try{
      if(typeof FileReader==='function'){ const fr=new FileReader(); fr.onload=()=>res(String(fr.result||'')); fr.onerror=()=>res(''); fr.readAsDataURL(blob); return; }
    }catch(e){}
    res('');
  });
}
const ov2UrlDataCache=new Map();
async function ov2FetchImageDataUrl(src){
  if(!src) return '';
  if(src.startsWith('data:')) return src;
  if(ov2UrlDataCache.has(src)) return ov2UrlDataCache.get(src);
  let out='';
  try{
    const ctrl=typeof AbortController==='function'?new AbortController():null;
    const t=ctrl?setTimeout(()=>ctrl.abort(),5000):null;
    const r=await fetch(src,{credentials:'same-origin', signal:ctrl?ctrl.signal:undefined});
    if(t) clearTimeout(t);
    if(r.ok) out=await ov2BlobToDataUrl(await r.blob());
  }catch(e){ out=''; }
  if(out && out.startsWith('data:image')) ov2UrlDataCache.set(src,out); else out='';
  return out;
}
async function ov2ImgElToDataUrl(img){
  /* draw an already-decoded <img> — works for blob:/data: and CORS-clean images */
  if(!img || !img.complete || !img.naturalWidth) return '';
  return imgToDataUrl(img);
}
async function prepareShotImages(root){
  const imgs=[...root.querySelectorAll('img')];
  await Promise.all(imgs.map(async img=>{
    const src=img.getAttribute('src')||'';
    img.removeAttribute('loading');
    img.removeAttribute('srcset');
    if(!src) return;
    if(src.startsWith('data:')) return;
    let url='';
    if(src.startsWith('blob:')){
      url=await ov2ImgElToDataUrl(img);
      if(!url) url=await ov2FetchImageDataUrl(src);
    }else{
      let im=null;
      const t=src.match(/Competitors\/(\d+)/);
      const l=src.match(/Competitions\/(\d+)/);
      const a=src.match(/Athletes\/(\d+)/);
      try{
        if(t) im=shareLogoCache.get('t'+t[1])||await ov2WithTimeout(loadShareLogo(t[1]),6000,null);
        else if(l) im=shareLogoCache.get('l'+l[1])||await ov2WithTimeout(loadShareLg(l[1]),6000,null);
        else if(a) im=shareLogoCache.get('p'+a[1])||await ov2WithTimeout(loadShareImg('p'+a[1], src),6000,null);
        else if(src.startsWith('/')||src.startsWith(location.origin)) im=await ov2WithTimeout(loadShareImg('shot'+src, src),6000,null);
      }catch(e){}
      url=await imgToDataUrl(im);
      if(!url) url=await ov2ImgElToDataUrl(img);
      if(!url) url=await ov2FetchImageDataUrl(src);
    }
    if(url){
      img.src=url;
      try{ if(img.decode) await ov2WithTimeout(img.decode(),3000,null); }catch(e){}
    }
  }));
}
async function captureLineupShot(){
  const pan=document.querySelector('[data-fx-panel="lineup"]');
  const stage=pan&&pan.querySelector('.pitch-stage');
  if(!stage) return null;
  const h2c=await ensureHtml2Canvas();
  const box=document.createElement('div');
  box.style.cssText='position:fixed;left:-3000px;top:0;width:430px;background:#07090D;padding:12px 0 8px;direction:rtl;color:#F4F6F8';
  box.appendChild(stage.cloneNode(true));
  const legend=pan.querySelector('.lineup-legend');
  const coaches=pan.querySelector('.coach-row');
  if(legend) box.appendChild(legend.cloneNode(true));
  if(coaches) box.appendChild(coaches.cloneNode(true));
  document.body.appendChild(box);
  try{
    await prepareShotImages(box);
    const canvas=await h2c(box,{backgroundColor:'#07090D',scale:2.5,useCORS:true,logging:false});
    return await new Promise(r=>canvas.toBlob(b=>r(b),'image/jpeg',0.92));
  }catch(e){
    return null;
  }finally{
    box.remove();
  }
}
async function captureOverviewShot(){
  const hero=document.querySelector('.fx-hero');
  const pan=document.querySelector('[data-fx-panel="overview"]');
  if(!hero||!pan) return null;
  const h2c=await ensureHtml2Canvas();
  const box=document.createElement('div');
  box.className='ov-shot';
  const brand=document.createElement('div');
  brand.className='ov-shot-brand';
  brand.innerHTML='<span>ספורט BB</span><span>sportbblive.com</span>';
  box.appendChild(brand);
  box.appendChild(hero.cloneNode(true));
  const p=pan.cloneNode(true);
  p.classList.add('on');
  p.style.display='block';
  p.querySelectorAll('.tab-share, .js-tab-share, .team-close').forEach(n=>n.remove());
  box.appendChild(p);
  document.body.appendChild(box);
  try{
    await prepareShotImages(box);
    try{ await document.fonts.ready; }catch(e){}
    const canvas=await h2c(box,{
      backgroundColor:'#05070A',
      scale:2.4,
      useCORS:true,
      allowTaint:false,
      logging:false,
      width:box.offsetWidth||430,
      windowWidth:430
    });
    return await canvasPng(canvas);
  }finally{
    box.remove();
  }
}
async function shareMatch(gid){
  /* v166: every overview share path exports the real Match Overview as a 9:16 Story (never the old canvas card) */
  return ov2ExportOverview(String(gid||openingId||''), 'share', null);
}
window.shareMatch=shareMatch;
function hexToRgb(h){
  const s=String(h||'').replace('#','');
  const n=parseInt(s.length===3?s.split('').map(c=>c+c).join(''):s,16)||0;
  return {r:(n>>16)&255,g:(n>>8)&255,b:n&255};
}
function rgbHex(r,g,b){
  return '#'+[r,g,b].map(v=>('0'+Math.max(0,Math.min(255,v|0)).toString(16)).slice(-2)).join('');
}
function lumHex(h){
  const {r,g,b}=hexToRgb(h);
  return (0.2126*r+0.7152*g+0.0722*b)/255;
}
function kitOf(name, tid){
  const n=String(name||'');
  const presets=[
    [/מכבי תל.?אביב|Maccabi Tel Aviv/i,'#F5C518','#163A8C'],
    [/מכבי חיפה|Maccabi Haifa/i,'#1FA64A','#0A2A16'],
    [/הפועל ב[״"']?ש|באר שבע|Beer Sheva/i,'#C41E3A','#141414'],
    [/הפועל תל.?אביב/i,'#E11D2E','#F4F4F4'],
    [/בית.?ר ירושלים|Beitar/i,'#C41E3A','#F5C518'],
    [/מכבי נתניה/i,'#F5C518','#111111'],
    [/הפועל חיפה/i,'#C41E3A','#111111'],
    [/בני סכנין/i,'#C41E3A','#0B8A3E'],
    [/הפועל ירושלים/i,'#C41E3A','#1A1A1A'],
    [/הפועל פתח|פתח.?תקוו/i,'#1E5AA8','#C41E3A'],
    [/עירוני טבריה/i,'#1E5AA8','#F5C518'],
    [/מכבי פתח/i,'#1E5AA8','#F5C518'],
    [/מנצ'?סטר סיטי|Manchester City/i,'#6CABDD','#1C2C5B'],
    [/מנצ'?סטר יונ|Manchester United/i,'#DA291C','#FBE122'],
    [/ליברפול|Liverpool/i,'#C8102E','#00B2A9'],
    [/ארסנל|Arsenal/i,'#EF0107','#063672'],
    [/צ'?לסי|Chelsea/i,'#034694','#DBA111'],
    [/ברצלונה|Barcelona/i,'#A50044','#004D98'],
    [/ריאל מדריד|Real Madrid/i,'#FEBE10','#FFFFFF'],
    [/באיירן|Bayern/i,'#DC052D','#0066B2']
  ];
  for(const [re,a,b] of presets) if(re.test(n)) return {a,b};
  const im=shareLogoCache.get('t'+tid);
  if(canDraw(im)){
    try{
      const c=document.createElement('canvas'); c.width=20; c.height=20;
      const x=c.getContext('2d'); x.drawImage(im,0,0,20,20);
      const d=x.getImageData(0,0,20,20).data;
      const bins={};
      for(let i=0;i<d.length;i+=4){
        if(d[i+3]<180) continue;
        const r=d[i],g=d[i+1],b=d[i+2], l=(r+g+b)/3;
        if(l>235||l<18) continue;
        const k=((r>>4)<<8)|((g>>4)<<4)|(b>>4);
        bins[k]=(bins[k]||0)+1;
      }
      const sorted=Object.keys(bins).sort((a,b)=>bins[b]-bins[a]);
      const toH=k=>{ const n=+k; return rgbHex(((n>>8)&15)*17,((n>>4)&15)*17,(n&15)*17); };
      if(sorted.length){
        const a=toH(sorted[0]);
        let b=a;
        for(const k of sorted){
          const h=toH(k);
          if(Math.abs(lumHex(h)-lumHex(a))>0.2){ b=h; break; }
        }
        if(b===a && sorted[1]) b=toH(sorted[1]);
        return {a,b};
      }
    }catch(e){}
  }
  return {a:'#243246', b:'#0C121A'};
}
function shadeHex(h, amt){
  const {r,g,b}=hexToRgb(h);
  return rgbHex(r+amt, g+amt, b+amt);
}
function drawTeamCube(ctx, x, y, w, h, kit, label, value, logo){
  const k=kit||{a:'#243246',b:'#0C121A'};
  const d=10;
  ctx.save();
  ctx.shadowColor='rgba(0,0,0,.5)'; ctx.shadowBlur=16; ctx.shadowOffsetY=8;
  roundRect(ctx, x, y, w, h, 18); ctx.fillStyle=k.a; ctx.fill();
  ctx.shadowBlur=0; ctx.shadowOffsetY=0;
  ctx.beginPath();
  ctx.moveTo(x+w-2, y+10);
  ctx.lineTo(x+w+d, y+10+d);
  ctx.lineTo(x+w+d, y+h+d-8);
  ctx.quadraticCurveTo(x+w+d, y+h+d, x+w+d-8, y+h+d);
  ctx.lineTo(x+w-8, y+h);
  ctx.closePath();
  ctx.fillStyle=shadeHex(k.b, -30);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(x+10, y+h-2);
  ctx.lineTo(x+10+d, y+h+d);
  ctx.lineTo(x+w+d-8, y+h+d);
  ctx.quadraticCurveTo(x+w+d, y+h+d, x+w+d, y+h+d-8);
  ctx.lineTo(x+w-2, y+h-2);
  ctx.closePath();
  ctx.fillStyle=shadeHex(k.b, -50);
  ctx.fill();
  const grd=ctx.createLinearGradient(x, y, x+w, y+h);
  grd.addColorStop(0, shadeHex(k.a, 28));
  grd.addColorStop(0.45, k.a);
  grd.addColorStop(1, k.b);
  roundRect(ctx, x, y, w, h, 18); ctx.fillStyle=grd; ctx.fill();
  ctx.save();
  roundRect(ctx, x, y, w, h, 18); ctx.clip();
  ctx.beginPath();
  ctx.moveTo(x+w*0.38, y);
  ctx.lineTo(x+w, y);
  ctx.lineTo(x+w, y+h);
  ctx.lineTo(x+w*0.18, y+h);
  ctx.closePath();
  ctx.fillStyle=k.b+'cc';
  if(k.b.length===7){ ctx.fillStyle=k.b; ctx.globalAlpha=0.55; ctx.fill(); ctx.globalAlpha=1; }
  ctx.restore();
  const hi=ctx.createLinearGradient(x, y, x, y+h*0.5);
  hi.addColorStop(0,'rgba(255,255,255,.42)');
  hi.addColorStop(1,'rgba(255,255,255,0)');
  roundRect(ctx, x+3, y+3, w-6, h*0.38, 14); ctx.fillStyle=hi; ctx.fill();
  ctx.strokeStyle='rgba(255,255,255,.35)'; ctx.lineWidth=1.8;
  roundRect(ctx, x+2.5, y+2.5, w-5, h-5, 16); ctx.stroke();
  if(canDraw(logo)){
    const L=32;
    ctx.fillStyle='#FFFFFF';
    ctx.beginPath(); ctx.arc(x+24, y+24, 18, 0, Math.PI*2); ctx.fill();
    ctx.strokeStyle='rgba(11,18,32,.28)'; ctx.lineWidth=1.4;
    ctx.beginPath(); ctx.arc(x+24, y+24, 18, 0, Math.PI*2); ctx.stroke();
    ctx.save();
    ctx.beginPath(); ctx.arc(x+24, y+24, 15, 0, Math.PI*2); ctx.clip();
    ctx.drawImage(logo, x+8, y+8, L, L);
    ctx.restore();
  }
  const ink='#FFFFFF';
  const ink2='#FFFFFF';
  ctx.fillStyle=ink;
  ctx.textAlign='center'; ctx.direction='rtl';
  ctx.shadowColor='rgba(0,0,0,.85)'; ctx.shadowBlur=8;
  fillFit(ctx, label, x+w/2, y+58, w-24, '800', 24, 16);
  ctx.fillStyle=ink2;
  ctx.font='800 46px Heebo,Arial,sans-serif';
  ctx.shadowColor='rgba(0,0,0,.9)'; ctx.shadowBlur=10;
  ctx.fillText(value==null?'—':String(value), x+w/2, y+108);
  ctx.restore();
}
function heMarketName(n){
  const s=String(n||'');
  if(/over/i.test(s)){ const m=s.match(/(\d+(?:\.\d+)?)/); return 'מעל '+(m?m[1]:'2.5'); }
  if(/under/i.test(s)){ const m=s.match(/(\d+(?:\.\d+)?)/); return 'מתחת '+(m?m[1]:'2.5'); }
  if(/^(yes|true|1)$/i.test(s)||/yes/i.test(s)) return 'כן';
  if(/^(no|false|2)$/i.test(s)||/no/i.test(s)) return 'לא';
  return s;
}
function winnerExtraMarkets(game){
  const out=[]; const seen=new Set();
  ((game&&game.bestOdds)||[]).forEach((m,idx)=>{
    const raw=(m.name||m.marketName||m.type||m.displayName||'')+'';
    const opts=m.options||[];
    if(opts.length<2) return;
    if(idx===0 || /1\s*x\s*2|full time result|תוצאת|מנצח המשחק/i.test(raw)){ seen.add('1x2'); return; }
    if(!seen.has('ou') && /over|under|מעל|מתחת/i.test(raw)){
      seen.add('ou');
      out.push({title:'מעל / מתחת', opts:opts.slice(0,2).map(o=>({n:heMarketName(o.name||o.choice||o.direction), v:o.rate&&o.rate.decimal}))});
    }else if(!seen.has('btts') && /both|btts|שתי.*קבוצ|גול לשתי|two teams/i.test(raw)){
      seen.add('btts');
      out.push({title:'שתי קבוצות מבקיעות', opts:opts.slice(0,2).map(o=>({n:heMarketName(o.name), v:o.rate&&o.rate.decimal}))});
    }
  });
  return out.slice(0,2);
}
function formLetters(recent, teamId){
  return (recent||[]).slice(0,5).map(rg=>{
    const h=rg.homeCompetitor||{},a=rg.awayCompetitor||{};
    const isHome=String(h.id)===String(teamId);
    const my=isHome?h.score:a.score, op=isHome?a.score:h.score;
    const w=rg.winner;
    if(w===-1||(my===op)) return {ch:'ת', col:'#94A3B8'};
    if((isHome&&w===1)||(!isHome&&w===2)||(my>op)) return {ch:'נ', col:'#22C55E'};
    return {ch:'ה', col:'#EF4444'};
  });
}
function formFromStr(s){
  const map={W:'נ',w:'נ',D:'ת',d:'ת',L:'ה',l:'ה','נ':'נ','ת':'ת','ה':'ה','1':'נ','X':'ת','x':'ת','0':'ה','2':'ה'};
  const out=[];
  String(s||'').replace(/\s+/g,'').split('').forEach(c=>{
    const ch=map[c];
    if(!ch) return;
    out.push({ch, col: ch==='נ'?'#22C55E':ch==='ה'?'#EF4444':'#94A3B8'});
  });
  return out.slice(-5);
}
function drawBbMark(ctx, cx, top, maxW, maxH){
  const im=shareLogoCache.get('bbicon');
  if(!canDraw(im)){
    drawHomeLogo(ctx, cx, top+(maxH||48)*0.62, Math.max(22,(maxH||48)*0.28));
    return maxH||48;
  }
  const iw=im.width||im.naturalWidth||1, ih=im.height||im.naturalHeight||1;
  let w=maxW, h=w*ih/iw;
  if(maxH && h>maxH){ h=maxH; w=h*iw/ih; }
  ctx.save();
  ctx.shadowColor='rgba(0,0,0,.55)'; ctx.shadowBlur=Math.max(12, maxW*0.08); ctx.shadowOffsetY=6;
  ctx.drawImage(im, cx-w/2, top, w, h);
  ctx.restore();
  return h;
}
function drawDarkPlate(ctx, cx, cy, w, h, r){
  if(!(w>2)||!(h>2)) return;
  ctx.save();
  roundRect(ctx, cx-w/2, cy-h/2, w, h, r==null?h/2:r);
  ctx.fillStyle='rgba(6,10,16,.86)';
  ctx.fill();
  ctx.restore();
}
function drawGoldRules(ctx, cx, y, textW, len){
  ctx.save();
  ctx.strokeStyle='#C4FF2A';
  ctx.lineWidth=3.2;
  ctx.lineCap='round';
  const gap=18, L=len||72;
  ctx.beginPath();
  ctx.moveTo(cx-textW/2-gap, y); ctx.lineTo(cx-textW/2-gap-L, y);
  ctx.moveTo(cx+textW/2+gap, y); ctx.lineTo(cx+textW/2+gap+L, y);
  ctx.stroke();
  ctx.restore();
}
function drawCircleLogo(ctx, cx, cy, r, img, name){
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI*2);
  ctx.fillStyle='#F4F6F8'; ctx.fill();
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, r-1.2, 0, Math.PI*2); ctx.clip();
  if(canDraw(img)){
    const s=r*1.58;
    ctx.drawImage(img, cx-s/2, cy-s/2, s, s);
  }else{
    ctx.fillStyle='#0A0E14';
    ctx.font='700 '+(r*0.72)+'px Heebo,Arial,sans-serif';
    ctx.textAlign='center'; ctx.textBaseline='middle'; ctx.direction='rtl';
    const ini=(name||'?').split(/\s+/).map(w=>w[0]||'').join('').slice(0,2);
    ctx.fillText(ini, cx, cy+1);
  }
  ctx.restore();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI*2);
  ctx.strokeStyle='rgba(255,255,255,.16)'; ctx.lineWidth=2; ctx.stroke();
  ctx.restore();
}
function drawCalIcon(ctx, x, y, s){
  ctx.save();
  roundRect(ctx, x, y, s, s*0.88, 4);
  ctx.fillStyle='rgba(196,255,42,.14)'; ctx.fill();
  ctx.strokeStyle='#C4FF2A'; ctx.lineWidth=2; ctx.stroke();
  ctx.fillStyle='#C4FF2A';
  ctx.fillRect(x+s*0.18, y-3, 3, 8);
  ctx.fillRect(x+s-s*0.18-3, y-3, 3, 8);
  ctx.fillRect(x+4, y+s*0.28, s-8, 1.8);
  ctx.restore();
}
function drawHandshake(ctx, cx, cy, s){
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle='#D7DEE8';
  ctx.strokeStyle='#D7DEE8';
  ctx.lineCap='round';
  ctx.lineJoin='round';
  ctx.lineWidth=Math.max(2.4, s*0.07);
  ctx.beginPath();
  ctx.moveTo(-s*0.46, -s*0.02);
  ctx.quadraticCurveTo(-s*0.18, -s*0.22, -s*0.04, -s*0.02);
  ctx.quadraticCurveTo(-s*0.16, s*0.18, -s*0.46, s*0.10);
  ctx.closePath(); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(s*0.46, -s*0.02);
  ctx.quadraticCurveTo(s*0.18, -s*0.22, s*0.04, -s*0.02);
  ctx.quadraticCurveTo(s*0.16, s*0.18, s*0.46, s*0.10);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle='#A9B4C4';
  ctx.beginPath();
  ctx.ellipse(0, s*0.02, s*0.15, s*0.12, 0, 0, Math.PI*2);
  ctx.fill();
  ctx.restore();
}
function drawInfoI(ctx, x, y, r){
  ctx.save();
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI*2);
  ctx.strokeStyle='rgba(244,246,248,.55)'; ctx.lineWidth=2; ctx.stroke();
  ctx.fillStyle='rgba(244,246,248,.88)';
  ctx.font='800 '+(r*1.2)+'px Heebo,Arial,sans-serif';
  ctx.textAlign='center'; ctx.textBaseline='middle'; ctx.direction='ltr';
  ctx.fillText('i', x, y+0.6);
  ctx.restore();
}
function fmtOdd(v){
  if(v==null||v==='') return '—';
  const n=Number(String(v).replace(',','.'));
  return isFinite(n)?n.toFixed(2):String(v);
}
function drawFootIco(ctx, kind, cx, cy){
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle='#C4FF2A';
  ctx.strokeStyle='#C4FF2A';
  ctx.lineWidth=2.4;
  ctx.lineJoin='round';
  ctx.lineCap='round';
  if(kind==='bolt'){
    ctx.beginPath();
    ctx.moveTo(4, -11); ctx.lineTo(-3, 1); ctx.lineTo(2, 1); ctx.lineTo(-4, 12);
    ctx.lineTo(6, 0); ctx.lineTo(1, 0); ctx.closePath(); ctx.fill();
  }else if(kind==='bars'){
    ctx.fillRect(-10, 4, 6, 8);
    ctx.fillRect(-2, -2, 6, 14);
    ctx.fillRect(6, -8, 6, 20);
  }else{
    ctx.beginPath(); ctx.arc(0, 0, 12, 0, Math.PI*2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-3, -7); ctx.lineTo(8, 0); ctx.lineTo(-3, 7); ctx.closePath(); ctx.fill();
  }
  ctx.restore();
}
function drawOddsFlat(ctx, x, y, w, h, label, value, logo, side){
  ctx.save();
  roundRect(ctx, x, y, w, h, 20);
  ctx.fillStyle='#1C2533';
  ctx.fill();
  if(side==='away' || side==='home'){
    const g=ctx.createLinearGradient(x, y, x+w, y);
    if(side==='away'){
      g.addColorStop(0,'rgba(176,28,40,.96)');
      g.addColorStop(0.58,'rgba(28,37,51,0)');
    }else{
      g.addColorStop(0.42,'rgba(28,37,51,0)');
      g.addColorStop(1,'rgba(176,28,40,.96)');
    }
    roundRect(ctx, x, y, w, h, 20); ctx.fillStyle=g; ctx.fill();
  }
  ctx.strokeStyle='rgba(255,255,255,.10)'; ctx.lineWidth=1.4;
  roundRect(ctx, x, y, w, h, 20); ctx.stroke();
  const home=side==='home';
  const pad=16;
  const iconR=Math.min(26, h*0.24);
  const iconX=home ? x+w-pad-iconR-4 : x+pad+iconR+4;
  const iconY=y+h/2;
  if(side==='draw'){
    drawHandshake(ctx, iconX, iconY, iconR*2.2);
  }else{
    ctx.fillStyle='#FFFFFF';
    ctx.beginPath(); ctx.arc(iconX, iconY, iconR+4, 0, Math.PI*2); ctx.fill();
    if(canDraw(logo)){
      ctx.save();
      ctx.beginPath(); ctx.arc(iconX, iconY, iconR, 0, Math.PI*2); ctx.clip();
      ctx.drawImage(logo, iconX-iconR, iconY-iconR, iconR*2, iconR*2);
      ctx.restore();
    }
  }
  const colW=Math.min(150, w-pad*2-iconR*2-12);
  const tcx=home ? (iconX-iconR-6-colW/2) : (iconX+iconR+6+colW/2);
  ctx.textAlign='center'; ctx.textBaseline='alphabetic';
  ctx.fillStyle='#F4F6F8'; ctx.direction='rtl';
  fillFit(ctx, label, tcx, y+h*0.40, colW, '800', 22, 13);
  ctx.font='800 42px Heebo,Arial,sans-serif';
  ctx.fillStyle='#FFFFFF'; ctx.direction='ltr';
  ctx.fillText(fmtOdd(value), tcx, y+h*0.76);
  ctx.restore();
}
function drawTvFit(ctx, im, cx, cy, maxW, maxH){
  if(!canDraw(im)) return;
  const iw=im.width||im.naturalWidth||1, ih=im.height||im.naturalHeight||1;
  let w=maxW, h=w*ih/iw;
  if(h>maxH){ h=maxH; w=h*iw/ih; }
  ctx.save();
  ctx.setTransform(1,0,0,1,0,0);
  ctx.direction='ltr';
  ctx.drawImage(im, cx-w/2, cy-h/2, w, h);
  ctx.restore();
}
function drawCover(ctx, im, x, y, w, h, ax, ay){
  if(!canDraw(im) || !(w>1) || !(h>1)) return false;
  ax=ax==null?0.5:ax; ay=ay==null?0.62:ay;
  const iw=im.width||im.naturalWidth||1, ih=im.height||im.naturalHeight||1;
  const sc=Math.max(w/iw, h/ih);
  const dw=iw*sc, dh=ih*sc;
  ctx.save();
  ctx.beginPath(); ctx.rect(x,y,w,h); ctx.clip();
  ctx.drawImage(im, x+(w-dw)*ax, y+(h-dh)*ay, dw, dh);
  ctx.restore();
  return true;
}
function teamNameLines(name){
  const n=String(name||'').trim();
  const m=n.match(/^(הפועל|מכבי|בית.?ר|בני|הכח|עירוני|מ\.?ס\.?)\s+(.+)$/);
  if(m) return [m[1], m[2]];
  const parts=n.split(/\s+/).filter(Boolean);
  if(parts.length>=2) return [parts[0], parts.slice(1).join(' ')];
  return [n, ''];
}
function venueLines(name){
  const n=String(name||'').replace(/^איצטדיון\s+/,'אצטדיון ').trim();
  const m=n.match(/^(אצטדיון)\s+(.+)$/);
  if(m) return [m[1], m[2]];
  return [n, ''];
}
function fillFit(ctx, text, x, y, maxW, weight, start, min){
  text=String(text||'');
  const w=weight||'800';
  for(let s=start;s>=min;s--){
    ctx.font=w+' '+s+'px Heebo,Arial,sans-serif';
    if(ctx.measureText(text).width<=maxW){ ctx.fillText(text, x, y); return s; }
  }
  ctx.font=w+' '+min+'px Heebo,Arial,sans-serif';
  let t=text;
  while(t.length>1 && ctx.measureText(t+'…').width>maxW) t=t.slice(0,-1);
  ctx.fillText(t===text?t:t+'…', x, y);
  return min;
}
const HE_MONTHS=['ינואר','פברואר','מרץ','אפריל','מאי','יוני','יולי','אוגוסט','ספטמבר','אוקטובר','נובמבר','דצמבר'];
function heDate(d){
  const dt=d instanceof Date?d:new Date(d);
  if(!dt||isNaN(dt)) return '';
  const parts=new Intl.DateTimeFormat('en-GB',{timeZone:TZ,day:'numeric',month:'numeric',year:'numeric'}).formatToParts(dt);
  const get=t=>(parts.find(p=>p.type===t)||{}).value;
  const month=HE_MONTHS[(+get('month')||1)-1]||'';
  return get('day')+' ב'+month+' '+get('year');
}
function matchStatusOf(g){
  if(g&&g.isLive) return {kind:'live', label:'LIVE'+(g.gameTimeDisplay?' · '+g.gameTimeDisplay:''), col:'#FF5A5A'};
  if(g&&(g.isStopped||isStoppedGame(g))) return {kind:'stopped', label:g.statusText||'מושהה', col:'#A7B2C2'};
  if(g&&g.isDone) return {kind:'done', label:'סיום', col:'#A7B2C2'};
  return {kind:'soon', label:'עתידי', col:'#C4FF2A'};
}
function h2hRecord(meetings, homeId){
  let w=0,d=0,l=0;
  (meetings||[]).forEach(m=>{
    if(!m || (m.statusGroup!=null && m.statusGroup!==4 && m.statusGroup!==3)) return;
    const h=m.homeCompetitor||{}, a=m.awayCompetitor||{};
    if(h.score==null||a.score==null) return;
    if(String(m.id)!=null && String(m.id)==='') return;
    const mineIsHome=String(h.id)===String(homeId);
    const hs=mineIsHome?h.score:a.score, as=mineIsHome?a.score:h.score;
    if(hs>as) w++; else if(hs<as) l++; else d++;
  });
  return {w,d,l};
}
/* STADIUM_FILE hoisted above paintCache (v193) */
function stadiumLocalFile(name){
  const n=String(name||'');
  for(const [re,f] of STADIUM_FILE) if(re.test(n)) return f;
  return '';
}
function stadiumAltFile(name){
  const n=String(name||'');
  if(/בלומפילד|bloomfield/i.test(n)) return '/share/stadiums/bloomfield-night.jpg';
  return '';
}
const STADIUM_WIKI={
  'בלומפילד':'אצטדיון בלומפילד','bloomfield':'אצטדיון בלומפילד',
  'סמי עופר':'אצטדיון סמי עופר','סמי-עופר':'אצטדיון סמי עופר','sammy ofer':'אצטדיון סמי עופר',
  'טדי':'אצטדיון טדי','teddy':'אצטדיון טדי',
  'טרנר':'אצטדיון טרנר','turner':'אצטדיון טרנר',
  'המושבה':'אצטדיון המושבה','הברפלד':'אצטדיון המושבה',
  'נתניה':'אצטדיון נתניה',
  'הייצוגי':'האצטדיון העירוני חיפה','עירוני חיפה':'האצטדיון העירוני חיפה',
  'רמת גן':'אצטדיון רמת גן',
  'טדי קולק':'אצטדיון טדי',
  'וומבלי':'אצטדיון ומבלי','wembley':'Wembley Stadium',
  'אולד טראפורד':'אולד טראפורד','old trafford':'Old Trafford',
  'אנופילד':'אנפילד','anfield':'Anfield',
  'קמפ נואו':'קאמפ נואו','camp nou':'Camp Nou',
  'סנטיאגו ברנבאו':'אצטדיון סנטיאגו ברנבאו','bernabeu':'Santiago Bernabéu Stadium',
  'אליאנץ ארנה':'אליאנץ ארנה','allianz arena':'Allianz Arena',
  'סיגנאל אידונה':'סיגנאל אידונה פארק','signal iduna':'Westfalenstadion'
};
function stadiumWikiTitle(name){
  const raw=String(name||'').trim();
  if(!raw) return [];
  const n=raw.replace(/^איצטדיון\s+/,'אצטדיון ').replace(/\s+/g,' ');
  const key=n.replace(/^אצטדיון\s+/,'').toLowerCase();
  const mapped=STADIUM_WIKI[key]||STADIUM_WIKI[n]||null;
  const out=[];
  if(mapped) out.push(mapped);
  out.push(n);
  if(!/^אצטדיון\s/.test(n) && !/stadium|arena|park/i.test(n)) out.push('אצטדיון '+n);
  return [...new Set(out.filter(Boolean))];
}
async function wikiPageImage(lang, title){
  const ctrl=new AbortController();
  const t=setTimeout(()=>ctrl.abort(),3500);
  try{
    const rest=await fetch('https://'+lang+'.wikipedia.org/api/rest_v1/page/summary/'+encodeURIComponent(title),{signal:ctrl.signal});
    if(rest.ok){
      const j=await rest.json();
      if(j&&j.type!=='disambiguation'){
        const src=(j.originalimage&&j.originalimage.source)||(j.thumbnail&&j.thumbnail.source)||'';
        if(src) return src.split('?')[0];
      }
    }
    const q='https://'+lang+'.wikipedia.org/w/api.php?origin=*&action=query&format=json&prop=pageimages&piprop=thumbnail|original&pithumbsize=1600&redirects=1&titles='+encodeURIComponent(title);
    const r=await fetch(q,{signal:ctrl.signal});
    if(!r.ok) return '';
    const d=await r.json();
    const page=d&&d.query&&d.query.pages&&Object.values(d.query.pages)[0];
    if(!page||page.missing) return '';
    return ((page.original&&page.original.source)||(page.thumbnail&&page.thumbnail.source)||'').split('?')[0];
  }catch(e){ return ''; }
  finally{ clearTimeout(t); }
}
async function loadWikiStadium(name){
  if(!name) return null;
  const key='wiki:'+name;
  if(shareLogoCache.has(key)) return shareLogoCache.get(key);
  let titles=stadiumWikiTitle(name);
  try{
    const q='https://he.wikipedia.org/w/api.php?origin=*&action=query&list=search&format=json&srlimit=4&srsearch='+encodeURIComponent('אצטדיון '+String(name).replace(/אצטדיון|איצטדיון/g,''));
    const r=await fetch(q);
    const d=await r.json();
    const hits=((d.query&&d.query.search)||[]).map(s=>s.title).filter(t=>/אצטדיון|stadium|arena|פארק/i.test(t)&&!/תחנה|גן |מוזיאון/.test(t));
    titles=[...new Set(titles.concat(hits))];
  }catch(e){}
  for(const title of titles){
    for(const lang of ['he','en']){
      const src=await wikiPageImage(lang, title);
      if(!src) continue;
      const im=await loadShareImg(key, src.replace(/\/\d+px-/,'/1600px-'));
      if(canDraw(im)) return im;
    }
  }
  shareLogoCache.set(key,null);
  return null;
}
async function buildOverviewCard(g, game){
  try{
  if(!g||!g.home||!g.away) return null;
  const venue=(game&&game.venue)||{};
  if(game){
    const ref=(game.officials&&game.officials[0]&&game.officials[0].name)||game.refereeName||'';
    if(ref) g.referee=g.referee||ref;
    const v=venue.name||game.venueName||game.stadiumName;
    if(v) g.venue=g.venue||v;
    const cap=venue.capacity||venue.seats||game.venueCapacity||game.attendance;
    if(cap) g.capacity=g.capacity||cap;
    const city=venueCityOf(venue, venue.name||game.venueName||game.stadiumName)||game.city;
    if(city) g.city=g.city||city;
  }
  let h2hGame=null, tableRows=null;
  const venueName=g.venue||(game&&game.venue&&game.venue.name)||(game&&game.venueName)||'';
  const localStadPath=stadiumLocalFile(venueName);
  const wikiJob=localStadPath?Promise.resolve(null):loadWikiStadium(venueName).catch(()=>null);
  try{
    const pair=await Promise.race([
      Promise.all([
        fetchJson(API_BASE+'/games/h2h/?'+COMMON+'&gameId='+g.id, 120000).then(d=>d&&d.game).catch(()=>null),
        g.competitionId?fetchStandings(g.competitionId,false).catch(()=>null):Promise.resolve(null)
      ]),
      new Promise(r=>setTimeout(()=>r([null,null]),5200))
    ]);
    h2hGame=pair&&pair[0]; tableRows=pair&&pair[1];
  }catch(e){}
  try{ await Promise.race([document.fonts&&document.fonts.ready, new Promise(r=>setTimeout(r,200))]); }catch(e){}
  if(game && String(game.id)===String(g.id) && game.tvNetworks && game.tvNetworks.length) applyTv(g, game.tvNetworks, game.id);
  const tv=(tvsOf(g).find(t=>t&&t.key&&TV_LOCAL[t.key])||tvsOf(g).find(t=>tvAssetOf(t.id,t.name))||tvsOf(g)[0])||null;
  const tvKey='tv'+(tv&&(tv.key||tv.id||tv.name)||'share');
  const tvSrc=tv?((tv.key&&TV_LOCAL[tv.key])||tvAssetOf(tv.id,tv.name)||''):'';
  const pred=(game&&game.promotedPredictions&&game.promotedPredictions.predictions&&game.promotedPredictions.predictions[0])||null;
  const votes=pred&&pred.options?pred.options.map(o=>({n:o.name,p:Math.round((o.vote&&o.vote.percentage)||0)})):[];
  const voteTotal=(pred&&pred.totalVotes)||0;
  const bo=(game&&game.bestOdds&&game.bestOdds[0])||null;
  const odds=bo&&bo.options&&bo.options.length>=3?bo.options.slice(0,3).map((o,i)=>({n:[g.home.name,'תיקו',g.away.name][i],v:o.rate&&o.rate.decimal})):(g.odds?[{n:g.home.name,v:g.odds.home},{n:'תיקו',v:g.odds.draw},{n:g.away.name,v:g.odds.away}]:[]);
  const extraMk=winnerExtraMarkets(game);
  const sc=firstLegScores(g);
  const spicy=(spicyStatsLines(g, game)||[]).slice(0,2);
  const weather=(game&&(game.weather||game.weatherCondition))||null;
  const wTxt=weather?([weather.name||weather.condition||weather.text, weather.temperature!=null?weather.temperature+'°':weather.temp!=null?weather.temp+'°':''].filter(Boolean).join(' · ')):'';
  const att=game&&(game.attendance||game.crowd);
  const homeForm=formLetters(h2hGame&&h2hGame.homeCompetitor&&h2hGame.homeCompetitor.recentGames, g.home.id);
  const awayForm=formLetters(h2hGame&&h2hGame.awayCompetitor&&h2hGame.awayCompetitor.recentGames, g.away.id);
  const meetings=(h2hGame&&h2hGame.h2hGames)||[];
  const lastMeet=meetings.find(m=>m&&String(m.id)!==String(g.id)&&m.statusGroup===4);
  const stad=[g.venue, g.city].filter(Boolean).join(' · ');
  const W=1080, H=2400, PAD=44, LOGO=88;
  const jobs=[
    g.home&&g.home.id?loadShareLogo(g.home.id).catch(()=>null):null,
    g.away&&g.away.id?loadShareLogo(g.away.id).catch(()=>null):null,
    (tvSrc)?loadShareImg(tvKey, tvSrc).catch(()=>null):null,
    loadShareImg('stadhero','/share/stadium-hero.jpg').catch(()=>null),
    loadShareImg('pitch','/share/pitch-night.jpg').catch(()=>null),
    loadShareImg('bbicon','/share/bb-logo.png?v=14').catch(()=>null)
  ];
  const localStad=localStadPath;
  if(localStad) jobs.push(loadShareImg('stadlocal', localStad+'?v=3').catch(()=>null));
  const altStad=stadiumAltFile(venueName);
  if(altStad) jobs.push(loadShareImg('stadalt', altStad+'?v=3').catch(()=>null));
  try{ await Promise.race([Promise.allSettled(jobs.filter(Boolean).concat([wikiJob])), new Promise(r=>setTimeout(r,4500))]); }catch(e){}
  const pic=k=>shareLogoCache.get(k);
  const localIm=pic('stadlocal');
  const altIm=pic('stadalt');
  const wiki=canDraw(localIm)?localIm:(pic('wiki:'+venueName)||pic('wiki:'+(g.venue||''))||pic('wiki:'+((game&&game.venue&&game.venue.name)||'')));
  const hero=canDraw(wiki)?wiki:(pic('stadhero')||pic('pitch'));
  const stadShot=canDraw(localIm)?localIm:(canDraw(altIm)?altIm:(canDraw(wiki)?wiki:hero));
  const pitch=pic('pitch')||hero;
  const bbIcon=pic('bbicon');
  const posOf=id=>{
    const r=(tableRows||[]).find(x=>String(x.id)===String(id));
    return r||null;
  };
  const homePos=posOf(g.home.id), awayPos=posOf(g.away.id);
  const formHome=homeForm.length?homeForm:formFromStr(homePos&&homePos.form);
  const formAway=awayForm.length?awayForm:formFromStr(awayPos&&awayPos.form);
  const LOGO_S=126;
  const logosY=200;
  const nameY=logosY+LOGO_S+44;
  const dateY=nameY+56;
  const tvY=dateY+92;
  const HERO=tvY+64;
  const rec=h2hRecord(h2hMeetingsOf(g, meetings), g.home.id);
  const doneMeets=h2hMeetingsOf(g, meetings).slice(0,4);
  const homeRecent=(h2hGame&&h2hGame.homeCompetitor&&h2hGame.homeCompetitor.recentGames)||[];
  const awayRecent=(h2hGame&&h2hGame.awayCompetitor&&h2hGame.awayCompetitor.recentGames)||[];
  const pulseH=recentPulse(homeRecent, g.home.id);
  const pulseA=recentPulse(awayRecent, g.away.id);
  const st=matchStatusOf(g);
  const c=document.createElement('canvas');
  c.width=W; c.height=H;
  const ctx=c.getContext('2d');
  ctx.fillStyle='#070B12'; ctx.fillRect(0,0,W,H);
  ctx.save();
  ctx.beginPath();
  const rr=36;
  ctx.moveTo(0, rr);
  ctx.arcTo(0, 0, rr, 0, rr);
  ctx.arcTo(W, 0, W, rr, rr);
  ctx.lineTo(W, HERO);
  ctx.lineTo(0, HERO);
  ctx.closePath();
  ctx.clip();
  if(!drawCover(ctx, stadShot||hero, 0, 0, W, HERO, 0.5, 0.70)){
    const g1=ctx.createLinearGradient(0,0,W,HERO);
    g1.addColorStop(0,'#0b1a12'); g1.addColorStop(1,'#070B12');
    ctx.fillStyle=g1; ctx.fillRect(0,0,W,HERO);
  }
  ctx.fillStyle='rgba(7,11,18,.10)';
  ctx.fillRect(0,0,W,HERO);
  const topFade=ctx.createLinearGradient(0, 0, 0, 130);
  topFade.addColorStop(0,'rgba(7,11,18,.55)'); topFade.addColorStop(1,'rgba(7,11,18,0)');
  ctx.fillStyle=topFade; ctx.fillRect(0,0,W,130);
  const botFade=ctx.createLinearGradient(0, HERO-150, 0, HERO);
  botFade.addColorStop(0,'rgba(7,11,18,0)');
  botFade.addColorStop(1,'rgba(7,11,18,.62)');
  ctx.fillStyle=botFade; ctx.fillRect(0, HERO-150, W, 150);
  ctx.restore();
  drawBbMark(ctx, W/2, 10, 236, 88);

  const pill=(cx, txt, yy, accent)=>{
    if(!txt) return 0;
    ctx.font='800 20px Heebo,Arial,sans-serif';
    const tw=Math.min(400, ctx.measureText(txt).width+36);
    ctx.fillStyle='rgba(8,12,18,.88)';
    roundRect(ctx, cx-tw/2, yy, tw, 36, 18); ctx.fill();
    ctx.strokeStyle='rgba(255,255,255,.08)'; ctx.lineWidth=1; ctx.stroke();
    ctx.fillStyle=accent||'#FFFFFF';
    ctx.textAlign='center'; ctx.direction='rtl'; ctx.textBaseline='middle';
    ctx.fillText(txt, cx, yy+19);
    ctx.textBaseline='alphabetic';
    return tw;
  };
  const leagueTxt=[g.competition, g.roundNum?('מחזור '+g.roundNum):g.roundName||''].filter(Boolean).join('  ·  ');
  if(leagueTxt) pill(W/2, leagueTxt, 112, '#C4FF2A');

  let clock, kicker='';
  if(g.started){
    clock=(g.away.score??0)+' – '+(g.home.score??0);
    kicker=g.isLive?'LIVE':((g.isStopped||isStoppedGame(g))?(g.statusText||'מושהה'):'סיום');
  }else if(g.startTime){
    const parts=new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',hour12:false,timeZone:TZ}).formatToParts(new Date(g.startTime));
    const hh=(parts.find(p=>p.type==='hour')||{}).value||'';
    const mm=(parts.find(p=>p.type==='minute')||{}).value||'';
    clock=(hh&&mm)?(hh+':'+mm):'VS';
    const k=g.startTime?dayKey(g.startTime):'';
    kicker=k===jerYmd(0)?'היום':k===jerYmd(1)?'מחר':k===jerYmd(-1)?'אתמול':'';
  }else clock='VS';

  const homeDisp=shortName(g.home.name,16);
  const awayDisp=shortName(g.away.name,16);
  const timeCx=W/2;
  const timeCy=logosY+LOGO_S/2;
  ctx.font='800 78px Heebo,Arial,sans-serif';
  ctx.textAlign='center'; ctx.direction='ltr'; ctx.textBaseline='middle';
  const timeW=Math.max(190, ctx.measureText(clock).width);
  ctx.lineJoin='round'; ctx.lineCap='round';
  ctx.strokeStyle='rgba(0,0,0,.72)'; ctx.lineWidth=12;
  ctx.strokeText(clock, timeCx, timeCy);
  ctx.fillStyle='#FFFFFF';
  ctx.shadowColor='rgba(0,0,0,.9)'; ctx.shadowBlur=14;
  ctx.fillText(clock, timeCx, timeCy);
  ctx.shadowBlur=0;
  if(kicker){
    ctx.font='800 20px Heebo,Arial,sans-serif';
    ctx.direction='rtl'; ctx.textAlign='center'; ctx.textBaseline='middle';
    const kw=Math.max(70, ctx.measureText(kicker).width+26);
    const kh=32;
    const kx=timeCx-kw/2, ky=timeCy-68;
    ctx.fillStyle=st.kind==='live'?'rgba(180,24,32,.92)':'rgba(7,11,18,.78)';
    roundRect(ctx, kx, ky, kw, kh, 16); ctx.fill();
    if(st.kind!=='live'){
      ctx.strokeStyle='rgba(196,255,42,.55)'; ctx.lineWidth=1.4;
      roundRect(ctx, kx, ky, kw, kh, 16); ctx.stroke();
    }
    ctx.fillStyle=st.kind==='live'?'#FFFFFF':st.kind==='done'?'#D5DCE6':'#C4FF2A';
    ctx.fillText(kicker, timeCx, ky+kh/2+1);
    ctx.textBaseline='alphabetic';
  }
  const leftCx=PAD+48+LOGO_S/2;
  const rightCx=W-PAD-48-LOGO_S/2;
  ctx.save();
  ctx.shadowColor='rgba(0,0,0,.55)'; ctx.shadowBlur=22; ctx.shadowOffsetY=8;
  drawShareBadge(ctx, rightCx-LOGO_S/2, logosY, LOGO_S, pic('t'+g.home.id), g.home.name);
  drawShareBadge(ctx, leftCx-LOGO_S/2, logosY, LOGO_S, pic('t'+g.away.id), g.away.name);
  ctx.restore();

  ctx.fillStyle='#FFFFFF';
  ctx.textAlign='center'; ctx.direction='rtl'; ctx.textBaseline='alphabetic';
  const plateName=(cx, txt)=>{
    if(!txt) return;
    ctx.font='800 32px Heebo,Arial,sans-serif';
    let size=32;
    for(;size>=18;size--){
      ctx.font='800 '+size+'px Heebo,Arial,sans-serif';
      if(ctx.measureText(txt).width<=LOGO_S+90) break;
    }
    const tw=Math.min(LOGO_S+90, ctx.measureText(txt).width);
    drawDarkPlate(ctx, cx, nameY-size*0.32, tw+30, size+20, 16);
    ctx.fillStyle='#FFFFFF';
    ctx.textAlign='center'; ctx.direction='rtl'; ctx.textBaseline='alphabetic';
    ctx.fillText(txt, cx, nameY);
  };
  plateName(rightCx, homeDisp);
  plateName(leftCx, awayDisp);

  if(g.startTime){
    const dt=new Date(g.startTime);
    const wd=dt.toLocaleDateString('he-IL',{weekday:'long',timeZone:TZ});
    const dayN=dt.toLocaleDateString('he-IL',{day:'numeric',timeZone:TZ});
    const mon=dt.toLocaleDateString('he-IL',{month:'long',timeZone:TZ});
    const dateLine=wd+', '+dayN+' ב'+mon;
    ctx.font='700 22px Heebo,Arial,sans-serif';
    ctx.direction='rtl';
    const dw=ctx.measureText(dateLine).width;
    const icon=24;
    const pack=dw+icon+14;
    const ph=38;
    const dx=W/2-pack/2;
    drawDarkPlate(ctx, W/2, dateY, pack+28, ph, 19);
    drawCalIcon(ctx, dx, dateY-ph/2+4, icon);
    ctx.fillStyle='#F4F6F8';
    ctx.textAlign='right'; ctx.textBaseline='alphabetic';
    ctx.fillText(dateLine, dx+pack, dateY+8);
    ctx.textAlign='center';
  }

  const tvIm=pic(tvKey);
  if(canDraw(tvIm)){
    const iw=tvIm.width||tvIm.naturalWidth||1, ih=tvIm.height||tvIm.naturalHeight||1;
    let tw=240, th=tw*ih/iw;
    if(th>48){ th=48; tw=th*iw/ih; }
    ctx.save();
    ctx.shadowColor='rgba(0,0,0,.65)'; ctx.shadowBlur=12; ctx.shadowOffsetY=3;
    ctx.drawImage(tvIm, W/2-tw/2, tvY-th/2, tw, th);
    ctx.restore();
  }

  const GAP=18;
  let y=HERO+20;
  const panel=(yy, hh)=>{
    ctx.fillStyle='#151C28';
    roundRect(ctx, PAD, yy, W-PAD*2, hh, 28); ctx.fill();
    ctx.strokeStyle='rgba(255,255,255,.05)'; ctx.lineWidth=1.2;
    roundRect(ctx, PAD, yy, W-PAD*2, hh, 28); ctx.stroke();
  };
  const titleAt=(txt, yy, info)=>{
    ctx.font='800 28px Heebo,Arial,sans-serif';
    ctx.fillStyle='#F4F6F8';
    ctx.textAlign='center'; ctx.direction='rtl';
    const tw=ctx.measureText(txt).width;
    ctx.fillText(txt, W/2+(info?8:0), yy);
    if(info) drawInfoI(ctx, W/2-tw/2-16, yy-10, 11);
    drawGoldRules(ctx, W/2, yy-10, tw+(info?28:0), 72);
  };

  if(sc || doneMeets.length){
    const list=sc?[{kind:'leg'}]:doneMeets;
    const recH=(!sc && rec.w+rec.d+rec.l)?44:0;
    const HH=80+list.length*68+recH;
    panel(y, HH);
    titleAt(sc?'משחק ראשון':'מפגשים אחרונים', y+46);
    list.forEach((m,i)=>{
      const yy=y+92+i*68;
      if(i){
        ctx.strokeStyle='rgba(255,255,255,.06)'; ctx.lineWidth=1;
        ctx.beginPath(); ctx.moveTo(PAD+36, yy-22); ctx.lineTo(W-PAD-36, yy-22); ctx.stroke();
      }
      if(m.kind==='leg'){
        ctx.save(); ctx.direction='ltr'; ctx.textAlign='center'; ctx.textBaseline='middle';
        ctx.fillStyle='#FFFFFF';
        ctx.font='800 44px Heebo,Arial,sans-serif';
        ctx.fillText(sc.away+'  -  '+sc.home, W/2, yy);
        ctx.restore();
        return;
      }
      const hh=m.homeCompetitor||{}, aa=m.awayCompetitor||{};
      drawCircleLogo(ctx, PAD+70, yy, 27, pic('t'+aa.id), aa.name);
      drawCircleLogo(ctx, W-PAD-70, yy, 27, pic('t'+hh.id), hh.name);
      ctx.save(); ctx.direction='ltr'; ctx.textAlign='center'; ctx.textBaseline='middle';
      ctx.fillStyle='#FFFFFF';
      ctx.font='800 42px Heebo,Arial,sans-serif';
      ctx.fillText((aa.score??'-')+'  -  '+(hh.score??'-'), W/2, yy);
      ctx.restore();
    });
    if(recH){
      ctx.fillStyle='#A7B2C2';
      ctx.textAlign='center'; ctx.direction='rtl';
      ctx.font='700 21px Heebo,Arial,sans-serif';
      const recLine=shortName(g.home.name,12)+': '+rec.w+' ניצחונות  |  '+rec.d+' תוצאות תיקו  |  '+shortName(g.away.name,12)+': '+rec.l+' ניצחונות';
      fillFit(ctx, recLine, W/2, y+HH-16, W-PAD*2-48, '700', 21, 14);
    }
    y+=HH+GAP;
  }
  if(pulseH.n||pulseA.n){
    const rows=(pulseH.n?1:0)+(pulseA.n?1:0);
    const rowH=104;
    const boxH=80+rows*rowH;
    panel(y, boxH);
    titleAt('תוצאות אחרונות', y+46);
    const drawPulse=(pulse, team, tid, yy)=>{
      drawCircleLogo(ctx, W-PAD-56, yy+34, 24, pic('t'+tid), team);
      ctx.fillStyle='#F4F6F8';
      ctx.textAlign='right'; ctx.direction='rtl'; ctx.textBaseline='middle';
      fillFit(ctx, shortName(team,14), W-PAD-88, yy+36, 200, '800', 24, 16);
      const seq=pulse.lines.slice(0,5);
      const nameReserve=220;
      const left=PAD+28;
      const right=W-PAD-nameReserve;
      const n=Math.max(1, seq.length);
      const gap=12;
      const chipW=Math.max(68, Math.min(128, (right-left-(n-1)*gap)/n));
      const ch=50;
      seq.forEach((l,i)=>{
        const bx=left+(n-1-i)*(chipW+gap);
        ctx.fillStyle=l.cls==='w'?'#22C55E':l.cls==='l'?'#E11D2E':'#64748B';
        roundRect(ctx, bx, yy+8, chipW, ch, 15); ctx.fill();
        ctx.fillStyle='#FFFFFF';
        ctx.font='800 22px Heebo,Arial,sans-serif';
        ctx.textAlign='center'; ctx.direction='ltr'; ctx.textBaseline='middle';
        ctx.fillText(String(l.txt||'').replace(/–/g,'-'), bx+chipW/2, yy+8+ch/2);
        ctx.fillStyle='#8B97A8';
        ctx.font='700 15px Heebo,Arial,sans-serif';
        ctx.direction='rtl';
        ctx.fillText(l.cls==='w'?'ניצחון':l.cls==='l'?'הפסד':'תיקו', bx+chipW/2, yy+8+ch+16);
      });
    };
    let fy=y+66;
    if(pulseH.n){ drawPulse(pulseH, g.home.name, g.home.id, fy); fy+=rowH; }
    if(pulseA.n){ drawPulse(pulseA, g.away.name, g.away.id, fy); }
    y+=boxH+GAP;
  }
  if(odds.length){
    const boxH=214;
    panel(y, boxH);
    titleAt('יחסי הימורים', y+46, true);
    const gap=14, cw=(W-PAD*2-48-gap*2)/3;
    const oddsX=PAD+24;
    const oy=y+72;
    const oddsView=odds.length>=3?[odds[2], odds[1], odds[0]]:odds;
    const sides=['away','draw','home'];
    oddsView.forEach((o,i)=>{
      const logo=i===0?pic('t'+g.away.id):i===2?pic('t'+g.home.id):null;
      const lab=i===1?'תיקו':shortName(o.n,12);
      drawOddsFlat(ctx, oddsX+i*(cw+gap), oy, cw, 118, lab, o.v, logo, sides[i]||'draw');
    });
    y+=boxH+GAP;
  }
  if(votes.length){
    const rowH=58;
    const boxH=118+votes.length*rowH+10;
    panel(y, boxH);
    const vt='מי תנצח?';
    titleAt(vt, y+46);
    if(voteTotal){
      ctx.fillStyle='#8B97A8';
      ctx.font='700 18px Heebo,Arial,sans-serif';
      ctx.textAlign='center'; ctx.direction='rtl';
      ctx.fillText(Number(voteTotal).toLocaleString('he-IL')+' הצבעות', W/2, y+70);
    }
    const cols=['#C4FF2A','#8B97A8','#93B5FF'];
    votes.forEach((v,i)=>{
      const yy=y+102+i*rowH;
      ctx.fillStyle='#F4F6F8';
      ctx.font='800 22px Heebo,Arial,sans-serif';
      ctx.textAlign='right'; ctx.direction='rtl'; ctx.textBaseline='middle';
      fillFit(ctx, v.n||'', W-PAD-36, yy+8, 340, '800', 22, 16);
      ctx.fillStyle='#C4FF2A';
      ctx.font='800 26px Heebo,Arial,sans-serif';
      ctx.textAlign='left'; ctx.direction='ltr';
      ctx.fillText((v.p||0)+'%', PAD+36, yy+8);
      const bx=PAD+36, by=yy+22, bw=W-PAD*2-72, bh=12;
      ctx.fillStyle='rgba(244,246,248,.08)';
      roundRect(ctx, bx, by, bw, bh, 6); ctx.fill();
      const pw=Math.max(4, bw*Math.min(1, (v.p||0)/100));
      ctx.fillStyle=cols[i]||'#C4FF2A';
      roundRect(ctx, bx, by, pw, bh, 6); ctx.fill();
    });
    y+=boxH+GAP;
  }

  ctx.fillStyle='#C4FF2A';
  ctx.font='800 32px Heebo,Arial,sans-serif';
  ctx.textAlign='center';
  ctx.direction='ltr';
  ctx.shadowColor='rgba(196,255,42,.28)'; ctx.shadowBlur=10;
  ctx.fillText('sportbblive.com', W/2, y+46);
  ctx.shadowBlur=0;
  const used=Math.min(H, Math.max(y+80, 1580));
  const out=document.createElement('canvas');
  out.width=W; out.height=used;
  const ox=out.getContext('2d');
  ox.save();
  roundRect(ox, 0, 0, W, used, 36); ox.clip();
  ox.drawImage(c, 0, 0);
  ox.restore();
  return await canvasPng(out);
  }catch(e){ console.warn('overview card', e); return null; }
}

async function shareStats(){
  if(shareBusy) return;
  const g=(lastDetail&&lastDetail.g)||gamesById.get(String(openingId||''));
  if(!g) return;
  shareBusy=true;
  const btn=document.querySelector('.js-tab-share[data-share="stats"]');
  const old=(btn&&btn.querySelector('span:last-child')&&btn.querySelector('span:last-child').textContent)|| (btn&&btn.textContent)||'שיתוף נתונים';
  if(btn){ btn.disabled=true; const lab=btn.querySelector('span:not(.tab-share-3d)'); if(lab) lab.textContent='מכין…'; }
  try{
    if(!lastDetail||String(lastDetail.g&&lastDetail.g.id)!==String(g.id)||!lastDetail.game){
      await Promise.race([buildMatchDetail(g), new Promise(r=>setTimeout(r,5000))]);
    }
    try{ await hydrateReturnLegs([g]); }catch(e){}
    const game=(lastDetail&&String(lastDetail.g&&lastDetail.g.id)===String(g.id)&&lastDetail.game)||null;
    const blob=await buildStatsShareCard(g, game);
    if(!blob) throw new Error('no-blob');
    let file;
    try{ file=new File([blob],'sportbb-stats-'+g.id+'.jpg',{type:blob.type||'image/jpeg'}); }catch(e){ file=blob; }
    showSharePreview(blob, file, (g.home.name||'')+' נגד '+(g.away.name||''));
  }catch(e){
    console.warn('share stats', e);
    if(btn){ const lab=btn.querySelector('span:not(.tab-share-3d)'); if(lab) lab.textContent='שגיאה'; setTimeout(()=>{ if(lab) lab.textContent=old; },1600); }
  }finally{
    shareBusy=false;
    if(btn){ btn.disabled=false; const lab=btn.querySelector('span:not(.tab-share-3d)'); if(lab&&lab.textContent==='מכין…') lab.textContent=old; }
  }
}
window.shareStats=shareStats;
function collectLiveStatRows(g, game){
  if(!g||!game) return [];
  const hBag=teamStatBag(game.homeCompetitor);
  const aBag=teamStatBag(game.awayCompetitor);
  const shots=(game.chartEvents&&game.chartEvents.events)||[];
  const evs=game.events||[];
  const cards=(side,re)=>evs.filter(e=>{
    const n=((e.eventType&&e.eventType.name)||'')+((e.eventType&&e.eventType.subTypeName)||'');
    const isH=String(e.competitorId)===String(g.home.id);
    return re.test(n) && (side==='h'?isH:!isH);
  }).length;
  const model=matchStatModel(g, game, teamStatModelArgs(hBag,aBag,shots,cards));
  return model?model.rows.map(r=>({label:r.label,h:r.h,a:r.a,dec:r.dec})):[];
}
function collectPreStatRows(g, tableRows){
  const rows=tableRows||[];
  const hr=rows.find(r=>String(r.id)===String(g.home.id));
  const ar=rows.find(r=>String(r.id)===String(g.away.id));
  if(!hr&&!ar) return [];
  const gd=r=>r==null?null:((r.gf-r.ga)>0?'+':'')+(r.gf-r.ga);
  const gpg=r=>r&&r.played?+(r.gf/r.played).toFixed(2):null;
  const gap=r=>r&&r.played?+(r.ga/r.played).toFixed(2):null;
  const ppg=r=>r&&r.played?+(r.points/r.played).toFixed(2):null;
  return [
    {label:'מקום בטבלה', h:hr&&hr.pos, a:ar&&ar.pos, invert:true},
    {label:'נקודות', h:hr&&hr.points, a:ar&&ar.points},
    {label:'משחקים', h:hr&&hr.played, a:ar&&ar.played},
    {label:'ניצחונות', h:hr&&hr.won, a:ar&&ar.won},
    {label:'תיקו', h:hr&&hr.drawn, a:ar&&ar.drawn},
    {label:'הפסדים', h:hr&&hr.lost, a:ar&&ar.lost, invert:true},
    {label:'שערי זכות', h:hr&&hr.gf, a:ar&&ar.gf},
    {label:'שערי חובה', h:hr&&hr.ga, a:ar&&ar.ga, invert:true},
    {label:'הפרש שערים', h:hr?gd(hr):null, a:ar?gd(ar):null},
    {label:'שערים למשחק', h:gpg(hr), a:gpg(ar), dec:2},
    {label:'ספיגה למשחק', h:gap(hr), a:gap(ar), dec:2, invert:true},
    {label:'נקודות למשחק', h:ppg(hr), a:ppg(ar), dec:2}
  ];
}
async function buildStatsShareCard(g, game){
  try{
  try{ await Promise.race([document.fonts&&document.fonts.ready, new Promise(r=>setTimeout(r,200))]); }catch(e){}
  const venueName=g.venue||(game&&game.venue&&game.venue.name)||(game&&game.venueName)||'';
  const localStad=stadiumLocalFile(venueName);
  const jobs=[
    g.home&&g.home.id?loadShareLogo(g.home.id).catch(()=>null):null,
    g.away&&g.away.id?loadShareLogo(g.away.id).catch(()=>null):null,
    loadShareImg('stadhero','/share/stadium-hero.jpg').catch(()=>null),
    loadShareImg('bbicon','/share/bb-logo.png?v=14').catch(()=>null)
  ];
  if(localStad) jobs.push(loadShareImg('stadlocal', localStad+'?v=3').catch(()=>null));
  const tableP=(!g.started && g.competitionId)?fetchStandings(g.competitionId,false).catch(()=>null):Promise.resolve(null);
  try{ await Promise.race([Promise.allSettled(jobs.filter(Boolean)), new Promise(r=>setTimeout(r,1800))]); }catch(e){}
  const tableRows=await Promise.race([tableP, new Promise(r=>setTimeout(()=>r(null),3500))]);
  const pic=k=>shareLogoCache.get(k);
  let rows=collectLiveStatRows(g, game);
  let kind='live';
  if(!rows.length){
    rows=collectPreStatRows(g, tableRows);
    kind='pre';
  }
  const spicy=(spicyStatsLines(g, game)||[]).slice(0,3);
  const W=1080, PAD=44, HERO=320;
  const n=Math.max(rows.length, 1);
  const H=Math.max(1400, HERO+120+n*78+(spicy.length?spicy.length*56+40:0)+90);
  const c=document.createElement('canvas');
  c.width=W; c.height=H;
  const ctx=c.getContext('2d');
  ctx.fillStyle='#070B12'; ctx.fillRect(0,0,W,H);
  const stad=canDraw(pic('stadlocal'))?pic('stadlocal'):pic('stadhero');
  ctx.save();
  ctx.beginPath();
  ctx.rect(0,0,W,HERO);
  ctx.clip();
  if(!drawCover(ctx, stad, 0, 0, W, HERO, 0.5, 0.70)){
    ctx.fillStyle='#0b1a12'; ctx.fillRect(0,0,W,HERO);
  }
  ctx.fillStyle='rgba(7,11,18,.42)'; ctx.fillRect(0,0,W,HERO);
  const fade=ctx.createLinearGradient(0, HERO-90, 0, HERO);
  fade.addColorStop(0,'rgba(7,11,18,0)'); fade.addColorStop(1,'#070B12');
  ctx.fillStyle=fade; ctx.fillRect(0,HERO-90,W,90);
  ctx.restore();
  drawBbMark(ctx, W/2, 10, 240, 88);
  const LOGO=84;
  drawShareBadge(ctx, W-PAD-LOGO, 118, LOGO, pic('t'+g.home.id), g.home.name);
  drawShareBadge(ctx, PAD, 118, LOGO, pic('t'+g.away.id), g.away.name);
  ctx.fillStyle='#FFFFFF';
  ctx.font='800 22px Heebo,Arial,sans-serif';
  ctx.textAlign='center'; ctx.direction='rtl';
  ctx.shadowColor='rgba(0,0,0,.9)'; ctx.shadowBlur=8;
  fillFit(ctx, shortName(g.home.name,14), W-PAD-LOGO/2, 118+LOGO+26, 220, '800', 22, 16);
  fillFit(ctx, shortName(g.away.name,14), PAD+LOGO/2, 118+LOGO+26, 220, '800', 22, 16);
  ctx.font='800 48px Heebo,Arial,sans-serif';
  ctx.direction='ltr';
  ctx.fillText(g.started?((g.away.score??0)+' – '+(g.home.score??0)):(kickoffOf(g)||'VS'), W/2, 178);
  ctx.shadowBlur=0;
  ctx.font='800 28px Heebo,Arial,sans-serif';
  ctx.fillStyle='#F4F6F8';
  ctx.direction='rtl';
  ctx.textAlign='center';
  const ttl=kind==='live'?'סטטיסטיקה':'נתונים לפני המשחק';
  ctx.fillText(ttl, W/2, HERO+36);
  drawGoldRules(ctx, W/2, HERO+26, ctx.measureText(ttl).width, 64);
  let y=HERO+56;
  spicy.forEach(line=>{
    ctx.fillStyle='#151C28';
    roundRect(ctx, PAD, y, W-PAD*2, 48, 16); ctx.fill();
    ctx.fillStyle='#C4FF2A';
    ctx.font='700 20px Heebo,Arial,sans-serif';
    ctx.textAlign='center'; ctx.direction='rtl';
    fillFit(ctx, line, W/2, y+32, W-PAD*2-40, '700', 20, 14);
    y+=56;
  });
  y+=8;
  const fmt=(v,dec)=>{
    if(v==null||v==='') return '—';
    const n=+v;
    if(isNaN(n) && typeof v==='string') return v;
    return dec?Number(n).toFixed(dec):String(Math.round(n));
  };
  if(!rows.length){
    ctx.fillStyle='#151C28';
    roundRect(ctx, PAD, y, W-PAD*2, 88, 20); ctx.fill();
    ctx.fillStyle='#A7B2C2';
    ctx.font='700 22px Heebo,Arial,sans-serif';
    ctx.fillText('אין נתונים עדיין למשחק הזה', W/2, y+54);
    y+=110;
  }else{
    ctx.fillStyle='#151C28';
    const boxH=24+rows.length*72+16;
    roundRect(ctx, PAD, y, W-PAD*2, boxH, 28); ctx.fill();
    rows.forEach((r,i)=>{
      const yy=y+20+i*72;
      ctx.fillStyle='#8B97A8';
      ctx.font='700 18px Heebo,Arial,sans-serif';
      ctx.textAlign='center'; ctx.direction='rtl';
      ctx.fillText(r.label, W/2, yy+18);
      const hv=r.h, av=r.a;
      const hN=parseFloat(hv), aN=parseFloat(av);
      let hp=50, ap=50;
      if(!isNaN(hN)&&!isNaN(aN)){
        const tot=Math.abs(hN)+Math.abs(aN);
        if(tot){ hp=Math.abs(hN)/tot*100; ap=Math.abs(aN)/tot*100; }
        if(r.invert){ const t=hp; hp=ap; ap=t; }
      }
      const colW=92;
      const bx=PAD+28+colW, by=yy+40, bw=W-PAD*2-56-colW*2, bh=14;
      ctx.save();
      roundRect(ctx, bx, by, bw, bh, 7);
      ctx.clip();
      ctx.fillStyle='rgba(244,246,248,.08)';
      ctx.fillRect(bx, by, bw, bh);
      const aw=bw*ap/100, hw=bw*hp/100;
      ctx.fillStyle='#93B5FF';
      if(aw>0.5) ctx.fillRect(bx, by, aw, bh);
      ctx.fillStyle='#F5C518';
      if(hw>0.5) ctx.fillRect(bx+bw-hw, by, hw, bh);
      ctx.restore();
      ctx.fillStyle='#FFFFFF';
      ctx.font='800 26px Heebo,Arial,sans-serif';
      ctx.direction='ltr';
      ctx.textAlign='left';
      ctx.fillText(fmt(av,r.dec), PAD+36, yy+52);
      ctx.textAlign='right';
      ctx.fillText(fmt(hv,r.dec), W-PAD-36, yy+52);
    });
    y+=24+rows.length*72+16+18;
  }
  ctx.fillStyle='#C4FF2A';
  ctx.font='800 28px Heebo,Arial,sans-serif';
  ctx.textAlign='center'; ctx.direction='ltr';
  ctx.fillText('sportbblive.com', W/2, y+40);
  const used=Math.min(H, Math.max(y+70, 1200));
  const out=document.createElement('canvas');
  out.width=W; out.height=used;
  const ox=out.getContext('2d');
  ox.save();
  roundRect(ox, 0, 0, W, used, 36); ox.clip();
  ox.drawImage(c, 0, 0);
  ox.restore();
  return await canvasPng(out);
  }catch(e){ console.warn('stats card', e); return null; }
}
async function buildNotesCard(g, kicker, lines){
  try{ await Promise.race([document.fonts&&document.fonts.ready, new Promise(r=>setTimeout(r,200))]); }catch(e){}
  const jobs=[
    g.home&&g.home.id?loadShareLogo(g.home.id).catch(()=>null):null,
    g.away&&g.away.id?loadShareLogo(g.away.id).catch(()=>null):null,
    loadShareImg('stadhero','/share/stadium-hero.jpg').catch(()=>null),
    loadShareImg('bbicon','/share/bb-logo.png?v=14').catch(()=>null)
  ];
  try{ await Promise.race([Promise.allSettled(jobs.filter(Boolean)), new Promise(r=>setTimeout(r,900))]); }catch(e){}
  const W=1080, PAD=48, LOGO=80;
  const body=(lines&&lines.length?lines:['אין נתון חריג למשחק הזה']);
  const HERO=300;
  const H=Math.max(1200, HERO+120+body.length*110+90);
  const c=document.createElement('canvas');
  c.width=W; c.height=H;
  const ctx=c.getContext('2d');
  ctx.fillStyle='#07090D'; ctx.fillRect(0,0,W,H);
  const pic=k=>shareLogoCache.get(k);
  drawCover(ctx, pic('stadhero'), 0, 0, W, HERO, 0.5, 0.64);
  const fade=ctx.createLinearGradient(0, HERO-70, 0, HERO);
  fade.addColorStop(0,'rgba(7,9,13,0)'); fade.addColorStop(1,'#07090D');
  ctx.fillStyle=fade; ctx.fillRect(0,HERO-70,W,70);
  const bb=pic('bbicon');
  drawBbMark(ctx, W/2, 8, 260, 96);
  const st=matchStatusOf(g);
  if(st.kind!=='soon'){
    ctx.fillStyle=st.col;
    ctx.font='800 20px Heebo,Arial,sans-serif';
    ctx.textAlign='center'; ctx.direction='rtl';
    ctx.shadowColor='rgba(0,0,0,.85)'; ctx.shadowBlur=8;
    ctx.fillText(st.label, W/2, 128);
    ctx.shadowBlur=0;
  }
  drawShareBadge(ctx, W-PAD-LOGO, 112, LOGO, pic('t'+g.home.id), g.home.name);
  drawShareBadge(ctx, PAD, 112, LOGO, pic('t'+g.away.id), g.away.name);
  ctx.fillStyle='#FFFFFF';
  ctx.font='800 24px Heebo,Arial,sans-serif';
  ctx.shadowColor='rgba(0,0,0,.9)'; ctx.shadowBlur=8;
  ctx.fillText(g.home.name||'', W-PAD-LOGO/2, 112+LOGO+28);
  ctx.fillText(g.away.name||'', PAD+LOGO/2, 112+LOGO+28);
  ctx.font='800 48px Heebo,Arial,sans-serif';
  ctx.direction='ltr';
  ctx.fillText(g.started?((g.away.score??0)+' – '+(g.home.score??0)):(kickoffOf(g)||'VS'), W/2, 168);
  ctx.shadowBlur=0;
  ctx.fillStyle='#F5C518';
  ctx.font='800 22px Heebo,Arial,sans-serif';
  ctx.direction='rtl';
  ctx.fillText(kicker||'', W/2, HERO+28);
  let y=HERO+56;
  body.forEach(line=>{
    ctx.fillStyle='#151C26';
    roundRect(ctx, PAD, y, W-PAD*2, 88, 20); ctx.fill();
    ctx.fillStyle='#F4F6F8';
    ctx.font='800 24px Heebo,Arial,sans-serif';
    ctx.textAlign='center'; ctx.direction='rtl';
    ctx.fillText(line, W/2, y+54);
    y+=104;
  });
  ctx.fillStyle='#C4FF2A';
  ctx.font='800 24px Heebo,Arial,sans-serif';
  ctx.direction='ltr';
  ctx.fillText('sportbblive.com', W/2, y+40);
  const used=Math.min(H, y+70);
  if(used<H-4){
    const c2=document.createElement('canvas');
    c2.width=W; c2.height=used;
    c2.getContext('2d').drawImage(c,0,0);
    return await canvasPng(c2);
  }
  return await canvasPng(c);
}
async function simpleMatchCard(g, homeL, awayL){
  const W=1080, H=1600, PAD=48;
  const c=document.createElement('canvas');
  c.width=W; c.height=H;
  const ctx=c.getContext('2d');
  if(!ctx) return null;
  ctx.fillStyle='#07090D'; ctx.fillRect(0,0,W,H);
  ctx.direction='rtl'; ctx.textAlign='right'; ctx.textBaseline='alphabetic';
  ctx.fillStyle='#C4FF2A';
  ctx.font='800 40px Heebo,Arial,sans-serif';
  ctx.fillText('ספורט BB', W-PAD, 64);
  ctx.fillStyle='#9AA6B4';
  ctx.font='700 22px Heebo,Arial,sans-serif';
  ctx.fillText(g.competition||'', W-PAD, 100);
  ctx.textAlign='center';
  ctx.fillStyle='#F4F6F8';
  ctx.font='800 36px Heebo,Arial,sans-serif';
  ctx.fillText((g.home&&g.home.name||'')+'', W/2, 170);
  ctx.fillStyle='#C4FF2A';
  ctx.font='800 28px Heebo,Arial,sans-serif';
  const mid=g.started?((g.away.score??0)+' – '+(g.home.score??0)):(kickoffOf(g)||'VS');
  ctx.fillText(mid, W/2, 220);
  ctx.fillStyle='#F4F6F8';
  ctx.font='800 36px Heebo,Arial,sans-serif';
  ctx.fillText((g.away&&g.away.name||'')+'', W/2, 270);
  ctx.fillStyle='#9AA6B4';
  ctx.font='700 20px Heebo,Arial,sans-serif';
  const bits=[g.venue, g.tv];
  if(g.startTime) bits.unshift(new Date(g.startTime).toLocaleString('he-IL',{weekday:'long',day:'numeric',month:'long',hour:'2-digit',minute:'2-digit',timeZone:TZ}));
  ctx.fillText(bits.filter(Boolean).join(' · '), W/2, 320);
  const homeP=(homeL&&homeL.players||[]).slice(0,11);
  const awayP=(awayL&&awayL.players||[]).slice(0,11);
  const colW=(W-PAD*2-24)/2;
  function col(players, x, title, color){
    ctx.fillStyle=color;
    ctx.font='800 22px Heebo,Arial,sans-serif';
    ctx.textAlign='center';
    ctx.fillText(title, x+colW/2, 380);
    players.forEach((p,i)=>{
      const y=420+i*48;
      ctx.fillStyle='#141C27';
      roundRect(ctx,x,y,colW,42,12); ctx.fill();
      ctx.fillStyle='#F4F6F8';
      ctx.font='800 22px Heebo,Arial,sans-serif';
      ctx.textAlign='right'; ctx.direction='rtl';
      const nm=(p.num!=null&&p.num!==''?p.num+'  ':'')+shortPlayerName(p.name||'');
      ctx.fillText(nm, x+colW-16, y+28);
    });
  }
  col(homeP, PAD+colW+24, shortName(g.home&&g.home.name||'',14), '#F5C518');
  col(awayP, PAD, shortName(g.away&&g.away.name||'',14), '#93B5FF');
  ctx.fillStyle='#9AA6B4';
  ctx.font='700 18px Heebo,Arial,sans-serif';
  ctx.textAlign='right';
  ctx.fillText('sportbblive.com', W-PAD, H-36);
  return await canvasPng(c);
}
async function buildLineupCard(g, homeL, awayL, noImgs){
  try{
  try{ await Promise.race([document.fonts&&document.fonts.ready, new Promise(r=>setTimeout(r,250))]); }catch(e){}
  const homeP=(homeL&&homeL.players||[]).slice(0,11);
  const awayP=(awayL&&awayL.players||[]).slice(0,11);
  const tv=(tvsOf(g).find(t=>tvAssetOf(t.id,t.name))||tvsOf(g)[0])||null;
  const photoUrl=id=>{
    const a=athletePhotoAlts(id);
    return (a[2]||a[0]||athletePhoto(id)||'').replace('w_120','w_200').replace('w_76','w_200');
  };
  const jobs=[
    g.home&&g.home.id?loadShareLogo(g.home.id).catch(()=>null):null,
    g.away&&g.away.id?loadShareLogo(g.away.id).catch(()=>null):null,
    (tv&&(tv.id||tv.name))?loadShareImg('tv'+(tv.id||tv.name), tvAssetOf(tv.id,tv.name)).catch(()=>null):null,
    loadShareImg('stadhero','/share/stadium-hero.jpg').catch(()=>null),
    loadShareImg('bbicon','/share/bb-logo.png?v=14').catch(()=>null)
  ];
  const homeC=homeL&&homeL.coach, awayC=awayL&&awayL.coach;
  if(homeC&&homeC.id) jobs.push(loadShareImg('p'+homeC.id, photoUrl(homeC.id)).catch(()=>null));
  if(awayC&&awayC.id) jobs.push(loadShareImg('p'+awayC.id, photoUrl(awayC.id)).catch(()=>null));
  if(!noImgs){
    [...homeP,...awayP].filter(p=>p&&p.id).forEach(p=>jobs.push(loadShareImg('p'+p.id, photoUrl(p.id)).catch(()=>null)));
  }
  try{ await Promise.race([Promise.allSettled(jobs.filter(Boolean)), new Promise(r=>setTimeout(r, noImgs?800:3800))]); }catch(e){}
  const W=1080, H=1920, PAD=40;
  const c=document.createElement('canvas');
  c.width=W; c.height=H;
  const ctx=c.getContext('2d');
  ctx.imageSmoothingEnabled=true;
  ctx.imageSmoothingQuality='high';
  ctx.fillStyle='#07090D'; ctx.fillRect(0,0,W,H);
  const pic=k=>shareLogoCache.get(k);
  drawCover(ctx, pic('stadhero'), 0, 0, W, 220, 0.5, 0.64);
  const lfade=ctx.createLinearGradient(0, 160, 0, 240);
  lfade.addColorStop(0,'rgba(7,9,13,0)'); lfade.addColorStop(1,'#07090D');
  ctx.fillStyle=lfade; ctx.fillRect(0,160,W,80);
  const bbMaxW=168, bbMaxH=62, bbTop=12;
  const bbIm=pic('bbicon');
  let bbW=bbMaxW, bbH=bbMaxH;
  if(canDraw(bbIm)){
    const iw=bbIm.width||bbIm.naturalWidth||1, ih=bbIm.height||bbIm.naturalHeight||1;
    bbH=bbW*ih/iw;
    if(bbH>bbMaxH){ bbH=bbMaxH; bbW=bbH*iw/ih; }
  }
  drawBbMark(ctx, W-PAD-bbW/2, bbTop, bbMaxW, bbMaxH);
  ctx.save();
  ctx.fillStyle='#C4FF2A';
  ctx.font='800 28px Heebo,Arial,sans-serif';
  ctx.textAlign='left';
  ctx.direction='ltr';
  ctx.textBaseline='middle';
  ctx.fillText('sportbblive.com', isUclComp(g.competitionId)?PAD+62:PAD, bbTop+bbH/2);
  ctx.restore();
  if(isUclComp(g.competitionId)) drawUclBadge(ctx, PAD, 18, 46);
  ctx.direction='rtl'; ctx.textAlign='right'; ctx.textBaseline='alphabetic';
  const roundTxt=g.roundNum?('מחזור '+g.roundNum):(g.roundName&&!/^מחזור\s*$/.test(String(g.roundName).trim())?g.roundName:'');
  ctx.fillStyle='#F4F6F8';
  ctx.font='800 18px Heebo,Arial,sans-serif';
  ctx.textAlign='center';
  ctx.fillText([g.competition, roundTxt].filter(Boolean).join('  ·  '), W/2, 86);

  const LOGO=64;
  const hx=W-PAD-LOGO, ax=PAD;
  drawShareBadge(ctx, hx, 96, LOGO, pic('t'+g.home.id), g.home.name);
  drawShareBadge(ctx, ax, 96, LOGO, pic('t'+g.away.id), g.away.name);
  ctx.fillStyle='#F4F6F8';
  ctx.font='800 24px Heebo,Arial,sans-serif';
  ctx.textAlign='right'; ctx.direction='rtl';
  drawFittedName(ctx, g.home.name, hx-12, 134, 260, 'right');
  ctx.textAlign='left'; ctx.direction='ltr';
  drawFittedName(ctx, g.away.name, ax+LOGO+12, 134, 260, 'left');

  ctx.textAlign='center'; ctx.direction='rtl';
  let headline='';
  if(g.started) headline=(g.away.score??0)+'  –  '+(g.home.score??0);
  else headline=kickoffOf(g)||'VS';
  ctx.fillStyle=g.isLive?'#FF8A7A':'#FFFFFF';
  ctx.font='800 40px Heebo,Arial,sans-serif';
  ctx.fillText(headline, W/2, 132);
  ctx.fillStyle=g.isLive?'#FF8A7A':'#C4FF2A';
  ctx.font='700 20px Heebo,Arial,sans-serif';
  if(g.isLive) ctx.fillText('● חי'+(g.gameTimeDisplay?'  '+g.gameTimeDisplay:''), W/2, 162);
  else if(g.isStopped||isStoppedGame(g)) ctx.fillText(g.statusText||'מושהה', W/2, 162);
  else if(g.isDone) ctx.fillText('סיום', W/2, 162);
  else if(g.startTime) ctx.fillText(new Date(g.startTime).toLocaleDateString('he-IL',{weekday:'long',day:'numeric',month:'long',timeZone:TZ}), W/2, 162);

  let y=186;
  const venue=g.venue||'';
  const cap=g.capacity||g.attendance;
  ctx.fillStyle='#F4F6F8';
  ctx.font='800 24px Heebo,Arial,sans-serif';
  ctx.textAlign='center'; ctx.direction='rtl';
  if(venue){ ctx.fillText(venue+(cap?'  ·  '+Number(cap).toLocaleString('he-IL'):''), W/2, y); y+=34; }
  if(g.referee){
    ctx.fillStyle='#E8EDF3';
    ctx.font='700 22px Heebo,Arial,sans-serif';
    ctx.fillText('שופט: '+g.referee, W/2, y); y+=34;
  }
  const sc=firstLegScores(g);
  if(sc){
    y+=6;
    ctx.fillStyle='#F5C518';
    ctx.font='800 20px Heebo,Arial,sans-serif';
    ctx.direction='rtl';
    ctx.fillText('משחק ראשון', W/2, y);
    y+=36;
    ctx.save();
    ctx.direction='ltr';
    ctx.textAlign='center';
    ctx.fillStyle='#FFFFFF';
    ctx.font='800 36px Heebo,Arial,sans-serif';
    ctx.fillText(String(sc.away)+'  –  '+String(sc.home), W/2, y);
    ctx.restore();
    y+=28;
    ctx.fillStyle='#C4FF2A';
    ctx.font='800 20px Heebo,Arial,sans-serif';
    ctx.textAlign='left'; ctx.direction='ltr';
    ctx.fillText(shortName(g.away.name,16), PAD+8, y);
    ctx.textAlign='right';
    ctx.fillText(shortName(g.home.name,16), W-PAD-8, y);
    ctx.textAlign='center'; ctx.direction='rtl';
    y+=28;
  }

  const tvIm=tv&&tv.id?pic('tv'+tv.id):null;
  if(canDraw(tvIm)){
    const th=28, tw=Math.min(140, th*(tvIm.width||140)/(tvIm.height||28)||140);
    try{ ctx.drawImage(tvIm, W/2-tw/2, y-6, tw, th); }catch(e){}
    y+=36;
  }else if(g.tv){
    ctx.fillStyle='#9AA6B4';
    ctx.font='700 18px Heebo,Arial,sans-serif';
    ctx.fillText(g.tv, W/2, y+8);
    y+=30;
  }

  const probable=!!((homeL&&homeL.probable)||(awayL&&awayL.probable)||(homeL&&homeL.fromSquad)||(awayL&&awayL.fromSquad));
  ctx.fillStyle=probable?'#F5C518':'#C4FF2A';
  ctx.font='800 22px Heebo,Arial,sans-serif';
  ctx.fillText(probable?'הרכב משוער':'הרכב רשמי', W/2, y+8);
  y+=36;
  ctx.fillStyle='#93B5FF';
  ctx.font='700 18px Heebo,Arial,sans-serif';
  ctx.textAlign='left';
  ctx.fillText((awayL&&awayL.formation?awayL.formation+'  ':'')+shortName(g.away.name,16), PAD, y);
  ctx.fillStyle='#F5C518';
  ctx.textAlign='right'; ctx.direction='rtl';
  ctx.fillText(shortName(g.home.name,16)+(homeL&&homeL.formation?'  '+homeL.formation:''), W-PAD, y);

  const pX=PAD, pY=y+16, pW=W-PAD*2, pH=H-pY-128;
  roundRect(ctx, pX, pY, pW, pH, 24);
  ctx.fillStyle='#123020'; ctx.fill();
  ctx.save();
  roundRect(ctx, pX, pY, pW, pH, 24); ctx.clip();
  ctx.strokeStyle='rgba(255,255,255,.5)';
  ctx.lineWidth=2;
  ctx.strokeRect(pX+10, pY+10, pW-20, pH-20);
  ctx.beginPath(); ctx.moveTo(pX+10, pY+pH/2); ctx.lineTo(pX+pW-10, pY+pH/2); ctx.stroke();
  ctx.beginPath(); ctx.arc(pX+pW/2, pY+pH/2, 52, 0, Math.PI*2); ctx.stroke();
  ctx.strokeRect(pX+pW*0.22, pY+10, pW*0.56, pH*0.15);
  ctx.strokeRect(pX+pW*0.34, pY+10, pW*0.32, pH*0.065);
  ctx.strokeRect(pX+pW*0.22, pY+pH-10-pH*0.15, pW*0.56, pH*0.15);
  ctx.strokeRect(pX+pW*0.34, pY+pH-10-pH*0.065, pW*0.32, pH*0.065);
  ctx.restore();

  const FACE=58;
  function drawPlayer(pt, accent){
    const x=pX+(pt.x/100)*pW;
    const y=pY+(pt.y/100)*pH;
    const im=(!noImgs && pt.p.id)?pic('p'+pt.p.id):null;
    ctx.save();
    ctx.beginPath(); ctx.arc(x, y-10, FACE/2, 0, Math.PI*2); ctx.closePath();
    ctx.fillStyle='#1A2433'; ctx.fill();
    ctx.restore();
    if(canDraw(im)){
      ctx.save();
      ctx.beginPath(); ctx.arc(x, y-10, FACE/2, 0, Math.PI*2); ctx.clip();
      try{ ctx.drawImage(im, x-FACE/2, y-10-FACE/2, FACE, FACE); }catch(e){}
      ctx.restore();
    }else{
      ctx.fillStyle=accent;
      ctx.font='800 16px Heebo,Arial,sans-serif';
      ctx.textAlign='center'; ctx.textBaseline='middle'; ctx.direction='rtl';
      const ini=(pt.p.name||'?').split(/\s+/).map(w=>w[0]||'').join('').slice(0,2);
      ctx.fillText(ini, x, y-10);
    }
    ctx.beginPath(); ctx.arc(x, y-10, FACE/2, 0, Math.PI*2);
    ctx.strokeStyle=accent; ctx.lineWidth=3; ctx.stroke();
    if(pt.p.num!=null && pt.p.num!==''){
      ctx.fillStyle='#0A0E14';
      ctx.beginPath(); ctx.arc(x+22, y+12, 12, 0, Math.PI*2); ctx.fill();
      ctx.fillStyle='#FFFFFF';
      ctx.font='800 13px Heebo,Arial,sans-serif';
      ctx.textAlign='center'; ctx.textBaseline='middle';
      ctx.fillText(String(pt.p.num), x+22, y+13);
    }
    ctx.fillStyle='#FFFFFF';
    ctx.font='800 16px Heebo,Arial,sans-serif';
    ctx.textAlign='center'; ctx.textBaseline='top'; ctx.direction='rtl';
    const nm=shortPlayerName(pt.p.name||'');
    ctx.fillText(nm, x, y+24);
  }
  if(awayP.length) layoutPitch(awayP,'away',awayL&&awayL.formation).forEach(pt=>drawPlayer(pt,'#93B5FF'));
  if(homeP.length) layoutPitch(homeP,'home',homeL&&homeL.formation).forEach(pt=>drawPlayer(pt,'#F5C518'));
  if(!homeP.length && !awayP.length){
    ctx.fillStyle='rgba(244,246,248,.8)';
    ctx.font='800 28px Heebo,Arial,sans-serif';
    ctx.textAlign='center'; ctx.textBaseline='middle'; ctx.direction='rtl';
    ctx.fillText('אין הרכב עדיין', W/2, pY+pH/2);
  }

  ctx.fillStyle='#9AA6B4';
  ctx.font='700 16px Heebo,Arial,sans-serif';
  ctx.textAlign='center'; ctx.direction='rtl'; ctx.textBaseline='alphabetic';
  function drawCoach(cch, side){
    if(!cch||!cch.name) return;
    const FACE=52;
    const isHome=side==='home';
    const x=isHome?W-PAD-26-FACE/2:PAD+26+FACE/2;
    const y=H-70;
    const im=cch.id?pic('p'+cch.id):null;
    ctx.save();
    ctx.beginPath(); ctx.arc(x, y-18, FACE/2, 0, Math.PI*2); ctx.closePath();
    ctx.fillStyle='#1A2433'; ctx.fill();
    ctx.restore();
    if(canDraw(im)){
      ctx.save();
      ctx.beginPath(); ctx.arc(x, y-18, FACE/2, 0, Math.PI*2); ctx.clip();
      try{ ctx.drawImage(im, x-FACE/2, y-18-FACE/2, FACE, FACE); }catch(e){}
      ctx.restore();
    }else{
      ctx.fillStyle=isHome?'#F5C518':'#93B5FF';
      ctx.font='800 16px Heebo,Arial,sans-serif';
      ctx.textAlign='center'; ctx.textBaseline='middle'; ctx.direction='rtl';
      const ini=(cch.name||'?').split(/\s+/).map(w=>w[0]||'').join('').slice(0,2);
      ctx.fillText(ini, x, y-18);
    }
    ctx.beginPath(); ctx.arc(x, y-18, FACE/2, 0, Math.PI*2);
    ctx.strokeStyle=isHome?'#F5C518':'#93B5FF'; ctx.lineWidth=2.5; ctx.stroke();
    ctx.fillStyle='#F4F6F8';
    ctx.font='800 18px Heebo,Arial,sans-serif';
    ctx.textBaseline='middle'; ctx.direction='rtl';
    ctx.textAlign=isHome?'right':'left';
    const nx=isHome?x-FACE/2-12:x+FACE/2+12;
    ctx.fillText(cch.name, nx, y-26);
    ctx.fillStyle=isHome?'#F5C518':'#93B5FF';
    ctx.font='700 15px Heebo,Arial,sans-serif';
    ctx.fillText('מאמן · '+(isHome?shortName(g.home.name,14):shortName(g.away.name,14)), nx, y-4);
  }
  drawCoach(awayC,'away');
  drawCoach(homeC,'home');
  return await canvasPng(c);
  }catch(e){ console.warn('lineup card', e); return null; }
}

async function shareResultsDay(){
  const btn=document.getElementById('share-results');
  const games=resultsDayGames();
  if(!games.length){
    if(btn){ const t=btn.textContent; btn.textContent='אין משחקים'; setTimeout(()=>{btn.textContent=t},1600); }
    return;
  }
  if(btn){ btn.disabled=true; btn.textContent='מכין…'; }
  try{
    await Promise.race([
      hydrateGamesMeta(games).catch(()=>null),
      new Promise(r=>setTimeout(r,1200))
    ]);
    const blob=await buildResultsCard(games);
    if(!blob) throw new Error('no-blob');
    const [yy,mm,dd]=jerYmd(calDay).split('-');
    let file;
    try{ file=new File([blob],'sportbb-'+dd+'-'+mm+'-'+yy+'.png',{type:blob.type||'image/png'}); }
    catch(e){ file=blob; }
    const title='תוצאות '+new Date(+yy, +mm-1, +dd).toLocaleDateString('he-IL',{weekday:'long',day:'numeric',month:'long'});
    showSharePreview(blob, file, title);
  }catch(e){
    if(e&&e.name==='AbortError') return;
    console.warn('share', e);
    try{
      const lines=games.slice(0,12).map(g=>kickoffOf(g)+'  '+shortName(g.home.name,16)+' – '+shortName(g.away.name,16)+(g.tv?'  '+g.tv:''));
      if(navigator.share){
        await navigator.share({title:'ספורט BB', text:lines.join('\n')+'\nhttps://sportbblive.com/#results'});
        return;
      }
    }catch(e2){ if(e2&&e2.name==='AbortError') return; }
    if(btn){ btn.textContent='שגיאה'; setTimeout(()=>{btn.textContent='שיתוף'},1800); }
    return;
  }finally{
    if(btn){ btn.disabled=false; if(btn.textContent==='מכין…') btn.textContent='שיתוף'; }
  }
}
const calToggle=document.getElementById('cal-toggle');
const calPanel=document.getElementById('cal-panel');
let calView=null;
function currentJerMonth(){
  const [y,m]=jerYmd(0).split('-').map(Number);
  return {y,m};
}
function renderCal(){
  if(!calPanel||!calPanel.classList.contains('open')) return;
  if(!calView) calView=currentJerMonth();
  const {y,m}=calView;
  const first=new Date(y,m-1,1).getDay(); /* 0=Sun */
  const last=monthLastDay(y,m);
  const today=jerYmd(0);
  const selected=jerYmd(calDay);
  const matchDays=new Set((calGames||[]).filter(g=>g.startTime).map(g=>dayKey(g.startTime)));
  const title=new Date(y,m-1,1).toLocaleDateString('he-IL',{month:'long',year:'numeric'});
  let cells='';
  for(let i=0;i<first;i++) cells+='<span></span>';
  for(let d=1;d<=last;d++){
    const key=y+'-'+String(m).padStart(2,'0')+'-'+String(d).padStart(2,'0');
    const off=ymdOffset(y,m,d);
    const on=key===selected;
    const isToday=key===today;
    cells+='<button type="button" class="cal-cell'+(on?' on':'')+(isToday?' today':'')+'" data-off="'+off+'">'+d+(matchDays.has(key)?'<i class="dot"></i>':'')+'</button>';
  }
  calPanel.innerHTML='<div class="cal-nav">'+
    '<button type="button" id="cal-prev" aria-label="חודש קודם">›</button>'+
    '<h3>'+esc(title)+'</h3>'+
    '<button type="button" id="cal-next" aria-label="חודש הבא">‹</button>'+
    '</div>'+
    '<div class="cal-dows"><span>א</span><span>ב</span><span>ג</span><span>ד</span><span>ה</span><span>ו</span><span>ש</span></div>'+
    '<div class="cal-grid">'+cells+'</div>';
  const prev=document.getElementById('cal-prev');
  const next=document.getElementById('cal-next');
  if(prev) prev.onclick=()=>{ calView.m--; if(calView.m<1){calView.m=12;calView.y--;} loadCalMonth(); };
  if(next) next.onclick=()=>{ calView.m++; if(calView.m>12){calView.m=1;calView.y++;} loadCalMonth(); };
  calPanel.querySelectorAll('.cal-cell').forEach(b=>b.addEventListener('click',()=>{
    calDay=+b.dataset.off;
    renderDayStrip(); renderCal(); renderResults();
  }));
}
async function loadCalMonth(){
  renderCal();
  if(!calView)return;
  const from=ymdOffset(calView.y,calView.m,1);
  const to=ymdOffset(calView.y,calView.m,monthLastDay(calView.y,calView.m));
  const games=await fetchGamesRange(from,to);
  if(games&&games.length){
    const known=new Set((calGames||[]).map(g=>String(g.id)));
    calGames=(calGames||[]).concat(games.filter(g=>!known.has(String(g.id))));
  }
  for(let i=from;i<=to;i++) fetchedDays.add(i);
  renderCal();
  renderDayStrip();
}
if(calToggle&&calPanel){
  calToggle.addEventListener('click',()=>{
    const open=!calPanel.classList.contains('open');
    calPanel.classList.toggle('open',open);
    calPanel.hidden=!open;
    calToggle.classList.toggle('on',open);
    calToggle.setAttribute('aria-expanded',open?'true':'false');
    if(open){
      const [y,m]=jerYmd(calDay).split('-').map(Number);
      calView={y,m};
      loadCalMonth();
    }
  });
}
document.addEventListener('click',e=>{
  if(e.target.closest('#share-results')) { e.preventDefault(); shareResultsDay(); }
  const rg=e.target.closest('[data-rgroup]');
  if(rg){
    resultsGroup=rg.dataset.rgroup||'league';
    try{ localStorage.setItem(GROUP_KEY, resultsGroup); }catch(e){}
    paintResultsGroupChips();
    renderResults();
  }
  if(e.target.closest('#share-abroad')) { e.preventDefault(); shareAbroad(); }
  const sl=e.target.closest('.js-share-lineup, #share-lineup, .js-tab-share[data-share="lineup"]');
  if(sl){ e.preventDefault(); e.stopPropagation(); sbbRunShare(shareLineup(e)); return; }
  const ts=e.target.closest('.js-tab-share');
  if(ts){
    e.preventDefault(); e.stopPropagation();
    const kind=ts.getAttribute('data-share');
    if(kind==='stats') sbbRunShare(shareStats());
    else shareMatch(openingId);
  }
});

/* ===================================================
   דף נתונים — טבלאות חיות + גרף D3
   הליגות מתגלות אוטומטית מהמשחקים של השבוע
   =================================================== */
/* מלכי השערים — מנהלת הליגות (ליגת העל) או 365 */
const IPFL={iid:'573881b7181f46ae4c8b4567', api:'https://cdnapi.bamboo-cloud.com/api/football/', ligat:902, season:'26/27'};
let ipflCache=null;
async function ipflFetch(path, filter){
  const url=IPFL.api+path+'?format=json&iid='+IPFL.iid+'&disableDefaultFilter=true&filter='+encodeURIComponent(JSON.stringify(filter));
  return fetchJson(url, 30*60*1000);
}
/* The IPFL player endpoint ignores the id filter and returns the full player list.
   Share one download instead of requesting the same large list for every leader. */
let ipflPlayersCache=null, ipflPlayersInflight=null;
function ipflPlayers(){
  if(ipflPlayersCache && Date.now()-ipflPlayersCache.at<30*60*1000) return Promise.resolve(ipflPlayersCache.map);
  if(ipflPlayersInflight) return ipflPlayersInflight;
  ipflPlayersInflight=(async()=>{
    const url=IPFL.api+'player?format=json&iid='+IPFL.iid+'&disableDefaultFilter=true&filter='+encodeURIComponent(JSON.stringify({}));
    for(let attempt=0;attempt<2;attempt++){
      const ctrl=new AbortController();
      const timer=setTimeout(()=>ctrl.abort(),15000);
      try{
        const res=await fetch(url,{headers:{accept:'application/json'},signal:ctrl.signal});
        if(!res.ok) throw new Error('HTTP '+res.status);
        const d=await res.json();
        const data=d&&d.data;
        const vals=Array.isArray(data)?data:(data&&typeof data==='object'?Object.values(data):[]);
        if(!vals.length) throw new Error('empty player list');
        const map=new Map();
        vals.forEach(x=>{if(x&&x.id!=null)map.set(String(x.id),{
          name:x.hebrewName || ((x.firstName||'')+' '+(x.lastName||'')).trim() || x.name || '',
          team:x.teamId&&typeof x.teamId==='object'?(x.teamId.hebrewName||x.teamId.name||''):'',
          teamId:x.teamId&&typeof x.teamId==='object'?x.teamId.id:null
        })});
        ipflPlayersCache={at:Date.now(),map};
        return map;
      }catch(e){}
      finally{clearTimeout(timer)}
    }
    return ipflPlayersCache?ipflPlayersCache.map:new Map();
  })().finally(()=>{ipflPlayersInflight=null});
  return ipflPlayersInflight;
}
async function ipflPlayerName(id){
  let map={};
  try{map=JSON.parse(localStorage.getItem('sportbb_ipfl_p')||'{}')}catch{}
  if(map[id]&&map[id].name) return map[id];
  const players=await ipflPlayers();
  const out=players.get(String(id)) || {name:'',team:'',teamId:null};
  if(out.name){
    try{
      const latest=JSON.parse(localStorage.getItem('sportbb_ipfl_p')||'{}')||{};
      latest[id]=out;
      localStorage.setItem('sportbb_ipfl_p',JSON.stringify(latest));
    }catch{}
  }
  return out;
}
async function ipflLeaders(){
  if(ipflCache && Date.now()-ipflCache.at<30*60*1000) return ipflCache.data;
  const d=await ipflFetch('stats', {tournamentId:IPFL.ligat, seasonName:IPFL.season, round:0});
  const vals=Object.values((d&&d.data)||{}).filter(v=>v&&Number(v.playerId)>0);
  const take=(field,n)=>vals.filter(v=>(v[field]||0)>0).sort((a,b)=>(b[field]||0)-(a[field]||0)).slice(0,n);
  async function enrich(list, field){
    return Promise.all(list.map(async v=>{
      const p=await ipflPlayerName(v.playerId);
      return {id:v.playerId, name:p.name||'שחקן', team:p.team, n:v[field], resolved:!!p.name};
    }));
  }
  const data={
    goals: await enrich(take('Goal',8),'Goal'),
    assists: await enrich(take('Assist',8),'Assist'),
    yellow: await enrich(take('YellowCard',8),'YellowCard')
  };
  const complete=[...data.goals,...data.assists,...data.yellow].every(p=>p.resolved);
  ipflCache={at:Date.now()-(complete?0:29*60*1000), data};
  return data;
}
function ipflLeadersHtml(data){
  if(!data) return '';
  const col=(title, rows)=> !rows.length?'':
    '<div class="pos-title" style="padding-inline:18px">'+title+'</div>'+
    '<section class="glass league-group">'+
    rows.map((p,i)=>'<div class="champ-row" style="grid-template-columns:34px 1fr auto">'+
      '<span class="cy" style="text-align:center">'+(i+1)+'</span>'+
      '<span class="cn">'+esc(p.name)+(p.team?'<span class="cnt">'+esc(p.team)+'</span>':'')+'</span>'+
      '<span class="ca" style="padding-inline:12px">'+p.n+'</span></div>'
    ).join('')+'</section>';
  return '<div class="ipfl-stats">'+
    col('מלכי השערים · מנהלת הליגות', data.goals)+
    col('בישולים', data.assists)+
    col('כרטיסים צהובים', data.yellow)+
    '</div>';
}
function kingsBlock(title, rows){
  if(!rows||!rows.length) return '';
  return '<section class="board kings"><div class="board-top"><div class="board-name"><b>'+esc(title)+'</b><small>העונה הנוכחית</small></div></div>'+
    rows.map((p,i)=>{
      const pos=i+1;
      return '<button type="button" class="king-row'+(pos<=3?' rank'+pos:'')+' player-open" data-aid="'+(p.id||'')+'" data-aname="'+esc(p.name)+'">'+
        '<span class="br-pos">'+pos+'</span>'+
        playerImg(p.id,p.name,40)+
        '<span class="king-who"><b>'+esc(p.name)+'</b>'+(p.team?'<small>'+esc(p.team)+'</small>':'')+'</span>'+
        '<b class="br-pts">'+esc(String(p.val))+'</b></button>';
    }).join('')+'</section>';
}
async function loadTopScorers(compId){
  const box=document.getElementById('scorers-box');
  if(!box||!compId) return;
  box.innerHTML='';
  const gen=sbbStatsGen;
  const data=await fetchJson(API_BASE+'/stats/?'+COMMON+'&competitions='+compId, 10*60*1000);
  if(gen!==sbbStatsGen) return;
  let groups=(data&&data.stats&&data.stats.athletesStats)||[];
  if(!Array.isArray(groups)&&groups&&Array.isArray(groups.tables)) groups=groups.tables;  // 365 changed athletesStats from array to {tables:[...]}
  if(!Array.isArray(groups)||!groups.length) return;
  const comps=new Map(((data&&data.competitors)||[]).map(c=>[Number(c.id), c.name]));
  const pack=name=>{
    const g=groups.find(x=>x&&x.name===name);
    return ((g&&g.rows)||[]).slice(0,10).map(r=>{
      const e=r.entity||{};
      const val=r.stats&&r.stats[0]&&r.stats[0].value;
      if(val==null||val==='') return null;
      return {id:e.id, name:e.name||'?', team:comps.get(Number(e.competitorId))||'', val};
    }).filter(Boolean);
  };
  const html=kingsBlock('מלכי השערים', pack('שערים'))+kingsBlock('מלכי הבישולים', pack('בישולים'));
  if(html) box.innerHTML=html;
}
function chipHtml(id,name,active){
  return '<button class="chip'+(active?' on':'')+'" data-id="'+id+'">'+leagueLogoImg(id)+'<span>'+esc(name)+'</span></button>';
}
function sbbStatsShell(id,inner){
  return '<section class="board has-pick is-empty"><div class="board-top">'+sbbLeaguePickHtml(Number(id),'')+'</div></section>'+inner;
}
async function loadStats(selectedId){
  const box=document.getElementById('standings-box');
  if(!selectedId) selectedId=42;
  selectedId=Number(selectedId);
  const gen=++sbbStatsGen;
  sbbStatsId=selectedId; sbbStatsFailed=false;
  const meta=LEAGUES[selectedId]||{name:'ליגה',flag:'🏆',group:''};
  const sc=document.getElementById('scorers-box');
  if(sc) sc.innerHTML='';
  box.innerHTML=sbbStatsShell(selectedId,kickLoader());
  let rows=null;
  sbbCheckTables();
  try{ rows=await fetchStandings(selectedId,false); }catch(e){ sbbTableFailed.add(selectedId); }
  if(gen!==sbbStatsGen) return;
  if(!sbbTableFailed.has(selectedId)) sbbMarkTable(selectedId,!!(rows&&rows.length));
  if(!rows||!rows.length){
    sbbStatsFailed=sbbTableFailed.has(selectedId);
    box.innerHTML=sbbStatsShell(selectedId, sbbStatsFailed?sbbErrHtml('לא הצלחנו לטעון את הטבלה','stats',selectedId):'<div class="glass state-msg">אין טבלה למפעל הזה</div>');
    return;
  }
  box.innerHTML=standingsBoardHtml(rows,{cid:selectedId,meta,mode:tableMode()});
  loadTopScorers(selectedId, meta.name);
}

/* ===================================================
   כותרות מרכזיות — RSS דרך rss2json (עוקף CORS)
   =================================================== */
const NEWS_FEEDS=[
  {name:'מנהלת הליגות',url:'https://www.football.co.il/feed/'},
  {name:'וואלה ספורט',url:'https://rss.walla.co.il/feed/156'},
  {name:'ynet ספורט',url:'https://www.ynet.co.il/Integration/StoryRss3.xml'},
  {name:'מעריב ספורט',url:'https://www.maariv.co.il/Rss/RssFeedsSport'},
  {name:'ספורט 5',url:'https://www.sport5.co.il/RSS.aspx?folderId=4400'},
  {name:'הארץ ספורט',url:'https://www.haaretz.co.il/sport/rss'},
  {name:'ישראל היום',url:'https://www.israelhayom.co.il/rss.xml'},
  {name:'Sky Sports',url:'https://www.skysports.com/rss/11095'},
  {name:'Guardian',url:'https://www.theguardian.com/football/rss'},
];
function timeAgo(d){
  if(!d)return'';
  const m=Math.round((Date.now()-d.getTime())/60000);
  if(m<1)return'עכשיו';if(m<60)return'לפני '+m+' דק׳';
  const h=Math.round(m/60);if(h<24)return'לפני '+h+' שע׳';
  return'לפני '+Math.round(h/24)+' ימים';
}
function decodeEntities(s){
  const d=document.createElement('textarea');
  d.innerHTML=String(s||'');
  return d.value.replace(/\s+/g,' ').trim();
}
function isMostlyEnglish(t){
  const lat=(String(t).match(/[A-Za-z]/g)||[]).length;
  const heb=(String(t).match(/[\u0590-\u05FF]/g)||[]).length;
  return lat>=6 && lat>heb*2;
}
function looksHebrew(t){return ((String(t).match(/[\u0590-\u05FF]/g)||[]).length)>=8}
const HE_NEWS_SRC=new Set(['מנהלת הליגות','וואלה ספורט','ynet ספורט','מעריב ספורט','ספורט 5','הארץ ספורט','ישראל היום']);
const NOT_FOOTBALL=/\b(cricket|wicket|batsman|bowler|ashes|test match|rugby|six nations|formula\s*1|\bf1\b|motogp|grand prix|tennis|wimbledon|golf|pga|boxing|ufc|mma|nfl|nba|mlb|nhl|darts|snooker|nascar|cycling|tour de france|horse racing|netball|gaelic|hurling|\bafl\b|\bnrl\b|usyk|tyson fury|durham|derbyshire|nottinghamshire|yorkshire|lancashire)\b/i;
function isFootballItem(it){
  return !NOT_FOOTBALL.test((it.title||'')+' '+(it.link||''));
}
function translationOk(orig, he){
  if(!he || he===orig) return false;
  if(!looksHebrew(he)) return false;
  if(/מאמרים:|MYMEMORY|QUERY LENGTH|INVALID/i.test(he)) return false;
  if(/\b(enjoy|win|over|against|after|before|highlights?|paper|talk|defeat|beats?|claims?|derby)\b/i.test(he)) return false;
  const heb=(he.match(/[\u0590-\u05FF]/g)||[]).length;
  const lat=(he.match(/[A-Za-z]/g)||[]).length;
  if(heb<10) return false;
  if(lat>heb) return false;
  return true;
}
const TR_LS='sportbb_tr_v3';
function trGet(k){try{return (JSON.parse(localStorage.getItem(TR_LS)||'{}')[k])||''}catch{return ''}}
function trSet(k,v){
  try{
    const o=JSON.parse(localStorage.getItem(TR_LS)||'{}');
    o[k]=v;
    const ks=Object.keys(o);
    if(ks.length>220) ks.slice(0,ks.length-180).forEach(x=>delete o[x]);
    localStorage.setItem(TR_LS,JSON.stringify(o));
  }catch(e){}
}
async function gtxHebrew(q){
  const g='https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=he&dt=t&q='+encodeURIComponent(q);
  const urls=[g, 'https://corsproxy.io/?url='+encodeURIComponent(g)];
  for(const u of urls){
    const r=await fetch(u);
    if(!r.ok) continue;
    const j=await r.json();
    const t=(Array.isArray(j)&&j[0]||[]).map(x=>x&&x[0]).join('');
    if(t) return t;
  }
  return '';
}
async function translateOnce(title){
  const q=title.slice(0,220);
  const attempts=[
    ()=>gtxHebrew(q),
    async()=>{
      const r=await fetch('https://lingva.ml/api/v1/en/he/'+encodeURIComponent(q));
      const j=await r.json();
      return (j&&j.translation)||'';
    }
  ];
  for(const fn of attempts){
    try{
      const t=await fn();
      if(translationOk(title,t)) return t;
    }catch(e){}
  }
  return title;
}
const trWait=[];
let trBusy=0;
function toHebrew(title){
  title=decodeEntities(title);
  if(!isMostlyEnglish(title)) return Promise.resolve(title);
  const cached=trGet(title);
  if(cached) return Promise.resolve(cached);
  return new Promise(resolve=>{
    trWait.push({title,resolve});
    pumpTr();
  });
}
async function pumpTr(){
  if(trBusy>=2 || !trWait.length) return;
  const job=trWait.shift();
  trBusy++;
  let out=job.title;
  try{
    out=await translateOnce(job.title);
    if(out&&translationOk(job.title,out)) trSet(job.title,out);
    else out=job.title;
  }catch(e){}
  job.resolve(out);
  trBusy--;
  pumpTr();
}
async function rssItems(feed){
  const parseXml=xml=>{
    const doc=new DOMParser().parseFromString(xml,'text/xml');
    const out=[];
    doc.querySelectorAll('item').forEach((it,i)=>{
      if(i>=5)return;
      const title=(it.querySelector('title')||{}).textContent||'';
      const link=(it.querySelector('link')||{}).textContent||'#';
      const pub=(it.querySelector('pubDate')||{}).textContent;
      if(title.trim())out.push({src:feed.name,title:decodeEntities(title),link:link.trim(),date:pub?new Date(pub):null,img:imgOf(it)});
    });
    return out;
  };
  const imgOf=it=>{
    const enc=it.querySelector('enclosure');
    const media=it.querySelector('media\\:thumbnail, thumbnail, media\\:content');
    const url=(enc&&enc.getAttribute('url'))||(media&&(media.getAttribute('url')||media.getAttribute('href')))||'';
    if(/\.(jpe?g|png|webp|gif)(\?|$)/i.test(url)) return url;
    const desc=(it.querySelector('description')||{}).textContent||'';
    const m=desc.match(/<img[^>]+src=["']([^"']+)/i);
    return m?m[1]:'';
  };
  const timed=(url,ms)=>{
    const ctrl=new AbortController();
    const t=setTimeout(()=>ctrl.abort(),ms);
    return fetch(url,{signal:ctrl.signal}).finally(()=>clearTimeout(t));
  };
  try{
    const r=await timed('https://api.rss2json.com/v1/api.json?rss_url='+encodeURIComponent(feed.url)+'&_='+Math.floor(Date.now()/60000),4000);
    const j=await r.json();
    if(j&&j.status==='ok'&&Array.isArray(j.items)){
      return j.items.filter(it=>it.title).slice(0,6).map(it=>{
        let img=it.thumbnail||(it.enclosure&&(it.enclosure.link||it.enclosure.thumbnail))||'';
        if(!img && it.content){ const m=String(it.content).match(/<img[^>]+src=["']([^"']+)/i); if(m) img=m[1]; }
        img=String(img||'').replace(/^http:/,'https:');
        if(/1x1|pixel|placeholder|logo|sprite/i.test(img)) img='';
        return {src:feed.name,title:decodeEntities(it.title),link:it.link||it.guid||'#',date:it.pubDate?new Date(it.pubDate):null,img};
      });
    }
  }catch(e){}
  for(const proxy of [
    u=>'https://corsproxy.io/?url='+encodeURIComponent(u)
  ]){
    try{
      const r=await timed(proxy(feed.url),3500);
      if(!r.ok)continue;
      const xml=await r.text();
      const out=parseXml(xml);
      if(out.length)return out;
    }catch(e){}
  }
  return [];
}
async function ipflPosts(){
  try{
    const data=await fetchJson('https://www.football.co.il/wp-json/wp/v2/posts?per_page=8&_embed&_='+Math.floor(Date.now()/60000), 60000);
    if(!Array.isArray(data)) return [];
    return data.map(p=>{
      const media=((p._embedded||{})['wp:featuredmedia']||[])[0]||{};
      const sizes=(media.media_details&&media.media_details.sizes)||{};
      const img=(sizes.medium&&sizes.medium.source_url)||media.source_url||'';
      const title=decodeEntities(String((p.title&&p.title.rendered)||'').replace(/<[^>]+>/g,''));
      return {src:'מנהלת הליגות',title,link:p.link,date:p.date?new Date(p.date):null,img,official:true};
    }).filter(x=>x.title);
  }catch(e){return []}
}
async function scoresNews(){
  try{
    const d=await fetchJson(API_BASE+'/news/?'+COMMON+'&sports=1', 3*60*1000);
    const srcMap=new Map((d.newsSources||[]).map(s=>[s.id,s.name]));
    return (d.news||[]).map(it=>{
      let src=srcMap.get(it.sourceId)||'365Scores';
      if(/walla/i.test(src)) src='וואלה ספורט';
      if(/sport5|ספורט 5/i.test(src)) src='ספורט 5';
      return {src,title:it.title,link:it.url||'#',date:it.publishDate?new Date(it.publishDate):null,img:it.image||'',official:false};
    }).filter(x=>x.title);
  }catch(e){ return []; }
}
const HEADLINES_CACHE_KEY='sportbb_headlines_cache';
async function loadHeadlines(){
  const box=document.getElementById('headlines');
  if(!box) return;
  const sec=box.closest('.shell');
  const paint=raw=>{
    let items=(raw||[]).filter(isFootballItem);
    if(!items.length) return false;
    items.sort((a,b)=>
      (HE_NEWS_SRC.has(b.src)-HE_NEWS_SRC.has(a.src)) ||
      (!!b.official)-(!!a.official) ||
      (!!b.img)-(!!a.img) ||
      (b.date||0)-(a.date||0)
    );
    const seen=new Set();
    items=items.filter(it=>{
      const k=(it.title||'').slice(0,48);
      if(seen.has(k))return false;
      seen.add(k);return true;
    });
    let he=items.filter(it=>HE_NEWS_SRC.has(it.src));
    let en=items.filter(it=>!HE_NEWS_SRC.has(it.src)).slice(0,4);
    items=[...he, ...en].slice(0,16);
    if(sec) sec.classList.remove('sbb-off');
    box.innerHTML=items.map((it,i)=>{
      const img=it.img&&!/^http:\/\//.test(it.img)?it.img:'';
      return '<a class="glass headline-card'+(img?'':' no-img')+'" data-hi="'+i+'" href="'+esc(it.link)+'" target="_blank" rel="noopener">'+
        (img?'<img src="'+esc(img)+'" alt="" loading="lazy" onerror="headlineImgFail(this)">':'')+
        '<div><div class="src">'+esc(it.src)+'</div>'+
        '<div class="title" dir="auto">'+esc(it.title)+'</div>'+
        '<div class="time">'+timeAgo(it.date)+'</div></div></a>';
    }).join('');
    items.forEach((it,i)=>{
      if(!isMostlyEnglish(it.title)) return;
      toHebrew(it.title).then(he=>{
        const card=box.querySelector('[data-hi="'+i+'"]');
        if(!card) return;
        if(!translationOk(it.title,he)){ card.remove(); if(sec&&!box.querySelector('.headline-card')) sec.classList.add('sbb-off'); return; }
        const el=card.querySelector('.title');
        if(el) el.textContent=he;
      });
    });
    return true;
  };
  if(!box.querySelector('.headline-card')){
    try{
      const c=JSON.parse(localStorage.getItem(HEADLINES_CACHE_KEY)||'null');
      if(c&&Array.isArray(c.items)&&c.items.length&&(Date.now()-(c.savedAt||0)<6*3600*1000)){
        paint(c.items.map(it=>({...it,date:it.date?new Date(it.date):null})));
      }
    }catch{}
  }
  const from365=await scoresNews();
  if(paint(from365)){
    try{
      localStorage.setItem(HEADLINES_CACHE_KEY,JSON.stringify({
        savedAt:Date.now(),
        items:from365.slice(0,20).map(it=>({...it,date:it.date?it.date.toISOString():null}))
      }));
    }catch{}
    return;
  }
  const batches=await Promise.all(NEWS_FEEDS.map(rssItems));
  const fallback=batches.flat();
  if(paint(fallback)){
    try{
      localStorage.setItem(HEADLINES_CACHE_KEY,JSON.stringify({
        savedAt:Date.now(),
        items:fallback.slice(0,20).map(it=>({...it,date:it.date?it.date.toISOString():null}))
      }));
    }catch{}
  } else if(!box.querySelector('.headline-card')){
    box.innerHTML='';
    if(sec) sec.classList.add('sbb-off'); /* v193: no empty section */
  }
}
function headlineImgFail(img){
  const card=img&&img.closest('.headline-card');
  if(img) img.remove();
  if(!card)return;
  card.classList.add('no-img');
  const box=card.parentNode;
  if(box) box.appendChild(card);
}
window.headlineImgFail=headlineImgFail;
const ABROAD_PIN=[39683,46495,109229,63999]; /* לביא, סולומון, גלוך, דניאל פרץ */
const SKIP_ABROAD_COMP=new Set([42,43,49,53,546,8248,6285]); /* מפעלים ישראליים */
const ABROAD_LEAGUE_NAME={
  147:'ליגת העל היפנית',104:'MLS',163:'ליגת העל הבולגרית',137:'ליגת העל ההונגרית',
  136:'ליגת העל הרומנית',568:'ליגת האלופות של אסיה',321:'ידידות',6071:'נבחרת ישראל',
  628:'ליגת העל הסרבית',36:'ליג 2',81:'ליגת המשנה הטורקית',98:'הליגה הבלגית',
  7:'פרמייר ליג',11:'לה ליגה',17:'סרייה א׳',57:'הליגה ההולנדית',1:'צ׳מפיונשיפ',
  78:'הסופר ליג'
};
const ABROAD_EXTRA=[
  {id:39683,name:'נטע לביא',clubId:9133,shortName:'לביא'},
  {id:121363,name:'ענאן חלאילי',clubId:10,shortName:'חלאילי'},
  {id:48567,name:'מוחמד אבו פאני',clubId:8957,shortName:'אבו פאני'},
  {id:77818,name:'עומרי גאנדלמן',clubId:246,shortName:'גאנדלמן'},
  {id:77752,name:'סוף פודגוראנו',clubId:1187,shortName:'פודגוראנו'},
  {id:96805,name:"מחמוד ג'אבר",clubId:474,shortName:"ג'אבר"},
  {id:77917,name:'ליאל עבדה',clubId:69188,shortName:'עבדה'},
  {id:48581,name:'תאי בריבו',clubId:1339,shortName:'בריבו'},
  {id:61003,name:'עופרי ארד',clubId:2041,shortName:'ארד'},
  {id:6724,name:'רמזי ספורי',clubId:964,shortName:'ספורי'},
  {id:7024,name:'דיא סבע',clubId:26968,shortName:'סבע'},
  {id:10062,name:'מונאס דאבור',clubId:8347,shortName:'דאבור'}
];
function clubLeagueId(c){
  const arr=c&&c.competitions||[];
  for(const x of arr){
    const id=Number(x&&x.id!=null?x.id:x);
    if(ALLOW.has(id)) return id;
  }
  return (c&&c.mainCompetitionId)||null;
}
/* v193: last confirmed club per player (-1 = confirmed clubless); survives failed lookups */
const ABROAD_CLUBS_KEY='sportbb_abroad_clubs';
var abroadKnownClubs=(function(){ let o={113402:141,10062:-1}; try{ Object.assign(o,JSON.parse(localStorage.getItem(ABROAD_CLUBS_KEY)||'{}')||{}); }catch(e){} return o; })();
/* v193: v2 drops cached pairings that came from the static seed list */
const ABROAD_CACHE_KEY='sportbb_abroad_cache_v2';
(function paintAbroadCache(){
  try{
    const c=JSON.parse(localStorage.getItem(ABROAD_CACHE_KEY)||'null');
    if(c&&Array.isArray(c.matches)&&c.matches.length&&(Date.now()-(c.savedAt||0)<24*3600*1000)){
      lastAbroadMatches=c.matches;
      if(Array.isArray(c.roster)&&c.roster.length) abroadRoster=c.roster;
      lastAbroadMatches.forEach(rec=>{
        if(rec&&rec.g&&rec.g.id){
          gamesById.set(String(rec.g.id), rec.g);
          if(rec.g.isLive) armClock(rec.g);
        }
      });
      paintAbroadHome();
    }
  }catch{}
})();
async function loadIsraelisAbroad(){
  const box=document.getElementById('abroad-box');
  if(!box)return;
  if(abroadLoading) return;
  if(Date.now()-abroadLoadedAt<2*60*1000 && (lastAbroadMatches||[]).length) return;
  abroadLoading=true;
  paintAbroadHome();
  if(document.getElementById('page-abroad')&&document.getElementById('page-abroad').classList.contains('visible')) renderAbroadPage();
  try{
    const sq=await fetchJson(API_BASE+'/squads/?'+COMMON+'&competitors='+IL_NT, 30*60*1000);
    sbbAbroadFailed=!sq;
    let athletes=((sq&&sq.squads&&sq.squads[0])||{}).athletes||[];
    /* v193: seed players outside the current squad get their live 365 club. If the lookup fails or omits a player,
       the last known club is used; only players confirmed to have no club are skipped. */
    const have=new Set(athletes.map(a=>a.id));
    const extra=[];
    ABROAD_SEED.concat(ABROAD_EXTRA).forEach(p=>{ if(p&&p.id&&!have.has(p.id)){ extra.push(p); have.add(p.id); } });
    if(extra.length){
      const ad=await fetchJson(API_BASE+'/athletes/?'+COMMON+'&athletes='+extra.map(p=>p.id).join(','), 30*60*1000).catch(()=>null);
      const cur=new Map(((ad&&Array.isArray(ad.athletes)&&ad.athletes)||[]).filter(Boolean).map(a=>[String(a.id),a]));
      cur.forEach(a=>{ const c=Number(a.clubId); if(c>0) abroadKnownClubs[a.id]=c; else if(c===-1) abroadKnownClubs[a.id]=-1; });
      if(cur.size) try{ localStorage.setItem(ABROAD_CLUBS_KEY,JSON.stringify(abroadKnownClubs)); }catch(e){}
      athletes=athletes.concat(extra.map(p=>{
        const a=cur.get(String(p.id)), c=Number(abroadKnownClubs[p.id]||p.clubId);
        return c>0?Object.assign({},p,{clubId:c,position:(a&&a.position)||p.position}):null;
      }).filter(Boolean));
    }
    if(!athletes.length) sbbAbroadFailed=true;
    const clubIds=[...new Set(athletes.map(a=>a.clubId).filter(id=>id&&id>0&&id!==IL_NT))];
    const clubChunks=chunkIds(clubIds,20);
    const [cdata, ...clubGameBatches]=await Promise.all([
      fetchJson(API_BASE+'/competitors/?'+COMMON+'&competitors='+clubIds.join(','), 30*60*1000),
      ...clubChunks.map(ch=>fetchJson(API_BASE+'/games/?'+COMMON+'&competitors='+ch.join(',')+'&startDate='+dateStr(-1)+'&endDate='+dateStr(21), 8*60*1000).catch(()=>null))
    ]);
    clubGameBatches.forEach(data=>{
      (data&&data.games||[]).forEach(g=>{ if(g&&g.competitionId) mapGame(g); });
    });
    const clubs=new Map(((cdata&&cdata.competitors)||[]).map(c=>[c.id,c]));
    const players=athletes.map(a=>{
      if(!a.clubId || a.clubId<=0 || a.clubId===IL_NT) return null;
      const club=clubs.get(a.clubId);
      if(!club||club.countryId===6) return null;
      if(SKIP_ABROAD_COMP.has(Number(club.mainCompetitionId))) return null;
      return {id:a.id,name:a.name,short:a.shortName||a.name,pos:(a.position&&a.position.name)||'',club,clubId:a.clubId};
    }).filter(Boolean);
    function rebuildGames(){
      const games=[...gamesById.values()].concat(lastTodayGames||[]).concat(calGames||[]);
      const byClub=new Map();
      games.forEach(g=>{
        if(!g||!g.id)return;
        [g.home&&g.home.id, g.away&&g.away.id].forEach(id=>{
          if(id==null)return;
          const arr=byClub.get(String(id))||[];
          arr.push(g); byClub.set(String(id),arr);
        });
      });
      return byClub;
    }
    let byClub=rebuildGames();
    const missingComps=[...new Set(players.filter(p=>!(byClub.get(String(p.clubId))||[]).length).map(p=>(clubLeagueId(p.club)||(p.club&&p.club.mainCompetitionId))).filter(id=>id&&Number(id)>0))];
    if(missingComps.length){
      await fetchJson(API_BASE+'/games/?'+COMMON+'&competitions='+missingComps.slice(0,14).join(',')+'&startDate='+dateStr(-1)+'&endDate='+dateStr(21), 8*60*1000).then(data=>{
        (data&&data.games||[]).forEach(g=>{ if(g) mapGame(g); });
      }).catch(()=>{});
      byClub=rebuildGames();
    }
    function pickGame(clubId){
      const gs=(byClub.get(String(clubId))||[]).slice().sort((a,b)=>new Date(a.startTime||0)-new Date(b.startTime||0));
      const live=gs.find(g=>g.isLive);
      if(live)return live;
      const now=Date.now()-90*60*1000;
      const next=gs.find(g=>!g.isDone && g.startTime && new Date(g.startTime).getTime()>=now);
      if(next)return next;
      for(let i=gs.length-1;i>=0;i--) if(gs[i].isDone) return gs[i];
      return gs[0]||null;
    }
    function gameSortT(g){
      if(!g||!g.startTime) return 9e15;
      const t=new Date(g.startTime).getTime();
      if(g.isLive) return t-1e12;
      if(!g.isDone) return t;
      return t+1e12;
    }
    players.sort((a,b)=> gameSortT(pickGame(a.clubId))-gameSortT(pickGame(b.clubId)) || a.name.localeCompare(b.name,'he'));
    if(!players.length){ lastAbroadMatches=[]; paintAbroadHome(); return; }
    abroadRoster=players.map(p=>({id:p.id,name:p.name,short:p.short||p.name,clubId:p.clubId}));
    const matchMap=new Map();
    players.forEach(p=>{
      const g=pickGame(p.clubId);
      if(!g) return;
      const rec=matchMap.get(String(g.id))||{g, players:[]};
      rec.players.push(p);
      g._ilPlayers=rec.players;
      matchMap.set(String(g.id), rec);
    });
    lastAbroadMatches=[...matchMap.values()].sort((a,b)=>gameSortT(a.g)-gameSortT(b.g));
    try{
      localStorage.setItem(ABROAD_CACHE_KEY,JSON.stringify({
        savedAt:Date.now(),
        roster:abroadRoster,
        matches:lastAbroadMatches.slice(0,16).map(rec=>({
          g:rec.g,
          players:(rec.players||[]).map(p=>({id:p.id,name:p.name,short:p.short,clubId:p.clubId}))
        }))
      }));
    }catch{}
    abroadLoadedAt=Date.now();
    if(document.getElementById('page-abroad')&&document.getElementById('page-abroad').classList.contains('visible')) renderAbroadPage();
  }catch(e){
    console.warn('abroad', e);
    if(!(lastAbroadMatches||[]).length){
      sbbAbroadFailed=true;
      const pageBox=document.getElementById('abroad-page-box');
      if(pageBox) pageBox.innerHTML=sbbErrHtml('לא הצלחנו לטעון את המשחקים','abroad','');
    }
  }finally{
    abroadLoading=false;
    paintAbroadHome();
    if(sbbAbroadFailed&&!(lastAbroadMatches||[]).length) renderAbroadPage();
  }
}
let abroadHomeOpen=false;
/* ===== v193: redesigned «ישראלים באירופה» home cards. Home side is on the right (RTL), as on the other home cards. ===== */
var abxPhotos, abxTried;
function abxChrome(){
  const wrap=document.querySelector('#page-home .abroad-wrap');
  if(!wrap||wrap.classList.contains('abx')) return;
  wrap.classList.add('abx');
  const h=wrap.querySelector('h2');
  if(h){
    const sl='<span class="abx-sl" aria-hidden="true"><i></i><i></i></span>';
    h.className='abx-title';
    h.innerHTML='<i class="abx-line" aria-hidden="true"></i>'+sl+'<span>'+esc(h.textContent.trim())+'</span>'+sl+'<i class="abx-line l" aria-hidden="true"></i>';
  }
  const b=document.getElementById('abroad-all');
  if(b) b.innerHTML='<span>'+esc(b.textContent.trim())+'</span><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12H4M10.5 5.5 4 12l6.5 6.5"/></svg>';
}
function abxDay(g){
  if(!g.startTime) return '';
  const k=dayKey(g.startTime);
  if(k===jerYmd(0)) return 'היום';
  if(k===jerYmd(1)) return 'מחר';
  if(k===jerYmd(-1)) return 'אתמול';
  return new Date(g.startTime).toLocaleDateString('he-IL',{weekday:'short',day:'numeric',month:'numeric',timeZone:TZ});
}
function abxCrest(id,cls,size){
  return id?'<img class="'+cls+'" src="'+teamLogo(id,size)+'" alt="" loading="lazy" decoding="async" onerror="this.style.visibility=\'hidden\'">':'';
}
function abxCardHtml(rec){
  const g=rec.g;
  const stopped=!!g.isStopped||isStoppedGame(g);
  const side=k=>{
    const t=g[k];
    const ps=(rec.players||[]).filter(p=>p&&p.id&&t.id!=null&&String(p.clubId)===String(t.id));
    const p=ps[0], tname=esc(shortName(t.name));
    const attrs=x=>'data-aid="'+esc(String(x.id))+'" data-aname="'+esc(x.name)+'"';
    const crest=abxCrest(t.id,'abx-crest',72);
    const fig=p
      ? '<button type="button" class="abx-fig '+k+' player-open" '+attrs(p)+' tabindex="-1" aria-hidden="true"><img class="abx-ph" data-abx-ph="'+esc(String(p.id))+'" alt=""></button>'
      : '';
    const more=ps.length>1?'<span class="abx-more '+k+'">'+ps.slice(1).map(x=>'<button type="button" class="player-open" '+attrs(x)+'>'+esc(x.short||x.name)+'</button>').join('')+'</span>':'';
    const bar=p
      ? '<button type="button" class="abx-half '+k+' player-open" '+attrs(p)+'>'+crest+'<span class="abx-txt"><b>'+esc(p.name)+'</b><small>'+tname+'</small></span></button>'
      : '<button type="button" class="abx-half '+k+' solo match-open" data-gid="'+g.id+'" tabindex="-1">'+crest+'<span class="abx-txt"><b>'+tname+'</b></span></button>';
    return {fig,bar,more,has:p?1:0};
  };
  const H=side('home'), A=side('away');
  const tv=tvsOf(g).length?'<span class="abx-tv">'+tvHtml(g)+'</span>':'';
  let mid='';
  const day=g.started?'':stopped?(g.statusText||'מושהה'):abxDay(g);
  const lg=g.competition?esc(String(g.competition)):'';
  if(g.started){
    const st=g.isLive?'<span class="abx-st live" data-live-clk="'+g.id+'" data-clk-pre="● ">● '+esc(liveClock(g)||'חי')+'</span>'
      :'<span class="abx-st">'+esc(stopped?(g.statusText||'מושהה'):g.isDone?'סיום':(g.statusText||''))+'</span>';
    mid=(lg?'<span class="abx-meta"><span>'+lg+'</span></span>':'')+st+'<span class="abx-score" dir="ltr">'+liveScoreText(g)+'</span>'+(g.isLive?tv:'');
  }else{
    const meta=[lg,esc(day)].filter(Boolean).map(x=>'<span>'+x+'</span>').join('<i>·</i>');
    mid=(meta?'<span class="abx-meta">'+meta+'</span>':'')+'<span class="abx-time" dir="ltr">'+esc(kickoffOf(g)||g.statusText||'')+'</span>'+tv;
  }
  const label=esc((g.home.name||'')+' נגד '+(g.away.name||''));
  const o=g.odds, n=v=>v==null?'–':esc(String(v));
  const odds=(o&&!g.started)?'<button type="button" class="abx-odds match-open" data-gid="'+g.id+'" dir="ltr" tabindex="-1" aria-hidden="true">'+
    [['2',o.away],['X',o.draw],['1',o.home]].map(x=>'<span><b>'+x[0]+'</b><em>'+n(x[1])+'</em></span>').join('')+'</button>':'';
  const d=(k,v)=>v?' data-'+k+'="'+esc(String(v))+'"':'';
  return '<article class="ab-home-row abx-card'+(g.isLive?' is-live':'')+(g.isDone?' is-done':'')+'" data-abx="'+g.id+'"'+d('pref',!H.has&&A.has?'a':'')+d('hid',g.home.id)+d('aid',g.away.id)+d('hc',g.home.color)+d('hc2',g.home.color2)+d('ac',g.away.color)+d('ac2',g.away.color2)+'>'+
    '<div class="abx-stage'+(H.has&&A.has?' duo':' one')+'">'+
      '<button type="button" class="abx-hit match-open" data-gid="'+g.id+'" aria-label="'+label+'"></button>'+
      '<i class="abx-smoke home" aria-hidden="true"></i><i class="abx-smoke away" aria-hidden="true"></i>'+
      H.fig+A.fig+
      '<span class="abx-mid">'+mid+'</span>'+H.more+A.more+
    '</div>'+
    '<div class="abx-bar">'+H.bar+'<span class="abx-gap" aria-hidden="true"><span class="abx-sl"><i></i><i></i></span></span>'+A.bar+'</div>'+odds+
  '</article>';
}
/* only this player's own 365 photo, without the generic placeholder; null -> no figure */
function abxPhoto(id){
  abxPhotos=abxPhotos||new Map();
  if(abxPhotos.has(id)) return abxPhotos.get(id);
  const url='https://imagescache.365scores.com/image/upload/f_png,w_320,h_320,c_limit/Athletes/'+id;
  const load=(u,cors)=>new Promise(res=>{ const im=new Image(); if(cors) im.crossOrigin='anonymous'; im.onload=()=>res(im.naturalWidth>20?im:null); im.onerror=()=>res(null); im.src=u; });
  const job=(async()=>{
    const im=await load(url,true);
    if(!im){ const b=await load(url,false); return b?{src:url,cut:false}:null; }
    let u=null; try{ u=ov2Cutout(im); }catch(e){}
    if(!u) return {src:im.src,cut:false};
    try{
      /* trim empty margins so every player sits the same way on the bar */
      const c=await load(u,false), w=c.naturalWidth, h=c.naturalHeight, cv=document.createElement('canvas');
      cv.width=w; cv.height=h; const x=cv.getContext('2d',{willReadFrequently:true}); x.drawImage(c,0,0);
      const d=x.getImageData(0,0,w,h).data, on=(i,j)=>d[(j*w+i)*4+3]>60;
      const rowOn=j=>{ for(let i=0;i<w;i+=2) if(on(i,j)) return true; return false; };
      const colOn=i=>{ for(let j=0;j<h;j+=2) if(on(i,j)) return true; return false; };
      let t=0,b=h-1,l=0,r=w-1; while(t<b&&!rowOn(t)) t++; while(b>t&&!rowOn(b)) b--; while(l<r&&!colOn(l)) l++; while(r>l&&!colOn(r)) r--;
      const cw=r-l+1, ch=b-t+1, o=document.createElement('canvas'); o.width=cw; o.height=ch;
      o.getContext('2d').drawImage(c,l,t,cw,ch,0,0,cw,ch);
      return {src:o.toDataURL('image/png'),cut:true,ar:cw/ch};
    }catch(e){ return {src:u,cut:true,ar:im.naturalWidth/im.naturalHeight}; }
  })();
  abxPhotos.set(id,job);
  return job;
}
function abxHsl(c){
  const [r,g,b]=c.map(v=>v/255), mx=Math.max(r,g,b), mn=Math.min(r,g,b), d=mx-mn, l=(mx+mn)/2;
  if(!d) return [0,0,l];
  let h=mx===r?((g-b)/d)%6:mx===g?(b-r)/d+2:(r-g)/d+4; h=(h*60+360)%360;
  return [h,d/(1-Math.abs(2*l-1)),l];
}
function abxRgb(h,s,l){ const a=s*Math.min(l,1-l), f=n=>{ const k=(n+h/30)%12; return Math.round(255*(l-a*Math.max(-1,Math.min(k-3,9-k,1)))); }; return [f(0),f(8),f(4)].join(','); }
function abxFar(a,b){ const d=Math.abs(a-b)%360; return Math.min(d,360-d)>=55; }
/* vivid, clearly different hues for the two sides. Second choice is the other team's secondary colour or its opponent keeping its own. */
function abxColors(H,A,awayFirst){
  const hue=c=>{ c=typeof c==='string'?hxHex(c):c; if(!c||hxSat(c)<0.25||Math.max(...c)<45) return null; return abxHsl(c)[0]; };
  const cands=t=>[t.c1,t.logo,t.c2].map(hue).filter(h=>h!=null);
  const hc=cands(H), ac=cands(A);
  let [p,q]=awayFirst?[ac,hc]:[hc,ac];
  let ph=p.length?p[0]:null, qh=q.length?q[0]:null;
  const alt=h=>abxFar(h,212)?(h>20&&h<90?255:212):356;
  if(ph==null&&qh==null){ ph=212; qh=356; }
  else if(ph==null) ph=alt(qh);
  else if(qh==null||!abxFar(ph,qh)){ const k=q.find(h=>abxFar(ph,h)); qh=k!=null?k:alt(ph); }
  return awayFirst?[qh,ph]:[ph,qh];
}
function abxPaintSide(c,k,h){
  const warm=h>35&&h<75;
  c.style.setProperty('--'+k+'c',abxRgb(h,.95,.5));
  c.style.setProperty('--'+k+'h',abxRgb(h,1,.74));
  c.style.setProperty('--'+k+'p',abxRgb(h,.5,warm?.15:.19));
}
function abxHydrate(box, games){
  box.querySelectorAll('.abx-card').forEach(c=>{
    const D=c.dataset, H={c1:D.hc,c2:D.hc2}, A={c1:D.ac,c2:D.ac2}, af=D.pref==='a';
    const paint=()=>{ const [h,a]=abxColors(H,A,af); abxPaintSide(c,'h',h); abxPaintSide(c,'a',a); };
    /* sides whose main colour is grey need the crest colour; otherwise paint at once */
    if(hxFrom365(H.c1)&&hxFrom365(A.c1)) paint();
    Promise.all([hxLogoColor(D.hid),hxLogoColor(D.aid)]).then(([h,a])=>{ H.logo=h; A.logo=a; paint(); }).catch(paint);
  });
  box.querySelectorAll('[data-abx-ph]').forEach(img=>{
    abxPhoto(img.dataset.abxPh).then(r=>{
      if(!r){ img.remove(); return; }
      img.classList.add(r.cut?'cut':'soft');
      if(r.cut){
        img.style.setProperty('--ar',r.ar.toFixed(3));
      }
      img.src=r.src; img.parentNode.classList.add('has-ph');
    });
  });
  /* stored per game id: the game object may be replaced while the request is in flight */
  abxTried=abxTried||new Set();
  const need=games.filter(g=>!g.isDone&&!abxTried.has(String(g.id))&&(!g.odds||!tvsOf(g).length));
  if(!need.length) return;
  const tmp=need.map(g=>{ abxTried.add(String(g.id)); return {id:g.id}; });
  hydrateGamesMeta(tmp).then(()=>{
    const got=tmp.filter(m=>m.odds||m.tvs);
    got.forEach(m=>hxTvStore.set(String(m.id),{tvs:m.tvs,tv:m.tv,odds:m.odds||null}));
    if(got.length) paintAbroadHome();
  }).catch(()=>{});
}
function paintAbroadHome(){
  abxChrome();
  const box=document.getElementById('abroad-box');
  if(!box) return;
  const abBtn=document.getElementById('abroad-all'); if(abBtn) abBtn.classList.toggle('sbb-off',!(lastAbroadMatches||[]).length);
  const all=lastAbroadMatches||[];
  if(!all.length){
    box.innerHTML=abroadLoading
      ? '<div class="skel-row"></div><div class="skel-row"></div>'
      : '';
    const wrap=box.closest('.abroad-wrap');
    if(wrap) wrap.style.display=(!all.length && !abroadLoading)?'none':'';
    return;
  }
  const wrap=box.closest('.abroad-wrap');
  if(wrap) wrap.style.display='';
  const shown=all.slice(0,2).filter(rec=>rec&&rec.g&&rec.g.home&&rec.g.away);
  shown.forEach(rec=>{ const cur=gamesById.get(String(rec.g.id)); if(cur&&cur!==rec.g){ if(!cur.odds&&rec.g.odds) cur.odds=rec.g.odds; if(!tvsOf(cur).length&&tvsOf(rec.g).length){ cur.tvs=rec.g.tvs; cur.tv=rec.g.tv; } rec.g=cur; }
    const m=hxTvStore.get(String(rec.g.id)); if(m){ if(!rec.g.odds&&m.odds) rec.g.odds=m.odds; if(!tvsOf(rec.g).length&&tvsOf(m).length){ rec.g.tvs=m.tvs; rec.g.tv=m.tv; rec.g.hasTV=true; } } });
  const html=shown.map(abxCardHtml).join('');
  if(box._abx===html&&box.querySelector('.abx-card')) return;
  box._abx=html;
  box.innerHTML=html;
  setTimeout(()=>{ if(box._abx===html) abxHydrate(box, shown.map(rec=>rec.g)); },0);
}
loadIsraelisAbroad();
function abroadShareGames(){
  return (lastAbroadMatches||[]).map(x=>x.g).filter(g=>g&&(g.isLive||!g.isDone)).slice(0,10);
}
function renderAbroadPage(){
  const box=document.getElementById('abroad-page-box');
  if(!box) return;
  const rows=lastAbroadMatches||[];
  const abShare=document.getElementById('share-abroad'); if(abShare) abShare.classList.toggle('sbb-off',!abroadShareGames().length);
  if(!rows.length){
    box.innerHTML=abroadLoading
      ? '<div class="skel-row"></div><div class="skel-row"></div><div class="skel-row"></div>'
      : sbbAbroadFailed?sbbErrHtml('לא הצלחנו לטעון את המשחקים','abroad','')
      : '<div class="glass state-msg">אין משחקים קרובים כרגע<button type="button" class="chip on js-abroad-retry" style="margin-top:12px">רענון</button></div>';
    return;
  }
  const groups=new Map();
  rows.forEach(rec=>{
    const g=rec.g;
    const key=g.startTime?dayKey(g.startTime):(g.isLive?'חי':'אחר');
    if(!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(rec);
  });
  let html='';
  for(const [key,list] of groups){
    let title=key;
    if(key==='חי') title='עכשיו בשידור';
    else if(/^\d{4}-\d{2}-\d{2}$/.test(key)){
      const [y,m,d]=key.split('-').map(Number);
      const dt=new Date(y,m-1,d);
      const off=ymdOffset(y,m,d);
      const when=off===0?'היום':off===1?'מחר':off===-1?'אתמול':'';
      title=(when?when+' · ':'')+dt.toLocaleDateString('he-IL',{weekday:'long',day:'numeric',month:'long'});
    }
    html+='<section class="glass league-group"><div class="league-header">'+esc(title)+'</div>'+
      list.map(rec=>{
        const who=(rec.players||[]).map(p=>
          '<button type="button" class="ab-who player-open" data-aid="'+p.id+'" data-aname="'+esc(p.name)+'">'+
          playerImg(p.id,p.name,36)+'<span>'+esc(p.name)+'</span></button>'
        ).join('');
        return '<div class="ab-page-row">'+
          (who?'<div class="ab-who-row">'+who+'</div>':'')+
          gameRowHtml(rec.g)+
          '</div>';
      }).join('')+'</section>';
  }
  box.innerHTML=html||'<div class="glass state-msg">אין משחקים קרובים כרגע</div>';
}
async function shareAbroad(){
  const btn=document.getElementById('share-abroad');
  if(!lastAbroadMatches.length) await loadIsraelisAbroad();
  const games=abroadShareGames();
  if(!games.length){
    if(btn){ const t=btn.textContent; btn.textContent='אין משחקים'; setTimeout(()=>{btn.textContent=t},1600); }
    return;
  }
  if(btn){ btn.disabled=true; btn.textContent='מכין…'; }
  try{
    await Promise.race([
      hydrateGamesMeta(games).catch(()=>null),
      new Promise(r=>setTimeout(r,1200))
    ]);
    try{ await hydrateReturnLegs(games); }catch(e){}
    const blob=await buildResultsCard(games,{all:true, title:'ישראלים באירופה', kicker:'המשחקים הקרובים'});
    if(!blob) throw new Error('no-blob');
    let file;
    try{ file=new File([blob],'sportbb-israelis.png',{type:blob.type||'image/png'}); }
    catch(e){ file=blob; }
    showSharePreview(blob, file, 'ישראלים באירופה · ספורט BB');
  }catch(e){
    if(e&&e.name==='AbortError') return;
    console.warn('share abroad', e);
    if(btn){ btn.textContent='שגיאה'; setTimeout(()=>{btn.textContent='שיתוף'},1800); }
    return;
  }finally{
    if(btn){ btn.disabled=false; if(btn.textContent==='מכין…') btn.textContent='שיתוף'; }
  }
}
loadHeadlines();
setInterval(()=>{if(!document.hidden)loadHeadlines()},2*60*1000);

document.getElementById('retry-data')&&document.getElementById('retry-data').addEventListener('click',async e=>{
  const b=e.currentTarget; if(b.disabled) return;
  b.disabled=true; b.textContent='טוען…';
  try{ const d=sbbDown; await tick(); if(d===sbbDown) sbbReloadSide(); }catch(err){}
  b.disabled=false; b.textContent='נסה שוב';
});
function sbbReloadSide(){
  const h=document.getElementById('headlines');
  if(h&&!h.querySelector('.headline-card')) loadHeadlines();
  if(!(lastAbroadMatches||[]).length){ abroadLoadedAt=0; loadIsraelisAbroad(); }
}
window.openMatch=openMatch;

/* ===== PWA: רישום Service Worker (רק באתר אמיתי) ===== */
if('serviceWorker' in navigator&&location.protocol==='https:'){
  navigator.serviceWorker.register('/sw.js',{updateViaCache:'none'}).then(r=>r.update()).catch(()=>{});
}

/* ===== דשבורד: מעקב כניסות קל ===== */
try{
  const sidKey='sbb_sid', vidKey='sbb_vid';
  let sid=sessionStorage.getItem(sidKey);
  if(!sid){ sid=(crypto.randomUUID&&crypto.randomUUID())||('s'+Date.now()+Math.random().toString(16).slice(2)); sessionStorage.setItem(sidKey,sid); }
  let vid=localStorage.getItem(vidKey);
  if(!vid){ vid=(crypto.randomUUID&&crypto.randomUUID())||('v'+Date.now()+Math.random().toString(16).slice(2)); localStorage.setItem(vidKey,vid); }
  const device=/iPhone|iPad|iPod/i.test(navigator.userAgent)?'ios':/Android/i.test(navigator.userAgent)?'android':'desktop';
  const pwa=!!(window.matchMedia&&window.matchMedia('(display-mode: standalone)').matches)||window.navigator.standalone===true;
  const refHost=(function(){
    try{
      const r=document.referrer||'';
      if(!r) return '';
      const h=new URL(r).hostname;
      if(h===location.hostname) return '';
      return h.slice(0,80);
    }catch(e){ return ''; }
  })();
  const PATH_HE={home:'בית',results:'תוצאות',stats:'טבלה',featured:'כותרות',abroad:'ישראלים באירופה',match:'משחק'};
  function curPath(){
    const raw=(location.hash||'#home').replace(/^#/,'').slice(0,80);
    return raw||'home';
  }
  function curLabel(){
    const p=curPath();
    const n=p.split('/')[0]||'home';
    if(n==='match' && lastDetail && lastDetail.g) return ((lastDetail.g.home&&lastDetail.g.home.name)||'')+' – '+((lastDetail.g.away&&lastDetail.g.away.name)||'');
    return PATH_HE[n]||n;
  }
  const q=[];
  function enqueue(kind, extra){
    q.push(Object.assign({
      kind:kind||'page',
      path:curPath(),
      label:curLabel(),
      dur:0,
      ref:refHost,
      device:device,
      pwa:!!pwa
    }, extra||{}));
  }
  function flushHits(){
    if(!q.length) return;
    const events=q.splice(0,40);
    const body=JSON.stringify({sid, vid, events});
    try{
      fetch('/api/hit',{method:'POST', headers:{'content-type':'text/plain'}, body:body, keepalive:true, mode:'same-origin'}).catch(()=>{});
    }catch(e){
      try{ navigator.sendBeacon && navigator.sendBeacon('/api/hit', body); }catch(e2){}
    }
  }
  if(!sessionStorage.getItem('sbb_pv')){
    sessionStorage.setItem('sbb_pv','1');
    enqueue('page');
    flushHits();
  }
  let lastHash=location.hash;
  const trackHash=()=>{
    if(location.hash===lastHash) return;
    lastHash=location.hash;
    enqueue('page');
    flushHits();
  };
  window.addEventListener('hashchange',trackHash);
  sbbNotifyHash=trackHash;
  /* v191: בלי פעימת "beat" כל 15 שניות — כל שליחה נכתבה כקובץ Blob נפרד והחנות נחסמה על חריגה ממכסה.
     מדידת הכניסות נעשית עכשיו ב-Vercel Web Analytics. */
  document.addEventListener('visibilitychange',()=>{ if(document.visibilityState==='hidden') flushHits(); });
  window.addEventListener('pagehide', flushHits);
  window.sbbTrack=function(kind,label){ enqueue(kind||'event',{label:label||''}); flushHits(); };
}catch(e){}


/* ===== v162: דף סקירת המשחק — עיצוב חדש (מקומי בלבד, לא פורסם) ===== */
const ov2Store=new Map();
const ov2WxCache=new Map();
const ov2GeoCache=new Map();
const ov2AthCache=new Map();
const ov2CutCache=new Map();
const OV2_HOME_C='#b8f23a', OV2_AWAY_C='#6ea8ff';

function ov2FetchJson(url, ms){
  const ctrl=new AbortController();
  const t=setTimeout(()=>ctrl.abort(), ms||6000);
  return fetch(url,{signal:ctrl.signal, headers:{accept:'application/json'}}).then(r=>{ if(!r.ok) throw new Error('HTTP '+r.status); return r.json(); }).finally(()=>clearTimeout(t));
}
function ov2Memo(map, key, fn){
  if(map.has(key)) return map.get(key);
  const p=Promise.resolve().then(fn).catch(()=>null);
  map.set(key,p);
  return p;
}
function ov2ShortTeam(n){
  return String(n||'').replace('תל אביב','ת״א').replace('ירושלים','י-ם').trim();
}
function ov2Num(v){
  if(v==null) return null;
  const m=String(v).replace(',', '.').match(/-?\d+(\.\d+)?/);
  return m?m[0]:null;
}
function ov2Rgb(hex){
  const s=String(hex||'').replace('#','');
  if(!/^[0-9a-f]{6}$/i.test(s) && !/^[0-9a-f]{3}$/i.test(s)) return null;
  const f=s.length===3?s.split('').map(c=>c+c).join(''):s;
  const n=parseInt(f,16);
  return [(n>>16)&255,(n>>8)&255,n&255];
}
function ov2Lum(rgb){ return (0.2126*rgb[0]+0.7152*rgb[1]+0.0722*rgb[2])/255; }
function ov2TeamColor(team, fallback){
  const cands=[team&&team.color, team&&team.color2].map(ov2Rgb).filter(Boolean);
  for(const c of cands){ const l=ov2Lum(c); if(l>0.08 && l<0.86) return c; }
  if(cands.length){ const c=cands[0]; if(ov2Lum(c)>=0.86) return c.map(v=>Math.round(v*0.55)); }
  return ov2Rgb(fallback)||[110,168,255];
}
function ov2Tint(rgb, alpha){ return 'rgba('+rgb[0]+','+rgb[1]+','+rgb[2]+','+alpha+')'; }
function ov2Accent(rgb){
  // צבע מספרים קריא על רקע כהה: מבהירים צבעים כהים
  let [r,g,b]=rgb; const l=ov2Lum(rgb);
  if(l<0.45){ const k=0.45+(0.45-l); r=Math.round(r+(255-r)*Math.min(0.75,k)); g=Math.round(g+(255-g)*Math.min(0.75,k)); b=Math.round(b+(255-b)*Math.min(0.75,k)); }
  return 'rgb('+r+','+g+','+b+')';
}
function ov2SeasonLabel(startTime){
  if(!startTime) return '';
  const d=new Date(startTime); if(isNaN(d)) return '';
  const y=+new Intl.DateTimeFormat('en',{timeZone:TZ,year:'numeric'}).format(d);
  const m=+new Intl.DateTimeFormat('en',{timeZone:TZ,month:'numeric'}).format(d);
  const s=m>=7?y:y-1;
  return s+'/'+String((s+1)%100).padStart(2,'0');
}
function ov2DayLabel(startTime){
  if(!startTime) return '';
  const k=dayKey(startTime), now=dayKey(Date.now());
  if(k===now) return 'היום';
  const [y,m,d]=now.split('-').map(Number);
  const tm=new Date(Date.UTC(y,m-1,d+1)).toISOString().slice(0,10);
  const yd=new Date(Date.UTC(y,m-1,d-1)).toISOString().slice(0,10);
  if(k===tm) return 'מחר';
  if(k===yd) return 'אתמול';
  return new Date(startTime).toLocaleDateString('he-IL',{weekday:'long',timeZone:TZ});
}
function ov2DateLabel(startTime){
  if(!startTime) return '';
  const dt=new Date(startTime);
  const wd=dt.toLocaleDateString('he-IL',{weekday:'long',timeZone:TZ}).replace(/^יום\s+/,'');
  const dm=dt.toLocaleDateString('he-IL',{day:'numeric',month:'long',timeZone:TZ});
  return wd+', '+dm;
}
function ov2Ico(name){
  const S='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
  const P={
    pin:'<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.4"/>',
    whistle:'<path d="M3 10.5A5.5 5.5 0 0 0 8.5 16h1.2l1.6 3.2a1.6 1.6 0 0 0 2.9-1.3L13.4 16A6 6 0 0 0 21 10.2V8.5h-7.5L12 6.5H8.5A5.5 5.5 0 0 0 3 10.5z"/><circle cx="8.6" cy="10.6" r="1.6"/>',
    users:'<circle cx="9" cy="8" r="3.2"/><path d="M3.5 19c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5"/><circle cx="16.8" cy="9" r="2.5"/><path d="M16 14.2c2.3.2 4 1.9 4.5 4.3"/>',
    bars:'<path d="M5 20v-6M12 20V9M19 20V4"/>',
    pulse:'<path d="M2.5 12h4l2.5-6 4 12 2.5-6h6"/>',
    hist:'<path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1"/><path d="M3.5 4.5v4.2h4.2"/><path d="M12 7.5V12l3 2"/>',
    trend:'<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
    coach:'<rect x="3.5" y="4" width="17" height="16" rx="2.5"/><path d="M12 4v16"/><circle cx="8" cy="9" r="1.4"/><circle cx="16" cy="15" r="1.4"/><path d="M6 15l3-3"/>',
    mic:'<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0"/><path d="M12 17.5V21"/><path d="M9 21h6"/>',
    share:'<path d="M12 15V4"/><path d="M8 8l4-4 4 4"/><path d="M5 13v6h14v-6"/>',
    save:'<path d="M6.5 3.5h11v17l-5.5-4-5.5 4z"/>',
    wind:'<path d="M3 8h10a2.5 2.5 0 1 0-2.5-2.5"/><path d="M3 12h15a2.5 2.5 0 1 1-2.5 2.5"/><path d="M3 16h7a2 2 0 1 1-2 2"/>',
    rain:'<path d="M7 15.5a4 4 0 0 1-.6-7.95A5.5 5.5 0 0 1 17 8.5a3.5 3.5 0 0 1 .5 7z"/><path d="M8.5 18.5l-1 2M12.5 18.5l-1 2M16.5 18.5l-1 2"/>',
    sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
    moon:'<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
    cloud:'<path d="M7 18a4 4 0 0 1-.6-7.95A5.5 5.5 0 0 1 17 11a3.5 3.5 0 0 1 .5 7z"/>',
    snow:'<path d="M7 14a4 4 0 0 1-.6-7.95A5.5 5.5 0 0 1 17 7a3.5 3.5 0 0 1 .5 7z"/><path d="M8 18h.01M12 19h.01M16 18h.01"/>',
    fog:'<path d="M7 13a4 4 0 0 1-.6-7.95A5.5 5.5 0 0 1 17 6a3.5 3.5 0 0 1 .5 7z"/><path d="M4 17h16M6 20h12"/>'
  };
  return S+(P[name]||'')+'</svg>';
}
function ov2WxInfo(code, isDay){
  code=Number(code);
  if(code===0) return {t:isDay?'בהיר':'בהיר', i:isDay?'sun':'moon'};
  if(code===1) return {t:'בהיר ברובו', i:isDay?'sun':'moon'};
  if(code===2) return {t:'מעונן חלקית', i:'cloud'};
  if(code===3) return {t:'מעונן', i:'cloud'};
  if(code===45||code===48) return {t:'ערפל', i:'fog'};
  if(code>=51&&code<=57) return {t:'טפטוף', i:'rain'};
  if(code>=61&&code<=67) return {t:'גשם', i:'rain'};
  if(code>=71&&code<=77) return {t:'שלג', i:'snow'};
  if(code>=80&&code<=82) return {t:'ממטרים', i:'rain'};
  if(code===85||code===86) return {t:'שלג', i:'snow'};
  if(code>=95) return {t:'סופת רעמים', i:'rain'};
  return {t:'', i:'cloud'};
}

/* ---------- Hero ---------- */
function ov2HeroHtml(g, game){
  game=game||null;
  const venue=(game&&game.venue)||{};
  const vName=venue.name||(game&&game.venueName)||g.venue||'';
  const vCity=game?venueCityOf(venue, vName):'';
  const bg=stadiumLocalFile(vName+' '+(venue.shortName||''))||'/share/stadium-hero.jpg';
  const comp=g.competition||(game&&game.competitionDisplayName)||'';
  const rn=g.roundNum||(game&&game.roundNum)||null;
  const rname=(game&&game.roundName)||g.roundName||'מחזור';
  const roundTxt=rn?(rname+' '+rn):'';
  /* v167: hero TV logo removed (duplicate of the broadcast block in the referee card) */
  const team=(t,side)=>'<button type="button" class="ov2-team team-open" data-tid="'+(t.id||'')+'" data-tname="'+esc(t.name)+'">'+
    '<img src="'+teamLogo(t.id,120)+'" alt="" decoding="async" onerror="this.style.visibility=\'hidden\'"><span class="n">'+esc(String(t.name||'').length>11?ov2ShortTeam(t.name):t.name)+'</span></button>';
  let mid='';
  if(g.started){
    const hs=g.home.score??0, as=g.away.score??0;
    const st=g.isLive?'<div class="ov2-day live" data-live-clk="'+g.id+'" data-clk-pre="● ">● '+esc(liveClock(g))+'</div>'
      :'<div class="ov2-day done">'+((g.isStopped||isStoppedGame(g))?esc(g.statusText||'מושהה'):(g.isDone?'סיום':esc(g.statusText||'')))+'</div>';
    mid=st+'<div class="ov2-score" dir="ltr"><span>'+esc(String(as))+'</span><i>-</i><span>'+esc(String(hs))+'</span></div>'+
      '<div class="ov2-date">'+esc(ov2DateLabel(g.startTime))+(g.startTime?' · '+esc(new Date(g.startTime).toLocaleTimeString('he-IL',{hour:'2-digit',minute:'2-digit',timeZone:TZ})):'')+'</div>';
  }else{
    const time=g.startTime?new Date(g.startTime).toLocaleTimeString('he-IL',{hour:'2-digit',minute:'2-digit',timeZone:TZ}):'';
    mid='<div class="ov2-day">'+esc(ov2DayLabel(g.startTime)||g.statusText||'')+'</div>'+
      '<div class="ov2-time">'+(time?esc(time):esc(g.statusText||''))+'</div>'+
      '<div class="ov2-date">'+esc(ov2DateLabel(g.startTime))+'</div>';
  }
  const venueLine=vName?'<div class="ov2-venue"><span class="ov2-pin">'+ov2Ico('pin')+'</span><span>'+esc(vName)+(vCity&&!String(vName).includes(vCity)?', '+esc(vCity):'')+'</span></div>':'';
  return '<div class="ov2-hero fx-hero'+(g.started?' is-started':'')+'" data-gid="'+g.id+'" style="--ov2-bg:url(\''+bg+'\')">'+
    '<div class="ov2-top">'+
      '<img class="ov2-brand" src="/share/bb-logo.png?v=14" alt="ספורט BB" decoding="async">'+
      '<div class="ov2-comp">'+esc(comp)+(roundTxt?'<span class="ov2-dot"></span><span>'+esc(roundTxt)+'</span>':'')+'</div>'+
      '<div class="ov2-tv" aria-hidden="true"></div>'+
    '</div>'+
    '<div class="ov2-main">'+team(g.home,'home')+'<div class="ov2-mid">'+mid+'</div>'+team(g.away,'away')+'</div>'+
    venueLine+
  '</div>';
}

/* ---------- Weather / referee (filled async) ---------- */
function ov2WeatherShell(g){
  if(g.isDone) return '';
  return '<div class="ov2-card ov2-wx" data-ov2-wx="'+g.id+'" hidden></div>';
}
/* v168b: minimal line-style referee icon (whistle) in a dark circle with a thin lime ring, for referees without a 365 photo. */
function ov2RefBadge(){
  return '<svg class="ov2-ref-badge-svg" viewBox="0 0 58 58" fill="none" aria-hidden="true">'+
    '<circle cx="29" cy="29" r="29" fill="#111925"/>'+
    '<circle cx="29" cy="29" r="28.2" stroke="#b8f23a" stroke-opacity=".55" stroke-width="1.1"/>'+
    '<g transform="translate(15.5 15.5) scale(1.125)" stroke="#c9fb57" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">'+
      '<path d="M2.6 10.6A5.6 5.6 0 0 0 8.2 16.2h1.4l1.7 3.3a1.5 1.5 0 0 0 2.7-1.3l-.7-2.1A6 6 0 0 0 21.4 10.3V8.4h-7.6l-1.6-2H8.2A5.6 5.6 0 0 0 2.6 10.6z"/>'+
      '<circle cx="8.3" cy="10.7" r="1.7"/>'+
      '<path d="M17.2 8.4v2.2" stroke-opacity=".6"/>'+
    '</g>'+
  '</svg>';
}
/* v168b: broadcast channel of the match, shown on the left side of the referee card. */
/* v171: outbound broadcast links — Famelack primary + NextBet7 for Sport 1-4 and backup (link out only, no embed/proxy) */
const FAMELACK_BASE='https://famelack.com/tv/il/';
const FAMELACK_IL={
  sport5:'TSUySSswFBAHkn',
  sport5plus:'KlLY27uzQ3F3g8',
  sport5live:'H0o6v8eE0n9YMt',
  sport5gold:'ZanYJ2vfXnSlmk',
  sport5stars:'FMv8xIVAbtYrvw',
  sport5max:'t6PCF2kvsvMDhP',
  sport54k:'me8kbxGARYR2Qj',
  one:'U0Luj4dEMgU1Sf',
  one2:'Fj8CbrX1zlNIod',
  kan11:'LhZndlIRjXe2MN',
  keshet12:'Y1iibzqBP4JtcH',
  channel13:'OxqDpNnYgAPFde',
  now14:'9JfMUyW3Js7KeX'
};
const NEXTBET7_BASE='https://1nextbet7.tv/kanal-izle/';
const NEXTBET7_IL={
  sport1:'yes-1',
  sport2:'yes-2',
  sport3:'yes-3',
  sport4:'yes-4',
  sport5:'yes-5',
  sport5live:'yes-5-live',
  sport5plus:'yes-5-plus',
  sport5gold:'yes-5-gold',
  sport5stars:'yes-5-stars',
  sport5max:'sport-5-max',
  one:'One-1',
  one2:'One-2'
};
const TV_LINK_BY_ID={
  4:'sport1',
  1:'sport2',
  5273:'sport3',
  5272:'sport4',
  2:'sport5live',
  3:'sport5',
  5:'sport5plus',
  5549:'sport5stars',
  8867:'sport5gold',
  63:'one',
  5550:'one2'
};
function tvLinkKeyOf(t){
  if(!t) return '';
  if(t.key==='onedoco' || t.key==='edge' || t.key==='ch16') return '';
  const raw=normTvName((t.rawName||'')+' '+(t.name||''));
  if(/(?:one|וואן)\s*(?:doco|דוקו)/.test(raw)) return '';
  const rid=Number(t.rawId!=null?t.rawId:t.id)||0;
  if(/(?:^|\s)(?:one|וואן)\s*2(?:\s|$)/.test(raw) || t.key==='one2' || rid===5550) return 'one2';
  if(/(?:^|\s)(?:ערוץ\s*)?(?:one|וואן)(?!\s*2)(?:\s|$)/.test(raw) || t.key==='one' || rid===63) return 'one';
  if(t.key==='sport5plus'||t.key==='sport5live'||t.key==='sport5stars'||t.key==='sport5gold'||t.key==='sport5max'||t.key==='sport54k') return t.key;
  if(/כאן\s*11|kan\s*11/.test(raw)) return 'kan11';
  if(/קשת\s*12|keshet\s*12|ערוץ\s*12/.test(raw)) return 'keshet12';
  if(/רשת\s*13|ערוץ\s*13|reshet\s*13|channel\s*13/.test(raw)) return 'channel13';
  if(/עכשיו\s*14|ערוץ\s*14|now\s*14|channel\s*14/.test(raw)) return 'now14';
  const chNum=raw.match(/(?:ספורט|sport)\s*([1-4])(?!\d)/);
  if(chNum) return 'sport'+chNum[1];
  if(t.key==='sport1'||t.key==='sport2'||t.key==='sport3'||t.key==='sport4') return t.key;
  if(t.key==='sport5' || /ספורט\s*5|sport\s*5|ערוץ\s*הספורט|5\s*(live|plus|gold|stars|max|לייב|פלוס|גולד|סטארס|מקס|\+|4k)/.test(raw) || TV_LINK_BY_ID[rid]==='sport5'){
    if(/4k/.test(raw)) return 'sport54k';
    if(/live|לייב/.test(raw)) return 'sport5live';
    if(/plus|פלוס|\+/.test(raw)) return 'sport5plus';
    if(/gold|גולד/.test(raw)) return 'sport5gold';
    if(/stars|סטארס/.test(raw)) return 'sport5stars';
    if(/max|מקס/.test(raw)) return 'sport5max';
    return 'sport5';
  }
  return TV_LINK_BY_ID[rid]||'';
}
function broadcastLinksOf(t){
  const k=tvLinkKeyOf(t);
  if(!k) return {primary:'', backup:'', fameId:''};
  const fameId=FAMELACK_IL[k]||'';
  const fame=fameId ? (FAMELACK_BASE+fameId) : '';
  const nb=NEXTBET7_IL[k] ? (NEXTBET7_BASE+NEXTBET7_IL[k]) : '';
  if(fame) return {primary:fame, backup:nb, fameId};
  if(nb) return {primary:nb, backup:'', fameId:''};
  return {primary:'', backup:'', fameId:''};
}
const _fameHealthCache=new Map(); /* fameId -> {t, ok} */
let _fameIlListCache=null; /* {t, map} */
async function _fameFetchTimeout(url, opts, ms){
  const ctrl=typeof AbortController!=='undefined'?new AbortController():null;
  const timer=ctrl?setTimeout(()=>ctrl.abort(), ms):null;
  try{
    return await fetch(url, Object.assign({}, opts||{}, ctrl?{signal:ctrl.signal}:{}));
  }finally{
    if(timer) clearTimeout(timer);
  }
}
async function _fameLoadIlMap(){
  if(_fameIlListCache && Date.now()-_fameIlListCache.t<120000) return _fameIlListCache.map;
  const res=await _fameFetchTimeout('https://data.famelack.com/tv/countries/il.json', {cache:'no-store'}, 1500);
  if(!res || !res.ok) throw new Error('il.json '+((res&&res.status)||'fail'));
  const arr=await res.json();
  if(!Array.isArray(arr)) throw new Error('il.json bad shape');
  const map=new Map();
  for(const ch of arr){ if(ch&&ch.nanoid) map.set(String(ch.nanoid), ch); }
  _fameIlListCache={t:Date.now(), map};
  return map;
}
async function checkFamelackChannel(fameId){
  if(!fameId) return false;
  const cached=_fameHealthCache.get(fameId);
  if(cached && Date.now()-cached.t<120000) return cached.ok;
  let ok=false;
  try{
    const map=await _fameLoadIlMap();
    const ch=map.get(String(fameId));
    const streams=(ch&&ch.sources&&Array.isArray(ch.sources.streams)?ch.sources.streams:[])
      .concat(ch&&Array.isArray(ch.iptv_urls)?ch.iptv_urls:[])
      .concat(ch&&Array.isArray(ch.youtube_urls)?ch.youtube_urls:[])
      .filter(u=>typeof u==='string'&&/^https?:\/\//.test(u));
    if(ch && streams.length){
      try{
        await _fameFetchTimeout(streams[0], {method:'GET', mode:'no-cors', cache:'no-store'}, 1500);
        ok=true;
      }catch(e){ ok=false; }
    }
  }catch(e){ ok=false; }
  _fameHealthCache.set(fameId, {t:Date.now(), ok});
  return ok;
}
function ov2CheckBroadcastFallback(root){
  if(!root) return;
  root.querySelectorAll('.ov2-ref-tv[data-fb-id][data-fb-backup]').forEach(box=>{
    if(box.dataset.fbChecked) return;
    box.dataset.fbChecked='1';
    const fameId=box.dataset.fbId;
    const backup=box.dataset.fbBackup;
    if(!fameId || !backup) return;
    checkFamelackChannel(fameId).then(ok=>{
      if(!box.isConnected) return;
      if(!ok){
        box.querySelectorAll('a.ov2-ref-tv-3d, a.ov2-ref-tv-name').forEach(a=>{ a.href=backup; });
        box.dataset.fbActive='backup';
      }else{
        box.dataset.fbActive='primary';
      }
    }).catch(()=>{});
  });
}
function ov2RefTvHtml(g){
  const list=tvsOf(g);
  const t=list&&list[0];
  if(!t) return '';
  const src=tvSrcOf(t);
  const name=t.name||t.rawName||'';
  if(!src && !name) return '';
  const {primary, backup, fameId}=broadcastLinksOf(t);
  const inner=src
    ? '<img class="ov2-ref-tv-logo" src="'+src+'" alt="'+esc(name)+'" decoding="async" onerror="this.style.display=\'none\'">'
    : '<span class="ov2-ref-tv-fallback">'+esc(name)+'</span>';
  if(!primary){
    return '<div class="ov2-ref-tv" aria-label="שידור '+esc(name)+'">'+inner+'</div>';
  }
  const fbAttrs=(fameId && backup)?(' data-fb-id="'+esc(fameId)+'" data-fb-backup="'+esc(backup)+'"'):'';
  return '<div class="ov2-ref-tv is-linked"'+fbAttrs+'>'+
    '<a class="ov2-ref-tv-3d" href="'+esc(primary)+'" target="_blank" rel="noopener noreferrer nofollow" aria-label="פתיחת שידור '+esc(name)+'">'+
      inner+
    '</a>'+
  '</div>';
}
/* v174: ensure tactile press state fires reliably on iOS WebKit */
(function(){
  const down=e=>{ const a=e.target&&e.target.closest&&e.target.closest('a.ov2-ref-tv-3d'); if(a) a.classList.add('is-pressed'); };
  const up=()=>{ document.querySelectorAll('a.ov2-ref-tv-3d.is-pressed').forEach(a=>a.classList.remove('is-pressed')); };
  document.addEventListener('touchstart', down, {passive:true});
  document.addEventListener('pointerdown', down, {passive:true});
  document.addEventListener('touchend', up, {passive:true});
  document.addEventListener('touchcancel', up, {passive:true});
  document.addEventListener('pointerup', up, {passive:true});
  document.addEventListener('pointercancel', up, {passive:true});
})();
function ov2RefPhotoFail(img){ const ph=img&&img.parentElement; if(!ph) return; ph.className='ov2-ref-ph ov2-ref-badge'; ph.setAttribute('aria-hidden','true'); ph.innerHTML=ov2RefBadge(); const card=ph.closest('.ov2-ref'); if(card) card.classList.remove('ov2-ref-hasphoto'); }
window.ov2RefPhotoFail=ov2RefPhotoFail;
function ov2RefShell(g, game){
  const off=game&&game.officials&&game.officials[0];
  if(!off||!off.name) return '';
  /* v168c: referee photo supplied by Pini (cropped from his screenshot) for גל לוי, 365 athlete 265236 */
  const localPh=(String(off.athleteId)==='265236' || String(off.name||'').trim()==='גל לוי') ? '/referees/gal-levi.webp' : '';
  return '<div class="ov2-card ov2-ref'+(localPh?' ov2-ref-hasphoto':'')+'" data-ov2-ref="'+g.id+'">'+
    '<div class="ov2-ref-who">'+(localPh
      ? '<div class="ov2-ref-ph ov2-ref-portrait"><img src="'+localPh+'" alt="'+esc(off.name)+'" decoding="async" onerror="ov2RefPhotoFail(this)"></div>'
      : '<div class="ov2-ref-ph ov2-ref-badge" aria-hidden="true">'+ov2RefBadge()+'</div>')+
    '<div class="ov2-ref-txt"><div class="k">שופט המשחק</div><div class="v">'+esc(off.name)+'</div></div></div>'+
    '<div class="ov2-ref-stats">'+ov2RefTvHtml(g)+'</div></div>';
}

/* ---------- Key players ---------- */
function ov2PickKey(g, game, side){
  const cats=((game&&game.topPerformers&&game.topPerformers.categories)||[]);
  const comp=game&&(side==='home'?game.homeCompetitor:game.awayCompetitor);
  const teamId=comp&&comp.id;
  const mem=new Map(((game&&game.members)||[]).map(m=>[String(m.id),m]));
  const cands=[];
  cats.forEach((c,i)=>{
    const p=c[side+'Player']; if(!p||!p.name) return;
    const m=mem.get(String(p.id));
    if(m && teamId && m.competitorId && String(m.competitorId)!==String(teamId)) return;
    const st={};
    (p.stats||[]).forEach(s=>{ st[s.name]=s.value; });
    const goals=ov2Num(st['שערים']), assists=ov2Num(st['בישולים']);
    // אחרי שריקת הפתיחה 365 מחליף את נתוני העונה בנתוני המשחק (שערים צפויים, דקות...)
    const matchStats=(p.stats||[]).filter(s=>s&&s.name&&ov2Num(s.value)!=null&&!/צהוב|אדום/.test(s.name)).slice(0,3).map(s=>[ov2Num(s.value), s.name]);
    const score=matchStats.length&&goals==null&&assists==null
      ? (Number(ov2Num(st['שערים צפויים'])||0)*10 + Number(ov2Num(st['דקות'])||0)/100)
      : (goals!=null?Number(goals):0)+(assists!=null?Number(assists):0);
    cands.push({p, m, cat:c.name||'', goals, assists, apps:st['הופעות'], matchStats, score, i});
  });
  if(!cands.length) return null;
  cands.sort((a,b)=>(b.score-a.score)||(a.i-b.i));
  return cands[0];
}
function ov2KeyCardHtml(g, game, side){
  const k=ov2PickKey(g, game, side);
  if(!k) return '';
  return ov2KeyCardFromPick(g, game, side, k, game.competitionId||'', game.seasonNum||'');
}
function ov2KeyCardFromPick(g, game, side, k, compId, seasonNum){
  const p=k.p, team=side==='home'?g.home:g.away;
  const rgb=ov2TeamColor(team, side==='home'?'#3fbf5a':'#4f7cff');
  const jersey=k.m&&k.m.jerseyNumber!=null?k.m.jerseyNumber:null;
  const pos=p.positionName||k.cat||'';
  const aid=p.athleteId||'';
  const stats=[];
  const seasonMode=k.goals!=null||k.assists!=null;
  if(seasonMode){
    if(k.goals!=null) stats.push([k.goals,'שערים']);
    if(k.assists!=null) stats.push([k.assists,'בישולים']);
    stats.push([null,'צהובים','yellow']);
  }else{
    (k.matchStats||[]).forEach(x=>stats.push([x[0],x[1]]));
  }
  const src='https://imagescache.365scores.com/image/upload/f_png,w_300,h_300,c_limit/Athletes/'+aid;
  return '<button type="button" class="ov2-kp player-open" data-side="'+side+'" data-aid="'+aid+'" data-aname="'+esc(p.name||'')+'" data-comp="'+(compId||'')+'" data-season="'+(seasonNum||'')+'" '+
    'style="--kp-bg1:'+ov2Tint(rgb,.42)+';--kp-bg2:'+ov2Tint(rgb,.10)+';--kp-acc:'+ov2Accent(rgb)+'">'+
    (jersey!=null?'<span class="ov2-kp-num" aria-hidden="true">'+esc(String(jersey))+'</span>':'')+
    '<img class="ov2-kp-badge" src="'+teamLogo(team.id,64)+'" alt="" loading="lazy" decoding="async" onerror="this.style.display=\'none\'">'+
    (aid?'<img class="ov2-kp-ph" crossorigin="anonymous" src="'+src+'" alt="'+esc(p.name||'')+'" loading="lazy" decoding="async" onerror="this.classList.add(\'noimg\')">':'')+
    '<span class="ov2-kp-name"><b>'+esc(p.name||p.shortName||'')+'</b>'+(pos||jersey!=null?'<span>'+esc(pos)+(jersey!=null?(pos?' · ':'')+'#'+esc(String(jersey)):'')+'</span>':'')+'</span>'+
    '<span class="ov2-kp-stats" style="--n:'+stats.length+'">'+stats.map(s=>'<span class="ov2-kp-st"'+(s[2]?' data-k="'+s[2]+'" hidden':'')+'><b>'+(s[0]!=null?esc(String(s[0])):'')+'</b><i>'+esc(s[1])+'</i></span>').join('')+'</span>'+
  '</button>';
}
function ov2KeysHtml(g, game){
  if(!game) return '';
  const h=ov2KeyCardHtml(g, game, 'home'), a=ov2KeyCardHtml(g, game, 'away');
  /* v168b: 365 sends no topPerformers for some competitions (e.g. Israeli State Cup) -> filled async from 365 season leaders */
  if(!h && !a) return '<div class="ov2-keys-slot" data-ov2-keys="'+g.id+'" hidden></div>';
  const picks=[ov2PickKey(g, game, 'home'),ov2PickKey(g, game, 'away')].filter(Boolean);
  const inMatch=picks.length>0&&picks.every(k=>k.goals==null&&k.assists==null&&k.matchStats&&k.matchStats.length);
  const lg=inMatch?'במשחק הזה':(g.competition||game.competitionDisplayName||'');
  const season=inMatch?'':ov2SeasonLabel(g.startTime||game.startTime);
  return '<section class="ov2-card ov2-keys"><div class="ov2-hd"><h3><span class="ov2-hi">'+ov2Ico('users')+'</span>שחקני מפתח</h3>'+
    '<span class="ov2-hd-side">'+esc([lg,season].filter(Boolean).join(' · '))+'</span></div>'+
    '<div class="ov2-kp-grid'+(h&&a?'':' single')+'">'+h+a+'</div></section>';
}

/* v168b: key players fallback. Uses 365 competition stats (top scorers per team, league season); for cups, the domestic league
   of the same country (competition countryId). Goals/assists/appearances/yellow cards come from the player's 365 season stats. */
const ov2StatsCache=new Map();
function ov2StatsGroups(compId){
  return ov2Memo(ov2StatsCache, String(compId), ()=>fetchJson(API_BASE+'/stats/?'+COMMON+'&competitions='+compId, 10*60*1000).then(d=>{
    let groups=(d&&d.stats&&d.stats.athletesStats)||[];
    if(!Array.isArray(groups)) groups=(groups&&Array.isArray(groups.tables))?groups.tables:[];
    const comp=(d&&d.competitions||[]).find(c=>String(c.id)===String(compId))||null;
    return {groups:groups||[], comp};
  }).catch(()=>({groups:[], comp:null})));
}
function ov2GoalsTable(groups){
  return (groups||[]).find(t=>/^שערים$/.test(String(t.name||'').trim()) || /^goals$/i.test(String(t.name||'').trim())) || null;
}
async function ov2LeagueCompFor(game){
  const cid=game&&game.competitionId;
  if(!cid) return null;
  const own=await ov2StatsGroups(cid);
  if(ov2GoalsTable(own.groups)) return {id:cid, data:own};
  let country=null;
  try{
    const d=await fetchJson(API_BASE+'/competitions/?'+COMMON+'&competitions='+cid, 60*60*1000);
    const c=(d&&d.competitions||[]).find(x=>String(x.id)===String(cid));
    country=c&&c.countryId;
  }catch(e){}
  if(country==null || Number(country)<=0) return null;
  try{
    const d=await fetchJson(API_BASE+'/competitions/?'+COMMON+'&countries='+country+'&sports=1', 60*60*1000);
    const list=(d&&d.competitions||[]).filter(c=>String(c.id)!==String(cid) && Number(c.countryId)===Number(country));
    const top=list.filter(c=>/ליגת העל|premier|primera|serie a|bundesliga|ligue 1/i.test(c.name||'') && !/נשים|נוער|women/i.test(c.name||''));
    for(const c of top.concat(list.filter(c=>!top.includes(c))).slice(0,4)){
      const st=await ov2StatsGroups(c.id);
      if(ov2GoalsTable(st.groups)) return {id:c.id, data:st};
    }
  }catch(e){}
  return null;
}
async function ov2FillKeys(slot, g, game){
  const lg=await ov2LeagueCompFor(game);
  if(!lg || !slot.isConnected) return;
  const table=ov2GoalsTable(lg.data.groups);
  const rows=(table&&table.rows)||[];
  const mem=new Map(((game&&game.members)||[]).map(m=>[String(m.id),m]));
  const cards=[];
  for(const side of ['home','away']){
    const comp=side==='home'?game.homeCompetitor:game.awayCompetitor;
    const teamId=comp&&comp.id;
    const row=rows.find(r=>r&&r.entity&&String(r.entity.competitorId)===String(teamId));
    if(!row) continue;
    const ent=row.entity;
    const aid=ent.id;
    let a=null;
    try{ a=await ov2Athlete(aid); }catch(e){}
    const hs=(a&&a.highlightStats)||[];
    const hit=hs.find(h=>String(h.competitionId)===String(lg.id));
    const val=n=>{ const st=hit&&(hit.stats||[]).find(s=>s.name===n); const v=st?ov2Num(st.value):null; return v; };
    const goalsRaw=row.stats&&row.stats[0]?row.stats[0].value:null;
    const goals=val('שערים')!=null?val('שערים'):(goalsRaw!=null?String(goalsRaw):null);
    const assists=val('בישולים');
    const apps=hit&&(hit.stats||[]).find(s=>s.name==='הופעות');
    const m=[...mem.values()].find(x=>String(x.athleteId)===String(aid) && String(x.competitorId)===String(teamId));
    const p={id:m?m.id:aid, athleteId:aid, name:ent.name, shortName:ent.shortName, positionName:ent.positionName||''};
    const k={p, m:m||null, cat:'', goals:goals!=null?String(goals).replace(/\(.*$/,''):null, assists:assists!=null?String(assists):null, apps:apps?apps.value:null, matchStats:[], score:0, i:0};
    cards.push(ov2KeyCardFromPick(g, game, side, k, lg.id, hit&&hit.seasonNum));
  }
  if(!cards.length || !slot.isConnected) return;
  const name=(lg.data.comp&&lg.data.comp.name)||'';
  const season=ov2SeasonLabel(g.startTime||game.startTime);
  slot.outerHTML='<section class="ov2-card ov2-keys" data-ov2-keys-src="leaders"><div class="ov2-hd"><h3><span class="ov2-hi">'+ov2Ico('users')+'</span>שחקני מפתח</h3>'+
    '<span class="ov2-hd-side">'+esc([name,season].filter(Boolean).join(' · '))+'</span></div>'+
    '<div class="ov2-kp-grid'+(cards.length===2?'':' single')+'">'+cards.join('')+'</div></section>';
}
/* ---------- Who will win ---------- */
function ov2VotesHtml(g, game){
  const pred=(game&&game.promotedPredictions&&game.promotedPredictions.predictions&&game.promotedPredictions.predictions[0])||null;
  if(!pred||!pred.options||pred.options.length<3||!pred.showVotes) return '';
  const byNum={};
  pred.options.forEach(o=>{ byNum[o.num]=o; });
  const pick=(n,idx)=>byNum[n]||pred.options[idx];
  const H=pick(1,0), D=pick(2,1), A=pick(3,2);
  const pct=o=>Math.max(0,Math.min(100,Math.round((o&&o.vote&&o.vote.percentage)||0)));
  const hp=pct(H), dp=pct(D), ap=pct(A);
  if(hp+dp+ap<=0) return '';
  const total=Number(pred.totalVotes)||0;
  return '<section class="ov2-card ov2-votes"><div class="ov2-hd"><h3><span class="ov2-hi">'+ov2Ico('bars')+'</span>'+esc(pred.title||'מי תנצח?')+'</h3>'+
    (total?'<span class="ov2-hd-side">'+total.toLocaleString('he-IL')+' הצבעות</span>':'')+'</div>'+
    '<div class="ov2-seg" aria-hidden="true"><i class="h" style="flex:'+hp+'"></i>'+(dp?'<i class="d" style="flex:'+dp+'"></i>':'')+'<i class="a" style="flex:'+ap+'"></i></div>'+
    '<div class="ov2-vote-grid">'+
      '<div class="ov2-vote h"><b>'+hp+'%</b><span>'+esc(ov2ShortTeam(g.home.name))+'</span></div>'+
      '<div class="ov2-vote d"><b>'+dp+'%</b><span>תיקו</span></div>'+
      '<div class="ov2-vote a"><b>'+ap+'%</b><span>'+esc(ov2ShortTeam(g.away.name))+'</span></div>'+
    '</div></section>';
}

/* ---------- Form ---------- */
function ov2FormHtml(g, h2hGame){
  if(!h2hGame) return '';
  const row=(team, recent)=>{
    const p=recentPulse(recent||[], team.id);
    if(!p.lines.length) return '';
    const chips=p.lines.slice().reverse().map(l=>{
      const lab=l.cls==='w'?'ניצחון':l.cls==='l'?'הפסד':'תיקו';
      const sc=String(l.txt).replace('–','-');
      const oppLogo=l.oppId?'<img class="ov2-chip-opp" src="'+teamLogo(l.oppId,40)+'" alt="" loading="lazy" decoding="async" onerror="this.style.visibility=\'hidden\'">':'';
      return '<span class="ov2-chip '+l.cls+'" title="'+esc(l.opp||'')+'">'+oppLogo+'<b dir="ltr">'+esc(sc)+'</b><i>'+lab+'</i></span>';
    }).join('');
    return '<div class="ov2-form-row"><button type="button" class="ov2-form-team team-open" data-tid="'+(team.id||'')+'" data-tname="'+esc(team.name)+'">'+
      '<img src="'+teamLogo(team.id,64)+'" alt="" loading="lazy" decoding="async" onerror="this.style.visibility=\'hidden\'"><span>'+esc(team.name)+'</span></button>'+
      '<div class="ov2-chips" dir="ltr">'+chips+'</div></div>';
  };
  const h=row(g.home, h2hGame.homeCompetitor&&h2hGame.homeCompetitor.recentGames);
  const a=row(g.away, h2hGame.awayCompetitor&&h2hGame.awayCompetitor.recentGames);
  if(!h && !a) return '';
  return '<section class="ov2-card ov2-form"><div class="ov2-hd"><h3><span class="ov2-hi">'+ov2Ico('pulse')+'</span>כושר נוכחי</h3><span class="ov2-hd-side">5 משחקים אחרונים</span></div>'+h+a+'</section>';
}

/* ---------- Head to head ---------- */
function ov2H2hHtml(g, h2hGame){
  if(!h2hGame) return '';
  const meets=h2hMeetingsOf(g, h2hGame.h2hGames||[]).filter(m=>m.statusGroup==null||m.statusGroup===4);
  if(!meets.length) return '';
  const rec=h2hRecord(meets, g.home.id);
  const n=rec.w+rec.d+rec.l;
  const sorted=meets.slice().sort((x,y)=>new Date(y.startTime||0)-new Date(x.startTime||0));
  const strip=sorted.slice(0,4).reverse().map(m=>{
    const mh=m.homeCompetitor||{}, ma=m.awayCompetitor||{};
    const homeIsCur=String(mh.id)===String(g.home.id);
    const h=homeIsCur?mh:ma, a=homeIsCur?ma:mh;
    const hs=Math.round(Number(h.score)), as=Math.round(Number(a.score));
    const dt=m.startTime?new Date(m.startTime).toLocaleDateString('he-IL',{day:'numeric',month:'numeric',year:'2-digit',timeZone:TZ}):'';
    return '<span class="ov2-hh" title="'+esc([dt,m.competitionDisplayName||''].filter(Boolean).join(' · '))+'">'+
      '<img src="'+teamLogo(a.id,48)+'" alt="'+esc(a.name||'')+'" loading="lazy" decoding="async" onerror="this.style.visibility=\'hidden\'">'+
      '<b dir="ltr">'+as+' : '+hs+'</b>'+
      '<img src="'+teamLogo(h.id,48)+'" alt="'+esc(h.name||'')+'" loading="lazy" decoding="async" onerror="this.style.visibility=\'hidden\'"></span>';
  }).join('');
  return '<section class="ov2-card ov2-h2h"><div class="ov2-hd"><h3><span class="ov2-hi">'+ov2Ico('hist')+'</span>ראש בראש</h3><span class="ov2-hd-side">'+n+' מפגשים</span></div>'+
    '<div class="ov2-h2h-sum">'+
      '<div class="h"><b>'+rec.w+'</b><span>ניצחונות ל'+esc(ov2ShortTeam(g.home.name))+'</span></div>'+
      '<div class="d"><b>'+rec.d+'</b><span>תיקו</span></div>'+
      '<div class="a"><b>'+rec.l+'</b><span>ניצחונות ל'+esc(ov2ShortTeam(g.away.name))+'</span></div>'+
    '</div>'+
    (strip?'<div class="ov2-h2h-strip" dir="ltr">'+strip+'</div>':'')+
  '</section>';
}

/* ---------- Odds ---------- */
function ov2OddsHtml(g, game){
  let h=null,d=null,a=null;
  const bo=(game&&game.bestOdds&&game.bestOdds[0])||null;
  if(bo&&bo.options&&bo.options.length>=3){
    const o=bo.options;
    const f=x=>x&&x.rate&&x.rate.decimal!=null?x.rate.decimal:null;
    const byName={}; o.forEach(x=>{ byName[String(x.name||'').trim()]=x; });
    h=f(byName['1']||o[0]); d=f(byName['X']||o[1]); a=f(byName['2']||o[2]);
  }else if(g.odds){
    h=g.odds.home; d=g.odds.draw; a=g.odds.away;
  }
  if(h==null&&d==null&&a==null) return '';
  const v=x=>x==null?'—':esc(String(x));
  return '<section class="ov2-card ov2-odds"><div class="ov2-hd"><h3><span class="ov2-hi">'+ov2Ico('trend')+'</span>יחסי הימורים</h3></div>'+
    '<div class="ov2-odds-grid">'+
      '<div class="ov2-odd"><span>'+esc(ov2ShortTeam(g.home.name))+'</span><b>'+v(h)+'</b></div>'+
      '<div class="ov2-odd"><span>תיקו</span><b>'+v(d)+'</b></div>'+
      '<div class="ov2-odd"><span>'+esc(ov2ShortTeam(g.away.name))+'</span><b>'+v(a)+'</b></div>'+
    '</div></section>';
}


/* ---------- v2: coaches + broadcast crew ---------- */
function ov2CoachOf(game, side){
  const comp=game&&game[side+'Competitor'];
  const lu=comp&&comp.lineups;
  const members=(lu&&(lu.members||lu.athletes))||[];
  const st=m=>Number(m.statusId??m.status??0);
  const list=members.filter(m=>st(m)===4||/Management|מאמן|Coach/i.test(m.statusText||'')||(m.formation&&/מאמן|Coach/i.test(m.formation.name||'')));
  if(!list.length) return null;
  const raw=list.find(m=>m.formation&&/מאמן|Coach|Manager/i.test((m.formation.name||'')+' '+(m.formation.shortName||'')))||list[0];
  const mem=((game&&game.members)||[]).find(x=>String(x.id)===String(raw.id))||{};
  if(mem.competitorId && comp.id && String(mem.competitorId)!==String(comp.id)) return null;
  const name=mem.name||raw.name||'';
  if(!name) return null;
  return {aid:mem.athleteId||raw.athleteId||'', name, role:(raw.formation&&raw.formation.name)||'מאמן'};
}
function ov2CoachSideHtml(g, game, side){
  const c=ov2CoachOf(game, side);
  if(!c) return '<div class="ov2-coach empty" aria-hidden="true"></div>';
  const team=side==='home'?g.home:g.away;
  const rgb=ov2TeamColor(team, side==='home'?'#3fbf5a':'#4f7cff');
  const init=esc(String(c.name).split(/\s+/).map(w=>w[0]||'').join('').slice(0,2)||'?');
  const src=c.aid?'https://imagescache.365scores.com/image/upload/f_png,w_300,h_300,c_limit/Athletes/'+c.aid:'';
  return '<button type="button" class="ov2-coach player-open" data-side="'+side+'" data-aid="'+c.aid+'" data-aname="'+esc(c.name)+'" data-role="coach" '+
    'style="--kp-bg1:'+ov2Tint(rgb,.36)+';--kp-bg2:'+ov2Tint(rgb,.08)+';--kp-acc:'+ov2Accent(rgb)+'">'+
    '<span class="ov2-coach-ph"><span class="ov2-coach-init">'+init+'</span>'+
    (src?'<img class="ov2-coach-img" crossorigin="anonymous" src="'+src+'" alt="'+esc(c.name)+'" loading="lazy" decoding="async" onerror="this.remove()">':'')+'</span>'+
    '<span class="ov2-coach-txt"><b>'+esc(c.name)+'</b><span><img src="'+teamLogo(team.id,48)+'" alt="" loading="lazy" decoding="async" onerror="this.style.display=\'none\'">'+esc(c.role)+' · '+esc(ov2ShortTeam(team.name))+'</span></span>'+
  '</button>';
}
function ov2CoachesHtml(g, game){
  if(!game) return '';
  const h=ov2CoachOf(game,'home'), a=ov2CoachOf(game,'away');
  if(!h && !a) return '';
  return '<section class="ov2-card ov2-coaches"><div class="ov2-hd"><h3><span class="ov2-hi">'+ov2Ico('coach')+'</span>מאמני הקבוצות</h3></div>'+
    '<div class="ov2-coach-grid'+(h&&a?'':' single')+'">'+(h?ov2CoachSideHtml(g, game, 'home'):'')+(a?ov2CoachSideHtml(g, game, 'away'):'')+'</div></section>';
}
/* צוות שידור — רק למשחקים שמופיעים כאן במפורש */
const BROADCAST_CREW_BY_GAME={
  '4739255':[
    {role:'שדרן', names:['עמיחי שפיגלר']},
    {role:'פרשן', names:['אלי גוטמן']},
    {role:'באולפן', names:['שרון פרי','איתי שכטר','טל בן חיים']}
  ]
};
function ov2CrewHtml(g){
  const rows=BROADCAST_CREW_BY_GAME[String(g.id)];
  if(!rows||!rows.length) return '';
  const tv=tvsOf(g).length?'<div class="ov2-crew-tv">'+tvHtml(g)+'</div>':'';
  return '<section class="ov2-card ov2-crew"><div class="ov2-hd"><h3><span class="ov2-hi">'+ov2Ico('mic')+'</span>צוות השידור</h3>'+tv+'</div>'+
    '<div class="ov2-crew-rows">'+rows.map(r=>'<div class="ov2-crew-row"><span class="ov2-crew-role">'+esc(r.role)+'</span><span class="ov2-crew-names">'+
      r.names.map(n=>'<span class="ov2-crew-pill">'+esc(n)+'</span>').join('')+'</span></div>').join('')+'</div></section>';
}

/* ---------- v169: עדכונים מהשטח — short sourced flashes about this match ---------- */
const MU_FEEDS=[
  {src:'ספורט 5', kind:'newsroom', url:'https://www.sport5.co.il/Ajax/GetNewsRoom.aspx?mode='},
  {src:'ONE', kind:'rss', url:'https://www.one.co.il/rss'},
  {src:'וואלה ספורט', kind:'rss', url:'https://rss.walla.co.il/feed/156'},
  {src:'ynet ספורט', kind:'rss2json', url:'https://www.ynet.co.il/Integration/StoryRss3.xml'},
  {src:'365Scores', kind:'365', url:''},
];
const MU_SRC_CLASS={'ספורט 5':'s5','ONE':'one','וואלה ספורט':'walla','ynet ספורט':'ynet','365Scores':'s365'};
const muCache=new Map();
const MU_BASKET=/יורוליג|יורוקאפ|כדורסל|פרקט|גארד|סנטר|ריבאונד|ריב'|אסיסט|אס'|שלשה|שלשות|נק'|נקודות|הרבע|רבע ראשון|ספסל|NBA|קטש|בולדווין|מיציץ|באטלר|סורקין|וואלאס|נס ציונה|היכל|BCL/;
const MU_OTHER=/נוער|נערים|נערות|נשים|ילדים/;
const MU_OTHER_DERBY=/חיפה|חיפאי|ירושלים|ירושלמי|באר שבע|ב"ש|פתח תקו|נתניה|אשדוד|סכנין|חדרה|רעננה|ריינג|סלטיק|סקוטל|גלאזגו|גלזגו|מנצ'סטר|לונדון|מילאנו|מדריד|רומא|איסטנבול|בלגרד|אתונה|שנים אחרי/;
const MU_CITY_ADJ={'תל אביב':'תל אביבי','חיפה':'חיפאי','ירושלים':'ירושלמי','באר שבע':'באר שבעי','פתח תקווה':'פתח תקוואי','פתח תקוה':'פתח תקוואי'};
function muNorm(s){
  return String(s||'').replace(/[\u0591-\u05C7]/g,'').replace(/[\u05F4\u05F3"״׳`]/g,'"').replace(/[\u2010-\u2015]/g,'-').replace(/\s+/g,' ').trim();
}
function muTeamForms(name){
  const n=muNorm(name);
  const out=new Set();
  if(!n) return out;
  out.add(n);
  if(/תל אביב/.test(n)) out.add(n.replace(/תל אביב/g,'ת"א'));
  if(/פתח תקווה/.test(n)) out.add(n.replace(/פתח תקווה/g,'פתח תקוה'));
  if(/פתח תקוה/.test(n)) out.add(n.replace(/פתח תקוה/g,'פתח תקווה'));
  if(/פתח תקוו?ה/.test(n)) out.add(n.replace(/פתח תקוו?ה/g,'פ"ת'));
  if(/באר שבע/.test(n)){ out.add(n.replace(/באר שבע/g,'ב"ש')); out.add(n.replace(/באר שבע/g,'באר-שבע')); }
  return out;
}
function muHas(text, forms){
  for(const f of forms){
    let i=text.indexOf(f);
    while(i>=0){
      const before=i>0?text[i-1]:' ', after=text[i+f.length]||' ';
      const pre=(text.slice(Math.max(0,i-4),i).match(/(?:^|[^\u0590-\u05FF])([ובלהמשכ]{1,2})$/)||[])[1];
      if((!/[\u0590-\u05FF]/.test(before) || (pre&&f.length>=4)) && !/[\u0590-\u05FF]/.test(after)) return true;
      i=text.indexOf(f,i+1);
    }
  }
  return false;
}
function muCity(name){
  const n=muNorm(name);
  const m=n.match(/^(?:הפועל|מכבי|בית"ר|בני|עירוני)\s+(.+)$/);
  return m?m[1]:'';
}
function muContext(g, game){
  const home=(game&&game.homeCompetitor)||{}, away=(game&&game.awayCompetitor)||{};
  const hn=home.name||(g.home&&g.home.name)||'', an=away.name||(g.away&&g.away.name)||'';
  const derby=[];
  const ch=muCity(hn), ca=muCity(an);
  if(ch && ch===ca){
    const adj=MU_CITY_ADJ[ch];
    if(adj) derby.push('דרבי ה'+adj);
    derby.push('דרבי '+ch);
  }
  const kick=g.startTime?new Date(g.startTime).getTime():NaN;
  const sportId=(game&&game.sportId)||g.sportId||1;
  const known=/דרבי|קלאסיק/.test(homeDerby({home:{name:hn},away:{name:an}}));
  return {H:muTeamForms(hn),A:muTeamForms(an),derby:derby.map(muNorm),isDerby:!!(derby.length||known),kick,sportId};
}
function muRelevant(it, ctx){
  const title=muNorm(it.title), desc=muNorm(it.desc||'');
  const all=title+' '+desc;
  if(MU_OTHER.test(all)) return 0;
  if(ctx.sportId===1 && MU_BASKET.test(all)) return 0;
  const hT=muHas(title,ctx.H), aT=muHas(title,ctx.A);
  const hA=hT||muHas(all,ctx.H), aA=aT||muHas(all,ctx.A);
  const derbyNamed=ctx.derby.some(d=>all.includes(d));
  const derbyAny=/דרבי/.test(all);
  if(hA && aA) return 3;
  if(derbyNamed) return 3;
  if(derbyAny && ctx.isDerby && (hT||aT)) return 2;
  /* bare «הדרבי» (e.g. Sport5: «340 שוטרים ו-500 מאבטחים ילוו את הדרבי»): only on a same-city derby,
     and only if no other derby/city/foreign club is named */
  if(derbyAny && ctx.derby.length && !MU_OTHER_DERBY.test(all)) return 2;
  if((hT||aT) && it.kind==='newsroom' && /סגל|הרכב|פצוע|פציעה|יחסר|ייעדר|כשיר|מורחק|שוטר|מאבטח|כרטיסים|אוהדים/.test(title)) return 1;
  return 0;
}
function muIlDate(daysAgo){
  const d=new Date(Date.now()-daysAgo*86400000);
  return new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Jerusalem',day:'2-digit',month:'2-digit',year:'numeric'}).format(d).replace(/\//g,'.');
}
function muIlStamp(dateStr, timeStr){
  const dm=String(dateStr||'').match(/(\d{2})\.(\d{2})\.(\d{4})/);
  const tm=String(timeStr||'').match(/(\d{1,2}):(\d{2})/);
  if(!dm||!tm) return null;
  const guess=Date.UTC(+dm[3],+dm[2]-1,+dm[1],+tm[1],+tm[2]);
  const fmt=new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Jerusalem',hour12:false,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
  const parts=Object.fromEntries(fmt.formatToParts(new Date(guess)).map(x=>[x.type,x.value]));
  const asUTC=Date.UTC(+parts.year,+parts.month-1,+parts.day,(+parts.hour)%24,+parts.minute);
  return new Date(guess-(asUTC-guess));
}
async function muGet(url, ms){
  const ctrl=new AbortController();
  const t=setTimeout(()=>ctrl.abort(), ms||7000);
  try{
    const r=await fetch(url,{signal:ctrl.signal});
    if(!r.ok) throw new Error('HTTP '+r.status);
    return await r.text();
  } finally { clearTimeout(t); }
}
function muParseNewsroom(html){
  const doc=new DOMParser().parseFromString(html,'text/html');
  const out=[];
  let date='';
  doc.querySelectorAll('.newsroom-date, .container-message').forEach(el=>{
    if(el.classList.contains('newsroom-date')){ date=(el.getAttribute('data')||el.textContent||'').trim(); return; }
    const row=el.querySelector('.newsroom-row');
    const id=row&&row.getAttribute('title');
    const ct=el.querySelector('.content-text');
    if(!id||!ct) return;
    const clone=ct.cloneNode(true);
    clone.querySelectorAll('img,video,iframe,.content-img').forEach(x=>x.remove());
    const text=decodeEntities(clone.textContent||'');
    if(!text) return;
    let label=date;
    if(/^היום/.test(label)) label=muIlDate(0);
    else if(/^אתמול/.test(label)) label=muIlDate(1);
    else if(/^שלשום/.test(label)) label=muIlDate(2);
    const time=(el.querySelector('.newsroom-time')||{}).textContent||'';
    const a=ct.querySelector('a[href^="http"]');
    out.push({src:'ספורט 5', kind:'newsroom', title:text, desc:'', link:a?a.href:'https://www.sport5.co.il/NewsRoom#nr'+id, date:muIlStamp(label,time)});
  });
  return out;
}
function muParseRss(xml, src){
  const doc=new DOMParser().parseFromString(xml,'text/xml');
  const out=[];
  doc.querySelectorAll('item').forEach(it=>{
    const title=decodeEntities((it.querySelector('title')||{}).textContent||'');
    if(!title) return;
    let link=((it.querySelector('link')||{}).textContent||'').trim();
    link=link.replace(/([?&])ref=rss(&|$)/,'$1').replace(/[?&]$/,'');
    const pub=(it.querySelector('pubDate')||{}).textContent||'';
    const desc=decodeEntities(String((it.querySelector('description')||{}).textContent||'').replace(/<[^>]+>/g,' '));
    const cats=[...it.querySelectorAll('category')].map(c=>c.textContent||'').join(' ');
    const d=pub?new Date(pub):null;
    out.push({src, kind:'rss', title, desc:desc+' '+cats+' '+link, link:link||'#', date:d&&!isNaN(d)?d:null});
  });
  return out;
}
async function muFeed(f){
  try{
    if(f.kind==='newsroom') return muParseNewsroom(await muGet(f.url,8000));
    if(f.kind==='rss') return muParseRss(await muGet(f.url,7000), f.src);
    if(f.kind==='rss2json'){
      try{
        const j=JSON.parse(await muGet('https://api.rss2json.com/v1/api.json?rss_url='+encodeURIComponent(f.url)+'&_='+Math.floor(Date.now()/300000),5000));
        if(j&&j.status==='ok'&&Array.isArray(j.items)) return j.items.filter(x=>x.title).map(x=>{
          const d=x.pubDate?new Date(String(x.pubDate).replace(' ','T')+'Z'):null;
          const desc=decodeEntities(String(x.description||x.content||'').replace(/<[^>]+>/g,' '));
          return {src:f.src, kind:'rss', title:decodeEntities(x.title), desc:desc+' '+(x.link||''), link:x.link||'#', date:d&&!isNaN(d)?d:null};
        });
      }catch(e){}
      try{ return muParseRss(await muGet('https://corsproxy.io/?url='+encodeURIComponent(f.url),4000), f.src); }catch(e){}
      return [];
    }
    if(f.kind==='365'){
      const d=await fetchJson(API_BASE+'/news/?'+COMMON+'&sports=1', 3*60*1000);
      const srcMap=new Map((d.newsSources||[]).map(s=>[s.id,s.name]));
      return (d.news||[]).map(it=>{
        let src=srcMap.get(it.sourceId)||'365Scores';
        if(/walla/i.test(src)) src='וואלה ספורט';
        else if(/sport5/i.test(src)) src='ספורט 5';
        else if(/ynet/i.test(src)) src='ynet ספורט';
        else if(/\bone\b/i.test(src)) src='ONE';
        const dt=it.publishDate?new Date(it.publishDate):null;
        let link=it.url||'#';
        try{ const u=new URL(link); [...u.searchParams.keys()].filter(k=>/^utm_/i.test(k)).forEach(k=>u.searchParams.delete(k)); link=u.toString().replace(/\?$/,''); }catch(e){}
        return {src, kind:'365', title:decodeEntities(it.title||''), desc:'', link, date:dt&&!isNaN(dt)?dt:null};
      }).filter(x=>x.title);
    }
  }catch(e){}
  return [];
}
function muShort(t){
  t=String(t||'').replace(/\s+/g,' ').trim();
  if(t.length<=150) return t;
  const cut=t.slice(0,150);
  const p=Math.max(cut.lastIndexOf('. '),cut.lastIndexOf(', '),cut.lastIndexOf(' '));
  return cut.slice(0,p>90?p:150).replace(/[,.:;\s]+$/,'')+'…';
}
function muTokens(t){
  return new Set(muNorm(t).replace(/[^\u0590-\u05FFa-zA-Z0-9" ]/g,' ').split(' ').filter(w=>w.length>2));
}
function muSimilar(a,b){
  const A=muTokens(a), B=muTokens(b);
  if(!A.size||!B.size) return false;
  let n=0; A.forEach(w=>{ if(B.has(w)) n++; });
  return n/Math.min(A.size,B.size)>=0.6;
}
function muLinkKey(u){
  try{ const x=new URL(u); x.searchParams.delete('utm_source'); x.searchParams.delete('utm_medium'); x.searchParams.delete('utm_campaign'); return (x.hostname.replace(/^www\./,'')+x.pathname).replace(/\/$/,''); }catch(e){ return String(u||''); }
}
async function muLoad(g, game){
  const key=String(g.id);
  const hit=muCache.get(key);
  if(hit && Date.now()-hit.t<3*60*1000) return hit.p;
  const p=(async()=>{
    const ctx=muContext(g, game);
    if(!isFinite(ctx.kick)) return [];
    const batches=await Promise.all(MU_FEEDS.map(muFeed));
    const from=ctx.kick-48*3600000;
    const to=Math.min(Date.now()+5*60000, ctx.kick+(g.isDone?4:8)*3600000);
    let items=batches.flat().filter(it=>it.date && it.date.getTime()>=from && it.date.getTime()<=to);
    items=items.map(it=>({...it, score:muRelevant(it, ctx)})).filter(it=>it.score>0);
    items.sort((a,b)=>b.date-a.date);
    const out=[];
    for(const it of items){
      const k=muLinkKey(it.link);
      if(out.some(o=>muLinkKey(o.link)===k || muSimilar(o.title,it.title))) continue;
      out.push(it);
      if(out.length>=5) break;
    }
    return out;
  })().catch(()=>[]);
  muCache.set(key,{t:Date.now(),p});
  return p;
}
function muWhen(d){
  if(!d) return '';
  const m=Math.round((Date.now()-d.getTime())/60000);
  if(m<24*60) return timeAgo(d);
  const hm=new Intl.DateTimeFormat('he-IL',{timeZone:'Asia/Jerusalem',hour:'2-digit',minute:'2-digit',hour12:false}).format(d);
  const dd=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Jerusalem',day:'2-digit',month:'2-digit',year:'numeric'}).format(d).replace(/\//g,'.');
  if(dd===muIlDate(1)) return 'אתמול '+hm;
  return dd.slice(0,5)+' '+hm;
}
function ov2CupBracketShell(g, game){
  if(!g || !g.competitionId || !game || game.hasStandings===true) return '';
  return '<div class="ov2-cup-slot" data-ov2-cup="'+g.id+'" hidden></div>';
}
async function ov2FillCupBracket(slot, g, game){
  if(!slot || !g || !game || !g.competitionId) return;
  const cid=g.competitionId;
  const st=await fetchStandings(cid, false).catch(()=>null);
  if(st && st.length) return;
  const curSeason=game.seasonNum;
  const curStage=game.stageNum;
  if(curStage==null) return;
  const fixData=await fetchJson(API_BASE+'/games/fixtures/?'+COMMON+'&competitions='+cid, 5*60*1000).catch(()=>null);
  const games=(fixData&&Array.isArray(fixData.games))?fixData.games:[];
  const hid=g.home&&g.home.id, aid=g.away&&g.away.id;
  const nextStages=games.filter(m=>{
    if(!m || m.stageNum==null) return false;
    if(curSeason!=null && m.seasonNum!=null && Number(m.seasonNum)!==Number(curSeason)) return false;
    return Number(m.stageNum)>Number(curStage);
  }).sort((a,b)=>Number(a.stageNum)-Number(b.stageNum));
  const nextMatch=nextStages.find(m=>
    cupMatchesTeam(m.homeCompetitor, hid, g.home&&g.home.name) ||
    cupMatchesTeam(m.awayCompetitor, hid, g.home&&g.home.name) ||
    cupMatchesTeam(m.homeCompetitor, aid, g.away&&g.away.name) ||
    cupMatchesTeam(m.awayCompetitor, aid, g.away&&g.away.name)
  ) || null;
  if(!nextMatch || !slot.isConnected) return;
  const compName=(LEAGUES[cid]&&LEAGUES[cid].name)||g.competition||'גביע';
  const treeHtml=cupBracketTreeHtml(g, game, nextMatch, compName);
  if(!treeHtml) return;
  slot.outerHTML='<div class="ov2-cup-slot"><button type="button" class="ov2-cup-tree-btn" data-ov2-open-draw="1" aria-label="פתח את תרשים ההגרלה המלא">'+
    treeHtml+
    '<span class="ov2-cup-more">לתרשים ההגרלה המלא ←</span></button></div>';
}
document.addEventListener('click', e=>{
  const btn=e.target.closest('[data-ov2-open-draw]');
  if(!btn) return;
  const wrap=btn.closest('.fx-wrap')||sheet;
  const tabBtn=wrap&&wrap.querySelector('[data-fx-tab="table"]');
  if(!tabBtn) return;
  tabBtn.click();
  let tries=0;
  const go=()=>{
    const el=document.getElementById('cup-sec-draw');
    if(el && sheet){
      sheet.scrollTo({top:Math.max(0, el.offsetTop-(sheet.querySelector('.mtop')?114:68)), behavior:'smooth'});
      return;
    }
    if(++tries<40) setTimeout(go, 120);
  };
  setTimeout(go, 120);
});
function ov2UpdatesShell(g){
  return '<section class="ov2-card ov2-upd" data-ov2-upd="'+g.id+'" hidden></section>';
}
function muItemHtml(it){
  const cls=MU_SRC_CLASS[it.src]||'gen';
  const href=/^https?:\/\//.test(it.link)?it.link:'#';
  return '<a class="ov2-upd-item" href="'+esc(href)+'" target="_blank" rel="noopener noreferrer">'+
    '<span class="ov2-upd-dot" aria-hidden="true"></span>'+
    '<span class="ov2-upd-body"><span class="ov2-upd-txt" dir="auto">'+esc(muShort(it.title))+'</span>'+
    '<span class="ov2-upd-meta"><span class="ov2-upd-src '+cls+'">'+esc(it.src)+'</span>'+
    (it.date?'<time class="ov2-upd-time" datetime="'+it.date.toISOString()+'">'+esc(muWhen(it.date))+'</time>':'')+'</span></span>'+
    '<span class="ov2-upd-go" aria-hidden="true">‹</span></a>';
}
function muCardHtml(items){
  const ico='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg>';
  const chev='<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 7.5 10 12.5 15 7.5"/></svg>';
  const hasMore=items.length>1;
  const hdInner='<h3><span class="ov2-hi">'+ico+'</span>עדכונים מהשטח</h3>'+
    '<span class="ov2-hd-side ov2-upd-count"><i class="ov2-upd-live"></i><span>'+(items.length===1?'עדכון 1':items.length+' עדכונים')+'</span>'+
    (hasMore?'<span class="ov2-upd-chev" aria-hidden="true">'+chev+'</span>':'')+'</span>';
  const hd=hasMore
    ?'<button type="button" class="ov2-hd ov2-upd-hd" data-ov2-upd-toggle aria-expanded="false">'+hdInner+'</button>'
    :'<div class="ov2-hd">'+hdInner+'</div>';
  const rest=hasMore?'<div class="ov2-upd-more" style="max-height:0"><div class="ov2-upd-more-in">'+items.slice(1).map(muItemHtml).join('')+'</div></div>':'';
  return hd+'<div class="ov2-upd-list">'+muItemHtml(items[0])+rest+'</div>';
}

function ov2OverviewHtml(g, game, bundle, events, meta){
  const h2hGame=bundle&&bundle.h2hGame;
  let extra='';
  if(meta && /גומלין|קהל:/.test(meta)){
    const keep=(meta.match(/<div class="m-row">(?:(?!<\/div>).)*(?:גומלין|קהל:)(?:(?!<\/div>).)*<\/div>/g)||[]).join('');
    if(keep) extra='<div class="glass fx-meta ov2-extra">'+keep+'</div>';
  }
  return '<div class="ov2" data-ov2="'+g.id+'">'+
    (events||'')+
    ov2WeatherShell(g)+
    ov2RefShell(g, game)+
    ov2CupBracketShell(g, game)+
    ov2UpdatesShell(g)+
    ov2KeysHtml(g, game)+
    ov2CoachesHtml(g, game)+
    ov2CrewHtml(g)+
    ov2VotesHtml(g, game)+
    ov2FormHtml(g, h2hGame)+
    ov2H2hHtml(g, h2hGame)+
    ov2OddsHtml(g, game)+
    extra+
  '</div>';
}
function mtopHtml(g, ready){
  /* v193: back + one share control in a top bar. Kept outside .ov2-hero so the share images stay identical. */
  const gid=g&&g.id!=null?g.id:'';
  const back='<button type="button" class="mtop-btn mtop-back" data-mtop-act="back" aria-label="חזרה"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></button>';
  if(!ready) return '<div class="mtop" data-mtop="'+esc(String(gid))+'">'+back+'</div>';
  const title=esc(ov2ShortTeam(g.home.name)+' – '+ov2ShortTeam(g.away.name));
  const item=(attrs,ico,lab)=>'<button type="button" role="menuitem" class="mtop-item '+attrs+'>'+ov2Ico(ico)+'<span>'+lab+'</span></button>';
  return '<div class="mtop" data-mtop="'+gid+'" data-ov2-actions="'+gid+'">'+back+
    '<span class="mtop-title">'+title+'</span>'+
    '<button type="button" class="mtop-btn mtop-share" data-mtop-act="menu" aria-label="שיתוף" aria-haspopup="menu" aria-expanded="false">'+ov2Ico('share')+'</button>'+
    '<div class="mtop-menu" role="menu" hidden>'+
      item('" data-ov2-act="share"','share','שיתוף המשחק')+
      item('" data-ov2-act="save"','save','שמירת תמונות')+
      item('js-tab-share" data-share="stats" hidden','bars','שיתוף נתונים')+
      item('js-tab-share" data-share="lineup" hidden','users','שיתוף הרכב')+
    '</div></div>';
}
function ov2FootHtml(){
  return '<div class="ov2-foot"><b>sportbblive.com</b><span>נתונים: 365Scores · תחזית מזג אוויר: Open-Meteo</span></div>';
}

/* ---------- Async hydration ---------- */
function ov2CountryFlag(c){
  if(!c) return '';
  const slug=String(c.slug||'').toLowerCase();
  const id=Number(c.id)||0;
  if(slug==='england' || id===1) return '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}';
  if(slug==='scotland' || id===22) return '\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}';
  if(slug==='wales' || id===23) return '\u{1F3F4}\u{E0067}\u{E0062}\u{E0077}\u{E006C}\u{E0073}\u{E007F}';
  if(slug==='northern-ireland' || id===24) return '\u{1F1EC}\u{1F1E7}';
  let code=String(c.code||'').trim().toUpperCase();
  if(code==='UK') code='GB';
  if(/^[A-Z]{2}$/.test(code)) return String.fromCodePoint(0x1F1E6+code.charCodeAt(0)-65, 0x1F1E6+code.charCodeAt(1)-65);
  return '';
}
function ov2Athlete(aid){
  return ov2Memo(ov2AthCache, String(aid), ()=>fetchJson(API_BASE+'/athletes/?'+COMMON+'&athletes='+aid+'&fullDetails=true', 300000).then(d=>{
    const a=d&&d.athletes&&d.athletes[0]||null;
    if(a && d.countries && a.nationalityId){
      const c=d.countries.find(x=>x && x.id===a.nationalityId && !x.isNotReal && !x.isInternational);
      if(c && c.name) a._natCountry={id:c.id, name:String(c.name).trim(), slug:String(c.nameForURL||'').toLowerCase(), code:String(c.code||'').toUpperCase()};
    }
    return a;
  }));
}
async function ov2Geo(game){
  const v=(game&&game.venue)||{};
  const key=String(v.id||'')+'|'+(v.shortName||v.name||'');
  return ov2Memo(ov2GeoCache, key, async()=>{
    const slug=String(v.shortName||'').replace(/-/g,' ').trim();
    const heb=String(v.name||'').trim();
    const tries=[];
    if(slug && /[a-z]/i.test(slug)) tries.push(['en', slug+(/(stadium|arena|park|stadion|estadio|stade|ground)/i.test(slug)?'':' stadium')]);
    if(heb) tries.push(['he', heb]);
    for(const [lang,q] of tries){
      try{
        const d=await ov2FetchJson('https://'+lang+'.wikipedia.org/w/api.php?origin=*&action=query&format=json&generator=search&gsrlimit=4&gsrsearch='+encodeURIComponent(q)+'&prop=coordinates|description', 6000);
        const pages=Object.values((d&&d.query&&d.query.pages)||{}).sort((a,b)=>(a.index||0)-(b.index||0));
        for(const p of pages){
          const desc=String(p.description||'');
          const isStadium=lang==='he'?/אצטדיון|stadium/i.test(p.title+' '+desc):/stadium|ground|arena/i.test(desc)||/stadium/i.test(p.title);
          if(!isStadium || !p.coordinates || !p.coordinates[0]) continue;
          // וידוא התאמה: לפחות מילה משמעותית אחת משותפת
          const words=q.toLowerCase().replace(/stadium|אצטדיון|איצטדיון|estadio|de|the/g,' ').split(/\s+/).filter(w=>w.length>=3);
          const title=String(p.title||'').toLowerCase();
          if(words.length && !words.some(w=>title.includes(w))) continue;
          return {lat:p.coordinates[0].lat, lon:p.coordinates[0].lon};
        }
      }catch(e){}
    }
    return null;
  });
}
async function ov2Weather(g, game){
  if(!g.startTime || g.isDone) return null;
  const dt=new Date(g.startTime);
  const days=(dt-Date.now())/864e5;
  if(days>14 || days<-1) return null;
  const geo=await ov2Geo(game);
  if(!geo) return null;
  const dateStr=new Intl.DateTimeFormat('en-CA',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit'}).format(dt);
  const hour=new Intl.DateTimeFormat('en-GB',{timeZone:TZ,hour:'2-digit',hour12:false}).format(dt).replace('24','00');
  const key=geo.lat.toFixed(3)+','+geo.lon.toFixed(3)+'|'+dateStr+'T'+hour;
  return ov2Memo(ov2WxCache, key, async()=>{
    const u='https://api.open-meteo.com/v1/forecast?latitude='+geo.lat+'&longitude='+geo.lon+'&hourly=temperature_2m,precipitation_probability,wind_speed_10m,weather_code,is_day&timezone='+encodeURIComponent(TZ)+'&start_date='+dateStr+'&end_date='+dateStr+'&wind_speed_unit=kmh';
    const d=await ov2FetchJson(u, 7000);
    const H=d&&d.hourly; if(!H||!Array.isArray(H.time)) return null;
    let idx=H.time.findIndex(t=>t.slice(0,13)===(dateStr+'T'+hour));
    if(idx<0) return null;
    const temp=H.temperature_2m&&H.temperature_2m[idx];
    if(temp==null) return null;
    return {temp:Math.round(temp), rain:H.precipitation_probability?H.precipitation_probability[idx]:null, wind:H.wind_speed_10m?H.wind_speed_10m[idx]:null, code:H.weather_code?H.weather_code[idx]:null, isDay:H.is_day?H.is_day[idx]===1:true};
  });
}
function ov2ImgOk(url){
  return new Promise(res=>{
    const im=new Image();
    im.onload=()=>res(im.naturalWidth>10?im:null);
    im.onerror=()=>res(null);
    im.src=url;
  });
}
function ov2Cutout(img){
  const key=img.currentSrc||img.src;
  if(ov2CutCache.has(key)) return ov2CutCache.get(key);
  let out=null;
  try{
    const w=img.naturalWidth, h=img.naturalHeight;
    const c=document.createElement('canvas'); c.width=w; c.height=h;
    const ctx=c.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(img,0,0);
    const id=ctx.getImageData(0,0,w,h), d=id.data;
    const at=(x,y)=>(y*w+x)*4;
    // צבע רקע: החציון של הפיקסלים לאורך השוליים העליונים והצדדיים (החלק התחתון לרוב חולצה)
    const samples=[];
    for(let x=0;x<w;x++) samples.push(at(x,0), at(x,1));
    for(let y=0;y<Math.round(h*0.6);y++) samples.push(at(0,y), at(1,y), at(w-1,y), at(w-2,y));
    const med=k=>{ const arr=samples.map(i=>d[i+k]).sort((a,b)=>a-b); return arr[Math.floor(arr.length/2)]; };
    const bg=[med(0),med(1),med(2)];
    const dist=(i)=>Math.abs(d[i]-bg[0])+Math.abs(d[i+1]-bg[1])+Math.abs(d[i+2]-bg[2]);
    const uniform=samples.filter(i=>dist(i)<45).length/samples.length;
    if(uniform>0.75){
      const seen=new Uint8Array(w*h);
      const stack=[];
      for(let x=0;x<w;x++){ stack.push(x, (h-1)*w+x); }
      for(let y=0;y<h;y++){ stack.push(y*w, y*w+w-1); }
      let removed=0;
      while(stack.length){
        const p=stack.pop();
        if(seen[p]) continue;
        seen[p]=1;
        const i=p*4;
        if(dist(i)>80) continue;
        d[i+3]=0; removed++;
        const x=p%w, y=(p-x)/w;
        if(x>0) stack.push(p-1);
        if(x<w-1) stack.push(p+1);
        if(y>0) stack.push(p-w);
        if(y<h-1) stack.push(p+w);
      }
      const alpha=new Uint8Array(w*h);
      for(let p=0;p<w*h;p++) alpha[p]=d[p*4+3];
      for(let y=1;y<h-1;y++) for(let x=1;x<w-1;x++){
        const p=y*w+x;
        if(!alpha[p]) continue;
        if(alpha[p-1]&&alpha[p+1]&&alpha[p-w]&&alpha[p+w]) continue;
        const dd=dist(p*4);
        if(dd<170) d[p*4+3]=Math.max(0,Math.min(255,Math.round((dd-50)/120*255)));
      }
      const frac=removed/(w*h);
      if(frac>0.12 && frac<0.92){ ctx.putImageData(id,0,0); out=c.toDataURL('image/png'); }
      else out=null;
    }
  }catch(e){ out=null; }
  ov2CutCache.set(key,out);
  return out;
}
async function ov2HydrateRoot(root){
  if(!root) return;
  const wraps=[...root.querySelectorAll('.fx-wrap[data-gid]')];
  for(const wrap of wraps){
    const gid=String(wrap.dataset.gid);
    const ctx=ov2Store.get(gid);
    if(!ctx) continue;
    const {g, game}=ctx;
    // weather
    const wx=wrap.querySelector('[data-ov2-wx]');
    if(wx && !wx.dataset.done){
      wx.dataset.done='1';
      ov2Weather(g, game).then(w=>{
        if(!w || !wx.isConnected) return;
        const info=ov2WxInfo(w.code, w.isDay);
        const cols=[];
        cols.push('<div class="ov2-wx-col"><div class="ov2-wx-v"><b>'+w.temp+'°C</b><span class="ov2-wx-ico sky">'+ov2Ico(info.i)+'</span></div>'+(info.t?'<div class="ov2-wx-k">'+esc(info.t)+'</div>':'')+'</div>');
        if(w.rain!=null) cols.push('<div class="ov2-wx-col"><div class="ov2-wx-v"><b>'+Math.round(w.rain)+'%</b><span class="ov2-wx-ico rain">'+ov2Ico('rain')+'</span></div><div class="ov2-wx-k">סיכוי לגשם</div></div>');
        if(w.wind!=null) cols.push('<div class="ov2-wx-col"><div class="ov2-wx-v"><b>'+Math.round(w.wind)+' <small>קמ״ש</small></b><span class="ov2-wx-ico wind">'+ov2Ico('wind')+'</span></div><div class="ov2-wx-k">רוח</div></div>');
        wx.innerHTML=cols.join('');
        wx.hidden=false;
      }).catch(()=>{});
    }
    // match updates (v169)
    const up=wrap.querySelector('[data-ov2-upd]');
    if(up && !up.dataset.done){
      up.dataset.done='1';
      muLoad(g, game).then(items=>{
        if(!up.isConnected || !items || !items.length) return;
        up.innerHTML=muCardHtml(items);
        up.hidden=false;
        ov2PrebuildSoon(gid);
      }).catch(()=>{});
    }
    // referee
    const rf=wrap.querySelector('[data-ov2-ref]');
    if(rf && !rf.dataset.done){
      rf.dataset.done='1';
      const off=game&&game.officials&&game.officials[0];
      if(off&&off.athleteId){
        ov2Athlete(off.athleteId).then(a=>{
          if(!rf.isConnected) return;
          if(a){
            if(a.gender===2){ const k=rf.querySelector('.ov2-ref-txt .k'); if(k) k.textContent='שופטת המשחק'; }
            const txt=rf.querySelector('.ov2-ref-txt');
            // v168/v174/v176: show verified origin (flag + Hebrew country) & verifiable age beside referee details
            const nc=a._natCountry||null;
            const natName=(nc&&nc.name)?String(nc.name).trim():'';
            const natFlag=nc?ov2CountryFlag(nc):'';
            const refAge=Number(a.age)||0;
            const hasAge=refAge>=16 && refAge<=90;
            if(txt && (natName || hasAge) && !txt.querySelector('.ov2-ref-meta')){
              const parts=[];
              if(natName) parts.push('<span class="ov2-ref-nat">'+(natFlag?'<span class="ov2-ref-flag" aria-hidden="true">'+natFlag+'</span>':'')+esc(natName)+'</span>');
              if(natName && hasAge) parts.push('<span class="ov2-ref-dot" aria-hidden="true">·</span>');
              if(hasAge) parts.push('<span class="ov2-ref-age">גיל '+esc(String(refAge))+'</span>');
              txt.insertAdjacentHTML('beforeend','<div class="ov2-ref-meta">'+parts.join('')+'</div>');
            }
          }
        }).catch(()=>{});
        ov2ImgOk('https://imagescache.365scores.com/image/upload/f_png,w_150,h_150,c_limit/Athletes/'+off.athleteId).then(im=>{
          if(!im || !rf.isConnected) return;
          const ph=rf.querySelector('.ov2-ref-ph');
          if(ph && !ph.classList.contains('ov2-ref-portrait')){ ph.innerHTML=''; ph.classList.remove('ov2-ref-badge'); ph.classList.add('has-img'); const i=document.createElement('img'); i.src=im.src; i.alt=''; ph.appendChild(i); }
        });
      }
    }
    wrap.querySelectorAll('.ov2-coach-img').forEach(img=>{
      if(img.dataset.done) return;
      img.dataset.done='1';
      const run=()=>{ if(!img.naturalWidth) return; const u=ov2Cutout(img); if(u){ img.src=u; img.classList.add('cut'); } else img.classList.add('boxed'); img.classList.add('ready'); };
      if(img.complete) run(); else img.addEventListener('load', run, {once:true});
    });
    // v168b: key players fallback slot (no 365 topPerformers for this match)
    ov2CheckBroadcastFallback(wrap);
    const cslot=wrap.querySelector('[data-ov2-cup]');
    if(cslot && !cslot.dataset.done){
      cslot.dataset.done='1';
      cslot.dataset.pending='1';
      ov2FillCupBracket(cslot, g, game).catch(()=>{}).then(()=>{ delete cslot.dataset.pending; ov2PrebuildSoon(gid); });
    }
    const kslot=wrap.querySelector('[data-ov2-keys]');
    if(kslot && !kslot.dataset.done){
      kslot.dataset.done='1';
      kslot.dataset.pending='1';
      ov2FillKeys(kslot, g, game).catch(()=>{}).then(()=>{ delete kslot.dataset.pending; ov2ScheduleHydrate(); ov2PrebuildSoon(gid); });
    }
    // key players: yellow cards + cutout
    wrap.querySelectorAll('.ov2-kp').forEach(card=>{
      if(card.dataset.done) return;
      card.dataset.done='1';
      const aid=card.dataset.aid;
      const yel=card.querySelector('.ov2-kp-st[data-k="yellow"]');
      if(aid && yel){
        ov2Athlete(aid).then(a=>{
          if(!a || !card.isConnected) return;
          const hs=(a.highlightStats||[]);
          const hit=hs.find(h=>String(h.competitionId)===String(card.dataset.comp) && (!card.dataset.season || String(h.seasonNum)===String(card.dataset.season)))
                 || hs.find(h=>String(h.competitionId)===String(card.dataset.comp));
          const st=hit&&(hit.stats||[]).find(s=>/צהוב/.test(s.name||''));
          const v=st?ov2Num(st.value):null;
          if(v!=null){ yel.querySelector('b').textContent=v; yel.hidden=false; }
          if(a.jerseyNum!=null && !card.querySelector('.ov2-kp-num')){
            /* מספר חולצה מה-API אם חסר ברשימת החברים */
          }
        }).catch(()=>{});
      }
      const ph=card.querySelector('.ov2-kp-ph');
      if(ph){
        const run=()=>{ if(!ph.naturalWidth) return; const u=ov2Cutout(ph); if(u){ ph.src=u; ph.classList.add('cut'); } else ph.classList.add('boxed'); };
        if(ph.complete) run(); else ph.addEventListener('load', run, {once:true});
      }
    });
  }
}
function ov2ScheduleHydrate(){
  setTimeout(()=>{
    ov2HydrateRoot(sheet);
    ov2HydrateRoot(document.getElementById('featured-box'));
    ov2PrebuildSoon();
  },0);
}
try{
  const ov2Obs=new MutationObserver(()=>{ ov2ScheduleHydrate(); });
  if(sheet) ov2Obs.observe(sheet,{childList:true});
  const fb=document.getElementById('featured-box');
  if(fb) ov2Obs.observe(fb,{childList:true});
}catch(e){}

/* ---------- Bottom actions ---------- */
async function ov2SaveOverview(gid){
  /* v166: saving the overview = the real Match Overview 9:16 Story (never the old canvas card) */
  return ov2ExportOverview(String(gid||''), 'save', null);
}
document.addEventListener('click', e=>{
  const t=e.target.closest('[data-ov2-upd-toggle]');
  if(!t) return;
  e.preventDefault();
  const card=t.closest('.ov2-upd');
  if(!card) return;
  const more=card.querySelector('.ov2-upd-more');
  const open=!card.classList.contains('is-open');
  card.classList.toggle('is-open', open);
  t.setAttribute('aria-expanded', open?'true':'false');
  if(more){
    if(open){
      more.style.maxHeight=more.scrollHeight+'px';
    }else{
      more.style.maxHeight=more.scrollHeight+'px';
      void more.offsetHeight;
      more.style.maxHeight='0px';
    }
  }
  const gid=card.dataset.ov2Upd;
  if(gid) ov2PrebuildSoon(gid);
});
document.addEventListener('click', e=>{
  const b=e.target.closest('[data-ov2-act]');
  if(!b) return;
  e.preventDefault();
  const bar=b.closest('[data-ov2-actions]');
  const gid=bar&&bar.dataset.ov2Actions;
  const act=b.dataset.ov2Act;
  if(act==='close'){ sheetStack.length=0; closeTeam(); }
  else if(act==='share') sbbRunShare(ov2ExportOverview(gid, 'share', b));
  else if(act==='save') sbbRunShare(ov2ExportOverview(gid, 'save', b));
});


/* ===================== v163: שיתוף הסקירה כמסך אייפון 9:16 + טאב LIVE בדף הבית ===================== */
/* ---- Feature 1: export the Match Overview itself (same DOM, same design) into a 1080x1920 PNG ---- */
const ov2ShotCache=new Map();
function ov2IsIOS(){
  const ua=navigator.userAgent||'';
  return /iP(hone|ad|od)/.test(ua) || (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1);
}
async function ov2InlineBackgrounds(root){
  const jobs=[];
  const m=(root.getAttribute('style')||'').match(/--ov2-bg:\s*url\(['"]?([^'")]+)/);
  if(m && !m[1].startsWith('data:')){
    jobs.push((async()=>{
      let u='';
      try{ const im=await ov2WithTimeout(loadShareImg('bg'+m[1], m[1]),6000,null); u=await imgToDataUrl(im); }catch(e){}
      if(!u) u=await ov2FetchImageDataUrl(m[1]);
      if(u) root.style.setProperty('--ov2-bg', "url('"+u+"')");
    })());
  }
  /* v166: any other CSS background url(...) inside the clone -> data URL (same-origin, never taints) */
  root.querySelectorAll('[style*="url("]').forEach(el=>{
    const st=el.getAttribute('style')||'';
    const re=/url\(['"]?([^'")]+)['"]?\)/g; let mm;
    while((mm=re.exec(st))){
      const src=mm[1];
      if(src.startsWith('data:')||src.indexOf('--ov2-bg')>=0) continue;
      jobs.push(ov2FetchImageDataUrl(src).then(u=>{ if(u) el.setAttribute('style', el.getAttribute('style').split(src).join(u)); }).catch(()=>{}));
    }
  });
  await Promise.all(jobs);
}
function ov2ShotKey(sheet){
  const ov=sheet.querySelector('.ov2');
  const hero=sheet.querySelector('.ov2-hero');
  return (hero?hero.outerHTML.length:0)+':'+(ov?(ov.textContent||'').length+':'+ov.querySelectorAll('img').length:'0')+':'+(ov&&ov.querySelector('.ov2-upd.is-open')?'u1':'u0')+':'+(hero?hero.textContent:'');
}
/* v166: the sticky שיתוף/שמירה bar is visible on every match tab. If the overview panel is hidden (e.g. the match opened on הרכב),
   its lazy player/coach photos were never loaded or cut out, so the Story showed blank photos. Load + cut them out before cloning. */
async function ov2EnsureOverviewMedia(sheet){
  const panel=sheet.querySelector('[data-fx-panel="overview"]');
  if(!panel) return;
  const imgs=[...panel.querySelectorAll('img')];
  imgs.forEach(im=>{ if(im.getAttribute('loading')==='lazy') im.setAttribute('loading','eager'); });
  await Promise.all(imgs.map(im=>{
    if(im.complete) return Promise.resolve();
    return ov2WithTimeout(new Promise(res=>{ im.addEventListener('load',res,{once:true}); im.addEventListener('error',res,{once:true}); }),6000,null);
  }));
  panel.querySelectorAll('.ov2-kp-ph').forEach(ph=>{
    if(!ph.naturalWidth || ph.classList.contains('cut') || ph.classList.contains('boxed')) return;
    try{ const u=ov2Cutout(ph); if(u){ ph.src=u; ph.classList.add('cut'); } else ph.classList.add('boxed'); }catch(e){}
  });
  panel.querySelectorAll('.ov2-coach-img').forEach(img=>{
    if(!img.naturalWidth) return;
    if(!img.classList.contains('cut') && !img.classList.contains('boxed')){
      try{ const u=ov2Cutout(img); if(u){ img.src=u; img.classList.add('cut'); } else img.classList.add('boxed'); }catch(e){}
    }
    img.classList.add('ready');
  });
  await Promise.all(imgs.map(im=>{ try{ return im.decode?ov2WithTimeout(im.decode(),3000,null):Promise.resolve(); }catch(e){ return Promise.resolve(); } }));
}
/* v167: html2canvas ignores CSS object-fit, so contain/cover images (team logos, TV channel logos, brand) were drawn STRETCHED.
   Bake the object-fit into the pixels (same box size, same position) so the Story looks exactly like the live screen. */
async function ov2BakeObjectFit(root){
  const imgs=[...root.querySelectorAll('img')];
  imgs.forEach(img=>{
    try{
      const cs=getComputedStyle(img);
      const fit=cs.objectFit;
      if(fit!=='contain'&&fit!=='cover'&&fit!=='scale-down') return;
      if(!img.naturalWidth||!img.naturalHeight) return;
      const r=img.getBoundingClientRect();
      const bw=r.width, bh=r.height;
      if(bw<2||bh<2) return;
      const nr=img.naturalWidth/img.naturalHeight, br=bw/bh;
      if(Math.abs(nr-br)/br<0.02){ img.style.objectFit='fill'; return; }
      const sc=3;
      const c=document.createElement('canvas');
      c.width=Math.round(bw*sc); c.height=Math.round(bh*sc);
      const x=c.getContext('2d');
      x.imageSmoothingEnabled=true; x.imageSmoothingQuality='high';
      let k=(fit==='cover')?Math.max(bw/img.naturalWidth,bh/img.naturalHeight):Math.min(bw/img.naturalWidth,bh/img.naturalHeight);
      if(fit==='scale-down') k=Math.min(1,k);
      const dw=img.naturalWidth*k, dh=img.naturalHeight*k;
      const pos=(cs.objectPosition||'50% 50%').split(' ');
      const pf=(v,free)=>{ if(!v) return 0.5; if(v.endsWith('%')) return parseFloat(v)/100; if(v==='left'||v==='top') return 0; if(v==='right'||v==='bottom') return 1; if(v==='center') return 0.5; const px=parseFloat(v); return free?px/free:0.5; };
      const ox=(bw-dw)*pf(pos[0],bw-dw), oy=(bh-dh)*pf(pos[1],bh-dh);
      x.drawImage(img, ox*sc, oy*sc, dw*sc, dh*sc);
      const u=c.toDataURL('image/png');
      img.src=u; img.style.objectFit='fill';
    }catch(e){}
  });
  await Promise.all(imgs.map(im=>{ try{ return im.decode?ov2WithTimeout(im.decode(),3000,null):Promise.resolve(); }catch(e){ return Promise.resolve(); } }));
}
async function ov2BuildOverviewShot(gid){
  const sheet=document.getElementById('team-sheet');
  if(!sheet) return null;
  try{ await ov2EnsureOverviewMedia(sheet); }catch(e){}
  const hero=sheet.querySelector('.ov2-hero');
  const panel=sheet.querySelector('[data-fx-panel="overview"]');
  const ov=panel&&panel.querySelector('.ov2');
  if(!hero||!ov) return null;
  const key=String(gid)+'|'+ov2ShotKey(sheet);
  const keyBefore=key;
  const hit=ov2ShotCache.get(key);
  if(hit && Date.now()-hit.t<20000) return hit.blob;
  const h2c=await ensureHtml2Canvas();
  const W0=Math.round(sheet.getBoundingClientRect().width)||390;
  /* real phone width (desktop / wide sheets fall back to the 390px phone layout) */
  const W=(W0>=340&&W0<=440)?W0:390;
  const box=document.createElement('div');
  box.className='ov2-shot';
  box.setAttribute('dir','rtl');
  box.style.cssText='position:fixed;left:-4000px;top:0;width:'+W+'px;background:#070b12;direction:rtl;overflow:hidden;z-index:-1';
  const h=hero.cloneNode(true);
  const o=ov.cloneNode(true);
  const bgEl=document.createElement('div');
  bgEl.className='ov2-shot-bg';
  h.insertBefore(bgEl, h.firstChild);
  const ovEl=document.createElement('div');
  ovEl.className='ov2-shot-ov';
  h.insertBefore(ovEl, bgEl.nextSibling);
  box.appendChild(h);
  /* v168b: the phone overview shows the tab row (סקירה / סטטיסטיקה / ...) between the hero and the cards — include it */
  const tabsEl=sheet.querySelector('.fx-tabs');
  if(tabsEl){ const tc=tabsEl.cloneNode(true); tc.classList.add('ov2-shot-tabs'); tc.querySelectorAll('.fx-tab').forEach(b=>{ const on=b.getAttribute('data-fx-tab')==='overview'; b.classList.toggle('on', on); b.style.animation='none'; }); box.appendChild(tc); }
  box.appendChild(o);
  if(!o.querySelector('.ov2-foot')) o.insertAdjacentHTML('beforeend', ov2FootHtml());
  document.body.appendChild(box);
  try{
    /* canvases (player cutouts) lose their pixels when cloned — copy them */
    const srcC=[...hero.querySelectorAll('canvas'),...ov.querySelectorAll('canvas')];
    const dstC=[...box.querySelectorAll('canvas')];
    srcC.forEach((c,i)=>{ const d=dstC[i]; if(!d) return; try{ d.width=c.width; d.height=c.height; d.getContext('2d').drawImage(c,0,0); }catch(e){} });
    box.querySelectorAll('img').forEach(im=>{ im.loading='eager'; im.removeAttribute('loading'); });
    await Promise.all([
      prepareShotImages(box),
      ov2InlineBackgrounds(h),
      (document.fonts&&document.fonts.ready)?document.fonts.ready:Promise.resolve()
    ]);
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    await ov2BakeObjectFit(box);
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    /* v168b: two images, each the phone overview 1:1 at 3x (390px layout -> 1170px wide), split at a card boundary */
    const shotH=Math.max(box.scrollHeight, 10);
    const sRender=3;
    const shot=await h2c(box,{backgroundColor:'#070b12',scale:sRender,useCORS:true,allowTaint:false,logging:false,width:W,height:shotH,windowWidth:Math.max(document.documentElement.clientWidth,W)});
    const fx=shot.width/(box.getBoundingClientRect().width||W);
    const br=box.getBoundingClientRect();
    const blocks=[h, ...box.querySelectorAll('.ov2-shot-tabs'), ...o.children].filter(Boolean);
    const cuts=[];
    blocks.forEach(el=>{ const r=el.getBoundingClientRect(); const b=r.bottom-br.top; if(b>40 && b<shotH-40) cuts.push(b); });
    let best=null;
    cuts.forEach(c=>{ const d=Math.abs(c-shotH/2); if(best==null || d<Math.abs(best-shotH/2)) best=c; });
    const splitCss=best!=null?best:shotH/2;
    const splitPx=Math.max(1, Math.min(shot.height-1, Math.round(splitCss*fx)));
    const mk=(y0,y1)=>new Promise(res=>{
      const c=document.createElement('canvas');
      c.width=shot.width; c.height=Math.max(1,y1-y0);
      const x=c.getContext('2d');
      x.fillStyle='#070b12'; x.fillRect(0,0,c.width,c.height);
      x.drawImage(shot, 0, y0, shot.width, y1-y0, 0, 0, shot.width, y1-y0);
      c.toBlob(b=>res(b),'image/png');
    });
    const b1=await mk(0, splitPx);
    const b2=await mk(splitPx, shot.height);
    if(!b1 || !b2) return null;
    const blobs=[b1,b2];
    blobs.keyBefore=keyBefore;
    blobs.meta={W, shotH, splitCss, w:shot.width, h1:splitPx, h2:shot.height-splitPx, cuts:cuts.map(c=>Math.round(c))};
    ov2ShotCache.set(key,{t:Date.now(),blob:blobs});
    return blobs;
    return blob;
  }finally{
    box.remove();
  }
}
function ov2DownloadBlob(blob, name){
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');
  a.href=url; a.download=name; a.rel='noopener';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url), 30000);
}
function ov2ShowImagePreview(blob, file, title, note){
  showSharePreview(blob, file, title);
  const card=document.querySelector('#share-preview .share-preview-card');
  if(card && note && !card.querySelector('.ov2-shot-note')){
    const n=document.createElement('div');
    n.className='ov2-shot-note';
    n.textContent=note;
    card.insertBefore(n, card.querySelector('.share-preview-actions'));
  }
}
function ov2CleanupShotFrames(){
  document.querySelectorAll('iframe.html2canvas-container, .ov2-shot').forEach(n=>{ try{ n.remove(); }catch(e){} });
}
function ov2StoryLoading(on){
  let el=document.getElementById('ov2-story-loading');
  if(!on){ if(el) el.remove(); return; }
  if(el) return;
  el=document.createElement('div');
  el.id='ov2-story-loading';
  el.className='ov2-story-loading';
  el.setAttribute('role','status');
  el.innerHTML='<div class="ov2-story-loading-card"><i></i><span>מכין את הסקירה לשיתוף…</span></div>';
  document.body.appendChild(el);
}
async function ov2MakeStoryBlob(gid){
  let lastErr=null;
  for(let attempt=0; attempt<3; attempt++){
    try{
      ov2CleanupShotFrames();
      const blobs=await Promise.race([ov2BuildOverviewShot(gid), new Promise((_,rej)=>setTimeout(()=>rej(new Error('timeout')), attempt===0?15000:20000))]);
      if(blobs && blobs.length===2 && blobs[0].size>3000 && blobs[1].size>3000) return blobs;
      lastErr=new Error('no-blob');
    }catch(e){ lastErr=e; console.warn('overview export attempt '+(attempt+1), e); }
    ov2CleanupShotFrames();
    await new Promise(r=>setTimeout(r, 250));
  }
  throw lastErr||new Error('story-failed');
}
/* v168b: prepare the two share images ahead of the tap, so navigator.share runs inside the user gesture (iOS). */
const ov2PairReady=new Map();   /* gid -> {key, blobs, files} */
const ov2PairJobs=new Map();    /* gid -> Promise */
function ov2PairFiles(gid, blobs){
  return blobs.map((b,i)=>{ try{ return new File([b], 'sportbb-match-'+gid+'-'+(i+1)+'.png', {type:'image/png'}); }catch(e){ return null; } });
}
function ov2PreparePair(gid){
  gid=String(gid||'');
  const sheet=document.getElementById('team-sheet');
  if(!gid || !sheet || !sheet.querySelector('.ov2-hero')) return Promise.resolve(null);
  const slot=sheet.querySelector('[data-ov2-keys]');
  if(slot && (!slot.dataset.done || slot.dataset.pending)) return Promise.resolve(null);
  const key=gid+'|'+ov2ShotKey(sheet);
  const have=ov2PairReady.get(gid);
  if(have && have.key===key) return Promise.resolve(have);
  if(ov2PairJobs.has(gid)) return ov2PairJobs.get(gid);
  const job=(async()=>{
    try{
      let blobs=await ov2MakeStoryBlob(gid);
      let sheet2=document.getElementById('team-sheet');
      let key2=gid+'|'+(sheet2?ov2ShotKey(sheet2):'');
      for(let tries=0; tries<3 && blobs && blobs.keyBefore && blobs.keyBefore!==key2; tries++){
        ov2ShotCache.delete(blobs.keyBefore);
        blobs=await ov2MakeStoryBlob(gid);
        sheet2=document.getElementById('team-sheet');
        key2=gid+'|'+(sheet2?ov2ShotKey(sheet2):'');
      }
      const rec={key:key2, blobs, files:ov2PairFiles(gid, blobs), meta:blobs.meta};
      ov2PairReady.set(gid, rec);
      return rec;
    }catch(e){ console.warn('overview prebuild failed', e); return null; }
    finally{ ov2PairJobs.delete(gid); }
  })();
  ov2PairJobs.set(gid, job);
  return job;
}
let ov2PrebuildTimer=null;
function ov2PrebuildSoon(gid){
  clearTimeout(ov2PrebuildTimer);
  ov2PrebuildTimer=setTimeout(()=>{
    const sheet=document.getElementById('team-sheet');
    const wrap=sheet&&sheet.querySelector('.fx-wrap[data-gid]');
    const id=gid||(wrap&&wrap.dataset.gid);
    if(id) ov2PreparePair(id);
  }, 900);
}
function ov2CanShareFiles(files){
  try{ return !!(navigator.share && navigator.canShare && files.every(Boolean) && navigator.canShare({files})); }catch(e){ return false; }
}
function ov2DownloadPair(gid, blobs){
  blobs.forEach((b,i)=>setTimeout(()=>ov2DownloadBlob(b, 'sportbb-match-'+gid+'-'+(i+1)+'.png'), i*400));
}
function ov2ShareFailNote(btn, old){
  const label=btn&&btn.querySelector('span');
  if(label){ label.textContent='נסו שוב'; setTimeout(()=>{ label.textContent=old; },1800); }
}
async function ov2ExportOverview(gid, mode, btn){
  gid=String(gid||'');
  const label=btn&&btn.querySelector('span');
  const old=label?label.textContent:'';
  const sheet=document.getElementById('team-sheet');
  const key=gid+'|'+(sheet?ov2ShotKey(sheet):'');
  const have=ov2PairReady.get(gid);
  if(have && have.key===key){
    window.__ov2LastShot={gid, blobs:have.blobs, mode, at:Date.now(), meta:have.meta, prepared:true};
    if(mode==='share' && ov2CanShareFiles(have.files)){
      /* called synchronously inside the click -> user gesture is intact */
      try{ await navigator.share({files:have.files}); }
      catch(e){ if(!(e && (e.name==='AbortError'))) ov2DownloadPair(gid, have.blobs); }
      return;
    }
    ov2DownloadPair(gid, have.blobs);
    return;
  }
  if(shareBusy && Date.now()-(shareBusyAt||0)<25000) return;
  shareBusy=true; shareBusyAt=Date.now();
  if(btn){ btn.disabled=true; btn.classList.add('busy'); if(label) label.textContent='מכין…'; }
  ov2StoryLoading(true);
  let rec=null;
  try{ rec=await ov2PreparePair(gid); }catch(e){ rec=null; }
  ov2StoryLoading(false);
  shareBusy=false;
  if(btn){ btn.disabled=false; btn.classList.remove('busy'); if(label) label.textContent=old; }
  /* never fall back to the old canvas share card */
  if(!rec){ ov2ShareFailNote(btn, old); return; }
  window.__ov2LastShot={gid, blobs:rec.blobs, mode, at:Date.now(), meta:rec.meta, prepared:false};
  if(mode==='share' && ov2CanShareFiles(rec.files)){
    try{ await navigator.share({files:rec.files}); return; }
    catch(e){
      if(e && e.name==='AbortError') return;
      /* gesture expired (NotAllowedError) -> save both images instead */
    }
  }
  ov2DownloadPair(gid, rec.blobs);
}

/* ---- Feature 2: homepage LIVE dashboard ---- */
/* (HLV_PRIORITY, hlvDetail, hlvShownId, HLV_IL_BIG hoisted above paintCache) */
function hlvPickLive(games){
  if(homeFilter) return null;
  const active=(games||[]).filter(g=>g&&!g.isDone&&String(g.id).charAt(0)!=='d'&&!/\(דמו\)/.test(String(g.competition||'')));
  if(!active.length) return null;
  const isBigClash=g=>HLV_IL_BIG.has(String(g.home&&g.home.id||'')) && HLV_IL_BIG.has(String(g.away&&g.away.id||''));
  const ilMain=active.filter(g=>{
    const cid=Number(g.competitionId);
    if(cid===42) return true;
    if(cid===49 && isBigClash(g)) return true;
    return false;
  });
  if(!ilMain.length) return null;
  ilMain.sort((a,b)=>{
    const ab=isBigClash(a)?1:0, bb=isBigClash(b)?1:0;
    if(ab!==bb) return bb-ab;
    const al=a.isLive?1:0, bl=b.isLive?1:0;
    if(al!==bl) return bl-al;
    const ap=gamePopularity(a), bp=gamePopularity(b);
    if(ap!==bp) return bp-ap;
    return new Date(a.startTime||0)-new Date(b.startTime||0);
  });
  return ilMain[0]||null;
}
function hlvLoad(gid){
  gid=String(gid);
  const rec=hlvDetail.get(gid)||{t:0,game:null,stats:null,busy:false};
  hlvDetail.set(gid,rec);
  if(rec.busy || Date.now()-rec.t<7000) return;
  rec.busy=true;
  const b='&_='+Math.floor(Date.now()/7000);
  Promise.all([
    fetchJson(API_BASE+'/game/?'+COMMON+'&gameId='+gid+b, 7000).catch(()=>null),
    fetchJson(API_BASE+'/game/stats/?'+COMMON+'&games='+gid+b, 7000).catch(()=>null)
  ]).then(([d,s])=>{
    const raw=d&&(d.game||((d.games||[])[0]));
    if(raw) rec.game=raw;
    if(s) rec.stats=s;
    rec.t=Date.now();
  }).finally(()=>{
    rec.busy=false;
    const slot=document.getElementById('hlv-slot');
    if(slot && slot.dataset.hlv===gid) hlvPaint(slot, gamesById.get(gid)||null);
  });
}
function hlvMinute(g, game){
  const st=String((game&&game.statusText)||g.statusText||'');
  if(/מחצית|Half/i.test(st) && !/מח'\s*(ראשונה|שניה|שנייה)/.test(st)) return 'מחצית';
  const gd=game&&game.gameTimeDisplay;
  if(gd && /\d/.test(gd)) return gd;
  if(g.gameTimeDisplay && /\d/.test(g.gameTimeDisplay)) return g.gameTimeDisplay;
  if(game&&game.gameTime>0) return Math.round(game.gameTime)+"'";
  return st||'LIVE';
}
function hlvPillTime(g, game){
  let t=String(liveClock(g)||hlvMinute(g,game)||'').trim();
  if(!t || /^live$/i.test(t) || t==='חי'){ const m=hlvMinute(g,game); t=(m && !/^live$/i.test(m))?m:''; }
  return t;
}
function hlvMemberName(game, id){
  if(id==null) return '';
  const m=(game.members||[]).find(x=>String(x.id)===String(id)||String(x.athleteId)===String(id));
  return m?(m.shortName||m.name||''):'';
}
function hlvEvents(g, game){
  const evs=(game&&game.events)||[];
  const homeId=String(g.home.id);
  const rows=[];
  for(const ev of evs){
    const tn=String((ev.eventType&&(ev.eventType.name||''))+' '+((ev.eventType&&ev.eventType.subTypeName)||''));
    const id=ev.eventType&&Number(ev.eventType.id);
    let kind='';
    if(id===11 || Number(ev.eventType&&ev.eventType.subTypeId)===25 && /נפסל|פסול|disallow/i.test(tn) || /נפסל|פסול|בוטל|disallow|cancel/i.test(tn)) kind='disallowed';
    else if(id===1 || /גול|שער|Goal/i.test(tn)) kind=/עצמי|Own/i.test(tn)?'own':'goal';
    else if(id===2 || /צהוב|Yellow/i.test(tn)) kind=/אדום|Red/i.test(tn)?'red':'yellow';
    else if(/אדום|Red card/i.test(tn)) kind='red';
    else if(id===1000 || /Substitution|חילוף/i.test(tn)) kind='sub';
    else if(id===3 || /פנדל שהוחמץ|Missed/i.test(tn)) kind='miss';
    else continue;
    const isHome=String(ev.competitorId)===homeId;
    const name=hlvMemberName(game, ev.playerId);
    let extra='';
    if(ev.extraPlayers&&ev.extraPlayers.length){ const ep=ev.extraPlayers[0]; extra=hlvMemberName(game, typeof ep==='object'?ep.id:ep); }
    rows.push({kind,isHome,name,extra,min:ev.gameTimeDisplay||(ev.gameTime!=null?Math.round(ev.gameTime)+"'":''),t:+ev.gameTime||0,order:+ev.order||0});
  }
  rows.sort((a,b)=>a.t-b.t||a.order-b.order);
  return rows;
}
function hlvIco(kind){
  if(kind==='goal'||kind==='own') return '<span class="hlv-ico ball">⚽</span>';
  if(kind==='disallowed') return '<span class="hlv-ico dis" title="שער נפסל" aria-label="שער נפסל"><span class="hlv-nogoal">⚽</span></span>';
  if(kind==='yellow') return '<span class="hlv-ico"><i class="hlv-card y"></i></span>';
  if(kind==='red') return '<span class="hlv-ico"><i class="hlv-card r"></i></span>';
  if(kind==='sub') return '<span class="hlv-ico sub">⇄</span>';
  return '<span class="hlv-ico">✕</span>';
}
function hlvEvText(r){
  let n=esc(r.name||'');
  if(r.kind==='own') n+=' <em>(עצמי)</em>';
  if(r.kind==='disallowed') n+=' <em class="hlv-dis-lbl">שער נפסל</em>';
  if(r.kind==='goal' && r.extra) n+=' <em>בישול: '+esc(r.extra)+'</em>';
  if(r.kind==='sub' && r.extra) n+=' <em>↓ '+esc(r.extra)+'</em>';
  if(r.kind==='miss') n+=' <em>(פנדל הוחמץ)</em>';
  return n;
}
function hlvStatsRows(g, stats, game){
  const list=(stats&&stats.statistics)||[];
  const hid=String(g.home.id), aid=String(g.away.id);
  const get=(id,team)=>{ const s=list.find(x=>Number(x.id)===id && String(x.competitorId)===team && (x.filterId==null||x.filterId===-1)); return s?s.value:null; };
  const num=v=>{ if(v==null) return null; const m=String(v).match(/-?\d+(?:\.\d+)?/); return m?parseFloat(m[0]):null; };
  const defs=[[10,'החזקת כדור','%',0],[76,'שערים צפויים (xG)','',2],[3,'בעיטות','',0],[4,'בעיטות למסגרת','',0],[8,'קרנות','',0],[12,'עבירות','',0],[9,'נבדלים','',0],[1,'כרטיסים צהובים','',0]];
  const rows=[];
  for(const [id,label,suf,dec] of defs){
    const hv=get(id,hid), av=get(id,aid);
    const h=num(hv), a=num(av);
    if(h==null&&a==null) continue;
    rows.push({label,h:h||0,a:a||0,suf,dec});
    if(rows.length>=6) break;
  }
  if(!rows.length && game){
    /* fallback: aggregate from lineup member stats if the stats feed is empty */
    try{
      const hb=teamStatBag(game.homeCompetitor), ab=teamStatBag(game.awayCompetitor);
      [[45,'נגיעות בכדור',0],[76,'שערים צפויים (xG)',2],[3,'בעיטות',0],[4,'בעיטות למסגרת',0]].forEach(([id,label,dec])=>{
        const h=stNum(hb,id), a=stNum(ab,id);
        if(h||a) rows.push({label,h,a,suf:'',dec});
      });
    }catch(e){}
  }
  return rows;
}
function hlvHtml(g){
  const rec=hlvDetail.get(String(g.id))||{};
  const game=rec.game;
  const hs=g.home.score!=null&&g.home.score>=0?g.home.score:0;
  const as=g.away.score!=null&&g.away.score>=0?g.away.score:0;
  const evs=hlvEvents(g, game);
  const goals=evs.filter(r=>r.kind==='goal'||r.kind==='own');
  const scorers=side=>goals.filter(r=>side==='h'?r.isHome:!r.isHome).map(r=>'<span>'+esc(r.name)+(r.kind==='own'?' (ע)':'')+' <b dir="ltr">'+esc(r.min)+'</b></span>').join('');
  const tvs=tvsOf(g);
  const tv=tvs.length?'<div class="hlv-tv">'+tvHtml(g)+'</div>':'';
  const team=(t,side)=>'<div class="hlv-team hlv-'+side+'">'+
    (t.id?'<img class="hlv-logo" src="'+teamLogo(t.id,160)+'" alt="" width="70" height="70" decoding="async" onerror="this.style.visibility=\'hidden\'">':'')+
    '<span class="hlv-name">'+esc(t.name||'')+'</span>'+
  '</div>';
  const recent=evs.slice(-6).reverse();
  const evHtml=recent.length?'<div class="hlv-sec hlv-events"><div class="hlv-sec-title"><span>אירועי המשחק</span><small>'+evs.length+' אירועים</small></div><div class="hlv-ev-list">'+
    recent.map(r=>'<div class="hlv-ev '+(r.isHome?'h':'a')+'">'+
      '<div class="hlv-ev-side h">'+(r.isHome?hlvIco(r.kind)+'<span class="hlv-ev-name'+(r.kind==='disallowed'?' hlv-dis':'')+'">'+hlvEvText(r)+'</span>':'')+'</div>'+
      '<div class="hlv-ev-min" dir="ltr">'+esc(r.min)+'</div>'+
      '<div class="hlv-ev-side a">'+(!r.isHome?'<span class="hlv-ev-name'+(r.kind==='disallowed'?' hlv-dis':'')+'">'+hlvEvText(r)+'</span>'+hlvIco(r.kind):'')+'</div>'+
    '</div>').join('')+'</div></div>':'';
  const rows=hlvStatsRows(g, rec.stats, game);
  let stHtml='';
  if(rows.length){
    stHtml='<div class="hlv-sec hlv-stats"><div class="hlv-sec-title"><span>סטטיסטיקה בזמן אמת</span></div>'+
      rows.map(r=>{
        const t=r.h+r.a; const hp=t?r.h/t*100:50, ap=t?r.a/t*100:50;
        const f=v=>r.dec?Number(v).toFixed(r.dec):String(Math.round(v));
        return '<div class="hlv-st-row"><div class="hlv-st-top"><b class="h">'+f(r.h)+r.suf+'</b><span>'+r.label+'</span><b class="a">'+f(r.a)+r.suf+'</b></div>'+
          '<div class="hlv-st-bar"><i class="h" style="width:'+hp.toFixed(1)+'%"></i><i class="a" style="width:'+ap.toFixed(1)+'%"></i></div></div>';
      }).join('')+'</div>';
  }else if(rec.t){
    stHtml='<div class="hlv-sec hlv-stats empty"><div class="hlv-sec-title"><span>סטטיסטיקה בזמן אמת</span></div><div class="hlv-empty">הסטטיסטיקות יתעדכנו עם תחילת המשחק</div></div>';
  }else{
    stHtml='<div class="hlv-sec hlv-stats loading"><div class="hlv-sec-title"><span>סטטיסטיקה בזמן אמת</span></div><div class="hlv-skel"></div><div class="hlv-skel"></div><div class="hlv-skel"></div></div>';
  }
  const d=(k,v)=>v?' data-'+k+'="'+esc(v)+'"':'';
  const isPre=!g.started && !g.isLive;
  const kick=kickoffOf(g)||'';
  const preSub=untilKick(g)||'משחק מרכזי';
  const centerHtml=isPre
    ? '<div class="hlv-center"><div class="hlv-kick" dir="ltr">'+esc(kick||'VS')+'</div><div class="hlv-pre-pill">'+esc(preSub)+'</div></div>'
    : '<div class="hlv-center"><div class="hlv-score" dir="ltr"><span>'+as+'</span><i>:</i><span>'+hs+'</span></div>'+
      '<div class="hlv-clock hlv-livepill" dir="ltr"><i class="hlv-dot" aria-hidden="true"></i><span class="hlv-live-lbl">LIVE</span><span class="hlv-sep" aria-hidden="true">·</span><b class="hlv-min" data-live-clk="'+g.id+'">'+esc(hlvPillTime(g,game))+'</b></div></div>';
  const topLead=isPre ? '<span class="hlv-main-tag">משחק מרכזי</span>' : '<span class="hlv-top-spacer" aria-hidden="true"></span>';
  return '<div class="hlv-card hx-card'+(isPre?' is-pre':'')+'" data-gid="'+g.id+'"'+d('hid',g.home.id)+d('aid',g.away.id)+d('hc',g.home.color)+d('hc2',g.home.color2)+d('ac',g.away.color)+d('ac2',g.away.color2)+'>'+
    '<div class="hlv-top">'+
      topLead+
      '<div class="hlv-league">'+hxLeagueMark(g)+'<span>'+esc(g.competition||'')+(g.roundName&&!/^מחזור\s*$/.test(String(g.roundName).trim())?' · '+esc(g.roundName):'')+'</span></div>'+
      tv+
    '</div>'+
    '<div class="hlv-board">'+team(g.home,'home')+centerHtml+team(g.away,'away')+'</div>'+
    (isPre ? '' : evHtml+stHtml)+
    '<button type="button" class="hlv-more match-open" data-gid="'+g.id+'">לסקירה המלאה והרכבים <span>‹</span></button>'+
  '</div>';
}
function hlvPaint(el, g){
  if(!g) return;
  const y=window.scrollY;
  el.innerHTML=hlvHtml(g);
  try{ hxPaintColors(el); }catch(e){}
  if(Math.abs(window.scrollY-y)>1) window.scrollTo(0,y);
}
function hlvEnsureSlot(el){
  let slot=document.getElementById('hlv-slot');
  if(!slot){
    slot=document.createElement('div');
    slot.id='hlv-slot';
    const title=document.getElementById('today-title');
    const anchor=(title&&title.parentNode)?title:el;
    if(anchor&&anchor.parentNode) anchor.parentNode.insertBefore(slot, anchor);
  }
  return slot;
}
function hlvClearSlot(){
  const slot=document.getElementById('hlv-slot');
  if(slot){ slot.innerHTML=''; delete slot.dataset.hlv; slot.hidden=true; }
  hlvShownId='';
}
function hlvRender(el, g){
  const slot=hlvEnsureSlot(el);
  slot.hidden=false;
  slot.dataset.hlv=String(g.id);
  if(!tvsOf(g).length){ try{ hxHydrateHeroes([g]); }catch(e){} }
  hlvPaint(slot, g);
  hlvShownId=String(g.id);
  if(g.isLive) hlvLoad(g.id);
}
function hlvRestore(el){
  if(el && el.dataset.hlv){
    delete el.dataset.hlv;
    el.classList.remove('hlv-on');
  }
  const title=document.getElementById('today-title');
  if(title) title.classList.remove('hlv-hidden');
}

/* ===== v193: top bar, single retry handling, boot ===== */
function sbbCloseMenu(){
  const m=sheet.querySelector('.mtop-menu:not([hidden])');
  if(!m) return false;
  m.hidden=true;
  const b=sheet.querySelector('.mtop-share'); if(b) b.setAttribute('aria-expanded','false');
  return true;
}
function sbbRunShare(job){
  sbbCloseMenu();
  const b=sheet.querySelector('.mtop-share');
  if(b) b.classList.add('busy');
  Promise.resolve(job).catch(()=>{}).then(()=>{ if(b) b.classList.remove('busy'); });
}
sheet.addEventListener('scroll',()=>{
  const bar=sheet.querySelector('.mtop');
  if(bar) bar.classList.toggle('scrolled', sheet.scrollTop>140);
},{passive:true});
/* window capture: stays responsive even while page hydration holds back clicks */
window.addEventListener('click',e=>{
  const t=e.target.closest&&e.target.closest('[data-mtop-act],[data-sbb-retry]');
  if(!t){ if(!(e.target.closest&&e.target.closest('.mtop-menu'))) sbbCloseMenu(); return; }
  e.preventDefault();
  const act=t.dataset.mtopAct;
  if(act==='back'){ closeTeam(); return; }
  if(act==='menu'){
    if(sbbCloseMenu()) return;
    const m=sheet.querySelector('.mtop-menu'); if(!m) return;
    const on=sheet.querySelector('.fx-tab.on'); const tab=on&&on.dataset.fxTab;
    const d=lastDetail||{};
    m.querySelector('[data-share="stats"]').hidden=!(tab==='stats'&&d.statsOk);
    m.querySelector('[data-share="lineup"]').hidden=!(tab==='lineup'&&d.lineupOk);
    m.hidden=false; t.setAttribute('aria-expanded','true');
    return;
  }
  const kind=t.dataset.sbbRetry, id=t.dataset.sbbId;
  const pan=t.closest('[data-fx-panel]');
  if(kind==='match'){ matchHtmlCache.delete(id); openMatch(id,{retry:true}); }
  else if(kind==='stats') loadStats(+id);
  else if(kind==='mtable'&&pan){ pan.innerHTML=kickLoader(1); fillMatchTable(id,pan); }
  else if(kind==='h2h'&&pan){ pan.innerHTML=kickLoader(1); fillH2h(id,pan); }
  else if(kind==='abroad'){ abroadLoadedAt=0; loadIsraelisAbroad(); }
  else if(kind==='day'){
    const box=document.getElementById('results-full'); if(box) showResultsLoader(box);
    loadDay(+id,true).then(()=>{ renderResults(); if(sbbDown&&!sbbDayFailed.has(+id)) tick(); });
  }
},true);

/* ===== v195: basketball mode — fully separate from the football views ===== */
const BKX=(function(){
  const LEAGUES=[
    {id:47,name:'ליגת העל',sub:'ליגת ווינר סל',tier:0,il:1},
    {id:569,name:'יורוליג',sub:'אירופה',tier:2},
    {id:103,name:'NBA',sub:'ארה״ב',tier:3,nba:1},
    {id:329,name:'יורוקאפ',sub:'אירופה',tier:4},
    {id:6391,name:'ליגת האלופות של פיב״א',short:'ליגת האלופות פיב״א',sub:'אירופה',tier:4},
    {id:51,name:'גביע המדינה',sub:'ישראל',tier:0,il:1,cup:1},
    {id:6894,name:'מוקדמות גביע העולם',sub:'נבחרות · אירופה',tier:5,nat:1},
    {id:7202,name:'הליגה הלאומית',sub:'ישראל',tier:5,minor:1},
    {id:6282,name:'יורופ קאפ של פיב״א',short:'פיב״א יורופ קאפ',sub:'אירופה',tier:5},
    {id:48,name:'ליגת העל לנשים',sub:'ישראל',tier:5,minor:1},
    {id:14,name:'הליגה הספרדית',sub:'ACB · ספרד',tier:5}
  ];
  const LG={}; LEAGUES.forEach((l,i)=>{l.ord=i; LG[l.id]=l;});
  const IDS=LEAGUES.map(l=>l.id).join(',');
  const ISRAEL=1728;
  /* Israeli players on foreign clubs (verified against 365 squads, Dec 2026) */
  const ABROAD={1324:['דני אבדיה'],1308:['בן שרף','דני וולף'],375:['יובל הוכשטטר']};
  const ABROAD_IDS=new Set([64366,147922,146949,175292]);
  const H='#basketball';
  const de=document.documentElement;
  const e=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const url=(p,q)=>API_BASE+'/'+p+'/?'+COMMON+'&'+q;
  const get=(p,q,ttl)=>fetchJson(url(p,q),ttl);
  const drop=(p,q)=>jsonCache.delete(url(p,q));
  const logo=(id,s)=>'<img class="bkx-logo" src="'+teamLogo(id,s||28)+'" alt="" width="'+(s||28)+'" height="'+(s||28)+'" loading="lazy" decoding="async">';
  const clogo=(id,s)=>'<img class="bkx-clogo" src="https://imagescache.365scores.com/image/upload/f_png,w_'+(s||22)+',h_'+(s||22)+',c_limit,q_auto:eco,dpr_2,d_Competitions:default1.png/v3/Competitions/'+id+'" alt="" width="'+(s||22)+'" height="'+(s||22)+'" loading="lazy" decoding="async">';
  const num=v=>'<bdi dir="ltr" class="bkx-n">'+e(v)+'</bdi>';
  const isBk=g=>g&&g.sportId===2&&g.homeCompetitor&&g.awayCompetitor;
  const clean=d=>((d&&d.games)||[]).filter(isBk);

  /* dates (Israel time) */
  const fDay=new Intl.DateTimeFormat('en-CA',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit'});
  const fTime=new Intl.DateTimeFormat('en-GB',{timeZone:TZ,hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const fLong=new Intl.DateTimeFormat('he-IL',{timeZone:'UTC',weekday:'long',day:'numeric',month:'long'});
  const fWk=new Intl.DateTimeFormat('he-IL',{timeZone:'UTC',weekday:'short'});
  const dayOf=t=>fDay.format(new Date(t));
  const today=()=>dayOf(Date.now());
  const addD=(d,n)=>new Date(Date.parse(d+'T12:00:00Z')+n*864e5).toISOString().slice(0,10);
  const api=d=>d.slice(8,10)+'/'+d.slice(5,7)+'/'+d.slice(0,4);
  const hm=t=>fTime.format(new Date(t));
  const dm=d=>(+d.slice(8,10))+'.'+(+d.slice(5,7));
  function rel(d){const t=today(); return d===t?'היום':d===addD(t,1)?'מחר':d===addD(t,-1)?'אתמול':fWk.format(new Date(d+'T12:00:00Z'));}
  function when(t){const d=dayOf(t),r=rel(d); return (/^(היום|מחר|אתמול)$/.test(r)?r:r+' '+dm(d));}

  const live=g=>g.statusGroup===3, done=g=>g.statusGroup===4, pre=g=>g.statusGroup===2;
  const scored=g=>(live(g)||done(g))&&g.homeCompetitor.score>=0&&g.awayCompetitor.score>=0;
  const ts=g=>Date.parse(g.startTime);
  const isIl=c=>c&&(c.countryId===6||c.id===ISRAEL);
  const players=g=>[...(ABROAD[g.homeCompetitor.id]||[]),...(ABROAD[g.awayCompetitor.id]||[])];
  const ilTeam=g=>{const l=LG[g.competitionId]||{}; return !l.minor&&(isIl(g.homeCompetitor)||isIl(g.awayCompetitor));};
  function tier(g){
    if(g.homeCompetitor.id===ISRAEL||g.awayCompetitor.id===ISRAEL) return -1;
    if(ilTeam(g)) return 0;
    if(players(g).length) return 1;
    return (LG[g.competitionId]||{tier:6}).tier;
  }
  function compName(g){return (LG[g.competitionId]||{}).name||String(g.competitionDisplayName||'').split(' - ')[0];}
  function stage(g){
    let s=g.stageName||g.groupName||'';
    if(!s){const p=String(g.competitionDisplayName||'').split(' - '); if(p.length>1) s=p.slice(1).join(' · ');}
    if(/עונה סדירה|regular/i.test(s)) s='';
    if(!s&&g.roundNum&&g.competitionId!==103) s=(g.roundName||'מחזור')+' '+g.roundNum;
    return s;
  }
  function status(g){
    if(pre(g)) return hm(g.startTime);
    if(live(g)) return g.statusText||'חי';
    if(done(g)) return /הארכה/.test(g.statusText||'')?'סיום · הארכה':'סיום';
    return g.statusText||hm(g.startTime);
  }
  const clock=g=>live(g)&&/\d:\d/.test(g.gameTimeDisplay||'')&&!/מחצית|הפסקה/.test(g.statusText||'')?g.gameTimeDisplay:'';

  /* icons */
  const I=(d)=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+d+'</svg>';
  const ICO={
    home:I('<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h5v-6h4v6h5V9.5"/>'),
    games:I('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3v18M5.6 5.6c3 3.6 3 9.2 0 12.8M18.4 5.6c-3 3.6-3 9.2 0 12.8"/>'),
    tables:I('<path d="M4 20h16"/><path d="M7 20v-6M12 20V8M17 20v-9"/>'),
    back:I('<path d="m9 5 7 7-7 7"/>'),
    next:I('<path d="m15 5-7 7 7 7"/>'),
    cal:I('<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M8 3.5v3M16 3.5v3M4 10h16"/>')
  };
  const FOOT='<svg class="bkx-ball" viewBox="0 0 48 48" aria-hidden="true"><defs><radialGradient id="bkxG2" cx="34%" cy="28%" r="80%"><stop offset="0" stop-color="#fff"/><stop offset=".6" stop-color="#E4E8EE"/><stop offset="1" stop-color="#8E99A8"/></radialGradient><clipPath id="bkxC2"><circle cx="24" cy="24" r="19"/></clipPath></defs><circle cx="24" cy="24" r="19" fill="url(#bkxG2)"/><g clip-path="url(#bkxC2)" fill="#14181F" stroke="#14181F" stroke-width="2" stroke-linejoin="round"><path d="M24 16.5l7.1 5.2-2.7 8.4h-8.8l-2.7-8.4z"/><path d="M24 16.5V9M31.1 21.7l7-2.3M28.4 30.1l4.3 6M19.6 30.1l-4.3 6M16.9 21.7l-7-2.3" fill="none"/><path d="M18 3h12l-6 7zM43 13l3 11-8-4.5zM40 40l-9 6 1.7-9.5zM8 40l9 6-1.7-9.5zM5 13 2 24l8-4.5z"/></g></svg>';
  const COURT='<svg class="bkx-court" viewBox="0 0 800 160" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><g fill="none" stroke="#C4FF2A" stroke-width="1.5"><path d="M400 0v160"/><circle cx="400" cy="80" r="46"/><circle cx="400" cy="80" r="16"/><path d="M0 40h110v80H0M110 52a28 28 0 0 1 0 56M0 12h50a70 70 0 0 1 0 136H0"/><path d="M800 40H690v80h110M690 52a28 28 0 0 0 0 56M800 12h-50a70 70 0 0 0 0 136h50"/></g></svg>';

  let root=null, main=null, on=false, route=null, gen=0, timer=0, anim=0;
  let footHash='', footY=0;
  const scrollMem={};
  const SID='b'+Date.now();
  let filter=0, lastDay='', lastTable=47, boxSide='home' ;

  function mount(){
    if(root) return;
    root=document.createElement('div'); root.id='bkx-root'; root.dir='rtl';
    root.innerHTML='<div class="bkx-head">'+COURT+'<div class="bkx-head-in">'+
      '<a class="bkx-brand" href="'+H+'" data-bkx="go"><span class="bkx-brand-mark">'+ICO.games+'</span><span><small>ספורט BB</small><b>כדורסל</b></span></a>'+
      '<button type="button" class="bkx-toggle bkx-exit" data-bkx="exit" aria-label="חזרה לכדורגל" title="חזרה לכדורגל"><span class="bkx-orb">'+FOOT+'</span><span class="bkx-tlabel">חזרה לכדורגל</span></button>'+
      '</div></div><div class="bkx-main" id="bkx-main" role="main" tabindex="-1"></div>'+
      '<div class="bkx-nav" role="navigation" aria-label="ניווט כדורסל">'+
      [['home','בית'],['games','משחקים'],['tables','טבלאות']].map(t=>'<button type="button" data-bkx="tab" data-v="'+t[0]+'">'+ICO[t[0]]+'<span>'+t[1]+'</span></button>').join('')+'</div>';
    document.body.appendChild(root);
    main=root.querySelector('#bkx-main');
    window.addEventListener('scroll',()=>{ if(on) root.classList.toggle('bkm-scrolled',window.scrollY>160); },{passive:true});
    root.addEventListener('error',ev=>{ if(ev.target&&ev.target.tagName==='IMG') ev.target.style.visibility='hidden'; },true);
    root.addEventListener('change',ev=>{ const t=ev.target; if(t&&t.matches&&t.matches('.bkx-date')&&/^\d{4}-\d\d-\d\d$/.test(t.value)) go(H+'/games/'+t.value,true); });
  }
  const isHash=h=>/^#basketball(\/|$)/.test(h||'');
  function parse(h){
    const p=(h||'').slice(1).split('/');
    if(p[1]==='games') return {v:'games',day:/^\d{4}-\d\d-\d\d$/.test(p[2]||'')&&!isNaN(Date.parse(p[2]))?p[2]:today()};
    if(p[1]==='tables') return {v:'tables',id:LG[+p[2]]?+p[2]:47};
    if(p[1]==='game'&&/^\d+$/.test(p[2]||'')) return {v:'game',id:p[2]};
    return {v:'home'};
  }
  const innerDepth=()=>{const s=history.state; return s&&s.bkx===SID?(s.bkxI||0):0;};
  const depth=()=>{const s=history.state; return s&&s.bkx===SID?(s.bkxD||0):0;};
  function go(h,replace){
    if(h===location.hash){ sbbJump(0); return; }
    if(route) scrollMem[route.key]=window.scrollY||0;
    const d=depth();
    try{
      const inner=innerDepth();
      if(replace) history.replaceState(sbbHistState({bkx:SID,bkxD:d,bkxI:inner}),'',h);
      else history.pushState(sbbHistState({bkx:SID,bkxD:d?d+1:0,bkxI:inner+1}),'',h);
      sbbNotifyHash();
    }catch(err){ location.hash=h; return; }
    render(replace?'keep':'top');
  }
  const reduced=()=>!!(window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches);
  function swap(to,fn){
    clearTimeout(anim); de.classList.remove('bkx-out','bkx-in','bkx-in-f');
    if(reduced()){ fn(); return; }
    de.classList.add('bkx-out');
    anim=setTimeout(()=>{
      de.classList.remove('bkx-out'); fn();
      const c=to?'bkx-in':'bkx-in-f';
      void de.offsetWidth; de.classList.add(c);
      anim=setTimeout(()=>de.classList.remove(c),520);
    },170);
  }
  function show(){
    mount();
    if(!on){ footY=window.scrollY||0; sbbRestoreGen++; on=true; }
    de.classList.remove('bkx-boot'); de.classList.add('bkx-on');
    clearInterval(timer); timer=setInterval(tick,30000);
  }
  function hide(){
    clearInterval(timer); gen++; on=false; route=null;
    de.classList.remove('bkx-on','bkx-boot','bkm-open');
    if(main) main.innerHTML='';
    sbbJump(footY);
  }
  function enter(){
    if(on) return;
    const run=()=>{
      footHash=location.hash;
      try{ history.pushState(sbbHistState({bkx:SID,bkxD:1}),'',H); sbbNotifyHash(); }catch(err){ location.hash=H; }
      loadHome().catch(()=>{});
      swap(true,()=>{ if(!isHash(location.hash)) return; show(); render('top'); });
    };
    if(sbbLayerDepth()>0||modal.classList.contains('open')) sbbDropLayers(run); else run();
  }
  function exit(){
    const d=depth();
    if(d>0){ history.go(-d); return; }
    const h=footHash&&!isHash(footHash)?footHash:'#'+sbbCurPage();
    try{ history.replaceState(sbbHistState(),'',h); sbbNotifyHash(); }catch(err){}
    nav();
  }
  /* returns true when the basketball mode handled this history change */
  function nav(){
    if(isHash(location.hash)){
      if(modal.classList.contains('open')){ sbbDepth=0; sbbDirect=false; sheetStack.length=0; sbbCloseSheetUi(); }
      if(!on){ swap(true,()=>{ if(isHash(location.hash)){ show(); render('restore'); } }); }
      else if(!route||route.key!==location.hash){ if(route) scrollMem[route.key]=window.scrollY||0; render('restore'); }
      return true;
    }
    if(on){
      if(route) scrollMem[route.key]=window.scrollY||0;
      on=false; clearInterval(timer); gen++;
      swap(false,()=>{ if(isHash(location.hash)){ on=true; show(); render('restore'); return; } hide(); sbbOnNav(); });
      return true;
    }
    return false;
  }
  function boot(){
    if(!isHash(location.hash)){ de.classList.remove('bkx-boot'); return false; }
    if(history.state&&history.state.bkx){ try{ history.replaceState(sbbHistState(),''); }catch(err){} }
    show(); render('top'); return true;
  }

  /* ---------- shared pieces ---------- */
  const loader=t=>'<div class="bkx-load" role="status"><span class="bkx-bounce">'+ICO.games+'</span><i></i><p>'+e(t||'טוען…')+'</p></div>';
  const errorBox=t=>'<div class="bkx-empty bkx-err" role="alert"><b>'+e(t||'לא הצלחנו לטעון את הנתונים')+'</b><p>בדקו את החיבור ונסו שוב.</p><button type="button" class="bkx-btn" data-bkx="retry">נסה שוב</button></div>';
  const empty=(t,p,extra)=>'<div class="bkx-empty"><span class="bkx-empty-i">'+ICO.games+'</span><b>'+e(t)+'</b>'+(p?'<p>'+e(p)+'</p>':'')+(extra||'')+'</div>';
  const head=(t,more,lbl)=>'<div class="bkx-sh"><h2>'+t+'</h2>'+(more?'<a href="'+more+'" data-bkx="go">'+e(lbl||'הכל')+ICO.next+'</a>':'')+'</div>';
  function tag(g){
    const p=players(g);
    if(g.homeCompetitor.id===ISRAEL||g.awayCompetitor.id===ISRAEL) return '<span class="bkx-tag">נבחרת ישראל</span>';
    return p.length?'<span class="bkx-tag">'+e(p.join(' · '))+'</span>':'';
  }
  function side(c,o,g,cls){
    const sc=scored(g), lose=done(g)&&c.score<o.score;
    return '<span class="bkx-side '+cls+(lose?' bkx-lose':'')+'">'+logo(c.id,24)+'<span class="bkx-tn"><bdi>'+e(c.name)+'</bdi></span>'+(sc?'<b class="bkx-sc">'+c.score+'</b>':'')+'</span>';
  }
  function row(g,o){
    o=o||{};
    const meta=[o.comp?compName(g):'',o.comp&&!o.stage?'':stage(g)].filter(Boolean).join(' · ');
    const tg=tag(g);
    const st=live(g)?'<span class="bkx-live"><i></i>'+e(status(g))+'</span>'+(clock(g)?num(clock(g)):''):
      (o.date?'<small>'+e(when(g.startTime))+'</small>':'')+'<span class="'+(pre(g)?'bkx-time':'bkx-fin')+'">'+(pre(g)?num(status(g)):e(status(g)))+'</span>';
    return '<a class="bkx-row'+(live(g)?' is-live':'')+'" href="'+H+'/game/'+g.id+'" data-bkx="go" data-bkx-g="'+g.id+'" data-bkx-c="'+g.competitionId+'">'+
      '<span class="bkx-st">'+st+'</span><span class="bkx-sides">'+side(g.homeCompetitor,g.awayCompetitor,g,'bkx-h')+side(g.awayCompetitor,g.homeCompetitor,g,'bkx-a')+
      ((meta||tg)?'<span class="bkx-meta">'+tg+(meta?'<span>'+e(meta)+'</span>':'')+'</span>':'')+'</span></a>';
  }
  const list=(gs,o)=>'<div class="bkx-card bkx-list">'+gs.map(g=>row(g,o)).join('')+'</div>';

  /* ---------- home ---------- */
  async function loadHome(fresh){
    const t=today(), q='competitions='+IDS+'&startDate='+api(addD(t,-1))+'&endDate='+api(addD(t,2));
    if(fresh) drop('games',q);
    const [d,nat,il]=await Promise.all([
      get('games',q,25000),
      get('games/current','competitors='+ISRAEL,600000),
      get('games/current','competitions=47',300000)
    ]);
    if(!d) throw new Error('home');
    return {games:clean(d).filter(g=>LG[g.competitionId]),nat:clean(nat),il:clean(il).filter(g=>g.competitionId===47)};
  }
  function rank(g){
    const now=Date.now(), dt=(ts(g)-now)/36e5;
    let s=tier(g)*100;
    if(live(g)) s-=60; else if(pre(g)) s+=Math.min(40,Math.max(0,dt)); else s+=25+Math.min(30,-dt);
    const l=LG[g.competitionId]; if(l&&!l.il&&tier(g)===0) s-=15; /* Israeli clubs in Europe */
    return s;
  }
  const byRank=(a,b)=>rank(a)-rank(b)||ts(a)-ts(b);
  const byTime=(a,b)=>(live(b)-live(a))||(done(a)-done(b))||(done(a)?ts(b)-ts(a):ts(a)-ts(b));
  function homeHtml(D){
    const now=Date.now();
    const win=D.games.filter(g=>live(g)||(ts(g)>now-22*36e5&&ts(g)<now+30*36e5&&(pre(g)||done(g))));
    let pool=win.length>=4?win:D.games.filter(g=>live(g)||pre(g)||done(g));
    let isr=pool.filter(g=>tier(g)<=1).sort(byRank);
    if(!isr.some(g=>tier(g)<=0)){
      const up=D.il.filter(g=>(pre(g)||live(g))&&ts(g)>now-3*36e5).sort((a,b)=>ts(a)-ts(b)).slice(0,4);
      const fin=D.il.filter(done).sort((a,b)=>ts(b)-ts(a)).slice(0,3);
      const add=up.length?up:fin;
      if(add.length){ isr=[...isr,...add].sort(byRank); pool=[...pool,...add.filter(g=>!pool.some(x=>x.id===g.id))]; }
    }
    const rest=a=>a;
    let h='<div class="bkx-cols"><div class="bkx-col">';
    if(!pool.length) h+=empty('אין משחקים בימים הקרובים','אפשר לעבור ליום אחר או להציץ בטבלאות.','<a class="bkx-btn" href="'+H+'/games" data-bkx="go">ללוח המשחקים</a>');
    const I1=isr.slice(0,8);
    if(I1.length) h+='<section class="bkx-sec" data-bkx-sec="il">'+head('הישראלים על הפרקט',H+'/games','לכל המשחקים')+list(I1,{comp:1,date:1})+'</section>';
    const sec=(id,n)=>{
      const gs=rest(pool.filter(g=>g.competitionId===id&&tier(g)>1)).sort(byTime);
      if(!gs.length) return '';
      return '<section class="bkx-sec" data-bkx-sec="'+id+'">'+head(e(LG[id].name),H+'/tables/'+id,'לטבלה')+list(gs.slice(0,n),{date:1})+'</section>';
    };
    h+=sec(569,5);
    h+='</div><div class="bkx-col">';
    h+=sec(103,6);
    const more=rest(pool.filter(g=>tier(g)>=4)).sort((a,b)=>(live(b)-live(a))||LG[a.competitionId].ord-LG[b.competitionId].ord||byTime(a,b)).slice(0,5);
    if(more.length) h+='<section class="bkx-sec" data-bkx-sec="more">'+head('עוד משחקים',H+'/games','לכל המשחקים')+list(more,{comp:1,date:1})+'</section>';
    const nx=D.nat.filter(g=>pre(g)&&ts(g)>now).sort((a,b)=>ts(a)-ts(b))[0]||D.nat.filter(done).sort((a,b)=>ts(b)-ts(a))[0];
    if(nx&&!pool.some(g=>g.id===nx.id)) h+='<section class="bkx-sec" data-bkx-sec="nat">'+head('נבחרת ישראל',LG[nx.competitionId]?H+'/tables/'+nx.competitionId:'','לטבלה')+list([nx],{comp:1,date:1})+'</section>';
    h+='<section class="bkx-sec" id="bkx-mini"></section>';
    h+='<section class="bkx-sec">'+head('הליגות')+'<div class="bkx-lgrid">'+LEAGUES.map(l=>'<a href="'+H+'/tables/'+l.id+'" data-bkx="go">'+clogo(l.id,28)+'<span>'+e(l.short||l.name)+'</span></a>').join('')+'</div></section>';
    h+='</div></div>';
    return h;
  }
  async function fillMini(my){
    const d=await get('standings','competitions=47',300000);
    const box=document.getElementById('bkx-mini');
    const t=d&&d.standings&&d.standings[0];
    if(my!==gen||!box||!t||!(t.rows||[]).length) return;
    box.innerHTML=head('צמרת ליגת העל',H+'/tables/47','לטבלה המלאה')+tableHtml(t,t.rows.slice().sort((a,b)=>a.position-b.position).slice(0,5),LG[47],true);
  }

  /* ---------- games by day ---------- */
  async function loadDay(d,fresh){
    const q='competitions='+IDS+'&startDate='+api(d)+'&endDate='+api(d);
    if(fresh) drop('games',q);
    const r=await get('games',q,d===today()?25000:300000);
    if(!r) throw new Error('day');
    return clean(r).filter(g=>LG[g.competitionId]&&(dayOf(g.startTime)===d||(d===today()&&live(g))));
  }
  function daysBar(d){
    const t=today(); const off=Math.round((Date.parse(d)-Date.parse(t))/864e5);
    const c=Math.abs(off)<=5?t:d; let s='';
    for(let i=-7;i<=7;i++){const x=addD(c,i); s+='<button type="button" class="bkx-day'+(x===d?' on':'')+'" data-bkx="day" data-v="'+x+'"'+(x===d?' aria-current="date"':'')+'><small>'+e(rel(x))+'</small><b>'+(+x.slice(8))+'</b></button>';}
    return '<div class="bkx-daybar"><div class="bkx-days">'+s+'</div><label class="bkx-cal" title="בחירת תאריך">'+ICO.cal+'<input class="bkx-date" type="date" value="'+d+'" aria-label="בחירת תאריך"></label></div>';
  }
  function gamesHtml(gs,d){
    const present=LEAGUES.filter(l=>gs.some(g=>g.competitionId===l.id));
    if(filter&&!present.some(l=>l.id===filter)) filter=0;
    let h='<h1 class="bkx-h1">'+e(fLong.format(new Date(d+'T12:00:00Z')))+(d!==today()?' <button type="button" class="bkx-link" data-bkx="day" data-v="'+today()+'">חזרה להיום</button>':'')+'</h1>';
    if(!gs.length) return h+empty('אין משחקים ביום הזה','בליגות שבמעקב לא נקבעו משחקים לתאריך הזה.','<div class="bkx-acts"><button type="button" class="bkx-btn ghost" data-bkx="day" data-v="'+addD(d,-1)+'">ליום הקודם</button><button type="button" class="bkx-btn" data-bkx="day" data-v="'+addD(d,1)+'">ליום הבא</button></div>');
    h+='<div class="bkx-chips" role="toolbar" aria-label="סינון לפי ליגה"><button type="button" class="bkx-chip'+(filter?'':' on')+'" data-bkx="filter" data-v="0">הכל <em>'+gs.length+'</em></button>'+present.map(l=>'<button type="button" class="bkx-chip'+(filter===l.id?' on':'')+'" data-bkx="filter" data-v="'+l.id+'">'+e(l.short||l.name)+'</button>').join('')+'</div>';
    const groups=present.filter(l=>!filter||l.id===filter).map(l=>({l,gs:gs.filter(g=>g.competitionId===l.id).sort((a,b)=>(tier(a)<=1?0:1)-(tier(b)<=1?0:1)||ts(a)-ts(b))}));
    groups.forEach(x=>{x.k=Math.min(...x.gs.map(tier));});
    groups.sort((a,b)=>(a.k<=1?0:1)-(b.k<=1?0:1)||a.l.ord-b.l.ord);
    return h+'<div class="bkx-groups">'+groups.map(x=>'<section class="bkx-sec"><div class="bkx-sh"><h2>'+clogo(x.l.id,22)+e(x.l.name)+'</h2><a href="'+H+'/tables/'+x.l.id+'" data-bkx="go">'+(x.l.cup?'לטורניר':'לטבלה')+ICO.next+'</a></div>'+list(x.gs)+'</section>').join('')+'</div>';
  }

  /* ---------- tables ---------- */
  const TR={'Eastern Conference':'המזרח','Western Conference':'המערב','Playoff':'פלייאוף','Playoffs':'פלייאוף','Next Round':'השלב הבא','Relegation':'ירידה','Promotion':'עלייה','Play-in':'פליי-אין','Championship Playoffs':'פלייאוף עליון','Relegation Round':'בית תחתון'};
  const tr=s=>TR[s]||String(s||'').replace(/^Group\s+/,'בית ');
  const sign=n=>n>0?'+'+n:String(n);
  function tableHtml(t,rows,l,mini){
    const keys=(t.headers||[]).map(x=>x.key);
    const pts=keys.includes('points');
    const dest={}; (t.destinations||[]).forEach(x=>dest[x.num]=x);
    const th=(k,lbl,title,c)=>'<th scope="col" class="'+(c||'')+'" title="'+title+'">'+lbl+'</th>';
    let h='<div class="bkx-card bkx-tw"><table class="bkx-table'+(mini?' mini':'')+'"><thead><tr><th scope="col" class="bkx-pos">#</th><th scope="col" class="bkx-tt">קבוצה</th>'+
      th('w','נ׳','ניצחונות')+th('l','ה׳','הפסדים')+
      (mini?'':th('f','זכות','נקודות זכות','bkx-w')+th('a','חובה','נקודות חובה','bkx-w'))+
      th('d','+/−','הפרש נקודות')+(pts?th('p','נק׳','נקודות בטבלה'):th('pct','%','אחוז ניצחונות'))+
      (l.nba&&!mini?th('gb','פער','פער מהמקום הראשון','bkx-wide'):'')+'</tr></thead><tbody>';
    rows.forEach(r=>{
      const c=r.competitor, ds=dest[r.destinationNum];
      const pct=r.gamePlayed?Math.round(r.gamesWon/r.gamePlayed*100):0;
      const diff=(r.for||0)-(r.against||0);
      const mark=!l.il&&!l.minor&&(isIl(c)||ABROAD[c.id]);
      const col=ds&&/^#[0-9a-f]{3,8}$/i.test(ds.color||'')?ds.color:'';
      h+='<tr data-bkx-t="'+c.id+'"'+(mark?' class="bkx-mark"':'')+'><td class="bkx-pos"'+(col?' style="box-shadow:inset -3px 0 0 '+col+'"':'')+'>'+r.position+'</td><td class="bkx-tt"><span>'+logo(c.id,20)+'<bdi>'+e(c.name)+'</bdi></span></td>'+
        '<td data-k="w">'+r.gamesWon+'</td><td data-k="l">'+r.gamesLost+'</td>'+
        (mini?'':'<td class="bkx-w" data-k="f">'+(r.for||0)+'</td><td class="bkx-w" data-k="a">'+(r.against||0)+'</td>')+
        '<td data-k="d">'+num(sign(diff))+'</td><td class="bkx-key" data-k="'+(pts?'p':'pct')+'">'+(pts?r.points:pct)+'</td>'+
        (l.nba&&!mini?'<td class="bkx-wide">'+num(r.gamesBehind||'-')+'</td>':'')+'</tr>';
    });
    return h+'</tbody></table></div>';
  }
  function standingsHtml(t,l){
    let rows=(t.rows||[]).filter(r=>r.competitor&&(r.competitor.sportId==null||r.competitor.sportId===2));
    const gs=(t.groups||[]).filter(g=>rows.some(r=>r.groupNum===g.num));
    let h='';
    if(gs.length){
      const has=g=>rows.some(r=>r.groupNum===g.num&&isIl(r.competitor))?0:1;
      const sorted=l.il?gs:gs.slice().sort((a,b)=>has(a)-has(b)||a.num-b.num);
      h='<div class="bkx-tgroups">'+sorted.map(g=>'<section class="bkx-sec">'+head(e(tr(g.name)))+tableHtml(t,rows.filter(r=>r.groupNum===g.num).sort((a,b)=>a.position-b.position),l)+'</section>').join('')+'</div>';
    } else h=tableHtml(t,rows.slice().sort((a,b)=>a.position-b.position),l);
    const pts=(t.headers||[]).some(x=>x.key==='points');
    h+='<p class="bkx-note">נ׳ ניצחונות · ה׳ הפסדים · זכות/חובה נקודות שנקלעו ונספגו · +/− הפרש · '+(pts?'נק׳ נקודות בטבלה':'% אחוז ניצחונות')+'</p>';
    const used=(t.destinations||[]).filter(d=>rows.some(r=>r.destinationNum===d.num));
    if(used.length) h+='<div class="bkx-legend">'+used.map(d=>'<span><i style="background:'+(/^#[0-9a-f]{3,8}$/i.test(d.color)?d.color:'#888')+'"></i>'+e(tr(d.name))+'</span>').join('')+'</div>';
    return h;
  }
  async function loadTable(id){
    const l=LG[id];
    const [s,f,r]=await Promise.all([l.cup?null:get('standings','competitions='+id,300000),get('games/fixtures','competitions='+id,300000),get('games/results','competitions='+id,300000)]);
    if(!l.cup&&!s) throw new Error('table');
    if(l.cup&&!f&&!r) throw new Error('cup');
    const only=d=>clean(d).filter(g=>g.competitionId===id);
    return {t:s&&s.standings&&s.standings[0],up:only(f).filter(g=>!done(g)).sort((a,b)=>ts(a)-ts(b)),fin:only(r).filter(done).sort((a,b)=>ts(b)-ts(a))};
  }
  function tablesShell(id){
    return '<div class="bkx-chips bkx-lchips" role="tablist" aria-label="בחירת ליגה">'+LEAGUES.map(l=>'<button type="button" role="tab" aria-selected="'+(l.id===id)+'" class="bkx-chip'+(l.id===id?' on':'')+'" data-bkx="table" data-v="'+l.id+'">'+e(l.short||l.name)+'</button>').join('')+'</div><div id="bkx-body">'+loader('טוען טבלה…')+'</div>';
  }
  function tableView(D,id){
    const l=LG[id], n=l.cup?12:6;
    const pick=a=>l.nat?[...a.filter(ilTeam),...a.filter(g=>!ilTeam(g))].slice(0,n):a.slice(0,n);
    let h='<div class="bkx-lhead">'+clogo(id,40)+'<div><h1>'+e(l.name)+'</h1><small>'+e(l.sub)+'</small></div></div>';
    const hasT=D.t&&(D.t.rows||[]).length;
    if(hasT) h+=standingsHtml(D.t,l);
    else if(!l.cup) h+=empty('אין כרגע טבלה זמינה','ייתכן שהמפעל נמצא בשלב נוקאאוט או בין עונות.');
    if(l.cup&&!D.up.length&&D.fin.length) h+='<p class="bkx-note bkx-banner">טרם פורסמו משחקים חדשים. מוצגות התוצאות האחרונות בטורניר ('+e(dayOf(D.fin[0].startTime).slice(0,4))+').</p>';
    if(D.up.length) h+='<section class="bkx-sec">'+head('המשחקים הבאים')+list(pick(D.up),{date:1})+'</section>';
    if(D.fin.length) h+='<section class="bkx-sec">'+head('תוצאות אחרונות')+list(pick(D.fin),{date:1})+'</section>';
    if(!hasT&&l.cup&&!D.up.length&&!D.fin.length) h+=empty('אין משחקים זמינים כרגע','לוח המשחקים של הטורניר עוד לא פורסם.');
    return h;
  }

  /* ---------- match ---------- */
  async function loadGame(id,fresh){
    const q='gameId='+id, sq='games='+id;
    if(fresh){drop('game',q);drop('game/stats',sq);}
    const d=await get('game',q,20000);
    if(!d||!d.game) throw new Error('game');
    const g=d.game;
    if(!isBk(g)) return {wrong:true};
    let st=[];
    if(g.hasStats&&(live(g)||done(g))){
      for(let i=0;i<3&&!st.length;i++){
        if(i){drop('game/stats',sq); await new Promise(r=>setTimeout(r,500));}
        const s=await get('game/stats',sq,20000);
        st=(s&&s.statistics)||[];
      }
    }
    return {g,st};
  }
  const backBtn='<button type="button" class="bkx-back" data-bkx="back">'+ICO.back+'חזרה</button>';
  const sval=v=>{const m=String(v).match(/\(([\d.]+)%\)/); return m?+m[1]:parseFloat(v)||0;};
  function statVal(v){const m=String(v).match(/^(\d+\/\d+)\s*\(([\d.]+%)\)$/); return m?'<span class="bkx-sv">'+num(m[1])+'<small>'+num(m[2])+'</small></span>':'<span class="bkx-sv">'+num(v)+'</span>';}
  const BOX=[[1,'דק׳','דקות'],[2,'נק׳','נקודות'],[17,'ריב׳','ריבאונדים'],[18,'אס׳','אסיסטים'],[5,'מהשדה','סלי שדה'],[9,'שלשות','שלשות'],[13,'עונשין','זריקות עונשין'],[19,'חט׳','חטיפות'],[21,'חס׳','חסימות'],[20,'איב׳','איבודים'],[22,'עב׳','עבירות'],[28,'מדד','נקודות מדד'],[23,'+/−','פלוס/מינוס']];
  function boxOf(g,c){
    const L1=c.lineups; if(!L1) return null;
    const mem={}; (g.members||[]).forEach(m=>mem[m.id]=m);
    const tb={}; (((L1.playersStatistics||{}).tables||[])[0]||{rows:[]}).rows.forEach(r=>{tb[r.playerId]=r;});
    const rows=[],out=[];
    (L1.members||[]).forEach(m=>{
      if(m.status===4) return;
      const p=mem[m.id]; if(!p) return;
      const v={}; (m.stats||[]).forEach(s=>v[s.type]=s.value);
      ((tb[m.id]||{}).values||[]).forEach(s=>{ if(v[s.columnNum]==null) v[s.columnNum]=s.value; });
      if(m.status===3||m.status===5) return;
      if(!m.hasStats||v[2]==null){ out.push({n:p.name,why:'לא שותף'}); return; }
      rows.push({n:p.name,no:p.jerseyNumber,start:m.status===1,v,il:ABROAD_IDS.has(p.athleteId)});
    });
    if(!rows.length) return null;
    return {rows,out};
  }
  function boxHtml(g){
    const b={home:boxOf(g,g.homeCompetitor),away:boxOf(g,g.awayCompetitor)};
    if(!b.home&&!b.away) return '';
    if(!b[boxSide]) boxSide=b.home?'home':'away';
    const B=b[boxSide];
    const cols=BOX.filter(c=>B.rows.some(r=>r.v[c[0]]!=null));
    const MAIN=[1,2,17,18], MORE=[5,9,13,23,28];
    const cc=c=>(MAIN.includes(c[0])?' m1':'')+((MORE.includes(c[0])&&!(c[0]===28&&cols.some(x=>x[0]===23)))?' m2':'')+([19,21,20,22].includes(c[0])?' m3':'');
    const grp=(t,rs)=>rs.length?'<tr class="bkx-grp"><th colspan="'+(cols.length+1)+'"><span>'+t+'</span></th></tr>'+rs.map(r=>'<tr'+(r.il?' class="bkx-mark"':'')+'><th scope="row"><em>'+(r.no!=null&&r.no>=0?r.no:'')+'</em><bdi>'+e(r.n)+'</bdi></th>'+cols.map(c=>{let v=r.v[c[0]]; if(v==null) v='–'; if(c[0]===23&&+v>0) v='+'+v; return '<td data-k="'+c[0]+'" class="'+(c[0]===2?'bkx-key':'')+cc(c)+'">'+num(v)+'</td>';}).join('')+'</tr>').join(''):'';
    return '<section class="bkm-card bkm-boxc" id="bkx-box"><div class="bkm-ch"><h3>'+MI.users+'בוקס סקור</h3></div>'+'<div class="bkx-seg" role="tablist">'+['home','away'].map(s=>{const c=g[s+'Competitor']; return b[s]?'<button type="button" role="tab" aria-selected="'+(s===boxSide)+'" class="'+(s===boxSide?'on':'')+'" data-bkx="side" data-v="'+s+'">'+logo(c.id,20)+'<bdi>'+e(c.shortName||c.name)+'</bdi></button>':'';}).join('')+'</div>'+
      '<div class="bkx-seg bkx-seg2" role="tablist" aria-label="סוג נתונים">'+[['main','עיקרי'],['more','קליעה'],['def','הגנה ועבירות']].map(m=>'<button type="button" role="tab" aria-selected="'+(m[0]===boxMode)+'" class="'+(m[0]===boxMode?'on':'')+'" data-bkx="mode" data-v="'+m[0]+'">'+m[1]+'</button>').join('')+'</div>'+
      '<div class="bkx-card bkx-scroll"><table class="bkx-box '+boxMode+'"><thead><tr><th scope="col">שחקן</th>'+cols.map(c=>'<th scope="col" class="'+cc(c)+'" title="'+c[2]+'">'+c[1]+'</th>').join('')+'</tr></thead><tbody>'+grp('חמישייה פותחת',B.rows.filter(r=>r.start))+grp('ספסל',B.rows.filter(r=>!r.start))+'</tbody></table></div>'+
      '<p class="bkx-note">חט׳ חטיפות · חס׳ חסימות · איב׳ איבודים · עב׳ עבירות</p>'+
      (B.out.length?'<p class="bkx-note">'+['לא שותף','נעדר','בספק'].map(w=>{const a=B.out.filter(o=>o.why===w); return a.length?({'לא שותף':'לא שותפו','נעדר':'נעדרים','בספק':'בספק'}[w])+': '+a.map(o=>e(o.n)).join(', '):'';}).filter(Boolean).join(' · ')+'</p>':'')+'</section>';
  }

  /* ---------- v196: full match screen ---------- */
  const MI={
    share:I('<path d="M12 15V4M8 8l4-4 4 4M5 13v6h14v-6"/>'),
    save:I('<path d="M6.5 3.5h11v17l-5.5-4-5.5 4z"/>'),
    link:I('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>'),
    pin:I('<path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>'),
    users:I('<circle cx="9" cy="8" r="3.2"/><path d="M3.5 19c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5M16 5.2a3 3 0 0 1 0 5.6M17.5 14.3c1.8.6 2.8 2.2 3 4.7"/>'),
    pulse:I('<path d="M3 12h4l2.5-6 4 12 2.5-6h5"/>'),
    hist:I('<path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1L3.5 8.5M3.5 4v4.5H8M12 7.5V12l3 2"/>'),
    trend:I('<path d="m3 17 6-6 4 4 8-8M15 7h6v6"/>'),
    cross:I('<path d="M9.5 4h5v5.5H20v5h-5.5V20h-5v-5.5H4v-5h5.5z"/>'),
    info:I('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>'),
    tv:I('<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M8 21h8"/>'),
    chart:I('<path d="M5 20v-6M12 20V9M19 20V4"/>'),
    user:I('<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4.5 4-6.5 8-6.5s7 2 8 6.5"/>')
  };
  let mTab='ov', mExtra={}, shareJob=null;
  const card=(ico,t,aside,body,id)=>body?'<section class="bkm-card"'+(id?' id="'+id+'"':'')+'><div class="bkm-ch"><h3>'+ico+e(t)+'</h3>'+(aside?'<small>'+aside+'</small>':'')+'</div>'+body+'</section>':'';
  const more=(tab,t)=>'<button type="button" class="bkm-more" data-bkx="mtab" data-v="'+tab+'">'+t+ICO.next+'</button>';
  const sn=c=>c.shortName||c.name;
  const photoUrl=(id,s)=>'https://imagescache.365scores.com/image/upload/f_png,w_'+(s||300)+',h_'+(s||300)+',c_limit/Athletes/'+id;
  const cutDone={};
  function cutFaces(){ main.querySelectorAll('img[data-cut]:not([src])').forEach(im=>{ const id=im.dataset.cut; Promise.resolve(abxPhoto(id)).then(r=>{ if(!r){ im.remove(); return; } cutDone[id]=r.src; im.src=r.src; if(!r.cut) im.classList.add('raw'); },()=>im.remove()); }); }
  const face=(p,s,cls)=>'<span class="bkm-face '+(cls||'')+'">'+MI.user+(p.athleteId&&p.imageVersion!==0?(cls==='big'?'<img data-cut="'+p.athleteId+'"'+(cutDone[p.athleteId]?' src="'+cutDone[p.athleteId]+'"':'')+' alt="">':'<img src="'+photoUrl(p.athleteId,s)+'" alt="" loading="lazy" decoding="async">'):'')+'</span>';
  const memMap=g=>{const m={}; (g.members||[]).forEach(x=>m[x.id]=x); return m;};
  const past=(arr,g)=>(arr||[]).filter(x=>isBk(x)&&done(x)&&scored(x)&&x.id!==g.id&&ts(x)<ts(g)).sort((x,y)=>ts(y)-ts(x));
  const winner=x=>x.homeCompetitor.score>x.awayCompetitor.score?x.homeCompetitor.id:x.awayCompetitor.id;
  const dmy=t=>{const d=dayOf(t); return dm(d)+'.'+d.slice(2,4);};
  const f1=n=>(Math.round(n*10)/10).toFixed(1);

  function mData(D){
    const g=D.g, X=mExtra[g.id]||{}, h=g.homeCompetitor, aw=g.awayCompetitor;
    const H2=X.h2h||{};
    const side2=c=>[H2.homeCompetitor,H2.awayCompetitor].find(x=>x&&x.id===c.id)||{};
    const t=X.table, rows=((t&&t.rows)||[]).filter(r=>r.competitor&&(!t.groups||!t.groups.length||r.groupNum!=null));
    const rh=rows.find(r=>r.competitor.id===h.id), ra=rows.find(r=>r.competitor.id===aw.id);
    return {g,h,a:aw,st:D.st||[],h2h:past(H2.h2hGames,g),fh:past(side2(h).recentGames,g),fa:past(side2(aw).recentGames,g),t,rows,rh,ra,cs:X.cs||[],tr:X.tr||[],pending:!X.ready};
  }
  async function loadExtra(g){
    if(mExtra[g.id]) return mExtra[g.id].job;
    const X=mExtra[g.id]={};
    const l=LG[g.competitionId];
    const soft=p=>p.catch(()=>null);
    X.job=Promise.all([
      (g.hasPreviousMeetings||g.hasRecentMatches)?soft(get('games/h2h','gameId='+g.id,600000)):null,
      (g.hasStandings!==false&&!(l&&l.cup))?soft(get('standings','competitions='+g.competitionId,300000)):null,
      soft(get('stats','competitions='+g.competitionId,900000)),
      (pre(g)&&g.hasTrends)?soft(get('trends','games='+g.id,600000)):null
    ]).then(r=>{
      X.h2h=r[0]&&r[0].game; X.table=r[1]&&r[1].standings&&r[1].standings[0];
      X.cs=(r[2]&&r[2].stats&&r[2].stats.competitorsStats&&r[2].stats.competitorsStats.tables)||[];
      X.tr=(r[3]&&r[3].trends)||[]; X.ready=true;
    });
    return X.job;
  }

  function cmpRow(name,hv,av,low,k){
    const x=sval(hv),y=sval(av),tot=Math.abs(x)+Math.abs(y)||1;
    const hw=low?x<y:x>y, aw=low?y<x:y>x;
    return '<div class="bkx-stat"'+(k?' data-k="'+k+'"':'')+'><div class="bkx-stat-r"><span class="bkx-hs'+(hw?' w':'')+'">'+statVal(hv)+'</span><span class="bkx-sn">'+e(name)+'</span><span class="bkx-as'+(aw?' w':'')+'">'+statVal(av)+'</span></div><div class="bkx-bars"><span><i class="bh'+(hw?' w':'')+'" style="width:'+(Math.max(0,x)/tot*100).toFixed(1)+'%"></i></span><span><i class="ba'+(aw?' w':'')+'" style="width:'+(Math.max(0,y)/tot*100).toFixed(1)+'%"></i></span></div></div>';
  }
  const duo=M=>'<div class="bkx-legend2"><span>'+logo(M.h.id,20)+'<bdi>'+e(sn(M.h))+'</bdi></span><span><bdi>'+e(sn(M.a))+'</bdi>'+logo(M.a.id,20)+'</span></div>';
  function gameStats(M){
    const A={},B={}; M.st.forEach(s=>{ if(s.competitorId===M.h.id) A[s.id]=s; else if(s.competitorId===M.a.id) B[s.id]=s; });
    return Object.keys(A).filter(k=>B[k]).sort((p,q)=>(A[p].order||0)-(A[q].order||0)).map(k=>({k:+k,n:A[k].name,h:A[k].value,a:B[k].value,low:[20,22,30,34].includes(+k)}));
  }
  function seasonStats(M){
    const out=[]; const {rh,ra}=M;
    if(rh&&ra&&rh.gamePlayed&&ra.gamePlayed&&rh.for&&ra.for){
      out.push({n:'נקודות למשחק',h:f1(rh.for/rh.gamePlayed),a:f1(ra.for/ra.gamePlayed)});
      out.push({n:'נקודות ספיגה למשחק',h:f1(rh.against/rh.gamePlayed),a:f1(ra.against/ra.gamePlayed),low:1});
    }
    M.cs.forEach(t=>{
      const v=id=>{const r=(t.rows||[]).find(r=>r.entity&&r.entity.id===id); return r&&r.stats&&r.stats[0]&&r.stats[0].value;};
      const h=v(M.h.id), aw=v(M.a.id);
      if(h!=null&&aw!=null&&/[\u0590-\u05ff]/.test(t.name)) out.push({n:t.name,h,a:aw,low:/איבודים|עבירות/.test(t.name),c:t.id});
    });
    return out;
  }
  const cmpList=arr=>arr.map(s=>cmpRow(s.n,s.h,s.a,s.low,s.k)).join('');

  function qList(g){ return scored(g)?(g.stages||[]).filter(s=>s.id!==22&&!s.isCurrent&&s.homeCompetitorScore>=0&&s.awayCompetitorScore>=0):[]; }
  const qLbl=s=>s.id>=16&&s.id<=19?'ר׳'+(s.id-15):e(s.shortName||s.name);
  function mQuarters(M){
    const qs=qList(M.g); if(!qs.length) return '';
    const line=(c,k,o,cls)=>'<tr class="'+cls+'"><th scope="row"><span>'+logo(c.id,22)+'<bdi>'+e(sn(c))+'</bdi></span></th>'+qs.map(s=>'<td class="'+(s[k]>s[o]?'w':'')+'">'+s[k]+'</td>').join('')+'<td class="bkx-key">'+c.score+'</td></tr>';
    return card(ICO.games,'תוצאה לפי רבעים','','<table class="bkx-q"><thead><tr><th></th>'+qs.map(s=>'<th scope="col" title="'+e(s.name)+'">'+qLbl(s)+'</th>').join('')+'<th scope="col">סה״כ</th></tr></thead><tbody>'+line(M.h,'homeCompetitorScore','awayCompetitorScore','bkx-h')+line(M.a,'awayCompetitorScore','homeCompetitorScore','bkx-a')+'</tbody></table>');
  }
  function mFlow(M){
    const qs=qList(M.g); if(qs.length<2) return '';
    let d=0; const pts=[0,...qs.map(s=>d+=s.homeCompetitorScore-s.awayCompetitorScore)];
    const mx=Math.max(6,...pts.map(Math.abs)), W=320,Hh=130,mid=Hh/2;
    const X=i=>W-14-i*(W-28)/(pts.length-1), Y=v=>mid-v/mx*(mid-16);
    const path=pts.map((v,i)=>(i?'L':'M')+X(i).toFixed(1)+' '+Y(v).toFixed(1)).join(' ');
    const area=path+' L'+X(pts.length-1)+' '+mid+' L'+X(0)+' '+mid+'Z';
    const svg='<svg class="bkm-flow" viewBox="0 0 320 150" role="img" aria-label="הפרש הנקודות בסוף כל רבע"><defs><clipPath id="bkmUp"><rect width="320" height="'+mid+'"/></clipPath><clipPath id="bkmDn"><rect y="'+mid+'" width="320" height="'+mid+'"/></clipPath></defs>'+
      '<line x1="0" x2="320" y1="'+mid+'" y2="'+mid+'" stroke="rgba(255,255,255,.2)" stroke-dasharray="4 4"/>'+
      '<path d="'+area+'" fill="rgba(196,255,42,.22)" clip-path="url(#bkmUp)"/><path d="'+area+'" fill="rgba(96,156,255,.25)" clip-path="url(#bkmDn)"/>'+
      '<path d="'+path+'" fill="none" stroke="#C4FF2A" stroke-width="2.5" stroke-linejoin="round" clip-path="url(#bkmUp)"/><path d="'+path+'" fill="none" stroke="#609CFF" stroke-width="2.5" stroke-linejoin="round" clip-path="url(#bkmDn)"/>'+
      qs.map((s,i)=>{const v=pts[i+1],x=X(i+1),y=Y(v); return '<circle cx="'+x+'" cy="'+y+'" r="4" fill="'+(v>0?'#C4FF2A':v<0?'#609CFF':'#ccc')+'"/><text x="'+x+'" y="'+(v<0?y+15:y-8)+'" fill="#fff" font-size="11" font-weight="700" text-anchor="middle">'+Math.abs(v)+'</text><text x="'+x+'" y="148" fill="#98A3B3" font-size="10.5" text-anchor="middle">'+qLbl(s)+'</text>';}).join('')+'</svg>';
    return card(MI.trend,'מהלך המשחק','הפרש בסוף כל רבע','<div class="bkm-fl"><span class="ch">▲ '+e(sn(M.h))+' ביתרון</span><span class="ca">▼ '+e(sn(M.a))+' ביתרון</span></div>'+svg);
  }

  const SUB={'Field Goals Average':'% מהשדה','Three Points Average':'% לשלוש','Offensive Rebounds Average':'ריב׳ התקפה','Defensive Rebounds Average':'ריב׳ הגנה','סלי שדה':'מהשדה','ריבאונד התקפה':'ריב׳ התקפה','ריבאונד הגנה':'ריב׳ הגנה','איבודים למשחק':'איבודים',"אס'/אי":'אס׳/איב׳'};
  const heb=s=>/[\u0590-\u05ff]/.test(s||'');
  const cats=g=>(((g.topPerformers||{}).categories)||[]).filter(c=>heb(c.name)&&(c.homePlayer||c.awayPlayer));
  function kpSide(M,c,p,side){
    const t=side==='h'?M.h:M.a;
    if(!p) return '<div class="bkm-kp '+side+'"></div>';
    const st=p.stats||[], main=st.find(s=>s.name===c.name)||st[0];
    const subs=st.filter(s=>s!==main&&(SUB[s.name]||heb(s.name))).slice(0,2);
    const mem=memMap(M.g)[p.id]; const no=mem&&mem.jerseyNumber>=0?mem.jerseyNumber:null;
    return '<div class="bkm-kp '+side+'"><div class="bkm-kp-ph">'+(no!=null?'<em>'+no+'</em>':'')+face(p,300,'big')+'<span class="bkm-kp-cr">'+logo(t.id,24)+'</span></div><b class="bkm-kp-n"><bdi>'+e(p.name)+'</bdi></b><small>'+e(p.positionName||'')+(no!=null?' · '+num('#'+no):'')+'</small><div class="bkm-kp-s">'+[main,...subs].filter(Boolean).map((s,i)=>'<span'+(i?'':' class="k"')+'><b>'+num(s.value)+'</b><i>'+e(SUB[s.name]||s.name)+'</i></span>').join('')+'</div></div>';
  }
  function mKey(M){
    const c=cats(M.g)[0]; if(!c) return '';
    return card(MI.users,pre(M.g)?'שחקני מפתח':'המצטיינים',pre(M.g)?'ממוצע למשחק':'במשחק הזה','<div class="bkm-kps">'+kpSide(M,c,c.homePlayer,'h')+kpSide(M,c,c.awayPlayer,'a')+'</div>'+(cats(M.g).length>1?more('players','לכל השחקנים המובילים'):''));
  }
  function mLeaders(M){
    const cs=cats(M.g); if(!cs.length) return '';
    const one=(c,p,s)=>{ if(!p) return '<div class="'+s+'"></div>'; const v=(p.stats||[]).find(x=>x.name===c.name)||(p.stats||[])[0]; return '<div class="'+s+'">'+face(p,120)+'<span><b>'+num(v?v.value:'')+'</b><bdi>'+e(p.name)+'</bdi></span></div>'; };
    return card(MI.chart,pre(M.g)?'מובילי הקבוצות':'המצטיינים במשחק',pre(M.g)?'ממוצע למשחק':'',cs.map(c=>'<div class="bkm-ld"><small>'+e(c.name)+'</small><div>'+one(c,c.homePlayer,'h')+one(c,c.awayPlayer,'a')+'</div></div>').join(''));
  }
  const INJ={calf:'שוק',thigh:'ירך',achilles:'אכילס',hamstring:'שריר הירך האחורי',ankle:'קרסול',knee:'ברך',thumb:'אגודל',shoulder:'כתף',finger:'אצבע',foot:'כף רגל',back:'גב',hip:'מפרק הירך',groin:'מפשעה',hand:'כף יד',wrist:'שורש כף היד',elbow:'מרפק',toe:'בוהן',head:'ראש',concussion:'זעזוע מוח',illness:'מחלה',personal:'סיבות אישיות',rest:'מנוחה',quadriceps:'ארבע ראשי',adductor:'מקרבים',abdomen:'בטן',neck:'צוואר',leg:'רגל',arm:'זרוע',heel:'עקב',rib:'צלע',ribs:'צלעות',nose:'אף',eye:'עין',face:'פנים',chest:'חזה','not injury related':'לא קשור לפציעה'};
  function missing(g,c){
    const mm=memMap(g);
    return (((c.lineups||{}).members)||[]).filter(m=>(m.status===3||m.status===5)&&mm[m.id]).map(m=>{
      const r=(m.injury&&m.injury.reason)||''; const why=heb(r)?r:(INJ[r.toLowerCase()]||(m.suspension?'הרחקה':''));
      return {p:mm[m.id],why,doubt:m.status===5||m.isDoubtful,pos:(m.position||{}).name};
    });
  }
  function mMissing(M){
    const A=missing(M.g,M.h),B=missing(M.g,M.a); if(!A.length&&!B.length) return '';
    const col=(c,arr)=>'<div class="bkm-ms"><div class="bkm-ms-h">'+logo(c.id,20)+'<bdi>'+e(sn(c))+'</bdi></div>'+(arr.length?arr.map(m=>'<div class="bkm-mi">'+face(m.p,100)+'<span><b><bdi>'+e(m.p.name)+'</bdi></b><small class="'+(m.doubt?'d':'o')+'">'+(m.doubt?'בספק':'נעדר')+(m.why?' · '+e(m.why):'')+'</small></span></div>').join(''):'<p class="bkm-none">לא דווחו חיסורים</p>')+'</div>';
    return card(MI.cross,'פציעות וחיסורים','','<div class="bkm-two">'+col(M.h,A)+col(M.a,B)+'</div>');
  }
  function mCoach(M){
    const mm=memMap(M.g);
    const f=c=>{const m=(((c.lineups||{}).members)||[]).find(m=>m.status===4&&mm[m.id]); return m&&mm[m.id];};
    const A=f(M.h),B=f(M.a); if(!A||!B) return '';
    const one=(p,c)=>'<div class="bkm-co">'+face(p,160)+'<b><bdi>'+e(p.name)+'</bdi></b><small>'+logo(c.id,16)+'<bdi>'+e(sn(c))+'</bdi></small></div>';
    return card(MI.user,'מאמני הקבוצות','','<div class="bkm-two">'+one(A,M.h)+one(B,M.a)+'</div>');
  }
  function mForm(M){
    if(!M.fh.length&&!M.fa.length) return '';
    const r=(c,arr)=>arr.length?'<div class="bkm-form"><div class="bkm-ft">'+logo(c.id,30)+'<span><bdi>'+e(sn(c))+'</bdi></span></div><div class="bkm-fc">'+arr.slice(0,5).map(x=>{const me=x.homeCompetitor.id===c.id?x.homeCompetitor:x.awayCompetitor, op=me===x.homeCompetitor?x.awayCompetitor:x.homeCompetitor, w=me.score>op.score;
      return '<a href="'+H+'/game/'+x.id+'" data-bkx="go" class="'+(w?'w':'l')+'" title="'+e(op.name)+'">'+logo(op.id,20)+'<b>'+me.score+'</b><span>'+op.score+'</span><i>'+(w?'ניצחון':'הפסד')+'</i></a>';}).join('')+'</div></div>':'';
    return card(MI.pulse,'כושר נוכחי','5 משחקים אחרונים',r(M.h,M.fh)+r(M.a,M.fa)+'<p class="bkm-cap">המשחק האחרון צמוד לקבוצה · המספר העליון הוא של הקבוצה</p>');
  }
  function h2hSum(M){
    const n=M.h2h.length, hw=M.h2h.filter(x=>winner(x)===M.h.id).length, aw=n-hw;
    return '<div class="bkm-h2s"><div class="h">'+logo(M.h.id,30)+'<b>'+hw+'</b><small>ניצחונות <bdi>'+e(sn(M.h))+'</bdi></small></div><div class="a">'+logo(M.a.id,30)+'<b>'+aw+'</b><small>ניצחונות <bdi>'+e(sn(M.a))+'</bdi></small></div></div><div class="bkm-split"><i style="flex:'+hw+'"></i><i style="flex:'+aw+'"></i></div>';
  }
  function miniGame(x){
    const h=x.homeCompetitor,aw=x.awayCompetitor;
    return '<a class="bkm-mg" href="'+H+'/game/'+x.id+'" data-bkx="go"><small>'+num(dmy(x.startTime))+' · '+e(compName(x))+'</small><span class="bkm-mgr"><span class="t'+(h.score<aw.score?' lo':'')+'">'+logo(h.id,20)+'<bdi>'+e(sn(h))+'</bdi></span><span class="s"><b class="bkx-hs'+(h.score<aw.score?' lo':'')+'">'+h.score+'</b><i>–</i><b class="bkx-as'+(aw.score<h.score?' lo':'')+'">'+aw.score+'</b></span><span class="t r'+(aw.score<h.score?' lo':'')+'">'+logo(aw.id,20)+'<bdi>'+e(sn(aw))+'</bdi></span></span></a>';
  }
  function mH2h(M,full){
    if(!M.h2h.length) return '';
    return card(MI.hist,'ראש בראש',M.h2h.length+' מפגשים אחרונים',h2hSum(M)+M.h2h.slice(0,full?15:3).map(miniGame).join('')+(full?'':more('h2h','לכל המפגשים')));
  }
  function mH2hAvg(M){
    if(M.h2h.length<2) return '';
    const avg=id=>f1(M.h2h.reduce((s,x)=>s+(x.homeCompetitor.id===id?x.homeCompetitor.score:x.awayCompetitor.score),0)/M.h2h.length);
    return card(MI.chart,'ממוצע במפגשים','',duo(M)+cmpRow('נקודות למשחק',avg(M.h.id),avg(M.a.id)));
  }
  function grpRows(M,r){ return M.rows.filter(x=>x.groupNum===r.groupNum).sort((p,q)=>p.position-q.position); }
  const grpName=(M,r)=>{const g=((M.t&&M.t.groups)||[]).find(g=>g.num===r.groupNum); return g?tr(g.name):'';};
  function mPos(M){
    if(!M.rh||!M.ra) return '';
    const one=(r,s)=>{const gname=grpName(M,r); return '<div class="'+s+'"><b>'+r.position+'</b><span><bdi>'+e(sn(r.competitor))+'</bdi><small>'+r.gamesWon+' נצ׳ · '+r.gamesLost+' הפ׳'+(gname?' · '+e(gname):'')+'</small></span></div>';};
    return card(ICO.tables,'מיקום בטבלה',e(compName(M.g)),'<div class="bkm-pos">'+one(M.rh,'h')+one(M.ra,'a')+'</div>'+more('table','לטבלה המלאה'));
  }
  function mTable(M){
    const r0=M.rh||M.ra; if(!r0) return '';
    const l=LG[M.g.competitionId]||{id:M.g.competitionId,name:compName(M.g)};
    const gs=[r0]; if(M.rh&&M.ra&&M.ra.groupNum!==M.rh.groupNum) gs.push(M.ra);
    return gs.map(r=>'<section class="bkm-tbl"><div class="bkm-ch"><h3>'+ICO.tables+e([compName(M.g),grpName(M,r)].filter(Boolean).join(' · '))+'</h3></div>'+tableHtml(M.t,grpRows(M,r),l).replace(/ class="bkx-mark"/g,'').replace(new RegExp('data-bkx-t="('+M.h.id+'|'+M.a.id+')"','g'),'$& class="bkm-hl"')+'</section>').join('');
  }
  function pred(g){ return (((g.promotedPredictions||{}).predictions)||[]).find(p=>p.options&&p.options.length===2); }
  function mPoll(M){
    const p=pred(M.g); if(!p||!p.showVotes||!p.totalVotes) return '';
    const o=[...p.options].sort((x,y)=>x.num-y.num), v=o.map(x=>x.vote&&x.vote.percentage);
    if(v[0]==null||v[1]==null) return '';
    return card(MI.chart,'מי תנצח?',num(p.totalVotes.toLocaleString('en-US'))+' הצבעות','<div class="bkm-split"><i style="flex:'+v[0]+'"></i><i style="flex:'+v[1]+'"></i></div><div class="bkm-tiles"><div class="h"><b>'+num(v[0]+'%')+'</b><small><bdi>'+e(sn(M.h))+'</bdi></small></div><div class="a"><b>'+num(v[1]+'%')+'</b><small><bdi>'+e(sn(M.a))+'</bdi></small></div></div>');
  }
  function mOdds(M){
    const p=pred(M.g), o=p&&p.odds&&p.odds.options; if(!o||o.length!==2) return '';
    const r=[...o].sort((x,y)=>x.num-y.num).map(x=>x.rate&&x.rate.decimal); if(!r[0]||!r[1]) return '';
    return card(MI.trend,'יחסי הימורים',e((p.odds.lineType&&p.odds.lineType.name||'').replace(' -',' – ')),'<div class="bkm-tiles odds"><div><small><bdi>'+e(sn(M.h))+'</bdi></small><b>'+num(r[0])+'</b></div><div><small><bdi>'+e(sn(M.a))+'</bdi></small><b>'+num(r[1])+'</b></div></div>');
  }
  function mTrends(M){
    const t=M.tr.filter(x=>heb(x.text)).slice(0,4); if(!t.length) return '';
    return card(MI.trend,'מגמות','',t.map(x=>'<div class="bkm-tr">'+logo((x.competitorIds||[])[0],22)+'<span>'+e(x.text).replace(/(\d+\/\d+)/,'<bdi dir="ltr">$1</bdi>')+'</span></div>').join(''));
  }
  const tvs=g=>(g.tvNetworks||[]).filter(t=>t.name&&(!t.countryId||t.countryId===6));
  function mTv(M){
    const t=tvs(M.g); if(!t.length) return '';
    return '<section class="bkm-card bkm-tv"><span class="bkm-tvi">'+MI.tv+'</span><span class="bkm-tvt"><small>ערוץ השידור</small><b>'+e(t.map(x=>x.name).join(' · '))+'</b></span>'+t.slice(0,2).map(x=>{const k=tvKeyFromName(x.name)||tvKeyFromId(x.id); return k&&TV_LOCAL[k]?'<span class="bkm-tvl"><img src="'+TV_LOCAL[k]+'" alt="'+e(x.name)+'"></span>':'';}).join('')+'</section>';
  }
  function mInfo(M){
    const g=M.g, info=[['מסגרת',[compName(g),stage(g)].filter(Boolean).join(' · ')],['מועד',fLong.format(new Date(dayOf(g.startTime)+'T12:00:00Z'))+' · '+hm(g.startTime)]];
    if(g.venue&&g.venue.name) info.push(['אולם',g.venue.name]);
    if(g.venue&&g.venue.capacity) info.push(['תפוסה',g.venue.capacity.toLocaleString('en-US')+' מקומות']);
    if(/ניטרלי/.test(g.winDescription||'')) info.push(['הערה','משחק באולם ניטרלי']);
    return card(MI.info,'פרטי המשחק','','<dl class="bkm-info">'+info.map(i=>'<div><dt>'+i[0]+'</dt><dd><bdi>'+e(i[1])+'</bdi></dd></div>').join('')+'</dl>');
  }
  function mTabs(M){
    const g=M.g, sc=scored(g), gs=gameStats(M), ss=seasonStats(M);
    const season=(arr,id,full)=>arr.length?card(MI.chart,'השוואה עונתית',e(compName(g)),duo(M)+cmpList(arr)+(full?'':more('stats','לכל הנתונים')),id):'';
    const game=(arr,id,full)=>arr.length?card(MI.chart,'סטטיסטיקה קבוצתית','',duo(M)+cmpList(arr)+(full?'':more('stats','לכל הנתונים')),id):'';
    const wait=M.pending?'<div class="bkm-card bkm-skel" aria-hidden="true"></div>':'';
    const box=sc?boxHtml(g):'';
    const ov=sc?[mQuarters(M),mKey(M),game(gs.filter(s=>[5,9,13,17,18,20].includes(s.k)),'',0),mFlow(M),live(g)?mTv(M):'',mForm(M),mH2h(M),mPos(M),live(g)?mMissing(M):'',mCoach(M),wait,mInfo(M)]
      :[mTv(M),mKey(M),mPos(M),mForm(M),season(ss.filter((s,i)=>!s.c||[1,2,4,7].includes(s.c)),'',0),mH2h(M),mMissing(M),mTrends(M),mCoach(M),mPoll(M),mOdds(M),wait,mInfo(M)];
    const stats=game(gs,'bkx-stats',1)+season(ss,'bkx-season',1);
    const pl=box+mLeaders(M)+(sc?mMissing(M):'');
    const hh=mH2h(M,1)+mH2hAvg(M)+(M.fh.length?card(MI.pulse,sn(M.h)+' · משחקים אחרונים','',M.fh.slice(0,5).map(miniGame).join('')):'')+(M.fa.length?card(MI.pulse,sn(M.a)+' · משחקים אחרונים','',M.fa.slice(0,5).map(miniGame).join('')):'');
    return [['ov','סקירה',ov.join('')],['stats','סטטיסטיקה',stats],['players',box?'בוקס סקור':'שחקנים',pl],['h2h','מפגשים',hh],['table','טבלה',mTable(M)]].filter(t=>t[2]);
  }
  function gameHtml(D){
    if(D.wrong) return '<div class="bkm-plain">'+backBtn+empty('המשחק לא נמצא','הקישור הזה לא מוביל למשחק כדורסל.')+'</div>';
    const M=mData(D), g=M.g, sc=scored(g);
    const tabs=mTabs(M); if(!tabs.some(t=>t[0]===mTab)) mTab='ov';
    const team=(c,cls)=>'<div class="bkh-team '+cls+'"><img src="'+teamLogo(c.id,120)+'" alt="" decoding="async"><span class="n'+(c.name.length>14?' long':'')+'"><bdi>'+e(c.name).replace(/\//g,'/<wbr>')+'</bdi></span></div>';
    const date=fLong.format(new Date(dayOf(g.startTime)+'T12:00:00Z'));
    const lg=LG[g.competitionId], cn=(lg&&lg.short)||compName(g), sg=stage(g);
    const comp='<span>'+e(cn)+'</span>'+(sg?'<span class="bkh-dot"></span><span>'+e(sg)+'</span>':'');
    const cc='bkh-comp'+((cn+sg).length>22?' long':'');
    return '<div class="bkm'+(live(g)?' is-live':'')+'">'+
      '<div class="bkm-top"><button type="button" class="bkm-btn" data-bkx="back" aria-label="חזרה">'+ICO.back+'</button><span class="bkm-tt">'+e(sn(M.h)+' – '+sn(M.a))+'</span><button type="button" class="bkm-btn lime" data-bkx="menu" aria-label="שיתוף" aria-haspopup="menu">'+MI.share+'</button>'+
      '<div class="bkm-menu" role="menu" hidden><button type="button" role="menuitem" data-bkx="share">'+MI.share+'שיתוף המשחק</button><button type="button" role="menuitem" data-bkx="save">'+MI.save+'שמירת תמונה</button><button type="button" role="menuitem" data-bkx="copy">'+MI.link+'העתקת קישור</button></div></div>'+
      '<div class="bkx-mhead bkm-hero bkh" data-bkx-g="'+g.id+'">'+
      '<div class="bkh-top"><img class="bkh-brand" src="/share/bkx-logo.png?v=1" alt="ספורט BB" width="70" height="52" decoding="async">'+(lg?'<a class="'+cc+'" href="'+H+'/tables/'+g.competitionId+'" data-bkx="go">'+comp+'</a>':'<div class="'+cc+'">'+comp+'</div>')+'<div></div></div>'+
      '<div class="bkh-main">'+team(M.h,'bkx-h')+'<div class="bkh-mid"><div class="bkh-day'+(live(g)?' live':done(g)?' done':'')+'">'+(live(g)?e(status(g))+(clock(g)?' '+num(clock(g)):''):e(pre(g)?rel(dayOf(g.startTime)):status(g)))+'</div>'+
      (sc?'<div class="bkh-score"><span class="bkx-hs">'+M.h.score+'</span><i>-</i><span class="bkx-as">'+M.a.score+'</span></div>':'<div class="bkh-time">'+num(hm(g.startTime))+'</div>')+
      '<div class="bkh-date">'+e(date.replace(/^יום /,''))+(sc?' · '+hm(g.startTime):'')+'</div></div>'+team(M.a,'bkx-a')+'</div>'+
      (g.venue&&g.venue.name?'<div class="bkh-venue"><span class="bkh-pin"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.4"/></svg></span><bdi>'+e(g.venue.name)+'</bdi></div>':'')+'</div>'+
      (tabs.length>1?'<div class="bkm-tabs" role="tablist">'+tabs.map(t=>'<button type="button" role="tab" aria-selected="'+(t[0]===mTab)+'" class="'+(t[0]===mTab?'on':'')+'" data-bkx="mtab" data-v="'+t[0]+'">'+t[1]+'</button>').join('')+'</div>':'')+
      '<div class="bkm-body">'+tabs.map(t=>'<div class="bkm-pane" data-pane="'+t[0]+'"'+(t[0]===mTab?'':' hidden')+'>'+t[2]+'</div>').join('')+
      '<div class="bkm-foot"><b>sportbblive.com</b><span>נתונים: 365Scores</span></div></div></div>';
  }
  function setTab(v){
    mTab=v;
    main.querySelectorAll('.bkm-tabs button').forEach(b=>{const o=b.dataset.v===v; b.classList.toggle('on',o); b.setAttribute('aria-selected',o);});
    main.querySelectorAll('.bkm-pane').forEach(p=>p.hidden=p.dataset.pane!==v);
    const hero=main.querySelector('.bkm-hero'); if(hero&&window.scrollY>hero.offsetHeight-50) sbbJump(hero.offsetHeight-50);
  }
  function toast(t){ const d=document.createElement('div'); d.className='bkm-toast'; d.setAttribute('role','status'); d.textContent=t; root.appendChild(d); setTimeout(()=>d.remove(),2200); }
  const loadImg=src=>new Promise(res=>{const im=new Image(); im.crossOrigin='anonymous'; im.onload=()=>res(im); im.onerror=()=>res(null); setTimeout(()=>res(null),6000); im.src=src;});
  function shareImage(D){
    const M=mData(D), g=M.g, key=[g.id,M.h.score,M.a.score,M.pending].join(':');
    if(shareJob&&shareJob.key===key) return shareJob.p;
    const p=(async()=>{
      const [bg,ih,ia]=await Promise.all([loadImg('/share/bkx-arena.webp'),loadImg(teamLogo(M.h.id,120)+'?c=1'),loadImg(teamLogo(M.a.id,120)+'?c=1')]);
      const c=document.createElement('canvas'); c.width=1080; c.height=1350; const x=c.getContext('2d');
      const F=(w,s)=>w+' '+s+'px Heebo, Arial, sans-serif';
      const txt=(t,X,Y,w,s,col,max)=>{x.font=F(w,s); x.fillStyle=col||'#fff'; x.textAlign='center'; x.direction='rtl'; x.fillText(String(t),X,Y,max||960);};
      x.fillStyle='#0a0d13'; x.fillRect(0,0,1080,1350);
      if(bg){const k=Math.max(1080/bg.width,760/bg.height); x.drawImage(bg,(1080-bg.width*k)/2,0,bg.width*k,bg.height*k);}
      const gr=x.createLinearGradient(0,0,0,780); gr.addColorStop(0,'rgba(10,13,19,.55)'); gr.addColorStop(.6,'rgba(10,13,19,.7)'); gr.addColorStop(1,'#0a0d13'); x.fillStyle=gr; x.fillRect(0,0,1080,780);
      txt('ספורט BB · כדורסל',540,90,800,40,'#C4FF2A');
      txt([compName(g),stage(g)].filter(Boolean).join(' · '),540,160,700,40);
      const img=(im,X)=>{ if(!im) return; const k=Math.min(220/im.width,220/im.height); x.drawImage(im,X-im.width*k/2,360-im.height*k/2,im.width*k,im.height*k); };
      img(ih,860); img(ia,220);
      txt(M.h.name,860,540,800,42,'#fff',360); txt(M.a.name,220,540,800,42,'#fff',360);
      txt(pre(g)?when(g.startTime):status(g),540,290,700,36,'#C4FF2A');
      if(scored(g)){ txt(M.h.score,640,400,800,104); txt('–',540,395,400,80,'#8a94a6'); txt(M.a.score,440,400,800,104); }
      else txt(hm(g.startTime),540,405,800,120);
      txt(fLong.format(new Date(dayOf(g.startTime)+'T12:00:00Z'))+(scored(g)?' · '+hm(g.startTime):''),540,620,600,34,'#c9d1dc');
      let rows=[];
      if(scored(g)){ rows=qList(g).map(s=>[s.name,s.homeCompetitorScore,s.awayCompetitorScore]); }
      else { if(M.rh&&M.ra) rows.push(['מיקום בטבלה',M.rh.position,M.ra.position],['ניצחונות',M.rh.gamesWon,M.ra.gamesWon],['הפסדים',M.rh.gamesLost,M.ra.gamesLost]); rows.push(...seasonStats(M).slice(0,2).map(s=>[s.n,s.h,s.a])); }
      rows=rows.slice(0,6);
      if(rows.length){ x.fillStyle='#151b25'; x.beginPath(); if(x.roundRect) x.roundRect(70,670,940,rows.length*84+30,36); else x.rect(70,670,940,rows.length*84+30); x.fill();
        rows.forEach((r,i)=>{const y=740+i*84; txt(r[1],880,y,800,42,'#C4FF2A'); txt(r[0],540,y,600,34,'#c9d1dc',420); txt(r[2],200,y,800,42,'#609CFF');}); }
      txt('sportbblive.com',540,1290,800,38);
      return await new Promise(res=>c.toBlob(res,'image/png'));
    })().catch(()=>null);
    shareJob={key,p}; p.then(b=>{ if(shareJob&&shareJob.key===key) shareJob.b=b; });
    return p;
  }
  const mLink=g=>'https://sportbblive.com/'+H+'/game/'+g.id;
  const mText=g=>g.homeCompetitor.name+' – '+g.awayCompetitor.name+' | '+(scored(g)?g.homeCompetitor.name+' '+g.homeCompetitor.score+', '+g.awayCompetitor.name+' '+g.awayCompetitor.score:when(g.startTime)+' '+hm(g.startTime))+' | '+compName(g);
  function saveBlob(b,g){ const u=URL.createObjectURL(b), l=document.createElement('a'); l.href=u; l.download='sportbb-basketball-'+g.id+'.png'; root.appendChild(l); l.click(); l.remove(); setTimeout(()=>URL.revokeObjectURL(u),4000); }
  function copyLink(g){ (navigator.clipboard?navigator.clipboard.writeText(mLink(g)):Promise.reject()).then(()=>toast('הקישור הועתק'),()=>toast(mLink(g))); }
  function doShare(D){
    const g=D.g, b=shareJob&&shareJob.b&&shareJob.key.indexOf(g.id+':')===0?shareJob.b:null;
    const run=blob=>{
      let file=null; try{ if(blob) file=new File([blob],'sportbb-basketball-'+g.id+'.png',{type:'image/png'}); }catch(err){}
      const text=mText(g)+'\n'+mLink(g);
      if(file&&navigator.canShare&&navigator.canShare({files:[file]})) return navigator.share({files:[file],title:'ספורט BB',text}).catch(()=>{});
      if(navigator.share) return navigator.share({title:'ספורט BB',text:mText(g),url:mLink(g)}).catch(()=>{});
      if(blob){ saveBlob(blob,g); toast('התמונה נשמרה'); } else copyLink(g);
    };
    if(b) run(b); else shareImage(D).then(run);
  }

  /* ---------- render ---------- */
  let cur=null;
  function center(sel){ const el=main.querySelector(sel); if(!el) return; const p=el.parentElement; const a=el.getBoundingClientRect(),b=p.getBoundingClientRect(); p.scrollLeft+= (a.left+a.width/2)-(b.left+b.width/2); }
  function paint(html){ const b=main.querySelector('#bkx-body')||main; b.innerHTML=html; cutFaces(); }
  async function render(mode){
    const my=++gen; const prev=route;
    route=parse(location.hash); route.key=location.hash; cur=null;
    const r=route;
    if(r.v==='games') lastDay=r.day;
    if(r.v==='tables') lastTable=r.id;
    if(r.v==='game'&&(!prev||prev.key!==r.key)){ boxSide='home'; boxMode='main'; mTab='ov'; }
    const tab=r.v==='game'?(r.tab=(prev&&(prev.v==='game'?prev.tab:prev.v))||'home'):r.v;
    root.querySelectorAll('.bkx-nav button').forEach(b=>{const a=b.dataset.v===tab; b.classList.toggle('on',a); if(a) b.setAttribute('aria-current','page'); else b.removeAttribute('aria-current');});
    main.classList.toggle('narrow',r.v==='game'); de.classList.toggle('bkm-open',r.v==='game');
    const y=mode==='restore'?(scrollMem[r.key]||0):mode==='keep'?(window.scrollY||0):0;
    if(r.v==='games'){ main.innerHTML=daysBar(r.day)+'<div id="bkx-body">'+loader('טוען משחקים…')+'</div>'; center('.bkx-day.on'); }
    else if(r.v==='tables'){ main.innerHTML=tablesShell(r.id); center('.bkx-chip.on'); }
    else main.innerHTML=r.v==='game'?'<div class="bkm-plain">'+backBtn+loader('טוען משחק…')+'</div>':loader('טוען משחקים…');
    if(mode!=='keep') sbbJump(0);
    try{
      await fill(r,my,false);
      if(my===gen&&y) sbbJump(y);
    }catch(err){
      if(my!==gen) return;
      console.warn('ספורט BB כדורסל:',err&&err.message);
      paint(r.v==='game'?'<div class="bkm-plain">'+backBtn+errorBox()+'</div>':errorBox());
    }
  }
  async function fill(r,my,fresh){
    let D,html;
    if(r.v==='home'){ D=await loadHome(fresh); if(my!==gen) return; html=homeHtml(D); }
    else if(r.v==='games'){ D=await loadDay(r.day,fresh); if(my!==gen) return; html=gamesHtml(D,r.day); }
    else if(r.v==='tables'){ D=await loadTable(r.id); if(my!==gen) return; html=tableView(D,r.id); }
    else { D=await loadGame(r.id,fresh); if(my!==gen) return; if(!fresh&&D.g&&ABROAD[D.g.awayCompetitor.id]&&!ABROAD[D.g.homeCompetitor.id]) boxSide='away'; if(fresh&&cur&&cur.st&&cur.st.length&&D.st&&!D.st.length) D.st=cur.st; html=gameHtml(D); }
    cur=D;
    if(r.v==='game'&&D.g){ const job=loadExtra(D.g); if(!mExtra[D.g.id].ready) job.then(()=>{ if(my===gen&&cur&&cur.g) paint(gameHtml(cur)); }); }
    const keep=[...main.querySelectorAll('.bkx-scroll,#bkx-body .bkx-chips')].map(x=>x.scrollLeft);
    const mini=fresh&&document.getElementById('bkx-mini'); const mh=mini&&mini.innerHTML;
    paint(html);
    [...main.querySelectorAll('.bkx-scroll,#bkx-body .bkx-chips')].forEach((x,i)=>{ if(keep[i]) x.scrollLeft=keep[i]; });
    if(r.v==='home'){ if(mh) document.getElementById('bkx-mini').innerHTML=mh; else fillMini(my); }
  }
  function tick(){
    if(!on||document.hidden||!route||!cur) return;
    const r=route, now=Date.now();
    const hot=g=>g&&(live(g)||(pre(g)&&ts(g)-now<120000&&now-ts(g)<4*36e5));
    const gs=r.v==='home'?cur.games:r.v==='games'?cur:r.v==='game'?[cur.g]:[];
    if(gs.some(hot)) fill(r,gen,true).catch(()=>{});
  }
  document.addEventListener('visibilitychange',()=>{ if(!document.hidden) tick(); });

  window.addEventListener('click',ev=>{
    const t=ev.target.closest&&ev.target.closest('[data-bkx],.bkx-date');
    const menu=root&&root.querySelector('.bkm-menu');
    if(menu&&!(t&&t.dataset.bkx==='menu')) menu.hidden=true;
    if(!t) return;
    if(t.classList.contains('bkx-date')){ try{ if(t.showPicker&&matchMedia('(pointer:fine)').matches) t.showPicker(); }catch(err){} return; }
    if(ev.metaKey||ev.ctrlKey) return;
    ev.preventDefault(); ev.stopPropagation();
    const a=t.dataset.bkx, v=t.dataset.v;
    if(a==='enter') return enter();
    if(a==='exit') return exit();
    if(a==='go') return go(t.getAttribute('href'));
    if(a==='tab'){ const h=v==='home'?H:v==='games'?H+'/games'+(lastDay&&lastDay!==today()?'/'+lastDay:''):H+'/tables/'+lastTable; return go(h); }
    if(a==='day') return go(H+'/games/'+v,true);
    if(a==='table') return go(H+'/tables/'+v,true);
    if(a==='retry') return render('keep');
    if(a==='back'){ if(innerDepth()>0) history.back(); else go(H,true); return; }
    if(a==='filter'){ filter=+v; const c=main.querySelector('.bkx-chips'), x=c?c.scrollLeft:0; paint(gamesHtml(cur,route.day)); const c2=main.querySelector('.bkx-chips'); if(c2) c2.scrollLeft=x; return; }
    if(a==='mtab') return setTab(v);
    if(a==='menu'){ menu.hidden=!menu.hidden; if(!menu.hidden&&cur&&cur.g) shareImage(cur); return; }
    if(a==='share'&&cur&&cur.g) return doShare(cur);
    if(a==='copy'&&cur&&cur.g) return copyLink(cur.g);
    if(a==='save'&&cur&&cur.g){ const g=cur.g; shareImage(cur).then(b=>{ if(b){ saveBlob(b,g); toast('התמונה נשמרה'); } else toast('לא הצלחנו להכין תמונה'); }); return; }
    if(a==='mode'){ boxMode=v; const b=document.getElementById('bkx-box'); if(b&&cur&&cur.g) b.outerHTML=boxHtml(cur.g); return; }
    if(a==='side'){ boxSide=v; const b=document.getElementById('bkx-box'); if(b&&cur&&cur.g) b.outerHTML=boxHtml(cur.g); }
  },true);
  return {nav,boot,isOn:()=>on,LEAGUES};
})();
bootFromHash();
})();

/* UI fix (19/12/2026): a long unbreakable Latin team name (e.g. "Oberlauterbach", "Reipertswiller")
   in a results row overflowed the narrow .hr-name cell at phone width and covered the score or the logo.
   Fix: only when such a name is actually wider than its cell, stack that row as
   logo / name on each side with the score between them, so the name sits under its logo
   and has enough width. A <wbr> in the middle of the long word lets it wrap if it is still too long.
   Rows whose names already fit, and Hebrew names, stay unchanged. sport.css is not changed. */
(function(){
  try{
    var CSS=''
      +'.hr-teams.latrow{grid-template-columns:minmax(0,1fr) auto minmax(0,1fr)!important;grid-template-areas:"hl sc al" "hn sc an"!important;row-gap:2px!important;justify-items:center}'
      +'.hr-teams.latrow>.tlogo:first-of-type{grid-area:hl;justify-self:center}'
      +'.hr-teams.latrow>.tlogo:last-of-type{grid-area:al;justify-self:center}'
      +'.hr-teams.latrow>.hr-name:not(.away){grid-area:hn;text-align:center}'
      +'.hr-teams.latrow>.hr-name.away{grid-area:an;text-align:center}'
      +'.hr-teams.latrow>.hr-score,.hr-teams.latrow>.hr-vs{grid-area:sc}';
    var LONG=/[A-Za-z]{12,}/;
    var busy=false;
    function escL(x){return String(x).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
    function ensureStyle(){
      if(document.getElementById('sbb-latrow')) return;
      var st=document.createElement('style');
      st.id='sbb-latrow';
      st.textContent=CSS;
      document.head.appendChild(st);
    }
    function originalText(el){
      if(el.getAttribute('data-lat-src')==null) el.setAttribute('data-lat-src', el.textContent||'');
      return el.getAttribute('data-lat-src')||'';
    }
    function withBreak(t){
      return t.replace(/[A-Za-z]{12,}/g, function(w){
        var cut=Math.ceil(w.length/2);
        return escL(w.slice(0,cut))+'<wbr>'+escL(w.slice(cut));
      });
    }
    function scan(){
      if(busy) return;
      busy=true;
      try{
        ensureStyle();
        var teamsList=document.querySelectorAll('.hr-teams');
        var i, j, teams, names, needs, t;
        for(i=0;i<teamsList.length;i++){
          teams=teamsList[i];
          names=teams.querySelectorAll('.hr-name');
          if(teams.classList.contains('latrow')){
            teams.classList.remove('latrow');
            for(j=0;j<names.length;j++){
              if(names[j].getAttribute('data-lat-src')!=null && names[j].querySelector('wbr')){
                names[j].textContent=names[j].getAttribute('data-lat-src');
              }
            }
          }
        }
        for(i=0;i<teamsList.length;i++){
          teams=teamsList[i];
          names=teams.querySelectorAll('.hr-name');
          needs=false;
          for(j=0;j<names.length;j++){
            t=originalText(names[j]);
            if(LONG.test(t) && names[j].scrollWidth>names[j].clientWidth+1) needs=true;
          }
          if(!needs) continue;
          teams.classList.add('latrow');
          for(j=0;j<names.length;j++){
            t=originalText(names[j]);
            if(LONG.test(t)) names[j].innerHTML=withBreak(t);
          }
        }
      }finally{
        busy=false;
      }
    }
    var pending=false;
    function schedule(){
      if(pending || busy) return;
      pending=true;
      (window.requestAnimationFrame||setTimeout)(function(){ pending=false; scan(); });
    }
    var start=function(){
      scan();
      new MutationObserver(function(){ if(!busy) schedule(); }).observe(document.body,{childList:true,subtree:true});
      window.addEventListener('resize', schedule);
    };
    if(document.body) start(); else document.addEventListener('DOMContentLoaded', start);
  }catch(e){}
})();

/* ===== v166: bundled html2canvas 1.4.1 (MIT, Niklas von Hertzen) + iOS Safari fix: clone iframe no longer depends only on its load event ===== */
;(function(){
/*!
 * html2canvas 1.4.1 <https://html2canvas.hertzen.com>
 * Copyright (c) 2022 Niklas von Hertzen <https://hertzen.com>
 * Released under MIT License
 */
!function(A,e){"object"==typeof exports&&"undefined"!=typeof module?module.exports=e():"function"==typeof define&&define.amd?define(e):(A="undefined"!=typeof globalThis?globalThis:A||self).html2canvas=e()}(this,function(){"use strict";
/*! *****************************************************************************
    Copyright (c) Microsoft Corporation.

    Permission to use, copy, modify, and/or distribute this software for any
    purpose with or without fee is hereby granted.

    THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
    REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY
    AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
    INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
    LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR
    OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
    PERFORMANCE OF THIS SOFTWARE.
    ***************************************************************************** */var r=function(A,e){return(r=Object.setPrototypeOf||{__proto__:[]}instanceof Array&&function(A,e){A.__proto__=e}||function(A,e){for(var t in e)Object.prototype.hasOwnProperty.call(e,t)&&(A[t]=e[t])})(A,e)};function A(A,e){if("function"!=typeof e&&null!==e)throw new TypeError("Class extends value "+String(e)+" is not a constructor or null");function t(){this.constructor=A}r(A,e),A.prototype=null===e?Object.create(e):(t.prototype=e.prototype,new t)}var h=function(){return(h=Object.assign||function(A){for(var e,t=1,r=arguments.length;t<r;t++)for(var B in e=arguments[t])Object.prototype.hasOwnProperty.call(e,B)&&(A[B]=e[B]);return A}).apply(this,arguments)};function a(A,s,o,i){return new(o=o||Promise)(function(t,e){function r(A){try{n(i.next(A))}catch(A){e(A)}}function B(A){try{n(i.throw(A))}catch(A){e(A)}}function n(A){var e;A.done?t(A.value):((e=A.value)instanceof o?e:new o(function(A){A(e)})).then(r,B)}n((i=i.apply(A,s||[])).next())})}function H(t,r){var B,n,s,o={label:0,sent:function(){if(1&s[0])throw s[1];return s[1]},trys:[],ops:[]},A={next:e(0),throw:e(1),return:e(2)};return"function"==typeof Symbol&&(A[Symbol.iterator]=function(){return this}),A;function e(e){return function(A){return function(e){if(B)throw new TypeError("Generator is already executing.");for(;o;)try{if(B=1,n&&(s=2&e[0]?n.return:e[0]?n.throw||((s=n.return)&&s.call(n),0):n.next)&&!(s=s.call(n,e[1])).done)return s;switch(n=0,(e=s?[2&e[0],s.value]:e)[0]){case 0:case 1:s=e;break;case 4:return o.label++,{value:e[1],done:!1};case 5:o.label++,n=e[1],e=[0];continue;case 7:e=o.ops.pop(),o.trys.pop();continue;default:if(!(s=0<(s=o.trys).length&&s[s.length-1])&&(6===e[0]||2===e[0])){o=0;continue}if(3===e[0]&&(!s||e[1]>s[0]&&e[1]<s[3])){o.label=e[1];break}if(6===e[0]&&o.label<s[1]){o.label=s[1],s=e;break}if(s&&o.label<s[2]){o.label=s[2],o.ops.push(e);break}s[2]&&o.ops.pop(),o.trys.pop();continue}e=r.call(t,o)}catch(A){e=[6,A],n=0}finally{B=s=0}if(5&e[0])throw e[1];return{value:e[0]?e[1]:void 0,done:!0}}([e,A])}}}function t(A,e,t){if(t||2===arguments.length)for(var r,B=0,n=e.length;B<n;B++)!r&&B in e||((r=r||Array.prototype.slice.call(e,0,B))[B]=e[B]);return A.concat(r||e)}var d=(B.prototype.add=function(A,e,t,r){return new B(this.left+A,this.top+e,this.width+t,this.height+r)},B.fromClientRect=function(A,e){return new B(e.left+A.windowBounds.left,e.top+A.windowBounds.top,e.width,e.height)},B.fromDOMRectList=function(A,e){e=Array.from(e).find(function(A){return 0!==A.width});return e?new B(e.left+A.windowBounds.left,e.top+A.windowBounds.top,e.width,e.height):B.EMPTY},B.EMPTY=new B(0,0,0,0),B);function B(A,e,t,r){this.left=A,this.top=e,this.width=t,this.height=r}for(var f=function(A,e){return d.fromClientRect(A,e.getBoundingClientRect())},Q=function(A){for(var e=[],t=0,r=A.length;t<r;){var B,n=A.charCodeAt(t++);55296<=n&&n<=56319&&t<r?56320==(64512&(B=A.charCodeAt(t++)))?e.push(((1023&n)<<10)+(1023&B)+65536):(e.push(n),t--):e.push(n)}return e},g=function(){for(var A=[],e=0;e<arguments.length;e++)A[e]=arguments[e];if(String.fromCodePoint)return String.fromCodePoint.apply(String,A);var t=A.length;if(!t)return"";for(var r=[],B=-1,n="";++B<t;){var s=A[B];s<=65535?r.push(s):(s-=65536,r.push(55296+(s>>10),s%1024+56320)),(B+1===t||16384<r.length)&&(n+=String.fromCharCode.apply(String,r),r.length=0)}return n},e="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/",n="undefined"==typeof Uint8Array?[]:new Uint8Array(256),s=0;s<e.length;s++)n[e.charCodeAt(s)]=s;for(var o="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/",c="undefined"==typeof Uint8Array?[]:new Uint8Array(256),i=0;i<o.length;i++)c[o.charCodeAt(i)]=i;function w(A,e,t){return A.slice?A.slice(e,t):new Uint16Array(Array.prototype.slice.call(A,e,t))}var U=(l.prototype.get=function(A){var e;if(0<=A){if(A<55296||56319<A&&A<=65535)return e=this.index[A>>5],this.data[e=(e<<2)+(31&A)];if(A<=65535)return e=this.index[2048+(A-55296>>5)],this.data[e=(e<<2)+(31&A)];if(A<this.highStart)return e=this.index[e=2080+(A>>11)],e=this.index[e+=A>>5&63],this.data[e=(e<<2)+(31&A)];if(A<=1114111)return this.data[this.highValueIndex]}return this.errorValue},l);function l(A,e,t,r,B,n){this.initialValue=A,this.errorValue=e,this.highStart=t,this.highValueIndex=r,this.index=B,this.data=n}for(var C="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/",u="undefined"==typeof Uint8Array?[]:new Uint8Array(256),F=0;F<C.length;F++)u[C.charCodeAt(F)]=F;function p(A,e,t,r){var B=r[t];if(Array.isArray(A)?-1!==A.indexOf(B):A===B)for(var n=t;n<=r.length;){if((o=r[++n])===e)return 1;if(o!==D)break}if(B===D)for(n=t;0<n;){var s=r[--n];if(Array.isArray(A)?-1!==A.indexOf(s):A===s)for(var o,i=t;i<=r.length;){if((o=r[++i])===e)return 1;if(o!==D)break}if(s!==D)break}}function E(A,e){for(var t=A;0<=t;){var r=e[t];if(r!==D)return r;t--}return 0}function I(t,A){var e=(B=function(A,r){void 0===r&&(r="strict");var B=[],n=[],s=[];return A.forEach(function(A,e){var t=rA.get(A);if(50<t?(s.push(!0),t-=50):s.push(!1),-1!==["normal","auto","loose"].indexOf(r)&&-1!==[8208,8211,12316,12448].indexOf(A))return n.push(e),B.push(16);if(4!==t&&11!==t)return n.push(e),31===t?B.push("strict"===r?O:q):t===AA||29===t?B.push(J):43===t?131072<=A&&A<=196605||196608<=A&&A<=262141?B.push(q):B.push(J):void B.push(t);if(0===e)return n.push(e),B.push(J);t=B[e-1];return-1===iA.indexOf(t)?(n.push(n[e-1]),B.push(t)):(n.push(e),B.push(J))}),[n,B,s]}(t,(A=A||{lineBreak:"normal",wordBreak:"normal"}).lineBreak))[0],r=B[1],B=B[2];return[e,r="break-all"===A.wordBreak||"break-word"===A.wordBreak?r.map(function(A){return-1!==[R,J,AA].indexOf(A)?q:A}):r,"keep-all"===A.wordBreak?B.map(function(A,e){return A&&19968<=t[e]&&t[e]<=40959}):void 0]}var y,K,m,L,b,D=10,v=13,x=15,M=17,S=18,T=19,G=20,O=21,V=22,k=24,R=25,N=26,P=27,X=28,J=30,Y=32,W=33,Z=34,_=35,q=37,j=38,z=39,$=40,AA=42,eA=[9001,65288],tA="×",rA=(m=function(A){var e,t,r,B,n=.75*A.length,s=A.length,o=0;"="===A[A.length-1]&&(n--,"="===A[A.length-2]&&n--);for(var n=new("undefined"!=typeof ArrayBuffer&&"undefined"!=typeof Uint8Array&&void 0!==Uint8Array.prototype.slice?ArrayBuffer:Array)(n),i=Array.isArray(n)?n:new Uint8Array(n),Q=0;Q<s;Q+=4)e=c[A.charCodeAt(Q)],t=c[A.charCodeAt(Q+1)],r=c[A.charCodeAt(Q+2)],B=c[A.charCodeAt(Q+3)],i[o++]=e<<2|t>>4,i[o++]=(15&t)<<4|r>>2,i[o++]=(3&r)<<6|63&B;return n}(y="KwAAAAAAAAAACA4AUD0AADAgAAACAAAAAAAIABAAGABAAEgAUABYAGAAaABgAGgAYgBqAF8AZwBgAGgAcQB5AHUAfQCFAI0AlQCdAKIAqgCyALoAYABoAGAAaABgAGgAwgDKAGAAaADGAM4A0wDbAOEA6QDxAPkAAQEJAQ8BFwF1AH0AHAEkASwBNAE6AUIBQQFJAVEBWQFhAWgBcAF4ATAAgAGGAY4BlQGXAZ8BpwGvAbUBvQHFAc0B0wHbAeMB6wHxAfkBAQIJAvEBEQIZAiECKQIxAjgCQAJGAk4CVgJeAmQCbAJ0AnwCgQKJApECmQKgAqgCsAK4ArwCxAIwAMwC0wLbAjAA4wLrAvMC+AIAAwcDDwMwABcDHQMlAy0DNQN1AD0DQQNJA0kDSQNRA1EDVwNZA1kDdQB1AGEDdQBpA20DdQN1AHsDdQCBA4kDkQN1AHUAmQOhA3UAdQB1AHUAdQB1AHUAdQB1AHUAdQB1AHUAdQB1AHUAdQB1AKYDrgN1AHUAtgO+A8YDzgPWAxcD3gPjA+sD8wN1AHUA+wMDBAkEdQANBBUEHQQlBCoEFwMyBDgEYABABBcDSARQBFgEYARoBDAAcAQzAXgEgASIBJAEdQCXBHUAnwSnBK4EtgS6BMIEyAR1AHUAdQB1AHUAdQCVANAEYABgAGAAYABgAGAAYABgANgEYADcBOQEYADsBPQE/AQEBQwFFAUcBSQFLAU0BWQEPAVEBUsFUwVbBWAAYgVgAGoFcgV6BYIFigWRBWAAmQWfBaYFYABgAGAAYABgAKoFYACxBbAFuQW6BcEFwQXHBcEFwQXPBdMF2wXjBeoF8gX6BQIGCgYSBhoGIgYqBjIGOgZgAD4GRgZMBmAAUwZaBmAAYABgAGAAYABgAGAAYABgAGAAYABgAGIGYABpBnAGYABgAGAAYABgAGAAYABgAGAAYAB4Bn8GhQZgAGAAYAB1AHcDFQSLBmAAYABgAJMGdQA9A3UAmwajBqsGqwaVALMGuwbDBjAAywbSBtIG1QbSBtIG0gbSBtIG0gbdBuMG6wbzBvsGAwcLBxMHAwcbByMHJwcsBywHMQcsB9IGOAdAB0gHTgfSBkgHVgfSBtIG0gbSBtIG0gbSBtIG0gbSBiwHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAdgAGAALAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAdbB2MHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsB2kH0gZwB64EdQB1AHUAdQB1AHUAdQB1AHUHfQdgAIUHjQd1AHUAlQedB2AAYAClB6sHYACzB7YHvgfGB3UAzgfWBzMB3gfmB1EB7gf1B/0HlQENAQUIDQh1ABUIHQglCBcDLQg1CD0IRQhNCEEDUwh1AHUAdQBbCGMIZAhlCGYIZwhoCGkIYwhkCGUIZghnCGgIaQhjCGQIZQhmCGcIaAhpCGMIZAhlCGYIZwhoCGkIYwhkCGUIZghnCGgIaQhjCGQIZQhmCGcIaAhpCGMIZAhlCGYIZwhoCGkIYwhkCGUIZghnCGgIaQhjCGQIZQhmCGcIaAhpCGMIZAhlCGYIZwhoCGkIYwhkCGUIZghnCGgIaQhjCGQIZQhmCGcIaAhpCGMIZAhlCGYIZwhoCGkIYwhkCGUIZghnCGgIaQhjCGQIZQhmCGcIaAhpCGMIZAhlCGYIZwhoCGkIYwhkCGUIZghnCGgIaQhjCGQIZQhmCGcIaAhpCGMIZAhlCGYIZwhoCGkIYwhkCGUIZghnCGgIaQhjCGQIZQhmCGcIaAhpCGMIZAhlCGYIZwhoCGkIYwhkCGUIZghnCGgIaQhjCGQIZQhmCGcIaAhpCGMIZAhlCGYIZwhoCGkIYwhkCGUIZghnCGgIaQhjCGQIZQhmCGcIaAhpCGMIZAhlCGYIZwhoCGkIYwhkCGUIZghnCGgIaQhjCGQIZQhmCGcIaAhpCGMIZAhlCGYIZwhoCGkIYwhkCGUIZghnCGgIaQhjCGQIZQhmCGcIaAhpCGMIZAhlCGYIZwhoCGkIYwhkCGUIZghnCGgIaQhjCGQIZQhmCGcIaAhpCGMIZAhlCGYIZwhoCGkIYwhkCGUIZghnCGgIaQhjCGQIZQhmCGcIaAhpCGMIZAhlCGYIZwhoCGkIYwhkCGUIZghnCGgIaQhjCGQIZQhmCGcIaAhpCGMIZAhlCGYIZwhoCGkIYwhkCGUIZghnCGgIaQhjCGQIZQhmCGcIaAhpCGMIZAhlCGYIZwhoCGkIYwhkCGUIZghnCGgIaQhjCGQIZQhmCGcIaAhpCGMIZAhlCGYIZwhoCGkIYwhkCGUIZghnCGgIcAh3CHoIMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwAIIIggiCCIIIggiCCIIIggiCCIIIggiCCIIIggiCCIIIggiCCIIIggiCCIIIggiCCIIIggiCCIIIggiCCIIIgggwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAALAcsBywHLAcsBywHLAcsBywHLAcsB4oILAcsB44I0gaWCJ4Ipgh1AHUAqgiyCHUAdQB1AHUAdQB1AHUAdQB1AHUAtwh8AXUAvwh1AMUIyQjRCNkI4AjoCHUAdQB1AO4I9gj+CAYJDgkTCS0HGwkjCYIIggiCCIIIggiCCIIIggiCCIIIggiCCIIIggiCCIIIggiCCIIIggiCCIIIggiCCIIIggiCCIIIggiCCIIIggiAAIAAAAFAAYABgAGIAXwBgAHEAdQBFAJUAogCyAKAAYABgAEIA4ABGANMA4QDxAMEBDwE1AFwBLAE6AQEBUQF4QkhCmEKoQrhCgAHIQsAB0MLAAcABwAHAAeDC6ABoAHDCwMMAAcABwAHAAdDDGMMAAcAB6MM4wwjDWMNow3jDaABoAGgAaABoAGgAaABoAGgAaABoAGgAaABoAGgAaABoAGgAaABoAEjDqABWw6bDqABpg6gAaABoAHcDvwOPA+gAaABfA/8DvwO/A78DvwO/A78DvwO/A78DvwO/A78DvwO/A78DvwO/A78DvwO/A78DvwO/A78DvwO/A78DpcPAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcAB9cPKwkyCToJMAB1AHUAdQBCCUoJTQl1AFUJXAljCWcJawkwADAAMAAwAHMJdQB2CX4JdQCECYoJjgmWCXUAngkwAGAAYABxAHUApgn3A64JtAl1ALkJdQDACTAAMAAwADAAdQB1AHUAdQB1AHUAdQB1AHUAowYNBMUIMAAwADAAMADICcsJ0wnZCRUE4QkwAOkJ8An4CTAAMAB1AAAKvwh1AAgKDwoXCh8KdQAwACcKLgp1ADYKqAmICT4KRgowADAAdQB1AE4KMAB1AFYKdQBeCnUAZQowADAAMAAwADAAMAAwADAAMAAVBHUAbQowADAAdQC5CXUKMAAwAHwBxAijBogEMgF9CoQKiASMCpQKmgqIBKIKqgquCogEDQG2Cr4KxgrLCjAAMADTCtsKCgHjCusK8Qr5CgELMAAwADAAMAB1AIsECQsRC3UANAEZCzAAMAAwADAAMAB1ACELKQswAHUANAExCzkLdQBBC0kLMABRC1kLMAAwADAAMAAwADAAdQBhCzAAMAAwAGAAYABpC3ELdwt/CzAAMACHC4sLkwubC58Lpwt1AK4Ltgt1APsDMAAwADAAMAAwADAAMAAwAL4LwwvLC9IL1wvdCzAAMADlC+kL8Qv5C/8LSQswADAAMAAwADAAMAAwADAAMAAHDDAAMAAwADAAMAAODBYMHgx1AHUAdQB1AHUAdQB1AHUAdQB1AHUAdQB1AHUAdQB1AHUAdQB1AHUAdQB1AHUAdQB1AHUAdQB1ACYMMAAwADAAdQB1AHUALgx1AHUAdQB1AHUAdQA2DDAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwAHUAdQB1AHUAdQB1AHUAdQB1AHUAdQB1AHUAdQB1AHUAdQB1AD4MdQBGDHUAdQB1AHUAdQB1AEkMdQB1AHUAdQB1AFAMMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwAHUAdQB1AHUAdQB1AHUAdQB1AHUAdQB1AHUAdQBYDHUAdQB1AF8MMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAB1AHUAdQB1AHUAdQB1AHUAdQB1AHUAdQB1AHUAdQB1AHUA+wMVBGcMMAAwAHwBbwx1AHcMfwyHDI8MMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAYABgAJcMMAAwADAAdQB1AJ8MlQClDDAAMACtDCwHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsB7UMLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHdQB1AHUAdQB1AHUAdQB1AHUAdQB1AHUAdQB1AA0EMAC9DDAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAsBywHLAcsBywHLAcsBywHLQcwAMEMyAwsBywHLAcsBywHLAcsBywHLAcsBywHzAwwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwAHUAdQB1ANQM2QzhDDAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMABgAGAAYABgAGAAYABgAOkMYADxDGAA+AwADQYNYABhCWAAYAAODTAAMAAwADAAFg1gAGAAHg37AzAAMAAwADAAYABgACYNYAAsDTQNPA1gAEMNPg1LDWAAYABgAGAAYABgAGAAYABgAGAAUg1aDYsGVglhDV0NcQBnDW0NdQ15DWAAYABgAGAAYABgAGAAYABgAGAAYABgAGAAYABgAGAAlQCBDZUAiA2PDZcNMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAnw2nDTAAMAAwADAAMAAwAHUArw23DTAAMAAwADAAMAAwADAAMAAwADAAMAB1AL8NMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAB1AHUAdQB1AHUAdQDHDTAAYABgAM8NMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAA1w11ANwNMAAwAD0B5A0wADAAMAAwADAAMADsDfQN/A0EDgwOFA4wABsOMAAwADAAMAAwADAAMAAwANIG0gbSBtIG0gbSBtIG0gYjDigOwQUuDsEFMw7SBjoO0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIGQg5KDlIOVg7SBtIGXg5lDm0OdQ7SBtIGfQ6EDooOjQ6UDtIGmg6hDtIG0gaoDqwO0ga0DrwO0gZgAGAAYADEDmAAYAAkBtIGzA5gANIOYADaDokO0gbSBt8O5w7SBu8O0gb1DvwO0gZgAGAAxA7SBtIG0gbSBtIGYABgAGAAYAAED2AAsAUMD9IG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIGFA8sBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAccD9IGLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHJA8sBywHLAcsBywHLAccDywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywPLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAc0D9IG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIGLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAccD9IG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIGFA8sBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHLAcsBywHPA/SBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gbSBtIG0gYUD0QPlQCVAJUAMAAwADAAMACVAJUAlQCVAJUAlQCVAEwPMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAA//8EAAQABAAEAAQABAAEAAQABAANAAMAAQABAAIABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQACgATABcAHgAbABoAHgAXABYAEgAeABsAGAAPABgAHABLAEsASwBLAEsASwBLAEsASwBLABgAGAAeAB4AHgATAB4AUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQABYAGwASAB4AHgAeAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAAWAA0AEQAeAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArAAQABAAEAAQABAAFAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAJABYAGgAbABsAGwAeAB0AHQAeAE8AFwAeAA0AHgAeABoAGwBPAE8ADgBQAB0AHQAdAE8ATwAXAE8ATwBPABYAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAB0AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAdAFAAUABQAFAAUABQAFAAUAAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAFAAHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAAeAB4AHgAeAFAATwBAAE8ATwBPAEAATwBQAFAATwBQAB4AHgAeAB4AHgAeAB0AHQAdAB0AHgAdAB4ADgBQAFAAUABQAFAAHgAeAB4AHgAeAB4AHgBQAB4AUAAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4ABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAJAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAkACQAJAAkACQAJAAkABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAeAB4AHgAeAFAAHgAeAB4AKwArAFAAUABQAFAAGABQACsAKwArACsAHgAeAFAAHgBQAFAAUAArAFAAKwAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AKwAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4ABAAEAAQABAAEAAQABAAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgArAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAArACsAUAAeAB4AHgAeAB4AHgBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAAYAA0AKwArAB4AHgAbACsABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQADQAEAB4ABAAEAB4ABAAEABMABAArACsAKwArACsAKwArACsAVgBWAFYAVgBWAFYAVgBWAFYAVgBWAFYAVgBWAFYAVgBWAFYAVgBWAFYAVgBWAFYAVgBWAFYAKwArACsAKwBWAFYAVgBWAB4AHgArACsAKwArACsAKwArACsAKwArACsAHgAeAB4AHgAeAB4AHgAeAB4AGgAaABoAGAAYAB4AHgAEAAQABAAEAAQABAAEAAQABAAEAAQAEwAEACsAEwATAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABABLAEsASwBLAEsASwBLAEsASwBLABoAGQAZAB4AUABQAAQAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQABMAUAAEAAQABAAEAAQABAAEAB4AHgAEAAQABAAEAAQABABQAFAABAAEAB4ABAAEAAQABABQAFAASwBLAEsASwBLAEsASwBLAEsASwBQAFAAUAAeAB4AUAAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AKwAeAFAABABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEACsAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAABAAEAAQABAAEAAQABAAEAAQABAAEAFAAKwArACsAKwArACsAKwArACsAKwArACsAKwArAEsASwBLAEsASwBLAEsASwBLAEsAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAABAAEAAQABAAEAAQABAAEAAQAUABQAB4AHgAYABMAUAArACsABAAbABsAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAAEAAQABAAEAFAABAAEAAQABAAEAFAABAAEAAQAUAAEAAQABAAEAAQAKwArAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeACsAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAAEAAQABAArACsAHgArAFAAUABQAFAAUABQAFAAUABQAFAAUAArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAArAFAAUABQAFAAUABQAFAAUABQAFAAKwArACsAKwArACsAKwArACsAKwArAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAB4ABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAAQABAAEAFAABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQAUAAEAAQABAAEAAQABAAEAFAAUABQAFAAUABQAFAAUABQAFAABAAEAA0ADQBLAEsASwBLAEsASwBLAEsASwBLAB4AUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAAEAAQABAArAFAAUABQAFAAUABQAFAAUAArACsAUABQACsAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAKwBQAFAAUABQAFAAUABQACsAUAArACsAKwBQAFAAUABQACsAKwAEAFAABAAEAAQABAAEAAQABAArACsABAAEACsAKwAEAAQABABQACsAKwArACsAKwArACsAKwAEACsAKwArACsAUABQACsAUABQAFAABAAEACsAKwBLAEsASwBLAEsASwBLAEsASwBLAFAAUAAaABoAUABQAFAAUABQAEwAHgAbAFAAHgAEACsAKwAEAAQABAArAFAAUABQAFAAUABQACsAKwArACsAUABQACsAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAKwBQAFAAUABQAFAAUABQACsAUABQACsAUABQACsAUABQACsAKwAEACsABAAEAAQABAAEACsAKwArACsABAAEACsAKwAEAAQABAArACsAKwAEACsAKwArACsAKwArACsAUABQAFAAUAArAFAAKwArACsAKwArACsAKwBLAEsASwBLAEsASwBLAEsASwBLAAQABABQAFAAUAAEAB4AKwArACsAKwArACsAKwArACsAKwAEAAQABAArAFAAUABQAFAAUABQAFAAUABQACsAUABQAFAAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAKwBQAFAAUABQAFAAUABQACsAUABQACsAUABQAFAAUABQACsAKwAEAFAABAAEAAQABAAEAAQABAAEACsABAAEAAQAKwAEAAQABAArACsAUAArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwBQAFAABAAEACsAKwBLAEsASwBLAEsASwBLAEsASwBLAB4AGwArACsAKwArACsAKwArAFAABAAEAAQABAAEAAQAKwAEAAQABAArAFAAUABQAFAAUABQAFAAUAArACsAUABQACsAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAAQABAAEAAQABAArACsABAAEACsAKwAEAAQABAArACsAKwArACsAKwArAAQABAAEACsAKwArACsAUABQACsAUABQAFAABAAEACsAKwBLAEsASwBLAEsASwBLAEsASwBLAB4AUABQAFAAUABQAFAAUAArACsAKwArACsAKwArACsAKwArAAQAUAArAFAAUABQAFAAUABQACsAKwArAFAAUABQACsAUABQAFAAUAArACsAKwBQAFAAKwBQACsAUABQACsAKwArAFAAUAArACsAKwBQAFAAUAArACsAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUAArACsAKwArAAQABAAEAAQABAArACsAKwAEAAQABAArAAQABAAEAAQAKwArAFAAKwArACsAKwArACsABAArACsAKwArACsAKwArACsAKwArAEsASwBLAEsASwBLAEsASwBLAEsAUABQAFAAHgAeAB4AHgAeAB4AGwAeACsAKwArACsAKwAEAAQABAAEAAQAUABQAFAAUABQAFAAUABQACsAUABQAFAAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAArAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAKwArACsAUAAEAAQABAAEAAQABAAEACsABAAEAAQAKwAEAAQABAAEACsAKwArACsAKwArACsABAAEACsAUABQAFAAKwArACsAKwArAFAAUAAEAAQAKwArAEsASwBLAEsASwBLAEsASwBLAEsAKwArACsAKwArACsAKwAOAFAAUABQAFAAUABQAFAAHgBQAAQABAAEAA4AUABQAFAAUABQAFAAUABQACsAUABQAFAAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAArAFAAUABQAFAAUABQAFAAUABQAFAAKwBQAFAAUABQAFAAKwArAAQAUAAEAAQABAAEAAQABAAEACsABAAEAAQAKwAEAAQABAAEACsAKwArACsAKwArACsABAAEACsAKwArACsAKwArACsAUAArAFAAUAAEAAQAKwArAEsASwBLAEsASwBLAEsASwBLAEsAKwBQAFAAKwArACsAKwArACsAKwArACsAKwArACsAKwAEAAQABAAEAFAAUABQAFAAUABQAFAAUABQACsAUABQAFAAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAABAAEAFAABAAEAAQABAAEAAQABAArAAQABAAEACsABAAEAAQABABQAB4AKwArACsAKwBQAFAAUAAEAFAAUABQAFAAUABQAFAAUABQAFAABAAEACsAKwBLAEsASwBLAEsASwBLAEsASwBLAFAAUABQAFAAUABQAFAAUABQABoAUABQAFAAUABQAFAAKwAEAAQABAArAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQACsAKwArAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAArAFAAUABQAFAAUABQAFAAUABQACsAUAArACsAUABQAFAAUABQAFAAUAArACsAKwAEACsAKwArACsABAAEAAQABAAEAAQAKwAEACsABAAEAAQABAAEAAQABAAEACsAKwArACsAKwArAEsASwBLAEsASwBLAEsASwBLAEsAKwArAAQABAAeACsAKwArACsAKwArACsAKwArACsAKwArAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXAAqAFwAXAAqACoAKgAqACoAKgAqACsAKwArACsAGwBcAFwAXABcAFwAXABcACoAKgAqACoAKgAqACoAKgAeAEsASwBLAEsASwBLAEsASwBLAEsADQANACsAKwArACsAKwBcAFwAKwBcACsAXABcAFwAXABcACsAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcACsAXAArAFwAXABcAFwAXABcAFwAXABcAFwAKgBcAFwAKgAqACoAKgAqACoAKgAqACoAXAArACsAXABcAFwAXABcACsAXAArACoAKgAqACoAKgAqACsAKwBLAEsASwBLAEsASwBLAEsASwBLACsAKwBcAFwAXABcAFAADgAOAA4ADgAeAA4ADgAJAA4ADgANAAkAEwATABMAEwATAAkAHgATAB4AHgAeAAQABAAeAB4AHgAeAB4AHgBLAEsASwBLAEsASwBLAEsASwBLAFAAUABQAFAAUABQAFAAUABQAFAADQAEAB4ABAAeAAQAFgARABYAEQAEAAQAUABQAFAAUABQAFAAUABQACsAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAKwArACsAKwAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQADQAEAAQABAAEAAQADQAEAAQAUABQAFAAUABQAAQABAAEAAQABAAEAAQABAAEAAQABAArAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAArAA0ADQAeAB4AHgAeAB4AHgAEAB4AHgAeAB4AHgAeACsAHgAeAA4ADgANAA4AHgAeAB4AHgAeAAkACQArACsAKwArACsAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcACoAKgAqACoAKgAqACoAKgAqACoAKgAqACoAKgAqACoAKgAqACoAKgBcAEsASwBLAEsASwBLAEsASwBLAEsADQANAB4AHgAeAB4AXABcAFwAXABcAFwAKgAqACoAKgBcAFwAXABcACoAKgAqAFwAKgAqACoAXABcACoAKgAqACoAKgAqACoAXABcAFwAKgAqACoAKgBcAFwAXABcAFwAXABcAFwAXABcAFwAXABcACoAKgAqACoAKgAqACoAKgAqACoAKgAqAFwAKgBLAEsASwBLAEsASwBLAEsASwBLACoAKgAqACoAKgAqAFAAUABQAFAAUABQACsAUAArACsAKwArACsAUAArACsAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAHgBQAFAAUABQAFgAWABYAFgAWABYAFgAWABYAFgAWABYAFgAWABYAFgAWABYAFgAWABYAFgAWABYAFgAWABYAFgAWABYAFgAWABZAFkAWQBZAFkAWQBZAFkAWQBZAFkAWQBZAFkAWQBZAFkAWQBZAFkAWQBZAFkAWQBZAFkAWQBZAFkAWQBZAFkAWgBaAFoAWgBaAFoAWgBaAFoAWgBaAFoAWgBaAFoAWgBaAFoAWgBaAFoAWgBaAFoAWgBaAFoAWgBaAFoAWgBaAFAAUABQAFAAUABQAFAAUABQACsAUABQAFAAUAArACsAUABQAFAAUABQAFAAUAArAFAAKwBQAFAAUABQACsAKwBQAFAAUABQAFAAUABQAFAAUAArAFAAUABQAFAAKwArAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAArAFAAUABQAFAAKwArAFAAUABQAFAAUABQAFAAKwBQACsAUABQAFAAUAArACsAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAKwBQAFAAUABQACsAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAArACsABAAEAAQAHgANAB4AHgAeAB4AHgAeAB4AUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQACsAKwArAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAHgAeAB4AHgAeAB4AHgAeAB4AHgArACsAKwArACsAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQACsAKwBQAFAAUABQAFAAUAArACsADQBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAHgAeAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAANAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAAWABEAKwArACsAUABQAFAAUABQAFAAUABQAFAAUABQAA0ADQANAFAAUABQAFAAUABQAFAAUABQAFAAUAArACsAKwArACsAKwArAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAKwBQAFAAUABQAAQABAAEACsAKwArACsAKwArACsAKwArACsAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAAEAAQABAANAA0AKwArACsAKwArACsAKwArACsAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAABAAEACsAKwArACsAKwArACsAKwArACsAKwArAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAKwBQAFAAUAArAAQABAArACsAKwArACsAKwArACsAKwArACsAKwBcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAKgAqACoAKgAqACoAKgAqACoAKgAqACoAKgAqACoAKgAqACoAKgAqAA0ADQAVAFwADQAeAA0AGwBcACoAKwArAEsASwBLAEsASwBLAEsASwBLAEsAKwArACsAKwArACsAUABQAFAAUABQAFAAUABQAFAAUAArACsAKwArACsAKwAeAB4AEwATAA0ADQAOAB4AEwATAB4ABAAEAAQACQArAEsASwBLAEsASwBLAEsASwBLAEsAKwArACsAKwArACsAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAArACsAKwArACsAKwArAFAAUABQAFAAUAAEAAQAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAAQAUAArACsAKwArACsAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAArACsAKwArACsAKwArACsAKwArAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAKwAEAAQABAAEAAQABAAEAAQABAAEAAQABAArACsAKwArAAQABAAEAAQABAAEAAQABAAEAAQABAAEACsAKwArACsAHgArACsAKwATABMASwBLAEsASwBLAEsASwBLAEsASwBcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXAArACsAXABcAFwAXABcACsAKwArACsAKwArACsAKwArACsAKwBcAFwAXABcAFwAXABcAFwAXABcAFwAXAArACsAKwArAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcACsAKwArACsAKwArAEsASwBLAEsASwBLAEsASwBLAEsAXAArACsAKwAqACoAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAAQABAAEAAQABAArACsAHgAeAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcACoAKgAqACoAKgAqACoAKgAqACoAKwAqACoAKgAqACoAKgAqACoAKgAqACoAKgAqACoAKgAqACoAKgAqACoAKgAqACoAKgAqACoAKgAqACoAKwArAAQASwBLAEsASwBLAEsASwBLAEsASwArACsAKwArACsAKwBLAEsASwBLAEsASwBLAEsASwBLACsAKwArACsAKwArACoAKgAqACoAKgAqACoAXAAqACoAKgAqACoAKgArACsABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsABAAEAAQABAAEAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAAQABAAEAAQABABQAFAAUABQAFAAUABQACsAKwArACsASwBLAEsASwBLAEsASwBLAEsASwANAA0AHgANAA0ADQANAB4AHgAeAB4AHgAeAB4AHgAeAB4ABAAEAAQABAAEAAQABAAEAAQAHgAeAB4AHgAeAB4AHgAeAB4AKwArACsABAAEAAQAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAABAAEAAQABAAEAAQABAAEAAQABAAEAAQABABQAFAASwBLAEsASwBLAEsASwBLAEsASwBQAFAAUABQAFAAUABQAFAABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEACsAKwArACsAKwArACsAKwAeAB4AHgAeAFAAUABQAFAABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEACsAKwArAA0ADQANAA0ADQBLAEsASwBLAEsASwBLAEsASwBLACsAKwArAFAAUABQAEsASwBLAEsASwBLAEsASwBLAEsAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAA0ADQBQAFAAUABQAFAAUABQAFAAUAArACsAKwArACsAKwArAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQACsAKwBQAFAAUAAeAB4AHgAeAB4AHgAeAB4AKwArACsAKwArACsAKwArAAQABAAEAB4ABAAEAAQABAAEAAQABAAEAAQABAAEAAQABABQAFAAUABQAAQAUABQAFAAUABQAFAABABQAFAABAAEAAQAUAArACsAKwArACsABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEACsABAAEAAQABAAEAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AKwArAFAAUABQAFAAUABQACsAKwBQAFAAUABQAFAAUABQAFAAKwBQACsAUAArAFAAKwAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeACsAKwAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgArAB4AHgAeAB4AHgAeAB4AHgBQAB4AHgAeAFAAUABQACsAHgAeAB4AHgAeAB4AHgAeAB4AHgBQAFAAUABQACsAKwAeAB4AHgAeAB4AHgArAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AKwArAFAAUABQACsAHgAeAB4AHgAeAB4AHgAOAB4AKwANAA0ADQANAA0ADQANAAkADQANAA0ACAAEAAsABAAEAA0ACQANAA0ADAAdAB0AHgAXABcAFgAXABcAFwAWABcAHQAdAB4AHgAUABQAFAANAAEAAQAEAAQABAAEAAQACQAaABoAGgAaABoAGgAaABoAHgAXABcAHQAVABUAHgAeAB4AHgAeAB4AGAAWABEAFQAVABUAHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4ADQAeAA0ADQANAA0AHgANAA0ADQAHAB4AHgAeAB4AKwAEAAQABAAEAAQABAAEAAQABAAEAFAAUAArACsATwBQAFAAUABQAFAAHgAeAB4AFgARAE8AUABPAE8ATwBPAFAAUABQAFAAUAAeAB4AHgAWABEAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQACsAKwArABsAGwAbABsAGwAbABsAGgAbABsAGwAbABsAGwAbABsAGwAbABsAGwAbABsAGgAbABsAGwAbABoAGwAbABoAGwAbABsAGwAbABsAGwAbABsAGwAbABsAGwAbABsAGwAbAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQAHgAeAFAAGgAeAB0AHgBQAB4AGgAeAB4AHgAeAB4AHgAeAB4AHgBPAB4AUAAbAB4AHgBQAFAAUABQAFAAHgAeAB4AHQAdAB4AUAAeAFAAHgBQAB4AUABPAFAAUAAeAB4AHgAeAB4AHgAeAFAAUABQAFAAUAAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAFAAHgBQAFAAUABQAE8ATwBQAFAAUABQAFAATwBQAFAATwBQAE8ATwBPAE8ATwBPAE8ATwBPAE8ATwBPAFAAUABQAFAATwBPAE8ATwBPAE8ATwBPAE8ATwBQAFAAUABQAFAAUABQAFAAUAAeAB4AUABQAFAAUABPAB4AHgArACsAKwArAB0AHQAdAB0AHQAdAB0AHQAdAB0AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB0AHgAdAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAdAB4AHQAdAB4AHgAeAB0AHQAeAB4AHQAeAB4AHgAdAB4AHQAbABsAHgAdAB4AHgAeAB4AHQAeAB4AHQAdAB0AHQAeAB4AHQAeAB0AHgAdAB0AHQAdAB0AHQAeAB0AHgAeAB4AHgAeAB0AHQAdAB0AHgAeAB4AHgAdAB0AHgAeAB4AHgAeAB4AHgAeAB4AHgAdAB4AHgAeAB0AHgAeAB4AHgAeAB0AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAdAB0AHgAeAB0AHQAdAB0AHgAeAB0AHQAeAB4AHQAdAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB0AHQAeAB4AHQAdAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHQAeAB4AHgAdAB4AHgAeAB4AHgAeAB4AHQAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB0AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AFAAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeABYAEQAWABEAHgAeAB4AHgAeAB4AHQAeAB4AHgAeAB4AHgAeACUAJQAeAB4AHgAeAB4AHgAeAB4AHgAWABEAHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AJQAlACUAJQAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArAE8ATwBPAE8ATwBPAE8ATwBPAE8ATwBPAE8ATwBPAE8ATwBPAE8ATwBPAE8ATwBPAE8ATwBPAE8ATwBPAE8ATwAdAB0AHQAdAB0AHQAdAB0AHQAdAB0AHQAdAB0AHQAdAB0AHQAdAB0AHQAdAB0AHQAdAB0AHQAdAB0AHQAdAB0AHQAdAE8ATwBPAE8ATwBPAE8ATwBPAE8ATwBPAE8ATwBPAE8ATwBPAE8ATwBPAFAAHQAdAB0AHQAdAB0AHQAdAB0AHQAdAB0AHgAeAB4AHgAdAB0AHQAdAB0AHQAdAB0AHQAdAB0AHQAdAB0AHQAdAB0AHQAdAB0AHQAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHQAdAB0AHQAdAB0AHQAdAB0AHQAdAB0AHQAdAB0AHQAeAB4AHQAdAB0AHQAeAB4AHgAeAB4AHgAeAB4AHgAeAB0AHQAeAB0AHQAdAB0AHQAdAB0AHgAeAB4AHgAeAB4AHgAeAB0AHQAeAB4AHQAdAB4AHgAeAB4AHQAdAB4AHgAeAB4AHQAdAB0AHgAeAB0AHgAeAB0AHQAdAB0AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAdAB0AHQAdAB4AHgAeAB4AHgAeAB4AHgAeAB0AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAlACUAJQAlAB4AHQAdAB4AHgAdAB4AHgAeAB4AHQAdAB4AHgAeAB4AJQAlAB0AHQAlAB4AJQAlACUAIAAlACUAHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAlACUAJQAeAB4AHgAeAB0AHgAdAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAdAB0AHgAdAB0AHQAeAB0AJQAdAB0AHgAdAB0AHgAdAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeACUAHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHQAdAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAlACUAJQAlACUAJQAlACUAJQAlACUAJQAdAB0AHQAdACUAHgAlACUAJQAdACUAJQAdAB0AHQAlACUAHQAdACUAHQAdACUAJQAlAB4AHQAeAB4AHgAeAB0AHQAlAB0AHQAdAB0AHQAdACUAJQAlACUAJQAdACUAJQAgACUAHQAdACUAJQAlACUAJQAlACUAJQAeAB4AHgAlACUAIAAgACAAIAAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB0AHgAeAB4AFwAXABcAFwAXABcAHgATABMAJQAeAB4AHgAWABEAFgARABYAEQAWABEAFgARABYAEQAWABEATwBPAE8ATwBPAE8ATwBPAE8ATwBPAE8ATwBPAE8ATwBPAE8ATwBPAE8ATwAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeABYAEQAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAWABEAFgARABYAEQAWABEAFgARAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AFgARABYAEQAWABEAFgARABYAEQAWABEAFgARABYAEQAWABEAFgARABYAEQAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAWABEAFgARAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AFgARAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAdAB0AHQAdAB0AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgArACsAHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AKwAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AUABQAFAAUAAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAEAAQABAAeAB4AKwArACsAKwArABMADQANAA0AUAATAA0AUABQAFAAUABQAFAAUABQACsAKwArACsAKwArACsAUAANACsAKwArACsAKwArACsAKwArACsAKwArACsAKwAEAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAArACsAKwArACsAKwArACsAKwBQAFAAUABQAFAAUABQACsAUABQAFAAUABQAFAAUAArAFAAUABQAFAAUABQAFAAKwBQAFAAUABQAFAAUABQACsAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXAA0ADQANAA0ADQANAA0ADQAeAA0AFgANAB4AHgAXABcAHgAeABcAFwAWABEAFgARABYAEQAWABEADQANAA0ADQATAFAADQANAB4ADQANAB4AHgAeAB4AHgAMAAwADQANAA0AHgANAA0AFgANAA0ADQANAA0ADQANAA0AHgANAB4ADQANAB4AHgAeACsAKwArACsAKwArACsAKwArACsAKwArACsAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACsAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAKwArACsAKwArACsAKwArACsAKwArACsAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwAlACUAJQAlACUAJQAlACUAJQAlACUAJQArACsAKwArAA0AEQARACUAJQBHAFcAVwAWABEAFgARABYAEQAWABEAFgARACUAJQAWABEAFgARABYAEQAWABEAFQAWABEAEQAlAFcAVwBXAFcAVwBXAFcAVwBXAAQABAAEAAQABAAEACUAVwBXAFcAVwA2ACUAJQBXAFcAVwBHAEcAJQAlACUAKwBRAFcAUQBXAFEAVwBRAFcAUQBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFEAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBRAFcAUQBXAFEAVwBXAFcAVwBXAFcAUQBXAFcAVwBXAFcAVwBRAFEAKwArAAQABAAVABUARwBHAFcAFQBRAFcAUQBXAFEAVwBRAFcAUQBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFEAVwBRAFcAUQBXAFcAVwBXAFcAVwBRAFcAVwBXAFcAVwBXAFEAUQBXAFcAVwBXABUAUQBHAEcAVwArACsAKwArACsAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAKwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAKwAlACUAVwBXAFcAVwAlACUAJQAlACUAJQAlACUAJQAlACsAKwArACsAKwArACsAKwArACsAKwArAFEAUQBRAFEAUQBRAFEAUQBRAFEAUQBRAFEAUQBRAFEAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQArAFcAVwBXAFcAVwBXAFcAVwBXAFcAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQBPAE8ATwBPAE8ATwBPAE8AJQBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXACUAJQAlAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAEcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAKwArACsAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQArACsAKwArACsAKwArACsAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAADQATAA0AUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABLAEsASwBLAEsASwBLAEsASwBLAFAAUAArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAFAABAAEAAQABAAeAAQABAAEAAQABAAEAAQABAAEAAQAHgBQAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AUABQAAQABABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAAQABAAeAA0ADQANAA0ADQArACsAKwArACsAKwArACsAHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAFAAUABQAFAAUABQAFAAUABQAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AUAAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgBQAB4AHgAeAB4AHgAeAFAAHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgArACsAHgAeAB4AHgAeAB4AHgAeAB4AKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwAeAB4AUABQAFAAUABQAFAAUABQAFAAUABQAAQAUABQAFAABABQAFAAUABQAAQAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAAQABAAEAAQABAAeAB4AHgAeAAQAKwArACsAUABQAFAAUABQAFAAHgAeABoAHgArACsAKwArACsAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAADgAOABMAEwArACsAKwArACsAKwArACsABAAEAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAAQABAAEAAQABAAEACsAKwArACsAKwArACsAKwANAA0ASwBLAEsASwBLAEsASwBLAEsASwArACsAKwArACsAKwAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABABQAFAAUABQAFAAUAAeAB4AHgBQAA4AUABQAAQAUABQAFAAUABQAFAABAAEAAQABAAEAAQABAAEAA0ADQBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQAKwArACsAKwArACsAKwArACsAKwArAB4AWABYAFgAWABYAFgAWABYAFgAWABYAFgAWABYAFgAWABYAFgAWABYAFgAWABYAFgAWABYAFgAWABYACsAKwArAAQAHgAeAB4AHgAeAB4ADQANAA0AHgAeAB4AHgArAFAASwBLAEsASwBLAEsASwBLAEsASwArACsAKwArAB4AHgBcAFwAXABcAFwAKgBcAFwAXABcAFwAXABcAFwAXABcAEsASwBLAEsASwBLAEsASwBLAEsAXABcAFwAXABcACsAUABQAFAAUABQAFAAUABQAFAABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEACsAKwArACsAKwArACsAKwArAFAAUABQAAQAUABQAFAAUABQAFAAUABQAAQABAArACsASwBLAEsASwBLAEsASwBLAEsASwArACsAHgANAA0ADQBcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAKgAqACoAXAAqACoAKgBcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXAAqAFwAKgAqACoAXABcACoAKgBcAFwAXABcAFwAKgAqAFwAKgBcACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArAFwAXABcACoAKgBQAFAAUABQAFAAUABQAFAAUABQAFAABAAEAAQABAAEAA0ADQBQAFAAUAAEAAQAKwArACsAKwArACsAKwArACsAKwBQAFAAUABQAFAAUAArACsAUABQAFAAUABQAFAAKwArAFAAUABQAFAAUABQACsAKwArACsAKwArACsAKwArAFAAUABQAFAAUABQAFAAKwBQAFAAUABQAFAAUABQACsAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAHgAeACsAKwArACsAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAAEAAQABAAEAAQABAAEAAQADQAEAAQAKwArAEsASwBLAEsASwBLAEsASwBLAEsAKwArACsAKwArACsAVABVAFUAVQBVAFUAVQBVAFUAVQBVAFUAVQBVAFUAVQBVAFUAVQBVAFUAVQBVAFUAVQBVAFUAVQBUAFUAVQBVAFUAVQBVAFUAVQBVAFUAVQBVAFUAVQBVAFUAVQBVAFUAVQBVAFUAVQBVAFUAVQBVACsAKwArACsAKwArACsAKwArACsAKwArAFkAWQBZAFkAWQBZAFkAWQBZAFkAWQBZAFkAWQBZAFkAWQBZAFkAKwArACsAKwBaAFoAWgBaAFoAWgBaAFoAWgBaAFoAWgBaAFoAWgBaAFoAWgBaAFoAWgBaAFoAWgBaAFoAWgBaAFoAKwArACsAKwAGAAYABgAGAAYABgAGAAYABgAGAAYABgAGAAYABgAGAAYABgAGAAYABgAGAAYABgAGAAYABgAGAAYABgAGAAYAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXACUAJQBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAJQAlACUAJQAlACUAUABQAFAAUABQAFAAUAArACsAKwArACsAKwArACsAKwArACsAKwBQAFAAUABQAFAAKwArACsAKwArAFYABABWAFYAVgBWAFYAVgBWAFYAVgBWAB4AVgBWAFYAVgBWAFYAVgBWAFYAVgBWAFYAVgArAFYAVgBWAFYAVgArAFYAKwBWAFYAKwBWAFYAKwBWAFYAVgBWAFYAVgBWAFYAVgBWAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAEQAWAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAKwArAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUAAaAB4AKwArAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQAGAARABEAGAAYABMAEwAWABEAFAArACsAKwArACsAKwAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEACUAJQAlACUAJQAWABEAFgARABYAEQAWABEAFgARABYAEQAlACUAFgARACUAJQAlACUAJQAlACUAEQAlABEAKwAVABUAEwATACUAFgARABYAEQAWABEAJQAlACUAJQAlACUAJQAlACsAJQAbABoAJQArACsAKwArAFAAUABQAFAAUAArAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAKwArAAcAKwATACUAJQAbABoAJQAlABYAEQAlACUAEQAlABEAJQBXAFcAVwBXAFcAVwBXAFcAVwBXABUAFQAlACUAJQATACUAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXABYAJQARACUAJQAlAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwAWACUAEQAlABYAEQARABYAEQARABUAVwBRAFEAUQBRAFEAUQBRAFEAUQBRAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAEcARwArACsAVwBXAFcAVwBXAFcAKwArAFcAVwBXAFcAVwBXACsAKwBXAFcAVwBXAFcAVwArACsAVwBXAFcAKwArACsAGgAbACUAJQAlABsAGwArAB4AHgAeAB4AHgAeAB4AKwArACsAKwArACsAKwArACsAKwAEAAQABAAQAB0AKwArAFAAUABQAFAAUABQAFAAUABQAFAAUABQACsAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAArAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAKwBQAFAAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAArACsAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQACsAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAArACsAKwArACsADQANAA0AKwArACsAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQACsAKwArAB4AHgAeAB4AHgAeAB4AHgAeAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgBQAFAAHgAeAB4AKwAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAAQAKwArAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwAEAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQACsAKwArACsAKwArACsAKwArAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAKwArACsAKwArAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAABAAEAAQABAAEACsAKwArACsAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAArAA0AUABQAFAAUAArACsAKwArAFAAUABQAFAAUABQAFAAUAANAFAAUABQAFAAUAArACsAKwArACsAKwArACsAKwArAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQACsAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAKwArACsAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQACsAKwArACsAKwArACsAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQACsAKwArACsAKwArACsAKwArACsAKwAeACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAUABQAFAAUABQAFAAKwArAFAAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAArAFAAUAArACsAKwBQACsAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAKwANAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAAeAB4AUABQAFAAUABQAFAAUAArACsAKwArACsAKwArAFAAUABQAFAAUABQAFAAUABQACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAArAFAAUAArACsAKwArACsAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQACsAKwArAA0AUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQACsAKwArACsAKwAeAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQACsAKwArACsAUABQAFAAUABQAAQABAAEACsABAAEACsAKwArACsAKwAEAAQABAAEAFAAUABQAFAAKwBQAFAAUAArAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAKwArAAQABAAEACsAKwArACsABABQAFAAUABQAFAAUABQAFAAUAArACsAKwArACsAKwArAA0ADQANAA0ADQANAA0ADQAeACsAKwArACsAKwArACsAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAAeAFAAUABQAFAAUABQAFAAUAAeAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAAQABAArACsAKwArAFAAUABQAFAAUAANAA0ADQANAA0ADQAUACsAKwArACsAKwArACsAKwArAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAKwArACsADQANAA0ADQANAA0ADQBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAArACsAKwArACsAKwArAB4AHgAeAB4AKwArACsAKwArACsAKwArACsAKwArACsAUABQAFAAUABQAFAAUAArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArAFAAUABQAFAAUABQAFAAUABQACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQACsAKwArACsAKwArACsAKwArACsAKwArACsAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAArACsAKwArACsAKwArAFAAUABQAFAAUABQAAQABAAEAAQAKwArACsAKwArACsAKwArAEsASwBLAEsASwBLAEsASwBLAEsAKwArACsAKwArACsAUABQAFAAUABQAFAAUABQAFAAUAArAAQABAANACsAKwBQAFAAKwArACsAKwArACsAKwArACsAKwArACsAKwArAFAAUABQAFAAUABQAAQABAAEAAQABAAEAAQABAAEAAQABABQAFAAUABQAB4AHgAeAB4AHgArACsAKwArACsAKwAEAAQABAAEAAQABAAEAA0ADQAeAB4AHgAeAB4AKwArACsAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAEsASwBLAEsASwBLAEsASwBLAEsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsABABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAAQABAAEAAQABAAEAAQABAAEAAQABAAeAB4AHgANAA0ADQANACsAKwArACsAKwArACsAKwArACsAKwAeACsAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAKwArACsAKwArACsAKwBLAEsASwBLAEsASwBLAEsASwBLACsAKwArACsAKwArAFAAUABQAFAAUABQAFAABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEACsASwBLAEsASwBLAEsASwBLAEsASwANAA0ADQANAFAABAAEAFAAKwArACsAKwArACsAKwArAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAABAAeAA4AUAArACsAKwArACsAKwArACsAKwAEAFAAUABQAFAADQANAB4ADQAEAAQABAAEAB4ABAAEAEsASwBLAEsASwBLAEsASwBLAEsAUAAOAFAADQANAA0AKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAKwArACsAKwArACsAKwArACsAKwArAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQACsAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAAEAAQABAAEAAQABAAEAAQABAAEAAQABAANAA0AHgANAA0AHgAEACsAUABQAFAAUABQAFAAUAArAFAAKwBQAFAAUABQACsAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAKwBQAFAAUABQAFAAUABQAFAAUABQAA0AKwArACsAKwArACsAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAAEAAQABAAEAAQABAAEAAQABAAEAAQAKwArACsAKwArAEsASwBLAEsASwBLAEsASwBLAEsAKwArACsAKwArACsABAAEAAQABAArAFAAUABQAFAAUABQAFAAUAArACsAUABQACsAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAKwBQAFAAUABQAFAAUABQACsAUABQACsAUABQAFAAUABQACsABAAEAFAABAAEAAQABAAEAAQABAArACsABAAEACsAKwAEAAQABAArACsAUAArACsAKwArACsAKwAEACsAKwArACsAKwBQAFAAUABQAFAABAAEACsAKwAEAAQABAAEAAQABAAEACsAKwArAAQABAAEAAQABAArACsAKwArACsAKwArACsAKwArACsABAAEAAQABAAEAAQABABQAFAAUABQAA0ADQANAA0AHgBLAEsASwBLAEsASwBLAEsASwBLAA0ADQArAB4ABABQAFAAUAArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwAEAAQABAAEAFAAUAAeAFAAKwArACsAKwArACsAKwArAEsASwBLAEsASwBLAEsASwBLAEsAKwArACsAKwArACsAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAABAAEAAQABAAEAAQABAArACsABAAEAAQABAAEAAQABAAEAAQADgANAA0AEwATAB4AHgAeAA0ADQANAA0ADQANAA0ADQANAA0ADQANAA0ADQANAFAAUABQAFAABAAEACsAKwAEAA0ADQAeAFAAKwArACsAKwArACsAKwArACsAKwArAEsASwBLAEsASwBLAEsASwBLAEsAKwArACsAKwArACsADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArAFAAUABQAFAAUABQAFAAUABQAFAAUAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAFAAKwArACsAKwArACsAKwBLAEsASwBLAEsASwBLAEsASwBLACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAXABcAFwAKwArACoAKgAqACoAKgAqACoAKgAqACoAKgAqACoAKgAqACsAKwArACsASwBLAEsASwBLAEsASwBLAEsASwBcAFwADQANAA0AKgBQAFAAUABQAFAAUABQAFAAUABQAFAAUAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAeACsAKwArACsASwBLAEsASwBLAEsASwBLAEsASwBQAFAAUABQAFAAUABQAFAAUAArACsAKwArACsAKwArACsAKwArACsAKwBQAFAAUABQAFAAUABQAFAAKwArAFAAKwArAFAAUABQAFAAUABQAFAAUAArAFAAUAArAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAABAAEAAQABAAEAAQAKwAEAAQAKwArAAQABAAEAAQAUAAEAFAABAAEAA0ADQANACsAKwArACsAKwArACsAKwArAEsASwBLAEsASwBLAEsASwBLAEsAKwArACsAKwArACsAUABQAFAAUABQAFAAUABQACsAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAABAAEAAQABAAEAAQABAArACsABAAEAAQABAAEAAQABABQAA4AUAAEACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArAFAABAAEAAQABAAEAAQABAAEAAQABABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAAEAAQABAAEAAQABAAEAFAABAAEAAQABAAOAB4ADQANAA0ADQAOAB4ABAArACsAKwArACsAKwArACsAUAAEAAQABAAEAAQABAAEAAQABAAEAAQAUABQAFAAUABQAFAAUABQAFAAUAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAA0ADQANAFAADgAOAA4ADQANACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwBQAFAAUABQAFAAUABQAFAAUAArAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAABAAEAAQABAAEAAQABAAEACsABAAEAAQABAAEAAQABAAEAFAADQANAA0ADQANACsAKwArACsAKwArACsAKwArACsASwBLAEsASwBLAEsASwBLAEsASwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAArACsAKwAOABMAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAKwArAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAArAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAArACsAKwArACsAKwArACsAKwBQAFAAUABQAFAAUABQACsAUABQACsAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAAEAAQABAAEAAQABAArACsAKwAEACsABAAEACsABAAEAAQABAAEAAQABABQAAQAKwArACsAKwArACsAKwArAEsASwBLAEsASwBLAEsASwBLAEsAKwArACsAKwArACsAUABQAFAAUABQAFAAKwBQAFAAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAAEAAQABAAEAAQAKwAEAAQAKwAEAAQABAAEAAQAUAArACsAKwArACsAKwArAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAABAAEAAQABAAeAB4AKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwBQACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAB4AHgAeAB4AHgAeAB4AHgAaABoAGgAaAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgArACsAKwArACsAKwArACsAKwArACsAKwArAA0AUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQACsAKwArACsAKwArAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQACsADQANAA0ADQANACsAKwArACsAKwArACsAKwArACsAKwBQAFAAUABQACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAASABIAEgAQwBDAEMAUABQAFAAUABDAFAAUABQAEgAQwBIAEMAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAASABDAEMAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAKwAJAAkACQAJAAkACQAJABYAEQArACsAKwArACsAKwArAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABIAEMAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArAEsASwBLAEsASwBLAEsASwBLAEsAKwArACsAKwANAA0AKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAKwArAAQABAAEAAQABAANACsAKwArACsAKwArACsAKwArACsAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAAEAAQABAAEAAQABAAEAA0ADQANAB4AHgAeAB4AHgAeAFAAUABQAFAADQAeACsAKwArACsAKwArACsAKwArACsASwBLAEsASwBLAEsASwBLAEsASwArAFAAUABQAFAAUABQAFAAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAArACsAKwArACsAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAANAA0AHgAeACsAKwArACsAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAKwArACsAKwAEAFAABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQAKwArACsAKwArACsAKwAEAAQABAAEAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAARwBHABUARwAJACsAKwArACsAKwArACsAKwArACsAKwAEAAQAKwArACsAKwArACsAKwArACsAKwArACsAKwArAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXACsAKwArACsAKwArACsAKwBXAFcAVwBXAFcAVwBXAFcAVwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAUQBRAFEAKwArACsAKwArACsAKwArACsAKwArACsAKwBRAFEAUQBRACsAKwArACsAKwArACsAKwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXACsAKwArACsAUABQAFAAUABQAFAAUABQAFAAUABQACsAKwArACsAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQACsAKwArACsAKwArACsAUABQAFAAUABQAFAAUABQAFAAUAArACsAHgAEAAQADQAEAAQABAAEACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgArACsAKwArACsAKwArACsAKwArAB4AHgAeAB4AHgAeAB4AKwArAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAAQABAAEAAQABAAeAB4AHgAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAB4AHgAEAAQABAAEAAQABAAEAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4ABAAEAAQABAAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4ABAAEAAQAHgArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQACsAKwArACsAKwArACsAKwArACsAKwArAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgArACsAKwArACsAKwArACsAKwAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgArAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AKwBQAFAAKwArAFAAKwArAFAAUAArACsAUABQAFAAUAArAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeACsAUAArAFAAUABQAFAAUABQAFAAKwAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AKwBQAFAAUABQACsAKwBQAFAAUABQAFAAUABQAFAAKwBQAFAAUABQAFAAUABQACsAHgAeAFAAUABQAFAAUAArAFAAKwArACsAUABQAFAAUABQAFAAUAArAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AKwArAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAHgBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgBQAFAAUABQAFAAUABQAFAAUABQAFAAHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAB4AHgAeAB4AHgAeAB4AHgAeACsAKwBLAEsASwBLAEsASwBLAEsASwBLAEsASwBLAEsASwBLAEsASwBLAEsASwBLAEsASwBLAEsASwBLAEsASwBLAEsASwBLAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAeAB4AHgAeAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAeAB4AHgAeAB4AHgAeAB4ABAAeAB4AHgAeAB4AHgAeAB4AHgAeAAQAHgAeAA0ADQANAA0AHgArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwAEAAQABAAEAAQAKwAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArAAQABAAEAAQABAAEAAQAKwAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQAKwArAAQABAAEAAQABAAEAAQAKwAEAAQAKwAEAAQABAAEAAQAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAArACsAKwAEAAQABAAEAAQABAAEAFAAUABQAFAAUABQAFAAKwArAEsASwBLAEsASwBLAEsASwBLAEsAKwArACsAKwBQAB4AKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUAAEAAQABAAEAEsASwBLAEsASwBLAEsASwBLAEsAKwArACsAKwArABsAUABQAFAAUABQACsAKwBQAFAAUABQAFAAUABQAFAAUAAEAAQABAAEAAQABAAEACsAKwArACsAKwArACsAKwArAB4AHgAeAB4ABAAEAAQABAAEAAQABABQACsAKwArACsASwBLAEsASwBLAEsASwBLAEsASwArACsAKwArABYAFgArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAGgBQAFAAUAAaAFAAUABQAFAAKwArACsAKwArACsAKwArACsAKwArAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAAeAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQACsAKwBQAFAAUABQACsAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAKwBQAFAAKwBQACsAKwBQACsAUABQAFAAUABQAFAAUABQAFAAUAArAFAAUABQAFAAKwBQACsAUAArACsAKwArACsAKwBQACsAKwArACsAUAArAFAAKwBQACsAUABQAFAAKwBQAFAAKwBQACsAKwBQACsAUAArAFAAKwBQACsAUAArAFAAUAArAFAAKwArAFAAUABQAFAAKwBQAFAAUABQAFAAUABQACsAUABQAFAAUAArAFAAUABQAFAAKwBQACsAUABQAFAAUABQAFAAUABQAFAAUAArAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAArACsAKwArACsAUABQAFAAKwBQAFAAUABQAFAAKwBQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwAeAB4AKwArACsAKwArACsAKwArACsAKwArACsAKwArAE8ATwBPAE8ATwBPAE8ATwBPAE8ATwBPAE8AJQAlACUAHQAdAB0AHQAdAB0AHQAdAB0AHQAdAB0AHQAdAB0AHQAdAB0AHgAeAB0AHQAdAB0AHQAdAB0AHQAdAB0AHQAdAB0AHQAdAB0AHQAdAB4AHgAeACUAJQAlAB0AHQAdAB0AHQAdAB0AHQAdAB0AHQAdAB0AHQAdAB0AHQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQApACkAKQApACkAKQApACkAKQApACkAKQApACkAKQApACkAKQApACkAKQApACkAKQApACkAJQAlACUAJQAlACAAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAeAB4AJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlAB4AHgAlACUAJQAlACUAHgAlACUAJQAlACUAIAAgACAAJQAlACAAJQAlACAAIAAgACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACEAIQAhACEAIQAlACUAIAAgACUAJQAgACAAIAAgACAAIAAgACAAIAAgACAAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAJQAlACUAIAAlACUAJQAlACAAIAAgACUAIAAgACAAJQAlACUAJQAlACUAJQAgACUAIAAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAHgAlAB4AJQAeACUAJQAlACUAJQAgACUAJQAlACUAHgAlAB4AHgAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlAB4AHgAeAB4AHgAeAB4AJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAeAB4AHgAeAB4AHgAeAB4AHgAeACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACAAIAAlACUAJQAlACAAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACAAJQAlACUAJQAgACAAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAHgAeAB4AHgAeAB4AHgAeACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAeAB4AHgAeAB4AHgAlACUAJQAlACUAJQAlACAAIAAgACUAJQAlACAAIAAgACAAIAAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeABcAFwAXABUAFQAVAB4AHgAeAB4AJQAlACUAIAAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACAAIAAgACUAJQAlACUAJQAlACUAJQAlACAAJQAlACUAJQAlACUAJQAlACUAJQAlACAAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AJQAlACUAJQAlACUAJQAlACUAJQAlACUAHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AJQAlACUAJQAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeACUAJQAlACUAJQAlACUAJQAeAB4AHgAeAB4AHgAeAB4AHgAeACUAJQAlACUAJQAlAB4AHgAeAB4AHgAeAB4AHgAlACUAJQAlACUAJQAlACUAHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAgACUAJQAgACUAJQAlACUAJQAlACUAJQAgACAAIAAgACAAIAAgACAAJQAlACUAJQAlACUAIAAlACUAJQAlACUAJQAlACUAJQAgACAAIAAgACAAIAAgACAAIAAgACUAJQAgACAAIAAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAgACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACAAIAAlACAAIAAlACAAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAgACAAIAAlACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAJQAlAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AKwAeAB4AHgAeAB4AHgAeAB4AHgAeAB4AHgArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArAEsASwBLAEsASwBLAEsASwBLAEsAKwArACsAKwArACsAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAKwArAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXACUAJQBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwAlACUAJQAlACUAJQAlACUAJQAlACUAVwBXACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQBXAFcAVwBXAFcAVwBXAFcAVwBXAFcAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAKwAEACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArACsAKwArAA=="),L=Array.isArray(m)?function(A){for(var e=A.length,t=[],r=0;r<e;r+=4)t.push(A[r+3]<<24|A[r+2]<<16|A[r+1]<<8|A[r]);return t}(m):new Uint32Array(m),b=Array.isArray(m)?function(A){for(var e=A.length,t=[],r=0;r<e;r+=2)t.push(A[r+1]<<8|A[r]);return t}(m):new Uint16Array(m),y=w(b,12,L[4]/2),K=2===L[5]?w(b,(24+L[4])/2):(m=L,b=Math.ceil((24+L[4])/4),m.slice?m.slice(b,K):new Uint32Array(Array.prototype.slice.call(m,b,K))),new U(L[0],L[1],L[2],L[3],y,K)),BA=[J,36],nA=[1,2,3,5],sA=[D,8],oA=[P,N],iA=nA.concat(sA),QA=[j,z,$,Z,_],cA=[x,v],aA=(gA.prototype.slice=function(){return g.apply(void 0,this.codePoints.slice(this.start,this.end))},gA);function gA(A,e,t,r){this.codePoints=A,this.required="!"===e,this.start=t,this.end=r}function wA(A,e){var t=Q(A),r=(e=I(t,e))[0],B=e[1],n=e[2],s=t.length,o=0,i=0;return{next:function(){if(s<=i)return{done:!0,value:null};for(var A=tA;i<s&&(A=function(A,e,t,r,B){if(0===t[r])return tA;var n=r-1;if(Array.isArray(B)&&!0===B[n])return tA;var s=n-1,o=1+n,i=e[n],r=0<=s?e[s]:0,B=e[o];if(2===i&&3===B)return tA;if(-1!==nA.indexOf(i))return"!";if(-1!==nA.indexOf(B))return tA;if(-1!==sA.indexOf(B))return tA;if(8===E(n,e))return"÷";if(11===rA.get(A[n]))return tA;if((i===Y||i===W)&&11===rA.get(A[o]))return tA;if(7===i||7===B)return tA;if(9===i)return tA;if(-1===[D,v,x].indexOf(i)&&9===B)return tA;if(-1!==[M,S,T,k,X].indexOf(B))return tA;if(E(n,e)===V)return tA;if(p(23,V,n,e))return tA;if(p([M,S],O,n,e))return tA;if(p(12,12,n,e))return tA;if(i===D)return"÷";if(23===i||23===B)return tA;if(16===B||16===i)return"÷";if(-1!==[v,x,O].indexOf(B)||14===i)return tA;if(36===r&&-1!==cA.indexOf(i))return tA;if(i===X&&36===B)return tA;if(B===G)return tA;if(-1!==BA.indexOf(B)&&i===R||-1!==BA.indexOf(i)&&B===R)return tA;if(i===P&&-1!==[q,Y,W].indexOf(B)||-1!==[q,Y,W].indexOf(i)&&B===N)return tA;if(-1!==BA.indexOf(i)&&-1!==oA.indexOf(B)||-1!==oA.indexOf(i)&&-1!==BA.indexOf(B))return tA;if(-1!==[P,N].indexOf(i)&&(B===R||-1!==[V,x].indexOf(B)&&e[1+o]===R)||-1!==[V,x].indexOf(i)&&B===R||i===R&&-1!==[R,X,k].indexOf(B))return tA;if(-1!==[R,X,k,M,S].indexOf(B))for(var Q=n;0<=Q;){if((c=e[Q])===R)return tA;if(-1===[X,k].indexOf(c))break;Q--}if(-1!==[P,N].indexOf(B))for(var c,Q=-1!==[M,S].indexOf(i)?s:n;0<=Q;){if((c=e[Q])===R)return tA;if(-1===[X,k].indexOf(c))break;Q--}if(j===i&&-1!==[j,z,Z,_].indexOf(B)||-1!==[z,Z].indexOf(i)&&-1!==[z,$].indexOf(B)||-1!==[$,_].indexOf(i)&&B===$)return tA;if(-1!==QA.indexOf(i)&&-1!==[G,N].indexOf(B)||-1!==QA.indexOf(B)&&i===P)return tA;if(-1!==BA.indexOf(i)&&-1!==BA.indexOf(B))return tA;if(i===k&&-1!==BA.indexOf(B))return tA;if(-1!==BA.concat(R).indexOf(i)&&B===V&&-1===eA.indexOf(A[o])||-1!==BA.concat(R).indexOf(B)&&i===S)return tA;if(41===i&&41===B){for(var a=t[n],g=1;0<a&&41===e[--a];)g++;if(g%2!=0)return tA}return i===Y&&B===W?tA:"÷"}(t,B,r,++i,n))===tA;);if(A===tA&&i!==s)return{done:!0,value:null};var e=new aA(t,A,o,i);return o=i,{value:e,done:!1}}}}function UA(A){return 48<=A&&A<=57}function lA(A){return UA(A)||65<=A&&A<=70||97<=A&&A<=102}function CA(A){return 10===A||9===A||32===A}function uA(A){return 97<=(t=e=A)&&t<=122||65<=(e=e)&&e<=90||128<=A||95===A;var e,t}function FA(A){return uA(A)||UA(A)||45===A}function hA(A,e){return 92===A&&10!==e}function dA(A,e,t){return 45===A?uA(e)||hA(e,t):!!uA(A)||92===A&&10!==e}function fA(A,e,t){return 43===A||45===A?!!UA(e)||46===e&&UA(t):UA(46===A?e:A)}var HA={type:2},pA={type:3},EA={type:4},IA={type:13},yA={type:8},KA={type:21},mA={type:9},LA={type:10},bA={type:11},DA={type:12},vA={type:14},xA={type:23},MA={type:1},SA={type:25},TA={type:24},GA={type:26},OA={type:27},VA={type:28},kA={type:29},RA={type:31},NA={type:32},PA=(XA.prototype.write=function(A){this._value=this._value.concat(Q(A))},XA.prototype.read=function(){for(var A=[],e=this.consumeToken();e!==NA;)A.push(e),e=this.consumeToken();return A},XA.prototype.consumeToken=function(){var A=this.consumeCodePoint();switch(A){case 34:return this.consumeStringToken(34);case 35:var e=this.peekCodePoint(0),t=this.peekCodePoint(1),r=this.peekCodePoint(2);if(FA(e)||hA(t,r)){var B=dA(e,t,r)?2:1;return{type:5,value:this.consumeName(),flags:B}}break;case 36:if(61===this.peekCodePoint(0))return this.consumeCodePoint(),IA;break;case 39:return this.consumeStringToken(39);case 40:return HA;case 41:return pA;case 42:if(61===this.peekCodePoint(0))return this.consumeCodePoint(),vA;break;case 43:if(fA(A,this.peekCodePoint(0),this.peekCodePoint(1)))return this.reconsumeCodePoint(A),this.consumeNumericToken();break;case 44:return EA;case 45:var r=A,B=this.peekCodePoint(0),n=this.peekCodePoint(1);if(fA(r,B,n))return this.reconsumeCodePoint(A),this.consumeNumericToken();if(dA(r,B,n))return this.reconsumeCodePoint(A),this.consumeIdentLikeToken();if(45===B&&62===n)return this.consumeCodePoint(),this.consumeCodePoint(),TA;break;case 46:if(fA(A,this.peekCodePoint(0),this.peekCodePoint(1)))return this.reconsumeCodePoint(A),this.consumeNumericToken();break;case 47:if(42===this.peekCodePoint(0))for(this.consumeCodePoint();;){var s=this.consumeCodePoint();if(42===s&&47===(s=this.consumeCodePoint()))return this.consumeToken();if(-1===s)return this.consumeToken()}break;case 58:return GA;case 59:return OA;case 60:if(33===this.peekCodePoint(0)&&45===this.peekCodePoint(1)&&45===this.peekCodePoint(2))return this.consumeCodePoint(),this.consumeCodePoint(),SA;break;case 64:var n=this.peekCodePoint(0),o=this.peekCodePoint(1),i=this.peekCodePoint(2);if(dA(n,o,i))return{type:7,value:this.consumeName()};break;case 91:return VA;case 92:if(hA(A,this.peekCodePoint(0)))return this.reconsumeCodePoint(A),this.consumeIdentLikeToken();break;case 93:return kA;case 61:if(61===this.peekCodePoint(0))return this.consumeCodePoint(),yA;break;case 123:return bA;case 125:return DA;case 117:case 85:o=this.peekCodePoint(0),i=this.peekCodePoint(1);return 43!==o||!lA(i)&&63!==i||(this.consumeCodePoint(),this.consumeUnicodeRangeToken()),this.reconsumeCodePoint(A),this.consumeIdentLikeToken();case 124:if(61===this.peekCodePoint(0))return this.consumeCodePoint(),mA;if(124===this.peekCodePoint(0))return this.consumeCodePoint(),KA;break;case 126:if(61===this.peekCodePoint(0))return this.consumeCodePoint(),LA;break;case-1:return NA}return CA(A)?(this.consumeWhiteSpace(),RA):UA(A)?(this.reconsumeCodePoint(A),this.consumeNumericToken()):uA(A)?(this.reconsumeCodePoint(A),this.consumeIdentLikeToken()):{type:6,value:g(A)}},XA.prototype.consumeCodePoint=function(){var A=this._value.shift();return void 0===A?-1:A},XA.prototype.reconsumeCodePoint=function(A){this._value.unshift(A)},XA.prototype.peekCodePoint=function(A){return A>=this._value.length?-1:this._value[A]},XA.prototype.consumeUnicodeRangeToken=function(){for(var A=[],e=this.consumeCodePoint();lA(e)&&A.length<6;)A.push(e),e=this.consumeCodePoint();for(var t=!1;63===e&&A.length<6;)A.push(e),e=this.consumeCodePoint(),t=!0;if(t)return{type:30,start:parseInt(g.apply(void 0,A.map(function(A){return 63===A?48:A})),16),end:parseInt(g.apply(void 0,A.map(function(A){return 63===A?70:A})),16)};var r=parseInt(g.apply(void 0,A),16);if(45===this.peekCodePoint(0)&&lA(this.peekCodePoint(1))){this.consumeCodePoint();for(var e=this.consumeCodePoint(),B=[];lA(e)&&B.length<6;)B.push(e),e=this.consumeCodePoint();return{type:30,start:r,end:parseInt(g.apply(void 0,B),16)}}return{type:30,start:r,end:r}},XA.prototype.consumeIdentLikeToken=function(){var A=this.consumeName();return"url"===A.toLowerCase()&&40===this.peekCodePoint(0)?(this.consumeCodePoint(),this.consumeUrlToken()):40===this.peekCodePoint(0)?(this.consumeCodePoint(),{type:19,value:A}):{type:20,value:A}},XA.prototype.consumeUrlToken=function(){var A=[];if(this.consumeWhiteSpace(),-1===this.peekCodePoint(0))return{type:22,value:""};var e,t=this.peekCodePoint(0);if(39===t||34===t){t=this.consumeStringToken(this.consumeCodePoint());return 0===t.type&&(this.consumeWhiteSpace(),-1===this.peekCodePoint(0)||41===this.peekCodePoint(0))?(this.consumeCodePoint(),{type:22,value:t.value}):(this.consumeBadUrlRemnants(),xA)}for(;;){var r=this.consumeCodePoint();if(-1===r||41===r)return{type:22,value:g.apply(void 0,A)};if(CA(r))return this.consumeWhiteSpace(),-1===this.peekCodePoint(0)||41===this.peekCodePoint(0)?(this.consumeCodePoint(),{type:22,value:g.apply(void 0,A)}):(this.consumeBadUrlRemnants(),xA);if(34===r||39===r||40===r||(0<=(e=r)&&e<=8||11===e||14<=e&&e<=31||127===e))return this.consumeBadUrlRemnants(),xA;if(92===r){if(!hA(r,this.peekCodePoint(0)))return this.consumeBadUrlRemnants(),xA;A.push(this.consumeEscapedCodePoint())}else A.push(r)}},XA.prototype.consumeWhiteSpace=function(){for(;CA(this.peekCodePoint(0));)this.consumeCodePoint()},XA.prototype.consumeBadUrlRemnants=function(){for(;;){var A=this.consumeCodePoint();if(41===A||-1===A)return;hA(A,this.peekCodePoint(0))&&this.consumeEscapedCodePoint()}},XA.prototype.consumeStringSlice=function(A){for(var e="";0<A;){var t=Math.min(5e4,A);e+=g.apply(void 0,this._value.splice(0,t)),A-=t}return this._value.shift(),e},XA.prototype.consumeStringToken=function(A){for(var e="",t=0;;){var r,B=this._value[t];if(-1===B||void 0===B||B===A)return{type:0,value:e+=this.consumeStringSlice(t)};if(10===B)return this._value.splice(0,t),MA;92!==B||-1!==(r=this._value[t+1])&&void 0!==r&&(10===r?(e+=this.consumeStringSlice(t),t=-1,this._value.shift()):hA(B,r)&&(e+=this.consumeStringSlice(t),e+=g(this.consumeEscapedCodePoint()),t=-1)),t++}},XA.prototype.consumeNumber=function(){var A=[],e=4;for(43!==(t=this.peekCodePoint(0))&&45!==t||A.push(this.consumeCodePoint());UA(this.peekCodePoint(0));)A.push(this.consumeCodePoint());var t=this.peekCodePoint(0),r=this.peekCodePoint(1);if(46===t&&UA(r))for(A.push(this.consumeCodePoint(),this.consumeCodePoint()),e=8;UA(this.peekCodePoint(0));)A.push(this.consumeCodePoint());t=this.peekCodePoint(0);var r=this.peekCodePoint(1),B=this.peekCodePoint(2);if((69===t||101===t)&&((43===r||45===r)&&UA(B)||UA(r)))for(A.push(this.consumeCodePoint(),this.consumeCodePoint()),e=8;UA(this.peekCodePoint(0));)A.push(this.consumeCodePoint());return[function(A){var e=0,t=1;43!==A[e]&&45!==A[e]||(45===A[e]&&(t=-1),e++);for(var r=[];UA(A[e]);)r.push(A[e++]);var B=r.length?parseInt(g.apply(void 0,r),10):0;46===A[e]&&e++;for(var n=[];UA(A[e]);)n.push(A[e++]);var s=n.length,o=s?parseInt(g.apply(void 0,n),10):0;69!==A[e]&&101!==A[e]||e++;var i=1;43!==A[e]&&45!==A[e]||(45===A[e]&&(i=-1),e++);for(var Q=[];UA(A[e]);)Q.push(A[e++]);var c=Q.length?parseInt(g.apply(void 0,Q),10):0;return t*(B+o*Math.pow(10,-s))*Math.pow(10,i*c)}(A),e]},XA.prototype.consumeNumericToken=function(){var A=this.consumeNumber(),e=A[0],t=A[1],r=this.peekCodePoint(0),B=this.peekCodePoint(1),A=this.peekCodePoint(2);return dA(r,B,A)?{type:15,number:e,flags:t,unit:this.consumeName()}:37===r?(this.consumeCodePoint(),{type:16,number:e,flags:t}):{type:17,number:e,flags:t}},XA.prototype.consumeEscapedCodePoint=function(){var A,e=this.consumeCodePoint();if(lA(e)){for(var t=g(e);lA(this.peekCodePoint(0))&&t.length<6;)t+=g(this.consumeCodePoint());CA(this.peekCodePoint(0))&&this.consumeCodePoint();var r=parseInt(t,16);return 0===r||55296<=(A=r)&&A<=57343||1114111<r?65533:r}return-1===e?65533:e},XA.prototype.consumeName=function(){for(var A="";;){var e=this.consumeCodePoint();if(FA(e))A+=g(e);else{if(!hA(e,this.peekCodePoint(0)))return this.reconsumeCodePoint(e),A;A+=g(this.consumeEscapedCodePoint())}}},XA);function XA(){this._value=[]}var JA=(YA.create=function(A){var e=new PA;return e.write(A),new YA(e.read())},YA.parseValue=function(A){return YA.create(A).parseComponentValue()},YA.parseValues=function(A){return YA.create(A).parseComponentValues()},YA.prototype.parseComponentValue=function(){for(var A=this.consumeToken();31===A.type;)A=this.consumeToken();if(32===A.type)throw new SyntaxError("Error parsing CSS component value, unexpected EOF");this.reconsumeToken(A);for(var e=this.consumeComponentValue();31===(A=this.consumeToken()).type;);if(32===A.type)return e;throw new SyntaxError("Error parsing CSS component value, multiple values found when expecting only one")},YA.prototype.parseComponentValues=function(){for(var A=[];;){var e=this.consumeComponentValue();if(32===e.type)return A;A.push(e),A.push()}},YA.prototype.consumeComponentValue=function(){var A=this.consumeToken();switch(A.type){case 11:case 28:case 2:return this.consumeSimpleBlock(A.type);case 19:return this.consumeFunction(A)}return A},YA.prototype.consumeSimpleBlock=function(A){for(var e={type:A,values:[]},t=this.consumeToken();;){if(32===t.type||ce(t,A))return e;this.reconsumeToken(t),e.values.push(this.consumeComponentValue()),t=this.consumeToken()}},YA.prototype.consumeFunction=function(A){for(var e={name:A.value,values:[],type:18};;){var t=this.consumeToken();if(32===t.type||3===t.type)return e;this.reconsumeToken(t),e.values.push(this.consumeComponentValue())}},YA.prototype.consumeToken=function(){var A=this._tokens.shift();return void 0===A?NA:A},YA.prototype.reconsumeToken=function(A){this._tokens.unshift(A)},YA);function YA(A){this._tokens=A}function WA(A){return 15===A.type}function ZA(A){return 17===A.type}function _A(A){return 20===A.type}function qA(A){return 0===A.type}function jA(A,e){return _A(A)&&A.value===e}function zA(A){return 31!==A.type}function $A(A){return 31!==A.type&&4!==A.type}function Ae(A){var e=[],t=[];return A.forEach(function(A){if(4===A.type){if(0===t.length)throw new Error("Error parsing function args, zero tokens for arg");return e.push(t),void(t=[])}31!==A.type&&t.push(A)}),t.length&&e.push(t),e}function ee(A){return 17===A.type||15===A.type}function te(A){return 16===A.type||ee(A)}function re(A){return 1<A.length?[A[0],A[1]]:[A[0]]}function Be(A,e,t){var r=A[0],A=A[1];return[Ue(r,e),Ue(void 0!==A?A:r,t)]}function ne(A){return 15===A.type&&("deg"===A.unit||"grad"===A.unit||"rad"===A.unit||"turn"===A.unit)}function se(A){switch(A.filter(_A).map(function(A){return A.value}).join(" ")){case"to bottom right":case"to right bottom":case"left top":case"top left":return[ae,ae];case"to top":case"bottom":return Ce(0);case"to bottom left":case"to left bottom":case"right top":case"top right":return[ae,we];case"to right":case"left":return Ce(90);case"to top left":case"to left top":case"right bottom":case"bottom right":return[we,we];case"to bottom":case"top":return Ce(180);case"to top right":case"to right top":case"left bottom":case"bottom left":return[we,ae];case"to left":case"right":return Ce(270)}return 0}function oe(A){return 0==(255&A)}function ie(A){var e=255&A,t=255&A>>8,r=255&A>>16,A=255&A>>24;return e<255?"rgba("+A+","+r+","+t+","+e/255+")":"rgb("+A+","+r+","+t+")"}function Qe(A,e){if(17===A.type)return A.number;if(16!==A.type)return 0;var t=3===e?1:255;return 3===e?A.number/100*t:Math.round(A.number/100*t)}var ce=function(A,e){return 11===e&&12===A.type||(28===e&&29===A.type||2===e&&3===A.type)},ae={type:17,number:0,flags:4},ge={type:16,number:50,flags:4},we={type:16,number:100,flags:4},Ue=function(A,e){if(16===A.type)return A.number/100*e;if(WA(A))switch(A.unit){case"rem":case"em":return 16*A.number;default:return A.number}return A.number},le=function(A,e){if(15===e.type)switch(e.unit){case"deg":return Math.PI*e.number/180;case"grad":return Math.PI/200*e.number;case"rad":return e.number;case"turn":return 2*Math.PI*e.number}throw new Error("Unsupported angle type")},Ce=function(A){return Math.PI*A/180},ue=function(A,e){if(18===e.type){var t=me[e.name];if(void 0===t)throw new Error('Attempting to parse an unsupported color function "'+e.name+'"');return t(A,e.values)}if(5===e.type){if(3===e.value.length){var r=e.value.substring(0,1),B=e.value.substring(1,2),n=e.value.substring(2,3);return Fe(parseInt(r+r,16),parseInt(B+B,16),parseInt(n+n,16),1)}if(4===e.value.length){var r=e.value.substring(0,1),B=e.value.substring(1,2),n=e.value.substring(2,3),s=e.value.substring(3,4);return Fe(parseInt(r+r,16),parseInt(B+B,16),parseInt(n+n,16),parseInt(s+s,16)/255)}if(6===e.value.length){r=e.value.substring(0,2),B=e.value.substring(2,4),n=e.value.substring(4,6);return Fe(parseInt(r,16),parseInt(B,16),parseInt(n,16),1)}if(8===e.value.length){r=e.value.substring(0,2),B=e.value.substring(2,4),n=e.value.substring(4,6),s=e.value.substring(6,8);return Fe(parseInt(r,16),parseInt(B,16),parseInt(n,16),parseInt(s,16)/255)}}if(20===e.type){e=Le[e.value.toUpperCase()];if(void 0!==e)return e}return Le.TRANSPARENT},Fe=function(A,e,t,r){return(A<<24|e<<16|t<<8|Math.round(255*r)<<0)>>>0},he=function(A,e){e=e.filter($A);if(3===e.length){var t=e.map(Qe),r=t[0],B=t[1],t=t[2];return Fe(r,B,t,1)}if(4!==e.length)return 0;e=e.map(Qe),r=e[0],B=e[1],t=e[2],e=e[3];return Fe(r,B,t,e)};function de(A,e,t){return t<0&&(t+=1),1<=t&&--t,t<1/6?(e-A)*t*6+A:t<.5?e:t<2/3?6*(e-A)*(2/3-t)+A:A}function fe(A,e){return ue(A,JA.create(e).parseComponentValue())}function He(A,e){return A=ue(A,e[0]),(e=e[1])&&te(e)?{color:A,stop:e}:{color:A,stop:null}}function pe(A,t){var e=A[0],r=A[A.length-1];null===e.stop&&(e.stop=ae),null===r.stop&&(r.stop=we);for(var B=[],n=0,s=0;s<A.length;s++){var o=A[s].stop;null!==o?(n<(o=Ue(o,t))?B.push(o):B.push(n),n=o):B.push(null)}for(var i=null,s=0;s<B.length;s++){var Q=B[s];if(null===Q)null===i&&(i=s);else if(null!==i){for(var c=s-i,a=(Q-B[i-1])/(1+c),g=1;g<=c;g++)B[i+g-1]=a*g;i=null}}return A.map(function(A,e){return{color:A.color,stop:Math.max(Math.min(1,B[e]/t),0)}})}function Ee(A,e,t){var r="number"==typeof A?A:(s=e/2,r=(n=t)/2,s=Ue((B=A)[0],e)-s,n=r-Ue(B[1],n),(Math.atan2(n,s)+2*Math.PI)%(2*Math.PI)),B=Math.abs(e*Math.sin(r))+Math.abs(t*Math.cos(r)),n=e/2,s=t/2,e=B/2,t=Math.sin(r-Math.PI/2)*e,e=Math.cos(r-Math.PI/2)*e;return[B,n-e,n+e,s-t,s+t]}function Ie(A,e){return Math.sqrt(A*A+e*e)}function ye(A,e,B,n,s){return[[0,0],[0,e],[A,0],[A,e]].reduce(function(A,e){var t=e[0],r=e[1],r=Ie(B-t,n-r);return(s?r<A.optimumDistance:r>A.optimumDistance)?{optimumCorner:e,optimumDistance:r}:A},{optimumDistance:s?1/0:-1/0,optimumCorner:null}).optimumCorner}var Ke=function(A,e){var t=e.filter($A),r=t[0],B=t[1],n=t[2],e=t[3],t=(17===r.type?Ce(r.number):le(A,r))/(2*Math.PI),A=te(B)?B.number/100:0,r=te(n)?n.number/100:0,B=void 0!==e&&te(e)?Ue(e,1):1;if(0==A)return Fe(255*r,255*r,255*r,1);n=r<=.5?r*(1+A):r+A-r*A,e=2*r-n,A=de(e,n,t+1/3),r=de(e,n,t),t=de(e,n,t-1/3);return Fe(255*A,255*r,255*t,B)},me={hsl:Ke,hsla:Ke,rgb:he,rgba:he},Le={ALICEBLUE:4042850303,ANTIQUEWHITE:4209760255,AQUA:16777215,AQUAMARINE:2147472639,AZURE:4043309055,BEIGE:4126530815,BISQUE:4293182719,BLACK:255,BLANCHEDALMOND:4293643775,BLUE:65535,BLUEVIOLET:2318131967,BROWN:2771004159,BURLYWOOD:3736635391,CADETBLUE:1604231423,CHARTREUSE:2147418367,CHOCOLATE:3530104575,CORAL:4286533887,CORNFLOWERBLUE:1687547391,CORNSILK:4294499583,CRIMSON:3692313855,CYAN:16777215,DARKBLUE:35839,DARKCYAN:9145343,DARKGOLDENROD:3095837695,DARKGRAY:2846468607,DARKGREEN:6553855,DARKGREY:2846468607,DARKKHAKI:3182914559,DARKMAGENTA:2332068863,DARKOLIVEGREEN:1433087999,DARKORANGE:4287365375,DARKORCHID:2570243327,DARKRED:2332033279,DARKSALMON:3918953215,DARKSEAGREEN:2411499519,DARKSLATEBLUE:1211993087,DARKSLATEGRAY:793726975,DARKSLATEGREY:793726975,DARKTURQUOISE:13554175,DARKVIOLET:2483082239,DEEPPINK:4279538687,DEEPSKYBLUE:12582911,DIMGRAY:1768516095,DIMGREY:1768516095,DODGERBLUE:512819199,FIREBRICK:2988581631,FLORALWHITE:4294635775,FORESTGREEN:579543807,FUCHSIA:4278255615,GAINSBORO:3705462015,GHOSTWHITE:4177068031,GOLD:4292280575,GOLDENROD:3668254975,GRAY:2155905279,GREEN:8388863,GREENYELLOW:2919182335,GREY:2155905279,HONEYDEW:4043305215,HOTPINK:4285117695,INDIANRED:3445382399,INDIGO:1258324735,IVORY:4294963455,KHAKI:4041641215,LAVENDER:3873897215,LAVENDERBLUSH:4293981695,LAWNGREEN:2096890111,LEMONCHIFFON:4294626815,LIGHTBLUE:2916673279,LIGHTCORAL:4034953471,LIGHTCYAN:3774873599,LIGHTGOLDENRODYELLOW:4210742015,LIGHTGRAY:3553874943,LIGHTGREEN:2431553791,LIGHTGREY:3553874943,LIGHTPINK:4290167295,LIGHTSALMON:4288707327,LIGHTSEAGREEN:548580095,LIGHTSKYBLUE:2278488831,LIGHTSLATEGRAY:2005441023,LIGHTSLATEGREY:2005441023,LIGHTSTEELBLUE:2965692159,LIGHTYELLOW:4294959359,LIME:16711935,LIMEGREEN:852308735,LINEN:4210091775,MAGENTA:4278255615,MAROON:2147483903,MEDIUMAQUAMARINE:1724754687,MEDIUMBLUE:52735,MEDIUMORCHID:3126187007,MEDIUMPURPLE:2473647103,MEDIUMSEAGREEN:1018393087,MEDIUMSLATEBLUE:2070474495,MEDIUMSPRINGGREEN:16423679,MEDIUMTURQUOISE:1221709055,MEDIUMVIOLETRED:3340076543,MIDNIGHTBLUE:421097727,MINTCREAM:4127193855,MISTYROSE:4293190143,MOCCASIN:4293178879,NAVAJOWHITE:4292783615,NAVY:33023,OLDLACE:4260751103,OLIVE:2155872511,OLIVEDRAB:1804477439,ORANGE:4289003775,ORANGERED:4282712319,ORCHID:3664828159,PALEGOLDENROD:4008225535,PALEGREEN:2566625535,PALETURQUOISE:2951671551,PALEVIOLETRED:3681588223,PAPAYAWHIP:4293907967,PEACHPUFF:4292524543,PERU:3448061951,PINK:4290825215,PLUM:3718307327,POWDERBLUE:2967529215,PURPLE:2147516671,REBECCAPURPLE:1714657791,RED:4278190335,ROSYBROWN:3163525119,ROYALBLUE:1097458175,SADDLEBROWN:2336560127,SALMON:4202722047,SANDYBROWN:4104413439,SEAGREEN:780883967,SEASHELL:4294307583,SIENNA:2689740287,SILVER:3233857791,SKYBLUE:2278484991,SLATEBLUE:1784335871,SLATEGRAY:1887473919,SLATEGREY:1887473919,SNOW:4294638335,SPRINGGREEN:16744447,STEELBLUE:1182971135,TAN:3535047935,TEAL:8421631,THISTLE:3636451583,TOMATO:4284696575,TRANSPARENT:0,TURQUOISE:1088475391,VIOLET:4001558271,WHEAT:4125012991,WHITE:4294967295,WHITESMOKE:4126537215,YELLOW:4294902015,YELLOWGREEN:2597139199},be={name:"background-clip",initialValue:"border-box",prefix:!1,type:1,parse:function(A,e){return e.map(function(A){if(_A(A))switch(A.value){case"padding-box":return 1;case"content-box":return 2}return 0})}},De={name:"background-color",initialValue:"transparent",prefix:!1,type:3,format:"color"},Ke=function(t,A){var r=Ce(180),B=[];return Ae(A).forEach(function(A,e){if(0===e){e=A[0];if(20===e.type&&-1!==["top","left","right","bottom"].indexOf(e.value))return void(r=se(A));if(ne(e))return void(r=(le(t,e)+Ce(270))%Ce(360))}A=He(t,A);B.push(A)}),{angle:r,stops:B,type:1}},ve="closest-side",xe="farthest-side",Me="closest-corner",Se="farthest-corner",Te="ellipse",Ge="contain",he=function(r,A){var B=0,n=3,s=[],o=[];return Ae(A).forEach(function(A,e){var t=!0;0===e?t=A.reduce(function(A,e){if(_A(e))switch(e.value){case"center":return o.push(ge),!1;case"top":case"left":return o.push(ae),!1;case"right":case"bottom":return o.push(we),!1}else if(te(e)||ee(e))return o.push(e),!1;return A},t):1===e&&(t=A.reduce(function(A,e){if(_A(e))switch(e.value){case"circle":return B=0,!1;case Te:return!(B=1);case Ge:case ve:return n=0,!1;case xe:return!(n=1);case Me:return!(n=2);case"cover":case Se:return!(n=3)}else if(ee(e)||te(e))return(n=!Array.isArray(n)?[]:n).push(e),!1;return A},t)),t&&(A=He(r,A),s.push(A))}),{size:n,shape:B,stops:s,position:o,type:2}},Oe=function(A,e){if(22===e.type){var t={url:e.value,type:0};return A.cache.addImage(e.value),t}if(18!==e.type)throw new Error("Unsupported image type "+e.type);t=ke[e.name];if(void 0===t)throw new Error('Attempting to parse an unsupported image function "'+e.name+'"');return t(A,e.values)};var Ve,ke={"linear-gradient":function(t,A){var r=Ce(180),B=[];return Ae(A).forEach(function(A,e){if(0===e){e=A[0];if(20===e.type&&"to"===e.value)return void(r=se(A));if(ne(e))return void(r=le(t,e))}A=He(t,A);B.push(A)}),{angle:r,stops:B,type:1}},"-moz-linear-gradient":Ke,"-ms-linear-gradient":Ke,"-o-linear-gradient":Ke,"-webkit-linear-gradient":Ke,"radial-gradient":function(B,A){var n=0,s=3,o=[],i=[];return Ae(A).forEach(function(A,e){var t,r=!0;0===e&&(t=!1,r=A.reduce(function(A,e){if(t)if(_A(e))switch(e.value){case"center":return i.push(ge),A;case"top":case"left":return i.push(ae),A;case"right":case"bottom":return i.push(we),A}else(te(e)||ee(e))&&i.push(e);else if(_A(e))switch(e.value){case"circle":return n=0,!1;case Te:return!(n=1);case"at":return!(t=!0);case ve:return s=0,!1;case"cover":case xe:return!(s=1);case Ge:case Me:return!(s=2);case Se:return!(s=3)}else if(ee(e)||te(e))return(s=!Array.isArray(s)?[]:s).push(e),!1;return A},r)),r&&(A=He(B,A),o.push(A))}),{size:s,shape:n,stops:o,position:i,type:2}},"-moz-radial-gradient":he,"-ms-radial-gradient":he,"-o-radial-gradient":he,"-webkit-radial-gradient":he,"-webkit-gradient":function(r,A){var e=Ce(180),B=[],n=1;return Ae(A).forEach(function(A,e){var t,A=A[0];if(0===e){if(_A(A)&&"linear"===A.value)return void(n=1);if(_A(A)&&"radial"===A.value)return void(n=2)}18===A.type&&("from"===A.name?(t=ue(r,A.values[0]),B.push({stop:ae,color:t})):"to"===A.name?(t=ue(r,A.values[0]),B.push({stop:we,color:t})):"color-stop"!==A.name||2===(A=A.values.filter($A)).length&&(t=ue(r,A[1]),A=A[0],ZA(A)&&B.push({stop:{type:16,number:100*A.number,flags:A.flags},color:t})))}),1===n?{angle:(e+Ce(180))%Ce(360),stops:B,type:n}:{size:3,shape:0,stops:B,position:[],type:n}}},Re={name:"background-image",initialValue:"none",type:1,prefix:!1,parse:function(e,A){if(0===A.length)return[];var t=A[0];return 20===t.type&&"none"===t.value?[]:A.filter(function(A){return $A(A)&&!(20===(A=A).type&&"none"===A.value||18===A.type&&!ke[A.name])}).map(function(A){return Oe(e,A)})}},Ne={name:"background-origin",initialValue:"border-box",prefix:!1,type:1,parse:function(A,e){return e.map(function(A){if(_A(A))switch(A.value){case"padding-box":return 1;case"content-box":return 2}return 0})}},Pe={name:"background-position",initialValue:"0% 0%",type:1,prefix:!1,parse:function(A,e){return Ae(e).map(function(A){return A.filter(te)}).map(re)}},Xe={name:"background-repeat",initialValue:"repeat",prefix:!1,type:1,parse:function(A,e){return Ae(e).map(function(A){return A.filter(_A).map(function(A){return A.value}).join(" ")}).map(Je)}},Je=function(A){switch(A){case"no-repeat":return 1;case"repeat-x":case"repeat no-repeat":return 2;case"repeat-y":case"no-repeat repeat":return 3;default:return 0}};(he=Ve=Ve||{}).AUTO="auto",he.CONTAIN="contain";function Ye(A,e){return _A(A)&&"normal"===A.value?1.2*e:17===A.type?e*A.number:te(A)?Ue(A,e):e}var We,Ze,_e={name:"background-size",initialValue:"0",prefix:!(he.COVER="cover"),type:1,parse:function(A,e){return Ae(e).map(function(A){return A.filter(qe)})}},qe=function(A){return _A(A)||te(A)},he=function(A){return{name:"border-"+A+"-color",initialValue:"transparent",prefix:!1,type:3,format:"color"}},je=he("top"),ze=he("right"),$e=he("bottom"),At=he("left"),he=function(A){return{name:"border-radius-"+A,initialValue:"0 0",prefix:!1,type:1,parse:function(A,e){return re(e.filter(te))}}},et=he("top-left"),tt=he("top-right"),rt=he("bottom-right"),Bt=he("bottom-left"),he=function(A){return{name:"border-"+A+"-style",initialValue:"solid",prefix:!1,type:2,parse:function(A,e){switch(e){case"none":return 0;case"dashed":return 2;case"dotted":return 3;case"double":return 4}return 1}}},nt=he("top"),st=he("right"),ot=he("bottom"),it=he("left"),he=function(A){return{name:"border-"+A+"-width",initialValue:"0",type:0,prefix:!1,parse:function(A,e){return WA(e)?e.number:0}}},Qt=he("top"),ct=he("right"),at=he("bottom"),gt=he("left"),wt={name:"color",initialValue:"transparent",prefix:!1,type:3,format:"color"},Ut={name:"direction",initialValue:"ltr",prefix:!1,type:2,parse:function(A,e){return"rtl"!==e?0:1}},lt={name:"display",initialValue:"inline-block",prefix:!1,type:1,parse:function(A,e){return e.filter(_A).reduce(function(A,e){return A|Ct(e.value)},0)}},Ct=function(A){switch(A){case"block":case"-webkit-box":return 2;case"inline":return 4;case"run-in":return 8;case"flow":return 16;case"flow-root":return 32;case"table":return 64;case"flex":case"-webkit-flex":return 128;case"grid":case"-ms-grid":return 256;case"ruby":return 512;case"subgrid":return 1024;case"list-item":return 2048;case"table-row-group":return 4096;case"table-header-group":return 8192;case"table-footer-group":return 16384;case"table-row":return 32768;case"table-cell":return 65536;case"table-column-group":return 131072;case"table-column":return 262144;case"table-caption":return 524288;case"ruby-base":return 1048576;case"ruby-text":return 2097152;case"ruby-base-container":return 4194304;case"ruby-text-container":return 8388608;case"contents":return 16777216;case"inline-block":return 33554432;case"inline-list-item":return 67108864;case"inline-table":return 134217728;case"inline-flex":return 268435456;case"inline-grid":return 536870912}return 0},ut={name:"float",initialValue:"none",prefix:!1,type:2,parse:function(A,e){switch(e){case"left":return 1;case"right":return 2;case"inline-start":return 3;case"inline-end":return 4}return 0}},Ft={name:"letter-spacing",initialValue:"0",prefix:!1,type:0,parse:function(A,e){return!(20===e.type&&"normal"===e.value||17!==e.type&&15!==e.type)?e.number:0}},ht={name:"line-break",initialValue:(he=We=We||{}).NORMAL="normal",prefix:!(he.STRICT="strict"),type:2,parse:function(A,e){return"strict"!==e?We.NORMAL:We.STRICT}},dt={name:"line-height",initialValue:"normal",prefix:!1,type:4},ft={name:"list-style-image",initialValue:"none",type:0,prefix:!1,parse:function(A,e){return 20===e.type&&"none"===e.value?null:Oe(A,e)}},Ht={name:"list-style-position",initialValue:"outside",prefix:!1,type:2,parse:function(A,e){return"inside"!==e?1:0}},pt={name:"list-style-type",initialValue:"none",prefix:!1,type:2,parse:function(A,e){switch(e){case"disc":return 0;case"circle":return 1;case"square":return 2;case"decimal":return 3;case"cjk-decimal":return 4;case"decimal-leading-zero":return 5;case"lower-roman":return 6;case"upper-roman":return 7;case"lower-greek":return 8;case"lower-alpha":return 9;case"upper-alpha":return 10;case"arabic-indic":return 11;case"armenian":return 12;case"bengali":return 13;case"cambodian":return 14;case"cjk-earthly-branch":return 15;case"cjk-heavenly-stem":return 16;case"cjk-ideographic":return 17;case"devanagari":return 18;case"ethiopic-numeric":return 19;case"georgian":return 20;case"gujarati":return 21;case"gurmukhi":case"hebrew":return 22;case"hiragana":return 23;case"hiragana-iroha":return 24;case"japanese-formal":return 25;case"japanese-informal":return 26;case"kannada":return 27;case"katakana":return 28;case"katakana-iroha":return 29;case"khmer":return 30;case"korean-hangul-formal":return 31;case"korean-hanja-formal":return 32;case"korean-hanja-informal":return 33;case"lao":return 34;case"lower-armenian":return 35;case"malayalam":return 36;case"mongolian":return 37;case"myanmar":return 38;case"oriya":return 39;case"persian":return 40;case"simp-chinese-formal":return 41;case"simp-chinese-informal":return 42;case"tamil":return 43;case"telugu":return 44;case"thai":return 45;case"tibetan":return 46;case"trad-chinese-formal":return 47;case"trad-chinese-informal":return 48;case"upper-armenian":return 49;case"disclosure-open":return 50;case"disclosure-closed":return 51;default:return-1}}},he=function(A){return{name:"margin-"+A,initialValue:"0",prefix:!1,type:4}},Et=he("top"),It=he("right"),yt=he("bottom"),Kt=he("left"),mt={name:"overflow",initialValue:"visible",prefix:!1,type:1,parse:function(A,e){return e.filter(_A).map(function(A){switch(A.value){case"hidden":return 1;case"scroll":return 2;case"clip":return 3;case"auto":return 4;default:return 0}})}},Lt={name:"overflow-wrap",initialValue:"normal",prefix:!1,type:2,parse:function(A,e){return"break-word"!==e?"normal":"break-word"}},he=function(A){return{name:"padding-"+A,initialValue:"0",prefix:!1,type:3,format:"length-percentage"}},bt=he("top"),Dt=he("right"),vt=he("bottom"),xt=he("left"),Mt={name:"text-align",initialValue:"left",prefix:!1,type:2,parse:function(A,e){switch(e){case"right":return 2;case"center":case"justify":return 1;default:return 0}}},St={name:"position",initialValue:"static",prefix:!1,type:2,parse:function(A,e){switch(e){case"relative":return 1;case"absolute":return 2;case"fixed":return 3;case"sticky":return 4}return 0}},Tt={name:"text-shadow",initialValue:"none",type:1,prefix:!1,parse:function(n,A){return 1===A.length&&jA(A[0],"none")?[]:Ae(A).map(function(A){for(var e={color:Le.TRANSPARENT,offsetX:ae,offsetY:ae,blur:ae},t=0,r=0;r<A.length;r++){var B=A[r];ee(B)?(0===t?e.offsetX=B:1===t?e.offsetY=B:e.blur=B,t++):e.color=ue(n,B)}return e})}},Gt={name:"text-transform",initialValue:"none",prefix:!1,type:2,parse:function(A,e){switch(e){case"uppercase":return 2;case"lowercase":return 1;case"capitalize":return 3}return 0}},Ot={name:"transform",initialValue:"none",prefix:!0,type:0,parse:function(A,e){if(20===e.type&&"none"===e.value)return null;if(18!==e.type)return null;var t=Vt[e.name];if(void 0===t)throw new Error('Attempting to parse an unsupported transform function "'+e.name+'"');return t(e.values)}},Vt={matrix:function(A){A=A.filter(function(A){return 17===A.type}).map(function(A){return A.number});return 6===A.length?A:null},matrix3d:function(A){var e=A.filter(function(A){return 17===A.type}).map(function(A){return A.number}),t=e[0],r=e[1];e[2],e[3];var B=e[4],n=e[5];e[6],e[7],e[8],e[9],e[10],e[11];var s=e[12],A=e[13];return e[14],e[15],16===e.length?[t,r,B,n,s,A]:null}},he={type:16,number:50,flags:4},kt=[he,he],Rt={name:"transform-origin",initialValue:"50% 50%",prefix:!0,type:1,parse:function(A,e){e=e.filter(te);return 2!==e.length?kt:[e[0],e[1]]}},Nt={name:"visible",initialValue:"none",prefix:!1,type:2,parse:function(A,e){switch(e){case"hidden":return 1;case"collapse":return 2;default:return 0}}};(he=Ze=Ze||{}).NORMAL="normal",he.BREAK_ALL="break-all";function Pt(A,e){return 0!=(A&e)}function Xt(A,e,t){return(A=A&&A[Math.min(e,A.length-1)])?t?A.open:A.close:""}var Jt={name:"word-break",initialValue:"normal",prefix:!(he.KEEP_ALL="keep-all"),type:2,parse:function(A,e){switch(e){case"break-all":return Ze.BREAK_ALL;case"keep-all":return Ze.KEEP_ALL;default:return Ze.NORMAL}}},Yt={name:"z-index",initialValue:"auto",prefix:!1,type:0,parse:function(A,e){if(20===e.type)return{auto:!0,order:0};if(ZA(e))return{auto:!1,order:e.number};throw new Error("Invalid z-index number parsed")}},Wt=function(A,e){if(15===e.type)switch(e.unit.toLowerCase()){case"s":return 1e3*e.number;case"ms":return e.number}throw new Error("Unsupported time type")},Zt={name:"opacity",initialValue:"1",type:0,prefix:!1,parse:function(A,e){return ZA(e)?e.number:1}},_t={name:"text-decoration-color",initialValue:"transparent",prefix:!1,type:3,format:"color"},qt={name:"text-decoration-line",initialValue:"none",prefix:!1,type:1,parse:function(A,e){return e.filter(_A).map(function(A){switch(A.value){case"underline":return 1;case"overline":return 2;case"line-through":return 3;case"none":return 4}return 0}).filter(function(A){return 0!==A})}},jt={name:"font-family",initialValue:"",prefix:!1,type:1,parse:function(A,e){var t=[],r=[];return e.forEach(function(A){switch(A.type){case 20:case 0:t.push(A.value);break;case 17:t.push(A.number.toString());break;case 4:r.push(t.join(" ")),t.length=0}}),t.length&&r.push(t.join(" ")),r.map(function(A){return-1===A.indexOf(" ")?A:"'"+A+"'"})}},zt={name:"font-size",initialValue:"0",prefix:!1,type:3,format:"length"},$t={name:"font-weight",initialValue:"normal",type:0,prefix:!1,parse:function(A,e){return ZA(e)?e.number:!_A(e)||"bold"!==e.value?400:700}},Ar={name:"font-variant",initialValue:"none",type:1,prefix:!1,parse:function(A,e){return e.filter(_A).map(function(A){return A.value})}},er={name:"font-style",initialValue:"normal",prefix:!1,type:2,parse:function(A,e){switch(e){case"oblique":return"oblique";case"italic":return"italic";default:return"normal"}}},tr={name:"content",initialValue:"none",type:1,prefix:!1,parse:function(A,e){if(0===e.length)return[];var t=e[0];return 20===t.type&&"none"===t.value?[]:e}},rr={name:"counter-increment",initialValue:"none",prefix:!0,type:1,parse:function(A,e){if(0===e.length)return null;var t=e[0];if(20===t.type&&"none"===t.value)return null;for(var r=[],B=e.filter(zA),n=0;n<B.length;n++){var s=B[n],o=B[n+1];20===s.type&&(o=o&&ZA(o)?o.number:1,r.push({counter:s.value,increment:o}))}return r}},Br={name:"counter-reset",initialValue:"none",prefix:!0,type:1,parse:function(A,e){if(0===e.length)return[];for(var t=[],r=e.filter(zA),B=0;B<r.length;B++){var n=r[B],s=r[B+1];_A(n)&&"none"!==n.value&&(s=s&&ZA(s)?s.number:0,t.push({counter:n.value,reset:s}))}return t}},nr={name:"duration",initialValue:"0s",prefix:!1,type:1,parse:function(e,A){return A.filter(WA).map(function(A){return Wt(e,A)})}},sr={name:"quotes",initialValue:"none",prefix:!0,type:1,parse:function(A,e){if(0===e.length)return null;var t=e[0];if(20===t.type&&"none"===t.value)return null;var r=[],B=e.filter(qA);if(B.length%2!=0)return null;for(var n=0;n<B.length;n+=2){var s=B[n].value,o=B[n+1].value;r.push({open:s,close:o})}return r}},or={name:"box-shadow",initialValue:"none",type:1,prefix:!1,parse:function(n,A){return 1===A.length&&jA(A[0],"none")?[]:Ae(A).map(function(A){for(var e={color:255,offsetX:ae,offsetY:ae,blur:ae,spread:ae,inset:!1},t=0,r=0;r<A.length;r++){var B=A[r];jA(B,"inset")?e.inset=!0:ee(B)?(0===t?e.offsetX=B:1===t?e.offsetY=B:2===t?e.blur=B:e.spread=B,t++):e.color=ue(n,B)}return e})}},ir={name:"paint-order",initialValue:"normal",prefix:!1,type:1,parse:function(A,e){var t=[];return e.filter(_A).forEach(function(A){switch(A.value){case"stroke":t.push(1);break;case"fill":t.push(0);break;case"markers":t.push(2)}}),[0,1,2].forEach(function(A){-1===t.indexOf(A)&&t.push(A)}),t}},Qr={name:"-webkit-text-stroke-color",initialValue:"currentcolor",prefix:!1,type:3,format:"color"},cr={name:"-webkit-text-stroke-width",initialValue:"0",type:0,prefix:!1,parse:function(A,e){return WA(e)?e.number:0}},ar=(gr.prototype.isVisible=function(){return 0<this.display&&0<this.opacity&&0===this.visibility},gr.prototype.isTransparent=function(){return oe(this.backgroundColor)},gr.prototype.isTransformed=function(){return null!==this.transform},gr.prototype.isPositioned=function(){return 0!==this.position},gr.prototype.isPositionedWithZIndex=function(){return this.isPositioned()&&!this.zIndex.auto},gr.prototype.isFloating=function(){return 0!==this.float},gr.prototype.isInlineLevel=function(){return Pt(this.display,4)||Pt(this.display,33554432)||Pt(this.display,268435456)||Pt(this.display,536870912)||Pt(this.display,67108864)||Pt(this.display,134217728)},gr);function gr(A,e){this.animationDuration=lr(A,nr,e.animationDuration),this.backgroundClip=lr(A,be,e.backgroundClip),this.backgroundColor=lr(A,De,e.backgroundColor),this.backgroundImage=lr(A,Re,e.backgroundImage),this.backgroundOrigin=lr(A,Ne,e.backgroundOrigin),this.backgroundPosition=lr(A,Pe,e.backgroundPosition),this.backgroundRepeat=lr(A,Xe,e.backgroundRepeat),this.backgroundSize=lr(A,_e,e.backgroundSize),this.borderTopColor=lr(A,je,e.borderTopColor),this.borderRightColor=lr(A,ze,e.borderRightColor),this.borderBottomColor=lr(A,$e,e.borderBottomColor),this.borderLeftColor=lr(A,At,e.borderLeftColor),this.borderTopLeftRadius=lr(A,et,e.borderTopLeftRadius),this.borderTopRightRadius=lr(A,tt,e.borderTopRightRadius),this.borderBottomRightRadius=lr(A,rt,e.borderBottomRightRadius),this.borderBottomLeftRadius=lr(A,Bt,e.borderBottomLeftRadius),this.borderTopStyle=lr(A,nt,e.borderTopStyle),this.borderRightStyle=lr(A,st,e.borderRightStyle),this.borderBottomStyle=lr(A,ot,e.borderBottomStyle),this.borderLeftStyle=lr(A,it,e.borderLeftStyle),this.borderTopWidth=lr(A,Qt,e.borderTopWidth),this.borderRightWidth=lr(A,ct,e.borderRightWidth),this.borderBottomWidth=lr(A,at,e.borderBottomWidth),this.borderLeftWidth=lr(A,gt,e.borderLeftWidth),this.boxShadow=lr(A,or,e.boxShadow),this.color=lr(A,wt,e.color),this.direction=lr(A,Ut,e.direction),this.display=lr(A,lt,e.display),this.float=lr(A,ut,e.cssFloat),this.fontFamily=lr(A,jt,e.fontFamily),this.fontSize=lr(A,zt,e.fontSize),this.fontStyle=lr(A,er,e.fontStyle),this.fontVariant=lr(A,Ar,e.fontVariant),this.fontWeight=lr(A,$t,e.fontWeight),this.letterSpacing=lr(A,Ft,e.letterSpacing),this.lineBreak=lr(A,ht,e.lineBreak),this.lineHeight=lr(A,dt,e.lineHeight),this.listStyleImage=lr(A,ft,e.listStyleImage),this.listStylePosition=lr(A,Ht,e.listStylePosition),this.listStyleType=lr(A,pt,e.listStyleType),this.marginTop=lr(A,Et,e.marginTop),this.marginRight=lr(A,It,e.marginRight),this.marginBottom=lr(A,yt,e.marginBottom),this.marginLeft=lr(A,Kt,e.marginLeft),this.opacity=lr(A,Zt,e.opacity);var t=lr(A,mt,e.overflow);this.overflowX=t[0],this.overflowY=t[1<t.length?1:0],this.overflowWrap=lr(A,Lt,e.overflowWrap),this.paddingTop=lr(A,bt,e.paddingTop),this.paddingRight=lr(A,Dt,e.paddingRight),this.paddingBottom=lr(A,vt,e.paddingBottom),this.paddingLeft=lr(A,xt,e.paddingLeft),this.paintOrder=lr(A,ir,e.paintOrder),this.position=lr(A,St,e.position),this.textAlign=lr(A,Mt,e.textAlign),this.textDecorationColor=lr(A,_t,null!==(t=e.textDecorationColor)&&void 0!==t?t:e.color),this.textDecorationLine=lr(A,qt,null!==(t=e.textDecorationLine)&&void 0!==t?t:e.textDecoration),this.textShadow=lr(A,Tt,e.textShadow),this.textTransform=lr(A,Gt,e.textTransform),this.transform=lr(A,Ot,e.transform),this.transformOrigin=lr(A,Rt,e.transformOrigin),this.visibility=lr(A,Nt,e.visibility),this.webkitTextStrokeColor=lr(A,Qr,e.webkitTextStrokeColor),this.webkitTextStrokeWidth=lr(A,cr,e.webkitTextStrokeWidth),this.wordBreak=lr(A,Jt,e.wordBreak),this.zIndex=lr(A,Yt,e.zIndex)}for(var wr=function(A,e){this.content=lr(A,tr,e.content),this.quotes=lr(A,sr,e.quotes)},Ur=function(A,e){this.counterIncrement=lr(A,rr,e.counterIncrement),this.counterReset=lr(A,Br,e.counterReset)},lr=function(A,e,t){var r=new PA,t=null!=t?t.toString():e.initialValue;r.write(t);var B=new JA(r.read());switch(e.type){case 2:var n=B.parseComponentValue();return e.parse(A,_A(n)?n.value:e.initialValue);case 0:return e.parse(A,B.parseComponentValue());case 1:return e.parse(A,B.parseComponentValues());case 4:return B.parseComponentValue();case 3:switch(e.format){case"angle":return le(A,B.parseComponentValue());case"color":return ue(A,B.parseComponentValue());case"image":return Oe(A,B.parseComponentValue());case"length":var s=B.parseComponentValue();return ee(s)?s:ae;case"length-percentage":s=B.parseComponentValue();return te(s)?s:ae;case"time":return Wt(A,B.parseComponentValue())}}},Cr=function(A,e){A=function(A){switch(A.getAttribute("data-html2canvas-debug")){case"all":return 1;case"clone":return 2;case"parse":return 3;case"render":return 4;default:return 0}}(A);return 1===A||e===A},ur=function(A,e){this.context=A,this.textNodes=[],this.elements=[],this.flags=0,Cr(e,3),this.styles=new ar(A,window.getComputedStyle(e,null)),JB(e)&&(this.styles.animationDuration.some(function(A){return 0<A})&&(e.style.animationDuration="0s"),null!==this.styles.transform&&(e.style.transform="none")),this.bounds=f(this.context,e),Cr(e,4)&&(this.flags|=16)},Fr="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/",hr="undefined"==typeof Uint8Array?[]:new Uint8Array(256),dr=0;dr<Fr.length;dr++)hr[Fr.charCodeAt(dr)]=dr;function fr(A,e,t){return A.slice?A.slice(e,t):new Uint16Array(Array.prototype.slice.call(A,e,t))}var Hr=(pr.prototype.get=function(A){var e;if(0<=A){if(A<55296||56319<A&&A<=65535)return e=this.index[A>>5],this.data[e=(e<<2)+(31&A)];if(A<=65535)return e=this.index[2048+(A-55296>>5)],this.data[e=(e<<2)+(31&A)];if(A<this.highStart)return e=this.index[e=2080+(A>>11)],e=this.index[e+=A>>5&63],this.data[e=(e<<2)+(31&A)];if(A<=1114111)return this.data[this.highValueIndex]}return this.errorValue},pr);function pr(A,e,t,r,B,n){this.initialValue=A,this.errorValue=e,this.highStart=t,this.highValueIndex=r,this.index=B,this.data=n}for(var Er="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/",Ir="undefined"==typeof Uint8Array?[]:new Uint8Array(256),yr=0;yr<Er.length;yr++)Ir[Er.charCodeAt(yr)]=yr;function Kr(A){return kr.get(A)}function mr(A){var t=function(A){for(var e=[],t=0,r=A.length;t<r;){var B,n=A.charCodeAt(t++);55296<=n&&n<=56319&&t<r?56320==(64512&(B=A.charCodeAt(t++)))?e.push(((1023&n)<<10)+(1023&B)+65536):(e.push(n),t--):e.push(n)}return e}(A),r=t.length,B=0,n=0,s=t.map(Kr);return{next:function(){if(r<=B)return{done:!0,value:null};for(var A=Rr;B<r&&(A=function(A,e){var t=e-2,r=A[t],B=A[e-1],e=A[e];if(2===B&&3===e)return Rr;if(2===B||3===B||4===B)return"÷";if(2===e||3===e||4===e)return"÷";if(B===Tr&&-1!==[Tr,Gr,Or,Vr].indexOf(e))return Rr;if(!(B!==Or&&B!==Gr||e!==Gr&&10!==e))return Rr;if((B===Vr||10===B)&&10===e)return Rr;if(13===e||5===e)return Rr;if(7===e)return Rr;if(1===B)return Rr;if(13===B&&14===e){for(;5===r;)r=A[--t];if(14===r)return Rr}if(15===B&&15===e){for(var n=0;15===r;)n++,r=A[--t];if(n%2==0)return Rr}return"÷"}(s,++B))===Rr;);if(A===Rr&&B!==r)return{done:!0,value:null};var e=function(){for(var A=[],e=0;e<arguments.length;e++)A[e]=arguments[e];if(String.fromCodePoint)return String.fromCodePoint.apply(String,A);var t=A.length;if(!t)return"";for(var r=[],B=-1,n="";++B<t;){var s=A[B];s<=65535?r.push(s):(s-=65536,r.push(55296+(s>>10),s%1024+56320)),(B+1===t||16384<r.length)&&(n+=String.fromCharCode.apply(String,r),r.length=0)}return n}.apply(null,t.slice(n,B));return n=B,{value:e,done:!1}}}}function Lr(A){return 0===A[0]&&255===A[1]&&0===A[2]&&255===A[3]}var br,Dr,vr,xr,Mr,Sr,Tr=8,Gr=9,Or=11,Vr=12,kr=(vr=function(A){var e,t,r,B,n=.75*A.length,s=A.length,o=0;"="===A[A.length-1]&&(n--,"="===A[A.length-2]&&n--);for(var n=new("undefined"!=typeof ArrayBuffer&&"undefined"!=typeof Uint8Array&&void 0!==Uint8Array.prototype.slice?ArrayBuffer:Array)(n),i=Array.isArray(n)?n:new Uint8Array(n),Q=0;Q<s;Q+=4)e=hr[A.charCodeAt(Q)],t=hr[A.charCodeAt(Q+1)],r=hr[A.charCodeAt(Q+2)],B=hr[A.charCodeAt(Q+3)],i[o++]=e<<2|t>>4,i[o++]=(15&t)<<4|r>>2,i[o++]=(3&r)<<6|63&B;return n}(br="AAAAAAAAAAAAEA4AGBkAAFAaAAACAAAAAAAIABAAGAAwADgACAAQAAgAEAAIABAACAAQAAgAEAAIABAACAAQAAgAEAAIABAAQABIAEQATAAIABAACAAQAAgAEAAIABAAVABcAAgAEAAIABAACAAQAGAAaABwAHgAgACIAI4AlgAIABAAmwCjAKgAsAC2AL4AvQDFAMoA0gBPAVYBWgEIAAgACACMANoAYgFkAWwBdAF8AX0BhQGNAZUBlgGeAaMBlQGWAasBswF8AbsBwwF0AcsBYwHTAQgA2wG/AOMBdAF8AekB8QF0AfkB+wHiAHQBfAEIAAMC5gQIAAsCEgIIAAgAFgIeAggAIgIpAggAMQI5AkACygEIAAgASAJQAlgCYAIIAAgACAAKBQoFCgUTBRMFGQUrBSsFCAAIAAgACAAIAAgACAAIAAgACABdAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACABoAmgCrwGvAQgAbgJ2AggAHgEIAAgACADnAXsCCAAIAAgAgwIIAAgACAAIAAgACACKAggAkQKZAggAPADJAAgAoQKkAqwCsgK6AsICCADJAggA0AIIAAgACAAIANYC3gIIAAgACAAIAAgACABAAOYCCAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAkASoB+QIEAAgACAA8AEMCCABCBQgACABJBVAFCAAIAAgACAAIAAgACAAIAAgACABTBVoFCAAIAFoFCABfBWUFCAAIAAgACAAIAAgAbQUIAAgACAAIAAgACABzBXsFfQWFBYoFigWKBZEFigWKBYoFmAWfBaYFrgWxBbkFCAAIAAgACAAIAAgACAAIAAgACAAIAMEFCAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAMgFCADQBQgACAAIAAgACAAIAAgACAAIAAgACAAIAO4CCAAIAAgAiQAIAAgACABAAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAD0AggACAD8AggACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIANYFCAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAMDvwAIAAgAJAIIAAgACAAIAAgACAAIAAgACwMTAwgACAB9BOsEGwMjAwgAKwMyAwsFYgE3A/MEPwMIAEUDTQNRAwgAWQOsAGEDCAAIAAgACAAIAAgACABpAzQFNQU2BTcFOAU5BToFNAU1BTYFNwU4BTkFOgU0BTUFNgU3BTgFOQU6BTQFNQU2BTcFOAU5BToFNAU1BTYFNwU4BTkFOgU0BTUFNgU3BTgFOQU6BTQFNQU2BTcFOAU5BToFNAU1BTYFNwU4BTkFOgU0BTUFNgU3BTgFOQU6BTQFNQU2BTcFOAU5BToFNAU1BTYFNwU4BTkFOgU0BTUFNgU3BTgFOQU6BTQFNQU2BTcFOAU5BToFNAU1BTYFNwU4BTkFOgU0BTUFNgU3BTgFOQU6BTQFNQU2BTcFOAU5BToFNAU1BTYFNwU4BTkFOgU0BTUFNgU3BTgFOQU6BTQFNQU2BTcFOAU5BToFNAU1BTYFNwU4BTkFOgU0BTUFNgU3BTgFOQU6BTQFNQU2BTcFOAU5BToFNAU1BTYFNwU4BTkFOgU0BTUFNgU3BTgFOQU6BTQFNQU2BTcFOAU5BToFNAU1BTYFNwU4BTkFOgU0BTUFNgU3BTgFOQU6BTQFNQU2BTcFOAU5BToFNAU1BTYFNwU4BTkFOgU0BTUFNgU3BTgFOQU6BTQFNQU2BTcFOAU5BToFNAU1BTYFNwU4BTkFOgU0BTUFNgU3BTgFOQU6BTQFNQU2BTcFOAU5BToFNAU1BTYFNwU4BTkFOgU0BTUFNgU3BTgFOQU6BTQFNQU2BTcFOAU5BToFNAU1BTYFNwU4BTkFOgU0BTUFNgU3BTgFOQU6BTQFNQU2BTcFOAU5BToFNAU1BTYFNwU4BTkFOgU0BTUFNgU3BTgFOQU6BTQFNQU2BTcFOAU5BToFNAU1BTYFNwU4BTkFOgU0BTUFNgU3BTgFOQU6BTQFNQU2BTcFOAU5BToFNAU1BTYFNwU4BTkFOgU0BTUFNgU3BTgFOQU6BTQFNQU2BTcFOAU5BToFNAU1BTYFNwU4BTkFIQUoBSwFCAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACABtAwgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACABMAEwACAAIAAgACAAIABgACAAIAAgACAC/AAgACAAyAQgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACACAAIAAwAAgACAAIAAgACAAIAAgACAAIAAAARABIAAgACAAIABQASAAIAAgAIABwAEAAjgCIABsAqAC2AL0AigDQAtwC+IJIQqVAZUBWQqVAZUBlQGVAZUBlQGrC5UBlQGVAZUBlQGVAZUBlQGVAXsKlQGVAbAK6wsrDGUMpQzlDJUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAZUBlQGVAfAKAAuZA64AtwCJALoC6ADwAAgAuACgA/oEpgO6AqsD+AAIAAgAswMIAAgACAAIAIkAuwP5AfsBwwPLAwgACAAIAAgACADRA9kDCAAIAOED6QMIAAgACAAIAAgACADuA/YDCAAIAP4DyQAIAAgABgQIAAgAXQAOBAgACAAIAAgACAAIABMECAAIAAgACAAIAAgACAD8AAQBCAAIAAgAGgQiBCoECAExBAgAEAEIAAgACAAIAAgACAAIAAgACAAIAAgACAA4BAgACABABEYECAAIAAgATAQYAQgAVAQIAAgACAAIAAgACAAIAAgACAAIAFoECAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgAOQEIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAB+BAcACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAEABhgSMBAgACAAIAAgAlAQIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAwAEAAQABAADAAMAAwADAAQABAAEAAQABAAEAAQABHATAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgAdQMIAAgACAAIAAgACAAIAMkACAAIAAgAfQMIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACACFA4kDCAAIAAgACAAIAOcBCAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAIcDCAAIAAgACAAIAAgACAAIAAgACAAIAJEDCAAIAAgACADFAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACABgBAgAZgQIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgAbAQCBXIECAAIAHkECAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACABAAJwEQACjBKoEsgQIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAC6BMIECAAIAAgACAAIAAgACABmBAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgAxwQIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAGYECAAIAAgAzgQIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgAigWKBYoFigWKBYoFigWKBd0FXwUIAOIF6gXxBYoF3gT5BQAGCAaKBYoFigWKBYoFigWKBYoFigWKBYoFigXWBIoFigWKBYoFigWKBYoFigWKBYsFEAaKBYoFigWKBYoFigWKBRQGCACKBYoFigWKBQgACAAIANEECAAIABgGigUgBggAJgYIAC4GMwaKBYoF0wQ3Bj4GigWKBYoFigWKBYoFigWKBYoFigWKBYoFigUIAAgACAAIAAgACAAIAAgAigWKBYoFigWKBYoFigWKBYoFigWKBYoFigWKBYoFigWKBYoFigWKBYoFigWKBYoFigWKBYoFigWKBYoFigWLBf///////wQABAAEAAQABAAEAAQABAAEAAQAAwAEAAQAAgAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAAAAAAAAAAAAAAAAAAAAAAAAAOAAAAAAAAAAQADgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUABQAFAAUABQAFAAUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAAAAUAAAAFAAUAAAAFAAUAAAAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAEAAQABAAEAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAUABQAFAAUABQAFAAUABQAFAAUABQAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUABQAFAAUABQAFAAUAAQAAAAUABQAFAAUABQAFAAAAAAAFAAUAAAAFAAUABQAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFAAUABQAFAAUABQAFAAUABQAFAAUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFAAUABQAFAAUABQAFAAUABQAAAAAAAAAAAAAAAAAAAAAAAAAFAAAAAAAFAAUAAQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABwAFAAUABQAFAAAABwAHAAcAAAAHAAcABwAFAAEAAAAAAAAAAAAAAAAAAAAAAAUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAHAAcABwAFAAUABQAFAAcABwAFAAUAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAHAAAAAQABAAAAAAAAAAAAAAAFAAUABQAFAAAABwAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQAHAAcABwAHAAcAAAAHAAcAAAAAAAUABQAHAAUAAQAHAAEABwAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQAFAAUABQAFAAUABwABAAUABQAFAAUAAAAAAAAAAAAAAAEAAQABAAEAAQABAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABwAFAAUAAAAAAAAAAAAAAAAABQAFAAUABQAFAAUAAQAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUABQAFAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQABQANAAQABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQABAAEAAQABAAEAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAOAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAEAAQABAAEAAQABAAEAAQABAAEAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAQABAAEAAQABAAEAAQABAAAAAAAAAAAAAAAAAAAAAAABQAHAAUABQAFAAAAAAAAAAcABQAFAAUABQAFAAQABAAEAAQABAAEAAQABAAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUABQAFAAUAAAAFAAUABQAFAAUAAAAFAAUABQAAAAUABQAFAAUABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFAAUABQAAAAAAAAAAAAUABQAFAAcAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQAHAAUAAAAHAAcABwAFAAUABQAFAAUABQAFAAUABwAHAAcABwAFAAcABwAAAAUABQAFAAUABQAFAAUAAAAAAAAAAAAAAAAAAAAAAAAAAAAFAAUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUABwAHAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQAAAAUABwAHAAUABQAFAAUAAAAAAAcABwAAAAAABwAHAAUAAAAAAAAAAAAAAAAAAAAAAAAABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAUABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQAAAAAABQAFAAcAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFAAAABwAHAAcABQAFAAAAAAAAAAAABQAFAAAAAAAFAAUABQAAAAAAAAAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUABQAAAAAAAAAFAAAAAAAAAAAAAAAAAAAAAAAAAAAABwAFAAUABQAFAAUAAAAFAAUABwAAAAcABwAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFAAUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFAAUABQAFAAUABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUAAAAFAAUABwAFAAUABQAFAAAAAAAHAAcAAAAAAAcABwAFAAAAAAAAAAAAAAAAAAAABQAFAAUAAAAAAAAAAAAAAAAAAAAAAAAAAAAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFAAcABwAAAAAAAAAHAAcABwAAAAcABwAHAAUAAAAAAAAAAAAAAAAAAAAAAAAABQAAAAAAAAAAAAAAAAAAAAAABQAHAAcABwAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUABwAHAAcABwAAAAUABQAFAAAABQAFAAUABQAAAAAAAAAAAAAAAAAAAAUABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQAAAAcABQAHAAcABQAHAAcAAAAFAAcABwAAAAcABwAFAAUAAAAAAAAAAAAAAAAAAAAFAAUAAAAAAAAAAAAAAAAAAAAAAAAABQAFAAcABwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUABQAAAAUABwAAAAAAAAAAAAAAAAAAAAAAAAAAAAUAAAAAAAAAAAAFAAcABwAFAAUABQAAAAUAAAAHAAcABwAHAAcABwAHAAUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUAAAAHAAUABQAFAAUABQAFAAUAAAAAAAAAAAAAAAAAAAAAAAUABQAFAAUABQAFAAUABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFAAAABwAFAAUABQAFAAUABQAFAAUABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQAFAAUABQAFAAUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQAAAAUAAAAFAAAAAAAAAAAABwAHAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABwAFAAUABQAFAAUAAAAFAAUAAAAAAAAAAAAAAAUABQAFAAUABQAFAAUABQAFAAUABQAAAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUABQAFAAUABwAFAAUABQAFAAUABQAAAAUABQAHAAcABQAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAHAAcABQAFAAAAAAAAAAAABQAFAAUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFAAUABQAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQAAAAcABQAFAAAAAAAAAAAAAAAAAAUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQAFAAUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUABQAHAAUABQAFAAUABQAFAAUABwAHAAcABwAHAAcABwAHAAUABwAHAAUABQAFAAUABQAFAAUABQAFAAUABQAAAAAAAAAAAAAAAAAAAAAAAAAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQAFAAUABwAHAAcABwAFAAUABwAHAAcAAAAAAAAAAAAHAAcABQAHAAcABwAHAAcABwAFAAUABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQAFAAcABwAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAcABQAHAAUABQAFAAUABQAFAAUAAAAFAAAABQAAAAAABQAFAAUABQAFAAUABQAFAAcABwAHAAcABwAHAAUABQAFAAUABQAFAAUABQAFAAUAAAAAAAUABQAFAAUABQAHAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUABQAFAAUABQAFAAUABwAFAAcABwAHAAcABwAFAAcABwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFAAUABQAFAAUABQAFAAUABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFAAUABwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAHAAUABQAFAAUABwAHAAUABQAHAAUABQAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFAAcABQAFAAcABwAHAAUABwAFAAUABQAHAAcAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABwAHAAcABwAHAAcABwAHAAUABQAFAAUABQAFAAUABQAHAAcABQAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQAFAAUAAAAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAcABQAFAAUABQAFAAUABQAAAAAAAAAAAAUAAAAAAAAAAAAAAAAABQAAAAAABwAFAAUAAAAAAAAAAAAAAAAABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAAABQAFAAUABQAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUABQAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQAFAAUABQAFAAUADgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAOAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUABQAFAAUAAAAFAAUABQAFAAUABQAFAAUABQAFAAAAAAAAAAAABQAAAAAAAAAFAAAAAAAAAAAABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABwAHAAUABQAHAAAAAAAAAAAABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAcABwAHAAcABQAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUAAAAAAAAAAAAAAAAABQAFAAUABQAFAAUABQAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUABQAFAAUABQAFAAUABQAFAAUABQAHAAcAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFAAcABwAFAAUABQAFAAcABwAFAAUABwAHAAAAAAAAAAAAAAAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUABQAFAAUABQAFAAcABwAFAAUABwAHAAUABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFAAAAAAAAAAAAAAAAAAAAAAAFAAcAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUAAAAFAAUABQAAAAAABQAFAAAAAAAAAAAAAAAFAAUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAcABQAFAAcABwAAAAAAAAAAAAAABwAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAcABwAFAAcABwAFAAcABwAAAAcABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUABQAFAAUABQAAAAAAAAAAAAAAAAAFAAUABQAAAAUABQAAAAAAAAAAAAAABQAFAAUABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFAAUABQAAAAAAAAAAAAUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAcABQAHAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFAAUABQAFAAUABwAFAAUABQAFAAUABQAFAAUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABwAHAAcABQAFAAUABQAFAAUABQAFAAUABwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAHAAcABwAFAAUABQAHAAcABQAHAAUABQAAAAAAAAAAAAAAAAAFAAAABwAHAAcABQAFAAUABQAFAAUABQAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUABwAHAAcABwAAAAAABwAHAAAAAAAHAAcABwAAAAAAAAAAAAAAAAAAAAAAAAAFAAAAAAAAAAAAAAAAAAAAAAAAAAAABwAHAAAAAAAFAAUABQAFAAUABQAFAAAAAAAAAAUABQAFAAUABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAHAAcABwAFAAUABQAFAAUABQAFAAUABwAHAAUABQAFAAcABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQAHAAcABQAFAAUABQAFAAUABwAFAAcABwAFAAcABQAFAAcABQAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQAHAAcABQAFAAUABQAAAAAABwAHAAcABwAFAAUABwAFAAUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAcABwAHAAUABQAFAAUABQAFAAUABQAHAAcABQAHAAUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUABwAFAAcABwAFAAUABQAFAAUABQAHAAUAAAAAAAAAAAAAAAAAAAAAAAcABwAFAAUABQAFAAcABQAFAAUABQAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAHAAcABwAFAAUABQAFAAUABQAFAAUABQAHAAUABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAHAAcABwAFAAUABQAFAAAAAAAFAAUABwAHAAcABwAFAAAAAAAAAAcAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFAAUABQAFAAUABQAFAAUABQAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUAAAAAAAAAAAAAAAAAAAAAAAAABQAFAAUABQAFAAUABwAHAAUABQAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAcABQAFAAUABQAFAAUABQAAAAUABQAFAAUABQAFAAcABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUAAAAHAAUABQAFAAUABQAFAAUABwAFAAUABwAFAAUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQAFAAUABQAFAAUAAAAAAAAABQAAAAUABQAAAAUAAAAAAAAAAAAAAAAAAAAAAAAAAAAHAAcABwAHAAcAAAAFAAUAAAAHAAcABQAHAAUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFAAUABwAHAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFAAUABQAFAAUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFAAUABQAFAAUABQAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQAAAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAAAAAAAAAAAAAAAAAAABQAFAAUABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAcABwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUABQAAAAUABQAFAAAAAAAFAAUABQAFAAUABQAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQAFAAUABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQAFAAUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAAAAAAAAAAABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAAAAAAAAAAAAAAAAAAAAAAFAAAAAAAAAAAAAAAAAAAAAAAAAAAABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUABQAFAAUABQAAAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQAFAAUABQAFAAUABQAAAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAFAAUABQAAAAAABQAFAAUABQAFAAUABQAAAAUABQAAAAUABQAFAAUABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFAAUABQAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQAFAAUABQAFAAUABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAFAAUABQAFAAUADgAOAA4ADgAOAA4ADwAPAA8ADwAPAA8ADwAPAA8ADwAPAA8ADwAPAA8ADwAPAA8ADwAPAA8ADwAPAA8ADwAPAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAcABwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABwAHAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAcABwAHAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAgACAAIAAAAAAAAAAkACQAJAAkACQAJAAkACQAJAAkACQAJAAkACQAJAAkACQAJAAkACQAJAAkACQAJAAkACQAJAAkACQAJAAkACQAKAAoACgAKAAoACgAKAAoACgAKAAoACgAKAAoACgAKAAoACgAKAAoACgAKAAoACgAMAAwADAAMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAkACQAJAAkACQAJAAkACQAJAAkACQAJAAkACQAJAAkACQAJAAkAAAAAAAAAAAAKAAoACgAKAAoACgAKAAoACgAKAAoACgAKAAoACgAKAAoACgAKAAoACgAKAAoACgAKAAoACgAKAAoACgAKAAoACgAAAAAAAAAAAAsADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwACwAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAMAAwADAAAAAAADgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA4AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAOAA4ADgAOAA4ADgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADgAOAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA4ADgAAAAAAAAAAAAAAAAAAAAAADgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADgAOAA4ADgAOAA4ADgAOAA4ADgAOAAAAAAAAAAAADgAOAA4AAAAAAAAAAAAAAAAAAAAOAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADgAOAAAAAAAAAAAAAAAAAAAAAAAAAAAADgAAAAAAAAAAAAAAAAAAAAAAAAAOAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADgAOAA4ADgAAAA4ADgAOAA4ADgAOAAAADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4AAAAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAAAAAAAAAAAAAAAAAAAAAAAAAAAADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4AAAAAAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAAAA4AAAAOAAAAAAAAAAAAAAAAAA4AAAAAAAAAAAAAAAAADgAAAAAAAAAAAAAAAAAAAAAAAAAAAA4ADgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADgAAAAAADgAAAAAAAAAAAA4AAAAOAAAAAAAAAAAADgAOAA4AAAAOAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAOAA4ADgAOAA4AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAOAA4ADgAAAAAAAAAAAAAAAAAAAAAAAAAOAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAOAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAOAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAOAA4AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA4ADgAOAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADgAOAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADgAAAAAAAAAAAA4AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAOAAAADgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAOAA4ADgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA4ADgAOAA4ADgAOAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA4ADgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADgAAAAAADgAOAA4ADgAOAA4ADgAOAA4ADgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAAAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAAAAAAAAAAAAAAAAAAAAAAAAAAAADgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA4AAAAAAA4ADgAOAA4ADgAOAA4ADgAOAAAADgAOAA4ADgAAAAAAAAAAAAAAAAAAAAAAAAAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4AAAAAAAAAAAAAAAAADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAOAA4ADgAOAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADgAOAA4ADgAOAA4ADgAOAAAAAAAAAAAAAAAAAAAAAAAAAAAADgAOAA4ADgAOAA4AAAAAAAAAAAAAAAAAAAAAAA4ADgAOAA4ADgAOAA4ADgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4AAAAOAA4ADgAOAA4ADgAAAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4AAAAAAAAAAAA="),xr=Array.isArray(vr)?function(A){for(var e=A.length,t=[],r=0;r<e;r+=4)t.push(A[r+3]<<24|A[r+2]<<16|A[r+1]<<8|A[r]);return t}(vr):new Uint32Array(vr),Mr=Array.isArray(vr)?function(A){for(var e=A.length,t=[],r=0;r<e;r+=2)t.push(A[r+1]<<8|A[r]);return t}(vr):new Uint16Array(vr),br=fr(Mr,12,xr[4]/2),Dr=2===xr[5]?fr(Mr,(24+xr[4])/2):(vr=xr,Mr=Math.ceil((24+xr[4])/4),vr.slice?vr.slice(Mr,Dr):new Uint32Array(Array.prototype.slice.call(vr,Mr,Dr))),new Hr(xr[0],xr[1],xr[2],xr[3],br,Dr)),Rr="×",Nr=function(A,e,t,r,B){var n="http://www.w3.org/2000/svg",s=document.createElementNS(n,"svg"),n=document.createElementNS(n,"foreignObject");return s.setAttributeNS(null,"width",A.toString()),s.setAttributeNS(null,"height",e.toString()),n.setAttributeNS(null,"width","100%"),n.setAttributeNS(null,"height","100%"),n.setAttributeNS(null,"x",t.toString()),n.setAttributeNS(null,"y",r.toString()),n.setAttributeNS(null,"externalResourcesRequired","true"),s.appendChild(n),n.appendChild(B),s},Pr=function(r){return new Promise(function(A,e){var t=new Image;t.onload=function(){return A(t)},t.onerror=e,t.src="data:image/svg+xml;charset=utf-8,"+encodeURIComponent((new XMLSerializer).serializeToString(r))})},Xr={get SUPPORT_RANGE_BOUNDS(){var A=function(A){if(A.createRange){var e=A.createRange();if(e.getBoundingClientRect){var t=A.createElement("boundtest");t.style.height="123px",t.style.display="block",A.body.appendChild(t),e.selectNode(t);e=e.getBoundingClientRect(),e=Math.round(e.height);if(A.body.removeChild(t),123===e)return!0}}return!1}(document);return Object.defineProperty(Xr,"SUPPORT_RANGE_BOUNDS",{value:A}),A},get SUPPORT_WORD_BREAKING(){var A=Xr.SUPPORT_RANGE_BOUNDS&&function(A){var e=A.createElement("boundtest");e.style.width="50px",e.style.display="block",e.style.fontSize="12px",e.style.letterSpacing="0px",e.style.wordSpacing="0px",A.body.appendChild(e);var r=A.createRange();e.innerHTML="function"==typeof"".repeat?"&#128104;".repeat(10):"";var B=e.firstChild,t=Q(B.data).map(function(A){return g(A)}),n=0,s={},t=t.every(function(A,e){r.setStart(B,n),r.setEnd(B,n+A.length);var t=r.getBoundingClientRect();n+=A.length;A=t.x>s.x||t.y>s.y;return s=t,0===e||A});return A.body.removeChild(e),t}(document);return Object.defineProperty(Xr,"SUPPORT_WORD_BREAKING",{value:A}),A},get SUPPORT_SVG_DRAWING(){var A=function(A){var e=new Image,t=A.createElement("canvas"),A=t.getContext("2d");if(!A)return!1;e.src="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'></svg>";try{A.drawImage(e,0,0),t.toDataURL()}catch(A){return!1}return!0}(document);return Object.defineProperty(Xr,"SUPPORT_SVG_DRAWING",{value:A}),A},get SUPPORT_FOREIGNOBJECT_DRAWING(){var A="function"==typeof Array.from&&"function"==typeof window.fetch?function(t){var A=t.createElement("canvas"),r=100;A.width=r,A.height=r;var B=A.getContext("2d");if(!B)return Promise.reject(!1);B.fillStyle="rgb(0, 255, 0)",B.fillRect(0,0,r,r);var e=new Image,n=A.toDataURL();e.src=n;e=Nr(r,r,0,0,e);return B.fillStyle="red",B.fillRect(0,0,r,r),Pr(e).then(function(A){B.drawImage(A,0,0);var e=B.getImageData(0,0,r,r).data;B.fillStyle="red",B.fillRect(0,0,r,r);A=t.createElement("div");return A.style.backgroundImage="url("+n+")",A.style.height="100px",Lr(e)?Pr(Nr(r,r,0,0,A)):Promise.reject(!1)}).then(function(A){return B.drawImage(A,0,0),Lr(B.getImageData(0,0,r,r).data)}).catch(function(){return!1})}(document):Promise.resolve(!1);return Object.defineProperty(Xr,"SUPPORT_FOREIGNOBJECT_DRAWING",{value:A}),A},get SUPPORT_CORS_IMAGES(){var A=void 0!==(new Image).crossOrigin;return Object.defineProperty(Xr,"SUPPORT_CORS_IMAGES",{value:A}),A},get SUPPORT_RESPONSE_TYPE(){var A="string"==typeof(new XMLHttpRequest).responseType;return Object.defineProperty(Xr,"SUPPORT_RESPONSE_TYPE",{value:A}),A},get SUPPORT_CORS_XHR(){var A="withCredentials"in new XMLHttpRequest;return Object.defineProperty(Xr,"SUPPORT_CORS_XHR",{value:A}),A},get SUPPORT_NATIVE_TEXT_SEGMENTATION(){var A=!("undefined"==typeof Intl||!Intl.Segmenter);return Object.defineProperty(Xr,"SUPPORT_NATIVE_TEXT_SEGMENTATION",{value:A}),A}},Jr=function(A,e){this.text=A,this.bounds=e},Yr=function(A,e){var t=e.ownerDocument;if(t){var r=t.createElement("html2canvaswrapper");r.appendChild(e.cloneNode(!0));t=e.parentNode;if(t){t.replaceChild(r,e);A=f(A,r);return r.firstChild&&t.replaceChild(r.firstChild,r),A}}return d.EMPTY},Wr=function(A,e,t){var r=A.ownerDocument;if(!r)throw new Error("Node has no owner document");r=r.createRange();return r.setStart(A,e),r.setEnd(A,e+t),r},Zr=function(A){if(Xr.SUPPORT_NATIVE_TEXT_SEGMENTATION){var e=new Intl.Segmenter(void 0,{granularity:"grapheme"});return Array.from(e.segment(A)).map(function(A){return A.segment})}return function(A){for(var e,t=mr(A),r=[];!(e=t.next()).done;)e.value&&r.push(e.value.slice());return r}(A)},_r=function(A,e){return 0!==e.letterSpacing?Zr(A):function(A,e){if(Xr.SUPPORT_NATIVE_TEXT_SEGMENTATION){var t=new Intl.Segmenter(void 0,{granularity:"word"});return Array.from(t.segment(A)).map(function(A){return A.segment})}return jr(A,e)}(A,e)},qr=[32,160,4961,65792,65793,4153,4241],jr=function(A,e){for(var t,r=wA(A,{lineBreak:e.lineBreak,wordBreak:"break-word"===e.overflowWrap?"break-word":e.wordBreak}),B=[];!(t=r.next()).done;)!function(){var A,e;t.value&&(A=t.value.slice(),A=Q(A),e="",A.forEach(function(A){-1===qr.indexOf(A)?e+=g(A):(e.length&&B.push(e),B.push(g(A)),e="")}),e.length&&B.push(e))}();return B},zr=function(A,e,t){var B,n,s,o,i;this.text=$r(e.data,t.textTransform),this.textBounds=(B=A,A=this.text,s=e,A=_r(A,n=t),o=[],i=0,A.forEach(function(A){var e,t,r;n.textDecorationLine.length||0<A.trim().length?Xr.SUPPORT_RANGE_BOUNDS?1<(r=Wr(s,i,A.length).getClientRects()).length?(e=Zr(A),t=0,e.forEach(function(A){o.push(new Jr(A,d.fromDOMRectList(B,Wr(s,t+i,A.length).getClientRects()))),t+=A.length})):o.push(new Jr(A,d.fromDOMRectList(B,r))):(r=s.splitText(A.length),o.push(new Jr(A,Yr(B,s))),s=r):Xr.SUPPORT_RANGE_BOUNDS||(s=s.splitText(A.length)),i+=A.length}),o)},$r=function(A,e){switch(e){case 1:return A.toLowerCase();case 3:return A.replace(AB,eB);case 2:return A.toUpperCase();default:return A}},AB=/(^|\s|:|-|\(|\))([a-z])/g,eB=function(A,e,t){return 0<A.length?e+t.toUpperCase():A},tB=(A(rB,Sr=ur),rB);function rB(A,e){A=Sr.call(this,A,e)||this;return A.src=e.currentSrc||e.src,A.intrinsicWidth=e.naturalWidth,A.intrinsicHeight=e.naturalHeight,A.context.cache.addImage(A.src),A}var BB,nB=(A(sB,BB=ur),sB);function sB(A,e){A=BB.call(this,A,e)||this;return A.canvas=e,A.intrinsicWidth=e.width,A.intrinsicHeight=e.height,A}var oB,iB=(A(QB,oB=ur),QB);function QB(A,e){var t=oB.call(this,A,e)||this,r=new XMLSerializer,A=f(A,e);return e.setAttribute("width",A.width+"px"),e.setAttribute("height",A.height+"px"),t.svg="data:image/svg+xml,"+encodeURIComponent(r.serializeToString(e)),t.intrinsicWidth=e.width.baseVal.value,t.intrinsicHeight=e.height.baseVal.value,t.context.cache.addImage(t.svg),t}var cB,aB=(A(gB,cB=ur),gB);function gB(A,e){A=cB.call(this,A,e)||this;return A.value=e.value,A}var wB,UB=(A(lB,wB=ur),lB);function lB(A,e){A=wB.call(this,A,e)||this;return A.start=e.start,A.reversed="boolean"==typeof e.reversed&&!0===e.reversed,A}var CB,uB=[{type:15,flags:0,unit:"px",number:3}],FB=[{type:16,flags:0,number:50}],hB="checkbox",dB="radio",fB="password",HB=707406591,pB=(A(EB,CB=ur),EB);function EB(A,e){var t=CB.call(this,A,e)||this;switch(t.type=e.type.toLowerCase(),t.checked=e.checked,t.value=0===(e=(A=e).type===fB?new Array(A.value.length+1).join("•"):A.value).length?A.placeholder||"":e,t.type!==hB&&t.type!==dB||(t.styles.backgroundColor=3739148031,t.styles.borderTopColor=t.styles.borderRightColor=t.styles.borderBottomColor=t.styles.borderLeftColor=2779096575,t.styles.borderTopWidth=t.styles.borderRightWidth=t.styles.borderBottomWidth=t.styles.borderLeftWidth=1,t.styles.borderTopStyle=t.styles.borderRightStyle=t.styles.borderBottomStyle=t.styles.borderLeftStyle=1,t.styles.backgroundClip=[0],t.styles.backgroundOrigin=[0],t.bounds=(e=t.bounds).width>e.height?new d(e.left+(e.width-e.height)/2,e.top,e.height,e.height):e.width<e.height?new d(e.left,e.top+(e.height-e.width)/2,e.width,e.width):e),t.type){case hB:t.styles.borderTopRightRadius=t.styles.borderTopLeftRadius=t.styles.borderBottomRightRadius=t.styles.borderBottomLeftRadius=uB;break;case dB:t.styles.borderTopRightRadius=t.styles.borderTopLeftRadius=t.styles.borderBottomRightRadius=t.styles.borderBottomLeftRadius=FB}return t}var IB,yB=(A(KB,IB=ur),KB);function KB(A,e){A=IB.call(this,A,e)||this,e=e.options[e.selectedIndex||0];return A.value=e&&e.text||"",A}var mB,LB=(A(bB,mB=ur),bB);function bB(A,e){A=mB.call(this,A,e)||this;return A.value=e.value,A}var DB,vB=(A(xB,DB=ur),xB);function xB(A,e){var t,r,B=DB.call(this,A,e)||this;B.src=e.src,B.width=parseInt(e.width,10)||0,B.height=parseInt(e.height,10)||0,B.backgroundColor=B.styles.backgroundColor;try{e.contentWindow&&e.contentWindow.document&&e.contentWindow.document.documentElement&&(B.tree=kB(A,e.contentWindow.document.documentElement),t=e.contentWindow.document.documentElement?fe(A,getComputedStyle(e.contentWindow.document.documentElement).backgroundColor):Le.TRANSPARENT,r=e.contentWindow.document.body?fe(A,getComputedStyle(e.contentWindow.document.body).backgroundColor):Le.TRANSPARENT,B.backgroundColor=oe(t)?oe(r)?B.styles.backgroundColor:r:t)}catch(A){}return B}function MB(A){return"VIDEO"===A.tagName}function SB(A){return"STYLE"===A.tagName}function TB(A){return 0<A.tagName.indexOf("-")}var GB=["OL","UL","MENU"],OB=function(e,A,t,r){for(var B=A.firstChild;B;B=s){var n,s=B.nextSibling;PB(B)&&0<B.data.trim().length?t.textNodes.push(new zr(e,B,t.styles)):XB(B)&&(rn(B)&&B.assignedNodes?B.assignedNodes().forEach(function(A){return OB(e,A,t,r)}):(n=VB(e,B)).styles.isVisible()&&(RB(B,n,r)?n.flags|=4:NB(n.styles)&&(n.flags|=2),-1!==GB.indexOf(B.tagName)&&(n.flags|=8),t.elements.push(n),B.slot,B.shadowRoot?OB(e,B.shadowRoot,n,r):en(B)||qB(B)||tn(B)||OB(e,B,n,r)))}},VB=function(A,e){return new($B(e)?tB:zB(e)?nB:qB(e)?iB:WB(e)?aB:ZB(e)?UB:_B(e)?pB:tn(e)?yB:en(e)?LB:An(e)?vB:ur)(A,e)},kB=function(A,e){var t=VB(A,e);return t.flags|=4,OB(A,e,t,t),t},RB=function(A,e,t){return e.styles.isPositionedWithZIndex()||e.styles.opacity<1||e.styles.isTransformed()||jB(A)&&t.styles.isTransparent()},NB=function(A){return A.isPositioned()||A.isFloating()},PB=function(A){return A.nodeType===Node.TEXT_NODE},XB=function(A){return A.nodeType===Node.ELEMENT_NODE},JB=function(A){return XB(A)&&void 0!==A.style&&!YB(A)},YB=function(A){return"object"==typeof A.className},WB=function(A){return"LI"===A.tagName},ZB=function(A){return"OL"===A.tagName},_B=function(A){return"INPUT"===A.tagName},qB=function(A){return"svg"===A.tagName},jB=function(A){return"BODY"===A.tagName},zB=function(A){return"CANVAS"===A.tagName},$B=function(A){return"IMG"===A.tagName},An=function(A){return"IFRAME"===A.tagName},en=function(A){return"TEXTAREA"===A.tagName},tn=function(A){return"SELECT"===A.tagName},rn=function(A){return"SLOT"===A.tagName},Bn=(nn.prototype.getCounterValue=function(A){A=this.counters[A];return A&&A.length?A[A.length-1]:1},nn.prototype.getCounterValues=function(A){A=this.counters[A];return A||[]},nn.prototype.pop=function(A){var e=this;A.forEach(function(A){return e.counters[A].pop()})},nn.prototype.parse=function(A){var t=this,e=A.counterIncrement,A=A.counterReset,r=!0;null!==e&&e.forEach(function(A){var e=t.counters[A.counter];e&&0!==A.increment&&(r=!1,e.length||e.push(1),e[Math.max(0,e.length-1)]+=A.increment)});var B=[];return r&&A.forEach(function(A){var e=t.counters[A.counter];B.push(A.counter),(e=e||(t.counters[A.counter]=[])).push(A.reset)}),B},nn);function nn(){this.counters={}}function sn(r,A,e,B,t,n){return r<A||e<r?Fn(r,t,0<n.length):B.integers.reduce(function(A,e,t){for(;e<=r;)r-=e,A+=B.values[t];return A},"")+n}function on(A,e,t,r){for(var B="";t||A--,B=r(A)+B,e<=(A/=e)*e;);return B}function Qn(A,e,t,r,B){var n=t-e+1;return(A<0?"-":"")+(on(Math.abs(A),n,r,function(A){return g(Math.floor(A%n)+e)})+B)}function cn(A,e,t){void 0===t&&(t=". ");var r=e.length;return on(Math.abs(A),r,!1,function(A){return e[Math.floor(A%r)]})+t}function an(A,e,t,r,B,n){if(A<-9999||9999<A)return Fn(A,4,0<B.length);var s=Math.abs(A),o=B;if(0===s)return e[0]+o;for(var i=0;0<s&&i<=4;i++){var Q=s%10;0==Q&&Pt(n,1)&&""!==o?o=e[Q]+o:1<Q||1==Q&&0===i||1==Q&&1===i&&Pt(n,2)||1==Q&&1===i&&Pt(n,4)&&100<A||1==Q&&1<i&&Pt(n,8)?o=e[Q]+(0<i?t[i-1]:"")+o:1==Q&&0<i&&(o=t[i-1]+o),s=Math.floor(s/10)}return(A<0?r:"")+o}var gn,wn={integers:[1e3,900,500,400,100,90,50,40,10,9,5,4,1],values:["M","CM","D","CD","C","XC","L","XL","X","IX","V","IV","I"]},Un={integers:[9e3,8e3,7e3,6e3,5e3,4e3,3e3,2e3,1e3,900,800,700,600,500,400,300,200,100,90,80,70,60,50,40,30,20,10,9,8,7,6,5,4,3,2,1],values:["Ք","Փ","Ւ","Ց","Ր","Տ","Վ","Ս","Ռ","Ջ","Պ","Չ","Ո","Շ","Ն","Յ","Մ","Ճ","Ղ","Ձ","Հ","Կ","Ծ","Խ","Լ","Ի","Ժ","Թ","Ը","Է","Զ","Ե","Դ","Գ","Բ","Ա"]},ln={integers:[1e4,9e3,8e3,7e3,6e3,5e3,4e3,3e3,2e3,1e3,400,300,200,100,90,80,70,60,50,40,30,20,19,18,17,16,15,10,9,8,7,6,5,4,3,2,1],values:["י׳","ט׳","ח׳","ז׳","ו׳","ה׳","ד׳","ג׳","ב׳","א׳","ת","ש","ר","ק","צ","פ","ע","ס","נ","מ","ל","כ","יט","יח","יז","טז","טו","י","ט","ח","ז","ו","ה","ד","ג","ב","א"]},Cn={integers:[1e4,9e3,8e3,7e3,6e3,5e3,4e3,3e3,2e3,1e3,900,800,700,600,500,400,300,200,100,90,80,70,60,50,40,30,20,10,9,8,7,6,5,4,3,2,1],values:["ჵ","ჰ","ჯ","ჴ","ხ","ჭ","წ","ძ","ც","ჩ","შ","ყ","ღ","ქ","ფ","ჳ","ტ","ს","რ","ჟ","პ","ო","ჲ","ნ","მ","ლ","კ","ი","თ","ჱ","ზ","ვ","ე","დ","გ","ბ","ა"]},un="마이너스",Fn=function(A,e,t){var r=t?". ":"",B=t?"、":"",n=t?", ":"",s=t?" ":"";switch(e){case 0:return"•"+s;case 1:return"◦"+s;case 2:return"◾"+s;case 5:var o=Qn(A,48,57,!0,r);return o.length<4?"0"+o:o;case 4:return cn(A,"〇一二三四五六七八九",B);case 6:return sn(A,1,3999,wn,3,r).toLowerCase();case 7:return sn(A,1,3999,wn,3,r);case 8:return Qn(A,945,969,!1,r);case 9:return Qn(A,97,122,!1,r);case 10:return Qn(A,65,90,!1,r);case 11:return Qn(A,1632,1641,!0,r);case 12:case 49:return sn(A,1,9999,Un,3,r);case 35:return sn(A,1,9999,Un,3,r).toLowerCase();case 13:return Qn(A,2534,2543,!0,r);case 14:case 30:return Qn(A,6112,6121,!0,r);case 15:return cn(A,"子丑寅卯辰巳午未申酉戌亥",B);case 16:return cn(A,"甲乙丙丁戊己庚辛壬癸",B);case 17:case 48:return an(A,"零一二三四五六七八九","十百千萬","負",B,14);case 47:return an(A,"零壹貳參肆伍陸柒捌玖","拾佰仟萬","負",B,15);case 42:return an(A,"零一二三四五六七八九","十百千萬","负",B,14);case 41:return an(A,"零壹贰叁肆伍陆柒捌玖","拾佰仟萬","负",B,15);case 26:return an(A,"〇一二三四五六七八九","十百千万","マイナス",B,0);case 25:return an(A,"零壱弐参四伍六七八九","拾百千万","マイナス",B,7);case 31:return an(A,"영일이삼사오육칠팔구","십백천만",un,n,7);case 33:return an(A,"零一二三四五六七八九","十百千萬",un,n,0);case 32:return an(A,"零壹貳參四五六七八九","拾百千",un,n,7);case 18:return Qn(A,2406,2415,!0,r);case 20:return sn(A,1,19999,Cn,3,r);case 21:return Qn(A,2790,2799,!0,r);case 22:return Qn(A,2662,2671,!0,r);case 22:return sn(A,1,10999,ln,3,r);case 23:return cn(A,"あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわゐゑをん");case 24:return cn(A,"いろはにほへとちりぬるをわかよたれそつねならむうゐのおくやまけふこえてあさきゆめみしゑひもせす");case 27:return Qn(A,3302,3311,!0,r);case 28:return cn(A,"アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヰヱヲン",B);case 29:return cn(A,"イロハニホヘトチリヌルヲワカヨタレソツネナラムウヰノオクヤマケフコエテアサキユメミシヱヒモセス",B);case 34:return Qn(A,3792,3801,!0,r);case 37:return Qn(A,6160,6169,!0,r);case 38:return Qn(A,4160,4169,!0,r);case 39:return Qn(A,2918,2927,!0,r);case 40:return Qn(A,1776,1785,!0,r);case 43:return Qn(A,3046,3055,!0,r);case 44:return Qn(A,3174,3183,!0,r);case 45:return Qn(A,3664,3673,!0,r);case 46:return Qn(A,3872,3881,!0,r);default:return Qn(A,48,57,!0,r)}},hn="data-html2canvas-ignore",dn=(fn.prototype.toIFrame=function(A,r){var e=this,B=pn(A,r);if(!B.contentWindow)return Promise.reject("Unable to find iframe window");var t=A.defaultView.pageXOffset,n=A.defaultView.pageYOffset,s=B.contentWindow,o=s.document,A=In(B).then(function(){return a(e,void 0,void 0,function(){var e,t;return H(this,function(A){switch(A.label){case 0:return this.scrolledElements.forEach(bn),s&&(s.scrollTo(r.left,r.top),!/(iPad|iPhone|iPod)/g.test(navigator.userAgent)||s.scrollY===r.top&&s.scrollX===r.left||(this.context.logger.warn("Unable to restore scroll position for cloned document"),this.context.windowBounds=this.context.windowBounds.add(s.scrollX-r.left,s.scrollY-r.top,0,0))),e=this.options.onclone,void 0===(t=this.clonedReferenceElement)?[2,Promise.reject("Error finding the "+this.referenceElement.nodeName+" in the cloned document")]:o.fonts&&o.fonts.ready?[4,o.fonts.ready]:[3,2];case 1:A.sent(),A.label=2;case 2:return/(AppleWebKit)/g.test(navigator.userAgent)?[4,En(o)]:[3,4];case 3:A.sent(),A.label=4;case 4:return"function"==typeof e?[2,Promise.resolve().then(function(){return e(o,t)}).then(function(){return B})]:[2,B]}})})});return o.open(),o.write(mn(document.doctype)+"<html></html>"),Ln(this.referenceElement.ownerDocument,t,n),o.replaceChild(o.adoptNode(this.documentElement),o.documentElement),o.close(),A},fn.prototype.createElementClone=function(A){if(Cr(A,2),zB(A))return this.createCanvasClone(A);if(MB(A))return this.createVideoClone(A);if(SB(A))return this.createStyleClone(A);var e=A.cloneNode(!1);return $B(e)&&($B(A)&&A.currentSrc&&A.currentSrc!==A.src&&(e.src=A.currentSrc,e.srcset=""),"lazy"===e.loading&&(e.loading="eager")),TB(e)?this.createCustomElementClone(e):e},fn.prototype.createCustomElementClone=function(A){var e=document.createElement("html2canvascustomelement");return Kn(A.style,e),e},fn.prototype.createStyleClone=function(A){try{var e=A.sheet;if(e&&e.cssRules){var t=[].slice.call(e.cssRules,0).reduce(function(A,e){return e&&"string"==typeof e.cssText?A+e.cssText:A},""),r=A.cloneNode(!1);return r.textContent=t,r}}catch(A){if(this.context.logger.error("Unable to access cssRules property",A),"SecurityError"!==A.name)throw A}return A.cloneNode(!1)},fn.prototype.createCanvasClone=function(e){var A;if(this.options.inlineImages&&e.ownerDocument){var t=e.ownerDocument.createElement("img");try{return t.src=e.toDataURL(),t}catch(A){this.context.logger.info("Unable to inline canvas contents, canvas is tainted",e)}}t=e.cloneNode(!1);try{t.width=e.width,t.height=e.height;var r,B,n=e.getContext("2d"),s=t.getContext("2d");return s&&(!this.options.allowTaint&&n?s.putImageData(n.getImageData(0,0,e.width,e.height),0,0):(!(r=null!==(A=e.getContext("webgl2"))&&void 0!==A?A:e.getContext("webgl"))||!1===(null==(B=r.getContextAttributes())?void 0:B.preserveDrawingBuffer)&&this.context.logger.warn("Unable to clone WebGL context as it has preserveDrawingBuffer=false",e),s.drawImage(e,0,0))),t}catch(A){this.context.logger.info("Unable to clone canvas as it is tainted",e)}return t},fn.prototype.createVideoClone=function(e){var A=e.ownerDocument.createElement("canvas");A.width=e.offsetWidth,A.height=e.offsetHeight;var t=A.getContext("2d");try{return t&&(t.drawImage(e,0,0,A.width,A.height),this.options.allowTaint||t.getImageData(0,0,A.width,A.height)),A}catch(A){this.context.logger.info("Unable to clone video as it is tainted",e)}A=e.ownerDocument.createElement("canvas");return A.width=e.offsetWidth,A.height=e.offsetHeight,A},fn.prototype.appendChildNode=function(A,e,t){XB(e)&&("SCRIPT"===e.tagName||e.hasAttribute(hn)||"function"==typeof this.options.ignoreElements&&this.options.ignoreElements(e))||this.options.copyStyles&&XB(e)&&SB(e)||A.appendChild(this.cloneNode(e,t))},fn.prototype.cloneChildNodes=function(A,e,t){for(var r,B=this,n=(A.shadowRoot||A).firstChild;n;n=n.nextSibling)XB(n)&&rn(n)&&"function"==typeof n.assignedNodes?(r=n.assignedNodes()).length&&r.forEach(function(A){return B.appendChildNode(e,A,t)}):this.appendChildNode(e,n,t)},fn.prototype.cloneNode=function(A,e){if(PB(A))return document.createTextNode(A.data);if(!A.ownerDocument)return A.cloneNode(!1);var t=A.ownerDocument.defaultView;if(t&&XB(A)&&(JB(A)||YB(A))){var r=this.createElementClone(A);r.style.transitionProperty="none";var B=t.getComputedStyle(A),n=t.getComputedStyle(A,":before"),s=t.getComputedStyle(A,":after");this.referenceElement===A&&JB(r)&&(this.clonedReferenceElement=r),jB(r)&&Mn(r);t=this.counters.parse(new Ur(this.context,B)),n=this.resolvePseudoContent(A,r,n,gn.BEFORE);TB(A)&&(e=!0),MB(A)||this.cloneChildNodes(A,r,e),n&&r.insertBefore(n,r.firstChild);s=this.resolvePseudoContent(A,r,s,gn.AFTER);return s&&r.appendChild(s),this.counters.pop(t),(B&&(this.options.copyStyles||YB(A))&&!An(A)||e)&&Kn(B,r),0===A.scrollTop&&0===A.scrollLeft||this.scrolledElements.push([r,A.scrollLeft,A.scrollTop]),(en(A)||tn(A))&&(en(r)||tn(r))&&(r.value=A.value),r}return A.cloneNode(!1)},fn.prototype.resolvePseudoContent=function(o,A,e,t){var i=this;if(e){var r=e.content,Q=A.ownerDocument;if(Q&&r&&"none"!==r&&"-moz-alt-content"!==r&&"none"!==e.display){this.counters.parse(new Ur(this.context,e));var c=new wr(this.context,e),a=Q.createElement("html2canvaspseudoelement");Kn(e,a),c.content.forEach(function(A){if(0===A.type)a.appendChild(Q.createTextNode(A.value));else if(22===A.type){var e=Q.createElement("img");e.src=A.value,e.style.opacity="1",a.appendChild(e)}else if(18===A.type){var t,r,B,n,s;"attr"===A.name?(e=A.values.filter(_A)).length&&a.appendChild(Q.createTextNode(o.getAttribute(e[0].value)||"")):"counter"===A.name?(B=(r=A.values.filter($A))[0],r=r[1],B&&_A(B)&&(t=i.counters.getCounterValue(B.value),s=r&&_A(r)?pt.parse(i.context,r.value):3,a.appendChild(Q.createTextNode(Fn(t,s,!1))))):"counters"===A.name&&(B=(t=A.values.filter($A))[0],s=t[1],r=t[2],B&&_A(B)&&(B=i.counters.getCounterValues(B.value),n=r&&_A(r)?pt.parse(i.context,r.value):3,s=s&&0===s.type?s.value:"",s=B.map(function(A){return Fn(A,n,!1)}).join(s),a.appendChild(Q.createTextNode(s))))}else if(20===A.type)switch(A.value){case"open-quote":a.appendChild(Q.createTextNode(Xt(c.quotes,i.quoteDepth++,!0)));break;case"close-quote":a.appendChild(Q.createTextNode(Xt(c.quotes,--i.quoteDepth,!1)));break;default:a.appendChild(Q.createTextNode(A.value))}}),a.className=Dn+" "+vn;t=t===gn.BEFORE?" "+Dn:" "+vn;return YB(A)?A.className.baseValue+=t:A.className+=t,a}}},fn.destroy=function(A){return!!A.parentNode&&(A.parentNode.removeChild(A),!0)},fn);function fn(A,e,t){if(this.context=A,this.options=t,this.scrolledElements=[],this.referenceElement=e,this.counters=new Bn,this.quoteDepth=0,!e.ownerDocument)throw new Error("Cloned element does not have an owner document");this.documentElement=this.cloneNode(e.ownerDocument.documentElement,!1)}(he=gn=gn||{})[he.BEFORE=0]="BEFORE",he[he.AFTER=1]="AFTER";function Hn(e){return new Promise(function(A){!e.complete&&e.src?(e.onload=A,e.onerror=A):A()})}var pn=function(A,e){var t=A.createElement("iframe");return t.className="html2canvas-container",t.style.visibility="hidden",t.style.position="fixed",t.style.left="-10000px",t.style.top="0px",t.style.border="0",t.width=e.width.toString(),t.height=e.height.toString(),t.scrolling="no",t.setAttribute(hn,"true"),A.body.appendChild(t),t},En=function(A){return Promise.all([].slice.call(A.images,0).map(Hn))},In=function(B){return new Promise(function(e,A){var t=B.contentWindow;if(!t)return A("No window assigned for iframe");var r=t.document,done=false,n=function(){if(done)return;t.onload=B.onload=null;var A=setInterval(function(){if(done){clearInterval(A);return}if(r.body&&0<r.body.childNodes.length&&("complete"===r.readyState||"interactive"===r.readyState)){done=true;clearInterval(A);e(B)}},50)};t.onload=B.onload=n;setTimeout(n,0);setTimeout(n,250)})},yn=["all","d","content"],Kn=function(A,e){for(var t=A.length-1;0<=t;t--){var r=A.item(t);-1===yn.indexOf(r)&&e.style.setProperty(r,A.getPropertyValue(r))}return e},mn=function(A){var e="";return A&&(e+="<!DOCTYPE ",A.name&&(e+=A.name),A.internalSubset&&(e+=A.internalSubset),A.publicId&&(e+='"'+A.publicId+'"'),A.systemId&&(e+='"'+A.systemId+'"'),e+=">"),e},Ln=function(A,e,t){A&&A.defaultView&&(e!==A.defaultView.pageXOffset||t!==A.defaultView.pageYOffset)&&A.defaultView.scrollTo(e,t)},bn=function(A){var e=A[0],t=A[1],A=A[2];e.scrollLeft=t,e.scrollTop=A},Dn="___html2canvas___pseudoelement_before",vn="___html2canvas___pseudoelement_after",xn='{\n    content: "" !important;\n    display: none !important;\n}',Mn=function(A){Sn(A,"."+Dn+":before"+xn+"\n         ."+vn+":after"+xn)},Sn=function(A,e){var t=A.ownerDocument;t&&((t=t.createElement("style")).textContent=e,A.appendChild(t))},Tn=(Gn.getOrigin=function(A){var e=Gn._link;return e?(e.href=A,e.href=e.href,e.protocol+e.hostname+e.port):"about:blank"},Gn.isSameOrigin=function(A){return Gn.getOrigin(A)===Gn._origin},Gn.setContext=function(A){Gn._link=A.document.createElement("a"),Gn._origin=Gn.getOrigin(A.location.href)},Gn._origin="about:blank",Gn);function Gn(){}var On=(Vn.prototype.addImage=function(A){var e=Promise.resolve();return this.has(A)||(Yn(A)||Pn(A))&&(this._cache[A]=this.loadImage(A)).catch(function(){}),e},Vn.prototype.match=function(A){return this._cache[A]},Vn.prototype.loadImage=function(s){return a(this,void 0,void 0,function(){var e,r,t,B,n=this;return H(this,function(A){switch(A.label){case 0:return(e=Tn.isSameOrigin(s),r=!Xn(s)&&!0===this._options.useCORS&&Xr.SUPPORT_CORS_IMAGES&&!e,t=!Xn(s)&&!e&&!Yn(s)&&"string"==typeof this._options.proxy&&Xr.SUPPORT_CORS_XHR&&!r,e||!1!==this._options.allowTaint||Xn(s)||Yn(s)||t||r)?(B=s,t?[4,this.proxy(B)]:[3,2]):[2];case 1:B=A.sent(),A.label=2;case 2:return this.context.logger.debug("Added image "+s.substring(0,256)),[4,new Promise(function(A,e){var t=new Image;t.onload=function(){return A(t)},t.onerror=e,(Jn(B)||r)&&(t.crossOrigin="anonymous"),t.src=B,!0===t.complete&&setTimeout(function(){return A(t)},500),0<n._options.imageTimeout&&setTimeout(function(){return e("Timed out ("+n._options.imageTimeout+"ms) loading image")},n._options.imageTimeout)})];case 3:return[2,A.sent()]}})})},Vn.prototype.has=function(A){return void 0!==this._cache[A]},Vn.prototype.keys=function(){return Promise.resolve(Object.keys(this._cache))},Vn.prototype.proxy=function(s){var o=this,i=this._options.proxy;if(!i)throw new Error("No proxy defined");var Q=s.substring(0,256);return new Promise(function(e,t){var r=Xr.SUPPORT_RESPONSE_TYPE?"blob":"text",B=new XMLHttpRequest;B.onload=function(){var A;200===B.status?"text"==r?e(B.response):((A=new FileReader).addEventListener("load",function(){return e(A.result)},!1),A.addEventListener("error",function(A){return t(A)},!1),A.readAsDataURL(B.response)):t("Failed to proxy resource "+Q+" with status code "+B.status)},B.onerror=t;var A,n=-1<i.indexOf("?")?"&":"?";B.open("GET",i+n+"url="+encodeURIComponent(s)+"&responseType="+r),"text"!=r&&B instanceof XMLHttpRequest&&(B.responseType=r),o._options.imageTimeout&&(A=o._options.imageTimeout,B.timeout=A,B.ontimeout=function(){return t("Timed out ("+A+"ms) proxying "+Q)}),B.send()})},Vn);function Vn(A,e){this.context=A,this._options=e,this._cache={}}var kn=/^data:image\/svg\+xml/i,Rn=/^data:image\/.*;base64,/i,Nn=/^data:image\/.*/i,Pn=function(A){return Xr.SUPPORT_SVG_DRAWING||!Wn(A)},Xn=function(A){return Nn.test(A)},Jn=function(A){return Rn.test(A)},Yn=function(A){return"blob"===A.substr(0,4)},Wn=function(A){return"svg"===A.substr(-3).toLowerCase()||kn.test(A)},Zn=(_n.prototype.add=function(A,e){return new _n(this.x+A,this.y+e)},_n);function _n(A,e){this.type=0,this.x=A,this.y=e}function qn(A,e,t){return new Zn(A.x+(e.x-A.x)*t,A.y+(e.y-A.y)*t)}var jn=(zn.prototype.subdivide=function(A,e){var t=qn(this.start,this.startControl,A),r=qn(this.startControl,this.endControl,A),B=qn(this.endControl,this.end,A),n=qn(t,r,A),r=qn(r,B,A),A=qn(n,r,A);return e?new zn(this.start,t,n,A):new zn(A,r,B,this.end)},zn.prototype.add=function(A,e){return new zn(this.start.add(A,e),this.startControl.add(A,e),this.endControl.add(A,e),this.end.add(A,e))},zn.prototype.reverse=function(){return new zn(this.end,this.endControl,this.startControl,this.start)},zn);function zn(A,e,t,r){this.type=1,this.start=A,this.startControl=e,this.endControl=t,this.end=r}function $n(A){return 1===A.type}var As,es=function(A){var e=A.styles,t=A.bounds,r=(C=Be(e.borderTopLeftRadius,t.width,t.height))[0],B=C[1],n=(u=Be(e.borderTopRightRadius,t.width,t.height))[0],s=u[1],o=(F=Be(e.borderBottomRightRadius,t.width,t.height))[0],i=F[1],Q=(h=Be(e.borderBottomLeftRadius,t.width,t.height))[0],c=h[1];(d=[]).push((r+n)/t.width),d.push((Q+o)/t.width),d.push((B+c)/t.height),d.push((s+i)/t.height),1<(f=Math.max.apply(Math,d))&&(r/=f,B/=f,n/=f,s/=f,o/=f,i/=f,Q/=f,c/=f);var a=t.width-n,g=t.height-i,w=t.width-o,U=t.height-c,l=e.borderTopWidth,C=e.borderRightWidth,u=e.borderBottomWidth,F=e.borderLeftWidth,h=Ue(e.paddingTop,A.bounds.width),d=Ue(e.paddingRight,A.bounds.width),f=Ue(e.paddingBottom,A.bounds.width),A=Ue(e.paddingLeft,A.bounds.width);this.topLeftBorderDoubleOuterBox=0<r||0<B?ss(t.left+F/3,t.top+l/3,r-F/3,B-l/3,As.TOP_LEFT):new Zn(t.left+F/3,t.top+l/3),this.topRightBorderDoubleOuterBox=0<r||0<B?ss(t.left+a,t.top+l/3,n-C/3,s-l/3,As.TOP_RIGHT):new Zn(t.left+t.width-C/3,t.top+l/3),this.bottomRightBorderDoubleOuterBox=0<o||0<i?ss(t.left+w,t.top+g,o-C/3,i-u/3,As.BOTTOM_RIGHT):new Zn(t.left+t.width-C/3,t.top+t.height-u/3),this.bottomLeftBorderDoubleOuterBox=0<Q||0<c?ss(t.left+F/3,t.top+U,Q-F/3,c-u/3,As.BOTTOM_LEFT):new Zn(t.left+F/3,t.top+t.height-u/3),this.topLeftBorderDoubleInnerBox=0<r||0<B?ss(t.left+2*F/3,t.top+2*l/3,r-2*F/3,B-2*l/3,As.TOP_LEFT):new Zn(t.left+2*F/3,t.top+2*l/3),this.topRightBorderDoubleInnerBox=0<r||0<B?ss(t.left+a,t.top+2*l/3,n-2*C/3,s-2*l/3,As.TOP_RIGHT):new Zn(t.left+t.width-2*C/3,t.top+2*l/3),this.bottomRightBorderDoubleInnerBox=0<o||0<i?ss(t.left+w,t.top+g,o-2*C/3,i-2*u/3,As.BOTTOM_RIGHT):new Zn(t.left+t.width-2*C/3,t.top+t.height-2*u/3),this.bottomLeftBorderDoubleInnerBox=0<Q||0<c?ss(t.left+2*F/3,t.top+U,Q-2*F/3,c-2*u/3,As.BOTTOM_LEFT):new Zn(t.left+2*F/3,t.top+t.height-2*u/3),this.topLeftBorderStroke=0<r||0<B?ss(t.left+F/2,t.top+l/2,r-F/2,B-l/2,As.TOP_LEFT):new Zn(t.left+F/2,t.top+l/2),this.topRightBorderStroke=0<r||0<B?ss(t.left+a,t.top+l/2,n-C/2,s-l/2,As.TOP_RIGHT):new Zn(t.left+t.width-C/2,t.top+l/2),this.bottomRightBorderStroke=0<o||0<i?ss(t.left+w,t.top+g,o-C/2,i-u/2,As.BOTTOM_RIGHT):new Zn(t.left+t.width-C/2,t.top+t.height-u/2),this.bottomLeftBorderStroke=0<Q||0<c?ss(t.left+F/2,t.top+U,Q-F/2,c-u/2,As.BOTTOM_LEFT):new Zn(t.left+F/2,t.top+t.height-u/2),this.topLeftBorderBox=0<r||0<B?ss(t.left,t.top,r,B,As.TOP_LEFT):new Zn(t.left,t.top),this.topRightBorderBox=0<n||0<s?ss(t.left+a,t.top,n,s,As.TOP_RIGHT):new Zn(t.left+t.width,t.top),this.bottomRightBorderBox=0<o||0<i?ss(t.left+w,t.top+g,o,i,As.BOTTOM_RIGHT):new Zn(t.left+t.width,t.top+t.height),this.bottomLeftBorderBox=0<Q||0<c?ss(t.left,t.top+U,Q,c,As.BOTTOM_LEFT):new Zn(t.left,t.top+t.height),this.topLeftPaddingBox=0<r||0<B?ss(t.left+F,t.top+l,Math.max(0,r-F),Math.max(0,B-l),As.TOP_LEFT):new Zn(t.left+F,t.top+l),this.topRightPaddingBox=0<n||0<s?ss(t.left+Math.min(a,t.width-C),t.top+l,a>t.width+C?0:Math.max(0,n-C),Math.max(0,s-l),As.TOP_RIGHT):new Zn(t.left+t.width-C,t.top+l),this.bottomRightPaddingBox=0<o||0<i?ss(t.left+Math.min(w,t.width-F),t.top+Math.min(g,t.height-u),Math.max(0,o-C),Math.max(0,i-u),As.BOTTOM_RIGHT):new Zn(t.left+t.width-C,t.top+t.height-u),this.bottomLeftPaddingBox=0<Q||0<c?ss(t.left+F,t.top+Math.min(U,t.height-u),Math.max(0,Q-F),Math.max(0,c-u),As.BOTTOM_LEFT):new Zn(t.left+F,t.top+t.height-u),this.topLeftContentBox=0<r||0<B?ss(t.left+F+A,t.top+l+h,Math.max(0,r-(F+A)),Math.max(0,B-(l+h)),As.TOP_LEFT):new Zn(t.left+F+A,t.top+l+h),this.topRightContentBox=0<n||0<s?ss(t.left+Math.min(a,t.width+F+A),t.top+l+h,a>t.width+F+A?0:n-F+A,s-(l+h),As.TOP_RIGHT):new Zn(t.left+t.width-(C+d),t.top+l+h),this.bottomRightContentBox=0<o||0<i?ss(t.left+Math.min(w,t.width-(F+A)),t.top+Math.min(g,t.height+l+h),Math.max(0,o-(C+d)),i-(u+f),As.BOTTOM_RIGHT):new Zn(t.left+t.width-(C+d),t.top+t.height-(u+f)),this.bottomLeftContentBox=0<Q||0<c?ss(t.left+F+A,t.top+U,Math.max(0,Q-(F+A)),c-(u+f),As.BOTTOM_LEFT):new Zn(t.left+F+A,t.top+t.height-(u+f))};(he=As=As||{})[he.TOP_LEFT=0]="TOP_LEFT",he[he.TOP_RIGHT=1]="TOP_RIGHT",he[he.BOTTOM_RIGHT=2]="BOTTOM_RIGHT",he[he.BOTTOM_LEFT=3]="BOTTOM_LEFT";function ts(A){return[A.topLeftBorderBox,A.topRightBorderBox,A.bottomRightBorderBox,A.bottomLeftBorderBox]}function rs(A){return[A.topLeftPaddingBox,A.topRightPaddingBox,A.bottomRightPaddingBox,A.bottomLeftPaddingBox]}function Bs(A){return 1===A.type}function ns(A,t){return A.length===t.length&&A.some(function(A,e){return A===t[e]})}var ss=function(A,e,t,r,B){var n=(Math.sqrt(2)-1)/3*4,s=t*n,o=r*n,i=A+t,Q=e+r;switch(B){case As.TOP_LEFT:return new jn(new Zn(A,Q),new Zn(A,Q-o),new Zn(i-s,e),new Zn(i,e));case As.TOP_RIGHT:return new jn(new Zn(A,e),new Zn(A+s,e),new Zn(i,Q-o),new Zn(i,Q));case As.BOTTOM_RIGHT:return new jn(new Zn(i,e),new Zn(i,e+o),new Zn(A+s,Q),new Zn(A,Q));default:As.BOTTOM_LEFT;return new jn(new Zn(i,Q),new Zn(i-s,Q),new Zn(A,e+o),new Zn(A,e))}},os=function(A,e,t){this.offsetX=A,this.offsetY=e,this.matrix=t,this.type=0,this.target=6},is=function(A,e){this.path=A,this.target=e,this.type=1},Qs=function(A){this.opacity=A,this.type=2,this.target=6},cs=function(A){this.element=A,this.inlineLevel=[],this.nonInlineLevel=[],this.negativeZIndex=[],this.zeroOrAutoZIndexOrTransformedOrOpacity=[],this.positiveZIndex=[],this.nonPositionedFloats=[],this.nonPositionedInlineLevel=[]},as=(gs.prototype.getEffects=function(e){for(var A=-1===[2,3].indexOf(this.container.styles.position),t=this.parent,r=this.effects.slice(0);t;){var B,n,s=t.effects.filter(function(A){return!Bs(A)});A||0!==t.container.styles.position||!t.parent?(r.unshift.apply(r,s),A=-1===[2,3].indexOf(t.container.styles.position),0!==t.container.styles.overflowX&&(B=ts(t.curves),n=rs(t.curves),ns(B,n)||r.unshift(new is(n,6)))):r.unshift.apply(r,s),t=t.parent}return r.filter(function(A){return Pt(A.target,e)})},gs);function gs(A,e){var t,r;this.container=A,this.parent=e,this.effects=[],this.curves=new es(this.container),this.container.styles.opacity<1&&this.effects.push(new Qs(this.container.styles.opacity)),null!==this.container.styles.transform&&(e=this.container.bounds.left+this.container.styles.transformOrigin[0].number,t=this.container.bounds.top+this.container.styles.transformOrigin[1].number,r=this.container.styles.transform,this.effects.push(new os(e,t,r))),0!==this.container.styles.overflowX&&(t=ts(this.curves),r=rs(this.curves),ns(t,r)?this.effects.push(new is(t,6)):(this.effects.push(new is(t,2)),this.effects.push(new is(r,4))))}function ws(A,e){switch(e){case 0:return Hs(A.topLeftBorderBox,A.topLeftPaddingBox,A.topRightBorderBox,A.topRightPaddingBox);case 1:return Hs(A.topRightBorderBox,A.topRightPaddingBox,A.bottomRightBorderBox,A.bottomRightPaddingBox);case 2:return Hs(A.bottomRightBorderBox,A.bottomRightPaddingBox,A.bottomLeftBorderBox,A.bottomLeftPaddingBox);default:return Hs(A.bottomLeftBorderBox,A.bottomLeftPaddingBox,A.topLeftBorderBox,A.topLeftPaddingBox)}}function Us(A){var e=A.bounds,A=A.styles;return e.add(A.borderLeftWidth,A.borderTopWidth,-(A.borderRightWidth+A.borderLeftWidth),-(A.borderTopWidth+A.borderBottomWidth))}function ls(A){var e=A.styles,t=A.bounds,r=Ue(e.paddingLeft,t.width),B=Ue(e.paddingRight,t.width),n=Ue(e.paddingTop,t.width),A=Ue(e.paddingBottom,t.width);return t.add(r+e.borderLeftWidth,n+e.borderTopWidth,-(e.borderRightWidth+e.borderLeftWidth+r+B),-(e.borderTopWidth+e.borderBottomWidth+n+A))}function Cs(A,e,t){var r=(B=Es(A.styles.backgroundOrigin,e),n=A,0===B?n.bounds:(2===B?ls:Us)(n)),B=(s=Es(A.styles.backgroundClip,e),o=A,0===s?o.bounds:(2===s?ls:Us)(o)),n=ps(Es(A.styles.backgroundSize,e),t,r),s=n[0],o=n[1],t=Be(Es(A.styles.backgroundPosition,e),r.width-s,r.height-o);return[Is(Es(A.styles.backgroundRepeat,e),t,n,r,B),Math.round(r.left+t[0]),Math.round(r.top+t[1]),s,o]}function us(A){return _A(A)&&A.value===Ve.AUTO}function Fs(A){return"number"==typeof A}var hs=function(Q,c,a,g){Q.container.elements.forEach(function(A){var e=Pt(A.flags,4),t=Pt(A.flags,2),r=new as(A,Q);Pt(A.styles.display,2048)&&g.push(r);var B,n,s,o,i=Pt(A.flags,8)?[]:g;e||t?(B=e||A.styles.isPositioned()?a:c,t=new cs(r),A.styles.isPositioned()||A.styles.opacity<1||A.styles.isTransformed()?(n=A.styles.zIndex.order)<0?(s=0,B.negativeZIndex.some(function(A,e){return n>A.element.container.styles.zIndex.order?(s=e,!1):0<s}),B.negativeZIndex.splice(s,0,t)):0<n?(o=0,B.positiveZIndex.some(function(A,e){return n>=A.element.container.styles.zIndex.order?(o=e+1,!1):0<o}),B.positiveZIndex.splice(o,0,t)):B.zeroOrAutoZIndexOrTransformedOrOpacity.push(t):(A.styles.isFloating()?B.nonPositionedFloats:B.nonPositionedInlineLevel).push(t),hs(r,t,e?t:a,i)):((A.styles.isInlineLevel()?c.inlineLevel:c.nonInlineLevel).push(r),hs(r,c,a,i)),Pt(A.flags,8)&&ds(A,i)})},ds=function(A,e){for(var t=A instanceof UB?A.start:1,r=A instanceof UB&&A.reversed,B=0;B<e.length;B++){var n=e[B];n.container instanceof aB&&"number"==typeof n.container.value&&0!==n.container.value&&(t=n.container.value),n.listValue=Fn(t,n.container.styles.listStyleType,!0),t+=r?-1:1}},fs=function(A,e){var t=[];return $n(A)?t.push(A.subdivide(.5,!1)):t.push(A),$n(e)?t.push(e.subdivide(.5,!0)):t.push(e),t},Hs=function(A,e,t,r){var B=[];return $n(A)?B.push(A.subdivide(.5,!1)):B.push(A),$n(t)?B.push(t.subdivide(.5,!0)):B.push(t),$n(r)?B.push(r.subdivide(.5,!0).reverse()):B.push(r),$n(e)?B.push(e.subdivide(.5,!1).reverse()):B.push(e),B},ps=function(A,e,t){var r=e[0],B=e[1],n=e[2],s=A[0],o=A[1];if(!s)return[0,0];if(te(s)&&o&&te(o))return[Ue(s,t.width),Ue(o,t.height)];var i=Fs(n);if(_A(s)&&(s.value===Ve.CONTAIN||s.value===Ve.COVER))return Fs(n)?t.width/t.height<n!=(s.value===Ve.COVER)?[t.width,t.width/n]:[t.height*n,t.height]:[t.width,t.height];var Q=Fs(r),e=Fs(B),A=Q||e;if(us(s)&&(!o||us(o)))return Q&&e?[r,B]:i||A?A&&i?[Q?r:B*n,e?B:r/n]:[Q?r:t.width,e?B:t.height]:[t.width,t.height];if(i){var c=0,a=0;return te(s)?c=Ue(s,t.width):te(o)&&(a=Ue(o,t.height)),us(s)?c=a*n:o&&!us(o)||(a=c/n),[c,a]}c=null,a=null;if(te(s)?c=Ue(s,t.width):o&&te(o)&&(a=Ue(o,t.height)),null!==(c=null!==(a=null!==c&&(!o||us(o))?Q&&e?c/r*B:t.height:a)&&us(s)?Q&&e?a/B*r:t.width:c)&&null!==a)return[c,a];throw new Error("Unable to calculate background-size for element")},Es=function(A,e){e=A[e];return void 0===e?A[0]:e},Is=function(A,e,t,r,B){var n=e[0],s=e[1],o=t[0],i=t[1];switch(A){case 2:return[new Zn(Math.round(r.left),Math.round(r.top+s)),new Zn(Math.round(r.left+r.width),Math.round(r.top+s)),new Zn(Math.round(r.left+r.width),Math.round(i+r.top+s)),new Zn(Math.round(r.left),Math.round(i+r.top+s))];case 3:return[new Zn(Math.round(r.left+n),Math.round(r.top)),new Zn(Math.round(r.left+n+o),Math.round(r.top)),new Zn(Math.round(r.left+n+o),Math.round(r.height+r.top)),new Zn(Math.round(r.left+n),Math.round(r.height+r.top))];case 1:return[new Zn(Math.round(r.left+n),Math.round(r.top+s)),new Zn(Math.round(r.left+n+o),Math.round(r.top+s)),new Zn(Math.round(r.left+n+o),Math.round(r.top+s+i)),new Zn(Math.round(r.left+n),Math.round(r.top+s+i))];default:return[new Zn(Math.round(B.left),Math.round(B.top)),new Zn(Math.round(B.left+B.width),Math.round(B.top)),new Zn(Math.round(B.left+B.width),Math.round(B.height+B.top)),new Zn(Math.round(B.left),Math.round(B.height+B.top))]}},ys="Hidden Text",Ks=(ms.prototype.parseMetrics=function(A,e){var asc0=0;try{var c0=document.createElement("canvas").getContext("2d");c0.font=e+" "+A;asc0=c0.measureText("Hg").fontBoundingBoxAscent||0}catch(x0){}var t=this._document.createElement("div"),r=this._document.createElement("img"),B=this._document.createElement("span"),n=this._document.body;t.style.visibility="hidden",t.style.lineHeight="normal",t.style.fontFamily=A,t.style.fontSize=e,t.style.margin="0",t.style.padding="0",t.style.whiteSpace="nowrap",n.appendChild(t),r.src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",r.width=1,r.height=1,r.style.margin="0",r.style.padding="0",r.style.verticalAlign="baseline",B.style.fontFamily=A,B.style.fontSize=e,B.style.margin="0",B.style.padding="0",B.appendChild(this._document.createTextNode(ys)),t.appendChild(B),t.appendChild(r);e=r.offsetTop-B.offsetTop+2;t.removeChild(B),t.appendChild(this._document.createTextNode(ys)),t.style.lineHeight="normal",r.style.verticalAlign="super";r=r.offsetTop-t.offsetTop+2;return n.removeChild(t),{baseline:asc0||e,middle:r}},ms.prototype.getMetrics=function(A,e){var t=A+" "+e;return void 0===this._data[t]&&(this._data[t]=this.parseMetrics(A,e)),this._data[t]},ms);function ms(A){this._data={},this._document=A}var Ls,he=function(A,e){this.context=A,this.options=e},bs=(A(Ds,Ls=he),Ds.prototype.applyEffects=function(A){for(var e=this;this._activeEffects.length;)this.popEffect();A.forEach(function(A){return e.applyEffect(A)})},Ds.prototype.applyEffect=function(A){this.ctx.save(),2===A.type&&(this.ctx.globalAlpha=A.opacity),0===A.type&&(this.ctx.translate(A.offsetX,A.offsetY),this.ctx.transform(A.matrix[0],A.matrix[1],A.matrix[2],A.matrix[3],A.matrix[4],A.matrix[5]),this.ctx.translate(-A.offsetX,-A.offsetY)),Bs(A)&&(this.path(A.path),this.ctx.clip()),this._activeEffects.push(A)},Ds.prototype.popEffect=function(){this._activeEffects.pop(),this.ctx.restore()},Ds.prototype.renderStack=function(e){return a(this,void 0,void 0,function(){return H(this,function(A){switch(A.label){case 0:return e.element.container.styles.isVisible()?[4,this.renderStackContent(e)]:[3,2];case 1:A.sent(),A.label=2;case 2:return[2]}})})},Ds.prototype.renderNode=function(e){return a(this,void 0,void 0,function(){return H(this,function(A){switch(A.label){case 0:return Pt(e.container.flags,16),e.container.styles.isVisible()?[4,this.renderNodeBackgroundAndBorders(e)]:[3,3];case 1:return A.sent(),[4,this.renderNodeContent(e)];case 2:A.sent(),A.label=3;case 3:return[2]}})})},Ds.prototype.renderTextWithLetterSpacing=function(t,A,r){var B=this;0===A?this.ctx.fillText(t.text,t.bounds.left,t.bounds.top+r):Zr(t.text).reduce(function(A,e){return B.ctx.fillText(e,A,t.bounds.top+r),A+B.ctx.measureText(e).width},t.bounds.left)},Ds.prototype.createFontStyle=function(A){var e=A.fontVariant.filter(function(A){return"normal"===A||"small-caps"===A}).join(""),t=Gs(A.fontFamily).join(", "),r=WA(A.fontSize)?""+A.fontSize.number+A.fontSize.unit:A.fontSize.number+"px";return[[A.fontStyle,e,A.fontWeight,r,t].join(" "),t,r]},Ds.prototype.renderTextNode=function(i,Q){return a(this,void 0,void 0,function(){var e,t,r,B,n,s,o=this;return H(this,function(A){return r=this.createFontStyle(Q),e=r[0],t=r[1],r=r[2],this.ctx.font=e,this.ctx.direction=1===Q.direction?"rtl":"ltr",this.ctx.textAlign="left",this.ctx.textBaseline="alphabetic",r=this.fontMetrics.getMetrics(t,r),B=r.baseline,n=r.middle,s=Q.paintOrder,i.textBounds.forEach(function(t){s.forEach(function(A){switch(A){case 0:o.ctx.fillStyle=ie(Q.color),o.renderTextWithLetterSpacing(t,Q.letterSpacing,B);var e=Q.textShadow;e.length&&t.text.trim().length&&(e.slice(0).reverse().forEach(function(A){o.ctx.shadowColor=ie(A.color),o.ctx.shadowOffsetX=A.offsetX.number*o.options.scale,o.ctx.shadowOffsetY=A.offsetY.number*o.options.scale,o.ctx.shadowBlur=A.blur.number,o.renderTextWithLetterSpacing(t,Q.letterSpacing,B)}),o.ctx.shadowColor="",o.ctx.shadowOffsetX=0,o.ctx.shadowOffsetY=0,o.ctx.shadowBlur=0),Q.textDecorationLine.length&&(o.ctx.fillStyle=ie(Q.textDecorationColor||Q.color),Q.textDecorationLine.forEach(function(A){switch(A){case 1:o.ctx.fillRect(t.bounds.left,Math.round(t.bounds.top+B),t.bounds.width,1);break;case 2:o.ctx.fillRect(t.bounds.left,Math.round(t.bounds.top),t.bounds.width,1);break;case 3:o.ctx.fillRect(t.bounds.left,Math.ceil(t.bounds.top+n),t.bounds.width,1)}}));break;case 1:Q.webkitTextStrokeWidth&&t.text.trim().length&&(o.ctx.strokeStyle=ie(Q.webkitTextStrokeColor),o.ctx.lineWidth=Q.webkitTextStrokeWidth,o.ctx.lineJoin=window.chrome?"miter":"round",o.ctx.strokeText(t.text,t.bounds.left,t.bounds.top+B)),o.ctx.strokeStyle="",o.ctx.lineWidth=0,o.ctx.lineJoin="miter"}})}),[2]})})},Ds.prototype.renderReplacedElement=function(A,e,t){var r;t&&0<A.intrinsicWidth&&0<A.intrinsicHeight&&(r=ls(A),e=rs(e),this.path(e),this.ctx.save(),this.ctx.clip(),this.ctx.drawImage(t,0,0,A.intrinsicWidth,A.intrinsicHeight,r.left,r.top,r.width,r.height),this.ctx.restore())},Ds.prototype.renderNodeContent=function(w){return a(this,void 0,void 0,function(){var e,t,r,B,n,s,o,i,Q,c,a,g;return H(this,function(A){switch(A.label){case 0:this.applyEffects(w.getEffects(4)),e=w.container,t=w.curves,r=e.styles,B=0,n=e.textNodes,A.label=1;case 1:return B<n.length?(s=n[B],[4,this.renderTextNode(s,r)]):[3,4];case 2:A.sent(),A.label=3;case 3:return B++,[3,1];case 4:if(!(e instanceof tB))return[3,8];A.label=5;case 5:return A.trys.push([5,7,,8]),[4,this.context.cache.match(e.src)];case 6:return Q=A.sent(),this.renderReplacedElement(e,t,Q),[3,8];case 7:return A.sent(),this.context.logger.error("Error loading image "+e.src),[3,8];case 8:if(e instanceof nB&&this.renderReplacedElement(e,t,e.canvas),!(e instanceof iB))return[3,12];A.label=9;case 9:return A.trys.push([9,11,,12]),[4,this.context.cache.match(e.svg)];case 10:return Q=A.sent(),this.renderReplacedElement(e,t,Q),[3,12];case 11:return A.sent(),this.context.logger.error("Error loading svg "+e.svg.substring(0,255)),[3,12];case 12:return e instanceof vB&&e.tree?[4,new Ds(this.context,{scale:this.options.scale,backgroundColor:e.backgroundColor,x:0,y:0,width:e.width,height:e.height}).render(e.tree)]:[3,14];case 13:s=A.sent(),e.width&&e.height&&this.ctx.drawImage(s,0,0,e.width,e.height,e.bounds.left,e.bounds.top,e.bounds.width,e.bounds.height),A.label=14;case 14:if(e instanceof pB&&(i=Math.min(e.bounds.width,e.bounds.height),e.type===hB?e.checked&&(this.ctx.save(),this.path([new Zn(e.bounds.left+.39363*i,e.bounds.top+.79*i),new Zn(e.bounds.left+.16*i,e.bounds.top+.5549*i),new Zn(e.bounds.left+.27347*i,e.bounds.top+.44071*i),new Zn(e.bounds.left+.39694*i,e.bounds.top+.5649*i),new Zn(e.bounds.left+.72983*i,e.bounds.top+.23*i),new Zn(e.bounds.left+.84*i,e.bounds.top+.34085*i),new Zn(e.bounds.left+.39363*i,e.bounds.top+.79*i)]),this.ctx.fillStyle=ie(HB),this.ctx.fill(),this.ctx.restore()):e.type===dB&&e.checked&&(this.ctx.save(),this.ctx.beginPath(),this.ctx.arc(e.bounds.left+i/2,e.bounds.top+i/2,i/4,0,2*Math.PI,!0),this.ctx.fillStyle=ie(HB),this.ctx.fill(),this.ctx.restore())),xs(e)&&e.value.length){switch(c=this.createFontStyle(r),a=c[0],i=c[1],c=this.fontMetrics.getMetrics(a,i).baseline,this.ctx.font=a,this.ctx.fillStyle=ie(r.color),this.ctx.textBaseline="alphabetic",this.ctx.textAlign=Ss(e.styles.textAlign),g=ls(e),o=0,e.styles.textAlign){case 1:o+=g.width/2;break;case 2:o+=g.width}i=g.add(o,0,0,-g.height/2+1),this.ctx.save(),this.path([new Zn(g.left,g.top),new Zn(g.left+g.width,g.top),new Zn(g.left+g.width,g.top+g.height),new Zn(g.left,g.top+g.height)]),this.ctx.clip(),this.renderTextWithLetterSpacing(new Jr(e.value,i),r.letterSpacing,c),this.ctx.restore(),this.ctx.textBaseline="alphabetic",this.ctx.textAlign="left"}if(!Pt(e.styles.display,2048))return[3,20];if(null===e.styles.listStyleImage)return[3,19];if(0!==(c=e.styles.listStyleImage).type)return[3,18];Q=void 0,c=c.url,A.label=15;case 15:return A.trys.push([15,17,,18]),[4,this.context.cache.match(c)];case 16:return Q=A.sent(),this.ctx.drawImage(Q,e.bounds.left-(Q.width+10),e.bounds.top),[3,18];case 17:return A.sent(),this.context.logger.error("Error loading list-style-image "+c),[3,18];case 18:return[3,20];case 19:w.listValue&&-1!==e.styles.listStyleType&&(a=this.createFontStyle(r)[0],this.ctx.font=a,this.ctx.fillStyle=ie(r.color),this.ctx.textBaseline="middle",this.ctx.textAlign="right",g=new d(e.bounds.left,e.bounds.top+Ue(e.styles.paddingTop,e.bounds.width),e.bounds.width,Ye(r.lineHeight,r.fontSize.number)/2+1),this.renderTextWithLetterSpacing(new Jr(w.listValue,g),r.letterSpacing,Ye(r.lineHeight,r.fontSize.number)/2+2),this.ctx.textBaseline="bottom",this.ctx.textAlign="left"),A.label=20;case 20:return[2]}})})},Ds.prototype.renderStackContent=function(C){return a(this,void 0,void 0,function(){var e,t,r,B,n,s,o,i,Q,c,a,g,w,U,l;return H(this,function(A){switch(A.label){case 0:return Pt(C.element.container.flags,16),[4,this.renderNodeBackgroundAndBorders(C.element)];case 1:A.sent(),e=0,t=C.negativeZIndex,A.label=2;case 2:return e<t.length?(l=t[e],[4,this.renderStack(l)]):[3,5];case 3:A.sent(),A.label=4;case 4:return e++,[3,2];case 5:return[4,this.renderNodeContent(C.element)];case 6:A.sent(),r=0,B=C.nonInlineLevel,A.label=7;case 7:return r<B.length?(l=B[r],[4,this.renderNode(l)]):[3,10];case 8:A.sent(),A.label=9;case 9:return r++,[3,7];case 10:n=0,s=C.nonPositionedFloats,A.label=11;case 11:return n<s.length?(l=s[n],[4,this.renderStack(l)]):[3,14];case 12:A.sent(),A.label=13;case 13:return n++,[3,11];case 14:o=0,i=C.nonPositionedInlineLevel,A.label=15;case 15:return o<i.length?(l=i[o],[4,this.renderStack(l)]):[3,18];case 16:A.sent(),A.label=17;case 17:return o++,[3,15];case 18:Q=0,c=C.inlineLevel,A.label=19;case 19:return Q<c.length?(l=c[Q],[4,this.renderNode(l)]):[3,22];case 20:A.sent(),A.label=21;case 21:return Q++,[3,19];case 22:a=0,g=C.zeroOrAutoZIndexOrTransformedOrOpacity,A.label=23;case 23:return a<g.length?(l=g[a],[4,this.renderStack(l)]):[3,26];case 24:A.sent(),A.label=25;case 25:return a++,[3,23];case 26:w=0,U=C.positiveZIndex,A.label=27;case 27:return w<U.length?(l=U[w],[4,this.renderStack(l)]):[3,30];case 28:A.sent(),A.label=29;case 29:return w++,[3,27];case 30:return[2]}})})},Ds.prototype.mask=function(A){this.ctx.beginPath(),this.ctx.moveTo(0,0),this.ctx.lineTo(this.canvas.width,0),this.ctx.lineTo(this.canvas.width,this.canvas.height),this.ctx.lineTo(0,this.canvas.height),this.ctx.lineTo(0,0),this.formatPath(A.slice(0).reverse()),this.ctx.closePath()},Ds.prototype.path=function(A){this.ctx.beginPath(),this.formatPath(A),this.ctx.closePath()},Ds.prototype.formatPath=function(A){var r=this;A.forEach(function(A,e){var t=$n(A)?A.start:A;0===e?r.ctx.moveTo(t.x,t.y):r.ctx.lineTo(t.x,t.y),$n(A)&&r.ctx.bezierCurveTo(A.startControl.x,A.startControl.y,A.endControl.x,A.endControl.y,A.end.x,A.end.y)})},Ds.prototype.renderRepeat=function(A,e,t,r){this.path(A),this.ctx.fillStyle=e,this.ctx.translate(t,r),this.ctx.fill(),this.ctx.translate(-t,-r)},Ds.prototype.resizeImage=function(A,e,t){if(A.width===e&&A.height===t)return A;var r=(null!==(r=this.canvas.ownerDocument)&&void 0!==r?r:document).createElement("canvas");return r.width=Math.max(1,e),r.height=Math.max(1,t),r.getContext("2d").drawImage(A,0,0,A.width,A.height,0,0,e,t),r},Ds.prototype.renderBackgroundImage=function(f){return a(this,void 0,void 0,function(){var h,e,d,t,r,B;return H(this,function(A){switch(A.label){case 0:h=f.styles.backgroundImage.length-1,e=function(e){var t,r,B,n,s,o,i,Q,c,a,g,w,U,l,C,u,F;return H(this,function(A){switch(A.label){case 0:if(0!==e.type)return[3,5];t=void 0,r=e.url,A.label=1;case 1:return A.trys.push([1,3,,4]),[4,d.context.cache.match(r)];case 2:return t=A.sent(),[3,4];case 3:return A.sent(),d.context.logger.error("Error loading background-image "+r),[3,4];case 4:return t&&(B=Cs(f,h,[t.width,t.height,t.width/t.height]),o=B[0],g=B[1],w=B[2],c=B[3],a=B[4],s=d.ctx.createPattern(d.resizeImage(t,c,a),"repeat"),d.renderRepeat(o,s,g,w)),[3,6];case 5:1===e.type?(F=Cs(f,h,[null,null,null]),o=F[0],g=F[1],w=F[2],c=F[3],a=F[4],C=Ee(e.angle,c,a),l=C[0],B=C[1],i=C[2],u=C[3],Q=C[4],(F=document.createElement("canvas")).width=c,F.height=a,C=F.getContext("2d"),n=C.createLinearGradient(B,u,i,Q),pe(e.stops,l).forEach(function(A){return n.addColorStop(A.stop,ie(A.color))}),C.fillStyle=n,C.fillRect(0,0,c,a),0<c&&0<a&&(s=d.ctx.createPattern(F,"repeat"),d.renderRepeat(o,s,g,w))):2===e.type&&(u=Cs(f,h,[null,null,null]),o=u[0],i=u[1],Q=u[2],c=u[3],a=u[4],l=0===e.position.length?[ge]:e.position,g=Ue(l[0],c),w=Ue(l[l.length-1],a),C=function(A,e,t,r,B){var n,s,o,i,Q=0,c=0;switch(A.size){case 0:0===A.shape?Q=c=Math.min(Math.abs(e),Math.abs(e-r),Math.abs(t),Math.abs(t-B)):1===A.shape&&(Q=Math.min(Math.abs(e),Math.abs(e-r)),c=Math.min(Math.abs(t),Math.abs(t-B)));break;case 2:0===A.shape?Q=c=Math.min(Ie(e,t),Ie(e,t-B),Ie(e-r,t),Ie(e-r,t-B)):1===A.shape&&(n=Math.min(Math.abs(t),Math.abs(t-B))/Math.min(Math.abs(e),Math.abs(e-r)),o=(s=ye(r,B,e,t,!0))[0],i=s[1],c=n*(Q=Ie(o-e,(i-t)/n)));break;case 1:0===A.shape?Q=c=Math.max(Math.abs(e),Math.abs(e-r),Math.abs(t),Math.abs(t-B)):1===A.shape&&(Q=Math.max(Math.abs(e),Math.abs(e-r)),c=Math.max(Math.abs(t),Math.abs(t-B)));break;case 3:0===A.shape?Q=c=Math.max(Ie(e,t),Ie(e,t-B),Ie(e-r,t),Ie(e-r,t-B)):1===A.shape&&(n=Math.max(Math.abs(t),Math.abs(t-B))/Math.max(Math.abs(e),Math.abs(e-r)),o=(s=ye(r,B,e,t,!1))[0],i=s[1],c=n*(Q=Ie(o-e,(i-t)/n)))}return Array.isArray(A.size)&&(Q=Ue(A.size[0],r),c=2===A.size.length?Ue(A.size[1],B):Q),[Q,c]}(e,g,w,c,a),F=C[0],u=C[1],0<F&&0<u&&(U=d.ctx.createRadialGradient(i+g,Q+w,0,i+g,Q+w,F),pe(e.stops,2*F).forEach(function(A){return U.addColorStop(A.stop,ie(A.color))}),d.path(o),d.ctx.fillStyle=U,F!==u?(l=f.bounds.left+.5*f.bounds.width,C=f.bounds.top+.5*f.bounds.height,F=1/(u=u/F),d.ctx.save(),d.ctx.translate(l,C),d.ctx.transform(1,0,0,u,0,0),d.ctx.translate(-l,-C),d.ctx.fillRect(i,F*(Q-C)+C,c,a*F),d.ctx.restore()):d.ctx.fill())),A.label=6;case 6:return h--,[2]}})},d=this,t=0,r=f.styles.backgroundImage.slice(0).reverse(),A.label=1;case 1:return t<r.length?(B=r[t],[5,e(B)]):[3,4];case 2:A.sent(),A.label=3;case 3:return t++,[3,1];case 4:return[2]}})})},Ds.prototype.renderSolidBorder=function(e,t,r){return a(this,void 0,void 0,function(){return H(this,function(A){return this.path(ws(r,t)),this.ctx.fillStyle=ie(e),this.ctx.fill(),[2]})})},Ds.prototype.renderDoubleBorder=function(t,r,B,n){return a(this,void 0,void 0,function(){var e;return H(this,function(A){switch(A.label){case 0:return r<3?[4,this.renderSolidBorder(t,B,n)]:[3,2];case 1:return A.sent(),[2];case 2:return e=function(A,e){switch(e){case 0:return Hs(A.topLeftBorderBox,A.topLeftBorderDoubleOuterBox,A.topRightBorderBox,A.topRightBorderDoubleOuterBox);case 1:return Hs(A.topRightBorderBox,A.topRightBorderDoubleOuterBox,A.bottomRightBorderBox,A.bottomRightBorderDoubleOuterBox);case 2:return Hs(A.bottomRightBorderBox,A.bottomRightBorderDoubleOuterBox,A.bottomLeftBorderBox,A.bottomLeftBorderDoubleOuterBox);default:return Hs(A.bottomLeftBorderBox,A.bottomLeftBorderDoubleOuterBox,A.topLeftBorderBox,A.topLeftBorderDoubleOuterBox)}}(n,B),this.path(e),this.ctx.fillStyle=ie(t),this.ctx.fill(),e=function(A,e){switch(e){case 0:return Hs(A.topLeftBorderDoubleInnerBox,A.topLeftPaddingBox,A.topRightBorderDoubleInnerBox,A.topRightPaddingBox);case 1:return Hs(A.topRightBorderDoubleInnerBox,A.topRightPaddingBox,A.bottomRightBorderDoubleInnerBox,A.bottomRightPaddingBox);case 2:return Hs(A.bottomRightBorderDoubleInnerBox,A.bottomRightPaddingBox,A.bottomLeftBorderDoubleInnerBox,A.bottomLeftPaddingBox);default:return Hs(A.bottomLeftBorderDoubleInnerBox,A.bottomLeftPaddingBox,A.topLeftBorderDoubleInnerBox,A.topLeftPaddingBox)}}(n,B),this.path(e),this.ctx.fill(),[2]}})})},Ds.prototype.renderNodeBackgroundAndBorders=function(c){return a(this,void 0,void 0,function(){var e,t,r,B,n,s,o,i,Q=this;return H(this,function(A){switch(A.label){case 0:return(this.applyEffects(c.getEffects(2)),e=c.container.styles,t=!oe(e.backgroundColor)||e.backgroundImage.length,r=[{style:e.borderTopStyle,color:e.borderTopColor,width:e.borderTopWidth},{style:e.borderRightStyle,color:e.borderRightColor,width:e.borderRightWidth},{style:e.borderBottomStyle,color:e.borderBottomColor,width:e.borderBottomWidth},{style:e.borderLeftStyle,color:e.borderLeftColor,width:e.borderLeftWidth}],B=Ms(Es(e.backgroundClip,0),c.curves),t||e.boxShadow.length)?(this.ctx.save(),this.path(B),this.ctx.clip(),oe(e.backgroundColor)||(this.ctx.fillStyle=ie(e.backgroundColor),this.ctx.fill()),[4,this.renderBackgroundImage(c.container)]):[3,2];case 1:A.sent(),this.ctx.restore(),e.boxShadow.slice(0).reverse().forEach(function(A){Q.ctx.save();var t,r,B,n,e=ts(c.curves),s=A.inset?0:1e4,o=(t=-s+(A.inset?1:-1)*A.spread.number,r=(A.inset?1:-1)*A.spread.number,B=A.spread.number*(A.inset?-2:2),n=A.spread.number*(A.inset?-2:2),e.map(function(A,e){switch(e){case 0:return A.add(t,r);case 1:return A.add(t+B,r);case 2:return A.add(t+B,r+n);case 3:return A.add(t,r+n)}return A}));A.inset?(Q.path(e),Q.ctx.clip(),Q.mask(o)):(Q.mask(e),Q.ctx.clip(),Q.path(o)),Q.ctx.shadowOffsetX=A.offsetX.number+s,Q.ctx.shadowOffsetY=A.offsetY.number,Q.ctx.shadowColor=ie(A.color),Q.ctx.shadowBlur=A.blur.number,Q.ctx.fillStyle=A.inset?ie(A.color):"rgba(0,0,0,1)",Q.ctx.fill(),Q.ctx.restore()}),A.label=2;case 2:s=n=0,o=r,A.label=3;case 3:return s<o.length?0!==(i=o[s]).style&&!oe(i.color)&&0<i.width?2!==i.style?[3,5]:[4,this.renderDashedDottedBorder(i.color,i.width,n,c.curves,2)]:[3,11]:[3,13];case 4:return A.sent(),[3,11];case 5:return 3!==i.style?[3,7]:[4,this.renderDashedDottedBorder(i.color,i.width,n,c.curves,3)];case 6:return A.sent(),[3,11];case 7:return 4!==i.style?[3,9]:[4,this.renderDoubleBorder(i.color,i.width,n,c.curves)];case 8:return A.sent(),[3,11];case 9:return[4,this.renderSolidBorder(i.color,n,c.curves)];case 10:A.sent(),A.label=11;case 11:n++,A.label=12;case 12:return s++,[3,3];case 13:return[2]}})})},Ds.prototype.renderDashedDottedBorder=function(g,w,U,l,C){return a(this,void 0,void 0,function(){var e,t,r,B,n,s,o,i,Q,c,a;return H(this,function(A){return this.ctx.save(),Q=function(A,e){switch(e){case 0:return fs(A.topLeftBorderStroke,A.topRightBorderStroke);case 1:return fs(A.topRightBorderStroke,A.bottomRightBorderStroke);case 2:return fs(A.bottomRightBorderStroke,A.bottomLeftBorderStroke);default:return fs(A.bottomLeftBorderStroke,A.topLeftBorderStroke)}}(l,U),e=ws(l,U),2===C&&(this.path(e),this.ctx.clip()),s=$n(e[0])?(t=e[0].start.x,e[0].start.y):(t=e[0].x,e[0].y),o=$n(e[1])?(r=e[1].end.x,e[1].end.y):(r=e[1].x,e[1].y),B=0===U||2===U?Math.abs(t-r):Math.abs(s-o),this.ctx.beginPath(),3===C?this.formatPath(Q):this.formatPath(e.slice(0,2)),n=w<3?3*w:2*w,s=w<3?2*w:w,3===C&&(s=n=w),o=!0,B<=2*n?o=!1:B<=2*n+s?(n*=i=B/(2*n+s),s*=i):(Q=Math.floor((B+s)/(n+s)),i=(B-Q*n)/(Q-1),s=(Q=(B-(Q+1)*n)/Q)<=0||Math.abs(s-i)<Math.abs(s-Q)?i:Q),o&&(3===C?this.ctx.setLineDash([0,n+s]):this.ctx.setLineDash([n,s])),3===C?(this.ctx.lineCap="round",this.ctx.lineWidth=w):this.ctx.lineWidth=2*w+1.1,this.ctx.strokeStyle=ie(g),this.ctx.stroke(),this.ctx.setLineDash([]),2===C&&($n(e[0])&&(c=e[3],a=e[0],this.ctx.beginPath(),this.formatPath([new Zn(c.end.x,c.end.y),new Zn(a.start.x,a.start.y)]),this.ctx.stroke()),$n(e[1])&&(c=e[1],a=e[2],this.ctx.beginPath(),this.formatPath([new Zn(c.end.x,c.end.y),new Zn(a.start.x,a.start.y)]),this.ctx.stroke())),this.ctx.restore(),[2]})})},Ds.prototype.render=function(B){return a(this,void 0,void 0,function(){return H(this,function(A){switch(A.label){case 0:return this.options.backgroundColor&&(this.ctx.fillStyle=ie(this.options.backgroundColor),this.ctx.fillRect(this.options.x,this.options.y,this.options.width,this.options.height)),t=new as(e=B,null),r=new cs(t),hs(t,r,r,e=[]),ds(t.container,e),[4,this.renderStack(r)];case 1:return A.sent(),this.applyEffects([]),[2,this.canvas]}var e,t,r})})},Ds);function Ds(A,e){A=Ls.call(this,A,e)||this;return A._activeEffects=[],A.canvas=e.canvas||document.createElement("canvas"),A.ctx=A.canvas.getContext("2d"),e.canvas||(A.canvas.width=Math.floor(e.width*e.scale),A.canvas.height=Math.floor(e.height*e.scale),A.canvas.style.width=e.width+"px",A.canvas.style.height=e.height+"px"),A.fontMetrics=new Ks(document),A.ctx.scale(A.options.scale,A.options.scale),A.ctx.translate(-e.x,-e.y),A.ctx.textBaseline="bottom",A._activeEffects=[],A.context.logger.debug("Canvas renderer initialized ("+e.width+"x"+e.height+") with scale "+e.scale),A}var vs,xs=function(A){return A instanceof LB||(A instanceof yB||A instanceof pB&&A.type!==dB&&A.type!==hB)},Ms=function(A,e){switch(A){case 0:return ts(e);case 2:return[e.topLeftContentBox,e.topRightContentBox,e.bottomRightContentBox,e.bottomLeftContentBox];default:return rs(e)}},Ss=function(A){switch(A){case 1:return"center";case 2:return"right";default:return"left"}},Ts=["-apple-system","system-ui"],Gs=function(A){return/iPhone OS 15_(0|1)/.test(window.navigator.userAgent)?A.filter(function(A){return-1===Ts.indexOf(A)}):A},Os=(A(Vs,vs=he),Vs.prototype.render=function(t){return a(this,void 0,void 0,function(){var e;return H(this,function(A){switch(A.label){case 0:return e=Nr(this.options.width*this.options.scale,this.options.height*this.options.scale,this.options.scale,this.options.scale,t),[4,ks(e)];case 1:return e=A.sent(),this.options.backgroundColor&&(this.ctx.fillStyle=ie(this.options.backgroundColor),this.ctx.fillRect(0,0,this.options.width*this.options.scale,this.options.height*this.options.scale)),this.ctx.drawImage(e,-this.options.x*this.options.scale,-this.options.y*this.options.scale),[2,this.canvas]}})})},Vs);function Vs(A,e){A=vs.call(this,A,e)||this;return A.canvas=e.canvas||document.createElement("canvas"),A.ctx=A.canvas.getContext("2d"),A.options=e,A.canvas.width=Math.floor(e.width*e.scale),A.canvas.height=Math.floor(e.height*e.scale),A.canvas.style.width=e.width+"px",A.canvas.style.height=e.height+"px",A.ctx.scale(A.options.scale,A.options.scale),A.ctx.translate(-e.x,-e.y),A.context.logger.debug("EXPERIMENTAL ForeignObject renderer initialized ("+e.width+"x"+e.height+" at "+e.x+","+e.y+") with scale "+e.scale),A}var ks=function(r){return new Promise(function(A,e){var t=new Image;t.onload=function(){A(t)},t.onerror=e,t.src="data:image/svg+xml;charset=utf-8,"+encodeURIComponent((new XMLSerializer).serializeToString(r))})},Rs=(Ns.prototype.debug=function(){for(var A=[],e=0;e<arguments.length;e++)A[e]=arguments[e];this.enabled&&("undefined"!=typeof window&&window.console&&"function"==typeof console.debug?console.debug.apply(console,t([this.id,this.getTime()+"ms"],A)):this.info.apply(this,A))},Ns.prototype.getTime=function(){return Date.now()-this.start},Ns.prototype.info=function(){for(var A=[],e=0;e<arguments.length;e++)A[e]=arguments[e];this.enabled&&"undefined"!=typeof window&&window.console&&"function"==typeof console.info&&console.info.apply(console,t([this.id,this.getTime()+"ms"],A))},Ns.prototype.warn=function(){for(var A=[],e=0;e<arguments.length;e++)A[e]=arguments[e];this.enabled&&("undefined"!=typeof window&&window.console&&"function"==typeof console.warn?console.warn.apply(console,t([this.id,this.getTime()+"ms"],A)):this.info.apply(this,A))},Ns.prototype.error=function(){for(var A=[],e=0;e<arguments.length;e++)A[e]=arguments[e];this.enabled&&("undefined"!=typeof window&&window.console&&"function"==typeof console.error?console.error.apply(console,t([this.id,this.getTime()+"ms"],A)):this.info.apply(this,A))},Ns.instances={},Ns);function Ns(A){var e=A.id,A=A.enabled;this.id=e,this.enabled=A,this.start=Date.now()}var Ps=(Xs.instanceCount=1,Xs);function Xs(A,e){this.windowBounds=e,this.instanceName="#"+Xs.instanceCount++,this.logger=new Rs({id:this.instanceName,enabled:A.logging}),this.cache=null!==(e=A.cache)&&void 0!==e?e:new On(this,A)}"undefined"!=typeof window&&Tn.setContext(window);var Js=function(u,F){return a(void 0,void 0,void 0,function(){var e,t,r,B,n,s,o,i,Q,c,a,g,w,U,l,C;return H(this,function(A){switch(A.label){case 0:if(!u||"object"!=typeof u)return[2,Promise.reject("Invalid element provided as first argument")];if(!(e=u.ownerDocument))throw new Error("Element is not attached to a Document");if(!(t=e.defaultView))throw new Error("Document is not attached to a Window");return w={allowTaint:null!==(U=F.allowTaint)&&void 0!==U&&U,imageTimeout:null!==(c=F.imageTimeout)&&void 0!==c?c:15e3,proxy:F.proxy,useCORS:null!==(a=F.useCORS)&&void 0!==a&&a},U=h({logging:null===(g=F.logging)||void 0===g||g,cache:F.cache},w),c={windowWidth:null!==(c=F.windowWidth)&&void 0!==c?c:t.innerWidth,windowHeight:null!==(a=F.windowHeight)&&void 0!==a?a:t.innerHeight,scrollX:null!==(g=F.scrollX)&&void 0!==g?g:t.pageXOffset,scrollY:null!==(w=F.scrollY)&&void 0!==w?w:t.pageYOffset},a=new d(c.scrollX,c.scrollY,c.windowWidth,c.windowHeight),g=new Ps(U,a),c=null!==(w=F.foreignObjectRendering)&&void 0!==w&&w,w={allowTaint:null!==(U=F.allowTaint)&&void 0!==U&&U,onclone:F.onclone,ignoreElements:F.ignoreElements,inlineImages:c,copyStyles:c},g.logger.debug("Starting document clone with size "+a.width+"x"+a.height+" scrolled to "+-a.left+","+-a.top),U=new dn(g,u,w),(w=U.clonedReferenceElement)?[4,U.toIFrame(e,a)]:[2,Promise.reject("Unable to find element in cloned iframe")];case 1:return(r=A.sent(),l=jB(w)||"HTML"===w.tagName?function(A){var e=A.body,t=A.documentElement;if(!e||!t)throw new Error("Unable to get document size");A=Math.max(Math.max(e.scrollWidth,t.scrollWidth),Math.max(e.offsetWidth,t.offsetWidth),Math.max(e.clientWidth,t.clientWidth)),t=Math.max(Math.max(e.scrollHeight,t.scrollHeight),Math.max(e.offsetHeight,t.offsetHeight),Math.max(e.clientHeight,t.clientHeight));return new d(0,0,A,t)}(w.ownerDocument):f(g,w),B=l.width,n=l.height,s=l.left,o=l.top,i=Ys(g,w,F.backgroundColor),l={canvas:F.canvas,backgroundColor:i,scale:null!==(l=null!==(l=F.scale)&&void 0!==l?l:t.devicePixelRatio)&&void 0!==l?l:1,x:(null!==(l=F.x)&&void 0!==l?l:0)+s,y:(null!==(l=F.y)&&void 0!==l?l:0)+o,width:null!==(l=F.width)&&void 0!==l?l:Math.ceil(B),height:null!==(l=F.height)&&void 0!==l?l:Math.ceil(n)},c)?(g.logger.debug("Document cloned, using foreign object rendering"),[4,new Os(g,l).render(w)]):[3,3];case 2:return Q=A.sent(),[3,5];case 3:return g.logger.debug("Document cloned, element located at "+s+","+o+" with size "+B+"x"+n+" using computed rendering"),g.logger.debug("Starting DOM parsing"),C=kB(g,w),i===C.styles.backgroundColor&&(C.styles.backgroundColor=Le.TRANSPARENT),g.logger.debug("Starting renderer for element at "+l.x+","+l.y+" with size "+l.width+"x"+l.height),[4,new bs(g,l).render(C)];case 4:Q=A.sent(),A.label=5;case 5:return null!==(C=F.removeContainer)&&void 0!==C&&!C||dn.destroy(r)||g.logger.error("Cannot detach cloned iframe as it is not in the DOM anymore"),g.logger.debug("Finished rendering"),[2,Q]}})})},Ys=function(A,e,t){var r=e.ownerDocument,B=r.documentElement?fe(A,getComputedStyle(r.documentElement).backgroundColor):Le.TRANSPARENT,n=r.body?fe(A,getComputedStyle(r.body).backgroundColor):Le.TRANSPARENT,t="string"==typeof t?fe(A,t):null===t?Le.TRANSPARENT:4294967295;return e===r.documentElement?oe(B)?oe(n)?t:n:B:t};return function(A,e){return Js(A,e=void 0===e?{}:e)}});
})();
