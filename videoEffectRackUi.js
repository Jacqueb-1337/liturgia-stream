(() => {
'use strict';
const api=window.streamVideoEffects;
function createRack(root,options){
let channel='',selected='',drag=null,epoch=0,framingView=null,identity=null;
const header=document.createElement('div');header.className='fx-rack-heading';
const heading=document.createElement('div');heading.innerHTML=options.local?'<p class="eyebrow">THIS SOURCE ONLY</p><h2>Effects rack</h2>':'<p class="eyebrow">VIDEO SIGNAL CHAIN</p><h2>Effects rack</h2>';
const status=document.createElement('small');status.setAttribute('role','status');header.append(heading,status);
const preview=document.createElement('canvas');preview.className='video-fx-preview';preview.hidden=true;let previewRaf=0;
const grid=document.createElement('div');grid.className='fx-grid';
const editor=document.createElement('div');editor.className='fx-editor';editor.hidden=true;
const add=document.createElement('button');add.type='button';add.className='fx-tile fx-add';add.innerHTML='<i class="fa-solid fa-plus" aria-hidden="true"></i><span>Add effect</span>';
root.append(header,preview,grid,editor);
function chain(){return options.chain(channel)||[];}
function save(c,commit=true){if(channel)options.save(channel,api.normalizeChain(c),commit);}
function change(id,patch,commit=true){save(chain().map(f=>f.id===id?{...f,...patch}:f),commit);}
function button(label,fn){const b=document.createElement('button');b.type='button';b.className='button secondary';b.textContent=label;b.onclick=fn;return b;}
function insert(type){if((type==='hardwareZoom'||type==='usbResolution')&&(options.local||chain().some(f=>f.type===type)))return;if(chain().length+(type==='crop'?2:1)>64){status.textContent='Maximum 64 inserts per signal chain.';return;}const f={id:crypto.randomUUID(),type,value:api.types[type][5],enabled:true};if(type==='usbResolution'){f.width=0;f.height=0;f.label='Auto';}
 if(type==='crop'){const pan={id:crypto.randomUUID(),type:'pan',cropId:f.id,enabled:true,value:0,x:0,y:0};save([f,pan,...chain()]);}
 else save([...chain(),f]);selected=f.id;render();options.expand?.();}
const menu=window.createSourceAddMenu(add,insert,{id:options.local?'source-effect-add-menu':'video-effect-add-menu',label:'Add video effect',options:()=>Object.entries(api.types).filter(([k])=>(k!=='hardwareZoom'&&k!=='usbResolution')||!options.local).map(([k,[label,icon]])=>[k,label,icon]),width:300,matchAnchor:true});
function render(){
 const c=chain();if(!c.some(f=>f.id===selected))selected='';grid.replaceChildren();
 for(const [index,f] of c.entries()){
  const tile=document.createElement('button');tile.type='button';tile.className='fx-tile';tile.dataset.fxId=f.id;tile.classList.toggle('selected',selected===f.id);tile.classList.toggle('bypassed',!f.enabled);
  tile.setAttribute('aria-label',api.types[f.type][0]+', insert '+(index+1)+(f.enabled?'':', bypassed'));
  const n=document.createElement('small');n.textContent=String(index+1).padStart(2,'0');const icon=document.createElement('i');icon.className='fa-solid fa-'+api.types[f.type][1];const label=document.createElement('span');label.textContent=api.types[f.type][0];tile.append(n,icon,label);
  tile.onclick=()=>{if(drag?.moved)return;selected=f.id;render();options.expand?.();};tile.onpointerdown=e=>beginDrag(e,tile,f.id);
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

function renderEditor(f){framingView=null;preview.onpointerdown=null;preview.onpointermove=null;preview.onpointerup=null;preview.onpointercancel=null;preview.onlostpointercapture=null;preview.classList.remove('perspective-drag');editor.hidden=!f;editor.replaceChildren();if(!f)return;
 const [name,,min,max,step,initial,unit]=api.types[f.type];const h=document.createElement('div');h.className='fx-editor-heading';const title=document.createElement('strong');title.textContent=name;
 const toggle=button(f.enabled?'Bypass':'Enable',()=>{change(f.id,{enabled:!f.enabled});render();});toggle.setAttribute('aria-pressed',String(!f.enabled));
 h.append(title,toggle,button('Reset',()=>{const defaults=api.normalizeChain([{id:f.id,type:f.type,value:initial,enabled:f.enabled}])[0];if(f.type==='pan'&&f.cropId)defaults.cropId=f.cropId;if(f.type==='lut'&&f.lut){defaults.lut=f.lut;defaults.label=f.label;}save(chain().map(x=>x.id===f.id?defaults:x));render();}),button('Remove',()=>{save(chain().filter(x=>x.id!==f.id&&x.cropId!==f.id));selected='';render();}));editor.append(h);
 const linkedCrop=f.type==='pan'&&f.cropId?chain().find(x=>x.id===f.cropId):null;
 if(f.type==='crop'||linkedCrop)renderFraming(linkedCrop||f);
 if(f.type==='hardwareZoom'){const r=cameraZoomRange(channel);if(!r){const p=document.createElement('p');p.className='helper';p.textContent='This camera does not currently expose USB zoom control. Reconnect or activate the camera to check again.';editor.append(p);editor.append(button('Activate camera',()=>void options.open(channel).then(render).catch(e=>{status.textContent=e.message;})));return;}const p=document.createElement('p');p.className='helper';p.textContent='Device-controlled zoom. Applies to every scene using this camera.';editor.append(p);}
 if(f.type==='usbResolution'){const track=cameraCaptures?.get(channel)?.stream?.getVideoTracks()[0];const mod=window.hardwareResolution;if(!track||!mod){const p=document.createElement('p');p.className='helper';p.textContent='Activate the camera to read its USB capture resolutions.';editor.append(p);editor.append(button('Activate camera',()=>void options.open(channel).then(render).catch(e=>{status.textContent=e.message;})));return;}const list=mod.presets(track),cur=mod.current(track);const p=document.createElement('p');p.className='helper';p.textContent='Device capture resolution. Applies to every scene using this camera.'+(cur?' Currently negotiated: '+mod.label(cur.width,cur.height)+'.':'');editor.append(p);const group=document.createElement('div');group.className='video-framing-options';group.setAttribute('role','group');group.setAttribute('aria-label','USB capture resolution');const auto=button('Auto',()=>{change(f.id,{width:0,height:0,label:'Auto'});render();setTimeout(render,1200);});auto.setAttribute('aria-pressed',String(!f.width&&!f.height));group.append(auto);for(const preset of list){const b=button(preset.label+' ('+preset.width+'?'+preset.height+')',()=>{change(f.id,{width:preset.width,height:preset.height,label:preset.label});render();setTimeout(render,1200);});b.setAttribute('aria-pressed',String(f.width===preset.width&&f.height===preset.height));group.append(b);}editor.append(group);if(!list.length){const n=document.createElement('p');n.className='helper';n.textContent='This camera did not report selectable width/height ranges through the browser. Auto keeps the driver default.';editor.append(n);}return;}
 if(!['crop','pan','aspect'].includes(f.type))field(editor,({zoom:'Digital zoom',position:'Horizontal scale',transform:'Rotation'})[f.type]||name,min,max,step,f.value,(v,c)=>change(f.id,{value:v},c),unit);
 const slider=(k,label,lo,hi,def)=>field(editor,label,lo,hi,1,f[k]??def,(v,c)=>change(f.id,{[k]:v},c),'%');
 const choices=(key,options)=>{const group=document.createElement('div');group.className='video-framing-options';group.setAttribute('role','group');group.setAttribute('aria-label',key==='mode'?'Framing mode':'Aspect ratio');for(const [value,label] of options){const b=button(label,()=>{change(f.id,{[key]:value});render();});b.setAttribute('aria-pressed',String(f[key]===value));group.append(b);}editor.append(group);};
 const hint=message=>{const el=document.createElement('p');el.className='helper';el.textContent=message;editor.append(el);};
 if(f.type==='crop'){choices('mode',[['fit','Fit frame'],['fill','Fill frame'],['mask','Mask edges'],['stretch','Stretch']]);hint('Fit keeps the entire selection visible; Fill may trim additional edges.');}
 if(f.type==='pan'&&!linkedCrop||f.type==='zoom'||f.type==='position'){slider('x','Pan left / right',-100,100,0);slider('y','Tilt up / down',-100,100,0);editor.append(button('Center',()=>{change(f.id,{x:0,y:0});render();}));}
 if(f.type==='position')slider('scaleY','Vertical scale',10,300,100);
 if(f.type==='aspect'){choices('ratio',[['original','Original'],['16:9','16:9'],['4:3','4:3'],['1:1','1:1'],['9:16','9:16'],['21:9','21:9']]);choices('mode',[['fit','Fit'],['fill','Fill']]);}
 if(f.type==='zoom')hint('Digital zoom samples a smaller region; pan and tilt select the center.');
 if(f.type==='perspective')renderPerspective(f);
 if(f.type==='whiteBalance')slider('tint','Green / magenta tint',-100,100,0);
 if(f.type==='curves'){slider('red','Red midpoint',0,100,50);slider('green','Green midpoint',0,100,50);slider('blue','Blue midpoint',0,100,50);}
 if(f.type==='chroma'){const label=document.createElement('label'),input=document.createElement('input');label.textContent='Key color ';input.type='color';input.value=f.color;input.oninput=()=>change(f.id,{color:input.value},false);input.onchange=()=>change(f.id,{color:input.value});label.append(input);editor.append(label);slider('softness','Edge softness',1,100,15);slider('spill','Spill suppression',0,100,50);}
 if(f.type==='transform'){for(const [k,label] of [['flipX','Flip horizontal'],['flipY','Flip vertical']]){const b=button(label,()=>{change(f.id,{[k]:!f[k]});render();});b.setAttribute('aria-pressed',String(!!f[k]));editor.append(b);}}
 if(f.type==='exposure')slider('target','Target luminance',10,80,45);
 if(f.type==='lut'){const input=document.createElement('input');input.type='file';input.accept='.cube';input.setAttribute('aria-label','Import .cube LUT');const info=document.createElement('p');info.className='helper';info.textContent=f.label||'Import a 3D .cube file (2–33 points per axis).';const target=channel;input.onchange=async()=>{try{const file=input.files[0];if(!file)return;if(file.size>8*1024*1024)throw Error('LUT file too large');const lut=api.parseCube(await file.text());if(channel!==target||!chain().some(x=>x.id===f.id))return;change(f.id,{lut,label:file.name});render();}catch(e){info.textContent=e.message;}};editor.append(input,info);}
 if(f.type==='delay'||f.type==='highlights'||f.type==='stabilize'){const info=document.createElement('p');info.className='helper';info.textContent={delay:'One active delay insert per camera; up to 1 second. Long delays may reduce buffered frame resolution.',highlights:'Compresses bright pixels; cannot restore clipped sensor detail.',stabilize:'Translation-only stabilization with a small crop.'}[f.type];editor.append(info);}
}
function renderPerspective(f){
 const controls=document.createElement('div');controls.className='video-framing-fields';editor.append(controls);
 const sliders={};const read=()=>chain().find(x=>x.id===f.id);
 function sync(){const current=read();if(!current)return;for(const [k,{input,out,unit}] of Object.entries(sliders)){input.value=current[k];out.textContent=Math.round(current[k])+unit;}}
 for(const [k,label,min,max,unit] of [['rx','Tilt X',-80,80,'°'],['ry','Swivel Y',-80,80,'°'],['rz','Roll Z',-180,180,'°'],['scale','Scale',25,150,'%'],['x','Position X',-100,100,'%'],['y','Position Y',-100,100,'%']]){
  const row=document.createElement('label');row.className='fx-field';const title=document.createElement('span');title.textContent=label;const input=document.createElement('input');input.type='range';input.min=min;input.max=max;input.step=1;input.setAttribute('aria-label',label);const out=document.createElement('output');row.append(title,input,out);controls.append(row);sliders[k]={input,out,unit};
  input.oninput=()=>{change(f.id,{[k]:Number(input.value)},false);sync();};input.onchange=()=>change(f.id,{[k]:Number(input.value)},true);
 }
 const note=document.createElement('p');note.className='helper';note.textContent='Drag the preview to tilt or swivel. Shift-drag to move the plane. Roll and perspective depth use sliders.';editor.append(note);
 preview.classList.add('perspective-drag');let gesture=null;
 preview.onpointerdown=e=>{if(e.button!==0)return;const c=read(),r=preview.getBoundingClientRect();if(!c||!r.width||!r.height)return;e.preventDefault();gesture={id:e.pointerId,x:e.clientX,y:e.clientY,w:r.width,h:r.height,c,move:e.shiftKey};preview.setPointerCapture(e.pointerId);};
 preview.onpointermove=e=>{if(!gesture||gesture.id!==e.pointerId)return;const g=gesture,dx=(e.clientX-g.x)/g.w,dy=(e.clientY-g.y)/g.h;change(f.id,g.move?{x:g.c.x+dx*100,y:g.c.y+dy*100}:{rx:g.c.rx-dy*160,ry:g.c.ry+dx*160},false);sync();};
 const end=e=>{if(!gesture||gesture.id!==e.pointerId)return;gesture=null;save(chain(),true);};
 preview.onpointerup=end;preview.onpointercancel=end;preview.onlostpointercapture=end;sync();
}
function renderFraming(crop){
 const panel=document.createElement('section');panel.className='video-framing-panel';
 const label=document.createElement('p');label.className='helper';label.textContent=options.local?'Source input · Drag inside to pan; drag edges or corners to crop. Only this scene source changes.':'Full camera · Drag inside to pan; drag edges or corners to crop. Changes affect this device in every scene.';
 const stage=document.createElement('div');stage.className='video-framing-stage';
 const raw=document.createElement('canvas');raw.width=640;raw.height=360;raw.setAttribute('aria-label','Full camera before crop');
 const overlay=document.createElement('div');overlay.className='video-framing-box';overlay.tabIndex=0;overlay.setAttribute('role','group');overlay.setAttribute('aria-label','Crop selection; arrow keys pan');
 stage.append(raw,overlay);panel.append(label,stage);editor.append(panel);
 const controls=document.createElement('div');controls.className='video-framing-fields';panel.append(controls);
 const get=()=>{const c=chain().find(x=>x.id===crop.id);return c?{c,p:chain().find(x=>x.cropId===c.id)}:null;};
 function setBox(box,commit=false){
  const pair=get();if(!pair)return;
  const values=api.boxSettings(box),p=pair.p||{id:crypto.randomUUID(),type:'pan',cropId:crop.id,value:0,enabled:true};
  const next=chain().map(x=>x.id===crop.id?{...x,width:values.width,height:values.height}:x.id===p.id?{...x,x:values.x,y:values.y,enabled:true}:x);
  if(!pair.p){if(next.length>=64){status.textContent='Maximum 64 inserts; remove an effect before adding pan.';return;}next.push({...p,x:values.x,y:values.y});}save(next,commit);sync();
 }
 const sliders={};
 for(const [key,name,min,max] of [['width','Crop width',5,100],['height','Crop height',5,100],['x','Pan',-100,100],['y','Tilt',-100,100]]){
  const row=document.createElement('label');row.className='fx-field';const title=document.createElement('span');title.textContent=name;const input=document.createElement('input');input.type='range';input.min=min;input.max=max;input.step=1;input.setAttribute('aria-label',name);const output=document.createElement('output');row.append(title,input,output);controls.append(row);sliders[key]={input,output};
  const update=commit=>{const pair=get();if(!pair)return;const c={...pair.c},p={...(pair.p||{enabled:true,x:0,y:0}),enabled:true};if(key==='width'||key==='height')c[key]=Number(input.value);else p[key]=Number(input.value);setBox(api.cropBox(c,p),commit);};
  input.oninput=()=>update(false);input.onchange=()=>update(true);
 }
 function sync(){const pair=get();if(!pair)return;const box=api.cropBox(pair.c,pair.p);Object.assign(overlay.style,{left:box.x*100+'%',top:box.y*100+'%',width:box.w*100+'%',height:box.h*100+'%'});overlay.classList.toggle('bypassed',!pair.c.enabled);
  for(const [k,{input,output}] of Object.entries(sliders)){const value=k==='width'||k==='height'?pair.c[k]:pair.p?.[k]||0;input.value=String(Math.round(value));output.textContent=Math.round(value)+'%';}
 }
 let gesture=null;
 function start(e,handle){if(e.button!==0)return;e.preventDefault();e.stopPropagation();const pair=get(),r=stage.getBoundingClientRect();if(!pair||!r.width||!r.height)return;gesture={id:e.pointerId,handle,box:api.cropBox(pair.c,pair.p),x:e.clientX,y:e.clientY,w:r.width,h:r.height};stage.setPointerCapture(e.pointerId);}
 overlay.onpointerdown=e=>start(e,'move');
 for(const handle of ['nw','n','ne','e','se','s','sw','w']){const b=document.createElement('button');b.type='button';b.className='video-framing-handle';b.dataset.handle=handle;b.setAttribute('aria-label','Resize crop '+handle);b.onpointerdown=e=>start(e,handle);b.onkeydown=e=>keyboard(e,handle);overlay.append(b);}
 function keyboard(e,handle){const delta={ArrowLeft:[-.01,0],ArrowRight:[.01,0],ArrowUp:[0,-.01],ArrowDown:[0,.01]}[e.key];if(!delta)return;e.preventDefault();e.stopPropagation();const pair=get();if(pair)setBox(api.resizeBox(api.cropBox(pair.c,pair.p),handle,delta[0]*(e.shiftKey?5:1),delta[1]*(e.shiftKey?5:1)),true);}
 overlay.onkeydown=e=>keyboard(e,'move');
 stage.onpointermove=e=>{if(!gesture||e.pointerId!==gesture.id)return;setBox(api.resizeBox(gesture.box,gesture.handle,(e.clientX-gesture.x)/gesture.w,(e.clientY-gesture.y)/gesture.h));};
 const finish=e=>{if(!gesture||e.pointerId!==gesture.id)return;gesture=null;void saveDeviceSelections();};
 stage.onpointerup=finish;stage.onpointercancel=finish;stage.onlostpointercapture=finish;
 const reset=button('Reset framing',()=>setBox({x:0,y:0,w:1,h:1},true));panel.append(reset);
 framingView={raw,stage,cropId:crop.id};sync();
}
function paintFraming(source){if(!framingView)return;const {raw,stage}=framingView,w=source.videoWidth||source.naturalWidth||source.width,h=source.videoHeight||source.naturalHeight||source.height;if(!w||!h)return;const width=Math.min(w,960),height=Math.max(1,Math.round(h*width/w));if(raw.width!==width||raw.height!==height){raw.width=width;raw.height=height;}stage.style.aspectRatio=width+'/'+height;raw.getContext('2d').drawImage(source,0,0,width,height);}
function attachPreview(){if(previewRaf||!channel)return;const tick=()=>{previewRaf=0;if(!channel)return;if(!root.getClientRects().length){previewRaf=requestAnimationFrame(tick);return;}const source=options.input(channel);preview.hidden=!source;if(source){paintFraming(source);const frame=options.process(source,channel),w=frame.videoWidth||frame.naturalWidth||frame.width||640,h=frame.videoHeight||frame.naturalHeight||frame.height||360;const width=Math.min(640,w),height=Math.round(h*width/w);if(preview.width!==width||preview.height!==height){preview.width=width;preview.height=height;}const ctx=preview.getContext('2d');ctx.clearRect(0,0,width,height);ctx.filter=frame===source?api.filter(chain()):'none';ctx.drawImage(frame,0,0,width,height);ctx.filter='none';}status.textContent=window.videoFrameEffects.error(options.key(channel))||(source?'Live source preview':'Source not available');previewRaf=requestAnimationFrame(tick);};previewRaf=requestAnimationFrame(tick);}
return {refresh:attachPreview,selectChannel(id){const next=options.identity?options.identity(id):id;if(id===channel&&identity===next){attachPreview();return;}menu.close(true);cancelDrag();channel=id;identity=next;selected='';const token=++epoch;render();attachPreview();if(id&&options.open)void options.open(id).then(()=>{if(token===epoch)attachPreview();}).catch(e=>{if(token===epoch)status.textContent=e.message;});},close(){menu.close(true);cancelDrag();epoch++;channel='';identity=null;selected='';cancelAnimationFrame(previewRaf);previewRaf=0;preview.hidden=true;render();}};
}
window.videoEffectRackUi=createRack(document.getElementById('video-effects-rack'),{
 chain:id=>api.forDevice(selectedDevices.videoEffects,id),save:(id,c,commit)=>{const previous=api.forDevice(selectedDevices.videoEffects,id);selectedDevices.videoEffects=api.withChain(selectedDevices.videoEffects,id,c);syncHardwareZoom(id,previous);if(typeof syncHardwareResolution==='function')void syncHardwareResolution(id,previous);window.deviceCards?.updateCounts();if(commit)void saveDeviceSelections();},input:id=>cameraForLayer({deviceId:id}),process:(source,id)=>processedCamera(source,id),open:openCameraInput,key:id=>id,expand:()=>window.deviceCards?.expandEditor()
});
const findLayer=id=>currentScene()?.layers?.find(l=>l.id===id);
window.sourceEffectRackUi=createRack(document.getElementById('source-effects-rack'),{
 local:true,identity:findLayer,chain:id=>findLayer(id)?.videoEffects||[],save:(id,c,commit)=>{const l=findLayer(id);if(!l)return;l.videoEffects=c;markSceneChanged();if(commit)persistScenes(true);},input:id=>{const l=findLayer(id);return l?sourceFxInput(l):null;},process:(source,id)=>{const l=findLayer(id);return l?window.videoFrameEffects.process(layerFxKey(l),source,l.videoEffects||[],false,l):source;},key:id=>{const l=findLayer(id);return l?layerFxKey(l):id;},open:async id=>{const l=findLayer(id);if(l?.type==='camera')await openCameraInput(l.deviceId||selectedDevices.cameraId||cameraIds()[0]);}
});
if(selectedLayer())window.sourceEffectRackUi.selectChannel(selectedLayer().id);
})();
