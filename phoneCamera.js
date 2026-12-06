'use strict';
const $=id=>document.getElementById(id),status=text=>$('status').textContent=text;
const pair=new URLSearchParams(location.hash.slice(1)),id=pair.get('id'),token=pair.get('token');
let stream,pc,ws,retry,deadline,desired=false,generation=0,wakeLock,attempts=0;
function gathering(peer){return new Promise(resolve=>{if(peer.iceGatheringState==='complete')return resolve();const finish=()=>{clearTimeout(t);peer.removeEventListener('icegatheringstatechange',change);resolve();},change=()=>{if(peer.iceGatheringState==='complete')finish();},t=setTimeout(finish,5000);peer.addEventListener('icegatheringstatechange',change);});}
function closePeer(){clearTimeout(deadline);if(pc){pc.onconnectionstatechange=null;pc.close();pc=null;}if(ws){ws.onclose=null;ws.close();ws=null;}}
function reconnect(message){generation++;closePeer();clearTimeout(retry);if(desired){status(message||'Connection lost. Reconnecting…');retry=setTimeout(connect,Math.min(10000,1000*2**Math.min(attempts++,4)));}}
async function connect(){
 if(!desired)return;const g=++generation;closePeer();
 const sock=new WebSocket('wss://'+location.host+'/signal');ws=sock;deadline=setTimeout(()=>{if(g===generation)reconnect('No connection yet. Retrying…');},25000);
 sock.onopen=()=>sock.send(JSON.stringify({type:'join',id,token}));
 sock.onmessage=async event=>{if(g!==generation||!desired)return;try{const m=JSON.parse(event.data);
 if(m.type==='joined'){
  $('slot').textContent='Camera '+m.number+' · '+m.name;
  const peer=new RTCPeerConnection({iceServers:[]});pc=peer;
  peer.onconnectionstatechange=()=>{if(pc!==peer)return;if(peer.connectionState==='connected'){clearTimeout(deadline);attempts=0;status('Connected to Liturgia Stream');}else if(['failed','disconnected'].includes(peer.connectionState))reconnect();};
  for(const t of stream.getTracks())peer.addTrack(t,stream);
  await peer.setLocalDescription(await peer.createOffer());await gathering(peer);
  if(pc===peer&&sock.readyState===WebSocket.OPEN)sock.send(JSON.stringify({type:'offer',sdp:peer.localDescription.sdp}));
 }else if(m.type==='answer'&&pc)await pc.setRemoteDescription({type:'answer',sdp:m.sdp});
 }catch(e){if(g===generation)reconnect(e.message+'; retrying…');}};
 sock.onclose=e=>{if(g!==generation||!desired)return;if(e.code===1008){stop();status('Pairing link invalid or revoked. Scan a new QR code.');}else reconnect(e.code===4001?'Camera already in use. Waiting…':undefined);};
}
async function start(){
 if(desired)return;
 if(!id||!token){status('Scan a camera QR code in Liturgia Stream.');return;}
 if(!navigator.mediaDevices?.getUserMedia){status('Camera access requires trusted HTTPS.');return;}
 desired=true;attempts=0;$('start').disabled=true;$('stop').disabled=false;$('facing').disabled=$('quality').disabled=$('microphone').disabled=true;const g=++generation;
 try{const h=Number($('quality').value),media=await navigator.mediaDevices.getUserMedia({audio:$('microphone').checked?{echoCancellation:false,noiseSuppression:false,autoGainControl:false,channelCount:{ideal:1}}:false,video:{facingMode:{ideal:$('facing').value},height:{ideal:h},width:{ideal:Math.round(h*16/9)},frameRate:{ideal:30,max:30}}});
 if(!desired||g!==generation){media.getTracks().forEach(t=>t.stop());return;}
 stream=media;$('preview').srcObject=new MediaStream(stream.getVideoTracks());for(const t of stream.getVideoTracks())t.onended=()=>{stop();status('Camera stopped. Tap Connect to resume.');};
 try{const lock=await navigator.wakeLock?.request('screen');if(!desired){await lock?.release();return;}wakeLock=lock;}catch{}if(!desired)return;status('Connecting…');connect();
 }catch(e){stop();status(e.message);}
}
function stop(){desired=false;generation++;clearTimeout(retry);closePeer();stream?.getTracks().forEach(t=>t.stop());stream=null;$('preview').srcObject=null;wakeLock?.release().catch(()=>{});wakeLock=null;$('start').disabled=false;$('stop').disabled=true;$('facing').disabled=$('quality').disabled=$('microphone').disabled=false;status('Disconnected. The camera slot is saved in Stream.');}
$('microphone').checked=false;$('start').onclick=start;$('stop').onclick=stop;window.addEventListener('pagehide',stop);document.addEventListener('visibilitychange',async()=>{if(desired&&document.visibilityState==='visible'){try{wakeLock=await navigator.wakeLock?.request('screen');}catch{}}});
