(() => {
'use strict';
const M=window.sourcePopupMath;
const options=[['program','Liturgia Program','display'],['widgets','Worship Widgets','shapes'],['camera','Camera','video'],['image','Image','image'],['text','Text','font']];
window.createSourceAddMenu=(anchor,pick,config={})=>{
 const id=config.id||'source-add-menu',custom=config.content,choices=config.options||options,point=!!config.pointOrigin;
 const floating=config.floatingPanel,selectLike=anchor.classList.contains('morph-select')||!!floating;let touchOpening=false,restingStyle=null;
 const lifetime=new AbortController(),listen=(target,type,fn,opts={})=>target.addEventListener(type,fn,{...(typeof opts==='boolean'?{capture:opts}:opts),signal:lifetime.signal});let pageObserver;
 const menu=document.createElement('div');menu.id=id;menu.className='source-add-menu';menu.hidden=true;menu.setAttribute('role','menu');menu.setAttribute('aria-label',config.label||'Add source');if(custom)menu.setAttribute('role','region');
 const rows=document.createElement('div');rows.className='source-add-items';menu.append(rows);
 const surface=document.createElement('div');surface.className='source-add-surface';surface.hidden=true;
 const chrome=document.createElementNS('http://www.w3.org/2000/svg','svg');chrome.classList.add('source-add-chrome');chrome.setAttribute('aria-hidden','true');chrome.style.display='none';
 chrome.innerHTML='<defs><filter id="source-add-edge" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feGaussianBlur in="SourceAlpha" result="blur1"/><feOffset in="blur1" result="offset1"/><feFlood flood-color="black" result="color1"/><feComposite in="color1" in2="offset1" operator="in" result="shadow1"/><feGaussianBlur in="SourceAlpha" result="blur2"/><feOffset in="blur2" result="offset2"/><feFlood flood-color="black" result="color2"/><feComposite in="color2" in2="offset2" operator="in" result="shadow2"/><feMorphology in="SourceAlpha" operator="erode" radius="1" result="inner"/><feComposite in="SourceAlpha" in2="inner" operator="out" result="edge"/><feFlood flood-color="white" result="edgeColor"/><feComposite in="edgeColor" in2="edge" operator="in" result="border"/><feComposite in="shadow1" in2="SourceAlpha" operator="out" result="outside1"/><feComposite in="shadow2" in2="SourceAlpha" operator="out" result="outside2"/><feMerge><feMergeNode in="outside1"/><feMergeNode in="outside2"/><feMergeNode in="border"/></feMerge></filter></defs><path fill="white" filter="url(#source-add-edge)"/>';
 const edge=chrome.querySelector('filter'),shape=chrome.querySelector('path'),[blur1,blur2]=edge.querySelectorAll('feGaussianBlur'),[offset1,offset2]=edge.querySelectorAll('feOffset'),[color1,color2,edgeColor]=edge.querySelectorAll('feFlood');
 edge.id=id+'-edge';shape.setAttribute('filter','url(#'+edge.id+')');
 const glyph=document.createElement('div');glyph.className='source-add-glyph';glyph.innerHTML='<i class="fa-solid fa-plus" aria-hidden="true"></i>';glyph.hidden=true;if(config.iconClass||config.icon)glyph.querySelector('i').className=config.iconClass||'fa-solid fa-'+config.icon;
 const barrier=document.createElement('div');barrier.className='source-add-barrier';barrier.hidden=true;
 (anchor.closest('dialog')||document.body).append(barrier,surface,chrome,glyph,menu);
 const stackMenu=()=>{const inspector=anchor.closest('.source-inspector'),base=point?3000:inspector?(Number(getComputedStyle(inspector).zIndex)||1800)+100:null;for(const [i,el] of [barrier,surface,chrome,glyph,menu].entries())el.style.zIndex=base!==null?String(base+i):'calc(var(--popover-layer, 1200) + '+i+')';};stackMenu();
 let buttons=[];function buildButtons(){if(custom)return;rows.replaceChildren();buttons=(typeof choices==='function'?choices():choices).map(([type,label,icon])=>{const b=document.createElement('button');b.type='button';b.setAttribute('role','menuitem');b.dataset.sourceType=type;b.tabIndex=-1;const i=document.createElement('i');i.className=icon?'fa-solid fa-'+icon:'';i.setAttribute('aria-hidden','true');if(!icon)i.style.visibility='hidden';const text=document.createElement('span');text.textContent=label;b.append(text,i);config.decorateButton?.(b,type,i);rows.append(b);b.onclick=()=>choose(b);return b;});}buildButtons();
 if(custom)rows.append(custom);
 const reduced=matchMedia('(prefers-reduced-motion: reduce)');let phase='closed',job=null,epoch=0,a,c,frame,selection=null,press=null;let floatingStyle=null,anchorReplica=null,anchorOpacity=null;let anchorObserver=null,appearanceTween=null,renderedFloating=null;
 function position(){
  if(floating){const r=anchor.getBoundingClientRect(),p=floating.getBoundingClientRect();a=M.rect(r.x+r.width/2,r.y+r.height/2,r.width,r.height);a.radius=parseFloat(getComputedStyle(anchor).borderTopLeftRadius)||0;c=M.rect(p.x+p.width/2,p.y+p.height/2,p.width,p.height);return;}
  const r=anchor.getBoundingClientRect(),w=Math.min(typeof config.width==='function'?config.width():config.width||236,innerWidth-32);
  menu.style.width=w+'px';const h=menu.offsetHeight;
  const x=Math.max(16,Math.min(point?r.x:r.right-w,innerWidth-w-16)),y=Math.max(16,Math.min(point?r.y:r.top-8,innerHeight-h-16));
  a=M.rect(r.x+r.width/2,r.y+r.height/2,r.width,r.height);if(config.matchAnchor){a.radius=parseFloat(getComputedStyle(anchor).borderTopLeftRadius)||0;}c=M.rect(x+w/2,y+h/2,w,h);Object.assign(menu.style,{left:x+'px',top:y+'px'});
 }
 let openingColor=[48,54,56],anchorTransition=null; function anchorColor(){let rgb=[48,54,56];const layers=[];for(let el=anchor;el;el=el.parentElement){const v=(getComputedStyle(el).backgroundColor.match(/[\d.]+/g)||[]).map(Number);if(v.length<3)continue;layers.push(v);if(v.length===3||v[3]===1)break;}for(const v of layers.reverse()){const a=v[3]??1;rgb=rgb.map((n,i)=>Math.round(n*(1-a)+v[i]*a));}return rgb;}
 function decorate(f,path){
  const q=Math.max(0,Math.min(1,(f.box.w-.41*a.w)/(c.w-.41*a.w))),lerp=(x,y)=>x+(y-x)*q;
  const rgb=(phase==='opening'||config.matchAnchor?openingColor:[48,54,56]).map((n,i)=>Math.round(lerp(n,[43,47,49][i])));
  surface.style.backgroundColor='rgba('+rgb.join(',')+','+(phase==='open'?1:1-.07*Math.min(1,q/.22)+.07*Math.max(0,(q-.8)/.2))+')';
  chrome.style.display='';shape.setAttribute('d',path);
  const b=f.box,d=f.drop,pad=60,left=Math.min(b.x-b.w/2,d.x-d.w/2)-pad,top=Math.min(b.y-b.h/2,d.y-d.h/2)-pad;
  const width=Math.max(b.x+b.w/2,d.x+d.w/2)+pad-left,height=Math.max(b.y+b.h/2,d.y+d.h/2)+pad-top;
  for(const [k,v] of Object.entries({x:left,y:top,width,height}))edge.setAttribute(k,v);
  blur1.setAttribute('stdDeviation',lerp(3.5,16));offset1.setAttribute('dy',lerp(2,12));color1.setAttribute('flood-opacity',lerp(.2,.467));
  blur2.setAttribute('stdDeviation','5');offset2.setAttribute('dy','3');color2.setAttribute('flood-opacity',lerp(0,.267));edgeColor.setAttribute('flood-opacity',lerp(.125,.141));
 }
 function captureRestingStyle(){
  if(!selectLike)return;
  const cs=getComputedStyle(anchor);
  restingStyle={background:cs.background,border:cs.border,borderRadius:cs.borderRadius,boxShadow:cs.boxShadow,outline:cs.outline,outlineOffset:cs.outlineOffset,opacity:cs.opacity};
 }
 function syncSelectGlyph(){
  if(floating)return;
  if(!selectLike)return;
  const cs=getComputedStyle(anchor),source=anchor.querySelector('span'),icon=glyph.querySelector('i');
  let label=glyph.querySelector('.source-morph-label');
  if(!label){label=document.createElement('span');label.className='source-morph-label';glyph.prepend(label);}
  label.textContent=source?.textContent||'';
  Object.assign(glyph.style,{display:'flex',justifyContent:cs.justifyContent,alignItems:cs.alignItems,gap:cs.gap,padding:['Top','Right','Bottom','Left'].map(side=>(parseFloat(cs['padding'+side])+parseFloat(cs['border'+side+'Width']))+'px').join(' '),border:'none',boxSizing:'border-box',fontFamily:cs.fontFamily,fontSize:cs.fontSize,fontWeight:cs.fontWeight,lineHeight:cs.lineHeight,letterSpacing:cs.letterSpacing,color:cs.color});
  Object.assign(label.style,{minWidth:'0',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'});
  if(icon){icon.style.flexShrink='0';icon.style.fontSize=getComputedStyle(anchor.querySelector('i')).fontSize;icon.style.color=getComputedStyle(anchor.querySelector('i')).color;}
 }
 function draw(f,endpointBlend=1){
  frame=f;const {box,corner,drop,reveal,blur,glyph:alpha,glyphBlur,contentScale:s}=f;
  surface.hidden=false;glyph.hidden=point||alpha<=.001;const morph=1;if(anchorTransition===null)anchorTransition=[anchor.style.getPropertyValue('transition'),anchor.style.getPropertyPriority('transition')];anchor.style.setProperty('transition','none','important');anchor.setAttribute('data-morph-owned','');anchor.style.opacity='0';surface.style.opacity=chrome.style.opacity=String(morph*endpointBlend);menu.classList.add('source-morph');
  if(config.matchAnchor){const cs=getComputedStyle(anchor),source=anchor.querySelector('i');if(source){const style=getComputedStyle(source);glyph.querySelector('i').className=source.className;glyph.style.color=style.color;glyph.style.fontSize=style.fontSize;}glyph.style.borderRadius=cs.borderTopLeftRadius;}
  const path=M.outline(box,corner,drop,f.blend);
  surface.style.clipPath='path("'+path+'")';decorate(f,path);surface.style.backdropFilter='blur(20px) saturate(145%)';
  glyph.style.transform='translate3d('+(drop.x-a.w/2)+'px,'+(drop.y-a.h/2)+'px,0) scale('+drop.w/a.w+','+drop.h/a.h+')';
  syncSelectGlyph();if(selectLike&&!floating&&restingStyle){let paint=glyph.querySelector('.source-morph-resting');if(!paint){paint=document.createElement('div');paint.className='source-morph-resting';glyph.prepend(paint);}Object.assign(paint.style,restingStyle,{position:'absolute',inset:'0',pointerEvents:'none',opacity:String(1-endpointBlend),zIndex:'-1'});glyph.style.isolation='isolate';}glyph.style.width=a.w+'px';glyph.style.height=a.h+'px';glyph.style.opacity=String(alpha*morph);glyph.style.filter=glyphBlur>0?'blur('+glyphBlur+'px)':'none';if(config.matchAnchor){let dot=glyph.querySelector('.source-morph-status');const original=anchor.querySelector('.restream-connector-dot');if(original){if(!dot){dot=document.createElement('span');dot.className='source-morph-status';glyph.append(dot);}dot.style.background=getComputedStyle(original).backgroundColor;dot.style.opacity=String(alpha);}}
  menu.style.transform='translate3d('+(box.x-c.x)+'px,'+(box.y-c.y)+'px,0) scale('+s+')';
  const insetX=Math.max(0,(c.w-box.w/s)/2),insetY=Math.max(0,(c.h-box.h/s)/2);
  menu.style.clipPath='inset('+insetY+'px '+insetX+'px round '+Math.max(0,corner/s)+'px)';
  rows.style.opacity=String(reveal);rows.style.filter='blur('+blur/Math.max(.01,s)+'px)';
 }
 function floatingCapture(){
  if(!floatingStyle)floatingStyle={transform:floating.style.transform,transformOrigin:floating.style.transformOrigin,opacity:floating.style.opacity,borderRadius:floating.style.borderRadius,pointerEvents:floating.style.pointerEvents,transition:floating.style.transition,background:floating.style.background,borderColor:floating.style.borderColor,boxShadow:floating.style.boxShadow,outline:floating.style.outline,backdropFilter:floating.style.backdropFilter};
  anchorOpacity=anchor.style.opacity;anchor.removeAttribute('data-morph-owned');anchorReplica?.remove();anchorReplica=anchor.cloneNode(true);anchorReplica.removeAttribute('id');anchorReplica.removeAttribute('data-morph-owned');
  const copy=(from,to)=>{const cs=getComputedStyle(from);for(const prop of cs)to.style.setProperty(prop,cs.getPropertyValue(prop));for(let i=0;i<from.children.length;i++)copy(from.children[i],to.children[i]);};copy(anchor,anchorReplica);
  Object.assign(anchorReplica.style,{position:'fixed',margin:'0',left:(a.x-a.w/2)+'px',top:(a.y-a.h/2)+'px',width:a.w+'px',height:a.h+'px',visibility:'visible',opacity:'1',transition:'none',pointerEvents:'none',zIndex:'2400'});
  const appearance=el=>{const cs=getComputedStyle(el);return Object.fromEntries(['backgroundColor','borderTopColor','borderRightColor','borderBottomColor','borderLeftColor','borderTopWidth','borderRightWidth','borderBottomWidth','borderLeftWidth','borderRadius','boxShadow','outlineColor','outlineWidth','outlineOffset'].map(k=>[k,cs[k]]));};
  const from=appearance(anchor),to=appearance(floating);appearanceTween?.cancel();
  Object.assign(anchorReplica.style,{minWidth:'0',minHeight:'0',maxWidth:'none',maxHeight:'none',boxSizing:'border-box',transform:'none',translate:'none',scale:'none',rotate:'none',zIndex:String((Number(getComputedStyle(floating).zIndex)||1800)-1)});
  anchorReplica.classList.add('floating-morph-anchor');anchorReplica.setAttribute('aria-hidden','true');anchorReplica.tabIndex=-1;document.body.append(anchorReplica);appearanceTween=anchorReplica.animate([from,to],{duration:1000,fill:'both'});appearanceTween.pause();appearanceTween.currentTime=0;anchor.setAttribute('data-morph-owned','');
 }
 function drawFloating(f,blend){
  frame=f;const mix=(x,y)=>x+(y-x)*blend,b=f.box,x=mix(a.x,b.x),y=mix(a.y,b.y),w=mix(a.w,b.w),h=mix(a.h,b.h);renderedFloating={box:{x,y,w,h},corner:f.corner,drop:f.drop,reveal:f.reveal*blend,blend:f.blend,glyph:f.glyph,glyphBlur:f.glyphBlur,blur:f.blur,contentScale:f.contentScale};
  const progress=Math.max(0,Math.min(1,((w-a.w)/Math.max(1,c.w-a.w)+(h-a.h)/Math.max(1,c.h-a.h))/2));
  Object.assign(floating.style,{transformOrigin:'center',transform:'translate3d('+(x-c.x)+'px,'+(y-c.y)+'px,0) scale('+w/c.w+','+h/c.h+')',opacity:String(Math.max(0,Math.min(1,f.reveal*blend))),pointerEvents:'none',transition:'none',background:'none',borderColor:'transparent',boxShadow:'none',outline:'none',backdropFilter:'none'});
  if(anchorReplica){Object.assign(anchorReplica.style,{left:(x-w/2)+'px',top:(y-h/2)+'px',width:w+'px',height:h+'px',opacity:'1'});if(appearanceTween)appearanceTween.currentTime=1000*progress;for(const child of anchorReplica.children)child.style.opacity=String(Math.max(0,Math.min(1,f.glyph*(1-progress))));}
 }
 function resetPaint(){surface.hidden=true;chrome.style.display='none';glyph.hidden=true;menu.classList.remove('source-morph');menu.style.transform='';menu.style.clipPath='';rows.style.opacity='';rows.style.filter='';}
 function finish(open,rev){
  if(rev!==epoch)return;job=null;if(floating){phase=open?'open':'closed';appearanceTween?.cancel();appearanceTween=null;anchorReplica?.remove();anchorReplica=null;if(floatingStyle)Object.assign(floating.style,floatingStyle);floatingStyle=null;floating.hidden=!open;if(!open){anchorObserver?.disconnect();anchorObserver=null;anchor.removeAttribute('data-morph-owned');anchor.style.opacity=anchorOpacity??'';}else{anchorObserver?.disconnect();anchorObserver=new MutationObserver(()=>{const next=config.resolveAnchor?.();if(next&&next!==anchor){anchor.removeAttribute('data-morph-owned');anchor=next;anchorOpacity=anchor.style.opacity;anchor.setAttribute('data-morph-owned','');}else if(!next&&!anchor.isConnected&&phase==='open'){dismissFloating();}});anchorObserver.observe(document.body,{childList:true,subtree:true});}config.onState?.(open);return;}phase=open?'open':'closed';menu.hidden=!open;barrier.hidden=!open||!!config.nonmodal;config.onState?.(open);
  if(open){position();draw(M.settled(a,c));menu.style.transform='';rows.style.filter='';}else{resetPaint();anchor.removeAttribute('data-morph-owned');anchor.style.opacity='';if(anchorTransition){anchor.style.setProperty('transition',...anchorTransition);anchorTransition=null;}const action=selection;selection=null;if(action!==null)pick(action);}
 }
 function animate(open,start){
  const rev=++epoch;job?.cancel();job=null;const duration=open?450:500;
  if(reduced.matches||document.hidden||!window.anime?.animate){finish(open,rev);return;}
  window.streamMotion?.resumeVisibleMotion();const time={ms:0};
  const step=()=>{
   if(rev!==epoch)return;
   const t=time.ms/duration, endpoint=selectLike?(open?t:1-t):1;
   let f=open?M.opened(time.ms/1000,a,c):M.closed(time.ms/1000,a,c,start);
   const u=Math.min(1,Math.max(0,endpoint/.14)),blend=u*u*(3-2*u);
   if(selectLike&&u<1){
    const mix=(x,y)=>x+(y-x)*blend;
    const d=f.drop;
    f={...f,drop:{...d,x:mix(a.x,d.x),y:mix(a.y,d.y),w:mix(a.w,d.w),h:mix(a.h,d.h),radius:mix(a.radius||0,d.radius||0)},glyph:mix(1,f.glyph),glyphBlur:mix(0,f.glyphBlur),reveal:f.reveal*blend};
   }
   if(floating){if(!open&&t===0){drawFloating(start,1);return;}const v=open?t:1-t,settle=Math.max(0,Math.min(1,(v-.86)/.14)),q=settle*settle*(3-2*settle);if(q>0){const mix=(x,y)=>x+(y-x)*q;f={...f,box:{x:mix(f.box.x,c.x),y:mix(f.box.y,c.y),w:mix(f.box.w,c.w),h:mix(f.box.h,c.h)},reveal:mix(f.reveal,1),glyph:mix(f.glyph,0)};}drawFloating(f,blend,v);}else {draw(f,blend);if(point){const v=Math.min(1,(open?time.ms:duration-time.ms)/65);surface.style.opacity=chrome.style.opacity=String(v);}}
  };
  step();job=window.anime.animate(time,{ms:duration,duration,ease:'linear',onUpdate:step,onComplete:()=>{if((floating||point)&&rev===epoch){time.ms=duration;step();}finish(open,rev);}});
 }
 function show(focus=false){
  if(phase!=='closed')return;if(floating){floating.hidden=false;position();floatingCapture();phase='opening';animate(true);return;}if(typeof choices==='function')buildButtons();stackMenu();captureRestingStyle();openingColor=anchorColor();phase='opening';anchor.setAttribute('data-morph-owned','');selection=null;menu.hidden=false;barrier.hidden=!!config.nonmodal;menu.inert=false;menu.setAttribute('aria-hidden','false');anchor.setAttribute('aria-expanded','true');position();animate(true);config.onOpen?.();
  if(focus)buttons[0]?.focus({preventScroll:true});
 }
 function dismissFloating(){
  job?.cancel();const rev=++epoch;phase='closing';anchorObserver?.disconnect();anchorObserver=null;
  if(reduced.matches||document.hidden||!window.anime?.animate){finish(false,rev);return;}
  if(!floatingStyle)floatingStyle={transform:floating.style.transform,transformOrigin:floating.style.transformOrigin,opacity:floating.style.opacity,pointerEvents:floating.style.pointerEvents,transition:floating.style.transition};
  const el=anchorReplica||floating,base=el.style.transform||'',opacity=Number(getComputedStyle(el).opacity),contentOpacity=Number(getComputedStyle(floating).opacity),contentTransform=floating.style.transform||'';const time={v:0};
  floating.style.pointerEvents='none';job=window.anime.animate(time,{v:1,duration:220,ease:'outCubic',onUpdate:()=>{if(rev!==epoch)return;el.style.transform=base+' scale('+(1-.08*time.v)+')';el.style.opacity=String(opacity*(1-time.v));if(el!==floating){floating.style.transform=contentTransform+' scale('+(1-.08*time.v)+')';floating.style.opacity=String(contentOpacity*(1-time.v));}},onComplete:()=>finish(false,rev)});
 }
 function hide(immediate=false){
  if(phase==='closed')return;if(phase==='closing'&&!immediate)return;if(floating){if(phase==='open'){const next=config.resolveAnchor?.();if(next&&next!==anchor){anchor.removeAttribute('data-morph-owned');anchor=next;}if(!anchor.isConnected||!anchor.getClientRects().length){if(immediate){job?.cancel();finish(false,++epoch);}else dismissFloating();return;}position();floatingCapture();frame=M.settled(a,c);}if(!immediate&&(!anchor.isConnected||!anchor.getClientRects().length)){dismissFloating();return;}const wasOpening=phase==='opening';phase='closing';if(immediate){job?.cancel();finish(false,++epoch);}else animate(false,wasOpening?(renderedFloating||frame):M.settled(a,c));return;}if(config.matchAnchor){const cs=getComputedStyle(anchor);openingColor=anchorColor();}
  const start=frame||M.settled(a,c);if(phase!=='closing')config.onCloseStart?.();phase='closing';press=null;highlight(null);menu.inert=true;menu.setAttribute('aria-hidden','true');anchor.setAttribute('aria-expanded','false');
  if(menu.contains(document.activeElement))anchor.focus({preventScroll:true});captureRestingStyle();
  if(immediate){job?.cancel();finish(false,++epoch);}else animate(false,start);
 }
 function choose(b){if(!b||b.disabled||!['opening','open'].includes(phase))return;const value=b.dataset.sourceType;if(config.keepOpen?.(value)){b.disabled=true;Promise.resolve().then(()=>pick(value)).catch(e=>console.error('Menu action failed',e)).finally(()=>{if(b.isConnected)b.disabled=false;});return;}selection=value;if(selectLike){const value=selection;selection=null;pick(value);}hide();}
 const hit=e=>document.elementFromPoint(e.clientX,e.clientY)?.closest('#'+id+' [role=menuitem]');
 function highlight(b){for(const item of buttons)item.classList.toggle('source-pressed',item===b);}
 listen(anchor,'pointerdown',e=>{if(config.manual||anchor.disabled||e.button!==0||phase!=='closed')return;touchOpening=selectLike&&e.pointerType==='touch';if(touchOpening)return;press={id:e.pointerId,x:e.clientX,y:e.clientY,dragged:false,carried:true};show();});
 listen(anchor,'click',e=>{if(!config.manual&&!anchor.disabled&&(e.detail===0||touchOpening||selectLike&&e.pointerType==='touch')&&phase==='closed'){touchOpening=false;show(e.detail===0);}});
 listen(anchor,'keydown',e=>{if(!config.manual&&!anchor.disabled&&(e.key==='ArrowDown'||e.key==='ArrowUp')){e.preventDefault();show(true);}});
 listen(menu,'pointerdown',e=>{if(e.button!==0)return;const b=hit(e);if(b){press={id:e.pointerId,x:e.clientX,y:e.clientY,dragged:true,carried:false};highlight(b);}});
 listen(document,'pointermove',e=>{if(!press||e.pointerId!==press.id)return;if(Math.hypot(e.clientX-press.x,e.clientY-press.y)>8)press.dragged=true;if(press.dragged)highlight(hit(e));},true);
 listen(document,'pointerup',e=>{if(!press||e.pointerId!==press.id)return;const p=press;press=null;highlight(null);if(p.dragged){const b=hit(e);if(b){e.preventDefault();choose(b);}}},true);
 listen(document,'pointercancel',()=>{press=null;highlight(null);},true);
 listen(barrier,'pointerdown',e=>{if(press?.carried)return;e.preventDefault();hide();});
 listen(menu,'keydown',e=>{if(custom)return;const i=buttons.indexOf(document.activeElement);if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){e.preventDefault();buttons[e.key==='Home'?0:e.key==='End'?buttons.length-1:(i+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length].focus();}else if(e.key==='Tab')hide();});
 listen(document,'keydown',e=>{if(phase!=='closed'&&(!window.activeSourceContext||point)&&e.key==='Escape'&&(!config.canDismiss||config.canDismiss())){e.preventDefault();e.stopPropagation();hide();anchor.focus({preventScroll:true});}},true);
 listen(window,'resize',()=>{if(phase==='open'){if(!floating){position();draw(M.settled(a,c));}}else if(phase!=='closed')hide(true);});
 listen(document,'scroll',e=>{if(floating||point)return;if(phase!=='closed'&&!menu.contains(e.target)){if(!anchor.getClientRects().length||phase!=='open')hide(true);else if(!floating){position();draw(M.settled(a,c));}}},true);
 const dialog=anchor.closest('dialog');if(dialog)listen(dialog,'close',()=>{selection=null;hide(true);});const page=anchor.closest('.page');if(page){pageObserver=new MutationObserver(()=>{if(!page.classList.contains('active')&&phase!=='closed'){selection=null;hide(true);}});pageObserver.observe(page,{attributes:true,attributeFilter:['class']});}
 listen(reduced,'change',()=>{if(reduced.matches&&phase!=='closed'){job?.cancel();finish(phase!=='closing',++epoch);}});listen(window,'pagehide',()=>{selection=null;hide(true);});
 return {open:(focus=false)=>show(focus),close:(immediate=false)=>hide(immediate),dismiss:()=>{if(floating&&phase!=='closed'&&phase!=='closing')dismissFloating();else if(!floating)hide();},isOpen:()=>phase==='open'||phase==='opening',refresh:()=>{if(phase==='closed'||phase==='closing')return;buildButtons();if(phase==='open'){if(!floating){position();draw(M.settled(a,c));}}else{/* Keep the current morph running; finish() measures refreshed content. */}},destroy:()=>{selection=null;hide(true);lifetime.abort();pageObserver?.disconnect();for(const el of [barrier,surface,chrome,glyph,menu])el.remove();anchor.removeAttribute('data-morph-owned');if(!floating)anchor.style.opacity='';}};
};
})();

;window.openSourceContextMenu=(event,config={})=>{
 const trigger=config.trigger||event.currentTarget||document.activeElement;
 window.activeSourceContext?.destroy();
 const r=trigger?.getBoundingClientRect?.(),keyboard=event.type==='click'&&event.detail===0,x=keyboard?(r?.left??16):(event.clientX??r?.left??16),y=keyboard?(r?.bottom??16):(event.clientY??r?.bottom??16);
 const origin=document.createElement('span');origin.setAttribute('aria-hidden','true');Object.assign(origin.style,{position:'fixed',left:x+'px',top:y+'px',width:'2px',height:'2px',opacity:'0',pointerEvents:'none'});document.body.append(origin);
 let menu,disposed=false;const handle={trigger,close:()=>menu?.close(),destroy:()=>{if(disposed)return;disposed=true;if(window.activeSourceContext===handle)window.activeSourceContext=null;menu?.destroy();origin.remove();}};
 window.activeSourceContext=handle;
 menu=window.createSourceAddMenu(origin,config.pick||(()=>{}),{...config,id:'source-context-popup',manual:true,pointOrigin:true,nonmodal:false,onState:open=>{if(!open){queueMicrotask(()=>{const restore=window.activeSourceContext===handle;handle.destroy();if(restore&&trigger?.isConnected)trigger.focus?.({preventScroll:true});});}}});
 menu.open(true);return handle;
};
