(() => {
'use strict';
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const selectors={scene:'#custom-scene-editor .editor-toolbar,#custom-scene-editor .editor-preview-panel,#custom-scene-editor .editor-panel,#page-live .preview-card',properties:'#custom-scene-editor .editor-panel',source:'#custom-scene-editor .editor-panel'};
selectors.tabs=".page .page-heading,.page .card,.page .device-card,.page .scene-dock,.page .editor-toolbar,.page .editor-preview-panel,.page .editor-panel,.page .destination-tile,.page .destination-add,.page #destination-status,.page #restream-setup-health,.page .audio-device-notice";
let job=null;
const cards=scope=>{const nodes=[...document.querySelectorAll(selectors[scope]||selectors.scene)];return nodes.filter(e=>!nodes.some(parent=>parent!==e&&parent.contains(e)));};
const visible=e=>e.getClientRects().length&&e.getBoundingClientRect().width>0&&e.getBoundingClientRect().height>0;
const enabled=()=>!reduced.matches&&!document.hidden&&!!window.anime?.animate;
const save=e=>({e,opacity:e.style.opacity,translate:e.style.translate,scale:e.style.scale,rotate:e.style.rotate});
function restore(r){for(const p of ['opacity','translate','scale','rotate'])r.e.style[p]=r[p];}
function paint(r,p,enter){const e=r.e;if(enter){e.style.opacity=String(Math.max(0,Math.min(1,p)));e.style.translate=46*(1-p)+'px '+20*(1-p)+'px';e.style.rotate=2.4*(1-p)+'deg';e.style.scale=String(.87+.13*p);}else{e.style.opacity=String(Math.max(0,1-p));e.style.translate=13*p+'px '+25*p+'px';e.style.rotate=-1.6*p+'deg';e.style.scale=String(1-.14*p);}}
function stop(j){clearTimeout(j.timer);for(const a of j.anims)a.cancel();for(const r of j.records)restore(r);}
function settle(j,commit){if(job!==j)return;job=null;stop(j);if(commit&&!j.committed){j.committed=true;try{j.change();j.resolve(true);}catch(e){j.reject(e);}}else j.resolve(j.committed);}
function cancel(){if(job)settle(job,false);}
function transition(scope,change){
 cancel();if(!enabled()){change();return Promise.resolve(true);}
 window.streamMotion?.resumeVisibleMotion();
 return new Promise((resolve,reject)=>{
 const j={records:cards(scope).map(save),anims:[],timer:null,change,resolve,reject,committed:false};job=j;
 const old=j.records.filter(r=>visible(r.e));
 function commit(){
  if(job!==j||j.committed)return;
  clearTimeout(j.timer);for(const a of j.anims)a.cancel();j.anims=[];
  // Conceal every possible incoming surface before the synchronous DOM update.
  for(const r of j.records){r.e.style.opacity='0';}
  j.committed=true;
  try{change();}catch(e){job=null;stop(j);reject(e);return;}
  if(job!==j){resolve(true);return;}
  for(const e of cards(scope))if(!j.records.some(r=>r.e===e)){const r=save(e);j.records.push(r);e.style.opacity='0';}
  const next=j.records.filter(r=>visible(r.e)).sort((a,b)=>b.e.getBoundingClientRect().bottom-a.e.getBoundingClientRect().bottom||b.e.getBoundingClientRect().left-a.e.getBoundingClientRect().left);
  for(const r of j.records)if(!next.includes(r))restore(r);
  if(!enabled()||!next.length){settle(j,false);return;}
  // Whole notification-card motion, with no independent child animation.
  for(const [i,r] of next.entries()){
    paint(r,0,true);const v={p:0};
    const a=window.anime.animate(v,{p:1,delay:100+Math.min(i,7)*58,duration:520,ease:window.anime.spring({duration:520,bounce:.19}),onUpdate:()=>{if(job===j)paint(r,v.p,true);},onComplete:()=>{if(job===j)restore(r);}});j.anims.push(a);
  }
  j.timer=setTimeout(()=>settle(j,false),100+Math.min(next.length-1,7)*58+520+80);
  resolve(true);
 }
 if(!old.length){commit();return;}
 // Real cards remain unchanged until their entire exit finishes.
 for(const r of old){
  const v={p:0};j.anims.push(window.anime.animate(v,{p:1,duration:140,ease:'in(3)',onUpdate:()=>{if(job===j)paint(r,v.p,false);}}));
 }
 j.timer=setTimeout(commit,140);
 });
}
reduced.addEventListener('change',()=>{if(reduced.matches&&job)settle(job,true);});
document.addEventListener('visibilitychange',()=>{if(document.hidden&&job)settle(job,true);});
window.addEventListener('pagehide',cancel);
window.sceneInterfaceMotion={transition,cancel,isExiting:()=>!!job&&!job.committed,owns:el=>!!job&&job.records.some(r=>r.e===el||r.e.contains(el))};
})();
