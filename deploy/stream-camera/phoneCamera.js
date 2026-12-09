'use strict';
const $=id=>document.getElementById(id),status=text=>$('status').textContent=text;
const pair=new URLSearchParams(location.hash.slice(1)),id=pair.get('id'),key=pair.get('token');
let stream,pc,session,retry,timer,desired=false,generation=0,wakeLock,attempts=0;
// Only store camera preferences, never the pairing token. Each slot has its
// own settings on this device; unavailable storage must not prevent capture.
const preferenceKey='liturgia-phone-camera-preferences:'+(/^[a-f0-9]{64}$/.test(id||'')?id:'default');
function loadPreferences(){
 try{
  const p=JSON.parse(localStorage.getItem(preferenceKey)||'{}');
  if(['environment','user'].includes(p.facing))$('facing').value=p.facing;
  if(['480','720','1080'].includes(p.quality))$('quality').value=p.quality;
  $('microphone').checked=p.microphone===true;
 }catch{}
}
function savePreferences(){
 try{localStorage.setItem(preferenceKey,JSON.stringify({facing:$('facing').value,quality:$('quality').value,microphone:$('microphone').checked}));}catch{}
}
// Explicit request deadlines also work on older Safari without AbortSignal.timeout.
async function rpc(op,extra={},keepalive=false){
 const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),10000);
 try{
  const r=await fetch('signal.php',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,key,op,...extra}),cache:'no-store',credentials:'omit',signal:controller.signal,keepalive});
  const v=await r.json();if(!r.ok)throw Object.assign(Error(v.error||'Signaling unavailable'),{status:r.status});return v;
 }finally{clearTimeout(timeout);}
}
function gathering(peer){return new Promise(resolve=>{if(peer.iceGatheringState==='complete')return resolve();const finish=()=>{clearTimeout(t);peer.removeEventListener('icegatheringstatechange',change);resolve();},change=()=>{if(peer.iceGatheringState==='complete')finish();},t=setTimeout(finish,5000);peer.addEventListener('icegatheringstatechange',change);});}
function closePeer(){clearTimeout(timer);if(pc){pc.onconnectionstatechange=null;pc.close();pc=null;}const old=session;session=null;return old?rpc('leave',{session:old},true).catch(()=>{}):Promise.resolve();}
function reconnect(message){
 if(!desired)return;
 const g=++generation;clearTimeout(retry);
 // A failed or stalled release must never prevent a new join. The server
 // validates session IDs, so a late release cannot close the replacement.
 void closePeer();
 status((message||'Connection lost')+' · Reconnecting automatically…');
 retry=setTimeout(()=>{if(desired&&g===generation)void connect();},Math.min(10000,1000*2**Math.min(attempts++,4)));
}
async function capture(g){
 if(stream?.getVideoTracks().some(t=>t.readyState==='live')&&(!$('microphone').checked||stream.getAudioTracks().some(t=>t.readyState==='live')))return true;
 const old=stream;stream=null;old?.getTracks().forEach(t=>{t.onended=null;t.stop();});
 const h=Number($('quality').value),media=await navigator.mediaDevices.getUserMedia({audio:$('microphone').checked?{echoCancellation:false,noiseSuppression:false,autoGainControl:false,channelCount:{ideal:1}}:false,video:{facingMode:{ideal:$('facing').value},height:{ideal:h},width:{ideal:Math.round(h*16/9)},frameRate:{ideal:30,max:30}}});
 if(!desired||g!==generation){media.getTracks().forEach(t=>t.stop());return false;}
 stream=media;$('preview').srcObject=new MediaStream(media.getVideoTracks());
 for(const t of media.getTracks())t.onended=()=>{if(desired&&stream===media)reconnect('Camera or microphone interrupted');};
 return true;
}
async function ensureWakeLock(){
 if(!desired||wakeLock&&!wakeLock.released)return;
 const g=generation;
 try{const lock=await navigator.wakeLock?.request('screen');if(!desired||g!==generation){await lock?.release();return;}wakeLock=lock;}catch{}
}
async function connect(){
 if(!desired)return;const g=++generation;let own=null;
 try{
  if(!await capture(g)||g!==generation||!desired)return;
  void ensureWakeLock();
  const joined=await rpc('join');own=joined.session;
  if(g!==generation||!desired){void rpc('leave',{session:own},true).catch(()=>{});return;}
  session=own;$('slot').textContent='Camera '+joined.number+' · '+joined.name;
  const peer=new RTCPeerConnection({iceServers:[]});pc=peer;
  const deadline=Date.now()+30000;let answerSet=false;
  peer.onconnectionstatechange=()=>{if(pc!==peer)return;if(peer.connectionState==='connected'){attempts=0;status('Connected to Liturgia Stream');}else if(['failed','disconnected'].includes(peer.connectionState))reconnect('Lost connection to Liturgia Stream');};
  for(const t of stream.getTracks())peer.addTrack(t,stream);
  await peer.setLocalDescription(await peer.createOffer());await gathering(peer);
  if(g!==generation)return;
  await rpc('offer',{session:own,sdp:peer.localDescription.sdp});
  async function poll(){if(g!==generation)return;try{const result=await rpc('poll',{session:own});if(g!==generation)return;if(result.answer&&!answerSet){await peer.setRemoteDescription({type:'answer',sdp:result.answer});answerSet=true;}if(g!==generation||!desired)return;if(peer.connectionState!=='connected'&&Date.now()>deadline)throw Error('No direct network connection. Retrying…');timer=setTimeout(poll,peer.connectionState==='connected'?4000:900);}catch(e){if(g===generation)handleError(e);}}
  await poll();
 }catch(e){if(g===generation)handleError(e);}
}
function handleError(e){
 if(e.status===403){stop();status('Pairing link invalid or revoked. Scan a new QR code.');}
 else if(['NotAllowedError','SecurityError','NotSupportedError'].includes(e.name)){stop();status('Camera or microphone permission is unavailable. Grant permission and tap Connect.');}
 else if(e.status===404)reconnect('Waiting for Liturgia Stream to reopen');
 else if(e.status===409)reconnect('Waiting for the camera slot to become available');
 else reconnect(e.name==='AbortError'?'Pairing service timed out':e.message);
}
async function start(){
 if(desired)return;if(!id||!key){status('Scan a camera QR code in Liturgia Stream.');return;}
 if(!navigator.mediaDevices?.getUserMedia){status('Camera access requires trusted HTTPS.');return;}
 savePreferences();desired=true;attempts=0;$('start').disabled=true;$('stop').disabled=false;$('facing').disabled=$('quality').disabled=$('microphone').disabled=true;
 status('Connecting…');void connect();
}
function stop(){desired=false;generation++;clearTimeout(retry);void closePeer();stream?.getTracks().forEach(t=>{t.onended=null;t.stop();});stream=null;$('preview').srcObject=null;wakeLock?.release().catch(()=>{});wakeLock=null;$('start').disabled=false;$('stop').disabled=true;$('facing').disabled=$('quality').disabled=$('microphone').disabled=false;status('Disconnected. The camera slot is saved in Stream.');}
loadPreferences();for(const name of ['facing','quality','microphone'])$(name).addEventListener('change',savePreferences);$('start').onclick=start;$('stop').onclick=stop;window.addEventListener('pagehide',stop);document.addEventListener('visibilitychange',()=>{if(desired&&document.visibilityState==='visible')void ensureWakeLock();});
window.addEventListener('online',()=>{if(desired&&(!pc||pc.connectionState!=='connected'))reconnect('Network restored');});
if(id&&key)rpc('info').then(v=>{$('slot').textContent='Camera '+v.number+' · '+v.name;if(!desired)status(v.busy?'Camera already in use.':'Ready to connect.');}).catch(e=>{if(!desired)status(e.message+' · Tap Connect to wait for Stream.');});

const micToggle=$('microphone-toggle'),micInput=$('microphone');
if(micToggle&&micInput){
 const syncMic=()=>{micToggle.setAttribute('aria-checked',String(micInput.checked));micToggle.disabled=micInput.disabled;};
 micToggle.addEventListener('click',()=>{if(micInput.disabled)return;micInput.checked=!micInput.checked;micInput.dispatchEvent(new Event('change',{bubbles:true}));syncMic();});
 micInput.addEventListener('change',syncMic);
 new MutationObserver(syncMic).observe(micInput,{attributes:true,attributeFilter:['disabled','checked']});
 syncMic();
}
async function revealCameraControls(){
 const panel=document.querySelector('.camera-settings');
 if(!panel||panel.querySelectorAll('.morph-select').length!==2||!micToggle)return;
 if(document.fonts){try{await document.fonts.load('900 16px "Font Awesome 6 Free"');}catch{}}
 panel.removeAttribute('data-controls-pending');panel.setAttribute('aria-busy','false');
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',revealCameraControls,{once:true});else void revealCameraControls();