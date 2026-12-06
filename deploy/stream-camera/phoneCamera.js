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
async function rpc(op,extra={},keepalive=false){const r=await fetch('signal.php',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,key,op,...extra}),cache:'no-store',credentials:'omit',signal:keepalive?undefined:AbortSignal.timeout(10000),keepalive});const v=await r.json();if(!r.ok)throw Object.assign(Error(v.error||'Signaling unavailable'),{status:r.status});return v;}
function gathering(peer){return new Promise(resolve=>{if(peer.iceGatheringState==='complete')return resolve();const finish=()=>{clearTimeout(t);peer.removeEventListener('icegatheringstatechange',change);resolve();},change=()=>{if(peer.iceGatheringState==='complete')finish();},t=setTimeout(finish,5000);peer.addEventListener('icegatheringstatechange',change);});}
function closePeer(){clearTimeout(timer);if(pc){pc.onconnectionstatechange=null;pc.close();pc=null;}const old=session;session=null;return old?rpc('leave',{session:old},true).catch(()=>{}):Promise.resolve();}
function reconnect(message){const g=++generation;clearTimeout(retry);void closePeer().finally(()=>{if(desired&&g===generation){status(message||'Connection lost. Reconnecting…');retry=setTimeout(connect,Math.min(10000,1000*2**Math.min(attempts++,4)));}});}
async function connect(){
 if(!desired)return;const g=++generation;let own=null;
 try{
  const joined=await rpc('join');own=joined.session;
  if(g!==generation||!desired){void rpc('leave',{session:own},true).catch(()=>{});return;}
  session=own;$('slot').textContent='Camera '+joined.number+' · '+joined.name;
  const peer=new RTCPeerConnection({iceServers:[]});pc=peer;
  const deadline=Date.now()+30000;let answerSet=false;
  peer.onconnectionstatechange=()=>{if(pc!==peer)return;if(peer.connectionState==='connected'){attempts=0;status('Connected to Liturgia Stream');}else if(['failed','disconnected'].includes(peer.connectionState))reconnect();};
  for(const t of stream.getTracks())peer.addTrack(t,stream);
  await peer.setLocalDescription(await peer.createOffer());await gathering(peer);
  if(g!==generation)return;
  await rpc('offer',{session:own,sdp:peer.localDescription.sdp});
  async function poll(){if(g!==generation)return;try{const result=await rpc('poll',{session:own});if(g!==generation)return;if(result.answer&&!answerSet){await peer.setRemoteDescription({type:'answer',sdp:result.answer});answerSet=true;}if(peer.connectionState!=='connected'&&Date.now()>deadline)throw Error('No direct network connection. Retrying…');timer=setTimeout(poll,peer.connectionState==='connected'?4000:900);}catch(e){if(g===generation)handleError(e);}}
  await poll();
 }catch(e){if(g===generation)handleError(e);}
}
function handleError(e){if(e.status===403){stop();status('Pairing link invalid or revoked. Scan a new QR code.');}else reconnect(e.message);}
async function start(){
 if(desired)return;if(!id||!key){status('Scan a camera QR code in Liturgia Stream.');return;}
 if(!navigator.mediaDevices?.getUserMedia){status('Camera access requires trusted HTTPS.');return;}
 savePreferences();desired=true;attempts=0;$('start').disabled=true;$('stop').disabled=false;$('facing').disabled=$('quality').disabled=$('microphone').disabled=true;const g=++generation;
 try{const h=Number($('quality').value),media=await navigator.mediaDevices.getUserMedia({audio:$('microphone').checked?{echoCancellation:false,noiseSuppression:false,autoGainControl:false,channelCount:{ideal:1}}:false,video:{facingMode:{ideal:$('facing').value},height:{ideal:h},width:{ideal:Math.round(h*16/9)},frameRate:{ideal:30,max:30}}});
 if(!desired||g!==generation){media.getTracks().forEach(t=>t.stop());return;}
 stream=media;$('preview').srcObject=new MediaStream(stream.getVideoTracks());for(const t of stream.getVideoTracks())t.onended=()=>{stop();status('Camera stopped. Tap Connect to resume.');};
 try{const lock=await navigator.wakeLock?.request('screen');if(!desired){await lock?.release();return;}wakeLock=lock;}catch{}if(!desired)return;status('Connecting…');void connect();
 }catch(e){if(g===generation){stop();status(e.message);}}
}
function stop(){desired=false;generation++;clearTimeout(retry);void closePeer();stream?.getTracks().forEach(t=>t.stop());stream=null;$('preview').srcObject=null;wakeLock?.release().catch(()=>{});wakeLock=null;$('start').disabled=false;$('stop').disabled=true;$('facing').disabled=$('quality').disabled=$('microphone').disabled=false;status('Disconnected. The camera slot is saved in Stream.');}
loadPreferences();for(const name of ['facing','quality','microphone'])$(name).addEventListener('change',savePreferences);$('start').onclick=start;$('stop').onclick=stop;window.addEventListener('pagehide',stop);document.addEventListener('visibilitychange',async()=>{if(desired&&document.visibilityState==='visible'){try{wakeLock=await navigator.wakeLock?.request('screen');}catch{}}});
if(id&&key)rpc('info').then(v=>{$('slot').textContent='Camera '+v.number+' · '+v.name;status(v.busy?'Camera already in use.':'Ready to connect.');}).catch(e=>status(e.message+' — open Stream and tap Connect to retry.'));
