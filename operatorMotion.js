(() => {
  'use strict';
  const reduce=matchMedia('(prefers-reduced-motion: reduce)');
  const animate=window.anime?.animate;
  function resumeVisibleMotion(){if(!document.hidden&&window.anime?.engine?.paused)window.anime.engine.resume();}
  document.addEventListener("visibilitychange",resumeVisibleMotion);window.addEventListener("focus",resumeVisibleMotion);
  const jobs=new Map();
  function run(el,from,to,render,done,duration=190,ease='out(3)'){
    const old=jobs.get(el);if(old){jobs.delete(el);old.anim?.cancel();}
    if(reduce.matches||document.hidden||!animate||!el.isConnected){render(to);done?.();return;}
    resumeVisibleMotion();render(from);const value={n:from};const job={finish:()=>{render(to);done?.();}};
    jobs.set(el,job);
    job.anim=animate(value,{n:to,duration,ease,onUpdate:()=>{if(jobs.get(el)===job)render(value.n)},onComplete:()=>{if(jobs.get(el)===job){jobs.delete(el);job.finish();}}});
  }
  const surfaces=new WeakMap();
  function show(el,open){
    let s=surfaces.get(el);
    if(!s){s={value:el.hidden?0:1,open:!el.hidden};surfaces.set(el,s);}
    if(s.open===open)return;
    s.open=open;
    if(open)el.hidden=false;
    el.inert=!open;el.setAttribute('aria-hidden',String(!open));
    const start=s.value;
    run(el,start,open?1:0,v=>{s.value=v;el.style.opacity=String(Math.max(0,Math.min(1,v)));el.style.translate=16*(1-v)+'px '+35*(1-v)+'px';el.style.scale=String(.78+.22*v);el.style.rotate=-2.6*(1-v)+'deg';},()=>{el.hidden=!s.open;el.style.opacity='';el.style.translate='';el.style.scale='';el.style.rotate='';},Math.max(80,(open?550:250)*Math.abs((open?1:0)-start)),open?window.anime.spring({duration:550,bounce:.16}):'in(3)');
  }
  function enter(el){
    if(reduce.matches||document.hidden||!animate)return;
    const old=jobs.get(el);
    if(!el.getClientRects().length||window.sceneInterfaceMotion?.owns(el))return;const from=old?Number(getComputedStyle(el).opacity):0;
    run(el,from,1,v=>{el.style.opacity=String(Math.max(0,Math.min(1,v)));el.style.translate=28*(1-v)+'px '+12*(1-v)+'px';el.style.scale=String(.93+.07*v);el.style.rotate=1.4*(1-v)+'deg';},()=>{el.style.opacity='';el.style.translate='';el.style.scale='';el.style.rotate='';},520,window.anime.spring({duration:520,bounce:.19}));
  }
    const signatures=new WeakMap();
  function exitGhost(el){
    if(reduce.matches||document.hidden||!el.isConnected||!el.getClientRects().length)return;
    const r=el.getBoundingClientRect();if(!r.width||!r.height)return;
    const ghost=el.cloneNode(true);ghost.removeAttribute('id');ghost.querySelectorAll('[id]').forEach(n=>n.removeAttribute('id'));
    ghost.inert=true;ghost.setAttribute('aria-hidden','true');ghost.classList.add('motion-exit-ghost');
    Object.assign(ghost.style,{position:'fixed',left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px',margin:'0',boxSizing:'border-box',zIndex:'1000',pointerEvents:'none'});
    document.body.append(ghost);
    run(ghost,1,0,v=>{ghost.style.opacity=String(v);ghost.style.scale=String(.77+.23*v);ghost.style.translate=115*(1-v)+'px '+(-9*(1-v))+'px';ghost.style.rotate=5*(1-v)+'deg';},()=>ghost.remove(),315,'in(4)');
  }
  function syncList(list,desired){
    const existing=new Map([...list.children].map(el=>[el.dataset.id,el]));
    const next=desired.map(el=>{
      const old=existing.get(el.dataset.id),signature=el.outerHTML;
      if(old===el)return old;
      if(old&&signatures.get(old)===signature)return old;
      signatures.set(el,signature);
      if(old){
        const focus=[...old.querySelectorAll('button,input,select,a')].indexOf(document.activeElement);
        old.replaceWith(el);
        if(focus>=0)el.querySelectorAll('button,input,select,a')[focus]?.focus({preventScroll:true});
      }
      return el;
    });
    const keep=new Set(next);
    for(const el of [...list.children])if(!keep.has(el)){exitGhost(el);el.remove();}
    for(const n of [...list.childNodes])if(n.nodeType===3)n.remove();
    let cursor=list.firstElementChild;
    for(const el of next){if(el!==cursor)list.insertBefore(el,cursor);cursor=el.nextElementSibling;}
  }

  const dialogExit=new WeakMap();
  function clearDialogExit(el){
    const restore=dialogExit.get(el);if(!restore)return;
    dialogExit.delete(el);const job=jobs.get(el);if(job){jobs.delete(el);job.anim?.cancel();}restore();
  }
  function openDialog(el){clearDialogExit(el);if(!el.open)el.showModal();}
  function closeDialog(el,value){
    if(!el.open)return;
    const r=el.getBoundingClientRect(),display=getComputedStyle(el).display,oldStyle=el.getAttribute('style');
    const opacity=Number(getComputedStyle(el).opacity)||1;
    const job=jobs.get(el);if(job){jobs.delete(el);job.anim?.cancel();}
    if(value===undefined)el.close();else el.close(value);
    if(reduce.matches||document.hidden||!animate||!r.width||!r.height){el.style.opacity='';return;}
    const restore=()=>{el.classList.remove('motion-dialog-exit');el.inert=false;el.removeAttribute('aria-hidden');if(oldStyle===null)el.removeAttribute('style');else el.setAttribute('style',oldStyle);el.style.opacity='';el.style.translate='';};
    dialogExit.set(el,restore);
    el.classList.add('motion-dialog-exit');el.inert=true;el.setAttribute('aria-hidden','true');
    Object.assign(el.style,{display,position:'fixed',inset:'auto',left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px',margin:'0',boxSizing:'border-box',zIndex:'1100',pointerEvents:'none'});
    run(el,opacity,0,v=>{el.style.opacity=String(v);el.style.translate='0 '+((1-v)*6)+'px';},()=>{dialogExit.delete(el);restore();},Math.max(70,150*opacity));
  }

  document.addEventListener('cancel',e=>{if(e.target.tagName==='DIALOG'&&!e.defaultPrevented){e.preventDefault();closeDialog(e.target,'cancel');}},true);
  document.addEventListener('submit',e=>{const el=e.target.closest('dialog');if(el&&e.target.method==='dialog'&&!e.defaultPrevented){e.preventDefault();closeDialog(el,e.submitter?.value||'cancel');}});

  window.streamMotion={show,enter,syncList,closeDialog,openDialog,resumeVisibleMotion};
  function heightMotion(el,from,to,done){
    const old=jobs.get(el);if(old){jobs.delete(el);old.anim?.cancel();}
    el.style.height=from+'px';
    const job={finish:done};
    if(reduce.matches||!el.animate){done();return;}
    jobs.set(el,job);
    job.anim=el.animate([{height:from+'px'},{height:to+'px'}],{duration:220,easing:'cubic-bezier(.2,.8,.2,1)',fill:'forwards'});
    job.anim.finished.then(()=>{if(jobs.get(el)===job){jobs.delete(el);job.anim.cancel();done();}}).catch(()=>{});
  }
  const detailIntent=new WeakMap();
  document.addEventListener('click',event=>{
    const summary=event.target.closest('summary');
    if(!summary||summary.parentElement.tagName!=='DETAILS'||event.defaultPrevented)return;
    const el=summary.parentElement;
    if(reduce.matches||document.hidden||!animate)return;
    event.preventDefault();
    const open=!(detailIntent.get(el)??el.open);
    detailIntent.set(el,open);
    el.dispatchEvent(new CustomEvent('motion-intent',{detail:open}));
    const from=el.getBoundingClientRect().height;const prev=jobs.get(el);if(prev){jobs.delete(el);prev.anim?.cancel();}
    el.style.height='';el.open=open;
    const to=el.getBoundingClientRect().height;
    el.open=true;el.style.height=from+'px';el.style.overflow='hidden';el.style.boxSizing='border-box';
    summary.setAttribute('aria-expanded',String(open));
    for(const child of el.children)if(child!==summary)child.inert=!open;
    heightMotion(el,from,to,()=>{el.open=open;el.style.height='';el.style.overflow='';el.style.boxSizing='';for(const child of el.children)if(child!==summary)child.inert=false;detailIntent.delete(el);});
  });
  const seenLists=new WeakMap();
  const listSelector='#scene-list,#layer-list,#instance-list,#destination-cards,#live-target-statuses,#restream-chat-list,.restream-connection-list,#video-input-list,#audio-input-list';
  function updateList(list){
    const old=seenLists.get(list)||new Set(),next=new Set();
    for(const child of list.children){
      const key=child.dataset.motionKey||child.dataset.id||child.dataset.sceneId||child.dataset.layerId||child.querySelector('strong,.live-target-name')?.textContent||child.textContent;
      if(child.dataset.motionReturning==='true')delete child.dataset.motionReturning;else if(!next.has(key)&&!old.has(key)&&old.size)enter(child);
      next.add(key);
    }
    seenLists.set(list,next);
  }
  const observer=new MutationObserver(records=>{
    const changed=new Set();
    for(const m of records)if(m.type==='childList'&&m.target.matches?.(listSelector))changed.add(m.target);
    for(const list of changed)updateList(list);
    for(const m of records){
      if(m.type==='attributes'&&m.target.tagName==='DIALOG'&&m.target.open){clearDialogExit(m.target);enter(m.target);}
    }
    for(const [el,job] of jobs)if(!el.isConnected){job.anim?.cancel();jobs.delete(el);}
  });
  observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['open']});
  reduce.addEventListener('change',()=>{if(reduce.matches)for(const [el,job] of jobs){job.anim?.cancel();jobs.delete(el);job.finish();}});
  window.addEventListener('pagehide',()=>{observer.disconnect();for(const job of jobs.values())job.anim?.cancel();jobs.clear();});
})();
