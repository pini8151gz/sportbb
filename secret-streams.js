/* ספורט BB — כפתור סודי על לוגו השידור */
(function(){
  const STREAM_BY_KEY={
    sport1:'https://1nextbet7.tv/kanal-izle/yes-1',
    sport2:'https://1nextbet7.tv/kanal-izle/yes-2',
    sport3:'https://1nextbet7.tv/kanal-izle/yes-3',
    sport4:'https://1nextbet7.tv/kanal-izle/yes-4',
    sport5:'https://1nextbet7.tv/kanal-izle/yes-5',
    sport5live:'https://1nextbet7.tv/kanal-izle/yes-5-live',
    sport5plus:'https://1nextbet7.tv/kanal-izle/yes-5-plus',
    sport5gold:'https://1nextbet7.tv/kanal-izle/yes-5-gold',
    sport5stars:'https://1nextbet7.tv/kanal-izle/yes-5-stars',
    sport5max:'https://1nextbet7.tv/kanal-izle/sport-5-max',
    one:'https://1nextbet7.tv/kanal-izle/One-1',
    one2:'https://1nextbet7.tv/kanal-izle/One-2'
  };
  function norm(name){
    return String(name||'').toLowerCase()
      .replace(/[״"'׳`]/g,'')
      .replace(/[־–—_-]+/g,' ')
      .replace(/\s+/g,' ')
      .trim();
  }
  function keyOf(el){
    const img=el.querySelector && el.querySelector('[data-key]');
    const key=el.getAttribute('data-tv')||el.getAttribute('data-key')||(img&&img.getAttribute('data-key'))||'';
    if(key && STREAM_BY_KEY[key]) return key;
    const n=norm(el.getAttribute('data-n')||el.getAttribute('title')||el.getAttribute('alt')||el.textContent);
    if(/(?:one|וואן)\s*2|one-2|one2/.test(n)) return 'one2';
    if(/(?:ערוץ\s*)?(?:one|וואן)|one-1|one1/.test(n)) return 'one';
    if(/5\s*max|sport-5-max|מקס/.test(n)) return 'sport5max';
    if(/5\s*live|yes-5-live|לייב/.test(n)) return 'sport5live';
    if(/5\s*plus|yes-5-plus|פלוס/.test(n)) return 'sport5plus';
    if(/5\s*gold|yes-5-gold|גולד/.test(n)) return 'sport5gold';
    if(/5\s*stars|yes-5-stars|סטארס/.test(n)) return 'sport5stars';
    const yes=n.match(/yes\s*([1-5])/);
    if(yes) return 'sport'+yes[1];
    const num=n.match(/(?:ספורט|sport)\s*([1-5])/);
    if(num) return 'sport'+num[1];
    if(/ערוץ\s*הספורט|sport5|ספורט5/.test(n)) return 'sport5';
    return key||null;
  }
  function openFrom(el){
    if(el.getAttribute('data-stream')) return el.getAttribute('data-stream');
    const k=keyOf(el);
    return (k && STREAM_BY_KEY[k]) || '';
  }
  const style=document.createElement('style');
  style.textContent='.tv-item,.tv-logo,.tv-chip{cursor:pointer}';
  document.documentElement.appendChild(style);
  document.addEventListener('click',function(e){
    const el=e.target.closest('.tv-item,.tv-logo,.tv-chip,[data-stream],[data-tv],[data-key]');
    if(!el) return;
    const box=el.closest('.tv-item,.tv-chip,[data-stream]')||el;
    const url=openFrom(box);
    if(!url) return;
    e.preventDefault();
    e.stopPropagation();
    window.open(url,'_blank','noopener,noreferrer');
  },true);
})();
