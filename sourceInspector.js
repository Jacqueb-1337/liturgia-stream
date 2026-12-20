(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else {root.SourceInspector=api;root.sourceInspector=api.mount(document.getElementById('layer-properties'));}})(globalThis,()=>{
 const clamp=(v,a,b)=>Math.max(a,Math.min(b,v)),magnet=36;
 function bounds(vw,vh){const m=Math.min(8,vw/4,vh/4);return {m,w:Math.max(1,vw-2*m),h:Math.max(1,vh-2*m)};}
 function fit(r,vw,vh){const b=bounds(vw,vh),w=clamp(r.w,Math.min(290,b.w),b.w),h=clamp(r.h,Math.min(44,b.h),b.h);return {x:clamp(r.x,b.m,vw-b.m-w),y:clamp(r.y,b.m,vh-b.m-h),w,h};}
 function rubber(d){return Math.sign(d)*24*Math.abs(d)/(48+Math.abs(d));}
 function drag(r,x,y,vw,vh){const f=fit({...r,x,y},vw,vh);return {...f,x:f.x+rubber(x-f.x),y:f.y+rubber(y-f.y)};}
 function dock(r,vw,vh,vx=0,vy=0){const f=fit(r,vw,vh),b=bounds(vw,vh),px=r.x+clamp(vx*.10,-140,140),py=r.y+clamp(vy*.10,-140,140);if(px<=b.m+magnet)f.x=b.m;else if(px>=vw-b.m-f.w-magnet)f.x=vw-b.m-f.w;if(py<=b.m+magnet)f.y=b.m;else if(py>=vh-b.m-f.h-magnet)f.y=vh-b.m-f.h;return f;}
 function resize(r,edge,dx,dy,vw,vh){const b=bounds(vw,vh),mw=Math.min(290,b.w),mh=Math.min(180,b.h);let l=r.x,t=r.y,rr=r.x+r.w,bb=r.y+r.h;if(edge.includes('w'))l=clamp(l+dx,b.m,rr-mw);if(edge.includes('e'))rr=clamp(rr+dx,l+mw,vw-b.m);if(edge.includes('n'))t=clamp(t+dy,b.m,bb-mh);if(edge.includes('s'))bb=clamp(bb+dy,t+mh,vh-b.m);return fit({x:l,y:t,w:rr-l,h:bb-t},vw,vh);}
 function mount(properties,{id='source-inspector'}={}){
  const doc=properties.ownerDocument,win=doc.defaultView,reduced=win.matchMedia('(prefers-reduced-motion: reduce)'),CIRCLE=44,MARGIN=10,GAP=8;
  const home=doc.createElement('div');home.className='inspector-properties-home';home.hidden=true;home.append(properties);doc.body.append(home);
  const panels=new Map();let active=null,lastViewport=[win.innerWidth,win.innerHeight];
  const fitCurrent=r=>fit(r,win.innerWidth,win.innerHeight);
  const defaultRect=()=>fitCurrent({x:win.innerWidth-440,y:80,w:420,h:Math.min(630,win.innerHeight-96)});
  const circleRect=pos=>({x:pos.x,y:pos.y,w:CIRCLE,h:CIRCLE});
  const overlaps=(a,b)=>a.x<b.x+b.w+GAP&&a.x+a.w+GAP>b.x&&a.y<b.y+b.h+GAP&&a.y+a.h+GAP>b.y;
  function button(icon,label,className){const b=doc.createElement('button');b.type='button';b.className='button secondary'+(className?' '+className:'');b.title=label;b.setAttribute('aria-label',label);b.innerHTML='<i aria-hidden="true" class="fa-solid '+icon+'"></i>';return b;}
  function applyView(record,v){Object.assign(record.shell.style,{left:v.x+'px',top:v.y+'px',width:v.w+'px',height:v.h+'px'});}
  function cancelTween(record){if(record.frame){win.cancelAnimationFrame(record.frame);record.frame=0;}record._view=null;}
  function tween(record,from,to,done){
   cancelTween(record);
   if(reduced.matches){applyView(record,to);done?.();return;}
   const t0=win.performance.now(),dur=220;
   const step=now=>{const t=Math.min(1,(now-t0)/dur),e=t*t*(3-2*t);record._view={x:from.x+(to.x-from.x)*e,y:from.y+(to.y-from.y)*e,w:from.w+(to.w-from.w)*e,h:from.h+(to.h-from.h)*e};applyView(record,record._view);if(t<1)record.frame=win.requestAnimationFrame(step);else{record.frame=0;record._view=null;applyView(record,to);done?.();}};
   record.frame=win.requestAnimationFrame(step);
  }
  function containsPoint(pos,rect){return pos.x<rect.x+rect.w&&pos.x+pos.w>rect.x&&pos.y<rect.y+rect.h&&pos.y+pos.h>rect.y;}
  function freeCircleSpot(record,avoid){
   const W=win.innerWidth,H=win.innerHeight,minX=MARGIN,maxX=Math.max(MARGIN,W-MARGIN-CIRCLE),minY=MARGIN,maxY=Math.max(MARGIN,H-MARGIN-CIRCLE);
   const blockers=[...panels.values()].filter(r=>r!==record&&(r.minimized||r.minimizedPending)&&r.miniPos).map(r=>circleRect(r.miniPos));
   if(avoid)blockers.push(avoid);
   const preferred=record.miniPos||{x:record.rect.x,y:record.rect.y},px=clamp(preferred.x,minX,maxX),py=clamp(preferred.y,minY,maxY);
   const fits=(x,y)=>{const q=circleRect({x,y});return !blockers.some(b=>overlaps(q,b));};
   if(fits(px,py))return {x:px,y:py};
   const step=CIRCLE+GAP;
   for(let ring=1;ring<=40;ring++){
    const candidates=[];
    for(let dx=-ring;dx<=ring;dx++)for(let dy=-ring;dy<=ring;dy++)if(Math.max(Math.abs(dx),Math.abs(dy))===ring)candidates.push({x:px+dx*step,y:py+dy*step});
    candidates.sort((a,b)=>((a.x-px)*(a.x-px)+(a.y-py)*(a.y-py))-((b.x-px)*(b.x-px)+(b.y-py)*(b.y-py)));
    for(const c of candidates){const x=clamp(c.x,minX,maxX),y=clamp(c.y,minY,maxY);if(fits(x,y))return {x,y};}
   }
   for(let y=minY;y<=maxY;y+=step)for(let x=minX;x<=maxX;x+=step)if(fits(x,y))return {x,y};
   return {x:px,y:py};
  }
  function relocateOverlaps(rect,ignore){
   for(const r of panels.values()){
    if(r===ignore||!r.minimized||!r.miniPos)continue;
    if(containsPoint(circleRect(r.miniPos),{x:rect.x-GAP,y:rect.y-GAP,w:rect.w+GAP*2,h:rect.h+GAP*2})){
     r.miniPos=freeCircleSpot(r,rect);applyView(r,circleRect(r.miniPos));
    }
   }
  }
  function updateLabels(record){
   const name=record.name||'Source properties';
   record.title.textContent=name;
   record.shell.setAttribute('aria-label',name+' properties');
   record.badge.setAttribute('aria-label','Expand '+name+' properties');
   record.badge.title='Expand '+name+' properties';
  }
  function moveProperties(record){if(record.kind!=='visual')return;if(properties.parentNode!==record.body)record.body.append(properties);properties.hidden=false;}
  function parkProperties(){home.hidden=true;if(properties.parentNode!==home)home.append(properties);properties.hidden=true;}
  function setActive(record){
   for(const r of panels.values()){
    if(r.shell.id===id)r.shell.removeAttribute('id');
    if(r.audio&&r.audio.id)r.audio.removeAttribute('id');
   }
   active=record||null;
   if(active){
    active.shell.id=id;
    if(active.kind==='audio'&&active.audio)active.audio.id=id==='source-inspector'?'audio-source-properties':id+'-content';
   }
  }
  function isActive(record){return active===record&&!!record&&!record.minimized&&!record.closed;}
  function gestureStart(record,e,edge,target){
   if(e.button!==0||record.gesture||record.minimized||record.minimizedPending)return;
   cancelTween(record);const base=fitCurrent(record.rect);record.rect=base;applyView(record,base);
   record.gesture={id:e.pointerId,edge,start:edge?{...base}:{...base},x:e.clientX,y:e.clientY,lastX:e.clientX,lastY:e.clientY,lastT:e.timeStamp,vx:0,vy:0};
   target.setPointerCapture?.(e.pointerId);e.preventDefault();
  }
  function gestureMove(record,e){
   const g=record.gesture;if(!g||g.id!==e.pointerId)return;const dx=e.clientX-g.x,dy=e.clientY-g.y,dt=Math.max(1,e.timeStamp-g.lastT);g.vx=.55*g.vx+.45*(e.clientX-g.lastX)*1000/dt;g.vy=.55*g.vy+.45*(e.clientY-g.lastY)*1000/dt;g.lastX=e.clientX;g.lastY=e.clientY;g.lastT=e.timeStamp;
   const next=g.edge?resize(g.start,g.edge,dx,dy,win.innerWidth,win.innerHeight):drag(g.start,g.start.x+dx,g.start.y+dy,win.innerWidth,win.innerHeight);record.rect=next;applyView(record,next);
  }
  function gestureEnd(record,e){
   const g=record.gesture;if(!g||(e&&g.id!==e.pointerId))return;record.gesture=null;
   const flick=e?.type==='pointerup'&&e.timeStamp-g.lastT<100,current=record.rect,target=fitCurrent(g.edge?current:dock(current,win.innerWidth,win.innerHeight,flick?g.vx:0,flick?g.vy:0));record.rect=target;tween(record,current,target);
  }
  function bindExpanded(record,header,handle,edge){
   const target=handle||header;
   target.addEventListener('pointerdown',e=>{if(edge||!e.target.closest('button'))gestureStart(record,e,edge,target);});
   target.addEventListener('pointermove',e=>gestureMove(record,e));
   for(const type of ['pointerup','pointercancel','lostpointercapture'])target.addEventListener(type,e=>{if(!edge&&type!=='pointerup'&&type!=='pointercancel'&&type!=='lostpointercapture')return;gestureEnd(record,e);});
  }
  function bindBadge(record){
   const badge=record.badge;
   badge.addEventListener('pointerdown',e=>{
    if(e.button!==0||!record.minimized)return;cancelTween(record);
    record.circleGesture={id:e.pointerId,x:e.clientX,y:e.clientY,ox:record.miniPos.x,oy:record.miniPos.y,moved:false};badge.setPointerCapture?.(e.pointerId);e.preventDefault();
   });
   badge.addEventListener('pointermove',e=>{
    const g=record.circleGesture;if(!g||g.id!==e.pointerId)return;const dx=e.clientX-g.x,dy=e.clientY-g.y;if(!g.moved&&Math.hypot(dx,dy)<6)return;g.moved=true;
    record.miniPos={x:clamp(g.ox+dx,MARGIN,Math.max(MARGIN,win.innerWidth-MARGIN-CIRCLE)),y:clamp(g.oy+dy,MARGIN,Math.max(MARGIN,win.innerHeight-MARGIN-CIRCLE))};applyView(record,circleRect(record.miniPos));
   });
   const finish=e=>{const g=record.circleGesture;if(!g||g.id!==e.pointerId)return;record.circleGesture=null;if(badge.hasPointerCapture?.(e.pointerId))badge.releasePointerCapture(e.pointerId);if(!g.moved&&e.type==='pointerup')expandRecord(record);};
   badge.addEventListener('pointerup',finish);badge.addEventListener('pointercancel',finish);badge.addEventListener('lostpointercapture',e=>{if(record.circleGesture?.id===e.pointerId)finish(e);});
   badge.addEventListener('click',e=>{if(e.detail===0)expandRecord(record);});
  }
  function createPanel({kind,sceneId,sourceId,name,resolve,restore,render}){
   const key=kind+':'+sceneId+':'+sourceId,shell=doc.createElement('section');shell.className='source-inspector';shell.hidden=true;shell.dataset.inspectorKey=key;shell.dataset.kind=kind;shell.dataset.sourceId=sourceId;shell.dataset.sceneId=sceneId;shell.setAttribute('role','region');
   const header=doc.createElement('header');header.className='inspector-header';const title=doc.createElement('strong');
   const min=button('fa-minus','Minimize properties','inspector-minimize'),close=button('fa-check','Done','inspector-close');header.append(title,min,close);
   const body=doc.createElement('div');body.className='inspector-content editor-panel';
   const badge=doc.createElement('button');badge.type='button';badge.className='inspector-badge';badge.innerHTML='<i class="fa-solid fa-info" aria-hidden="true"></i>';
   shell.append(header,body,badge);
   const record={key,kind,sceneId,sourceId,name,title,shell,header,body,badge,resolve,restore,render,audio:null,rect:defaultRect(),miniPos:null,minimized:false,minimizedPending:false,_view:null,frame:0,gesture:null,circleGesture:null,closed:false};
   if(kind==='audio'){record.audio=doc.createElement('div');record.audio.className='audio-source-properties';body.append(record.audio);}
   updateLabels(record);panels.set(key,record);doc.body.append(shell);
   const minStop=e=>e.stopPropagation();
   min.addEventListener('pointerdown',minStop);close.addEventListener('pointerdown',minStop);
   min.onclick=()=>minimizeRecord(record,{animate:true});close.onclick=()=>closePanel(record);
   bindExpanded(record,header,header,null);
   for(const edge of ['n','s','e','w','nw','ne','sw','se']){const h=doc.createElement('div');h.className='inspector-resize inspector-'+edge;h.setAttribute('aria-hidden','true');shell.append(h);bindExpanded(record,header,h,edge);}
   bindBadge(record);return record;
  }
  function finalizeMinimized(record){
   record.minimized=true;record.minimizedPending=false;record.shell.classList.remove('collapsing','expanded');record.shell.classList.add('minimized');applyView(record,circleRect(record.miniPos));
  }
  function minimizeRecord(record,{animate=true,avoid=null}={}){
   if(!record||record.closed||record.minimized||record.minimizedPending)return;
   if(record.gesture){record.gesture=null;}
   if(active===record)setActive(null);
   if(record.kind==='visual')parkProperties();
   const from=record._view?{...record._view}:{...record.rect},spot=freeCircleSpot(record,avoid);record.miniPos=spot;
   record.minimizedPending=true;record.shell.classList.remove('expanded');record.shell.classList.add('collapsing');
   if(animate&&!reduced.matches)tween(record,from,circleRect(spot),()=>finalizeMinimized(record));else finalizeMinimized(record);
  }
  function openAnimation(record,resolve){
   if(reduced.matches||!resolve)return;const anchor=resolve();if(!anchor||!anchor.getBoundingClientRect)return;
   const a=anchor.getBoundingClientRect(),r=record.rect;if(a.width<1||a.height<1)return;
   const cx=r.x+r.w/2,cy=r.y+r.h/2,ax=a.x+a.width/2,ay=a.y+a.height/2,sx=Math.max(.08,a.width/r.w),sy=Math.max(.08,a.height/r.h);
   record.shell.animate([{opacity:0,transform:'translate('+(ax-cx)+'px,'+(ay-cy)+'px) scale('+sx+','+sy+')'},{opacity:1,transform:'none'}],{duration:260,easing:'cubic-bezier(.2,.8,.2,1)'}).finished.catch(()=>{});
  }
  function expandRecord(record){
   if(!record||record.closed)return;
   const target=fitCurrent(record.rect),wasMinimized=!!record.miniPos;
   if(active&&active!==record&&!active.minimized&&!active.minimizedPending)minimizeRecord(active,{animate:true,avoid:target});
   relocateOverlaps(target,record);
   cancelTween(record);record.shell.classList.remove('minimized','collapsing');record.minimized=false;record.minimizedPending=false;record.rect=target;record.shell.hidden=false;
   setActive(record);
   if(record.kind==='visual'){
    if(wasMinimized&&record.restore){const ok=record.restore();if(ok===false){closePanel(record);return;}}
    moveProperties(record);
   }else if(record.audio){
    if(record.audio.parentNode!==record.body)record.body.append(record.audio);
    record.audio.replaceChildren();record.render?.(record.audio);
   }
   if(wasMinimized){const from=circleRect(record.miniPos);applyView(record,from);tween(record,from,target);}
   else{applyView(record,target);record.shell.classList.add('expanded');openAnimation(record,record.resolve);}
  }
  function closePanel(record){
   if(!record||record.closed)return;record.closed=true;cancelTween(record);
   if(record.shell.id===id)record.shell.removeAttribute('id');
   if(record.audio&&record.audio.id)record.audio.removeAttribute('id');
   if(active===record)setActive(null);
   if(record.kind==='visual'&&properties.parentNode===record.body)parkProperties();
   record.shell.remove();panels.delete(record.key);
  }
  function hide(){for(const record of [...panels.values()])closePanel(record);active=null;parkProperties();}
  function showVisual(scene,sourceId,name,resolve,restore){
   const key='visual:'+scene+':'+sourceId,existing=panels.get(key);
   for(const r of [...panels.values()])if(r.sceneId!==scene)closePanel(r);
   if(existing){
    existing.name=name||existing.name;existing.resolve=resolve||existing.resolve;existing.restore=restore||existing.restore;updateLabels(existing);
    if(existing.minimized||existing.minimizedPending){existing.minimized=false;existing.minimizedPending=false;expandRecord(existing);}
    else if(active===existing)moveProperties(existing);
    return;
   }
   const record=createPanel({kind:'visual',sceneId:scene,sourceId,name,resolve,restore});record.rect=defaultRect();expandRecord(record);
  }
  function showAudio(scene,sourceId,name,render,resolve){
   const key='audio:'+scene+':'+sourceId,existing=panels.get(key);
   for(const r of [...panels.values()])if(r.sceneId!==scene)closePanel(r);
   if(existing){
    existing.name=name||existing.name;existing.render=render||existing.render;existing.resolve=resolve||existing.resolve;updateLabels(existing);
    if(existing.minimized||existing.minimizedPending){existing.minimized=false;existing.minimizedPending=false;expandRecord(existing);}
    else if(active===existing&&existing.audio){existing.audio.replaceChildren();existing.render?.(existing.audio);}
    return;
   }
   const record=createPanel({kind:'audio',sceneId:scene,sourceId,name,render,resolve});record.rect=defaultRect();expandRecord(record);
  }
  function sync(scene,layer,rows,layers){
   if(!panels.size)return;
   for(const r of [...panels.values()]){
    if(r.sceneId!==scene){closePanel(r);continue;}
    if(r.kind==='visual'){
     if(Array.isArray(layers)&&!layers.some(l=>l.id===r.sourceId)){closePanel(r);continue;}
     if(layer&&layer.id===r.sourceId){r.name=layer.name||r.name;updateLabels(r);}
    }else if(Array.isArray(rows)&&!rows.some(x=>x.id===r.sourceId)){closePanel(r);}
   }
   if(active&&active.kind==='visual'&&layer&&layer.id!==active.sourceId)minimizeRecord(active,{animate:true,avoid:defaultRect()});
  }
  const recover=()=>{
   const next=[win.innerWidth,win.innerHeight];if(next[0]===lastViewport[0]&&next[1]===lastViewport[1])return;lastViewport=next;
   for(const r of [...panels.values()]){
    cancelTween(r);if(r.gesture)r.gesture=null;
    if(r.minimized&&r.miniPos){r.miniPos={x:clamp(r.miniPos.x,MARGIN,Math.max(MARGIN,win.innerWidth-MARGIN-CIRCLE)),y:clamp(r.miniPos.y,MARGIN,Math.max(MARGIN,win.innerHeight-MARGIN-CIRCLE))};applyView(r,circleRect(r.miniPos));}
    else if(!r.minimized){r.rect=fitCurrent(r.rect);applyView(r,r.rect);}
   }
  };
  win.addEventListener('resize',recover);win.visualViewport?.addEventListener('resize',recover);if(win.ResizeObserver){const observer=new win.ResizeObserver(recover);observer.observe(doc.documentElement);}
  return {showVisual,showAudio,hide,sync,isVisual:()=>!!active&&active.kind==='visual'&&!active.minimized&&!active.minimizedPending,panels:()=>[...panels.values()].map(r=>({key:r.key,kind:r.kind,sceneId:r.sceneId,sourceId:r.sourceId,name:r.name,minimized:!!r.minimized,rect:{...r.rect},miniPos:r.miniPos?{...r.miniPos}:null}))};
 }
 return {fit,drag,dock,resize,mount};
});
