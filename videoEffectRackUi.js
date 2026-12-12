(() => {
'use strict';
const api=window.streamVideoEffects,root=document.getElementById('video-effects-rack');
let channel='',selected='',drag=null,epoch=0;
const header=document.createElement('div');header.className='fx-rack-heading';
const heading=document.createElement('div');heading.innerHTML='<p class="eyebrow">VIDEO SIGNAL CHAIN</p><h2>Effects rack</h2>';
const status=document.createElement('small');status.setAttribute('role','status');header.append(heading,status);
const preview=document.createElement('video');preview.className='video-fx-preview';preview.autoplay=true;preview.muted=true;preview.playsInline=true;preview.hidden=true;
const grid=document.createElement('div');grid.className='fx-grid';
const editor=document.createElement('div');editor.className='fx-editor';editor.hidden=true;
const add=document.createElement('button');add.type='button';add.className='fx-tile fx-add';add.innerHTML='<i class="fa-solid fa-plus" aria-hidden="true"></i><span>Add effect</span>';
root.append(header,preview,grid,editor);
function chain(){return api.forDevice(selectedDevices.videoEffects,channel);}
function save(c,commit=true){if(!channel)return;selectedDevices.videoEffects=api.withChain(selectedDevices.videoEffects,channel,c);preview.style.filter=cameraEffectFilter(channel);window.deviceCards?.updateCounts();if(commit)void saveDeviceSelections();}
function change(id,patch,commit=true){save(chain().map(f=>f.id===id?{...f,...patch}:f),commit);}
function button(label,fn){const b=document.createElement('button');b.type='button';b.className='button secondary';b.textContent=label;b.onclick=fn;return b;}
function insert(type){if(chain().length>=64){status.textContent='Maximum 64 inserts per camera.';return;}const f={id:crypto.randomUUID(),type,value:api.types[type][5],enabled:true};save([...chain(),f]);selected=f.id;render();window.deviceCards?.expandEditor();}
const menu=window.createSourceAddMenu(add,insert,{id:'video-effect-add-menu',label:'Add video effect',options:Object.entries(api.types).map(([k,[label,icon]])=>[k,label,icon]),width:300,matchAnchor:true});
function render(){
 const c=chain();if(!c.some(f=>f.id===selected))selected='';grid.replaceChildren();
 for(const [index,f] of c.entries()){
  const tile=document.createElement('button');tile.type='button';tile.className='fx-tile';tile.dataset.fxId=f.id;tile.classList.toggle('selected',selected===f.id);tile.classList.toggle('bypassed',!f.enabled);
  tile.setAttribute('aria-label',api.types[f.type][0]+', insert '+(index+1)+(f.enabled?'':', bypassed'));
  const n=document.createElement('small');n.textContent=String(index+1).padStart(2,'0');const icon=document.createElement('i');icon.className='fa-solid fa-'+api.types[f.type][1];const label=document.createElement('span');label.textContent=api.types[f.type][0];tile.append(n,icon,label);
  tile.onclick=()=>{if(drag?.moved)return;selected=f.id;render();window.deviceCards?.expandEditor();};tile.onpointerdown=e=>beginDrag(e,tile,f.id);
  tile.onkeydown=e=>{if(e.altKey&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)){e.preventDefault();reorder(f.id,index+(['ArrowLeft','ArrowUp'].includes(e.key)?-1:1));}};grid.append(tile);
 }grid.append(add);renderEditor(c.find(f=>f.id===selected));
}
function reorder(id,to){const c=chain().slice(),from=c.findIndex(x=>x.id===id);to=Math.max(0,Math.min(c.length-1,to));if(from<0||from===to)return;const [f]=c.splice(from,1);c.splice(to,0,f);save(c);render();}
function beginDrag(e,tile,id){if(e.button!==0)return;const r=tile.getBoundingClientRect();drag={id,pointer:e.pointerId,tile,x:e.clientX,y:e.clientY,r,moved:false,to:chain().findIndex(x=>x.id===id)};tile.setPointerCapture(e.pointerId);}
function flip(before,tiles){for(const t of tiles){t.getAnimations().forEach(a=>a.cancel());const p=before.get(t.dataset.fxId),q=t.getBoundingClientRect();if(!p||matchMedia('(prefers-reduced-motion: reduce)').matches)continue;const dx=p.left-q.left,dy=p.top-q.top;if(Math.abs(dx)+Math.abs(dy)>1)t.animate([{transform:'translate3d('+dx+'px,'+dy+'px,0)'},{transform:'none'}],{duration:260,easing:'cubic-bezier(.2,.8,.2,1)'});}}
function move(e){const d=drag;if(!d||d.pointer!==e.pointerId)return;const dx=e.clientX-d.x,dy=e.clientY-d.y;if(!d.moved&&Math.hypot(dx,dy)<7)return;if(!d.moved){d.moved=true;try{grid.setPointerCapture(e.pointerId);}catch{}d.clone=d.tile.cloneNode(true);d.clone.classList.add('fx-drag-ghost');d.clone.inert=true;d.clone.setAttribute('aria-hidden','true');Object.assign(d.clone.style,{left:d.r.left+'px',top:d.r.top+'px',width:d.r.width+'px',height:d.r.height+'px'});document.body.append(d.clone);d.tile.classList.add('dragging');}
d.clone.style.transform='translate3d('+dx+'px,'+dy+'px,0) scale(1.05)';
const gr=grid.getBoundingClientRect();if(e.clientY<gr.top+25)grid.scrollTop-=6;else if(e.clientY>gr.bottom-25)grid.scrollTop+=6;
const tiles=[...grid.querySelectorAll('[data-fx-id]')],nearest=tiles.map((t,i)=>{const q=t.getBoundingClientRect(),m=getComputedStyle(t).transform,mx=m==='none'?0:new DOMMatrixReadOnly(m).m41,my=m==='none'?0:new DOMMatrixReadOnly(m).m42;return {t,i,dist:Math.hypot(e.clientX-(q.left-mx+q.width/2),e.clientY-(q.top-my+q.height/2))};}).sort((a,b)=>a.dist-b.dist)[0];
if(!nearest||nearest.t===d.tile)return;const from=tiles.indexOf(d.tile),others=tiles.filter(t=>t!==d.tile),before=new Map(others.map(t=>[t.dataset.fxId,t.getBoundingClientRect()]));if(nearest.i>from)nearest.t.after(d.tile);else nearest.t.before(d.tile);flip(before,others);
}
function cancelDrag(){const d=drag;if(!d)return;drag=null;d.clone?.remove();d.tile.classList.remove('dragging');if(d.moved)render();}
function end(e){const d=drag;if(!d||d.pointer!==e.pointerId)return;if(e.type!=='pointerup'){cancelDrag();return;}drag=null;if(!d.moved)return;const from=d.clone.getBoundingClientRect(),to=d.tile.getBoundingClientRect();d.clone.remove();d.tile.onclick=null;const c=chain(),byId=new Map(c.map(f=>[f.id,f])),order=[...grid.querySelectorAll('[data-fx-id]')].map(t=>byId.get(t.dataset.fxId));if(order.length===c.length&&order.every(Boolean))save(order);render();const tile=[...grid.querySelectorAll('[data-fx-id]')].find(t=>t.dataset.fxId===d.id);if(tile&&!matchMedia('(prefers-reduced-motion: reduce)').matches)tile.animate([{transform:'translate3d('+(from.left-to.left)+'px,'+(from.top-to.top)+'px,0) scale(1.05)'},{transform:'none'}],{duration:220,easing:'cubic-bezier(.2,.8,.2,1)'});}
grid.addEventListener('pointermove',move);grid.addEventListener('pointerup',end);grid.addEventListener('pointercancel',end);
window.addEventListener('blur',cancelDrag);window.addEventListener('keydown',e=>{if(e.key==='Escape')cancelDrag();});

function field(container,label,min,max,step,val,fn,unit=''){const row=document.createElement('label'),name=document.createElement('span'),input=document.createElement('input'),out=document.createElement('output');row.className='fx-field';name.textContent=label;input.type='range';input.min=min;input.max=max;input.step=step;input.value=val;input.setAttribute('aria-label',label);out.textContent=val+unit;input.oninput=()=>{const v=Number(input.value);out.textContent=v+unit;fn(v,false);};input.onchange=()=>fn(Number(input.value),true);row.append(name,input,out);container.append(row);}

function renderEditor(f){editor.hidden=!f;editor.replaceChildren();if(!f)return;
 const [name,,min,max,step,initial,unit]=api.types[f.type];const h=document.createElement('div');h.className='fx-editor-heading';const title=document.createElement('strong');title.textContent=name;
 const toggle=button(f.enabled?'Bypass':'Enable',()=>{change(f.id,{enabled:!f.enabled});render();});toggle.setAttribute('aria-pressed',String(!f.enabled));
 h.append(title,toggle,button('Reset',()=>{change(f.id,{value:initial});render();}),button('Remove',()=>{save(chain().filter(x=>x.id!==f.id));selected='';render();}));editor.append(h);
 field(editor,name,min,max,step,f.value,(v,c)=>change(f.id,{value:v},c),unit);
}
function attachPreview(){if(!channel)return;const source=cameraForLayer({deviceId:channel}),stream=source?.srcObject||null;if(preview.srcObject!==stream)preview.srcObject=stream;preview.hidden=!stream;preview.style.filter=cameraEffectFilter(channel);status.textContent=stream?'Live camera preview':'Camera not connected';}
window.videoEffectRackUi={refresh:attachPreview,selectChannel(id){menu.close(true);cancelDrag();channel=id;selected='';const token=++epoch;render();attachPreview();void openCameraInput(id).then(()=>{if(token===epoch)attachPreview();}).catch(e=>{if(token===epoch)status.textContent=e.message;});},close(){menu.close(true);cancelDrag();if(channel)void saveDeviceSelections();epoch++;channel='';selected='';preview.srcObject=null;preview.hidden=true;render();}};
})();
