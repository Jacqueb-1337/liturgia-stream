'use strict';
function buildWirelessPairingUrl(server,pairId,token,nonce){
 const url=new URL(server.url.replace(/\/+$/,'')+'/');
 if(server.hosted){url.pathname+='camera.php';url.searchParams.set('t',String(nonce));}
 url.hash=new URLSearchParams({id:pairId,token}).toString();
 return url.href;
}
if(typeof module!=='undefined'&&module.exports)module.exports={buildWirelessPairingUrl};
if(typeof window!=='undefined')(()=>{
 const api=window.liturgiaStream, peers=new Map();
 let server={url:'',addresses:[],host:'',bind:''};
 const $=id=>document.getElementById(id),message=t=>$('video-message').textContent=t;
 const is=id=>typeof id==='string'&&id.startsWith('wireless:');
 const slots=()=>selectedDevices.wirelessCameras||[];
 const find=id=>slots().find(s=>s.id===id);
 const label=s=>'Camera '+s.number+' · '+s.name;
 const {audioId,isAudio,cameraId,label:audioLabel}=window.streamWirelessAudioSlots;
 function audio(id){const p=peers.get(cameraId(id));return p?.audio?.getAudioTracks().some(t=>t.readyState==='live')?p.audio:null;}
 function audioState(id){const p=peers.get(cameraId(id));if(!p||p.pc.connectionState!=='connected')return 'Awaiting phone';return p.audio?.getAudioTracks().some(t=>t.readyState==='live'&&!t.muted)?'Microphone connected':'Microphone off or unavailable';}
 function addAudioOptions(select){for(const s of slots())select.add(new Option(audioLabel(s),audioId(s.id)));}
 function state(id){const p=peers.get(id);return p?.video?.readyState>=2&&p.pc.connectionState==='connected'&&p.stream?.getVideoTracks().some(t=>t.readyState==='live'&&!t.muted)?'Connected':'Awaiting connection';}
 function video(id){return state(id)==='Connected'?peers.get(id).video:null;}
 function close(id,session){const p=peers.get(id);if(!p||session&&p.session!==session)return;peers.delete(id);clearTimeout(p.deadline);p.pc.onconnectionstatechange=null;p.pc.close();p.stream?.getTracks().forEach(t=>t.stop());if(p.audioSink){p.audioSink.pause();p.audioSink.srcObject=null;p.audioSink.remove();}p.audio?.getTracks().forEach(t=>t.stop());wirelessAudioChanged(audioId(id));if(p.video)p.video.srcObject=null;const preview=$('camera-preview');if(preview.srcObject===p.stream){preview.srcObject=null;preview.hidden=true;}window.deviceCards?.refresh();applyScene();}
 function gathering(peer){return new Promise(resolve=>{if(peer.iceGatheringState==='complete')return resolve();const finish=()=>{clearTimeout(t);peer.removeEventListener('icegatheringstatechange',change);resolve();},change=()=>{if(peer.iceGatheringState==='complete')finish();},t=setTimeout(finish,5000);peer.addEventListener('icegatheringstatechange',change);});}
 api.onWirelessSignal(async m=>{
  if(m.type==='disconnect'){close(m.id,m.session);return;}
  if(m.type!=='offer'||!find(m.id))return;
  close(m.id);
  const pc=new RTCPeerConnection({iceServers:[]}),p={pc,session:m.session};peers.set(m.id,p);
  function update(){if(peers.get(m.id)!==p)return;window.deviceCards?.refresh();applyScene();}
  function fail(){if(peers.get(m.id)!==p)return;close(m.id,m.session);void api.wirelessSignal({type:'disconnect',id:m.id,session:m.session});}
  p.deadline=setTimeout(fail,25000);pc.onconnectionstatechange=()=>{if(['failed','closed','disconnected'].includes(pc.connectionState))fail();else{if(pc.connectionState==='connected')clearTimeout(p.deadline);update();}};
  pc.ontrack=e=>{if(peers.get(m.id)!==p){e.track.stop();return;}if(e.track.kind==='audio'){if(p.audio){e.track.stop();return;}const slot=find(m.id);if(!slot){e.track.stop();return;}p.audio=new MediaStream([e.track]);const sink=document.createElement('audio');sink.muted=true;sink.volume=0;sink.autoplay=true;sink.hidden=true;sink.srcObject=p.audio;document.body.append(sink);p.audioSink=sink;void sink.play().catch(()=>{});const aid=audioId(m.id);e.track.onended=()=>{if(peers.get(m.id)!==p)return;sink.pause();sink.srcObject=null;sink.remove();p.audioSink=null;p.audio=null;wirelessAudioChanged(aid);update();};e.track.onmute=e.track.onunmute=update;registerWirelessAudioInput(aid);update();return;}if(e.track.kind!=='video'){e.track.stop();return;}p.stream=new MediaStream([e.track]);const v=document.createElement('video');v.autoplay=true;v.muted=true;v.playsInline=true;v.srcObject=p.stream;p.video=v;v.onloadeddata=update;e.track.onmute=e.track.onunmute=update;e.track.onended=fail;void v.play().catch(()=>{});update();};
  try{await pc.setRemoteDescription({type:'offer',sdp:m.sdp});await pc.setLocalDescription(await pc.createAnswer());await gathering(pc);if(peers.get(m.id)===p)await api.wirelessSignal({type:'answer',id:m.id,session:m.session,sdp:pc.localDescription.sdp});}catch(e){fail();message('Wireless camera: '+e.message);}
 });
 async function sync(){server=await api.wirelessSetSlots(slots());return server;}
 async function initialize(){let error;try{await sync();server=await api.wirelessStart();}catch(e){error=e;}await refreshVideoDevices();await refreshAudioDevices();if(error)message('Wireless camera server: '+error.message);}
 function addOptions(select){for(const s of slots())select.add(new Option(label(s),s.id));}
 function make(tag,text){const el=document.createElement(tag);if(text)el.textContent=text;return el;}
 function field(form,name,value='',type='text'){const l=make('label',name),input=make('input');input.type=type;input.value=value;input.required=true;l.append(input);form.append(l);return input;}
 function modal(title){
  const d=make('dialog'),f=make('form'),head=make('header'),heading=make('h2',title),error=make('p'),closeButton=make('button');
  d.className='wireless-camera-dialog';heading.id='wireless-dialog-'+crypto.randomUUID();d.setAttribute('aria-labelledby',heading.id);
  head.className='wireless-dialog-header';const emblem=make('span');emblem.className='wireless-dialog-emblem';emblem.innerHTML='<i class="fa-solid fa-video" aria-hidden="true"></i>';
  closeButton.type='button';closeButton.className='button secondary wireless-dialog-close';closeButton.setAttribute('aria-label','Close dialog');closeButton.innerHTML='<i class="fa-solid fa-xmark" aria-hidden="true"></i>';
  const close=()=>window.streamMotion.closeDialog(d);closeButton.onclick=close;
  error.className='wireless-dialog-error';error.setAttribute('role','alert');head.append(emblem,heading,closeButton);f.append(head);d.append(f);document.body.append(d);
  // The shared close animation uses the real dialog after close(). Remove it
  // only after that animation restores the element.
  d.addEventListener('close',()=>{const remove=()=>{if(!d.open)d.remove();};if(d.classList.contains('motion-dialog-exit')){const observer=new MutationObserver(()=>{if(!d.classList.contains('motion-dialog-exit')){observer.disconnect();remove();}});observer.observe(d,{attributes:true,attributeFilter:['class']});setTimeout(()=>{observer.disconnect();remove();},500);}else remove();});
  return {d,f,error,actions:(submit,handler)=>{
   const row=make('div'),cancel=make('button',submit==='Done'?'Close':'Cancel'),ok=make('button',submit);cancel.type='button';cancel.className='button secondary';cancel.onclick=close;ok.type='submit';ok.className='button primary';row.className='wireless-dialog-actions';row.append(cancel,ok);f.append(error,row);
   f.onsubmit=async e=>{e.preventDefault();ok.disabled=true;error.textContent='';try{await handler();close();}catch(e){error.textContent=e.message;}finally{ok.disabled=false;}};
   window.streamMotion.openDialog(d);
  }};
 }
 function token(){return Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');}
 async function edit(id){
  const existing=find(id),{f,actions}=modal(existing?'Edit wireless camera':'Add wireless camera');
  let n=1;while(slots().some(s=>s.number===n))n++;
  const number=field(f,'Camera number',existing?.number||n,'number');number.min=1;number.max=999;number.step=1;
  const name=field(f,'Camera name',existing?.name||'Camera '+n);name.maxLength=80;
  actions('Save',async()=>{const num=Number(number.value);if(slots().some(s=>s.number===num&&s.id!==id))throw Error('That camera number is already assigned.');if(!existing&&(slots().length>=12||cameraIds().length>=12))throw Error('Maximum 12 video inputs.');const restored=!existing&&(selectedDevices.removedWirelessSlots||[]).find(x=>x.number===num&&x.name===name.value.trim());const s={id:existing?.id||restored?.id||'wireless:'+crypto.randomUUID(),token:existing?.token||token(),number:num,name:name.value.trim()};if(!s.name)throw Error('Enter a name.');const old=structuredClone(selectedDevices);selectedDevices.removedWirelessSlots=(selectedDevices.removedWirelessSlots||[]).filter(x=>x.id!==s.id);selectedDevices.wirelessCameras=[...slots().filter(x=>x.id!==s.id),s];selectedDevices.cameraIds=[...new Set([...cameraIds(),s.id])];if(!selectedDevices.cameraId)selectedDevices.cameraId=s.id;reconcileWirelessAudioSlots();if(!await saveDeviceSelections()){selectedDevices=old;throw Error('Could not save camera.');}await sync();await refreshVideoDevices();await refreshAudioDevices();applyScene();if(!existing){if(server.url)message('Camera saved. Use its QR code to connect a phone.');else message('Camera saved. Open Wireless camera setup to enable pairing.');}});
 }
 async function configure(){
  server=await api.wirelessStatus();if(server.hosted){const {f,actions}=modal('Phone camera pairing');f.append(make('p','Phone camera pages use trusted Liturgia HTTPS. No certificate installation is needed. The phone and Stream need internet for pairing and must share a network for direct video.'));actions('Done',async()=>{});return;}const {f,actions}=modal('Wireless camera HTTPS setup');
  f.append(make('p','Mobile browsers require trusted HTTPS. Choose an interface on the same Wi-Fi or Ethernet network as your phones.'));
  const bind=make('select'),l=make('label','LAN interface');for(const address of server.addresses)bind.add(new Option(address,address));bind.value=server.bind||server.addresses.find(a=>a.startsWith('192.168.'))||server.addresses[0]||'';l.append(bind);f.append(l);
  const mode=make('select'),ml=make('label','Certificate option');mode.add(new Option('Generate local certificate (one-time phone trust)','local'));mode.add(new Option('Import a trusted certificate and private key','import'));ml.append(mode);f.append(ml);
  const host=field(f,'HTTPS hostname or IP',server.host||bind.value);bind.onchange=()=>{if(mode.value==='local')host.value=bind.value;};
  f.append(make('p','For stable bookmarks, reserve the LAN IP in your router or use a stable DNS name. Generating a new certificate requires trusting it again. Local certificates expire after one year.'));
  if(server.url)f.append(make('p','Server running at '+server.url));
  if(server.expires)f.append(make('p','Certificate expires '+new Date(server.expires).toLocaleDateString()));
  if(server.localTrust){
   f.append(make('p','Current certificate SHA-256: '+server.fingerprint));
   const exportButton=make('button','Export current trust certificate');exportButton.type='button';exportButton.className='button secondary';exportButton.onclick=()=>void api.wirelessExportRoot().catch(e=>message(e.message));f.append(exportButton);
  }
  actions('Apply HTTPS setup',async()=>{
   if(server.url&&!await confirmAction('Changing HTTPS setup disconnects all phone cameras. Continue?','Change setup'))return;
   server=await api.wirelessConfigure({host:host.value,bind:bind.value,mode:mode.value});
   if(!server.url)throw Error('HTTPS server not started.');
   if(server.localTrust){await api.wirelessExportRoot();message('Server ready. Transfer the exported certificate securely to each phone and install it before scanning camera QR codes.');}
   else message('Wireless camera server ready. Scan a camera QR code.');
  });
 }
 let pairingDialog=null;
 async function pair(id){
  const s=find(id);if(!s){message('This camera is no longer saved.');return;}
  if(pairingDialog?.open){pairingDialog.focus();return;}
  const {d,f,actions}=modal(label(s));pairingDialog=d;d.dataset.pairingCamera=id;
  const status=make('p','Preparing pairing link…');status.setAttribute('role','status');status.setAttribute('aria-live','polite');status.className='helper';f.append(status);
  const img=make('img');img.alt='Pairing QR code';img.width=240;img.height=240;img.hidden=true;f.append(img);
  f.append(make('p','Scan on the same Wi-Fi, grant camera access, then bookmark the page. Keep this private pairing link within your team.'));
  const input=make('input');input.readOnly=true;input.hidden=true;input.setAttribute('aria-label','Pairing URL');f.append(input);
  const copy=make('button','Copy pairing link');copy.type='button';copy.className='button secondary';copy.disabled=true;copy.onclick=()=>{input.focus();input.select();if(document.execCommand('copy'))message('Pairing link copied.');};f.append(copy);
  const retry=make('button','Retry connection');retry.type='button';retry.className='button secondary';f.append(retry);
  const setup=make('button','Configure HTTPS');setup.type='button';setup.className='button secondary';setup.hidden=true;setup.onclick=()=>{window.streamMotion.closeDialog(d);void configure().catch(e=>message(e.message));};f.append(setup);
  const trust=make('div');trust.hidden=true;f.append(trust);
  actions('Done',async()=>{});
  let timer,busy=false,generatedUrl='',qrError='',lastError='',qrInFlight=false;
  const cacheNonce=crypto.randomUUID();
  d.addEventListener('close',()=>{clearTimeout(timer);if(pairingDialog===d)pairingDialog=null;});
  async function update(restart=false){
   if(!d.open||busy)return;busy=true;clearTimeout(timer);retry.disabled=true;
   try{
    if(!find(id))throw Error('This camera is no longer saved.');
    let current=await api.wirelessStatus();
    if(!d.open)return;
    if(restart||(current.hosted&&!current.pairIds?.[id])){await sync();current=await api.wirelessStart();}
    if(!d.open)return;server=current;
    setup.hidden=!!current.url||current.hosted;
    const pairId=current.hosted?current.pairIds?.[id]:id;
    if(!current.url||!pairId){status.textContent=current.hosted?'Preparing camera registration. Retry if this persists.':'Configure HTTPS before pairing this camera.';return;}
    const url=buildWirelessPairingUrl(current,pairId,find(id).token,cacheNonce);
    input.value=url;input.hidden=false;copy.disabled=false;
    if(current.localTrust&&trust.hidden){trust.hidden=false;trust.append(make('p','This local server requires its trust certificate on each phone. Export it and install it before connecting.'));const exp=make('button','Export trust certificate');exp.type='button';exp.className='button secondary';exp.onclick=()=>void api.wirelessExportRoot().catch(e=>message(e.message));trust.append(exp);}
    if(generatedUrl!==url||restart&&qrError){
     generatedUrl=url;qrError='';img.hidden=true;qrInFlight=true;
     void api.wirelessQr(url).then(data=>{if(!d.open||generatedUrl!==url)return;img.src=data;img.hidden=false;}).catch(()=>{if(d.open&&generatedUrl===url)qrError=' QR rendering failed; use Copy pairing link or retry.';}).finally(()=>{qrInFlight=false;if(d.open&&!busy)void update();});
    }
    lastError=current.registrationErrors?.[id]||'';
    status.textContent=(current.hosted&&!current.online?.includes(id)?lastError?lastError+'. The QR is saved; phones can connect when the service recovers.':'Registering camera with the pairing service…': 'Ready to scan.')+(qrInFlight?' Generating QR…':qrError);
   }catch(e){status.textContent='Pairing setup failed: '+e.message+'. Retry connection.';}
   finally{busy=false;retry.disabled=false;if(d.open)timer=setTimeout(()=>void update(),1000);}
  }
  retry.onclick=()=>void update(true);
  void update();
 }
 async function remove(id){const old=structuredClone(selectedDevices),slot=find(id);if(slot)selectedDevices.removedWirelessSlots=[...(selectedDevices.removedWirelessSlots||[]).filter(x=>x.id!==id),{id,number:slot.number,name:slot.name}];selectedDevices.wirelessCameras=slots().filter(s=>s.id!==id);selectedDevices.cameraIds=cameraIds().filter(x=>x!==id);reconcileWirelessAudioSlots();if(selectedDevices.cameraId===id)selectedDevices.cameraId=selectedDevices.cameraIds[0]||'';if(!await saveDeviceSelections()){selectedDevices=old;throw Error('Could not save removal.');}close(id);wirelessAudioChanged(audioId(id));await sync();await refreshVideoDevices();await refreshAudioDevices();}
 async function rotate(id){if(!await confirmAction('Revoke the current QR code and bookmarked link?','Revoke link'))return;const s=find(id);if(!s)return;const old=s.token;s.token=token();if(!await saveDeviceSelections()){s.token=old;return;}close(id);await sync();await pair(id);}
 window.wirelessCameras={is,find,label,state,video,addOptions,isAudio,audioId,audioLabel,audio,audioState,addAudioOptions,initialize,edit,pair,remove,rotate,configure};
 window.addEventListener('beforeunload',()=>{for(const p of peers.values())p.pc.close();});
})();
