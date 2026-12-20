const actionConfirmDialog = document.getElementById('action-confirm');
const actionConfirmMessage = document.getElementById('action-confirm-message');
const actionConfirmAccept = document.getElementById('action-confirm-accept');

function chooseAction(message, acceptLabel, allowPrimary = true) {
  if (actionConfirmDialog.open) return Promise.resolve('cancel');
  const previousFocus = document.activeElement;
  actionConfirmMessage.textContent = message;
  actionConfirmAccept.textContent = acceptLabel;
  actionConfirmAccept.hidden = !allowPrimary;
  actionConfirmDialog.returnValue = 'cancel';
  return new Promise((resolve) => {
    actionConfirmDialog.addEventListener('close', () => {
      actionConfirmAccept.hidden = false;
      resolve(actionConfirmDialog.returnValue || 'cancel');
      if (previousFocus?.isConnected) previousFocus.focus();
    }, { once: true });
    window.streamMotion.openDialog(actionConfirmDialog);
  });
}
function confirmAction(message, acceptLabel) {
  return chooseAction(message, acceptLabel).then(value => value === 'confirm');
}


const tabs = [...document.querySelectorAll('.tab')];
const pages = [...document.querySelectorAll('.page')];
const instanceList = document.getElementById('instance-list');
const worshipStatus = document.getElementById('worship-status');
const headerStatus = document.querySelector('.header-status');
const preview = document.getElementById('program-preview');
const previewContext = preview.getContext('2d');
let programSocket = null;
let selectedInstanceKey = '';
let programFrame = null;
let pendingProgramFrame = null;
let decodingProgramFrame = false;
const previewEmpty = document.getElementById('preview-empty');
const previewState = document.getElementById('preview-state');
const sceneCameraPreview = document.getElementById('scene-camera-preview');
const sceneList = document.getElementById('scene-list');
const sceneMessage = document.getElementById('scene-message');
const customEditor = document.getElementById('custom-scene-editor');
const editorCanvas = document.getElementById('scene-editor-preview');
const editorContext = editorCanvas.getContext('2d');
const editorInteraction = document.getElementById('editor-interaction');
const editorSelection = document.getElementById('editor-selection');
const layerList = document.getElementById('layer-list');
const layerProperties = document.getElementById('layer-properties');
const imageCache = new Map();
const programReceivers = new Map();
const programReceiverHost = document.getElementById('program-receivers');
let selectedLayerId = '';
let sceneSaveQueue = Promise.resolve();
const instancesByKey = new Map();
const worshipStyleEditor = document.getElementById('worship-style-editor');
let worshipStyles = null;
let worshipStyleInstanceKey = '';
let worshipStyleSaveTimer = null;
let scenes = [];
let activeSceneId = 'camera-program';
let confirmedSceneId = 'camera-program';
let liveSceneSnapshot = null;
let liveProgramCanvas = null;
let liveProgramContext = null;
let programTransition=null;
let sceneChangesPending = false;
let previewArmedAt=0;
let thumbnailLastDraw = 0;
const sceneThumbnailCanvases = new Map();
function cloneSceneForLive(scene) {
  const clone = structuredClone(scene);
  if (clone?.custom) clone.layers = clone.layers.map(layer => ({ ...layer, id: 'live-' + layer.id }));
  return clone;
}
function refreshSceneIndicators(){
 const live=programScene(),preview=currentScene(),different=!!live&&live.id!==preview?.id;
 const apply=document.getElementById('apply-scene-live');
 if(apply)apply.hidden=!outputActive||!live||different||!sceneChangesPending;
 for(const card of sceneList.children){
  const onAir=live?.id===card.dataset.sceneId,armed=different&&card.dataset.sceneId===preview?.id;
  card.classList.toggle('scene-on-air',onAir);card.classList.toggle('scene-armed',armed);const hint=card.querySelector('.scene-take-hint');if(hint){hint.setAttribute('aria-hidden',String(!armed));if(hint.textContent!=='Click again to set as program')hint.textContent='Click again to set as program';}card.setAttribute('aria-label',card.querySelector('.scene-name').textContent+(armed?(outputActive?', preview. Activate again to go live':', preview. Activate again to set as program'):onAir?(outputActive?', live':', program'):''));
  const badge=card.querySelector('.scene-switch-badge');if(badge){const label=onAir?(outputActive?'LIVE':'PROGRAM'):'';badge.hidden=!label;if(badge.textContent!==label)badge.textContent=label;}
 }
 const status=document.getElementById('scene-program-status');
 if(status){const label=live?(outputActive?'Live: ':'Program: ')+live.name+(different?' | Preview: '+preview.name:''):'Offline preview';if(status.textContent!==label)status.textContent=label;}
}
function markSceneChanged() {
 sceneChangesPending=!!(outputActive&&liveSceneSnapshot&&JSON.stringify(cloneSceneForLive(currentScene()))!==JSON.stringify(liveSceneSnapshot));
 refreshSceneIndicators();
}
function applySceneChangesLive(scene=currentScene()) {
 if(!scene)return;if(outputActive&&liveSceneSnapshot&&liveSceneSnapshot.id!==scene.id)beginProgramTransition();confirmedSceneId=scene.id;
 liveSceneSnapshot=cloneSceneForLive(scene);
 sceneChangesPending=false;previewArmedAt=0;refreshSceneIndicators();updateProgramReceivers();updateMixGains();applyScene();
}

let selectedDevices = { cameraId: '', microphoneId: '' };
async function saveDeviceSelections() {
  try {
    await window.liturgiaStream.saveDevices(JSON.parse(JSON.stringify(selectedDevices)));return true;
  } catch (error) {
    for(const id of ['video-message','audio-message']){const message=document.getElementById(id);if(message)message.textContent='Could not save device selection: '+error.message;}
    return false;
  }
}

for(const tab of tabs){
 tab.addEventListener('click',()=>{
  const target=Array.from(pages).find(page=>page.id==='page-'+tab.dataset.page);
  if(!target)return;
  if(target.classList.contains('active')){if(window.sceneInterfaceMotion.isExiting())window.sceneInterfaceMotion.cancel();window.programPip.syncPage(target.id==='page-live');return;}
  if(target.id!=='page-live'&&document.getElementById('page-live').classList.contains('active'))window.programPip.detach();
  void window.sceneInterfaceMotion.transition('tabs',()=>{
    tabs.forEach(item=>item.classList.toggle('active',item===tab));
    pages.forEach(page=>page.classList.toggle('active',page===target));
    window.programPip.syncPage(target.id==='page-live');if(target.id!=='page-scenes')window.sourceInspector.hide();refreshSceneIndicators();
  });
 });
}

function currentScene() {
  return scenes.find((scene) => scene.id === activeSceneId) || scenes[0] || null;
}

function confirmedScene(){return scenes.find(scene=>scene.id===confirmedSceneId)||scenes[0]||null;}
function programScene(){return outputActive&&liveSceneSnapshot?liveSceneSnapshot:confirmedScene();}

function sceneHasSource(scene, type) {
  return scene?.custom ? scene.layers.some((layer) => layer.type === type && layer.visible) :
    type === 'program' ? !!scene?.programVisible : type === 'camera' ? !!scene?.cameraVisible : false;
}

function sendProgramSourceStyles(layer) {
  if(layer.type==='widgets')return;
  const receiver = programReceivers.get(layer.id);
  const signature=JSON.stringify(layer.sourceStyles||{});
  if (receiver?.ready&&receiver.styleSignature!==signature){receiver.styleSignature=signature;receiver.iframe.contentWindow.postMessage({
    type: 'liturgia-stream-styles', layerId: layer.id, styles: layer.sourceStyles || {}
  }, receiver.origin);}
}

function receiverLayers(){
  const scene=currentScene(),program=programScene(),warm=outputActive&&scene?.id!==program?.id?cloneSceneForLive(scene):null;
  return [program,programTransition?.oldScene,scene,warm]
    .filter(item => item?.custom)
    .flatMap(item => item.layers.filter(layer => layer.type==='program' && layer.visible));
}
const widgetFrames=new Map(),widgetRequests=new Map();
function syncWidgetReceivers(){
 const size=logicalSize(),candidates=[programScene(),programTransition?.oldScene,currentScene()].filter(s=>s?.custom).flatMap(s=>s.layers.filter(l=>l.type==='widgets'&&l.visible));
 const requested=[...new Map(candidates.reverse().map(l=>[l.id,l])).values()].map(l=>({id:l.id,key:selectedInstanceKey,width:size.width,height:size.height,widget:window.widgetConfig.normalize(l.widget)}));
 const keep=new Set(requested.map(r=>r.id));for(const [id,f] of widgetFrames)if(!keep.has(id)){f.close();widgetFrames.delete(id);}
 widgetRequests.clear();for(const r of requested)widgetRequests.set(r.id,r);
 window.liturgiaStream.syncWidgets(requested);
}
window.liturgiaStream.onWidgetFrame(async data=>{try{if(!widgetRequests.has(data.id))return;const frame=await createImageBitmap(new Blob([data.png],{type:'image/png'}));if(!widgetRequests.has(data.id)){frame.close();return;}const first=!widgetFrames.has(data.id);widgetFrames.get(data.id)?.close();widgetFrames.set(data.id,frame);if(first)applyScene();}catch(e){console.warn("Widget frame decode failed",e?.message||String(e));}finally{window.liturgiaStream.ackWidget(data.id);}});
function updateProgramReceivers() {
  syncWidgetReceivers();
  const instance=instancesByKey.get(selectedInstanceKey);
  const candidates=instance?.url?receiverLayers():[];
  const requested=[...new Map(candidates.slice().reverse().map(layer=>[layer.id,layer])).values()];
  const keep = new Set(requested.map((layer) => layer.id));
  for (const [id, receiver] of programReceivers) {
    const layer = requested.find((item) => item.id === id);
    if (keep.has(id) && receiver.key === selectedInstanceKey && receiver.transparent === !!layer.transparent) continue;
    receiver.frame?.close();
    receiver.iframe.remove();
    programReceivers.delete(id);
  }
  if (!instance) return;
  const origin = new URL(instance.url).origin;
  for (const layer of requested) {
    if (programReceivers.has(layer.id)) {
      sendProgramSourceStyles(layer);
      continue;
    }
    const iframe = document.createElement('iframe');
    iframe.title = `Worship source ${layer.name}`;
    iframe.setAttribute('aria-hidden', 'true');
    const receiver = { iframe, origin, key: selectedInstanceKey, transparent: !!layer.transparent, ready: false, frame: null };
    programReceivers.set(layer.id, receiver);
    programReceiverHost.append(iframe);
    const options = new URLSearchParams({ stream: '1', layer: layer.id });
    if (layer.type === 'widgets') options.set('widgetOnly','1');
    if (layer.transparent || layer.type === 'widgets') { options.set('t', '1'); options.set('c', '1'); }
    iframe.src = `${instance.url}?${options}`;
  }
}

window.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || !['liturgia-stream-ready', 'liturgia-stream-frame', 'liturgia-stream-error'].includes(data.type)) return;
  const receiver = programReceivers.get(data.layerId);
  if (!receiver || event.source !== receiver.iframe.contentWindow || event.origin !== receiver.origin) {
    data.frame?.close?.();
    return;
  }
  if (data.type === 'liturgia-stream-ready') {
    receiver.ready = true;receiver.styleSignature=undefined;
    const layer = receiverLayers().find(item=>item.id===data.layerId);
    if (layer) sendProgramSourceStyles(layer);
  } else if (data.type === 'liturgia-stream-frame' && data.frame instanceof ImageBitmap) {
    receiver.frame?.close();
    receiver.frame = data.frame;
    applyScene();
  } else if (data.type === 'liturgia-stream-error') {
    sceneMessage.textContent = `Worship source: ${data.message}`;
  }
});

function selectedLayer() {
  return currentScene()?.layers?.find((layer) => layer.id === selectedLayerId) || null;
}

function applyScene() {
  const scene = programScene();
  if(currentScene()!==scene)void syncSceneCameras(currentScene());
  if (!scene) return;
  const hasProgram = sceneHasSource(scene, 'program') && (scene.custom
    ? scene.layers.some((layer) => layer.visible && layer.type === 'program' &&
      ((programSocket?.readyState===WebSocket.OPEN && programReceivers.get(layer.id)?.frame) ||
       (layer.offlineMode==='preserve' && offlineProgramImages.get(layer.id)) ||
       (layer.offlineMode==='placeholder' && layer.offlineText)))
    : !!programFrame);
  const hasCamera=scene.custom?scene.layers.some(l=>l.visible&&l.type==='camera'&&(cameraForLayer(l)||window.wirelessCameras?.find(l.deviceId||selectedDevices.cameraId||cameraIds()[0]))):sceneHasSource(scene,'camera')&&!!cameraStream;void syncSceneCameras(scene);
  const hasOther = scene.custom && scene.layers.some((layer) => layer.visible && (layer.type === 'text' || layer.type === 'widgets' || (layer.type === 'image' && imageCache.get(layer.imagePath)?.complete)));
  preview.hidden = !outputActive && !programTransition && !hasProgram && !hasCamera && !hasOther;
  sceneCameraPreview.hidden = true;
  previewEmpty.hidden = outputActive || !!programTransition || hasProgram || hasCamera || hasOther;
  previewState.textContent = scene.name;
  if (!hasProgram && !hasCamera && !hasOther) {
    const needsProgram = sceneHasSource(scene, 'program');
    previewEmpty.querySelector('h2').textContent = needsProgram ? '' : sceneHasSource(scene, 'camera') ? 'Choose a camera' : 'Add a layer';
    previewEmpty.querySelector('p').textContent = needsProgram
      ? ''
      : sceneHasSource(scene, 'camera') ? 'Choose a camera on the Video Devices tab to preview this scene.' : 'Add a layer on the Scenes tab.';
  }
}

function drawContain(ctx, source, x, y, width, height) {
  const sourceWidth = source.videoWidth || source.width;
  const sourceHeight = source.videoHeight || source.height;
  if (!sourceWidth || !sourceHeight) return;
  const scale = Math.min(width / sourceWidth, height / sourceHeight);
  const drawWidth = sourceWidth * scale;
  const drawHeight = sourceHeight * scale;
  ctx.drawImage(source, x + (width - drawWidth) / 2, y + (height - drawHeight) / 2, drawWidth, drawHeight);
}

function drawCover(ctx, source, x, y, width, height) {
  const sourceWidth = source.videoWidth || source.width;
  const sourceHeight = source.videoHeight || source.height;
  if (!sourceWidth || !sourceHeight) return;
  const scale = Math.max(width / sourceWidth, height / sourceHeight);
  const cropWidth = width / scale;
  const cropHeight = height / scale;
  ctx.drawImage(source, (sourceWidth - cropWidth) / 2, (sourceHeight - cropHeight) / 2, cropWidth, cropHeight, x, y, width, height);
}

function cameraEffectFilter(id){
 return window.streamVideoEffects.filter(window.streamVideoEffects.forDevice(selectedDevices.videoEffects,id));
}
function processedCamera(source,id,force=false,target=logicalSize()){const chain=window.streamVideoEffects.forDevice(selectedDevices.videoEffects,id);const key=id+':'+(target.width/target.height).toFixed(5);return window.videoFrameEffects.process(key,source,chain,force,target);}
function drawCameraCover(ctx,source,id,x,y,w,h){
 ctx.save();try{const frame=processedCamera(source,id,false,{width:w,height:h});ctx.filter=frame===source?cameraEffectFilter(id):'none';drawCover(ctx,frame,x,y,w,h);}finally{ctx.restore();}
}
const layerFxKeys=new WeakMap(),textFxCanvases=new WeakMap();let nextLayerFxKey=0;
function layerFxKey(layer){if(!layerFxKeys.has(layer))layerFxKeys.set(layer,'layer-fx:'+ ++nextLayerFxKey);return layerFxKeys.get(layer);}
function sourceFxInput(layer){
 if(layer.type==='text'){
  let c=textFxCanvases.get(layer);if(!c){c=document.createElement('canvas');textFxCanvases.set(layer,c);}
  const w=Math.max(1,Math.min(1920,Math.round(layer.width))),h=Math.max(1,Math.min(1080,Math.round(layer.height)));if(c.width!==w||c.height!==h){c.width=w;c.height=h;}
  const ctx=c.getContext('2d');ctx.clearRect(0,0,w,h);ctx.save();ctx.scale(w/layer.width,h/layer.height);ctx.fillStyle=layer.color;ctx.font='600 '+layer.fontSize+'px "Segoe UI", sans-serif';ctx.textBaseline='top';layer.text.split('\n').forEach((line,i)=>ctx.fillText(line,12-layer.panX*5,12-layer.panY*5+i*layer.fontSize*1.2));ctx.restore();return c;
 }
 const incoming=layer.type==='widgets'?(layer.widget?.mode==='independent'||programSocket?.readyState===WebSocket.OPEN?widgetFrames.get(layer.id):null):layer.type==='program'&&programSocket?.readyState===WebSocket.OPEN?programReceivers.get(layer.id)?.frame:null;
 if(layer.type==='program'&&incoming)rememberProgramFrame(layer,incoming);
 if(layer.type==='camera'){const id=layer.deviceId||selectedDevices.cameraId||cameraIds()[0],source=cameraForLayer(layer);return source?processedCamera(source,id,true,layer):null;}
 const source=incoming||(layer.type==='program'&&layer.offlineMode==='preserve'?offlineProgramImages.get(layer.id):null)||(layer.type==='image'?imageCache.get(layer.imagePath):null);
 return source&&(layer.type!=='image'||source.complete)?source:null;
}
const widgetVisibility=new Map();
function widgetMotion(layer,now=performance.now()){
 const w=window.widgetConfig.normalize(layer.widget);
 if(w.mode!=='independent'){widgetVisibility.delete(layer.id);return {alpha:1,y:0,scale:1};}
 const shown=w.shown;let state=widgetVisibility.get(layer.id);
 if(!state){state={shown,from:shown?1:0,to:shown?1:0,at:now,animation:shown?w.entry:w.exit};widgetVisibility.set(layer.id,state);}
 const value=()=>state.animation==='none'?state.to:state.from+(state.to-state.from)*Math.min(1,Math.max(0,(now-state.at)/260));
 if(state.shown!==shown){state={shown,from:value(),to:shown?1:0,at:now,animation:shown?w.entry:w.exit};widgetVisibility.set(layer.id,state);}
 const p=value(),a=state.animation;
 return {alpha:p,y:a==='slide-up'?-(1-p)*layer.height*.12:a==='slide-down'?(1-p)*layer.height*.12:0,scale:a==='scale'?.9+.1*p:1};
}
function drawCustomLayer(ctx, layer) {
  if (!layer.visible) return;
  ctx.save();
  const motion=layer.type==='widgets'?widgetMotion(layer):{alpha:1,y:0,scale:1};
  ctx.globalAlpha = layer.opacity*motion.alpha;
  if(motion.alpha<=0){ctx.restore();return;}
  if(motion.y||motion.scale!==1){ctx.translate(layer.x+layer.width/2,layer.y+layer.height/2+motion.y);ctx.scale(motion.scale,motion.scale);ctx.translate(-layer.x-layer.width/2,-layer.y-layer.height/2);}
  ctx.filter = `brightness(${layer.brightness ?? 100}%) contrast(${layer.contrast ?? 100}%) saturate(${layer.saturation ?? 100}%) hue-rotate(${layer.hue ?? 0}deg)`;
  ctx.beginPath();
  ctx.rect(layer.x, layer.y, layer.width, layer.height);
  ctx.clip();
  const chain=layer.videoEffects||[],hasFx=chain.some(window.streamVideoEffects.active);
  if(hasFx){
   const input=sourceFxInput(layer);
   if(input){const frame=window.videoFrameEffects.process(layerFxKey(layer),input,chain,true,layer);
    if(frame===input)ctx.filter=window.streamVideoEffects.combine(window.streamVideoEffects.filter(chain),ctx.filter);
    if(layer.type==='text'){ctx.drawImage(frame,layer.x,layer.y,layer.width,layer.height);ctx.restore();return;}
    const sw=frame.videoWidth||frame.naturalWidth||frame.width,sh=frame.videoHeight||frame.naturalHeight||frame.height;
    const left=Math.min(layer.cropLeft,.99-layer.cropRight),top=Math.min(layer.cropTop,.99-layer.cropBottom),rw=Math.max(1,sw*(1-left-layer.cropRight)),rh=Math.max(1,sh*(1-top-layer.cropBottom)),cw=rw/layer.zoom,ch=rh/layer.zoom,sx=sw*left+(rw-cw)*(.5+layer.panX/200),sy=sh*top+(rh-ch)*(.5+layer.panY/200);
    const k=Math.min(layer.width/cw,layer.height/ch),dw=cw*k,dh=ch*k;ctx.drawImage(frame,sx,sy,cw,ch,layer.x+(layer.width-dw)/2,layer.y+(layer.height-dh)/2,dw,dh);ctx.restore();return;
   }
  }
  if (layer.type === 'text') {
    ctx.fillStyle = layer.color;
    ctx.font = `600 ${layer.fontSize}px "Segoe UI", sans-serif`;
    ctx.textBaseline = 'top';
    const lines = layer.text.split('\n');
    lines.forEach((line, index) => ctx.fillText(line, layer.x + 12 - layer.panX * 5, layer.y + 12 - layer.panY * 5 + index * layer.fontSize * 1.2));
  } else {
    const incoming=layer.type==='widgets'?(layer.widget?.mode==='independent'||programSocket?.readyState===WebSocket.OPEN?widgetFrames.get(layer.id):null):layer.type === 'program' && programSocket?.readyState===WebSocket.OPEN
      ? programReceivers.get(layer.id)?.frame : null;
    if (layer.type === 'program' && incoming) rememberProgramFrame(layer,incoming);
    let source = incoming || (layer.type==='program' && layer.offlineMode==='preserve' ? offlineProgramImages.get(layer.id) : null) || (layer.type === 'camera' ?
      cameraForLayer(layer) : layer.type==='image'?imageCache.get(layer.imagePath):null);
    if(source&&layer.type==='camera'){const id=layer.deviceId||selectedDevices.cameraId||cameraIds()[0],frame=processedCamera(source,id,false,layer);if(frame===source)ctx.filter=window.streamVideoEffects.combine(cameraEffectFilter(id),ctx.filter);source=frame;}
    if (!source && layer.type==='camera' && window.wirelessCameras?.is(layer.deviceId||selectedDevices.cameraId||cameraIds()[0])) {ctx.fillStyle='#000';ctx.fillRect(layer.x,layer.y,layer.width,layer.height);}
    if (!source && layer.type==='program' && layer.offlineMode==='placeholder' && layer.offlineText) {
      ctx.fillStyle='#ffffff';ctx.font='600 52px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
      ctx.fillText(layer.offlineText,layer.x+layer.width/2,layer.y+layer.height/2,layer.width-32);
    }
    if (source && (layer.type !== 'image' || source.complete)) {
      const sourceWidth = source.videoWidth || source.width;
      const sourceHeight = source.videoHeight || source.height;
      const left = Math.min(layer.cropLeft, .99 - layer.cropRight);
      const top = Math.min(layer.cropTop, .99 - layer.cropBottom);
      const remainingWidth = Math.max(1, sourceWidth * (1 - left - layer.cropRight));
      const remainingHeight = Math.max(1, sourceHeight * (1 - top - layer.cropBottom));
      const sampleWidth = Math.max(1, remainingWidth / layer.zoom);
      const sampleHeight = Math.max(1, remainingHeight / layer.zoom);
      const sampleX = sourceWidth * left + (remainingWidth - sampleWidth) * (.5 + layer.panX / 200);
      const sampleY = sourceHeight * top + (remainingHeight - sampleHeight) * (.5 + layer.panY / 200);
      const scale=Math.min(layer.width/sampleWidth,layer.height/sampleHeight),dw=sampleWidth*scale,dh=sampleHeight*scale;ctx.drawImage(source,sampleX,sampleY,sampleWidth,sampleHeight,layer.x+(layer.width-dw)/2,layer.y+(layer.height-dh)/2,dw,dh);
    }
  }
  ctx.restore();
}

function beginProgramTransition(){
 if(!liveProgramCanvas||!liveProgramCanvas.width)return;
 const previous=document.createElement('canvas');previous.width=liveProgramCanvas.width;previous.height=liveProgramCanvas.height;previous.getContext('2d').drawImage(liveProgramCanvas,0,0);
 programTransition={previous,oldScene:programTransition?null:liveSceneSnapshot,exit:window.sceneTransitions.normalize(liveSceneSnapshot?.transition),start:null,deadline:performance.now()+1000};
}
const transitionBuffers=new WeakMap();
function transitionImage(ctx,scene,slot,w,h){
 let buffers=transitionBuffers.get(ctx);if(!buffers){buffers={};transitionBuffers.set(ctx,buffers);}
 let c=buffers[slot];if(!c)c=buffers[slot]=document.createElement('canvas');
 const width=Math.max(1,ctx.canvas.width),height=Math.max(1,ctx.canvas.height);
 if(c.width!==width||c.height!==height){c.width=width;c.height=height;}
 const bc=c.getContext('2d');bc.setTransform(width/w,0,0,height/h,0,0);paintSceneContent(bc,scene,w,h);return c;
}
function drawTransitionImage(ctx,image,f,w,h){
 ctx.save();ctx.globalAlpha=f.alpha;
 if(f.clip){ctx.beginPath();ctx.rect(f.clip.x,f.clip.y,f.clip.w,f.clip.h);ctx.clip();}
 ctx.translate(w/2+f.x,h/2+f.y);ctx.scale(f.scale,f.scale);ctx.drawImage(image,-w/2,-h/2,w,h);ctx.restore();
}
function paintScene(ctx,scene){
 const r=logicalSize(ctx===liveProgramContext?ctx.canvas:sceneFormat),w=r.width,h=r.height,T=window.sceneTransitions;
 ctx.save();ctx.setTransform(ctx.canvas.width/w,0,0,ctx.canvas.height/h,0,0);
 try{
 const t=programTransition;if(!outputActive||!t||(ctx!==liveProgramContext&&ctx!==previewContext)){paintSceneContent(ctx,scene,w,h);return;}
 const enter=T.normalize(scene?.transition),exit=t.exit,now=performance.now();
 if(t.start===null){
 const missing=scene?.custom&&scene.layers.some(l=>l.visible&&(l.type==='program'&&programSocket?.readyState===WebSocket.OPEN&&!programReceivers.get(l.id)?.frame||l.type==='widgets'&&(l.widget?.mode==='independent'||programSocket?.readyState===WebSocket.OPEN)&&!widgetFrames.get(l.id)));
 if(missing&&now<t.deadline){ctx.drawImage(t.previous,0,0,w,h);return;}t.start=now;updateMixGains();
 }
 const a=T.duration(enter.entry,enter.entryMs),b=T.duration(exit.exit,exit.exitMs),elapsed=now-t.start;
 if(elapsed>=Math.max(a,b)){programTransition=null;queueMicrotask(()=>{updateProgramReceivers();applyScene();});paintSceneContent(ctx,scene,w,h);return;}
 const incoming=transitionImage(ctx,scene,'next',w,h),outgoing=t.oldScene?transitionImage(ctx,t.oldScene,'old',w,h):t.previous;
 ctx.fillStyle='#000';ctx.fillRect(0,0,w,h);
 const f=T.sample(enter.entry,a?T.progress(elapsed,a):1,true,w,h),g=T.sample(exit.exit,b?T.progress(elapsed,b):1,false,w,h);
 if(enter.entry==='none'){drawTransitionImage(ctx,incoming,f,w,h);drawTransitionImage(ctx,outgoing,g,w,h);}else{drawTransitionImage(ctx,outgoing,g,w,h);drawTransitionImage(ctx,incoming,f,w,h);}
 }finally{ctx.restore();}
}
function paintSceneContent(ctx, scene,W,H) {
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  if (!scene) return;
  if (scene.custom) {
    for (const layer of scene.layers) drawCustomLayer(ctx, layer);
    return;
  }
  const programActive = scene.programVisible && programFrame;
  const legacyCamera=cameraForLayer({deviceId:selectedDevices.cameraId});
  const cameraActive = scene.cameraVisible && legacyCamera;
  if (programActive) drawContain(ctx, programFrame, 0, 0, W, H);
  else if (cameraActive) drawCameraCover(ctx, legacyCamera, selectedDevices.cameraId, 0, 0, W, H);
  if (programActive && cameraActive) {
    const width = Math.round(W * .32);
    const height = Math.round(width * 9 / 16);
    const x = W - width - 96;
    const y = 54;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.55)';
    ctx.shadowBlur = 24;
    ctx.fillStyle = '#fff';
    ctx.fillRect(x - 4, y - 4, width + 8, height + 8);
    ctx.restore();
    drawCameraCover(ctx, legacyCamera, selectedDevices.cameraId, x, y, width, height);
  }
}

let lastOperatorPreviewPaint=0,sceneScrollUntil=0;
const scenesPage=document.getElementById('page-scenes');
scenesPage.addEventListener('scroll',()=>{sceneScrollUntil=performance.now()+160;},{capture:true,passive:true});
function paintOperatorPreview(canvas,context,scene){
  if(!canvas.getClientRects().length)return;
  const rect=canvas.getBoundingClientRect(),format=sceneFormat||{width:1920,height:1080},dpr=window.devicePixelRatio||1;
  const scale=Math.min(1,rect.width*dpr/format.width,rect.height*dpr/format.height);
  if(scale<=0)return;
  const width=Math.max(1,Math.round(format.width*scale)),height=Math.max(1,Math.round(format.height*scale));
  if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
  paintScene(context,scene);
}
function drawPreview() {
  const scene=currentScene(),now=performance.now();
  const scrolling=scenesPage.classList.contains('active')&&now<sceneScrollUntil;
  const encodingBusy=!!outputActive||!!window.__liturgiaBenchmarkRunning;
  const period=1000/Math.min(scrolling||encodingBusy?12:30,Math.max(5,sceneFormat?.fps||30));
  if(now-lastOperatorPreviewPaint>=period){
    lastOperatorPreviewPaint=now-((now-lastOperatorPreviewPaint)%period);
    paintOperatorPreview(preview,previewContext,programScene());
    if(scene?.custom&&!customEditor.hidden&&editorCanvas.getClientRects().length)paintOperatorPreview(editorCanvas,editorContext,scene);
  }
  if(!outputActive)restreamComment=null;
  if (!encodingBusy&&!scrolling&&scenesPage.classList.contains('active')&&now-thumbnailLastDraw>500) {
    thumbnailLastDraw = now;
    for (const item of scenes) {
      const thumbnail = sceneThumbnailCanvases.get(item.id);
      if (!thumbnail || !thumbnail.getClientRects().length) continue;
      const bounds=thumbnail.getBoundingClientRect(),dock=sceneList.getBoundingClientRect();if(bounds.bottom<=dock.top||bounds.top>=dock.bottom)continue;
      const context = thumbnail.getContext('2d');
      context.save();
      paintScene(context, item); context.restore();
    }
  }
  requestAnimationFrame(drawPreview);
}

function acceptProgramFrame(blob) {
  pendingProgramFrame = { blob, instanceKey: selectedInstanceKey };
  if (decodingProgramFrame) return;
  decodingProgramFrame = true;
  const decodeLatest = async () => {
    while (pendingProgramFrame) {
      const pending = pendingProgramFrame;
      pendingProgramFrame = null;
      try {
        const nextFrame = await createImageBitmap(pending.blob);
        if (pending.instanceKey !== selectedInstanceKey) {
          nextFrame.close();
          continue;
        }
        const previousFrame = programFrame;
        programFrame = nextFrame;
        if (previousFrame) previousFrame.close();
        applyScene();
      } catch (error) {
        console.warn('Could not decode a Worship Program frame:', error);
      }
    }
    decodingProgramFrame = false;
  };
  void decodeLatest();
}

function renderScenes() {
  const savedScroll=sceneList.scrollTop;const focusedScene=document.activeElement?.closest(".scene-card")?.dataset.sceneId;
  sceneList.replaceChildren();
  sceneThumbnailCanvases.clear();
  for (const scene of scenes) {
    const button = document.createElement('button');
    button.className = 'scene-card button secondary';button.dataset.sceneId=scene.id;
    button.classList.toggle('active', scene.id === activeSceneId);
    button.setAttribute('aria-pressed', scene.id === activeSceneId ? 'true' : 'false');
    const name = document.createElement('span');
    name.className = 'scene-name';
    name.textContent = scene.name;
    const sources = document.createElement('span');
    sources.className = 'scene-sources';
    sources.textContent = scene.custom
      ? `${scene.layers.length} layer${scene.layers.length === 1 ? '' : 's'} · Custom`
      : [scene.cameraVisible ? 'Camera' : '', scene.programVisible ? 'Liturgia Program' : ''].filter(Boolean).join(' + ') || 'No sources';
    const thumbnail = document.createElement('canvas');
    thumbnail.className = 'scene-thumbnail';
    const size=logicalSize();thumbnail.width=Math.max(1,Math.round(size.width/10));thumbnail.height=Math.max(1,Math.round(size.height/10));
    thumbnail.setAttribute('aria-hidden', 'true');
    sceneThumbnailCanvases.set(scene.id, thumbnail);
    const badge=document.createElement('span');badge.className='scene-switch-badge';badge.hidden=true;const frame=document.createElement('span');frame.className='scene-thumb-frame';const hint=document.createElement('span');hint.className='scene-take-hint';hint.textContent='Click again to set as program';hint.setAttribute('aria-hidden','true');frame.append(thumbnail,hint);button.append(frame,name,sources,badge);
    button.addEventListener('click', (event) => selectScene(scene.id,event));
    sceneList.append(button);
  }
  applyScene();
  renderCustomEditor();
  updateProgramReceivers();
  refreshSceneIndicators();
  sceneList.scrollTop=savedScroll;
  if(focusedScene){const button=[...sceneList.children].find(b=>b.dataset.sceneId===focusedScene);button?.focus({preventScroll:true});}
}

async function takeSceneImmediately(sceneId){
 const scene=scenes.find(s=>s.id===sceneId);if(!scene)return;
 window.sceneInterfaceMotion?.cancel();
 activeSceneId=sceneId;selectedLayerId='';applySceneChangesLive(scene);renderScenes();
 sceneMessage.textContent=(outputActive?'Live: ':'Program: ')+scene.name;
 if(outputActive)streamStatusDetail.textContent='Live program switched to '+scene.name+'.';
 await persistScenes(true);
}
let lastSceneClick=null;
async function selectScene(sceneId,event) {
 const now=performance.now(),rapid=event?.detail>0&&lastSceneClick?.id===sceneId&&now-lastSceneClick.at<=500;
 lastSceneClick=event?.detail>0?{id:sceneId,at:now}:null;
 if(event?.detail>=2||rapid){lastSceneClick=null;await takeSceneImmediately(sceneId);return;}
 const selected=scenes.find(scene=>scene.id===sceneId);if(!selected)return;
 if(sceneId===activeSceneId){
  if(window.sceneInterfaceMotion?.isExiting()){window.sceneInterfaceMotion.cancel();return;}
  if(programScene()?.id!==sceneId&&performance.now()-previewArmedAt>=250&&(!event||event.detail<2)){
   applySceneChangesLive();sceneMessage.textContent=(outputActive?'Live: ':'Program: ')+selected.name;if(outputActive)streamStatusDetail.textContent='Live program switched to '+selected.name+'.';await persistScenes(true);
  }
  return;
 }
 const committed=await window.sceneInterfaceMotion.transition('scene',()=>{activeSceneId=sceneId;previewArmedAt=performance.now();selectedLayerId='';renderScenes();markSceneChanged();});
 if(!committed||activeSceneId!==sceneId)return;
 sceneMessage.textContent=programScene()?.id!==sceneId?'Previewing '+selected.name+(outputActive?'. Click again to take live.':'. Click again to set as program.'):'Selected '+selected.name+'.';
 await persistScenes(true);
}

function newLayer(type) {
  const base = { id: crypto.randomUUID(), type, name: { program: 'Liturgia Program', widgets: 'Worship Widgets', camera: 'Camera', image: 'Image', text: 'Text' }[type],
    x: 0, y: 0, width: logicalSize().width, height: logicalSize().height, cropLeft: 0, cropTop: 0, cropRight: 0, cropBottom: 0,
    panX: 0, panY: 0, zoom: 1, opacity: 1, brightness: 100, contrast: 100, saturation: 100, hue: 0, videoEffects: [], visible: true, locked: false,
    text: type === 'text' ? 'Your text' : '', fontSize: 72, color: '#ffffff', imagePath: '', transparent: false, sourceStyles: {} };
  if (type === 'widgets') Object.assign(base, { x: 0, y: 0, width: logicalSize().width, height: logicalSize().height, transparent: true });
  if (type === 'program') Object.assign(base, { offlineMode: 'none', offlineText: '' });
  if(type==='camera'){const {width:w,height:h}=logicalSize(),cw=Math.round(Math.min(w/3,h*.6)),ch=Math.round(cw*9/16);Object.assign(base,{x:Math.round(w*.932)-cw,y:Math.round(h/18),width:cw,height:ch});}
  if(type==='text'){const {width:w,height:h}=logicalSize();Object.assign(base,{x:Math.round(w/12),y:Math.round(h*820/1080),width:Math.round(w*5/6),height:Math.round(h*150/1080)});}
  return base;
}

function persistScenes(quiet=false) {
  markSceneChanged();
  // Serialize edits so an earlier disk write cannot overwrite a newer drag or field change.
  const snapshot = JSON.parse(JSON.stringify(scenes));
  const sceneId = confirmedScene()?.id||activeSceneId;
  sceneSaveQueue = sceneSaveQueue.catch(() => {}).then(async () => {
    await window.liturgiaStream.saveScenes(snapshot, sceneId);
    if(!quiet)sceneMessage.textContent = 'Scene saved.';
  }).catch((error) => { sceneMessage.textContent = `Could not save scene: ${error.message}`; });
  return sceneSaveQueue;
}

function loadLayerImage(imagePath) {
  if (!imagePath || imageCache.has(imagePath)) return;
  const image = new Image();
  imageCache.set(imagePath, image);
  window.liturgiaStream.readLayerImage(imagePath).then((url) => { image.src = url; image.onload = applyScene; })
    .catch((error) => { imageCache.delete(imagePath); sceneMessage.textContent = `Could not load image: ${error.message}`; });
}

function updateSelectionOutline() {
  const layer = selectedLayer();
  editorSelection.hidden = !layer || !layer.visible;
  if (!layer || !layer.visible) return;
  const size=logicalSize();const scaleX=100/size.width,scaleY=100/size.height;
  Object.assign(editorSelection.style, {
    left: `${layer.x * scaleX}%`, top: `${layer.y * scaleY}%`,
    width: `${layer.width * scaleX}%`, height: `${layer.height * scaleY}%`
  });
}

const offlineProgramImages=new Map();
const offlineFrameSavedAt=new Map();
const offlineCaptureCanvas=document.createElement('canvas');
offlineCaptureCanvas.width=1280;offlineCaptureCanvas.height=720;
const offlineCaptureCtx=offlineCaptureCanvas.getContext('2d');
async function loadOfflineProgramFrame(layer) {
  if(offlineProgramImages.has(layer.id))return;
  offlineProgramImages.set(layer.id,null);
  try {
    const uri=await window.liturgiaStream.loadOfflineProgramFrame(layer.id);
    if(!uri)return;
    const image=new Image();
    image.onload=()=>{offlineProgramImages.set(layer.id,image)};
    image.src=uri;
  }catch(error){console.warn('Offline frame read failed:',error.message)}
}
function rememberProgramFrame(layer,frame) {
  if(layer.offlineMode!=='preserve')return;
  const now=Date.now();
  if(now-(offlineFrameSavedAt.get(layer.id)||0)<8000)return;
  offlineFrameSavedAt.set(layer.id,now);
  try {
    offlineCaptureCtx.clearRect(0,0,1280,720);
    offlineCaptureCtx.drawImage(frame,0,0,1280,720);
    const uri=offlineCaptureCanvas.toDataURL('image/webp',.72);
    const img=new Image();
    img.onload=()=>offlineProgramImages.set(layer.id,img);
    img.src=uri;
    void window.liturgiaStream.saveOfflineProgramFrame(layer.id,uri).catch(e=>console.warn('Offline frame save:',e.message));
  } catch(error) {console.warn('Offline capture:',error.message)}
}
const offlineEditor=document.getElementById('offline-program-dialog');
let offlineEditorLayerId=null;
function editOfflineProgramLayer(id){
  const layer=currentScene()?.layers?.find(item=>item.id===id);
  if(!layer || layer.type!=='program')return;
  offlineEditorLayerId=id;
  document.getElementById('offline-program-mode').value=layer.offlineMode||'none';
  document.getElementById('offline-program-text').value=layer.offlineText||'';
  window.streamMotion.openDialog(offlineEditor);
}
document.getElementById('offline-program-close').onclick=()=>window.streamMotion.closeDialog(offlineEditor);
document.getElementById('offline-program-save').onclick=()=>{
  const layer=currentScene()?.layers?.find(item=>item.id===offlineEditorLayerId);
  if(!layer)return;
  layer.offlineMode=document.getElementById('offline-program-mode').value;
  layer.offlineText=document.getElementById('offline-program-text').value.slice(0,500);
  if(layer.offlineMode==='preserve')void loadOfflineProgramFrame(layer);
  window.streamMotion.closeDialog(offlineEditor);
  void persistScenes();
};

const programPicker = document.getElementById('program-display-picker');
const programStyleDialog = document.getElementById('program-style-dialog');
const programStyleFrame = document.getElementById('program-style-frame');
let programProfiles = [];
let programProfileOwnerKey = '';
let programPickerLayerId = null;
let editingProgramLayerId = null;
let editingProgramRevision = null;
let programProfileRefreshBusy = false;
let programProfilePollingTimer = null;

function profileServiceKey() {
  const chosen=instancesByKey.get(selectedInstanceKey);
  if(chosen?.styleAvailable)return selectedInstanceKey;
  const primary=[...instancesByKey.values()].find(item=>item.displayId==='0'&&item.styleAvailable
    &&chosen&&item.address===chosen.address);
  return primary?.key||'';
}
function profileForLayer(layer) {
  return programProfiles.find(p => p.id === layer?.worshipProfileId) || null;
}
async function refreshProgramDisplayProfiles() {
  if (programProfileRefreshBusy || !profileServiceKey()) return;
  programProfileRefreshBusy = true;
  const key = profileServiceKey();
  try {
    let updated = await window.liturgiaStream.getProgramDisplayProfiles(key);
    if (key !== profileServiceKey()) return;
    // First connection imports the existing Camera + Liturgia configuration
    // into Worship as a persistent named display. Later Stream computers
    // simply discover and reuse the Worship-owned profile.
    if (!updated.length) {
      const source=scenes.find(s=>s.id==='camera-program')?.layers?.find(l=>l.type==='program')
        || scenes.find(s=>s.name==='Custom Scene 1')?.layers?.find(l=>l.type==='program');
      if (source) {
        const styles={...source.sourceStyles};
        if (!styles.global) styles.global='safe-area-x: 0.04; safe-area-y: 0.69; safe-area-w: 0.92; safe-area-h: 0.27; vertical-position: bottom;';
        updated=await window.liturgiaStream.createProgramDisplayProfile(key,{
          name:'Stream Default',styles,layout:programLayoutFromLayer(source)
        });
        const builtin=scenes.find(s=>s.id==='camera-program')?.layers?.find(l=>l.type==='program');
        if(builtin && updated[0]){
          builtin.worshipProfileId=updated[0].id;
          builtin.worshipProfileRevision=updated[0].revision;
          builtin.sourceStyles=structuredClone(updated[0].styles);
          void persistScenes();
        }
      }
    }
    programProfileOwnerKey = key;
    programProfiles = updated;
    if (programPicker.open) {
      const dropdown=document.getElementById('program-picker-list');
      const selected=dropdown.value;
      dropdown.replaceChildren();
      for(const profile of updated){const option=document.createElement('option');option.value=profile.id;option.textContent=profile.name;dropdown.append(option)}
      if(updated.some(p=>p.id===selected))dropdown.value=selected;
      document.getElementById('program-picker-select').disabled=!updated.length;
    }
    let changed = false;
    for (const scene of scenes) {
      if (!scene.custom) continue;
      for (const layer of scene.layers) {
        if (layer.type !== 'program' || !layer.worshipProfileId) continue;
        const remote = updated.find(p => p.id === layer.worshipProfileId);
        if (!remote || remote.revision === layer.worshipProfileRevision) continue;
        layer.sourceStyles = structuredClone(remote.styles);
        Object.assign(layer,remote.layout || {});
        layer.worshipProfileRevision = remote.revision;
        changed = true;
      }
    }
    if (changed) {
      updateProgramReceivers();
      renderCustomEditor();
      markSceneChanged();
      void persistScenes();
    }
  } catch (error) {
    // Old Worship versions may not have display profiles yet; leave sources intact.
    if (programPicker.open) document.getElementById('program-picker-status').textContent = error.message;
  } finally {
    programProfileRefreshBusy = false;
  }
}
function initProgramEditorContent() {
  if (!programStyleDialog.open || !editingProgramLayerId || !programStyleFrame.contentWindow) return;
  const layer = currentScene()?.layers?.find(l=>l.id===editingProgramLayerId);
  const profile = profileForLayer(layer);
  if (!layer || !profile) return;
  const encode = css => btoa(unescape(encodeURIComponent(css)));
  const styles = Object.fromEntries(Object.entries(profile.styles || {})
    .filter(([,css])=>typeof css === 'string' && css)
    .map(([key,css])=>[key,encode(css)]));
  const globalStyles=Object.fromEntries(Object.entries(worshipStyles||{})
    .filter(([,css])=>typeof css === 'string' && css)
    .map(([key,css])=>[key,encode(css)]));
  programStyleFrame.contentWindow.postMessage({
    type:'liturgia-program-style-init',
    payload:{ previewStyles:styles,globalStyles,content:null,displayId:0,
      displayIndex:profile.name,programProfileName:profile.name,darkMode:true,bgSnapshot:null }
  },'*');
}

async function openProgramDisplayPicker(layerId=null) {
  programPickerLayerId=layerId;
  document.getElementById('program-picker-title').textContent =
    layerId?'Choose display for this Liturgia Program layer':'Add Liturgia Program layer';
  document.getElementById('program-picker-status').textContent='';
  document.getElementById('program-new-name').value='';
  window.streamMotion.openDialog(programPicker);
  await refreshProgramDisplayProfiles();
  const list=document.getElementById('program-picker-list');
  list.replaceChildren();
  for(const item of programProfiles){
    const option=document.createElement('option');
    option.value=item.id;option.textContent=item.name;
    list.append(option);
  }
  const layer=currentScene()?.layers?.find(l=>l.id===layerId);
  if (layer?.worshipProfileId && programProfiles.some(p=>p.id===layer.worshipProfileId)) list.value=layer.worshipProfileId;
  document.getElementById('program-picker-select').disabled=!programProfiles.length;
}

const PROGRAM_LAYOUT_FIELDS=['x','y','width','height','opacity','transparent',
  'cropLeft','cropTop','cropRight','cropBottom','panX','panY','zoom'];
function programLayoutFromLayer(layer) {
  return Object.fromEntries(PROGRAM_LAYOUT_FIELDS.map(key=>[key,layer[key]]).filter(([,value])=>value!==undefined));
}
let programLayoutSaveQueue=Promise.resolve();
function syncProgramLayerLayout(layer) {
  if(layer?.type!=='program'||!layer.worshipProfileId||!profileServiceKey())return;
  const id=layer.worshipProfileId;
  const layout=programLayoutFromLayer(layer);
  const key=profileServiceKey();
  programLayoutSaveQueue=programLayoutSaveQueue.catch(()=>{}).then(async()=>{
    if(key!==profileServiceKey())return;
    const profile=programProfiles.find(p=>p.id===id);
    if(!profile)return;
    try{
      const updated=await window.liturgiaStream.updateProgramDisplayProfile(key,id,{
        layout,expectedRevision:profile.revision
      });
      programProfiles=updated;
      const latest=updated.find(p=>p.id===id);
      for(const scene of scenes)for(const item of scene.layers||[])if(item.worshipProfileId===id){
        if(latest) item.worshipProfileRevision=latest.revision;
      }
      void persistScenes();
    }catch(error){
      sceneMessage.textContent='Worship layout sync: '+error.message;
      void refreshProgramDisplayProfiles();
    }
  });
}
function takeProgramProfile(profile) {
  const scene=currentScene();
  if(!scene?.custom) return;
  let layer=scene.layers.find(l=>l.id===programPickerLayerId);
  if(!layer){
    if(scene.layers.length>=20) {sceneMessage.textContent='Maximum of 20 layers reached.';return}
    layer=newLayer('program');
    layer.transparent=true;
    scene.layers.push(layer);
  }
  layer.worshipProfileId=profile.id;
  layer.worshipProfileRevision=profile.revision;
  layer.sourceStyles=structuredClone(profile.styles);
  Object.assign(layer,profile.layout||{});
  selectedLayerId=layer.id;
  window.streamMotion.closeDialog(programPicker);
  renderScenes();
  void persistScenes();
}
document.getElementById('program-picker-close').onclick=()=>window.streamMotion.closeDialog(programPicker);
document.getElementById('program-picker-select').onclick=()=>{
  const profile=programProfiles.find(p=>p.id===document.getElementById('program-picker-list').value);
  if(profile)takeProgramProfile(profile);
};
document.getElementById('program-picker-create').onclick=async()=>{
  const input=document.getElementById('program-new-name');
  const status=document.getElementById('program-picker-status');
  const name=input.value.trim();
  if(!name){status.textContent='Enter a display name.';return}
  const original=currentScene()?.layers?.find(l=>l.id===programPickerLayerId);
  try {
    const result=await window.liturgiaStream.createProgramDisplayProfile(profileServiceKey(),{
      name,styles:original?.sourceStyles || {},layout:original ? programLayoutFromLayer(original) : undefined
    });
    programProfiles=result;
    const created=result.at(-1);
    if(created)takeProgramProfile(created);
  } catch(error){status.textContent=error.message}
};
document.getElementById('program-style-change').onclick=()=>{
  const layerId=editingProgramLayerId;
  window.streamMotion.closeDialog(programStyleDialog);
  void openProgramDisplayPicker(layerId);
};
document.getElementById('program-style-close').onclick=()=>window.streamMotion.closeDialog(programStyleDialog);
programStyleDialog.addEventListener('close',()=>{editingProgramLayerId=null;editingProgramRevision=null});
programStyleFrame.addEventListener('load',initProgramEditorContent);
async function editProgramLayer(id) {
  const layer=currentScene()?.layers?.find(l=>l.id===id);
  if(!layer || layer.type!=='program')return;
  selectedLayerId=id;
  const profile=profileForLayer(layer);
  if(!profile){void openProgramDisplayPicker(id);return}
  editingProgramLayerId=id;
  editingProgramRevision=profile.revision;
  document.getElementById('program-style-title').textContent=profile.name + ' · Worship display';
  document.getElementById('program-style-status').textContent='Uses Worship’s original text styling editor. This display is shared between computers. Changes stay in Stream Preview until taken live.';
  window.streamMotion.openDialog(programStyleDialog);
  initProgramEditorContent();
}
window.addEventListener('message', async event=>{
  if(event.source!==programStyleFrame.contentWindow || !programStyleDialog.open)return;
  const data=event.data;
  if(data?.type==='liturgia-program-style-close'){window.streamMotion.closeDialog(programStyleDialog);return}
  if(data?.type!=='liturgia-program-style-save')return;
  const layer=currentScene()?.layers?.find(l=>l.id===editingProgramLayerId);
  const profile=profileForLayer(layer);
  if(!profile)return;
  const decode=base64=>new TextDecoder().decode(Uint8Array.from(atob(base64),c=>c.charCodeAt(0)));
  const styles={};
  for(const [key,base64] of Object.entries(data.styles||{})){
    if(typeof base64==='string')styles[key]=base64?decode(base64):'';
  }
  const status=document.getElementById('program-style-status');
  status.textContent='Saving to Liturgia Worship…';
  try {
    programProfiles=await window.liturgiaStream.updateProgramDisplayProfile(profileServiceKey(),profile.id,{
      styles,expectedRevision:editingProgramRevision
    });
    await refreshProgramDisplayProfiles();
    window.streamMotion.closeDialog(programStyleDialog);
    status.textContent='Saved on Worship.';
  } catch(error){status.textContent='Could not save: '+error.message}
});
programProfilePollingTimer=window.setInterval(()=>{void refreshProgramDisplayProfiles()},4000);

function applySceneAudioEdit(scene,rows){
 if(rows===null)delete scene.audioSources;else scene.audioSources=rows;
 if(liveSceneSnapshot?.id===scene.id){if(rows===null)delete liveSceneSnapshot.audioSources;else liveSceneSnapshot.audioSources=structuredClone(rows);}
 if(programScene()?.id===scene.id)updateMixGains();
 void persistScenes(true);renderSceneAudioSources(scene);
}
function inspectorAnchor(list,id,title){return ()=>[...document.getElementById(list).children].find(row=>row.dataset.layerId===id)?.querySelector('button[title='+JSON.stringify(title)+']');}
function openSceneAudioInspector(scene,id,name){
 if(currentScene()!==scene)return;
 const master=id===window.sceneAudio.MASTER;
 window.sourceInspector.showAudio(scene.id,id,name,panel=>{
 const row=()=>window.sceneAudio.sources(scene).find(x=>x.id===id);
 const button=(title,fn)=>{const b=document.createElement('button');b.type='button';b.className='button secondary';b.textContent=title;b.onclick=fn;panel.append(b);return b;};
 const mute=button(row()?.muted?'Unmute in scene':'Mute in scene',()=>{if(currentScene()!==scene||!row())return;applySceneAudioEdit(scene,window.sceneAudio.edit(scene,audioInputs(),id,'mute'));mute.textContent=row()?.muted?'Unmute in scene':'Mute in scene';});
 const item=()=>master?selectedDevices:audioInputs().find(i=>i.id===id),key=master?'masterGain':'gain';
 if(!item())return;
 button('Mixer volume',event=>{
  const fields=document.createElement('div');fields.className='source-context-fields';
  const label=document.createElement('label');label.textContent='Global mixer volume (dB)';const slider=document.createElement('input');slider.type='range';slider.min=-60;slider.max=0;slider.step=.5;slider.value=Math.max(-60,20*Math.log10(Math.max(.001,item()?.[key]??1)));const out=document.createElement('output');out.textContent=slider.value;label.append(slider,out);fields.append(label);
  slider.oninput=()=>{const i=item();if(i&&currentScene()===scene&&row()){i[key]=Number(slider.value)<=-60?0:10**(Number(slider.value)/20);out.textContent=slider.value;updateMixGains();}};slider.onchange=()=>{void saveDeviceSelections();renderMixer();};
  window.openSourceContextMenu(event,{label:'Mixer volume',content:fields,width:270});
 });
 button('Edit audio effects',()=>{window.sourceInspector.hide();document.querySelector('[data-page=audio]').click();window.deviceCards?.edit(master?'master':id);});
  },inspectorAnchor('scene-audio-list',id,'Audio properties'));
}
function renderSceneAudioSources(scene=currentScene()){
 const list=document.getElementById('scene-audio-list'),add=document.getElementById('scene-audio-add');if(!list||!scene)return;
 const inputs=audioInputs(),rows=window.sceneAudio.sources(scene),editing=list.classList.contains('source-editing');if(currentScene()===scene)window.sourceInspector.sync(scene.id,selectedLayer(),rows);
 list.replaceChildren();
 const edit=(id,action)=>{if(currentScene()===scene)applySceneAudioEdit(scene,window.sceneAudio.edit(scene,inputs,id,action));};
 for(const r of rows){
 const row=document.createElement('div');row.className='layer-row';row.dataset.layerId=r.id;
 const name=document.createElement('button');name.type='button';name.className='button secondary layer-select';name.textContent=r.id===window.sceneAudio.MASTER?'Master (all mixer inputs)':inputs.find(i=>i.id===r.id)?.label||((selectedDevices.removedAudioIdentities||[]).find(i=>i.id===r.id)?.label||'Audio source')+' (not added)';
 const actions=document.createElement('div');actions.className='source-actions';actions.inert=editing;
 const control=(icon,title,callback)=>{const b=document.createElement('button');b.type='button';b.className='button secondary';b.title=title;b.setAttribute('aria-label',title+' '+name.textContent);b.innerHTML='<i aria-hidden="true" class="'+icon+'"></i>';b.onclick=callback;b.style.setProperty('--action-index',actions.children.length);actions.append(b);};
 control('fa-solid fa-circle-info','Audio properties',()=>openSceneAudioInspector(scene,r.id,name.textContent)); control(r.muted?'fa-solid fa-volume-xmark':'fa-solid fa-volume-high',r.muted?'Unmute':'Mute',()=>edit(r.id,'mute'));
 const move=delta=>{if(currentScene()!==scene)return;const next=window.sceneAudio.sources(scene),i=next.findIndex(x=>x.id===r.id),j=i+delta;if(j<0||j>=next.length)return;[next[i],next[j]]=[next[j],next[i]];applySceneAudioEdit(scene,next);};
 control('fa-solid fa-arrow-up','Move up',()=>move(-1));control('fa-solid fa-arrow-down','Move down',()=>move(1));
 const trash=document.createElement('button');trash.type='button';trash.className='source-trash button';trash.title='Remove '+name.textContent;trash.setAttribute('aria-label',trash.title);trash.innerHTML='<i class="fa-solid fa-trash-can" aria-hidden="true"></i>';trash.inert=!editing;
 trash.onclick=()=>{if(currentScene()!==scene)return;cancelSourceDrag();const before=new Map([...list.children].map(r=>[r.dataset.layerId,r.getBoundingClientRect().top]));const ghost=reducedSourceMotion()?null:sourceGhost(row);edit(r.id,'remove');if(ghost){sourceFlip(before,[...list.children]);ghost.animate([{opacity:1,transform:'scale(1)'},{opacity:0,transform:'scale(.92)'}],{duration:230,fill:'forwards'}).finished.catch(()=>{}).finally(()=>ghost.remove());}};
 row.append(name,actions,trash);list.append(row);
 }
 add.disabled=false;
}
function updateWidget(layer,patch,visibility=false){
 const old=window.widgetConfig.normalize(layer.widget);layer.widget=window.widgetConfig.normalize({...old,...patch});
 if(visibility&&outputActive&&liveSceneSnapshot?.id===currentScene()?.id){const live=liveSceneSnapshot.layers.find(l=>l.id==='live-'+layer.id);if(live)live.widget={...window.widgetConfig.normalize(live.widget),shown:layer.widget.shown};}
 updateProgramReceivers();applyScene();void persistScenes(true);
}
let independentDesigner=null,designerTarget=null;
function openIndependentWidgetDesigner(layer){
 const scene=currentScene();if(!scene?.layers.includes(layer))return;
 if(!independentDesigner){
 const overlay=document.createElement('section');overlay.id='independent-widget-designer';overlay.hidden=true;overlay.setAttribute('aria-label','Widget Designer');
 const toolbar=document.createElement('header'),title=document.createElement('strong');title.textContent='Widget Designer';toolbar.append(title);
 const root=document.createElement('div');overlay.append(toolbar,root);document.body.append(overlay);
 const editor=window.StreamWidgetDesigner.createWidgetDesigner(root,{importImage:()=>window.liturgiaStream.chooseWidgetImage(),readImage:p=>window.liturgiaStream.previewWidgetImage(p)});
 for(const [name,save] of [['Cancel',false],['Save design',true]]){const b=document.createElement('button');b.className='button secondary';b.textContent=name;b.onclick=()=>closeIndependentWidgetDesigner(save);toolbar.append(b);}
 independentDesigner={overlay,editor};
 }
 designerTarget={scene,layer};window.sourceInspector.hide();independentDesigner.overlay.hidden=false;
 const w=window.widgetConfig.normalize(layer.widget);independentDesigner.editor.load(w.kind,w.design);independentDesigner.editor.setParams(w.params);
}
function closeIndependentWidgetDesigner(save){
 if(!designerTarget)return;
 const {scene,layer}=designerTarget,raw=independentDesigner.editor.serialize();
 designerTarget=null;independentDesigner.editor.close();independentDesigner.overlay.hidden=true;
 if(currentScene()!==scene||!scene.layers.includes(layer))return;
 if(save)updateWidget(layer,{design:raw});renderCustomEditor();
}
function renderWidgetEditor(layer){
 const panel=document.getElementById('layer-widget-settings');panel.hidden=layer?.type!=='widgets';panel.replaceChildren();if(panel.hidden)return;
 const w=window.widgetConfig.normalize(layer.widget);
 const label=(name)=>{const el=document.createElement('label');el.textContent=name;panel.append(el);return el;};
 const choice=(name,value,options,change)=>{const row=document.createElement('div');row.className='editor-fields';label(name);for(const [v,title] of options){const b=document.createElement('button');b.type='button';b.className='button '+(value===v?'primary':'secondary');b.textContent=title;b.setAttribute('aria-pressed',String(value===v));b.onclick=()=>{change(v);renderWidgetEditor(layer);};row.append(b);}panel.append(row);};
 choice('Widget source',w.mode,[['follow','Follow Worship'],['independent','Independent']],mode=>updateWidget(layer,{mode}));
 if(w.mode!=='independent')return;const designButton=document.createElement('button');designButton.type='button';designButton.className='button primary';designButton.textContent='Open Widget Designer';designButton.onclick=()=>openIndependentWidgetDesigner(layer);panel.append(designButton);
 choice('Widget type',w.kind,[['timer','Timer'],['lowerthird','Lower third'],['alert','Alert']],kind=>updateWidget(layer,{kind,params:{},layout:null,design:null}));
 choice('Visibility',String(w.shown),[['true','Show'],['false','Hide']],v=>updateWidget(layer,{shown:v==='true'},true));
 const opts={font:window.widgetConfig.fonts,animation:['slide','fade','scale'],theme:['default','minimal','modern','broadcast'],position:['bottomleft','topleft','bottomright','topright'],style:['1','2','3','4','5','6','7'],boxAlign:['left','center','right']};
 for(const [key,value] of Object.entries(w.params)){
 if(opts[key]){choice(key,value,opts[key].map(x=>[x,x]),v=>updateWidget(layer,{params:{...w.params,[key]:v}}));continue;}
 const field=label(key),input=document.createElement('input');input.type=/^#[a-f0-9]{6}$/i.test(value)?'color':key==='seconds'?'number':'text';if(key==='seconds')input.min=0;input.value=value;field.append(input);input.onchange=()=>updateWidget(layer,{params:{...window.widgetConfig.normalize(layer.widget).params,[key]:input.value}});
 }
 for(const key of ['x','y','w','h']){const field=label(({x:'Left',y:'Top',w:'Width',h:'Height'})[key]+' %'),input=document.createElement('input');input.type='number';input.min=key==='w'||key==='h'?5:0;input.max=100;input.value=Math.round(w.layout[key]*100);field.append(input);input.onchange=()=>updateWidget(layer,{layout:{...window.widgetConfig.normalize(layer.widget).layout,[key]:Number(input.value)/100}});}
 for(const key of ['entry','exit'])choice(key+' animation',w[key],window.widgetConfig.animations.map(x=>[x,x]),v=>updateWidget(layer,{[key]:v}));
 if(w.kind==='timer'){const b=document.createElement('button');b.className='button secondary';b.textContent='Restart timer';b.onclick=()=>updateWidget(layer,{revision:window.widgetConfig.normalize(layer.widget).revision+1});panel.append(b);}
}
function renderSceneTransitionSettings(scene){
 const t=window.sceneTransitions.normalize(scene.transition);
 for(const side of ['entry','exit']){
 const field=document.getElementById('scene-'+side+'-animation'),duration=document.getElementById('scene-'+side+'-duration');
 if(!field.options.length)field.replaceChildren(...window.sceneTransitions.kinds.map(k=>new Option(k==='none'?'None':k.replace(/-/g,' ').replace(/^./,c=>c.toUpperCase()),k)));
 field.value=t[side];duration.value=t[side+'Ms'];duration.disabled=t[side]==='none';
 const edit=()=>{if(currentScene()!==scene)return;scene.transition=window.sceneTransitions.normalize({...window.sceneTransitions.normalize(scene.transition),[side]:field.value,[side+'Ms']:Number(duration.value)});duration.disabled=field.value==='none';void persistScenes(true);};
 field.onchange=edit;duration.onchange=edit;
 }
}
function renderCustomEditor() {
  const scene = currentScene();
  customEditor.hidden = !scene?.custom; document.getElementById("reset-builtin-scene").hidden=!isBuiltinScene(scene); document.getElementById("remove-custom-scene").hidden=isBuiltinScene(scene);
  if (!scene?.custom) {window.sourceInspector.hide();window.sourceEffectRackUi?.close();return;}
  document.getElementById('custom-scene-name').value = scene.name;
  if (!scene.layers.some((layer) => layer.id === selectedLayerId)) selectedLayerId = scene.layers.at(-1)?.id || '';
  layerList.replaceChildren();renderSceneAudioSources(scene);renderSceneTransitionSettings(scene);
  for (let index = scene.layers.length - 1; index >= 0; index--) {
    const layer = scene.layers[index];
    if (layer.type === 'image') loadLayerImage(layer.imagePath);
    if (layer.type === 'program' && layer.offlineMode==='preserve')void loadOfflineProgramFrame(layer);
    const row = document.createElement('div');
    row.className = 'layer-row';row.dataset.layerId=layer.id;const actions=document.createElement('div');actions.className='source-actions';const editing=layerList.classList.contains('source-editing');actions.inert=editing;
    row.classList.toggle('selected', layer.id === selectedLayerId);
    const select = document.createElement('button');
    select.className = 'button secondary layer-select';
    select.textContent = layer.name;
    select.title = 'Select layer';
    select.addEventListener('click', () => {if(selectedLayerId===layer.id)return;void window.sceneInterfaceMotion.transition('properties',()=>{if(currentScene()!==scene)return;selectedLayerId=layer.id;renderCustomEditor();});});
    select.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      selectedLayerId = layer.id;
      renderCustomEditor();
      showLayerMenu(event);
    });
    const control = (caption, title, callback) => {
      const button = document.createElement('button');
      button.className = 'button secondary';
      const icon = document.createElement('i');
      icon.className = caption;
      icon.setAttribute('aria-hidden', 'true');
      button.append(icon);
      button.title = title;
      button.setAttribute('aria-label', `${title} ${layer.name}`);
      button.onclick = callback;
      button.style.setProperty('--action-index',actions.children.length);actions.append(button);
    };
    row.append(select); control('fa-solid fa-circle-info','Source properties',()=>{if(currentScene()!==scene)return;selectedLayerId=layer.id;renderCustomEditor();window.sourceInspector.showVisual(scene.id,layer.id,layer.name,inspectorAnchor('layer-list',layer.id,'Source properties'));});
    if (layer.type === 'program') {
      control('fa-solid fa-pen-to-square', 'Edit Worship display styles and layout', () => { void editProgramLayer(layer.id); });
      control('fa-solid fa-gear', 'Configure source when Worship disconnects', () => editOfflineProgramLayer(layer.id));
    }
    control(layer.visible ? 'fa-solid fa-eye' : 'fa-solid fa-eye-slash', layer.visible ? 'Hide source' : 'Show source', () => {
      layer.visible = !layer.visible; renderCustomEditor(); applyScene(); persistScenes();
    });
    control(layer.locked ? 'fa-solid fa-lock' : 'fa-solid fa-lock-open', 'Lock or unlock', () => {
      layer.locked = !layer.locked; renderCustomEditor(); persistScenes();
    });
    control('fa-solid fa-arrow-up', 'Move forward', () => {
      if (index === scene.layers.length - 1) return;
      [scene.layers[index], scene.layers[index + 1]] = [scene.layers[index + 1], scene.layers[index]];
      renderCustomEditor(); persistScenes();
    });
    control('fa-solid fa-arrow-down', 'Move backward', () => {
      if (index === 0) return;
      [scene.layers[index], scene.layers[index - 1]] = [scene.layers[index - 1], scene.layers[index]];
      renderCustomEditor(); persistScenes();
    });
    const trash=document.createElement('button');trash.type='button';trash.className='source-trash button';trash.title='Remove '+layer.name;trash.setAttribute('aria-label',trash.title);trash.innerHTML='<i class="fa-solid fa-trash-can"></i>';trash.inert=!editing;
    trash.onclick=()=>{
      if(currentScene()!==scene)return;
      cancelSourceDrag();
      const before=new Map([...layerList.children].map(r=>[r.dataset.layerId,r.getBoundingClientRect().top]));
      const ghost=reducedSourceMotion()?null:sourceGhost(row);
      scene.layers=scene.layers.filter(x=>x.id!==layer.id);
      if(selectedLayerId===layer.id)selectedLayerId='';
      renderScenes();persistScenes();
      if(ghost){
        sourceFlip(before,[...layerList.children]);
        const anim=ghost.animate([{opacity:1,transform:'scale(1)'},{opacity:0,transform:'scale(.92)'}],{duration:230,easing:'cubic-bezier(.2,.8,.2,1)',fill:'forwards'});
        anim.finished.catch(()=>{}).finally(()=>ghost.remove());
      }
    };
    row.append(actions,trash);layerList.append(row);
  }
  const layer = selectedLayer();
  window.sourceInspector.sync(scene.id,layer,window.sceneAudio.sources(scene));layerProperties.hidden = !layer || !window.sourceInspector.isVisual();renderWidgetEditor(layer);
  customEditor.classList.remove('program-source-selected');
  worshipStyleController.setLayer(null);
  if (layer) {
    document.getElementById('layer-name').value = layer.name;renderLayerCameraDevice(layer);
    document.getElementById('layer-text').value = layer.text;
    for (const id of ['layer-text', 'layer-text-label', 'layer-font-size-label', 'layer-color-label']) document.getElementById(id).hidden = layer.type !== 'text';
    document.getElementById('layer-color').value = layer.color;
    document.getElementById('choose-layer-image').hidden = layer.type !== 'image';
    window.sourceEffectRackUi?.selectChannel(layer.id);
    const legacy=document.getElementById('layer-legacy-adjustments');legacy.hidden=!hasLegacySourceAdjustments(layer);
    legacy.onclick=()=>{if(selectedLayer()!==layer)return;Object.assign(layer,{cropLeft:0,cropRight:0,cropTop:0,cropBottom:0,panX:0,panY:0,zoom:1,brightness:100,contrast:100,saturation:100,hue:0});if(layer.type==='program')syncProgramLayerLayout(layer);renderCustomEditor();persistScenes();};
    document.getElementById('layer-transparent-label').hidden = layer.type !== 'program';
    document.getElementById('layer-transparent').checked = layer.transparent === true;
    for (const input of layerProperties.querySelectorAll('[data-layer-field]')) {
      const key = input.dataset.layerField;
      const fallback = { brightness: 100, contrast: 100, saturation: 100, hue: 0 };
      const value = layer[key] ?? fallback[key];
      input.value = ['cropLeft', 'cropTop', 'cropRight', 'cropBottom', 'opacity'].includes(key) ? Math.round(value * 100) : value;
    }
  }
  if(!layer)window.sourceEffectRackUi?.close();
  updateSelectionOutline();
}
function hasLegacySourceAdjustments(l){return !!(l.cropLeft||l.cropRight||l.cropTop||l.cropBottom||l.panX||l.panY||(l.zoom??1)!==1||(l.brightness??100)!==100||(l.contrast??100)!==100||(l.saturation??100)!==100||(l.hue??0)!==0);}

document.getElementById('create-custom-scene').addEventListener('click', () => {
  if (scenes.length >= 20) { sceneMessage.textContent = 'Maximum of 20 scenes reached.'; return; }
  const scene = { id: crypto.randomUUID(), name: `Custom Scene ${scenes.filter((item) => item.custom).length + 1}`,
    custom: true, cameraVisible: false, programVisible: false, layers: [newLayer('program')] };
  scenes.push(scene);
  activeSceneId = scene.id;previewArmedAt=performance.now();
  selectedLayerId = scene.layers[0].id;
  renderScenes();
  persistScenes();
});
document.getElementById('remove-custom-scene').addEventListener('click', async () => {
  const scene = currentScene();
  if (!scene?.custom || isBuiltinScene(scene) || !(await confirmAction(`Delete “${scene.name}”?`, 'Delete scene'))) return;
  if(outputActive&&programScene()?.id===scene.id){sceneMessage.textContent='Switch the live program before deleting this scene.';return;}
  scenes = scenes.filter((item) => item !== scene);
  if(confirmedSceneId===scene.id)confirmedSceneId=scenes[0]?.id;
  activeSceneId = scenes[0].id;
  selectedLayerId = '';
  renderScenes();
  persistScenes();
});
document.getElementById('custom-scene-name').addEventListener('change', (event) => {
  const scene = currentScene();
  if (!scene?.custom) return;
  scene.name = event.target.value.trim().slice(0, 48) || scene.name;
  renderScenes(); persistScenes();
});
window.createSourceAddMenu(document.getElementById('scene-audio-add'),id=>{
 const scene=currentScene();if(!scene?.custom)return;
 const inputs=audioInputs();if(!window.sceneAudio.choices(scene,inputs).some(i=>i.id===id))return;
 applySceneAudioEdit(scene,window.sceneAudio.edit(scene,inputs,id,'add'));
},{id:'scene-audio-add-menu',label:'Add scene audio source',options:()=>window.sceneAudio.choices(currentScene(),audioInputs()).map(i=>[i.id,i.label||'Audio input',i.id===window.sceneAudio.MASTER?'sliders':'microphone'])});
window.createSourceAddMenu(document.getElementById('add-layer'), type => {
  const scene = currentScene();
  if (!scene?.custom || scene.layers.length >= 20) { sceneMessage.textContent = 'Maximum of 20 layers reached.'; return; }
  if(type==='program' && profileServiceKey()){
    void openProgramDisplayPicker();return;
  }
  const layer = newLayer(type);if(type==='camera')layer.deviceId=selectedDevices.cameraId||cameraIds()[0]||'';
  void window.sceneInterfaceMotion.transition('source',()=>{if(currentScene()!==scene)return;scene.layers.push(layer);selectedLayerId=layer.id;renderScenes();persistScenes();});
});
document.getElementById('layer-transparent').addEventListener('change', (event) => {
  const layer = selectedLayer();
  if (layer?.type !== 'program') return;
  layer.transparent = event.target.checked;
  syncProgramLayerLayout(layer);
  updateProgramReceivers();
  applyScene();
  persistScenes();
});
document.getElementById('layer-name').addEventListener('change', (event) => {
  const layer = selectedLayer();
  if (!layer) return;
  layer.name = event.target.value.trim().slice(0, 48) || layer.name;
  renderCustomEditor(); persistScenes();
});
document.getElementById('layer-text').addEventListener('change', (event) => {
  const layer = selectedLayer();
  if (layer) { layer.text = event.target.value; persistScenes(); }
});
document.getElementById('layer-color').addEventListener('input', (event) => {
  const layer = selectedLayer();
  if (layer) { layer.color = event.target.value; persistScenes(); }
});
for (const input of layerProperties.querySelectorAll('[data-layer-field]')) {
  input.addEventListener('change', () => {
    const layer = selectedLayer();
    if (!layer) return;
    const field = input.dataset.layerField;
    const value = Number(input.value);
    if (!Number.isFinite(value)) return;
    const bounds = {
      x: [-3840, 3840], y: [-3840, 3840], width: [20, 3840], height: [20, 3840],
      cropLeft: [0, .95], cropTop: [0, .95], cropRight: [0, .95], cropBottom: [0, .95],
      panX: [-100, 100], panY: [-100, 100], zoom: [1, 5], opacity: [0, 1], fontSize: [8, 300],
      brightness: [0, 200], contrast: [0, 200], saturation: [0, 200], hue: [-180, 180]
    };
    const measured = ['cropLeft', 'cropTop', 'cropRight', 'cropBottom', 'opacity'].includes(field) ? value / 100 : value;
    layer[field] = Math.max(bounds[field][0], Math.min(bounds[field][1], measured));
    if(layer.type==='program')syncProgramLayerLayout(layer);
    renderCustomEditor(); persistScenes();
  });
}
document.getElementById('layer-fit').onclick = () => {
  const layer = selectedLayer(); if (!layer) return;
  Object.assign(layer, { x: 0, y: 0, width: logicalSize().width, height: logicalSize().height });
  if(layer.type==='program')syncProgramLayerLayout(layer);
  renderCustomEditor(); persistScenes();
};
document.getElementById('layer-center').onclick = () => {
  const layer = selectedLayer(); if (!layer) return;
  layer.x = Math.round((logicalSize().width - layer.width) / 2);
  layer.y = Math.round((logicalSize().height - layer.height) / 2);
  if(layer.type==='program')syncProgramLayerLayout(layer);
  renderCustomEditor(); persistScenes();
};
function duplicateSelectedLayer() {
  const scene = currentScene(), layer = selectedLayer();
  if (!scene?.custom || !layer) return;
  if (scene.layers.length >= 20) { sceneMessage.textContent = 'Maximum of 20 layers reached.'; return; }
  const copy = { ...layer, id: crypto.randomUUID(), name: `${layer.name} copy`.slice(0, 48),
    x: Math.min(3840, layer.x + 40), y: Math.min(3840, layer.y + 40) };
  scene.layers.splice(scene.layers.indexOf(layer) + 1, 0, copy);
  selectedLayerId = copy.id;
  renderScenes(); persistScenes();
}
document.getElementById('layer-duplicate').onclick = duplicateSelectedLayer;
document.getElementById('layer-remove').onclick = () => {
  const scene = currentScene(); if (!scene?.custom) return;
  scene.layers = scene.layers.filter((layer) => layer.id !== selectedLayerId);
  selectedLayerId = scene.layers.at(-1)?.id || '';
  renderScenes(); persistScenes();
};
document.getElementById('choose-layer-image').onclick = async () => {
  const layer = selectedLayer(); if (!layer || layer.type !== 'image') return;
  const imagePath = await window.liturgiaStream.chooseLayerImage();
  if (!imagePath) return;
  layer.imagePath = imagePath;
  loadLayerImage(imagePath);
  persistScenes();
};

let pointerDrag = null;
function pointerCanvasPosition(event) {
  const rect = editorInteraction.getBoundingClientRect();
  const size=logicalSize();return {x:(event.clientX-rect.left)*size.width/rect.width,y:(event.clientY-rect.top)*size.height/rect.height};
}
editorInteraction.addEventListener('pointerdown', (event) => {
  const scene = currentScene();
  if (!scene?.custom || event.button !== 0) return;
  const { x, y } = pointerCanvasPosition(event);
  const hit = (item) => item.visible &&
    x >= item.x && y >= item.y && x <= item.x + item.width && y <= item.y + item.height;
  const layer = (selectedLayer() && hit(selectedLayer()) ? selectedLayer() : null) ||
    [...scene.layers].reverse().find(hit);
  if (!layer) { selectedLayerId = ''; renderCustomEditor(); return; }
  selectedLayerId = layer.id;
  renderCustomEditor();
  if (layer.locked) return;
  const bounds=editorInteraction.getBoundingClientRect(),size=logicalSize();
  const hitWidth=Math.min(layer.width,16*size.width/Math.max(1,bounds.width));
  const hitHeight=Math.min(layer.height,16*size.height/Math.max(1,bounds.height));
  const resize = x >= layer.x + layer.width - hitWidth && y >= layer.y + layer.height - hitHeight;
  pointerDrag = { id: layer.id, x, y, original: { x: layer.x, y: layer.y, width: layer.width, height: layer.height }, resize };
  editorInteraction.setPointerCapture(event.pointerId);
});
editorInteraction.addEventListener('pointermove', (event) => {
  if (!pointerDrag) return;
  const layer = selectedLayer();
  if (!layer || layer.id !== pointerDrag.id) return;
  const { x, y } = pointerCanvasPosition(event);
  const dx = Math.round(x - pointerDrag.x), dy = Math.round(y - pointerDrag.y);
  if (pointerDrag.resize) {
    layer.width = Math.max(20, Math.min(3840, pointerDrag.original.width + dx));
    layer.height = Math.max(20, Math.min(3840, pointerDrag.original.height + dy));
  } else {
    layer.x = Math.max(-3840, Math.min(3840, pointerDrag.original.x + dx));
    layer.y = Math.max(-3840, Math.min(3840, pointerDrag.original.y + dy));
  }
  const snapping=event.shiftKey?'grid':event.ctrlKey?'align':null;
  const grid=document.getElementById('editor-snap-grid');
  const guides=document.getElementById('editor-snap-guides');
  grid.hidden=snapping!=='grid';
  guides.hidden=snapping!=='align';
  if(snapping){
    const adjusted=window.liturgiaSnap.snapBounds({...layer,id:layer.id},{...currentScene(),canvasWidth:logicalSize().width,canvasHeight:logicalSize().height},snapping);
    if(pointerDrag.resize){layer.width=adjusted.width;layer.height=adjusted.height}
    else {layer.x=adjusted.x;layer.y=adjusted.y}
    if(snapping==='align') {
      guides.querySelector('.guide-x').style.left=adjusted.guideX==null?'-100%':(adjusted.guideX/logicalSize().width*100)+'%';
      guides.querySelector('.guide-y').style.top=adjusted.guideY==null?'-100%':(adjusted.guideY/logicalSize().height*100)+'%';
    }
  }
  updateSelectionOutline();
});
function finishPointerDrag() {
  if (!pointerDrag) return;
  const moved=selectedLayer();
  if(moved?.type==='program')syncProgramLayerLayout(moved);
  pointerDrag = null;
  document.getElementById('editor-snap-grid').hidden=true;
  document.getElementById('editor-snap-guides').hidden=true;
  renderCustomEditor();
  persistScenes();
}
editorInteraction.addEventListener('pointerup', finishPointerDrag);
editorInteraction.addEventListener('pointercancel', finishPointerDrag);
editorInteraction.addEventListener('contextmenu', (event) => {
  event.preventDefault();
  const scene = currentScene(); if (!scene?.custom) return;
  const { x, y } = pointerCanvasPosition(event);
  const layer = [...scene.layers].reverse().find((item) => item.visible && x >= item.x && y >= item.y && x <= item.x + item.width && y <= item.y + item.height);
  if (!layer) return;
  selectedLayerId = layer.id;
  renderCustomEditor();
  showLayerMenu(event);
});

function openLayerLayoutMenu(event,group='layout'){
 const layer=selectedLayer(),scene=currentScene();if(!layer||!scene)return;
 const panel=document.createElement('div');panel.className='source-context-fields';
 const fields=group==='opacity'?[['opacity','Opacity %',0,100]]:[['x','X',-3840,3840],['y','Y',-3840,3840],['width','Width',20,3840],['height','Height',20,3840]];
 for(const [key,title,min,max] of fields){const label=document.createElement('label');label.textContent=title;const input=document.createElement('input');input.type=group==='opacity'?'range':'number';input.min=min;input.max=max;input.step=1;input.value=key==='opacity'?Math.round(layer.opacity*100):layer[key];const out=document.createElement('output');out.textContent=input.value;label.append(input,out);panel.append(label);const apply=()=>{if(currentScene()!==scene||selectedLayer()!==layer||!Number.isFinite(input.valueAsNumber))return;const v=Math.max(min,Math.min(max,input.valueAsNumber));layer[key]=key==='opacity'?v/100:v;out.textContent=v;if(layer.type==='program')syncProgramLayerLayout(layer);updateSelectionOutline();};input.oninput=apply;input.onchange=()=>{apply();persistScenes();};}
 window.openSourceContextMenu(event,{label:group==='opacity'?'Opacity':'Position and size',content:panel,width:270});
}
document.getElementById('layer-more-properties').onclick=e=>window.openSourceContextMenu(e,{label:'More properties',options:[['opacity','Opacity','adjust'],['layout','Position and size','arrows-up-down-left-right']],pick:key=>openLayerLayoutMenu(e,key)});
function showLayerMenu(event) {
 const layer=selectedLayer(),scene=currentScene();if(!layer||!scene)return;
 const action=a=>{if(currentScene()!==scene||selectedLayer()!==layer)return;
  if(a==='edit'){if(layer.type==='program')void editProgramLayer(layer.id);else window.sourceInspector.showVisual(scene.id,layer.id,layer.name,inspectorAnchor('layer-list',layer.id,'Source properties'));}
  if(a==='opacity')openLayerLayoutMenu(event,'opacity');
  if(a==='layout')openLayerLayoutMenu(event,'layout');
  if(a==='duplicate')duplicateSelectedLayer();
  if(a==='fit')document.getElementById('layer-fit').click();
  if(a==='remove')document.getElementById('layer-remove').click();
 };
 window.openSourceContextMenu(event,{label:'Source actions',options:[['edit','Edit source','circle-info'],['opacity','Opacity','adjust'],['layout','Position and size','arrows-up-down-left-right'],['duplicate','Duplicate source','copy'],['fit','Fit canvas','expand'],['remove','Remove source','trash-can']],pick:action});
}
document.addEventListener('keydown', (event) => {
  if(window.activeSourceContext)return;
  const typing = event.target instanceof HTMLElement &&
    (event.target.matches('input, textarea, select, [contenteditable="true"]'));
  if (typing) return;
  const scene = currentScene();
  const layer = selectedLayer();
  if (!scene?.custom || !layer) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'd') {
    event.preventDefault();
    duplicateSelectedLayer();
    return;
  }
  if (event.key === 'Delete') {
    event.preventDefault();
    document.getElementById('layer-remove').click();
    return;
  }
  if (layer.locked || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
  event.preventDefault();
  const amount = event.shiftKey ? 10 : 1;
  if (event.key === 'ArrowLeft') layer.x -= amount;
  if (event.key === 'ArrowRight') layer.x += amount;
  if (event.key === 'ArrowUp') layer.y -= amount;
  if (event.key === 'ArrowDown') layer.y += amount;
  layer.x = Math.max(-3840, Math.min(3840, layer.x));
  layer.y = Math.max(-3840, Math.min(3840, layer.y));
  if(layer.type==='program')syncProgramLayerLayout(layer);
  renderCustomEditor();
  persistScenes();
});

function scheduleWorshipStyleSave() {
  window.clearTimeout(worshipStyleSaveTimer);
  worshipStyleSaveTimer = window.setTimeout(() => persistScenes(), 120);
}

const worshipStyleController = window.SourceStyleEditor.create(worshipStyleEditor, (layer) => {
  sendProgramSourceStyles(layer);
  scheduleWorshipStyleSave();
});

async function loadWorshipStyles(key) {
  const instance = instancesByKey.get(key);
  worshipStyleInstanceKey = key;
  if (!instance?.styleAvailable) {
    worshipStyles = null;
    worshipStyleController.setBaseline(null, false);
    worshipStyleController.setStatus('Worship defaults are unavailable right now. Source overrides still work and stay local to this source.');
    return;
  }
  worshipStyleController.setStatus('Loading Worship styles…');
  try {
    const styles = await window.liturgiaStream.getWorshipStyles(key);
    if (worshipStyleInstanceKey !== key) return;
    worshipStyles = styles;
    worshipStyleController.setBaseline(styles, true);
  } catch (error) {
    worshipStyles = null;
    worshipStyleController.setBaseline(null, false);
    worshipStyleController.setStatus('Could not load Worship styles: ' + error.message);
  }
}

function connectToInstance(key) {
  void window.liturgiaStream.selectNetworkDock('').catch(console.warn);
  const instance = instancesByKey.get(key);
  if (!instance) return;
  const previous=selectedInstanceKey;
  selectedInstanceKey = key;
  if(previous !== key){programProfiles=[];programProfileOwnerKey='';}
  if (worshipStyleInstanceKey !== key) void loadWorshipStyles(key);
  void refreshProgramDisplayProfiles();
  headerStatus.classList.remove('connected');
  worshipStatus.textContent = 'Connecting to Liturgia Program';
  if (programSocket) programSocket.close();
  if (programFrame) programFrame.close();
  programFrame = null;
  updateProgramReceivers();
  applyScene();
  if (!instance.programStreamUrl) return;

  const socket = new WebSocket(instance.programStreamUrl);
  socket.binaryType = 'blob';
  programSocket = socket;
  socket.onmessage = (event) => {
    if (programSocket !== socket) return;
    if (event.data instanceof Blob) acceptProgramFrame(event.data);
    else if (event.data instanceof ArrayBuffer) acceptProgramFrame(new Blob([event.data], { type: 'image/jpeg' }));
  };
  socket.onopen = () => {
    if (programSocket === socket){void window.liturgiaStream.selectNetworkDock(key).catch(console.warn);renderInstances([...instancesByKey.values()]);}
  };
  socket.onerror = () => {
    if (programSocket === socket) worshipStatus.textContent = 'Connecting to Liturgia Program';
  };
  socket.onclose = () => {
    if (programSocket !== socket || selectedInstanceKey !== key) return;
    programSocket = null;
    void window.liturgiaStream.selectNetworkDock('').catch(console.warn);
    headerStatus.classList.remove('connected');
    worshipStatus.textContent = 'Reconnecting to Liturgia Program…';
    window.setTimeout(() => {
      if (selectedInstanceKey === key && instancesByKey.has(key)) connectToInstance(key);
    }, 1500);
  };
}

function renderInstances(items) {
  instancesByKey.clear();
  for (const item of items) instancesByKey.set(item.key, item);
  const list = [...instancesByKey.values()];
  if (selectedInstanceKey && !instancesByKey.has(selectedInstanceKey)) {
    selectedInstanceKey = '';
    void window.liturgiaStream.selectNetworkDock('').catch(console.warn);
    programProfiles=[];
    programProfileOwnerKey='';
    if (programSocket) programSocket.close();
    programSocket = null;
    if (programFrame) programFrame.close();
    programFrame = null;
    updateProgramReceivers();
    applyScene();
  }
  if (!selectedInstanceKey) {
    const program = list.find((instance) => instance.displayId === '0' && instance.programStreamUrl);
    if (program) connectToInstance(program.key);
  }

  const programConnected = !!selectedInstanceKey && programSocket?.readyState === WebSocket.OPEN;
  headerStatus.classList.toggle('connected', programConnected);
  worshipStatus.textContent = programConnected
    ? 'Liturgia Program connected'
    : list.length
      ? `Found ${list.length} Worship ${list.length === 1 ? 'output' : 'outputs'}`
      : 'Looking for Worship';

  if (!list.length) {
    const empty=document.createElement("p");empty.className="muted";empty.dataset.id="empty";empty.textContent="No Worship output found yet. Make sure Worship is open and connected to this network.";window.streamMotion.syncList(instanceList,[empty]);
    return;
  }

  const desired=[];
  for (const instance of list) {
    const row = document.createElement('div');
    row.className = 'instance-row';row.dataset.id=instance.key;
    const title = document.createElement('span');
    title.className = 'instance-title';
    title.textContent = instance.name;
    const meta = document.createElement('span');
    meta.className = 'instance-meta';
    const outputName = instance.displayId === '0' ? 'Program' : (instance.displayId || 'Program');
    meta.textContent = `Output ${outputName} · ${instance.address} · Liturgia ${instance.version || 'Worship'}`;
    const button = document.createElement('button');
    button.className = 'button secondary';
    button.textContent = selectedInstanceKey === instance.key && programSocket?.readyState === WebSocket.OPEN
      ? 'Connected' : 'Connect';
    button.addEventListener('click', () => connectToInstance(instance.key));
    row.append(title, meta, button);
    desired.push(row);
  }
  window.streamMotion.syncList(instanceList,desired);
}

window.liturgiaStream.onWorshipInstances(renderInstances);
document.getElementById('refresh-worship').addEventListener('click', async () => {
  instanceList.innerHTML = '<p class="muted">Searching your local network…</p>';
  renderInstances(await window.liturgiaStream.refreshWorship());
});
window.liturgiaStream.getWorshipInstances().then(renderInstances);

let cameraStream = null;
let lastVideoTopology='',videoRecoveryTimer=null,videoRecoveryRunning=false;
function scheduleVideoRecovery(delay=350){clearTimeout(videoRecoveryTimer);videoRecoveryTimer=setTimeout(()=>{void refreshVideoDevices().catch(e=>console.warn('Camera refresh failed',e));},delay);}
async function recoverVideoDevices(){
 if(videoRecoveryRunning||videoRefreshPending)return;videoRecoveryRunning=true;
 try{const devices=await navigator.mediaDevices.enumerateDevices(),signature=window.cameraLifecycle.topology(devices),ids=new Set(devices.filter(d=>d.kind==='videoinput').map(d=>d.deviceId));
 if(signature!==lastVideoTopology||cameraIds().some(id=>ids.has(id)&&(!cameraCaptures?.has(id)||!window.cameraLifecycle.captureHealthy(cameraCaptures.get(id),performance.now(),!document.hidden))))await refreshVideoDevices();
 }catch(e){console.warn('Camera recovery check failed',e);}finally{videoRecoveryRunning=false;}
}
var videoRefreshPending;
async function refreshVideoDevices(){
 if(videoRefreshPending)return videoRefreshPending;
 videoRefreshPending=refreshVideoDevicesInner().finally(()=>{videoRefreshPending=null;});
 return videoRefreshPending;
}
async function refreshVideoDevicesInner() {
  const devices = await navigator.mediaDevices.enumerateDevices();
  lastVideoTopology=window.cameraLifecycle.topology(devices);
  const cameras = devices.filter(d=>d.kind==='videoinput'&&d.deviceId);
  const before=JSON.stringify([selectedDevices.cameraId,selectedDevices.cameraIds,selectedDevices.cameraIdentities]);
  const r=window.cameraIdentity.reconcile(selectedDevices,cameras);
  selectedDevices.cameraId=r.cameraId;selectedDevices.cameraIds=r.cameraIds;selectedDevices.cameraIdentities=r.cameraIdentities;
  if(Object.keys(r.remap).length&&selectedDevices.videoEffects)selectedDevices.videoEffects=window.streamVideoEffects.remap(selectedDevices.videoEffects,r.remap);
  let changed=false;
  for(const scene of [...scenes,...(liveSceneSnapshot?[liveSceneSnapshot]:[])])for(const layer of scene.layers||[]){
   if(layer.type==='camera'&&r.remap[layer.deviceId]){layer.deviceId=r.remap[layer.deviceId];changed=true;}
  }
  if(changed)await persistScenes(true);
  if(before!==JSON.stringify([selectedDevices.cameraId,selectedDevices.cameraIds,selectedDevices.cameraIdentities]))await saveDeviceSelections();
  const connected=new Set(cameras.map(d=>d.deviceId));
  for(const [id,entry] of cameraCaptures||[]){if(!connected.has(id)||!window.cameraLifecycle.captureHealthy(entry,performance.now(),!document.hidden))discardCameraCapture(id,entry);}
  cameraFailedAt=0;
  const select = document.getElementById('video-device');
  const previous = select.value || selectedDevices.cameraId || '';
  select.replaceChildren(new Option(cameras.length ? 'Choose a camera' : 'No camera found', ''));
  for (const device of cameras) select.add(new Option(device.label || 'Camera', device.deviceId));
  window.wirelessCameras?.addOptions(select);
  if ([...select.options].some(o=>o.value===previous)) select.value = previous;renderMediaDeviceLists();renderLayerCameraDevice(selectedLayer());
  applyScene();
  for(const id of cameraIds().filter(id=>connected.has(id)))void openCameraInput(id).catch(e=>{document.getElementById('video-message').textContent='Camera: '+e.message;});
  const wirelessCount=selectedDevices.wirelessCameras?.length||0;
  document.getElementById('video-message').textContent = (wirelessCount || cameras.length) ? ''
    : 'No camera found. Connect a webcam or capture card, then refresh.';
}
let audioStream = null;
let testedAudioDeviceId = null;
let audioMeterOwnsStream = true;
let audioContext = null;
let meterFrame = 0, microphoneMeterElement=null;
async function refreshAudioDevices() {
  if (!navigator.mediaDevices?.enumerateDevices) return;
  const devices = await navigator.mediaDevices.enumerateDevices();
  const outputs=devices.filter(d=>d.kind==='audiooutput');
  const microphones=devices.filter(d=>d.kind==='audioinput');
  const before=JSON.stringify([selectedDevices.microphoneId,audioInputs(),audioOutputs()]);
  const inputs=window.cameraIdentity.reconcileAudio(audioInputs(),microphones);
  const sinks=window.cameraIdentity.reconcileAudio(audioOutputs(),outputs);
  selectedDevices.audioInputs=inputs.records;selectedDevices.audioOutputs=sinks.records;
  selectedDevices.microphoneId=inputs.remap[selectedDevices.microphoneId]||selectedDevices.microphoneId;
  for(const id of Object.keys(inputs.remap)){detachAudioInput(id);mixRetryAt.delete(id);}
  if(Object.keys(inputs.remap).length){for(const scene of [...scenes,...(liveSceneSnapshot?[liveSceneSnapshot]:[])])if(Array.isArray(scene.audioSources))scene.audioSources=window.sceneAudio.remap(scene.audioSources,inputs.remap);await persistScenes(true);updateMixGains();}
  if(before!==JSON.stringify([selectedDevices.microphoneId,audioInputs(),audioOutputs()]))await saveDeviceSelections();
  renderMonitorOutputs(outputs);
  const select = document.getElementById('audio-device');
  const previous = select.value || selectedDevices.microphoneId || '';
  select.replaceChildren(new Option(microphones.length ? 'Choose a microphone' : 'No microphone found', ''));
  for (const device of microphones) select.add(new Option(device.label || 'Microphone', device.deviceId));
  window.wirelessCameras?.addAudioOptions(select);
  if ([...select.options].some(o=>o.value===previous)) select.value = previous;renderMediaDeviceLists();

}
async function resetMicrophoneMeter() {
  cancelAnimationFrame(meterFrame);if(audioMeterOwnsStream)audioStream?.getTracks().forEach(track=>track.stop());audioStream=null;testedAudioDeviceId=null;audioMeterOwnsStream=true;const ctx=audioContext;audioContext=null;if(ctx&&ctx.state!=='closed')await ctx.close();if(microphoneMeterElement){microphoneMeterElement.style.width='0%';microphoneMeterElement.closest('.device-mic-test').hidden=true;microphoneMeterElement=null;}
}
async function startMicrophoneMeter(deviceId) {
  await resetMicrophoneMeter();
  if(window.wirelessCameras?.isAudio(deviceId)){audioStream=window.wirelessCameras.audio(deviceId);if(!audioStream)throw Error('Phone microphone is offline or not enabled.');audioMeterOwnsStream=false;}else audioStream = await navigator.mediaDevices.getUserMedia({
    audio: { ...(deviceId ? {deviceId:{exact:deviceId}} : {}), echoCancellation:false, noiseSuppression:false, autoGainControl:false },
    video: false
  });
  testedAudioDeviceId=deviceId||audioStream.getAudioTracks()[0]?.getSettings().deviceId;
  audioContext = new AudioContext();
  const analyser = audioContext.createAnalyser();
  analyser.fftSize = 256;
  audioContext.createMediaStreamSource(audioStream).connect(analyser);
  const data = new Uint8Array(analyser.frequencyBinCount);
  const bar=window.deviceCards?.testMeter(testedAudioDeviceId);if(!bar){await resetMicrophoneMeter();return;}microphoneMeterElement=bar;bar.closest('.device-mic-test').hidden=false;await audioContext.resume();
  const draw = () => {
    analyser.getByteTimeDomainData(data);
    let sum = 0;
    for (const sample of data) {
      const normalized = (sample - 128) / 128;
      sum += normalized * normalized;
    }
    const level = Math.min(100, Math.sqrt(sum / data.length) * 180);
    bar.style.width = `${level}%`;
    meterFrame = requestAnimationFrame(draw);
  };
  cancelAnimationFrame(meterFrame);
  draw();
}

const presetOutput = {
  '720p30': { width: 1280, height: 720, fps: 30 },
  '1080p30': { width: 1920, height: 1080, fps: 30 },
  '1080p60': { width: 1920, height: 1080, fps: 60 }
};
const destinationStatus = document.getElementById('destination-status');
const saveDestinationButton = document.getElementById('save-destination');
const applyLiveSettingsButton = document.getElementById('apply-live-settings');
const destinationGrid = document.getElementById('destination-cards');
const destinationEditor = document.getElementById('destination-editor');
const destinationEditorForm = document.getElementById('destination-editor-form');
let editingDestinationId = null;
let destinations = [];
let restreamHealth = {channels:[]};
let restreamRefreshPending = false;
let restreamFeedSince = 0;
const restreamChannelBusy = new Set();
const destinationStates = new Map();
const destinationErrors = new Map();
let pendingSavedStreamConfig = null;

function destinationState(id) {
  return destinationStates.get(id) || 'offline';
}
function destinationDisplayState(item) { return destinationState(item.id); }
function destinationDisplayText(item) { return ({reconnecting:'Retrying every 2s',connecting:'Connecting',offline:'Offline',live:'Sending data'})[destinationState(item.id)] || 'Not sending'; }
function renderDestinationCards() {
  refreshSceneIndicators();
  if(!destinations.some(d=>d.id==='restream-account')&&restreamGroupCache){for(const c of Object.values(restreamGroupCache))disposeRestreamGroup(c);restreamGroupCache={};}
  const desired=[];
  for (const item of destinations) {
    const tile = document.createElement('div');
    tile.className = 'destination-tile';tile.dataset.id=item.id;
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'destination-connect';
    open.setAttribute('aria-label', 'Connect or disconnect ' + item.name);
    const name = document.createElement('strong');
    name.textContent = item.id === 'restream-account' ? 'Restream shared feed' : item.name;
    const state = document.createElement('span');
    state.className = 'destination-state destination-state-' + destinationDisplayState(item);
    const current = destinationState(item.id);
    state.textContent = destinationDisplayText(item) + (current === 'offline' ? ' · click to connect' : ' · click to disconnect');
    const host = document.createElement('small');
    if (current === 'reconnecting' && destinationErrors.has(item.id)) {
      const failure = document.createElement('small');
      failure.className = 'destination-error-detail';
      failure.textContent = destinationErrors.get(item.id);
      open.append(failure);
    }
    try { host.textContent = new URL(item.server).hostname; } catch (_) { host.textContent = 'RTMP destination'; }
    open.append(name, host, state);
    open.addEventListener('click', () => { void toggleDestination(item.id); });
    const actions = document.createElement('div');
    actions.className = 'destination-tile-actions';
    const edit = document.createElement('button');
    edit.type = 'button'; edit.innerHTML = '<i class="fa-solid fa-pen" aria-hidden="true"></i>'; edit.title = 'Edit ' + item.name;
    edit.setAttribute('aria-label', 'Edit ' + item.name);
    edit.addEventListener('click', () => openDestinationEditor(item.id));
    const remove = document.createElement('button');
    remove.type = 'button'; remove.innerHTML = '<i class="fa-solid fa-trash-can" aria-hidden="true"></i>'; remove.title = 'Delete ' + item.name;
    remove.className = 'destination-tile-trash';
    remove.setAttribute('aria-label', 'Delete ' + item.name);
    remove.addEventListener('click', () => { void deleteDestination(item.id); });
    actions.append(edit, remove);
    tile.append(open, actions);
    desired.push(item.id==="restream-account"?groupRestream(tile,false):tile);
  }

  const add = document.createElement('button');
  add.type = 'button'; add.className = 'destination-add';
  add.setAttribute('aria-label', 'Add streaming destination');
  const plus = document.createElement('span'); plus.textContent = '+';
  const label = document.createElement('small'); label.textContent = 'Add destination';
  add.append(plus, label);
  add.addEventListener('click', () => openDestinationEditor(null));
  add.dataset.id="add-destination";desired.push(add);window.streamMotion.syncList(destinationGrid,desired);
  renderRestreamWarnings();
  restreamInsightUpdate();
  if (typeof renderLiveDestinations === 'function') renderLiveDestinations();
}

const destinationService = document.getElementById('destination-service');
const editorStatus = document.getElementById('destination-editor-status');
let linkingRestream = false;
function updateDestinationService() {
  const r = destinationService.value === 'restream', linked = destinations.some(d => d.id === 'restream-account');
  const el = id => document.getElementById(id);
  el('destination-manual-fields').hidden = r;
  el('destination-restream-fields').hidden = !r;
  for (const id of ['destination-name','stream-server','stream-key']) el(id).disabled = r;
  el('restream-signup').hidden = !r || linked;
  el('restream-login-help').hidden = linked;
  el('restream-manage').hidden = el('restream-reconnect').hidden = !linked;
  el('restream-account-description').textContent = linked ? 'Your Restream account is connected. Manage channels in your browser, then return to Stream.' : 'Use your own Restream account to stream to multiple channels. A free account supports two destinations.';
  saveDestinationButton.textContent = r ? (linked ? 'Done' : 'Connect account') : 'Save destination';
  editorStatus.textContent = '';
}
destinationService.addEventListener('change', updateDestinationService);

function openDestinationEditor(id) {
  editingDestinationId = id;
  const item = destinations.find(d => d.id === id);
  document.getElementById('destination-editor-title').textContent = item ? 'Edit destination' : 'Add destination';
  document.getElementById('destination-name').value = item?.name || '';
  document.getElementById('stream-server').value = item?.server || '';
  document.getElementById('stream-key').value = '';
  document.getElementById('stream-key').placeholder = item?.keySaved ? 'Saved securely · leave blank to keep' : 'Enter stream key';
  document.getElementById('delete-destination-in-editor').hidden = !item;
  destinationService.value = item?.id === 'restream-account' ? 'restream' : 'custom';
  destinationService.disabled = Boolean(item);
  updateDestinationService();
  window.streamMotion.openDialog(destinationEditor);
  (item ? saveDestinationButton : destinationService).focus();
}
async function connectRestreamDestination() {
  if (linkingRestream) return;
  linkingRestream = true;
  saveDestinationButton.disabled = destinationService.disabled = true;
  document.getElementById('restream-reconnect').disabled = true;
  editorStatus.textContent = 'Waiting for authorization in your browser. Liturgia Stream will reopen after you approve access.';
  try { await window.liturgiaStream.linkRestream(); await refreshDestinationList(); linkingRestream = false; closeDestinationEditor(); destinationStatus.textContent = 'Restream account connected.'; }
  catch (error) { editorStatus.textContent = error.message + ' Retry connecting, or create a free account if you do not have one.'; }
  finally { linkingRestream = false; saveDestinationButton.disabled = false; destinationService.disabled = Boolean(editingDestinationId); document.getElementById('restream-reconnect').disabled = false; }
}
for (const [id,page] of [['restream-signup','signup'],['restream-manage','channels']]) document.getElementById(id).onclick=()=>window.liturgiaStream.openRestreamDashboard(page).catch(e=>editorStatus.textContent=e.message);
document.getElementById('restream-reconnect').onclick=()=>void connectRestreamDestination();
function closeDestinationEditor() { if (linkingRestream) void window.liturgiaStream.cancelRestreamLink(); window.streamMotion.closeDialog(destinationEditor); editingDestinationId = null; }
document.getElementById('destination-editor-close').addEventListener('click', closeDestinationEditor);
document.getElementById('cancel-destination-edit').addEventListener('click', closeDestinationEditor);
destinationEditor.addEventListener('close', () => { if (linkingRestream) void window.liturgiaStream.cancelRestreamLink(); editingDestinationId = null; });

async function refreshDestinationList() {
  const config = await window.liturgiaStream.getConfig();
  destinations = Array.isArray(config.destinations) ? config.destinations : [];
  if (!hasRestreamAccount()) restreamHealth={channels:[]};
  renderDestinationCards();
  void refreshRestreamHealth();
  return config;
}

async function deleteDestination(id) {
  const item = destinations.find(d => d.id === id);
  if (!item) return;
  if (!(await confirmAction('Delete ' + item.name + '? The saved stream key will be deleted too.', 'Delete destination'))) return;
  try {
    await window.liturgiaStream.deleteDestination(id);
    destinationStates.delete(id);
    if (destinationEditor.open) closeDestinationEditor();
    await refreshDestinationList();
    destinationStatus.textContent = item.name + ' deleted.';
  } catch (error) { destinationStatus.textContent = error.message; }
}
document.getElementById('delete-destination-in-editor').addEventListener('click', () => {
  const id = editingDestinationId;
  if (id) void deleteDestination(id);
});

destinationEditorForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (destinationService.value === 'restream') {
    if (destinations.some(d => d.id === 'restream-account')) closeDestinationEditor();
    else await connectRestreamDestination();
    return;
  }
  saveDestinationButton.disabled = true;
  try {
    const saved = await window.liturgiaStream.saveDestination({
      id: editingDestinationId,
      name: document.getElementById('destination-name').value,
      server: document.getElementById('stream-server').value,
      streamKey: document.getElementById('stream-key').value
    });
    const wasConnected = destinationState(saved.id) !== 'offline';
    closeDestinationEditor();
    await refreshDestinationList();
    destinationStatus.textContent = saved.name + (wasConnected
      ? ' saved. Disconnect and reconnect this destination to apply the new server/key.'
      : ' saved securely.');
  } catch (error) {
    destinationStatus.textContent = error.message;
  } finally { saveDestinationButton.disabled = false; }
});

async function loadEncoderInfo() {
  const infoElement = document.getElementById('encoder-info');
  try {
    const info = await window.liturgiaStream.getEncoderInfo();
    infoElement.textContent = info.available
      ? 'Verified in FFmpeg: ' + info.supported.join(', ') + '. One encoder is shared by all destinations.'
      : info.error;
    if(info.renderingAdapter)infoElement.textContent+=' Actual interface renderer: '+info.renderingAdapter+'.';
    if(info.renderingPlatform&&info.renderingPlatform!=='win32')document.getElementById('rendering-gpu').closest('.inline-fields').hidden=true;
    else if(info.renderingPreferenceSupported===false)infoElement.textContent+=' Windows GPU preference applies to packaged builds only.';
    const select = document.getElementById('encoder-gpu');
    const hardwareNames = new Map((info.gpuOptions || []).map(item => [item.id, item.label]));
    for (const option of select.options) {
      if (option.value === 'auto') continue;
      if(option.value==='browser_h264'){option.disabled=!MediaRecorder.isTypeSupported('video/mp4;codecs=avc1.420028,mp4a.40.2');continue;}
      option.disabled = !hardwareNames.has(option.value);
      if (hardwareNames.has(option.value) && option.value !== 'libx264') {
        const suffix = option.value === 'h264_amf' ? 'AMD AMF' : option.value === 'h264_nvenc' ? 'NVIDIA NVENC' : 'Intel QSV';
        option.textContent = hardwareNames.get(option.value) + ' (' + suffix + ')';
      }
    }
  } catch (error) { infoElement.textContent = 'Encoder detection failed: ' + error.message; }
}

async function loadStreamConfig() {
  try {
    const config = await refreshDestinationList();
    selectedDevices = config.devices || selectedDevices;reconcileWirelessAudioSlots();renderMediaDeviceLists();renderMonitorOutputs();
    void window.wirelessCameras?.initialize();
    const output=config.output||{};setCanvasFormat(output);
    scenes=Array.isArray(config.scenes)?config.scenes.map(s=>isBuiltinScene(s)&&!s.custom?{...defaultEditableScene(s.id),transition:s.transition,...(Array.isArray(s.audioSources)?{audioSources:s.audioSources}:{})}:s):[];for(const s of scenes)for(const l of s.layers||[])l.videoEffects=window.streamVideoEffects.normalizeChain(l.videoEffects);
    document.getElementById("restream-auto-restore").checked=config.restreamAutoRestore===true;
    activeSceneId=config.activeSceneId||'camera-program';confirmedSceneId=activeSceneId;renderScenes();
    const preset = Object.entries(presetOutput).find(([, value]) =>
      value.width === output.width && value.height === output.height && value.fps === output.fps
    );
    document.getElementById("output-preset").value=preset?preset[0]:"custom";syncFormatFields(output);
    if (Number.isFinite(output.videoBitrateKbps)) document.getElementById('video-bitrate').value = output.videoBitrateKbps;
    if (Number.isFinite(output.audioBitrateKbps)) document.getElementById('audio-bitrate').value = output.audioBitrateKbps;
    document.getElementById('encoder-gpu').value = output.encoderPreference || 'auto';
    document.getElementById('rendering-gpu').value = output.renderingGpuPreference || 'system';
    destinationStatus.textContent = destinations.length
      ? destinations.length + ' destination(s) saved securely.' : 'Add a destination to begin.';
  } catch (error) { destinationStatus.textContent = 'Could not load saved settings: ' + error.message; }
}

document.getElementById('save-quality').addEventListener('click', async () => {
  const preset = presetOutput[document.getElementById('output-preset').value] || readCustomFormat();if(!preset){destinationStatus.textContent='Enter even dimensions between 160 and 3840, and FPS from 5 to 60.';return;}
  try {
    const previous = await window.liturgiaStream.getConfig();
    const output = await window.liturgiaStream.saveQuality({
      ...preset,
      videoBitrateKbps: Number(document.getElementById('video-bitrate').value) || 6000,
      audioBitrateKbps: Number(document.getElementById('audio-bitrate').value) || 160,
      audioSampleRate: 48000,
      encoderPreference: document.getElementById('encoder-gpu').value,
      renderingGpuPreference: document.getElementById('rendering-gpu').value
    });
    let renderingNote = '';
    if ((previous.output?.renderingGpuPreference || 'system') !== output.renderingGpuPreference) {
      try {
        const result = await window.liturgiaStream.applyRenderingGpuPreference(output.renderingGpuPreference);
        renderingNote = result.applied ? ' Restart Stream to apply the Windows interface GPU preference.' : ' ' + result.reason;
      } catch (gpuError) { renderingNote = ' Windows interface GPU preference could not be applied: ' + gpuError.message; }
    }
    if (outputActive) {
      pendingSavedStreamConfig = { output, destinations: previous.destinations };
      applyLiveSettingsButton.hidden = false;
      destinationStatus.textContent = 'Quality saved. Apply it to restart the shared encoder, or leave the current stream running.' + renderingNote;
    } else {
      pendingSavedStreamConfig = null;
      applyLiveSettingsButton.hidden = true;
      setCanvasFormat(output);renderScenes();await persistScenes();destinationStatus.textContent = 'Shared quality saved.' + renderingNote;
    }
  } catch (error) { destinationStatus.textContent = error.message; }
});

let outputActive = false;
const LOCAL_RECORDING_ID='__local-recording';let recordingActive=false,recordingBusy=false,recordingFile='';
let userStoppingOutput = false;
let pendingStreamError = '';
let applyingStreamSettings = false;
let outputAudioContext = null;
let outputSilentSource = null;
let outputCanvasStream = null;
let outputComposedStream = null;
let outputMediaRecorder = null;
let outputReconnectPreparation = Promise.resolve();
let outputPendingWrites = new Set();
let outputChunkWriteQueue = Promise.resolve();
let outputStartedAt = 0;
let outputClockTimer = null;
let currentOutputConfig = { width: 1920, height: 1080, fps: 30, videoBitrateKbps: 6000, audioBitrateKbps: 160, audioSampleRate: 48000 };
const goLiveButton = document.getElementById('go-live');
const recordButton=document.getElementById('record-local'),recordingStatus=document.getElementById('recording-status');
function renderRecordingState(){recordButton.setAttribute('aria-pressed',String(recordingActive));recordButton.setAttribute('aria-label',recordingActive?'Stop local recording':'Start local recording');recordButton.title=recordButton.getAttribute('aria-label');recordButton.disabled=recordingBusy||applyingStreamSettings;}
void window.liturgiaStream.recordingDirectory().then(p=>document.getElementById('recording-directory').value=p).catch(()=>{});
document.getElementById('choose-recording-folder').onclick=async()=>{try{const p=await window.liturgiaStream.chooseRecordingDirectory();if(p)document.getElementById('recording-directory').value=p;}catch(e){destinationStatus.textContent=e.message;}};
recordButton.onclick=async()=>{if(recordingBusy||applyingStreamSettings)return;recordingBusy=true;renderRecordingState();recordingStatus.hidden=false;try{if(recordingActive){recordingStatus.textContent='Finalizing recording…';await window.liturgiaStream.stopRecording();}else{const config=await checkLiveReadiness(true);if(!outputActive){currentOutputConfig={...currentOutputConfig,...config.output};applySceneChangesLive(confirmedScene());outputActive=true;updateProgramReceivers();applyScene();refreshSceneIndicators();}recordingStatus.textContent='Starting local recording…';const result=await window.liturgiaStream.startRecording();recordingFile=result.file;if(outputActive&&!userStoppingOutput)await startOutputRecorder();if(recordingActive)recordingStatus.textContent='Recording to '+recordingFile;}}catch(e){recordingStatus.textContent=e.message;try{const actual=await window.liturgiaStream.getOutputStatus();outputActive=actual.sources.length>0;recordingActive=actual.sources.some(x=>x.id===LOCAL_RECORDING_ID);}catch{} }finally{recordingBusy=false;renderRecordingState();renderAggregateStreamStatus();}};
const diagnosticSampleButton = document.getElementById('capture-media-diagnostic');
const diagnosticSampleStatus = document.getElementById('media-diagnostic-status');
diagnosticSampleButton.addEventListener('click', async () => {
  diagnosticSampleButton.disabled = true;
  diagnosticSampleStatus.textContent = 'Recording 12 seconds of the encoded stream locally…';
  try {
    const result = await window.liturgiaStream.captureMediaDiagnostic();
    const timing = result.videoTiming;
    const summary = 'Local sample: ' + result.path + ' (' + (result.bytes / (1024 * 1024)).toFixed(1) +
      ' MB). Decode: ' + (result.videoDecodes ? 'passed' : 'failed') +
      (timing ? ', keyframes: ' + timing.keyframes +
        ', longest gap: ' + (timing.maximumKeyframeGapSeconds ?? 'unknown') +
        's, timestamp regressions: ' + timing.timestampRegressions : '') + '.';
    diagnosticSampleStatus.textContent = summary + ' Full report: ' + result.reportPath +
      (result.warnings?.length ? ' Warnings: ' + result.warnings.join(' ').slice(0,300) : '');
  } catch (error) {
    diagnosticSampleStatus.textContent = 'Diagnostic failed: ' + error.message;
  } finally { diagnosticSampleButton.disabled = false; }
});
const streamStatusLabel = document.getElementById('stream-status-label');
const streamStatusDetail = document.getElementById('stream-status-detail');
const largeStatusDot = document.querySelector('.large-dot');
const streamElapsed = document.getElementById('stream-elapsed');

function updateStreamElapsed() {
  if (!outputStartedAt) return;
  const seconds = Math.floor((Date.now() - outputStartedAt) / 1000);
  const hours = String(Math.floor(seconds / 3600)).padStart(2, '0');
  const minutes = String(Math.floor((seconds % 3600) / 60)).padStart(2, '0');
  const remainder = String(seconds % 60).padStart(2, '0');
  streamElapsed.textContent = `Duration ${hours}:${minutes}:${remainder}`;
}

async function ensureCameraReady() {
  if(window.wirelessCameras?.is(selectedDevices.cameraId))return;
  if (cameraStream) return;
  if (!selectedDevices.cameraId) throw new Error('Choose a camera on the Video Devices tab first.');
  cameraStream = await navigator.mediaDevices.getUserMedia({
    video: { deviceId: { exact: selectedDevices.cameraId } },
    audio: false
  });
  document.getElementById('camera-preview').srcObject = cameraStream;
  sceneCameraPreview.srcObject = cameraStream;
  applyScene();
}

async function ensureMicrophoneReady() {
  if (audioStream) return;
  if (!selectedDevices.microphoneId) throw new Error('Choose a microphone on the Audio Devices tab first.');
  await startMicrophoneMeter(selectedDevices.microphoneId);
}

function cleanupOutputCapture() { programTransition=null;cleanupMixer();
  outputComposedStream?.getTracks().forEach((track) => track.stop());
  outputComposedStream = null;
  if (outputCanvasStream) outputCanvasStream.getTracks().forEach((track) => track.stop());
  outputCanvasStream = null;
  if (outputSilentSource) outputSilentSource.stop();
  outputSilentSource = null;
  if (outputAudioContext) outputAudioContext.close();
  outputAudioContext = null;offlineMixContext=null;
  outputMediaRecorder = null;
}

let recorderGeneration=0,recorderStopPromise=null;
async function stopOutputRecorder() {
  if(recorderStopPromise)return recorderStopPromise;
  recorderGeneration++;const job=stopOutputRecorderInner();recorderStopPromise=job;try{await job;}finally{if(recorderStopPromise===job)recorderStopPromise=null;}
}
async function stopOutputRecorderInner() {
  const recorder = outputMediaRecorder;
  // Invalidate this generation synchronously. Old WebM chunks must never be
  // sent to a replacement FFmpeg process, even during the recorder's stop event.
  outputMediaRecorder = null;
  if (recorder && recorder.state !== 'inactive') {
    await new Promise((resolve) => {
      recorder.addEventListener('stop', resolve, { once: true });
      try { recorder.stop(); } catch (_) { resolve(); }
    });
  }
  if(recorderStartPromise)await Promise.allSettled([recorderStartPromise]);
  await Promise.allSettled([...outputPendingWrites]);
  cleanupOutputCapture();
}

// Recorder startup is single-flight. Both explicit Connect and FFmpeg's
// ready event may request it, but only one MediaRecorder should ever be made.
let recorderStartPromise = null;
async function startOutputRecorder() {
  if(recorderStopPromise)await recorderStopPromise;
  if(!outputActive||userStoppingOutput)return;
  if (outputMediaRecorder?.state === 'recording') return;
  if (recorderStartPromise) return recorderStartPromise;
  const generation=recorderGeneration;const attempt = startOutputRecorderInner(generation);
  recorderStartPromise = attempt;
  try { await attempt; } catch(error){if(generation!==recorderGeneration)return;cleanupOutputCapture();if(outputActive&&!userStoppingOutput)await window.liturgiaStream.stopOutput().catch(()=>{});throw error;}
  finally { if (recorderStartPromise === attempt) recorderStartPromise = null; }
}
async function startOutputRecorderInner(generation) {
  if (outputMediaRecorder && outputMediaRecorder.state === 'recording') return;
  const scene = liveSceneSnapshot || confirmedScene();
  if (!scene) throw new Error('Choose a scene before going live.');
  // Missing or unavailable cameras are best-effort: keep streaming the other
  // scene sources instead of aborting the whole broadcast.
  if(sceneHasSource(scene,'camera'))await syncSceneCameras(scene,true);
  if(generation!==recorderGeneration||!outputActive||userStoppingOutput)return;
  // A Worship receiver can load its first frame after the output starts.
  // Keep encoding the scene canvas while it connects; paintScene will begin
  // compositing the source as soon as its first frame arrives.


  if (!liveProgramCanvas) {
    liveProgramCanvas = document.createElement('canvas');
    liveProgramCanvas.width = currentOutputConfig.width;
    liveProgramCanvas.height = currentOutputConfig.height;
    liveProgramContext = liveProgramCanvas.getContext('2d');
  }
  if (!liveSceneSnapshot) {
    liveSceneSnapshot = cloneSceneForLive(confirmedScene());
    updateProgramReceivers();
  }
  liveProgramCanvas.width=currentOutputConfig.width;liveProgramCanvas.height=currentOutputConfig.height;
  outputCanvasStream = liveProgramCanvas.captureStream(0);
  // Static scenes do not necessarily trigger canvas-capture frames on every
  // platform. Force an initial painted frame before MediaRecorder begins.
  paintScene(liveProgramContext, liveSceneSnapshot);
  try { outputCanvasStream.getVideoTracks()[0]?.requestFrame?.(); } catch (_) {}
  releaseOfflineMixer();
  outputAudioContext = new AudioContext({ sampleRate: currentOutputConfig.audioSampleRate });
  await outputAudioContext.resume();
  if(generation!==recorderGeneration||!outputActive||userStoppingOutput)return;
  const destination = outputAudioContext.createMediaStreamDestination();
  await connectMixer(destination);
  if(generation!==recorderGeneration||!outputActive||userStoppingOutput){destination.stream.getTracks().forEach(t=>t.stop());return;}
  outputSilentSource=outputAudioContext.createConstantSource();
  const silence=outputAudioContext.createGain();silence.gain.value=0;outputSilentSource.connect(silence).connect(destination);outputSilentSource.start();
  outputComposedStream = new MediaStream([
    ...outputCanvasStream.getVideoTracks(),
    ...destination.stream.getAudioTracks()
  ]);
  const direct=currentOutputConfig.encoderPreference==='browser_h264';
  if(direct&&!supportsDirectCapture(currentOutputConfig))throw new Error('Experimental browser H.264/AAC requires supported MP4 capture at up to 1080p30. Choose another encoder.');
  const mimeType = direct?'video/mp4;codecs=avc1.420028,mp4a.40.2':MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
    ? 'video/webm;codecs=vp8,opus'
    : 'video/webm';
  const recorder = new MediaRecorder(outputComposedStream, {
    mimeType,
    videoBitsPerSecond: direct?currentOutputConfig.videoBitrateKbps*1000:Math.max(2500000, currentOutputConfig.videoBitrateKbps * 1000),
    ...(direct?{videoKeyFrameIntervalDuration:1000}:{}),
    audioBitsPerSecond: currentOutputConfig.audioBitrateKbps * 1000
  });
  outputMediaRecorder = recorder;
  const pipelineLog = (event, details={}) => {
    console.log('[Stream media]', new Date().toISOString(), event, details);
    // Main-process logs remain visible even when the renderer's DevTools are
    // not open. Only nonsecret counters and track status are reported.
    void window.liturgiaStream.logDiagnostic('media-' + event, details).catch(()=>{});
  };
  pipelineLog('recorder-starting',{mimeType,canvasWidth:liveProgramCanvas.width,canvasHeight:liveProgramCanvas.height,tracks:outputComposedStream.getTracks().map(t=>({kind:t.kind,enabled:t.enabled,readyState:t.readyState,muted:t.muted})),fps:currentOutputConfig.fps});
  let rawChunks=0, rawBytes=0, lastMediaLog=0;
  let acceptedEncoderChunks = 0;
  // A static canvas or delayed MediaRecorder timeslice can leave FFmpeg waiting
  // indefinitely on pipe:0. Explicitly flush the first segment and frame.
  const framePump = window.setInterval(() => {
    if (outputMediaRecorder !== recorder || !outputActive || recorder.state !== 'recording') {
      window.clearInterval(framePump); return;
    }
    // Periodic refresh guarantees nonempty MediaRecorder output for static
    // Worship slides even when requestAnimationFrame is throttled.
    const paintStart=performance.now();paintScene(liveProgramContext, liveSceneSnapshot || confirmedScene());if(restreamComment)drawRestreamComment(liveProgramContext);perfCounters.frames++;perfCounters.paintMs+=performance.now()-paintStart;
    try { outputCanvasStream.getVideoTracks()[0]?.requestFrame?.(); } catch (_) {}
  }, 1000 / Math.max(5, Math.min(60, currentOutputConfig.fps || 30)));
  recorder.addEventListener('stop', () => window.clearInterval(framePump), {once:true});
  const firstFrameKick = window.setTimeout(() => {
    if (outputMediaRecorder !== recorder || !outputActive || acceptedEncoderChunks) return;
    try { outputCanvasStream.getVideoTracks()[0]?.requestFrame?.(); } catch (_) {}
    try { if (recorder.state === 'recording') recorder.requestData(); } catch (_) {}
  }, 4500);
  recorder.addEventListener('stop', () => window.clearTimeout(firstFrameKick), {once:true});
  const inputWatchdog = window.setTimeout(() => {
    if (outputMediaRecorder === recorder && outputActive && acceptedEncoderChunks === 0) {
      streamStatusDetail.textContent = 'Encoder is still waiting for video/audio input; no media chunks have been accepted. Check the active scene, capture tracks, and recording pipeline.';
    }
  }, 12000);
  recorder.addEventListener('stop', () => window.clearTimeout(inputWatchdog), {once:true});
  recorder.ondataavailable = (event) => {
    if (!event.data || !event.data.size || !outputActive || outputMediaRecorder !== recorder) {pipelineLog('recorder-empty-or-stopped',{bytes:event.data?.size||0,state:recorder.state});return;}
    rawChunks++;rawBytes+=event.data.size;perfCounters.bytes+=event.data.size;
    if(Date.now()-lastMediaLog>3000){lastMediaLog=Date.now();pipelineLog('recorder-chunks',{chunks:rawChunks,bytes:rawBytes,lastBytes:event.data.size,acceptedEncoderChunks,recorderState:recorder.state});}
    // Blob.arrayBuffer() and IPC are asynchronous: serialize them so FFmpeg
    // always sees the EBML header before any following WebM media chunks.
    const blob=event.data;
    const write = outputChunkWriteQueue.then(async () => {
      if (!outputActive || outputMediaRecorder !== recorder) return;
      const data = await blob.arrayBuffer();
      if (!outputActive || outputMediaRecorder !== recorder) return;
      const accepted=await window.liturgiaStream.sendOutputChunk(data);
      if (accepted) acceptedEncoderChunks++;
      else pipelineLog('ipc-chunk-rejected',{bytes:data.byteLength,recorderState:recorder.state,acceptedEncoderChunks});
    }).catch((error) => {
      if (outputActive && !userStoppingOutput && outputMediaRecorder === recorder) {
        streamStatusDetail.textContent = error.message;
      }
    });
    outputChunkWriteQueue = write;
    outputPendingWrites.add(write);
    void write.finally(() => outputPendingWrites.delete(write));
  };
  recorder.onerror = (event) => {
    pipelineLog('recorder-error',{message:event.error?.message,code:event.error?.name});
    streamStatusDetail.textContent = event.error?.message || 'The local video input stopped.';
  };
  recorder.start(100);
  pipelineLog('recorder-started',{state:recorder.state,mimeType});
}


function compactDestinationError(raw) {
  const error = String(raw || '');
  const reason = error.match(/Operation not permitted|Permission denied|Connection refused|Connection timed out|Connection reset|End of file|I\/O error|Invalid argument|Unauthorized|Forbidden|Authentication failed|TLS[^.\n]*/i);
  if (reason) return reason[0].slice(0, 75);
  return error.replace(/\[[^\]]+\]/g, '').replace(/Error opening output files?:?/gi, '').trim().slice(0, 90) || 'Connection failed';
}
function renderAggregateStreamStatus() {
  const active = destinations.filter(d => destinationState(d.id) !== 'offline');
  const transmitting = active.filter(d => destinationState(d.id) === 'live');
  const pending = active.filter(d => destinationState(d.id) !== 'live');
  if (!active.length) {
    streamStatusLabel.textContent = recordingActive?'Recording locally':'Not streaming';
    largeStatusDot.classList.remove('live');
  } else if (transmitting.length) {
    streamStatusLabel.textContent = pending.length ? 'Sending data (partial)' : 'Sending data';
    largeStatusDot.classList.add('live');
  } else {
    streamStatusLabel.textContent = active.some(d => destinationState(d.id) === 'reconnecting')
      ? 'Reconnecting…' : 'Connecting…';
    largeStatusDot.classList.remove('live');
  }
  if (transmitting.length) {
    const platformStates = transmitting.map(d => d.name + ': ' + destinationDisplayText(d));
    const retrying = pending.filter(d => destinationState(d.id) === 'reconnecting');
    streamStatusDetail.textContent = platformStates.join(' · ') +
      (retrying.length ? ' · Retrying ' + retrying.map(d => d.name).join(', ') + ' every 2 seconds.' : '');
  } else if (active.length && active.some(d => destinationState(d.id) === 'reconnecting')) {
    const errors = active.filter(d => destinationState(d.id) === 'reconnecting');
    streamStatusDetail.textContent = 'Failed destinations retry every 2 seconds: ' +
      errors.map(d => d.name + (destinationErrors.has(d.id) ? ' (' + compactDestinationError(destinationErrors.get(d.id)) + ')' : '')).join(', ');
  }
  if (transmitting.length && !outputStartedAt) {
    outputStartedAt = Date.now();
    streamElapsed.hidden = false;
    updateStreamElapsed();
    if (outputClockTimer === null) outputClockTimer = window.setInterval(updateStreamElapsed, 1000);
  } else if (!transmitting.length && outputStartedAt) {
    outputStartedAt = 0;
    if (outputClockTimer !== null) window.clearInterval(outputClockTimer);
    outputClockTimer = null;
    streamElapsed.hidden = true;
    streamElapsed.textContent = 'Duration 00:00:00';
  }
}
function renderLiveDestinations() {
  const list = document.getElementById('live-target-statuses');
  if (!list) return;
  const desired=[];
  for (const d of destinations) {
    const line = document.createElement('div');
    line.className = 'live-target-row';line.dataset.id=d.id;
    const action = document.createElement('button');
    action.type = 'button';
    action.className = 'live-target-connect';
    const current = destinationState(d.id);
    action.setAttribute('aria-label', (current === 'offline' ? 'Connect ' : 'Disconnect ') + d.name);
    action.title = current === 'offline' ? 'Connect this destination' : 'Disconnect this destination';
    const name = document.createElement('span');
    name.className = 'live-target-name';
    name.textContent = d.id === 'restream-account' ? 'Restream shared feed' : d.name;
    const state = document.createElement('span');
    state.className = 'destination-state destination-state-' + destinationDisplayState(d);
    state.textContent = destinationDisplayText(d);
    action.append(name, state);
    if (current === 'reconnecting' && destinationErrors.has(d.id)) {
      const failure = document.createElement('span');
      failure.className = 'destination-error-detail';
      failure.title = destinationErrors.get(d.id);
      failure.textContent = compactDestinationError(destinationErrors.get(d.id));
      action.append(failure);
    }
    action.addEventListener('click', () => { void toggleDestination(d.id); });
    line.append(action);
    desired.push(d.id==="restream-account"?groupRestream(line,true):line);
  }

  window.streamMotion.syncList(list,desired);
  const anyActive = destinations.some(d => destinationState(d.id) !== 'offline');
  // One active destination means this is a Stop button, never a Connect
  // button. The click handler independently refreshes backend state.
  goLiveButton.textContent = anyActive ? 'Stop Live' : 'Go Live';
  renderRecordingState();
}
// The saved GPU choice remains unchanged. Compatibility is selected for this
// streaming session only, and only after the operator approves the warning.
async function toggleDestination(id) {
  const item = destinations.find(d => d.id === id);
  if (!item) return;
  if (destinationState(id) !== 'offline') {
    try {
      destinationStates.set(id, 'offline');
      await window.liturgiaStream.stopOutput(id);
      renderDestinationCards();
    } catch (error) { destinationStatus.textContent = error.message; }
    return;
  }
  try {
    if(id==='restream-account' && restreamPreflight([id]) && !(await confirmAction('Start Restream?'+restreamPreflight([id]),'Connect')))return;
    pendingStreamError = '';
    const config = await checkLiveReadiness();
    if(!outputActive)currentOutputConfig = { ...currentOutputConfig, ...(config.output || {}) };
    if (!outputActive) applySceneChangesLive(confirmedScene());
    outputActive = true; updateProgramReceivers();applyScene();refreshSceneIndicators();
    destinationStates.set(id, 'connecting');
    renderDestinationCards();
    await window.liturgiaStream.startOutput([id]);
    // Never depend solely on an Electron child-process 'spawn' event for
    // recorder startup: it can arrive before the renderer is ready or be lost.
    if (outputActive && !userStoppingOutput) await startOutputRecorder();
  } catch (error) {
    destinationStates.set(id, 'offline');
    if (!recordingActive&&![...destinationStates.values()].some(s => s !== 'offline')) outputActive = false;
    destinationStatus.textContent = errorMessage(error);
    renderDestinationCards();
  }
}
document.getElementById('apply-scene-live').addEventListener('click', () => {
  if (!outputActive || !sceneChangesPending || liveSceneSnapshot?.id!==activeSceneId) return;
  applySceneChangesLive();
  streamStatusDetail.textContent = 'Live program switched to ' + (currentScene()?.name || 'the selected scene') + '.';
});

async function handleOutputStatus(status) {
  if(status.sourceId===LOCAL_RECORDING_ID){recordingActive=status.state==='connecting'||status.state==='live';recordingStatus.hidden=false;if(status.file)recordingFile=status.file;if(status.state==='recording-error')recordingStatus.textContent=status.error+(recordingFile?' '+recordingFile:'');else if(status.state==='stopped')recordingStatus.textContent='Saved: '+recordingFile;else recordingStatus.textContent=(status.state==='live'?'Recording':'Starting recording')+(recordingFile?' · '+recordingFile:'…');renderRecordingState();renderAggregateStreamStatus();return;}
  if (status.sourceId) {
    if (status.state === 'reconnecting') destinationErrors.set(status.sourceId, String(status.error || 'Connection interrupted.').replace(/rtmps?:\/\/\S+/gi, '[stream destination]').slice(0, 180));
    if (status.state === 'stopped' || status.state === 'live') destinationErrors.delete(status.sourceId);
    destinationStates.set(status.sourceId, status.state === 'stopped' ? 'offline' : status.state);
    renderDestinationCards();
    if (status.state === 'live') {
      streamStatusLabel.textContent = 'Sending video';
      largeStatusDot.classList.add('live');
      // Replace any stale failure text as soon as this publisher transmits.
      const pending = destinations.filter(d => destinationState(d.id) === 'reconnecting').map(d => d.name);
      streamStatusDetail.textContent = (status.name || 'Destination') + ' is sending video.' +
        (pending.length ? ' Still reconnecting: ' + pending.join(', ') + '.' : '');
    }
    if (status.state === 'reconnecting') {
      const liveNames = destinations.filter(d => destinationState(d.id) === 'live').map(d => d.name);
      streamStatusLabel.textContent = liveNames.length ? 'Sending video (partial)' : 'Destination reconnecting';
      if (!liveNames.length) largeStatusDot.classList.remove('live');
      streamStatusDetail.textContent = (liveNames.length ? 'Sending to ' + liveNames.join(', ') + '. ' : '') +
        (status.name || 'Destination') + ': ' + (status.error || 'Connection interrupted.') +
        ' Retrying in ' + Math.ceil((status.retryInMs || 0) / 1000) + ' seconds.';
    }
    renderAggregateStreamStatus();
    return;
  }
  if (status.state === 'awaiting-input') {
    try {
      await outputReconnectPreparation;
      if (outputActive && !userStoppingOutput) await startOutputRecorder();
    } catch (error) {
      pendingStreamError = errorMessage(error, 'Unable to start the local video encoder. Check the selected devices.');
      streamStatusDetail.textContent = pendingStreamError;
      await stopLiveStream();
    }
    streamStatusLabel.textContent = 'Connecting…';
  } else if (status.state === 'live') {
    streamStatusLabel.textContent = 'Sending video';
    largeStatusDot.classList.add('live');
    const fps = Number.isFinite(status.fps) ? `${Math.round(status.fps)} FPS` : 'Sending video';
    const bitrate = status.bitrate ? ` · ${status.bitrate}` : '';
    const dropped = Number.isFinite(status.droppedFrames) ? ` | ${status.droppedFrames} dropped` : '';
    const resolution = `${currentOutputConfig.width}x${currentOutputConfig.height}`;
    streamStatusDetail.textContent = `${resolution} @ ${fps}${bitrate}${dropped}`;
  } else if (status.state === 'reconnecting') {
    streamStatusLabel.textContent = 'Connection lost';
    largeStatusDot.classList.remove('live');
    const delay = status.retryInMs ? ` Retrying in ${Math.ceil(status.retryInMs / 1000)} seconds.` : ' Retrying now.';
    const rejected = /Error opening output|Error opening output files|IO error: End of file/i.test(status.error || '');
    const reason = String(status.error || '').trim().split(/\r?\n/).filter(Boolean).slice(-2).join(' ').slice(0, 220);
    if (rejected) streamStatusLabel.textContent = 'Destination disconnected';
    streamStatusDetail.textContent = rejected
      ? `The destination closed the connection. Check its stream key and broadcast setup.${delay}${reason ? ` Encoder: ${reason}` : ''}`
      : `${reason ? `Encoder: ${reason}` : 'Connection interrupted.'}${delay}`;
    outputReconnectPreparation = stopOutputRecorder();
  } else if (status.state === 'stopping') {
    streamStatusLabel.textContent = 'Ending stream…';
  } else if (status.state === 'stopped') {
    outputActive = false;recordingActive=false;renderRecordingState();
    liveSceneSnapshot = null;
    sceneChangesPending = false;
    document.getElementById('apply-scene-live').hidden = true;
    updateProgramReceivers();
    // This also happens when the final card is disconnected individually.
    // Release MediaRecorder/audio tracks even without a global Stop click.
    void stopOutputRecorder();
    userStoppingOutput = false;
    pendingSavedStreamConfig = null;
    applyLiveSettingsButton.hidden = true;
    outputStartedAt = 0;
    if (outputClockTimer !== null) window.clearInterval(outputClockTimer);
    outputClockTimer = null;
    streamElapsed.hidden = true;
    streamElapsed.textContent = 'Duration 00:00:00';
    largeStatusDot.classList.remove('live');
    streamStatusLabel.textContent = 'Not streaming';
    streamStatusDetail.textContent = pendingStreamError || 'Your settings are saved for next time.';
    pendingStreamError = '';
    destinationStates.clear();
    renderDestinationCards();
    goLiveButton.disabled = false;
  } else if (status.state === 'connecting') {
    streamStatusLabel.textContent = 'Starting…';
    streamStatusDetail.textContent = status.message || 'Starting the stream encoder.';
  }
  if (outputActive && status.state !== 'stopped') {
    renderLiveDestinations();
    goLiveButton.disabled = applyingStreamSettings;
  }
  if (applyingStreamSettings) goLiveButton.disabled = true;
  if (status.state !== 'stopped') renderAggregateStreamStatus();
  refreshSceneIndicators();
  // Keep Run Update disabled if a stream starts after the download completed.
  if (typeof currentUpdateState !== 'undefined') renderUpdateStatus(currentUpdateState);
}

async function stopLiveStream() {
  if (!outputActive) return;
  userStoppingOutput = true;
  goLiveButton.disabled = true;
  await stopOutputRecorder();
  await window.liturgiaStream.stopOutput();
}

function supportsDirectCapture(o){return o.width<=1920&&o.height<=1920&&o.width*o.height<=2073600&&o.fps<=30&&o.audioSampleRate===48000&&MediaRecorder.isTypeSupported('video/mp4;codecs=avc1.420028,mp4a.40.2');}
async function checkLiveReadiness(recordOnly=false) {
  const config = await window.liturgiaStream.getConfig();
  if (!recordOnly&&!config.destinations?.length) throw new Error('Add at least one stream destination first.');
  if (!recordOnly&&!config.destinations.some(d => d.keySaved)) throw new Error('Enter a stream key for a destination first.');
  // Adding an output while already live must not depend on a scene that is
  // only staged in Preview: the existing on-air snapshot remains authoritative.
  if (outputActive && liveSceneSnapshot) return config;
  if(config.output?.encoderPreference==="browser_h264"&&!supportsDirectCapture(config.output))throw new Error("Browser H.264/AAC requires MP4 support and up to 1080p30.");
  const scene = confirmedScene();
  if (!scene || (scene.custom ? !scene.layers.some((layer) => layer.visible) : !scene.cameraVisible && !scene.programVisible)) throw new Error('Choose a scene with a visible source.');
  if (sceneHasSource(scene,'camera') && !cameraIds().length && !scene.layers?.some(l=>l.type==='camera'&&l.deviceId)) {
    throw new Error('This scene needs a camera. Select one on Video Devices, or choose Liturgia Fullscreen on Scenes.');
  }
  // Do not refuse to start just because the first Worship frame hasn't
  // arrived yet. Stream owns the output canvas and can transmit it while
  // the selected Worship program receiver initializes.
  return config;
}

async function startLiveStream(config) {
  if(config.output?.encoderPreference==="browser_h264"&&!supportsDirectCapture(config.output))throw new Error("Browser H.264/AAC requires MP4 support and up to 1080p30.");
  const ids = (config.destinations || []).map(d => d.id);
  if (!ids.length) throw new Error('Add a streaming destination first.');
  const scene = confirmedScene();
  if(sceneHasSource(scene,'camera'))await syncSceneCameras(scene,true);

  currentOutputConfig = { ...currentOutputConfig, ...(config.output || {}) };
  if (!outputActive) applySceneChangesLive(confirmedScene());
  outputActive = true; updateProgramReceivers();applyScene();refreshSceneIndicators();
  goLiveButton.textContent = 'Starting…';
  goLiveButton.disabled = true;
  streamStatusDetail.textContent = 'Connecting to your streaming destination…';
  try {
    await window.liturgiaStream.startOutput(ids);
    if (outputActive && !userStoppingOutput) await startOutputRecorder();
  } catch (error) {
    outputActive = false;
    renderLiveDestinations();
    goLiveButton.disabled = false;
    throw error;
  }
}

applyLiveSettingsButton.addEventListener('click', async () => {
  if(recordingActive){destinationStatus.textContent='Stop local recording before changing encoder settings.';return;}
  if (!outputActive || !pendingSavedStreamConfig || applyingStreamSettings) return;
  const approved = await confirmAction(
    'Applying new encoder settings requires a brief stream disconnect. Reconnect now?',
    'Reconnect now'
  );
  if (!approved || !outputActive || !pendingSavedStreamConfig || applyingStreamSettings) return;
  const config = pendingSavedStreamConfig;
  applyingStreamSettings = true;
  applyLiveSettingsButton.disabled = true;
  goLiveButton.disabled = true;
  destinationStatus.textContent = 'Restarting encoder with saved settings.';
  try {
    await stopLiveStream();
    setCanvasFormat(config.output);renderScenes();await persistScenes();await startLiveStream(config);
    pendingSavedStreamConfig = null;
    applyLiveSettingsButton.hidden = true;
    destinationStatus.textContent = `Reconnecting at ${config.output.videoBitrateKbps} kbps video. Check Live for the incoming bitrate.`;
  } catch (error) {
    destinationStatus.textContent = `Could not reconnect: ${error.message}`;
    if (!outputActive) {
      goLiveButton.textContent = 'Go Live';
      goLiveButton.disabled = false;
    }
  } finally {
    applyingStreamSettings = false;
    applyLiveSettingsButton.disabled = false;
    goLiveButton.disabled = false;
  }
});

async function toggleBroadcast({expectedStop,confirm=confirmAction,remote=false}={}) {
  if(applyingStreamSettings||goLiveButton.disabled){if(remote)throw Error('Stream is busy');return;}
  const clickedToStop = expectedStop??/^Stop Live$/i.test(goLiveButton.textContent.trim());
  // Reconcile with the backend before deciding which confirmation to show.
  // A stopped publisher must not turn a visible Stop button into Connect All.
  const actual = await window.liturgiaStream.getOutputStatus();
  const activeIds = new Set((actual.sources || []).filter(source=>source.id!==LOCAL_RECORDING_ID).map(source => source.id));
  recordingActive=(actual.sources||[]).some(source=>source.id===LOCAL_RECORDING_ID);
  for (const d of destinations) {
    const source = (actual.sources || []).find(item => item.id === d.id);
    destinationStates.set(d.id, source?.state || 'offline');
    if (source?.state === 'live') destinationErrors.delete(d.id);
  }
  outputActive = activeIds.size > 0 || recordingActive;
  renderDestinationCards();
  // If the button's previous label was stale, only refresh it. Never turn
  // a Stop click into a Connect action (or the reverse) without another click.
  if(clickedToStop!==(activeIds.size>0)){if(remote)throw Error('Stream status changed');return;}
  const remaining = destinations.filter(d => !activeIds.has(d.id));
  if (activeIds.size > 0) {
    if (!(await confirm('Disconnect every streaming destination?', 'Disconnect all'))) return;
    try { await window.liturgiaStream.stopBroadcasts(); }
    catch (error) { streamStatusDetail.textContent = error.message;if(remote)throw error; }
    return;
  }
  let config;
  try { config = await checkLiveReadiness(); }
  catch (error) { streamStatusDetail.textContent = error.message;if(remote)throw error;return; }
  const proposed = remaining.map(d => d.id);
  const ids = proposed;
  if(!ids.length){if(remote)throw Error('No streaming destinations configured');return;}
  if (!(await confirm('Connect ' + ids.length + ' outgoing feed(s)?' + restreamPreflight(ids), 'Connect selected'))) return;
  pendingStreamError = '';
  goLiveButton.disabled = true;
  try {
    if(!outputActive)currentOutputConfig = { ...currentOutputConfig, ...(config.output || {}) };
    if (!outputActive) { applySceneChangesLive(confirmedScene()); outputActive = true; updateProgramReceivers();applyScene();refreshSceneIndicators(); }
    for (const id of ids) destinationStates.set(id, 'connecting');
    renderDestinationCards();
    await window.liturgiaStream.startOutput(ids);
    if (outputActive && !userStoppingOutput) await startOutputRecorder();
    renderLiveDestinations();
  } catch (error) {
    streamStatusDetail.textContent = errorMessage(error, 'Unable to start streaming.');
    for (const d of remaining) destinationStates.set(d.id, 'offline');
    if (!recordingActive&&![...destinationStates.values()].some(s => s !== 'offline')) outputActive = false;
    renderDestinationCards();
    if(remote)throw error;
  } finally { goLiveButton.disabled = false; }
}
goLiveButton.addEventListener('click',()=>void toggleBroadcast().catch(e=>streamStatusDetail.textContent=e.message));
function renderLocalMetrics(status){
  const el=document.getElementById('local-stream-metrics');if(!el)return;
  el.hidden=!outputActive;if(el.hidden){el.textContent='';return;}
  const format=m=>m&&Date.now()-m.updatedAt<5000?[
    Number.isFinite(m.fps)?m.fps.toFixed(1)+' fps':null,
    Number.isFinite(m.bitrate)?Math.round(m.bitrate)+' kbps':null,
    Number.isFinite(m.drop_frames)?m.drop_frames+' discarded':null
  ].filter(Boolean).join(' | '):'Waiting for statistics';
  el.textContent=['Encoder: '+format(status.encoderMetrics),...(status.sources||[]).map(s=>s.name+' publisher: '+format(s.metrics))].join('\n');
  el.style.whiteSpace='pre-line';
}
window.liturgiaStream.onOutputMetrics?.(renderLocalMetrics);
window.setInterval(()=>{if(outputActive)window.liturgiaStream.getOutputStatus().then(renderLocalMetrics).catch(()=>{});else renderLocalMetrics({});},2000);
window.liturgiaStream.onOutputStatus((status) => {
  const safeStatus=JSON.parse(JSON.stringify(status).replace(/rtmps?:\/\/[^"\s]+/gi,'[stream destination]').replace(/FB-[\w?&=%.-]+/gi,'[stream key]'));
  console.log('[Stream state]',new Date().toISOString(),safeStatus);
  void handleOutputStatus(status);
});
window.liturgiaStream.onDiagnostic(entry => console.log('[Stream FFmpeg]',entry.timestamp,entry.category,entry));

window.addEventListener('beforeunload', () => {
  cameraStream?.getTracks().forEach((track) => track.stop());
  if(audioMeterOwnsStream)audioStream?.getTracks().forEach((track) => track.stop());
  if (audioContext) audioContext.close();
  if (programSocket) programSocket.close();
  if (programFrame) programFrame.close();
});
requestAnimationFrame(drawPreview);
void loadStreamConfig().then(()=>Promise.all([refreshVideoDevices(),refreshAudioDevices()])).then(()=>{syncMonitoring();void recoverMixInputs();});
loadEncoderInfo();

// Update controls deliberately mirror Worship's notice -> progress -> Run flow.
// Nothing installs automatically; the main process also rejects Run while streaming.
const updateUi = {
  anchor: document.querySelector('.update-anchor'),
  toggle: document.getElementById('update-toggle'),
  panel: document.getElementById('update-popover'),
  close: document.getElementById('update-close'),
  indicator: document.getElementById('update-indicator'),
  message: document.getElementById('update-message'),
  notes: document.getElementById('update-notes'),
  progress: document.getElementById('update-progress'),
  bar: document.getElementById('update-progress-bar'),
  percent: document.getElementById('update-percent'),
  safety: document.getElementById('update-safety'),
  check: document.getElementById('update-check'),
  release: document.getElementById('update-release'),
  download: document.getElementById('update-download'),
  run: document.getElementById('update-run')
};
let currentUpdateState = { phase: 'idle', supported: false };
let autoOpenedUpdateVersion = '';
function setUpdatePopoverOpen(open) {
  if(!open && updateUi.panel.contains(document.activeElement))updateUi.toggle.focus(); window.streamMotion.show(updateUi.panel,open);
  updateUi.toggle.setAttribute('aria-expanded', String(open));
}
function renderUpdateStatus(status) {
  currentUpdateState = status;
  const phase = status.phase || 'idle';
  const version = status.latestVersion || '';
  const ready = phase === 'downloaded';
  if ((phase === 'available' || ready) && version && autoOpenedUpdateVersion !== version) {
    autoOpenedUpdateVersion = version;
    setUpdatePopoverOpen(true);
  }
  updateUi.indicator.hidden = !(phase === 'available' || phase === 'downloading' || ready);
  updateUi.indicator.classList.toggle('ready', ready);
  updateUi.toggle.title = ready ? `Update ${version} ready to install` : phase === 'available' ? `Update ${version} available` : 'Check for updates';
  const messages = {
    idle: `Installed version ${status.currentVersion}.`,
    checking: 'Checking GitHub for updates…',
    available: `Update ${version} is available (installed ${status.currentVersion}).`,
    current: `Liturgia Stream ${status.currentVersion} is up to date.`,
    downloading: `Downloading update ${version}…`,
    downloaded: `Update ${version} downloaded and ready to install.`,
    unsupported: 'Automatic updates are available in installed builds (Windows, macOS, or Linux AppImage).',
    error: `Update check failed: ${status.error || 'Unknown error'}`
  };
  updateUi.message.textContent = messages[phase] || messages.idle;
  updateUi.notes.hidden = !status.releaseNotes || !['available', 'downloading', 'downloaded'].includes(phase);
  updateUi.notes.textContent = (status.releaseNotes || '').replace(/<p[^>]*>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<[^>]+>/g, '').replace(/\n{3,}/g, '\n\n').trim();
  updateUi.progress.hidden = !['downloading', 'downloaded'].includes(phase);
  const percent = Math.max(0, Math.min(100, Number(status.percent) || 0));
  updateUi.bar.style.width = `${percent}%`;
  updateUi.percent.textContent = `${Math.round(percent)}%`;
  updateUi.check.disabled = phase === 'checking' || phase === 'downloading';
  updateUi.release.hidden = !['available', 'downloading', 'downloaded'].includes(phase);
  updateUi.download.hidden = phase !== 'available';
  updateUi.download.disabled = phase !== 'available';
  const outputsRunning = outputActive || [...destinationStates.values()].some(s => s !== 'offline' && s !== 'stopped');
  updateUi.run.hidden = !ready;
  updateUi.run.disabled = !ready || outputsRunning;
  updateUi.run.title = outputsRunning ? 'Stop all streaming outputs before installing this update' : 'Install downloaded update';
  updateUi.run.setAttribute('aria-describedby', outputsRunning ? 'update-safety' : 'update-message');
  updateUi.safety.hidden = !ready || !outputsRunning;
}
updateUi.toggle.addEventListener('click', () => setUpdatePopoverOpen(updateUi.toggle.getAttribute('aria-expanded')!=='true'));
updateUi.close.addEventListener('click', () => setUpdatePopoverOpen(false));
document.addEventListener('pointerdown', (event) => {
  if (updateUi.toggle.getAttribute('aria-expanded')==='true' && !updateUi.anchor.contains(event.target)) setUpdatePopoverOpen(false);
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && updateUi.toggle.getAttribute('aria-expanded')==='true') setUpdatePopoverOpen(false);
});
updateUi.check.addEventListener('click', async () => {
  try { renderUpdateStatus(await window.liturgiaStream.checkForUpdates()); }
  catch (error) { updateUi.message.textContent = `Could not check for updates: ${error.message}`; }
});
updateUi.release.addEventListener('click', async () => {
  try { await window.liturgiaStream.openReleasePage(); }
  catch (error) { updateUi.message.textContent = error.message; }
});
updateUi.download.addEventListener('click', async () => {
  updateUi.download.disabled = true;
  try {
    const result = await window.liturgiaStream.downloadUpdate();
    if (!result.ok) updateUi.message.textContent = result.error;
  } catch (error) { updateUi.message.textContent = error.message; }
});
updateUi.run.addEventListener('click', async () => {
  if (outputActive || [...destinationStates.values()].some(s => s !== 'offline' && s !== 'stopped')) {
    renderUpdateStatus(currentUpdateState);
    return;
  }
  updateUi.run.disabled = true;
  try {
    const result = await window.liturgiaStream.runUpdate();
    if (!result.ok) updateUi.message.textContent = result.error;
  } catch (error) { updateUi.message.textContent = error.message; }
  finally { updateUi.run.disabled = outputActive || currentUpdateState.phase !== 'downloaded'; }
});
window.liturgiaStream.onUpdateStatus(renderUpdateStatus);
window.liturgiaStream.getUpdateStatus().then(renderUpdateStatus).catch((error) => {
  updateUi.message.textContent = `Could not load update status: ${error.message}`;
});
function hasRestreamAccount(){return destinations.some(d=>d.id==='restream-account');}
function restreamChannelLabel(c){return c.platform && c.platform.toLowerCase()!==c.displayName.toLowerCase()?c.platform+' - '+c.displayName:c.displayName;}
function restreamChannelState(c) {
  if(c.expired)return ['unconfirmed','Authorization expired'];
  const selectionUnknown=c.active==null;
  const feed=destinationState('restream-account');
  if(feed==='offline')return c.active===false?['offline','Disabled']:selectionUnknown?['unconfirmed','Selection unknown']:['offline','Enabled - ready to start'];
  if(feed!=='live')return ['connecting','Connecting shared feed'];
  if(restreamHealth.error||!restreamHealth.stream)return ['unconfirmed','Delivery status unavailable'];
  if(c.online===true && c.status!=='DISCONNECTED')return ['live',c.active===false?'Live on platform (disabled in settings)':'Live on platform'];
  if(c.status==='CONNECTED'&&c.bitrate>0){
    const rate=Math.round(c.bitrate/1000)+' kbps';
    return c.online===true?['live','Live - '+rate]:['connecting','Sending - '+rate+(c.online===false?' (not confirmed live)':'')];
  }
  if(c.status==='DISCONNECTED'&&c.active!==false)return ['reconnecting','Destination disconnected'];
  if(c.active===false)return ['offline','Disabled'];
  if(restreamFeedSince&&Date.now()-restreamFeedSince>30000)return ['unconfirmed','No outgoing video confirmed'];
  return ['connecting','Waiting for destination'];
}
function restreamDeliverySummary(channels){
  const selected=channels.filter(c=>c.active===true);
  const unknown=channels.filter(c=>c.active==null);
  const delivered=selected.filter(c=>restreamChannelState(c)[0]==='live');
  const failed=selected.filter(c=>['unconfirmed','reconnecting'].includes(restreamChannelState(c)[0]));
  const unselectedLive=channels.filter(c=>c.active!==true&&restreamChannelState(c)[0]==='live');
  let label=selected.length?delivered.length+'/'+selected.length+' destinations confirmed live.':'No enabled destinations confirmed.';
  if(unknown.length)label+=' '+unknown.length+' selection status unknown.';
  if(unselectedLive.length)label+=' '+unselectedLive.length+' additional platform(s) reporting live.';
  return {selected,delivered,failed,unknown,unselectedLive,label};
}
async function refreshRestreamHealth(){
  if(!hasRestreamAccount()||restreamRefreshPending||restreamChannelBusy.size)return;
  restreamRefreshPending=true;
  try{
    const result=await window.liturgiaStream.restreamHealth();
    if(hasRestreamAccount())restreamHealth=result;
  }catch{restreamHealth={...restreamHealth,error:'Restream health check unavailable.',stream:false,chat:false};}
  finally{restreamRefreshPending=false;renderDestinationCards();}
}
var restreamGroupCache;
function restreamPlatformIcon(platform){
 const p=String(platform||'').toLowerCase().replace(/[^a-z0-9]/g,'');
 if(p.includes('youtube'))return ['fa-brands fa-youtube','#ff5353'];
 if(p.includes('facebook'))return ['fa-brands fa-facebook','#6ca9ff'];
 if(p.includes('twitch'))return ['fa-brands fa-twitch','#b38aff'];
 if(p.includes('linkedin'))return ['fa-brands fa-linkedin','#66a8e8'];
 if(p.includes('instagram'))return ['fa-brands fa-instagram','#f28eb9'];
 if(p.includes('tiktok'))return ['fa-brands fa-tiktok','#e5e5e5'];
 if(p==='x'||p.includes('twitter'))return ['fa-brands fa-x-twitter','#e5e5e5'];
 if(p.includes('kick'))return ['fa-solid fa-k','#74d968'];
 if(p.includes('rumble'))return ['fa-solid fa-circle-play','#9ed56d'];
 return ['fa-solid fa-tower-broadcast','#9fc8ec'];
}
function closeRestreamSetup(c,immediate=false){
 if(!c.selected)return;
 const entry=c.buttons.get(c.selected),overlay=c.overlay;
 c.animation?.cancel();c.animation=null;const revision=++c.revision;
 const r=c.group.getBoundingClientRect(),b=entry?.button.getBoundingClientRect();
 const finish=()=>{if(c.revision!==revision)return;overlay.hidden=true;overlay.style.clipPath='';overlay.replaceChildren();c.selected=null;c.detailSignature=null;c.header.inert=false;c.strip.inert=false;entry?.button.setAttribute('aria-expanded','false');};
 if(immediate||!b||matchMedia('(prefers-reduced-motion: reduce)').matches||document.hidden){finish();return;}
 const to='inset('+Math.max(0,b.top-r.top)+'px '+Math.max(0,r.right-b.right)+'px '+Math.max(0,r.bottom-b.bottom)+'px '+Math.max(0,b.left-r.left)+'px round 12px)';
 overlay.inert=true;const start=getComputedStyle(overlay).clipPath;
 c.animation=overlay.animate([{clipPath:start==='none'?'inset(0px round 12px)':start},{clipPath:to}],{duration:320,easing:'cubic-bezier(.25,.8,.25,1)',fill:'forwards'});
 c.animation.finished.then(finish).catch(()=>{});if(overlay.contains(document.activeElement)){c.strip.inert=false;entry.button.focus({preventScroll:true});c.strip.inert=true;}
}
function openRestreamSetup(c,entry){
 if(c.selected)closeRestreamSetup(c,true);
 c.selected=entry.id;c.detailSignature=null;c.header.inert=true;c.strip.inert=true;entry.button.setAttribute('aria-expanded','true');
 c.overlay.hidden=false;c.overlay.inert=false;refreshRestreamConnector(c,entry);
 const r=c.group.getBoundingClientRect(),b=entry.button.getBoundingClientRect(),revision=++c.revision;
 const from='inset('+Math.max(0,b.top-r.top)+'px '+Math.max(0,r.right-b.right)+'px '+Math.max(0,r.bottom-b.bottom)+'px '+Math.max(0,b.left-r.left)+'px round 12px)';
 const finish=()=>{if(c.revision===revision){c.animation=null;c.overlay.style.clipPath='';c.overlay.querySelector('.restream-connector-done')?.focus({preventScroll:true});}};
 if(matchMedia('(prefers-reduced-motion: reduce)').matches||document.hidden){finish();return;}
 c.animation=c.overlay.animate([{clipPath:from},{clipPath:'inset(0px round 12px)'}],{duration:360,easing:'cubic-bezier(.2,.85,.25,1)',fill:'forwards'});
 c.animation.finished.then(()=>{if(c.revision===revision)c.animation?.cancel();finish();}).catch(()=>{});
}
function refreshRestreamConnector(c,entry){
 const channel=entry.channel,signature=JSON.stringify([channel,restreamChannelState(channel),restreamChannelBusy.has(channel.id),!!restreamHealth.error,restreamHealth.recovery?.[channel.id]]);
 if(entry.detailSignature===signature&&c.live||!c.live&&c.detailSignature===signature)return;
 entry.detailSignature=signature;if(!c.live)c.detailSignature=signature;
 const panel=c.live?entry.content:c.overlay,focused=[...panel.querySelectorAll('button')].indexOf(document.activeElement);
 const row=makeRestreamChannel(channel,c.live);
 if(!c.live){const done=document.createElement('button');done.type='button';done.className='button secondary restream-connector-done';done.setAttribute('aria-label','Done editing connection');done.innerHTML='<i class="fa-solid fa-check" aria-hidden="true"></i>';done.onclick=()=>closeRestreamSetup(c);panel.replaceChildren(row,done);}else panel.replaceChildren(row);
 if(focused>=0)panel.querySelectorAll('button')[focused]?.focus({preventScroll:true});
}
function disposeRestreamGroup(c){if(!c)return;closeRestreamSetup(c,true);for(const e of c.buttons.values())e.menu?.destroy();c.observer?.disconnect();c.abort.abort();}
function groupRestream(parent,live){
 const key=live?'live':'setup';restreamGroupCache||={};let c=restreamGroupCache[key];
 parent.classList.add('restream-feed-header');
 if(!c){
  const group=document.createElement('div');group.dataset.id='restream-account';group.className=(live?'live-target-row restream-feed-live':'destination-tile restream-feed-setup')+' restream-feed-group';
  const strip=document.createElement('div');strip.className='restream-icon-strip';strip.setAttribute('aria-label','Restream destinations');
  const overlay=document.createElement('div');overlay.className='restream-connector-overlay';overlay.hidden=true;overlay.inert=true;
  group.append(parent,strip,overlay);
  c={live,group,strip,overlay,header:parent,headerSignature:parent.outerHTML,buttons:new Map(),selected:null,revision:0,abort:new AbortController()};
  restreamGroupCache[key]=c;
  const page=document.getElementById(live?'page-live':'page-stream');
  c.observer=new MutationObserver(()=>{if(!page.classList.contains('active')){closeRestreamSetup(c,true);for(const e of c.buttons.values())e.menu?.close(true);}});
  c.observer.observe(page,{attributes:true,attributeFilter:['class']});
  document.addEventListener('keydown',e=>{if(!live&&c.selected&&e.key==='Escape'){e.preventDefault();closeRestreamSetup(c);}},{signal:c.abort.signal});
 }else if(c.headerSignature!==parent.outerHTML){
  parent.inert=!!c.selected;c.header.replaceWith(parent);c.header=parent;c.headerSignature=parent.outerHTML;
 }
 const ids=new Set(restreamHealth.channels.map(x=>String(x.id)));
 for(const [id,e] of c.buttons)if(!ids.has(id)){if(c.selected===id)closeRestreamSetup(c,true);e.menu?.destroy();e.button.remove();c.buttons.delete(id);}
 c.strip.querySelector('.restream-empty')?.remove();
 let cursor=c.strip.firstElementChild;
 for(const channel of restreamHealth.channels){
  const id=String(channel.id);let e=c.buttons.get(id);const [iconClass,color]=restreamPlatformIcon(channel.platform);
  if(!e){
   const button=document.createElement('button');button.type='button';button.className='restream-connector-icon';button.dataset.channelId=id;button.setAttribute('aria-expanded','false');const glyph=document.createElement('i');glyph.setAttribute('aria-hidden','true');const dot=document.createElement('span');dot.className='restream-connector-dot';button.append(glyph,dot);e={id,button,glyph,channel};c.buttons.set(id,e);
   button.onclick=()=>{
    if(live){
     for(const other of c.buttons.values())if(other!==e)other.menu?.close(true);
     if(!e.menu){e.content=document.createElement('div');e.content.className='restream-live-connector-content';refreshRestreamConnector(c,e);e.menu=window.createSourceAddMenu(e.button,()=>{},{id:'restream-live-'+crypto.randomUUID(),label:restreamChannelLabel(e.channel),content:e.content,manual:true,width:290,matchAnchor:true,iconClass:e.glyph.className});}
     e.menu.open();
    }else openRestreamSetup(c,e);
   };
  }
  e.channel=channel;e.glyph.className=iconClass;e.button.style.setProperty('--connector-color',color);
  const [state,label]=restreamChannelState(channel);e.button.dataset.state=state;e.button.dataset.enabled=String(channel.active===true);e.button.title=restreamChannelLabel(channel)+' · '+label;e.button.setAttribute('aria-label',e.button.title);
  if(e.button!==cursor)c.strip.insertBefore(e.button,cursor);cursor=e.button.nextElementSibling;
  if(live&&e.menu)refreshRestreamConnector(c,e);else if(!live&&c.selected===id)refreshRestreamConnector(c,e);
 }
 if(!ids.size){const empty=document.createElement('small');empty.className='restream-empty';empty.textContent='No connected destinations';c.strip.append(empty);}
 return c.group;
}
function makeRestreamChannel(c,live) {
  const row=document.createElement("div");row.dataset.id=String(c.id);row.className=live?'live-target-row restream-channel-row':'destination-tile restream-setup-channel';
  const action=document.createElement('div');action.className=live?'live-target-connect':'destination-connect';
  const [state,label]=restreamChannelState(c),name=document.createElement(live?'span':'strong');
  name.className=live?'live-target-name':'';name.textContent=restreamChannelLabel(c);
  const status=document.createElement('span');status.className='destination-state destination-state-'+state;status.textContent=label+(c.viewers!=null&&c.online===true?' | '+c.viewers+' watching':'');
  const via=document.createElement('small');via.textContent='Via Restream';
  action.append(name,via,status);
  const toggle=document.createElement('button');toggle.type='button';toggle.className='restream-switch';toggle.setAttribute('role','switch');toggle.setAttribute('aria-checked',String(c.active===true));toggle.disabled=restreamChannelBusy.has(c.id)||c.active===null||!!restreamHealth.error||(!c.active&&c.expired);
  toggle.title=c.active===null?'Selection unavailable':c.active?'Disable this Restream channel':'Enable this Restream channel';
  toggle.setAttribute('aria-label',toggle.title+' '+name.textContent);
  toggle.onclick=()=>void toggleRestreamChannel(c);
  const controls=document.createElement('div');controls.className='restream-channel-controls';row.append(action,controls);
  const actions=live?document.createElement('div'):controls;
  if(live){actions.className='restream-channel-actions';controls.append(actions);}
  if(/^facebook$/i.test(c.platform||'')){
    const privacy=document.createElement('button');
    privacy.type='button';privacy.className='button secondary restream-privacy';
    privacy.textContent='Privacy settings';
    privacy.title='Open Facebook business integrations. Select Restream.io, then View and edit. Changes apply to future streams.';
    privacy.onclick=()=>window.liturgiaStream.openRestreamDashboard('facebook-privacy').catch(e=>destinationStatus.textContent=e.message);
    actions.append(privacy);
  }
  {
    const fix=document.createElement('button');fix.type='button';fix.className='button secondary restream-repair';fix.textContent=c.expired?'Reconnect':'Manage';fix.title='Open Restream channels in your browser';
    fix.onclick=()=>window.liturgiaStream.openRestreamDashboard('channels',c.id).catch(e=>destinationStatus.textContent=e.message);actions.append(fix);
  }
  if(live&&destinationState('restream-account')==='live'&&c.active===true&&!c.expired&&c.online!==true&&restreamHealth.stream&&!restreamHealth.error){
    const retry=document.createElement('button'),recovery=restreamHealth.recovery?.[c.id];
    retry.type='button';retry.className='button secondary';retry.textContent=recovery?.status==='requested'?'Retry again':'Retry destination';retry.disabled=restreamChannelBusy.has(c.id)||!!recovery?.busy;
    retry.onclick=async()=>{restreamChannelBusy.add(c.id);renderDestinationCards();try{restreamHealth=await window.liturgiaStream.retryRestreamChannel(c.id);}catch(error){streamStatusDetail.textContent=error.message;}finally{restreamChannelBusy.delete(c.id);renderDestinationCards();void refreshRestreamHealth();}};
    actions.append(retry);
    if(recovery?.status==='requested'||recovery?.status==='failed'){const note=document.createElement('small');note.textContent=recovery.status==='requested'?'Resume requested; awaiting delivery.':'Retry failed; review destination.';action.append(note);}
  }
  if(live){const switchRow=document.createElement('div');switchRow.className='restream-channel-switch-row';const caption=document.createElement('span');caption.textContent='Enable destination';switchRow.append(caption,toggle);controls.append(switchRow);}else controls.append(toggle);
  return row;
}
async function toggleRestreamChannel(c) {
  if(restreamChannelBusy.has(c.id))return;
  restreamChannelBusy.add(c.id);renderDestinationCards();
  try{restreamHealth=await window.liturgiaStream.setRestreamChannel(c.id,!c.active);}
  catch(e){const message=e.message.replace(/^Error invoking remote method.*?: Error: /,'');destinationStatus.textContent=message;streamStatusDetail.textContent=message;}
  finally{restreamChannelBusy.delete(c.id);renderDestinationCards();void refreshRestreamHealth();}
}
document.getElementById('restream-auto-restore').addEventListener('change',async e=>{
 const box=e.target;box.disabled=true;
 try{await window.liturgiaStream.saveRestreamAutoRestore(box.checked);}
 catch(error){box.checked=!box.checked;destinationStatus.textContent=error.message;}
 finally{box.disabled=false;void refreshRestreamHealth();}
});
function renderRestreamWarnings(){
  document.getElementById('restream-recovery-settings').hidden=!hasRestreamAccount();
  const linked=hasRestreamAccount(), feed=linked&&destinationState('restream-account')==='live';
  restreamFeedSince=feed?(restreamFeedSince||Date.now()):0;
  const {failed,label,unknown,unselectedLive}=restreamDeliverySummary(restreamHealth.channels);
  const expired=restreamHealth.channels.filter(c=>c.expired&&c.active!==false);
  const messages=[];
  if(linked&&restreamHealth.error)messages.push(restreamHealth.error);
  if(linked&&restreamHealth.needsChatScope)messages.push('Restream account connected. Authorization-expiry alerts require chat access; check the app permissions in Restream.');
  if(linked&&!restreamHealth.error&&!restreamHealth.needsChatScope&&restreamHealth.chat===false)messages.push('Restream authorization monitoring is temporarily unavailable.');
  if(expired.length)messages.push('Authorization expired: '+expired.map(restreamChannelLabel).join(', ')+'. Reconnect on Restream.');
  if(feed)messages.push('Restream: '+label+(failed.length?' Check '+failed.map(restreamChannelLabel).join(', ')+'.':''));
  for(const id of ['restream-setup-health','restream-live-health']){
    const el=document.getElementById(id);if(!el)continue;
    el.textContent=linked?messages.join(' '):'';el.hidden=!el.textContent;
    el.classList.toggle('restream-health-warning',!!(failed.length||expired.length||unknown.length||unselectedLive.length||restreamHealth.error||restreamHealth.needsChatScope));
  }
}
window.setInterval(()=>void refreshRestreamHealth(),10000);
window.addEventListener('focus',()=>void refreshRestreamHealth());

function restreamPreflight(ids){
  if(!ids.includes('restream-account'))return '';
  const active=restreamHealth.channels.filter(c=>c.active===true);
  const expired=active.filter(c=>c.expired);
  if(restreamHealth.error||!active.length)return '\n\nRestream: no enabled destinations could be confirmed. Review your channel settings.';
  return expired.length?'\n\nRestream authorization expired: '+expired.map(restreamChannelLabel).join(', ')+'. These destinations may not receive video.':'';
}
let restreamViewerSamples=[],restreamViewerSession=null,restreamComment=null;
const rsEl=id=>document.getElementById(id);
function restreamInsightUpdate(){
  const panel=rsEl('restream-insights');if(!panel)return;
  panel.hidden=!hasRestreamAccount();if(panel.hidden){restreamComment=null;return;}
  const h=restreamHealth, c=h.channels.filter(x=>x.active===true);
  const known=c.filter(x=>x.viewers!=null&&x.online===true);
  const total=known.length?known.reduce((n,x)=>n+x.viewers,0):null;
  const s=h.incoming;
  if(s&&s.suid!==restreamViewerSession){restreamViewerSession=s.suid;restreamViewerSamples=[];}
  if(s&&total!==null&&(!restreamViewerSamples.length||Date.now()-restreamViewerSamples.at(-1).t>=9000)){
    restreamViewerSamples.push({t:Date.now(),v:total});if(restreamViewerSamples.length>2160)restreamViewerSamples.shift();
  }
  const peak=restreamViewerSamples.length?Math.max(...restreamViewerSamples.map(x=>x.v)):null;
  rsEl('restream-metrics').textContent='Watching: '+(total??'Unavailable')+(known.length<c.length?' (partial)':'')+' | Observed peak: '+(peak??'Unavailable');
  rsEl('restream-ingest').textContent=s?([s.width&&s.height?s.width+' x '+s.height:null,s.fps!=null?s.fps.toFixed(1)+' fps':null,s.bitrate!=null?Math.round(s.bitrate/1000)+' kbps':null,s.loss!=null?'Loss rate '+s.loss:null].filter(Boolean).join(' | ')):'No current ingest telemetry';
  renderRestreamViewerChart();renderRestreamChat();syncRestreamTitleTargets();
}
function drawRestreamComment(ctx){
 ctx.save();ctx.setTransform(ctx.canvas.width/1920,0,0,ctx.canvas.height/1080,0,0);ctx.fillStyle='rgba(16,25,42,0.94)';ctx.fillRect(100,824,1720,176);ctx.fillStyle='#8bdcff';ctx.font='bold 40px sans-serif';ctx.fillText(restreamComment.author,140,878,1620);ctx.fillStyle='#fff';ctx.font='36px sans-serif';let line='',y=930;for(const word of restreamComment.text.split(/\s+/)){const next=line+' '+word;if(ctx.measureText(next).width>1620&&line){ctx.fillText(line.trim(),140,y,1620);y+=42;line=word;if(y>972)break;}else line=next;}if(y<=972)ctx.fillText(line.trim(),140,y,1620);ctx.restore();
}
function renderRestreamViewerChart(){
 const canvas=rsEl('restream-viewer-chart'),ctx=canvas.getContext('2d'),w=canvas.width,h=canvas.height;ctx.clearRect(0,0,w,h);
 const a=restreamViewerSamples.slice(-180);if(!a.length){ctx.fillStyle='#aab5c5';ctx.font='18px sans-serif';ctx.fillText('Awaiting viewer data',12,28);return;}
 const max=Math.max(1,...a.map(x=>x.v));ctx.strokeStyle='#738cb3';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(0,h-10);ctx.lineTo(w,h-10);ctx.stroke();
 ctx.strokeStyle='#62c8ff';ctx.lineWidth=3;ctx.beginPath();a.forEach((x,i)=>{const px=10+i/Math.max(1,a.length-1)*(w-20),py=h-10-x.v/max*(h-22);i?ctx.lineTo(px,py):ctx.moveTo(px,py);});ctx.stroke();
}
let restreamChatKey='';
function renderRestreamChat(){
 const list=rsEl('restream-chat-list'),messages=restreamHealth.messages||[],key=JSON.stringify(messages.map(m=>[m.id,m.author,m.text,m.channelId]));if(key===restreamChatKey)return;restreamChatKey=key;
 const atBottom=list.scrollHeight-list.scrollTop-list.clientHeight<35;const desired=[];
 for(const m of messages){const row=document.createElement('div'),head=document.createElement('strong'),body=document.createElement('p'),btn=document.createElement('button');
 const ch=restreamHealth.channels.find(c=>c.id===m.channelId);head.textContent=m.author+(ch?' | '+restreamChannelLabel(ch):'');body.textContent=m.text;btn.className='button secondary';btn.textContent='Show on air';btn.onclick=async()=>{if(await confirmAction('Display this comment on the broadcast?','Show comment'))restreamComment={author:m.author,text:m.text};};row.dataset.id=String(m.id);row.append(head,body,btn);desired.push(row);}window.streamMotion.syncList(list,desired);
 if(atBottom)list.scrollTop=list.scrollHeight;
}
const titleTarget=rsEl('restream-title-target'),titlePicker=rsEl('restream-title-picker');
function reflectTitlePicker(){titlePicker.querySelector('span').textContent=titleTarget.selectedOptions[0]?.textContent||'All enabled destinations';}
window.createSourceAddMenu(titlePicker,id=>{titleTarget.value=id;reflectTitlePicker();titleTarget.dispatchEvent(new Event('change',{bubbles:true}));},{id:'restream-title-target-menu',label:'Stream title destination',matchAnchor:true,options:()=>[...titleTarget.options].map(o=>[o.value,o.text,o.value==='all'?'globe':'tower-broadcast']),width:300});
function syncRestreamTitleTargets(){
 const el=rsEl('restream-title-target'),value=el.value,c=restreamHealth.channels;
 const key=JSON.stringify(c.map(x=>[x.id,restreamChannelLabel(x),x.active]));
 if(el.dataset.key===key)return;el.dataset.key=key;el.replaceChildren(new Option('All enabled destinations','all'));
 for(const x of c)el.add(new Option(restreamChannelLabel(x),x.id));if([...el.options].some(o=>o.value===value))el.value=value;reflectTitlePicker();
}
rsEl('restream-title-save').onclick=async()=>{
 const title=rsEl('restream-title').value.trim(),desc=rsEl('restream-description').value,selected=rsEl('restream-title-target').value;
 if(!title)return;const ids=restreamHealth.channels.filter(c=>selected==='all'?c.active===true:String(c.id)===selected);
 if(!ids.length)return;const btn=rsEl('restream-title-save');btn.disabled=true;
 try{if(!await confirmAction('Update titles on '+ids.length+' destination(s)?','Update titles'))return;
 const results=await Promise.allSettled(ids.map(c=>window.liturgiaStream.restreamTitle(c.id,title,desc)));
 const failures=ids.filter((_,i)=>results[i].status==='rejected');
 rsEl('restream-insights-status').textContent=failures.length?'Could not update: '+failures.map(restreamChannelLabel).join(', '):'Titles updated.';
 }finally{btn.disabled=false;}
};
rsEl('restream-chat-reply').onclick=()=>window.liturgiaStream.openRestreamDashboard('chat');
rsEl('restream-overlay-clear').onclick=()=>{restreamComment=null;};
async function loadRestreamReports(){
 const btn=rsEl('restream-report-refresh'),el=rsEl('restream-report-event');btn.disabled=true;
 try{const events=await window.liturgiaStream.restreamHistory();el.replaceChildren(new Option('Select completed broadcast',''));for(const e of events)el.add(new Option((e.title||'Untitled')+(e.startedAt?' | '+new Date(e.startedAt*1000).toLocaleDateString():''),e.id));rsEl('restream-report').textContent=events.length?'Select a broadcast.':'No completed events returned.';}
 catch(e){rsEl('restream-report').textContent=e.message;}finally{btn.disabled=false;}
}
rsEl('restream-report-refresh').onclick=()=>void loadRestreamReports();
rsEl('restream-report-event').onchange=async()=>{
 const el=rsEl('restream-report-event'),out=rsEl('restream-report'),id=el.value;
 if(!id){out.textContent='Select a broadcast.';return;}out.textContent='Loading report...';
 try{const d=await window.liturgiaStream.restreamAnalytics(id);if(el.value!==id)return;out.replaceChildren();const entries=[['Total',d.total],...Object.entries(d.byChannel||{}).map(([id,v])=>[restreamHealth.channels.find(c=>String(c.id)===id)?.displayName||'Channel '+id,v])];
 for(const [name,v] of entries){if(!v)continue;const p=document.createElement('p');p.textContent=name+': Average '+(v.mean??'N/A')+' | Peak '+(v.max??'N/A')+' | Views '+(v.viewsTotal??'N/A')+' | Watch minutes '+(v.watchedTime==null?'N/A':Math.round(v.watchedTime/60));out.append(p);}}
 catch(e){if(el.value===id)out.textContent=e.message;}
};

function isBuiltinScene(scene){return ['camera','camera-program','program'].includes(scene?.id);}
function defaultEditableScene(id){
 const camera=id!=='program',program=id!=='camera',layers=[];
 if(camera)layers.push({...newLayer('camera'),id:'builtin-'+id+'-camera',x:0,y:0,width:logicalSize().width,height:logicalSize().height});
 if(program)layers.push({...newLayer('program'),id:'builtin-'+id+'-program',transparent:camera});
 layers.push({...newLayer('widgets'),id:'builtin-'+id+'-widgets'});
 return {id,name:camera?(program?'Camera + Liturgia':'Camera'):'Liturgia Fullscreen',custom:true,cameraVisible:camera,programVisible:program,layers};
}
document.getElementById('reset-builtin-scene').onclick=async()=>{
 const scene=currentScene();if(!isBuiltinScene(scene)||!(await confirmAction('Reset this scene to its default sources and layout?','Reset scene')))return;
 scenes[scenes.indexOf(scene)]=defaultEditableScene(scene.id);selectedLayerId='';renderScenes();persistScenes();
};
const sourceEditButton=document.getElementById('edit-sources');
sourceEditButton.onclick=()=>{
 cancelSourceDrag();
 const editing=layerList.classList.toggle('source-editing');
 sourceEditButton.setAttribute('aria-pressed',String(editing));sourceEditButton.title=editing?'Done editing':'Edit sources';
 sourceEditButton.firstElementChild.className=editing?'fa-solid fa-check':'fa-solid fa-pen';
 for(const row of layerList.children){row.querySelector('.source-actions').inert=editing;row.querySelector('.source-trash').inert=!editing;}
};

const audioSourceEditButton=document.getElementById('edit-audio-sources');
audioSourceEditButton.onclick=()=>{
 cancelSourceDrag();const list=document.getElementById('scene-audio-list'),editing=list.classList.toggle('source-editing');
 audioSourceEditButton.setAttribute('aria-pressed',String(editing));audioSourceEditButton.title=editing?'Done editing':'Edit audio sources';audioSourceEditButton.setAttribute('aria-label',audioSourceEditButton.title);
 audioSourceEditButton.firstElementChild.className=editing?'fa-solid fa-check':'fa-solid fa-pen';
 for(const row of list.children){row.querySelector('.source-actions').inert=editing;row.querySelector('.source-trash').inert=!editing;}
};
let sourceDrag=null,sourceDragRAF=0;
const reducedSourceMotion=()=>matchMedia('(prefers-reduced-motion:reduce)').matches;
function sourceGhost(row){
 const r=row.getBoundingClientRect(),ghost=row.cloneNode(true);
 ghost.classList.add('source-drag-clone','source-editing');ghost.inert=true;ghost.setAttribute('aria-hidden','true');
 Object.assign(ghost.style,{left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px',margin:'0'});
 document.body.append(ghost);return ghost;
}
function sourceFlip(before,rows){
 for(const row of rows){row.getAnimations().forEach(a=>a.cancel());const delta=(before.get(row.dataset.layerId)??row.getBoundingClientRect().top)-row.getBoundingClientRect().top;
 if(Math.abs(delta)>1&&!reducedSourceMotion())row.animate([{transform:'translateY('+delta+'px)'},{transform:'none'}],{duration:260,easing:'cubic-bezier(.2,.8,.2,1)'});}
}
function sourceDragTick(){
 const d=sourceDrag;if(!d?.clone)return;
 if(!d.row.isConnected||currentScene()!==d.scene){cancelSourceDrag();return;}
 const scroller=d.scroller,r=scroller.getBoundingClientRect();
 const edge=Math.min(48,r.height/4),delta=d.y<r.top+edge?-Math.min(14,(r.top+edge-d.y)/3):d.y>r.bottom-edge?Math.min(14,(d.y-r.bottom+edge)/3):0;
 if(delta)scroller.scrollTop+=delta;
 const siblings=[...d.list.children].filter(r=>r!==d.row);
 const target=siblings.find(r=>d.y<r.getBoundingClientRect().top-(getComputedStyle(r).transform==="none"?0:new DOMMatrixReadOnly(getComputedStyle(r).transform).m42)+r.offsetHeight/2);
 if((target||null)!==d.row.nextElementSibling){
 const before=new Map(siblings.map(r=>[r.dataset.layerId,r.getBoundingClientRect().top]));
 if(target)target.before(d.row);else d.list.append(d.row);
 sourceFlip(before,siblings);}
 sourceDragRAF=requestAnimationFrame(sourceDragTick);
}

function cancelSourceDrag(){
 const d=sourceDrag;if(!d)return;sourceDrag=null;cancelAnimationFrame(sourceDragRAF);sourceDragRAF=0;
 d.clone?.remove();d.row.classList.remove('dragging');
 if(d.list.hasPointerCapture(d.id))d.list.releasePointerCapture(d.id);
 if(currentScene()===d.scene&&d.row.isConnected&&d.clone){if(d.list===layerList)renderCustomEditor();else renderSceneAudioSources(d.scene);}
}
for(const list of [layerList,document.getElementById('scene-audio-list')])list.addEventListener('pointerdown',e=>{
 if(sourceDrag||!list.classList.contains('source-editing')||e.button!==0||e.target.closest('.source-trash'))return;
 const row=e.target.closest('.layer-row');if(!row)return;
 let scroller=list;while(scroller.parentElement&&getComputedStyle(scroller).overflowY!=='auto'&&getComputedStyle(scroller).overflowY!=='scroll')scroller=scroller.parentElement;
 sourceDrag={list,row,id:e.pointerId,start:e.clientY,y:e.clientY,scene:currentScene(),clone:null,scroller};
 e.preventDefault();
});
window.addEventListener('pointermove',e=>{
 const d=sourceDrag;if(!d||d.id!==e.pointerId)return;if(e.pointerType==="mouse"&&e.buttons===0){cancelSourceDrag();return;}d.y=e.clientY;
 if(!d.clone){if(Math.abs(e.clientY-d.start)<5)return;
  const r=d.row.getBoundingClientRect();d.offset=d.start-r.top;d.clone=sourceGhost(d.row);try{d.list.setPointerCapture(e.pointerId);}catch{}d.row.classList.add('dragging');sourceDragRAF=requestAnimationFrame(sourceDragTick);}
 d.clone.style.transform='translateY('+(e.clientY-d.offset-parseFloat(d.clone.style.top))+'px)';
});
function finishSourceDrag(e){
 const d=sourceDrag;if(!d||d.id!==e.pointerId)return;

 if(e.type==='pointercancel'){cancelSourceDrag();return;}
 sourceDrag=null;cancelAnimationFrame(sourceDragRAF);sourceDragRAF=0;
 if(!d.clone)return;
 const from=d.clone.getBoundingClientRect(),to=d.row.getBoundingClientRect();d.row.classList.remove('dragging');d.clone.remove();
 if(currentScene()===d.scene&&d.row.isConnected){
  const order=[...d.list.children].map(r=>r.dataset.layerId);
  if(d.list!==layerList){const map=new Map(window.sceneAudio.sources(d.scene).map(r=>[r.id,r]));if(order.length===map.size&&order.every(id=>map.has(id)))applySceneAudioEdit(d.scene,order.map(id=>map.get(id)));else renderSceneAudioSources(d.scene);}
  else{order.reverse();const map=new Map(d.scene.layers.map(l=>[l.id,l]));
  if(order.length===map.size&&order.every(id=>map.has(id))){d.scene.layers=order.map(id=>map.get(id));persistScenes();}
  renderCustomEditor();applyScene();}
  const row=[...d.list.children].find(r=>r.dataset.layerId===d.row.dataset.layerId);
  if(row&&!reducedSourceMotion())row.animate([{transform:'translateY('+(from.top-to.top)+'px)'},{transform:'none'}],{duration:220,easing:'cubic-bezier(.2,.8,.2,1)'});
 }
}
window.addEventListener('pointerup',finishSourceDrag);window.addEventListener('pointercancel',finishSourceDrag);

window.addEventListener('blur',cancelSourceDrag);
window.addEventListener('keydown',e=>{if(e.key==='Escape'&&sourceDrag)cancelSourceDrag();});



for(const list of [layerList,document.getElementById('scene-audio-list')])list.addEventListener('click',e=>{if(list.classList.contains('source-editing')&&e.target.closest('.layer-select')){e.preventDefault();e.stopImmediatePropagation();}},true);

var sceneFormat;
function logicalSize(format=sceneFormat||{width:1920,height:1080}){
 const w=Number(format.width)||1920,h=Number(format.height)||1080,k=1920/Math.max(w,h);
 return {width:Math.round(w*k),height:Math.round(h*k)};
}
function syncFormatFields(format){
 for(const [id,key] of [['canvas-width','width'],['canvas-height','height'],['canvas-fps','fps']])document.getElementById(id).value=format[key];
}
function readCustomFormat(){
 const width=Number(document.getElementById('canvas-width').value),height=Number(document.getElementById('canvas-height').value),fps=Number(document.getElementById('canvas-fps').value);
 return [width,height].every(n=>Number.isInteger(n)&&n>=160&&n<=3840&&n%2===0)&&Number.isInteger(fps)&&fps>=5&&fps<=60?{width,height,fps}:null;
}
function setCanvasFormat(format){const previous=sceneFormat&&logicalSize(sceneFormat);
 sceneFormat={width:format.width||1920,height:format.height||1080,fps:format.fps||30};
 const size=logicalSize();
 if(previous&&(previous.width!==size.width||previous.height!==size.height)){
  const k=Math.min(size.width/previous.width,size.height/previous.height);
  for(const scene of scenes)for(const layer of scene.layers||[]){
   if(Math.abs(layer.x)<1&&Math.abs(layer.y)<1&&Math.abs(layer.width-previous.width)<2&&Math.abs(layer.height-previous.height)<2)Object.assign(layer,{x:0,y:0,width:size.width,height:size.height});
   else Object.assign(layer,{x:Math.round(layer.x*k+(size.width-previous.width*k)/2),y:Math.round(layer.y*k+(size.height-previous.height*k)/2),width:Math.max(20,Math.round(layer.width*k)),height:Math.max(20,Math.round(layer.height*k))});
  }
 }
 for(const c of [preview,editorCanvas]){c.width=size.width;c.height=size.height;}
 document.documentElement.style.setProperty('--stream-aspect',sceneFormat.width+'/'+sceneFormat.height);
 const label=document.getElementById('scene-canvas-dimensions');if(label)label.textContent=sceneFormat.width+' x '+sceneFormat.height+' | Drag to move | corner to resize';
 fitEditorCanvas();fitLiveCanvas();updateProgramReceivers();
}
document.getElementById('output-preset').addEventListener('change',e=>{const p=presetOutput[e.target.value];if(p)syncFormatFields(p);});
for(const id of ['canvas-width','canvas-height','canvas-fps'])document.getElementById(id).addEventListener('input',()=>document.getElementById('output-preset').value='custom');
function fitEditorCanvas(){
 const wrap=editorCanvas.parentElement,panel=wrap.parentElement;if(panel.clientWidth<1||panel.clientHeight<1)return;
 const styles=getComputedStyle(panel),children=Array.from(panel.children).filter(c=>c!==wrap&&getComputedStyle(c).display!=='none');
 const aw=panel.clientWidth-parseFloat(styles.paddingLeft)-parseFloat(styles.paddingRight)-4;
 const ah=panel.clientHeight-parseFloat(styles.paddingTop)-parseFloat(styles.paddingBottom)-children.reduce((n,c)=>n+c.offsetHeight+parseFloat(getComputedStyle(c).marginTop)+parseFloat(getComputedStyle(c).marginBottom),0)-4;
 const r=logicalSize(),w=Math.max(1,Math.min(aw,ah*r.width/r.height));
 wrap.style.width=w+'px';wrap.style.height=w*r.height/r.width+'px';
}
new ResizeObserver(fitEditorCanvas).observe(editorCanvas.parentElement.parentElement);
function matchedSourceFormat(source,fps){
 const w=source?.videoWidth||source?.naturalWidth||source?.width,h=source?.videoHeight||source?.naturalHeight||source?.height;
 if(!Number.isFinite(w)||!Number.isFinite(h)||w<=0||h<=0)return null;
 const k=Math.min(3840/Math.max(w,h),Math.max(1,160/Math.min(w,h)));
 const width=Math.round(w*k/2)*2,height=Math.round(h*k/2)*2;
 if(Math.min(width,height)<160||Math.max(width,height)>3840)return null;
 return {width,height,fps};
}
document.getElementById('match-source-format').onclick=()=>{
 const layer=selectedLayer();
 const source=layer?.type==='camera'?cameraForLayer(layer):layer?.type==='image'?imageCache.get(layer.imagePath):layer?.type==='widgets'?widgetFrames.get(layer.id):layer?.type==='program'?programReceivers.get(layer.id)?.frame:null;
 const format=matchedSourceFormat(source,Number(document.getElementById('canvas-fps').value)||30);
 if(!format){destinationStatus.textContent='Select an available video or image source with supported dimensions in Scenes first.';return;}
 syncFormatFields(format);document.getElementById('output-preset').value='custom';destinationStatus.textContent='Source dimensions selected. Save quality to apply.';
};

var cameraCaptures;
function cameraIds(){return [...new Set([selectedDevices.cameraId,...(selectedDevices.cameraIds||[])].filter(Boolean))];}
function cameraForLayer(layer){
 const id=layer.deviceId||selectedDevices.cameraId||cameraIds()[0];
 if(!cameraIds().includes(id))return null;
 if(window.wirelessCameras?.is(id))return window.wirelessCameras.video(id);
 const v=cameraCaptures?.get(id)?.video;
 return v?.readyState>=2&&window.cameraLifecycle.live(v.srcObject)?v:cameraStream?.getVideoTracks().some(t=>t.readyState==='live'&&t.getSettings().deviceId===id)&&sceneCameraPreview.readyState>=2?sceneCameraPreview:null;
}
function discardCameraCapture(id,entry=cameraCaptures?.get(id)){
 if(!entry||cameraCaptures?.get(id)!==entry)return;
 cameraCaptures.delete(id);window.cameraLifecycle.stop(entry.stream);
 if(entry.video)entry.video.srcObject=null;
 if(cameraStream&&cameraStream===entry.stream){cameraStream=null;sceneCameraPreview.srcObject=null;document.getElementById('camera-preview').srcObject=null;}
}
function cameraZoomRange(id){return window.hardwareZoom.range(cameraCaptures?.get(id)?.stream?.getVideoTracks()[0]);}
function syncHardwareZoom(id,previous=[]){
 const entry=cameraCaptures?.get(id),track=entry?.stream?.getVideoTracks()[0];if(!window.hardwareZoom.range(track))return;
 const f=window.streamVideoEffects.forDevice(selectedDevices.videoEffects,id).findLast(f=>f.type==='hardwareZoom'&&f.enabled);
 if(!f&&!previous.some(f=>f.type==='hardwareZoom'))return;
 entry.zoomControl ||= window.hardwareZoom.controller(track,e=>{document.getElementById('video-message').textContent='Hardware zoom: '+(e.message||e.name);});
 void entry.zoomControl(f?.value??0);
}
function deviceResolutionEffect(id){return window.streamVideoEffects.forDevice(selectedDevices.videoEffects,id).findLast(f=>f.type==='usbResolution'&&f.enabled&&f.width>0&&f.height>0)||null;}
const resolutionApplying=new Set();
async function syncHardwareResolution(id,previous=[]){
 if(!window.hardwareResolution||resolutionApplying.has(id))return;
 const entry=cameraCaptures?.get(id),track=entry?.stream?.getVideoTracks()[0];if(!track)return;
 const f=deviceResolutionEffect(id),cur=window.hardwareResolution.current(track);
 if(f&&cur&&cur.width===f.width&&cur.height===f.height)return;
 if(!f&&!previous.some(x=>x.type==='usbResolution'))return;
 resolutionApplying.add(id);
 try{
  let matched=!!f;
  if(f){
   try{await window.hardwareResolution.apply(track,f.width,f.height);await new Promise(r=>setTimeout(r,250));}catch(e){}
   const now=window.hardwareResolution.current(track);
   matched=!!now&&Math.abs(now.width-f.width)<=8&&Math.abs(now.height-f.height)<=8;
  }
  if(!matched)throw Error('reopen');
 }catch(e){
  const old=cameraCaptures?.get(id);if(old)discardCameraCapture(id,old);
  try{await openCameraInput(id);applyScene();}catch(err){document.getElementById('video-message').textContent='Camera resolution: '+(err.message||err);}
 }finally{resolutionApplying.delete(id);}
}
async function openCameraInput(id){
 if(!id||!cameraIds().includes(id))throw Error('Camera is not registered in Video Devices.');
 if(window.wirelessCameras?.is(id))return {stream:window.wirelessCameras.video(id)?.srcObject||null};
 cameraCaptures ||= new Map();
 const old=cameraCaptures.get(id);if(old&&(!old.stream||window.cameraLifecycle.live(old.stream)))return old.promise;
 if(old)discardCameraCapture(id,old);
 const entry={};cameraCaptures.set(id,entry);
 const valid=()=>cameraCaptures.get(id)===entry&&cameraIds().includes(id);
 entry.promise=(async()=>{
 const t=cameraStream?.getVideoTracks()[0];
 const res=deviceResolutionEffect(id);
 const openFresh=async()=>{
  const base={deviceId:{exact:id},zoom:true};
  if(!res)return navigator.mediaDevices.getUserMedia({video:base,audio:false});
  try{return await navigator.mediaDevices.getUserMedia({video:{...base,width:{exact:res.width},height:{exact:res.height}},audio:false});}
  catch(e){return navigator.mediaDevices.getUserMedia({video:{...base,width:{ideal:res.width},height:{ideal:res.height}},audio:false});}
 };
 entry.stream=t?.getSettings().deviceId===id&&t.readyState==='live'?cameraStream:await window.cameraLifecycle.acquire(openFresh,valid);
 if(!valid())throw Error('Camera was removed');
 for(const track of entry.stream.getVideoTracks())track.addEventListener('ended',()=>{if(cameraCaptures.get(id)===entry){discardCameraCapture(id,entry);cameraFailedAt=0;scheduleVideoRecovery();applyScene();}},{once:true});
 const v=document.createElement('video');v.muted=true;v.playsInline=true;v.srcObject=entry.stream;entry.video=v;await window.cameraLifecycle.timeout(v.play(),5000);
 if(!valid()||!window.cameraLifecycle.live(entry.stream))throw Error('Camera capture ended');
 if(id===selectedDevices.cameraId){cameraStream=entry.stream;sceneCameraPreview.srcObject=entry.stream;const p=document.getElementById('camera-preview');p.srcObject=entry.stream;p.hidden=false;}
 syncHardwareZoom(id);applyScene();return entry;
 })().catch(e=>{if(cameraCaptures.get(id)===entry)discardCameraCapture(id,entry);else window.cameraLifecycle.stop(entry.stream);throw e;});
 return entry.promise;
}
var cameraFailedAt;
function errorMessage(error,fallback='Unexpected error.'){
 const detail=String(error?.message||'').trim();
 return detail||String(error?.name||'').trim()||fallback;
}
function cameraErrorMessage(error){
 const name=String(error?.name||''),detail=String(error?.message||'').trim();
 if(name==='OverconstrainedError'||name==='NotFoundError'||name==='DevicesNotFoundError')return 'Selected camera was not found. Connect it or choose another camera on Video Devices.';
 if(name==='NotAllowedError'||name==='SecurityError')return 'Camera permission was denied. Choose another camera on Video Devices or allow camera access.';
 if(name==='NotReadableError'||name==='AbortError')return detail||'Camera is busy or could not start.';
 if(name==='TimeoutError')return detail||'Camera did not respond.';
 return detail||(name?name+': camera unavailable.':'Camera unavailable.');
}
async function syncSceneCameras(scene,force=false){
 if(!sceneHasSource(scene,'camera'))return true;
 const ids=scene.custom?scene.layers.filter(l=>l.visible&&l.type==='camera').map(l=>l.deviceId||selectedDevices.cameraId||cameraIds()[0]):[selectedDevices.cameraId];
 if(!force&&cameraFailedAt&&Date.now()-cameraFailedAt<3000)return false;
 try{
  await Promise.all([...new Set(ids)].filter(id=>cameraIds().includes(id)).map(openCameraInput));
  cameraFailedAt=0;
  const notice=document.getElementById('video-message');
  if(notice?.textContent?.startsWith('Camera unavailable:'))notice.textContent='';
  return true;
 }catch(e){
  cameraFailedAt=Date.now();
  const message='Camera unavailable: '+cameraErrorMessage(e);
  document.getElementById('video-message').textContent=message;
  console.warn('[Stream camera]',message,e?.name||'');
  return false;
 }
}
function renderLayerCameraDevice(layer){
 const panel=document.getElementById('layer-camera-settings'),select=document.getElementById('layer-camera-device');
 panel.hidden=layer?.type!=='camera';if(panel.hidden)return;
 const items=cameraIds().map(id=>({value:id,text:deviceLabel('video-device',id,savedCameraLabel(id))}));
 select.replaceChildren(new Option('Select registered camera',''),...items.map(o=>new Option(o.text,o.value)));select.options[0].disabled=true;
 if(layer.deviceId&&!items.some(o=>o.value===layer.deviceId))select.add(new Option(savedCameraLabel(layer.deviceId)+' (unavailable)',layer.deviceId));
 select.value=layer.deviceId||selectedDevices.cameraId||'';
}
document.getElementById('layer-camera-device').onchange=async e=>{
 const l=selectedLayer();if(l?.type!=='camera')return;
 const id=e.target.value;if(id&&!cameraIds().includes(id)){renderLayerCameraDevice(l);return;}l.deviceId=id||selectedDevices.cameraId||'';
 applyScene();persistScenes();renderMediaDeviceLists();
};
window.addEventListener('beforeunload',()=>{for(const c of cameraCaptures?.values()||[])c.stream?.getTracks().forEach(t=>t.stop());});

function audioInputs(){
 if(!Array.isArray(selectedDevices.audioInputs))selectedDevices.audioInputs=selectedDevices.microphoneId&&!window.streamWirelessAudioSlots.isAudio(selectedDevices.microphoneId)?[{id:selectedDevices.microphoneId,label:'Microphone',gain:1,muted:false}]:[];
 return selectedDevices.audioInputs;
}
function reconcileWirelessAudioSlots(){
 selectedDevices.audioInputs=window.streamWirelessAudioSlots.reconcile(audioInputs(),selectedDevices.wirelessCameras);
 if(!selectedDevices.audioInputs.some(i=>i.id===selectedDevices.microphoneId))selectedDevices.microphoneId=selectedDevices.audioInputs[0]?.id||'';
}
function deviceLabel(select,id,fallback){return Array.from(document.getElementById(select).options).find(o=>o.value===id)?.text||fallback;}
function renderMediaDeviceLists(){renderSceneAudioSources();renderMixer();window.deviceCards?.refresh();reconcileOfflineMonitoring();}

async function rememberCamera(id){
 if(!id||String(id).startsWith('wireless:'))return;
 const devices=await navigator.mediaDevices.enumerateDevices().catch(()=>[]);
 const d=devices.find(x=>x.kind==='videoinput'&&x.deviceId===id);
 if(!d)return;
 const old=(selectedDevices.cameraIdentities||[]).find(x=>x.id===id);
 const item=window.cameraIdentity.record(d);if(!item.label&&old?.label)item.label=old.label;
 selectedDevices.cameraIdentities=[...(selectedDevices.cameraIdentities||[]).filter(x=>x.id!==id),item];
}
function savedCameraLabel(id){return [...(selectedDevices.cameraIdentities||[]),...(selectedDevices.removedCameraIdentities||[])].find(x=>x.id===id)?.label||'Saved camera';}
async function restoreSceneDevice(kind,id){
 const key=kind==='camera'?'removedCameraIdentities':'removedAudioIdentities';
 const devices=(await navigator.mediaDevices.enumerateDevices().catch(()=>[])).filter(d=>d.kind===(kind==='camera'?'videoinput':'audioinput'));
 const d=devices.find(x=>x.deviceId===id);if(!d)return;
 const old=window.deviceRegistry.restore(selectedDevices[key]||[],d,devices);if(!old)return;
 if(old.id!==id){
 for(const scene of [...scenes,...(liveSceneSnapshot?[liveSceneSnapshot]:[])]){
 if(kind==='camera'){for(const l of scene.layers||[])if(l.type==='camera'&&l.deviceId===old.id)l.deviceId=id;}
 else if(Array.isArray(scene.audioSources))scene.audioSources=window.sceneAudio.remap(scene.audioSources,{[old.id]:id});
 }
 await persistScenes(true);
 }
 selectedDevices[key]=(selectedDevices[key]||[]).filter(x=>x.id!==old.id);
}
async function addVideoDevice(id){
 if(!id)return;
 if(cameraIds().includes(id)){cameraFailedAt=0;try{await openCameraInput(id);}catch(e){document.getElementById('video-message').textContent=e.message;}return;}
 await restoreSceneDevice('camera',id);await rememberCamera(id);
 selectedDevices.cameraIds=[...new Set([...cameraIds(),id])];if(!selectedDevices.cameraId)selectedDevices.cameraId=id;
 await saveDeviceSelections();renderMediaDeviceLists();renderLayerCameraDevice(selectedLayer());
 try{await openCameraInput(id);applyScene();}catch(e){document.getElementById('video-message').textContent=e.message;}
};
async function addAudioDevice(id){
 if(!id||audioInputs().some(i=>i.id===id))return;
 if(window.streamWirelessAudioSlots.isAudio(id))return;
 if(audioInputs().filter(i=>!window.streamWirelessAudioSlots.isAudio(i.id)).length>=12){document.getElementById('audio-message').textContent='Maximum 12 local audio inputs.';return;}
 await restoreSceneDevice('audio',id);
 const found=(await navigator.mediaDevices.enumerateDevices().catch(()=>[])).find(d=>d.kind==='audioinput'&&d.deviceId===id);const input={id,label:found?.label||deviceLabel('audio-device',id,'Microphone'),groupId:found?.groupId||'',gain:1,muted:!!window.wirelessCameras?.isAudio(id)};audioInputs().push(input);
 selectedDevices.microphoneId=audioInputs()[0]?.id||'';
 try{if(outputAudioContext&&mixMaster)await attachAudioInput(input);}catch(e){selectedDevices.audioInputs=audioInputs().filter(i=>i.id!==id);selectedDevices.microphoneId=audioInputs()[0]?.id||'';document.getElementById('audio-message').textContent=e.message;return;}
 await saveDeviceSelections();renderMediaDeviceLists();
};
function registerWirelessAudioInput(id){
 // The channel is created with its camera, not with the incoming media track.
 wirelessAudioChanged(id);
}
function wirelessAudioChanged(id){
 const stream=window.wirelessCameras?.audio(id),entry=mixInputs?.get(id);
 if(entry&&entry.stream!==stream)detachAudioInput(id);
 if(testedAudioDeviceId===id&&audioStream!==stream)void resetMicrophoneMeter().catch(()=>{});
 mixRetryAt.delete(id);if(stream&&audioInputs().some(i=>i.id===id))void recoverMixInputs();
}
async function resolveAudioInputStream(id){
 if(window.wirelessCameras?.isAudio(id)){const stream=window.wirelessCameras.audio(id);return stream?{stream,shared:true}:null;}
 const track=audioStream?.getAudioTracks()[0],shared=audioMeterOwnsStream&&track?.readyState==='live'&&(track.getSettings().deviceId===id||testedAudioDeviceId===id);
 return {stream:shared?audioStream:await navigator.mediaDevices.getUserMedia({audio:{deviceId:{exact:id},echoCancellation:false,noiseSuppression:false,autoGainControl:false},video:false}),shared:!!shared};
}
async function removeAudioInput(id){
 if(window.streamWirelessAudioSlots.isAudio(id)){document.getElementById('audio-message').textContent='This microphone belongs to a saved wireless camera. Mute it, or remove its camera to delete it.';return;}
 const removed=audioInputs().find(i=>i.id===id);if(removed)selectedDevices.removedAudioIdentities=window.deviceRegistry.archive(selectedDevices.removedAudioIdentities||[],removed);
 selectedDevices.audioInputs=audioInputs().filter(i=>i.id!==id);selectedDevices.microphoneId=audioInputs()[0]?.id||'';
 if(testedAudioDeviceId===id)await resetMicrophoneMeter();detachAudioInput(id);await saveDeviceSelections();renderMediaDeviceLists();
}

var mixMaster,mixInputs,mixGeneration,mixProtection,mixMasterRack,offlineMixContext,mixMonitor,audioEditPreviewId;
var monitorDevices=[];
function audioOutputs(){if(!Array.isArray(selectedDevices.audioOutputs))selectedDevices.audioOutputs=(selectedDevices.monitorOutputIds||[]).map(id=>({id,label:'Audio output',monitor:true}));return selectedDevices.audioOutputs;}
function monitorIds(){return audioOutputs().filter(x=>x.monitor===true).map(x=>x.id);}
function addedOutputIds(){return audioOutputs().map(x=>x.id);}
async function addMonitorOutput(id){
 const device=monitorDevices.find(d=>d.deviceId===id);if(!id||!device||addedOutputIds().includes(id))return;
 if(audioOutputs().length>=8){document.getElementById('monitor-output-status').textContent='Maximum eight audio outputs.';return;}
 audioOutputs().push({id,label:device.label||'Audio output',groupId:device.groupId||'',monitor:false});document.getElementById('monitor-output-status').textContent='';renderMonitorOutputs();syncMonitoring();await saveDeviceSelections();
}
async function removeMonitorOutput(id){
 selectedDevices.audioOutputs=audioOutputs().filter(x=>x.id!==id);document.getElementById('monitor-output-status').textContent='';renderMonitorOutputs();syncMonitoring();await saveDeviceSelections();
}
async function setOutputMonitor(id,enabled){
 const output=audioOutputs().find(x=>x.id===id);if(!output)return;
 output.monitor=!!enabled;document.getElementById('monitor-output-status').textContent='';renderMonitorOutputs();syncMonitoring();await saveDeviceSelections();
}
function renderMonitorOutputs(devices=monitorDevices){
 monitorDevices=devices;for(const output of audioOutputs()){const name=devices.find(d=>d.deviceId===output.id)?.label;if(name)output.label=name;}
 window.deviceCards?.refresh();updateMixerMonitorNotice();
}
function monitorOutputLabel(id){return monitorDevices.find(d=>d.deviceId===id)?.label||audioOutputs().find(x=>x.id===id)?.label||'Audio output';}
function updateMixerMonitorNotice(){const el=document.getElementById('mixer-monitor-notice');if(!el)return;const wanted=!!selectedDevices.masterMonitor||audioInputs().some(i=>i.monitor);el.hidden=!wanted||monitorIds().length>0;el.textContent=el.hidden?'':'Enable Monitor on an audio output card in Audio Devices.';}
function setAudioEditPreview(id){audioEditPreviewId=id||null;syncMonitoring();}
function updateEditPreviewNotice(){const el=document.getElementById('audio-edit-monitor-preview');if(!el)return;el.hidden=!audioEditPreviewId;el.textContent=!audioEditPreviewId?'':monitorIds().length?'Live monitor preview':'Enable Monitor on an audio output to hear preview';}
function syncMonitoring(){updateEditPreviewNotice();if(mixMonitor){mixMonitor.setTaps(window.streamAudioMonitor.selectedTaps({...selectedDevices,audioInputs:audioInputs()},mixInputs,mixProtection?.meter.node,audioEditPreviewId));void mixMonitor.setOutputs(monitorIds());}reconcileOfflineMonitoring();}

const mixPending=new Map(),mixRetryAt=new Map();
function createMixMeter(context){
 const node=context.createAnalyser();node.fftSize=2048;
 return {node,buffer:new Float32Array(node.fftSize)};
}
function connectMixProtection(context,master,destination){
 const compressor=context.createDynamicsCompressor(),ceiling=context.createWaveShaper(),meter=createMixMeter(context);
 compressor.threshold.value=-6;compressor.knee.value=0;compressor.ratio.value=20;compressor.attack.value=.003;compressor.release.value=.15;
 const limit=.98,curve=new Float32Array(2049);
 for(let i=0;i<curve.length;i++)curve[i]=Math.max(-limit,Math.min(limit,i/1024-1));
 ceiling.curve=curve;master.connect(compressor).connect(ceiling).connect(meter.node).connect(destination);
 return {compressor,ceiling,meter};
}
function updateMixGains(){
 if(!outputAudioContext||!mixMaster)return;
 const now=outputAudioContext.currentTime;
 mixMaster.gain.setTargetAtTime(selectedDevices.masterMuted?0:selectedDevices.masterGain??1,now,.015);
 for(const i of audioInputs()){const node=mixInputs?.get(i.id)?.gain;if(node)node.gain.setTargetAtTime(i.muted?0:i.gain??1,now,.015);window.sceneAudio.updateGate(mixInputs?.get(i.id),window.sceneAudio.allowed(programScene(),i.id)?1:0,now,programTransition);}
}
async function attachAudioInput(input){
 const pending=mixPending.get(input.id);if(pending)return pending;
 const job=openMixInput(input);mixPending.set(input.id,job);try{return await job;}finally{if(mixPending.get(input.id)===job)mixPending.delete(input.id);}
}
async function openMixInput(input){
 if(!outputAudioContext||!mixMaster||mixInputs.has(input.id))return;
 const context=outputAudioContext,master=mixMaster,generation=mixGeneration;
 const resolved=await resolveAudioInputStream(input.id);if(!resolved)return;const {stream,shared}=resolved;
 const current=audioInputs().find(i=>i.id===input.id);if(generation!==mixGeneration||!current||context!==outputAudioContext||master!==mixMaster||(window.wirelessCameras?.isAudio(input.id)&&window.wirelessCameras.audio(input.id)!==stream)){if(!shared)stream.getTracks().forEach(t=>t.stop());return;}
 let source,gain,meter,rack,sceneGate;try{source=context.createMediaStreamSource(stream);gain=context.createGain();gain.gain.value=current.muted?0:current.gain??1;meter=createMixMeter(context);rack=streamEffectChain.create(context);rack.update(current.effects);source.connect(rack.input);sceneGate=context.createGain();sceneGate.gain.value=window.sceneAudio.allowed(programScene(),input.id)?1:0;rack.output.connect(gain).connect(meter.node).connect(sceneGate).connect(mixMasterRack.input);mixInputs.set(input.id,{source,gain,stream,shared,meter,rack,sceneGate,sceneTarget:sceneGate.gain.value});mixRetryAt.delete(input.id);syncMonitoring();}catch(error){source?.disconnect();rack?.dispose();gain?.disconnect();sceneGate?.disconnect();meter?.node.disconnect();if(!shared)stream.getTracks().forEach(t=>t.stop());throw error;}
 for(const t of stream.getAudioTracks())t.addEventListener("ended",()=>{if(mixInputs?.get(input.id)?.stream!==stream)return;detachAudioInput(input.id);mixRetryAt.set(input.id,Date.now()+1000);},{once:true});
}
function detachAudioInput(id){
 const entry=mixInputs?.get(id);if(!entry)return;entry.source.disconnect();entry.rack?.dispose();entry.gain.disconnect();entry.sceneGate?.disconnect();entry.meter?.node.disconnect();if(!entry.shared)entry.stream.getTracks().forEach(t=>t.stop());mixInputs.delete(id);syncMonitoring();
}
function cleanupMixer(){mixMonitor?.dispose();mixMonitor=null;mixGeneration=(mixGeneration||0)+1;mixPending.clear();mixRetryAt.clear();for(const id of mixInputs?.keys()||[])detachAudioInput(id);mixMasterRack?.dispose();mixMasterRack=null;mixMaster?.disconnect();mixProtection?.compressor.disconnect();mixProtection?.ceiling.disconnect();mixProtection?.meter.node.disconnect();mixMaster=null;mixProtection=null;}
async function connectMixer(destination,{monitor=true}={}){
 cleanupMixer();mixInputs=new Map();mixMaster=outputAudioContext.createGain();mixMasterRack=streamEffectChain.create(outputAudioContext);mixMasterRack.update(selectedDevices.masterEffects);mixMasterRack.output.connect(mixMaster);mixProtection=connectMixProtection(outputAudioContext,mixMaster,destination);if(monitor)mixMonitor=window.streamAudioMonitor.create(outputAudioContext,{onError:(id,error)=>{document.getElementById('monitor-output-status').textContent='Monitoring unavailable for '+(monitorDevices.find(d=>d.deviceId===id)?.label||'selected output')+': '+error;}});updateMixGains();syncMonitoring();
 const generation=mixGeneration;for(const input of audioInputs()){if(generation!==mixGeneration)return;try{await attachAudioInput(input);}catch{if(generation===mixGeneration)mixRetryAt.set(input.id,Date.now()+3000);}}
}

function renderMixer(){
 const box=document.getElementById('audio-mixer-channels');box.replaceChildren();updateMixerMonitorNotice();
 const master={label:'Master',gain:selectedDevices.masterGain??1,muted:!!selectedDevices.masterMuted,monitor:!!selectedDevices.masterMonitor};
 for(const item of [master,...audioInputs()]){
  const isMaster=item===master,row=document.createElement('div');row.className='mixer-channel';row.dataset.meterId=isMaster?'master':item.id;
  const name=document.createElement('label');name.textContent=item.label;
  const value=document.createElement('span');value.className='mixer-gain-value';value.textContent=item.gain>0?(20*Math.log10(item.gain)).toFixed(1)+' dB':'-inf dB';
  const slider=document.createElement('input');slider.type='range';slider.min=-60;slider.max=0;slider.step=.5;slider.value=Math.max(-60,20*Math.log10(Math.max(.001,item.gain)));slider.setAttribute('aria-label',item.label+' volume');
  const mute=document.createElement('button');mute.className='button secondary';mute.setAttribute('aria-label','Mute '+item.label);
  function reflect(){mute.textContent=item.muted?'Unmute':'Mute';mute.setAttribute('aria-pressed',String(item.muted));}reflect();
  slider.oninput=()=>{item.gain=Number(slider.value)<=-60?0:10**(Number(slider.value)/20);if(isMaster)selectedDevices.masterGain=item.gain;value.textContent=Number(slider.value)<=-60?'-inf dB':Number(slider.value).toFixed(1)+' dB';updateMixGains();};
  slider.onchange=()=>void saveDeviceSelections();
  mute.onclick=()=>{item.muted=!item.muted;if(isMaster)selectedDevices.masterMuted=item.muted;reflect();updateMixGains();void saveDeviceSelections();};
    const meter=document.createElement('meter');meter.className='mixer-level';meter.min=-60;meter.max=0;meter.low=-36;meter.high=-6;meter.optimum=-18;meter.value=-60;meter.setAttribute('aria-label',item.label+' peak audio level');
  const level=document.createElement('small');level.className='mixer-db';level.textContent='No signal';
  const fader=document.createElement('div');fader.className='mixer-fader';const ticks=document.createElement('div');ticks.className='mixer-ticks';for(const db of [0,-6,-12,-18,-24,-36,-48,-60]){const tick=document.createElement('span');tick.textContent=db;tick.style.top=(-db/60*100)+'%';ticks.append(tick);}const track=document.createElement('div');track.className='mixer-meter-track';track.append(meter);fader.append(slider,ticks,track);const fx=document.createElement('button');fx.type='button';fx.className='button secondary mixer-fx-link';fx.textContent='FX';fx.setAttribute('aria-label','Edit effects for '+item.label);fx.onclick=()=>{setMixerOpen(false);document.querySelector('[data-page=audio]').click();window.deviceCards?.edit(row.dataset.meterId);};const monitor=document.createElement('button');monitor.type='button';monitor.className='restream-switch mixer-monitor-switch';monitor.setAttribute('role','switch');monitor.setAttribute('aria-label','Monitor '+item.label);monitor.title='Monitor this channel through selected audio outputs';monitor.setAttribute('aria-checked',String(!!item.monitor));monitor.onclick=()=>{const target=isMaster?selectedDevices:audioInputs().find(i=>i.id===item.id);if(!target)return;const key=isMaster?'masterMonitor':'monitor';target[key]=!target[key];item.monitor=target[key];monitor.setAttribute('aria-checked',String(item.monitor));updateMixerMonitorNotice();syncMonitoring();void saveDeviceSelections();};const monRow=document.createElement('div');monRow.className='mixer-monitor-row';const monLabel=document.createElement('small');monLabel.textContent='Monitor';monRow.append(monLabel,monitor);row.append(name,mute,fader,value,level,monRow,fx);box.append(row);
 }
}
function monitorRequested(){return monitorIds().length>0&&(!!audioEditPreviewId||!!selectedDevices.masterMonitor||audioInputs().some(i=>i.monitor));}
let remoteMixerExpires=0;
function offlineMixerWanted(){return audioInputs().length>0&&(mixerOpen||Date.now()<remoteMixerExpires||audioEditPreviewId||monitorRequested());}
function reconcileOfflineMonitoring(){if(outputActive||recorderStartPromise||recorderStopPromise||document.getElementById('benchmark-dialog')?.dataset.stage==='running'&&document.getElementById('benchmark-dialog')?.open)return;if(offlineMixerWanted()){if(!outputAudioContext)void startOfflineMixer();}else if(offlineMixContext)releaseOfflineMixer();}
function releaseOfflineMixer(){const ctx=offlineMixContext;offlineMixContext=null;if(!ctx)return;if(outputAudioContext===ctx){cleanupMixer();outputAudioContext=null;}if(ctx.state!=='closed')void ctx.close().catch(()=>{});}
async function startOfflineMixer(){if(outputActive||!offlineMixerWanted()||outputAudioContext||recorderStartPromise||recorderStopPromise||document.getElementById('benchmark-dialog')?.dataset.stage==='running'&&document.getElementById('benchmark-dialog')?.open)return;const ctx=new AudioContext({sampleRate:currentOutputConfig.audioSampleRate||48000});offlineMixContext=ctx;outputAudioContext=ctx;try{await ctx.resume();if(offlineMixContext!==ctx||outputActive||!offlineMixerWanted()){if(offlineMixContext===ctx)releaseOfflineMixer();return;}const silent=ctx.createGain();silent.gain.value=0;silent.connect(ctx.destination);await connectMixer(silent);}catch(e){if(offlineMixContext===ctx){releaseOfflineMixer();document.getElementById('audio-message').textContent='Mixer preview unavailable: '+e.message;}}}
async function recoverMixInputs(){
 if(!outputActive&&!outputAudioContext){if(offlineMixerWanted())await startOfflineMixer();return;}
 if(!outputAudioContext||!mixMaster)return;
 const generation=mixGeneration;
 for(const input of audioInputs()){
  const entry=mixInputs.get(input.id);
  if(entry&&(!entry.stream.getAudioTracks().some(t=>t.readyState==='live')||(window.wirelessCameras?.isAudio(input.id)&&window.wirelessCameras.audio(input.id)!==entry.stream))){detachAudioInput(input.id);mixRetryAt.set(input.id,Date.now()+1000);}
  if(mixInputs.has(input.id)||mixPending.has(input.id)||(mixRetryAt.get(input.id)||0)>Date.now())continue;
  try{await attachAudioInput(input);}catch{if(generation===mixGeneration)mixRetryAt.set(input.id,Date.now()+5000);}
  if(generation!==mixGeneration)return;
 }
}
window.setInterval(()=>void recoverMixInputs(),2000);
navigator.mediaDevices?.addEventListener('devicechange',()=>{void refreshAudioDevices().then(()=>{syncMonitoring();return recoverMixInputs();}).catch(()=>{});scheduleVideoRecovery();});
window.setInterval(()=>void recoverVideoDevices(),3000);
function readMixPeak(meter){
 if(!meter)return -60;
 meter.node.getFloatTimeDomainData(meter.buffer);let peak=0;
 for(const v of meter.buffer)peak=Math.max(peak,Math.abs(v));
 return Math.max(-60,20*Math.log10(Math.max(peak,.001)));
}
function updateMixerMeters(){
 if(!mixerOpen)return;
 for(const row of document.querySelectorAll('#audio-mixer-channels .mixer-channel')){
  const id=row.dataset.meterId,meter=id==='master'?mixProtection?.meter:mixInputs?.get(id)?.meter;
  const db=readMixPeak(meter),el=row.querySelector('.mixer-level'),label=row.querySelector('.mixer-db');
  el.value=Math.min(0,db);row.style.setProperty('--meter-level',Math.max(0,Math.min(100,(db+60)/60*100))+'%');label.textContent=!meter?(window.wirelessCameras?.isAudio(id)&&!window.wirelessCameras.audio(id)?window.wirelessCameras.audioState(id):mixMaster&&id!=='master'?'Unavailable - retrying':'Inactive'):db<=-60?'No signal':db.toFixed(1)+' dBFS';
  row.classList.toggle('mixer-overload',db>=0);
  const status=row.querySelector('.vst-status'),rack=id==='master'?mixMasterRack:mixInputs?.get(id)?.rack,fx=id==='master'?selectedDevices.masterEffects:audioInputs().find(i=>i.id===id)?.effects;
  row.querySelector('.audio-effects')?.renderVstParameters?.(rack?.getParameters()||[]);
  if(status){const next=rack?.getStatus()||(fx?.vstPath?(fx.vstEnabled?'Configured; loads with the audio mix':'VST3 bypassed'):'No plugin');if(status.textContent!==next)status.textContent=next;}
 }
}
const mixerToggle=document.getElementById('audio-mixer-toggle'),mixerPanel=document.getElementById('audio-mixer-panel');
window.setInterval(updateMixerMeters,100);window.setInterval(()=>{if(remoteMixerExpires&&Date.now()>=remoteMixerExpires){remoteMixerExpires=0;reconcileOfflineMonitoring();}},500);
let mixerOpen=false;
const mixerDock=document.getElementById('audio-mixer-dock');
mixerToggle.innerHTML='<i class="fa-solid fa-sliders" aria-hidden="true"></i>';
mixerToggle.setAttribute('aria-label','Audio mixer');mixerToggle.title='Audio mixer';mixerToggle.classList.add('source-add-trigger');
mixerPanel.hidden=false;mixerPanel.inert=false;
const closeMixer=document.createElement('button');closeMixer.type='button';closeMixer.className='button secondary mixer-collapse';closeMixer.innerHTML='<i class="fa-solid fa-chevron-down"></i>';closeMixer.setAttribute('aria-label','Collapse mixer');mixerPanel.querySelector('.dock-heading').append(closeMixer);const monitorNotice=document.createElement('p');monitorNotice.id='mixer-monitor-notice';monitorNotice.className='helper';monitorNotice.hidden=true;monitorNotice.setAttribute('role','status');mixerPanel.querySelector('.dock-heading').after(monitorNotice);updateMixerMonitorNotice();
const mixerMenu=window.createSourceAddMenu(mixerToggle,()=>{}, {id:'mixer-morph',label:'Audio mixer',icon:'sliders',content:mixerPanel,manual:true,nonmodal:true,width:()=>Math.max(210,Math.min(760,96*(audioInputs().length+1)+40)),onState:open=>{mixerOpen=open;reconcileOfflineMonitoring();}});
function setMixerOpen(open,immediate=false){mixerOpen=!!open;if(open)mixerMenu.open();else mixerMenu.close(immediate);reconcileOfflineMonitoring();}
closeMixer.onclick=()=>setMixerOpen(false);
let mixerDrag=null;
mixerToggle.addEventListener('pointerdown',e=>{if(e.button!==0)return;const r=mixerDock.getBoundingClientRect();mixerDrag={id:e.pointerId,x:e.clientX,y:e.clientY,left:r.left,top:r.top,moved:false};mixerToggle.setPointerCapture(e.pointerId);});
mixerToggle.addEventListener('pointermove',e=>{const d=mixerDrag;if(!d||d.id!==e.pointerId)return;if(Math.hypot(e.clientX-d.x,e.clientY-d.y)>6)d.moved=true;if(!d.moved)return;Object.assign(mixerDock.style,{left:Math.max(12,Math.min(innerWidth-48,d.left+e.clientX-d.x))+'px',top:Math.max(12,Math.min(innerHeight-48,d.top+e.clientY-d.y))+'px',right:'auto',bottom:'auto'});});
function releaseMixer(e){const d=mixerDrag;if(!d||d.id!==e.pointerId)return;mixerDrag=null;if(!d.moved){if(e.type==='pointerup')setMixerOpen(true);return;}const r=mixerDock.getBoundingClientRect(),x=Math.max(12,Math.min(innerWidth-r.width-12,r.left)),y=Math.max(12,Math.min(innerHeight-r.height-12,r.top)),mx=innerWidth-r.width-12,my=innerHeight-r.height-12;const edge=[['x',12,x-12],['x',mx,mx-x],['y',12,y-12],['y',my,my-y]].sort((a,b)=>a[2]-b[2])[0];const left=edge[0]==='x'?edge[1]:x,top=edge[0]==='y'?edge[1]:y;Object.assign(mixerDock.style,{left:left+'px',top:top+'px'});if(!matchMedia('(prefers-reduced-motion: reduce)').matches)mixerDock.animate([{transform:'translate('+(x-left)+'px,'+(y-top)+'px)'},{transform:'none'}],{duration:280,easing:'cubic-bezier(.2,.8,.2,1)'});}
mixerToggle.addEventListener('pointerup',releaseMixer);mixerToggle.addEventListener('pointercancel',releaseMixer);mixerToggle.onclick=e=>{if(e.detail===0)setMixerOpen(!mixerOpen);};
window.addEventListener('resize',()=>{const r=mixerDock.getBoundingClientRect();if(mixerDock.style.left){mixerDock.style.left=Math.max(12,Math.min(innerWidth-r.width-12,r.left))+'px';mixerDock.style.top=Math.max(12,Math.min(innerHeight-r.height-12,r.top))+'px';}});
window.addEventListener('pagehide',()=>{setMixerOpen(false,true);releaseOfflineMixer();});
function fitLiveCanvas(){
 const frame=document.querySelector('#page-live .preview-frame');if(!frame)return;const panel=frame.parentElement;
 if(!panel.clientWidth||!panel.clientHeight)return;
 const cs=getComputedStyle(panel),r=logicalSize();
 const w=panel.clientWidth-parseFloat(cs.paddingLeft)-parseFloat(cs.paddingRight)-2;
 const h=panel.clientHeight-parseFloat(cs.paddingTop)-parseFloat(cs.paddingBottom)-Array.from(panel.children).filter(c=>c!==frame).reduce((n,c)=>n+c.offsetHeight,0)-2;
 const width=Math.max(1,Math.min(w,h*r.width/r.height));frame.style.width=width+'px';frame.style.height=width*r.height/r.width+'px';
}
new ResizeObserver(fitLiveCanvas).observe(document.querySelector('#page-live .preview-card'));
const perfCounters={frames:0,paintMs:0,bytes:0};
const perfPanel=document.getElementById('performance-panel'),perfToggle=document.getElementById('performance-toggle'),perfValues=document.getElementById('performance-values'),perfMessage=document.getElementById('performance-message');
let perfOutputPrevious=null,perfPrevious=null,perfLocal={},perfPending=false,perfEpoch=0;
function sampleRenderPerf(){
 const now=performance.now(),current={...perfCounters,now},previous=perfPrevious;perfPrevious=current;
 const seconds=previous?(now-previous.now)/1000:0,frames=previous?current.frames-previous.frames:0;
 return {fps:outputActive&&seconds>0?frames/seconds:null,targetFps:outputActive?currentOutputConfig?.fps??null:null,paintMs:frames>0?(current.paintMs-previous.paintMs)/frames:null,inputKbps:outputActive&&seconds>0?(current.bytes-previous.bytes)*.008/seconds:null,pendingChunks:outputActive?outputPendingWrites.size:0};
}
const perfFmt=(v,unit='',places=1)=>Number.isFinite(v)?v.toFixed(places)+unit:'Unavailable';
async function refreshPerformance(){
 if(perfPanel.hidden||perfToggle.getAttribute('aria-expanded')!=='true'||perfPending)return;
 const epoch=perfEpoch;perfPending=true;perfLocal=sampleRenderPerf();
 try{
  const {resources:r,output:o,processes=[],hardware={}}=await window.liturgiaStream.getPerformance();if(epoch!==perfEpoch)return;

  const rows=[['System CPU',perfFmt(r.systemCpu,'%')],['App CPU (Electron)',perfFmt(r.appCpu,'%')],['App working set (sum)',perfFmt(r.appWorkingSetKiB==null?null:r.appWorkingSetKiB/1024,' MiB')],['System RAM used',perfFmt((r.systemRamBytes-r.systemFreeBytes)/1073741824,' GiB')],['Render / target FPS',perfFmt(perfLocal.fps)+' / '+perfFmt(perfLocal.targetFps)],['Mean scene paint',perfFmt(perfLocal.paintMs,' ms')],['Recorder input',perfFmt(perfLocal.inputKbps,' kbps',0)],['Pending IPC chunks',perfFmt(perfLocal.pendingChunks,'',0)]];
  const add=(label,m,q)=>{rows.push([label+' FPS',perfFmt(m?.fps)],[label+' bitrate',perfFmt(m?.bitrate,' kbps',0)],[label+' discarded frames',perfFmt(m?.drop_frames,'',0)],[label+' pipe backlog',perfFmt(q==null?null:q/1024,' KiB')]);};
  add('Encoder',o.encoderMetrics,o.encoderQueueBytes);for(const p of o.sources)add('Publisher '+p.number,p.metrics,p.queueBytes);
  for(const p of processes){rows.push([p.label+' CPU',perfFmt(p.cpu,'%')],[p.label+' working set',perfFmt(p.ramBytes==null?null:p.ramBytes/1048576,' MiB')]);}
  for(const g of hardware.gpu||[])rows.push([g.label+' busiest GPU engine',perfFmt(g.busiestEnginePct,'%')],[g.label+' dedicated GPU memory',perfFmt(g.dedicatedBytes==null?null:g.dedicatedBytes/1048576,' MiB')],[g.label+' shared GPU memory',perfFmt(g.sharedBytes==null?null:g.sharedBytes/1048576,' MiB')]);
  rows.push(['System network upload',perfFmt(hardware.network?.txKbps,' kbps',0)],['System network download',perfFmt(hardware.network?.rxKbps,' kbps',0)]);
  const status=window.streamDiagnosticHealth.classify(perfLocal,o,perfOutputPrevious,outputActive?restreamHealth?.incoming:null);perfOutputPrevious=o;
  rows.push(['Render health',status.render],['Encoder health',status.encoder],...status.publishers.map(p=>['Publisher '+p.number+' health',p.status]),['Remote loss',status.remote]);
  const nodes=rows.map(([label,value])=>{const row=document.createElement('div'),k=document.createElement('span'),v=document.createElement('strong');row.className='performance-row';row.dataset.id=label;k.textContent=label;v.textContent=value;row.append(k,v);return row;});
  window.streamMotion.syncList(perfValues,nodes);perfMessage.textContent='FFmpeg discards are not network packet loss. GPU and network counters are Windows-only. Network totals include other applications; GPU memory sums may include shared allocations.';
 }catch{if(epoch===perfEpoch)perfMessage.textContent='Diagnostics unavailable.';}finally{perfPending=false;}
}

function togglePerformance(open){
 perfEpoch++;perfPrevious=null;perfOutputPrevious=null;perfToggle.setAttribute('aria-expanded',String(open));window.streamMotion.show(perfPanel,open);if(open)void refreshPerformance();
}
perfToggle.onclick=()=>togglePerformance(perfToggle.getAttribute('aria-expanded')!=='true');
document.getElementById('performance-close').onclick=()=>togglePerformance(false);
document.getElementById('performance-export').onclick=async()=>{try{if(await window.liturgiaStream.exportPerformance(perfLocal))perfMessage.textContent='Report exported.';}catch{perfMessage.textContent='Could not export report.';}};
window.setInterval(()=>void refreshPerformance(),2000);

window.liturgiaStream.onDockRequest?.(async ({id,action,...args})=>{
 try{
  let result={ok:true};
  if((!['status','mixer-status'].includes(action)||action==='mixer-status'&&args.active===true)&&(!selectedInstanceKey||programSocket?.readyState!==WebSocket.OPEN||args.programStreamUrl!==instancesByKey.get(selectedInstanceKey)?.programStreamUrl))throw Error('Worship Program connection changed');
  const audioSnapshot=()=>[{id:'master',label:'Master',muted:!!selectedDevices.masterMuted,gain:selectedDevices.masterGain??1,monitor:!!selectedDevices.masterMonitor},...audioInputs().map(d=>({id:d.id,label:d.label,muted:!!d.muted,gain:d.gain,monitor:!!d.monitor}))].map(d=>{const meter=d.id==='master'?mixProtection?.meter:mixInputs?.get(d.id)?.meter;return {...d,peakDb:meter?readMixPeak(meter):null};});
  if(action==='mixer-status'){if(args.active===true){remoteMixerExpires=Date.now()+2500;reconcileOfflineMonitoring();}result={programConnected:!!selectedInstanceKey&&programSocket?.readyState===WebSocket.OPEN,programStreamUrl:instancesByKey.get(selectedInstanceKey)?.programStreamUrl||'',audio:audioSnapshot()};
  }else if(action==='status'){
   const actual=await window.liturgiaStream.getOutputStatus();
   result={programConnected:!!selectedInstanceKey&&programSocket?.readyState===WebSocket.OPEN,programStreamUrl:instancesByKey.get(selectedInstanceKey)?.programStreamUrl||'',broadcastWarning:restreamPreflight(destinations.map(d=>d.id)),live:(actual.sources||[]).some(s=>s.id!==LOCAL_RECORDING_ID),scenes:scenes.map(s=>{const item={id:s.id,name:s.name};if(args.thumbnails===true){try{const c=document.createElement('canvas'),size=logicalSize();c.width=192;c.height=Math.max(1,Math.round(192*size.height/size.width));paintScene(c.getContext('2d'),s);item.thumbnail=c.toDataURL('image/jpeg',.65);}catch(_){}}return item;}),preview:activeSceneId,program:programScene()?.id,destinations:destinations.map(d=>({id:d.id,name:d.name,state:destinationStates.get(d.id)||'offline'})),audio:audioSnapshot()};
  }else if(action==='monitor'){
   const master=args.channelId==='master',target=master?selectedDevices:audioInputs().find(d=>d.id===args.channelId);if(!target||typeof args.value!=='boolean')throw Error('Invalid monitor');target[master?'masterMonitor':'monitor']=args.value;updateMixerMonitorNotice();syncMonitoring();await saveDeviceSelections();renderMixer();
  }else if(action==='edit-fx'){
   if(args.channelId!=='master'&&!audioInputs().some(d=>d.id===args.channelId))throw Error('Channel unavailable');setMixerOpen(false);document.querySelector('[data-page=audio]').click();window.deviceCards?.edit(args.channelId);
  }else if(action==='preview-scene'){
   if(!scenes.some(s=>s.id===args.sceneId))throw Error('Scene unavailable');if(activeSceneId!==args.sceneId)await selectScene(args.sceneId);
  }else if(action==='take-scene'){
   if(activeSceneId!==args.sceneId)throw Error('Preview changed');applySceneChangesLive();await persistScenes(true);
  }else if(action==='mute'||action==='gain'){
   const master=args.channelId==='master',target=master?selectedDevices:audioInputs().find(d=>d.id===args.channelId);
   if(!target)throw Error('Channel unavailable');
   if(action==='mute'){if(typeof args.value!=='boolean')throw Error('Invalid mute');target[master?'masterMuted':'muted']=args.value;}
   else{if(!Number.isFinite(args.value)||args.value<0||args.value>1)throw Error('Invalid gain');target[master?'masterGain':'gain']=args.value;}
   updateMixGains();await saveDeviceSelections();renderMixer();
  }else if(action==='start'||action==='stop'){
   if(args.confirmed!==true)throw Error('Broadcast confirmation required');
   await toggleBroadcast({expectedStop:action==='stop',remote:true,confirm:async(message)=>{
    if(args.programStreamUrl!==instancesByKey.get(selectedInstanceKey)?.programStreamUrl||programSocket?.readyState!==WebSocket.OPEN)throw Error('Worship Program connection changed');
    if(action==='start'&&(JSON.stringify(args.destinationIds)!==JSON.stringify(destinations.map(d=>d.id))||args.warning!==restreamPreflight(destinations.map(d=>d.id))))throw Error('Destinations changed; confirm again');
    return true;
   }});
  }else throw Error('Unknown command');
  window.liturgiaStream.dockResult({id,result});
 }catch(error){window.liturgiaStream.dockResult({id,error:error.message||'Stream action failed'});}
});
