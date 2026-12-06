'use strict';
(()=>{
 const api=window.liturgiaStream, peers=new Map();
 let server={url:'',addresses:[],host:'',bind:''};
 const $=id=>document.getElementById(id),message=t=>$('video-message').textContent=t;
 const is=id=>typeof id==='string'&&id.startsWith('wireless:');
 const slots=()=>selectedDevices.wirelessCameras||[];
 const find=id=>slots().find(s=>s.id===id);
 const label=s=>'Camera '+s.number+' · '+s.name;
 function state(id){const p=peers.get(id);return p?.video?.readyState>=2&&p.pc.connectionState==='connected'&&p.stream?.getVideoTracks().some(t=>t.readyState==='live'&&!t.muted)?'Connected':'Awaiting connection';}
 function video(id){return state(id)==='Connected'?peers.get(id).video:null;}
 function close(id,session){const p=peers.get(id);if(!p||session&&p.session!==session)return;peers.delete(id);p.pc.onconnectionstatechange=null;p.pc.close();p.stream?.getTracks().forEach(t=>t.stop());if(p.video)p.video.srcObject=null;const preview=$('camera-preview');if(preview.srcObject===p.stream){preview.srcObject=null;preview.hidden=true;}window.deviceCards?.refresh();applyScene();}
 function gathering(peer){return new Promise(resolve=>{if(peer.iceGatheringState==='complete')return resolve();const finish=()=>{clearTimeout(t);peer.removeEventListener('icegatheringstatechange',change);resolve();},change=()=>{if(peer.iceGatheringState==='complete')finish();},t=setTimeout(finish,5000);peer.addEventListener('icegatheringstatechange',change);});}
 api.onWirelessSignal(async m=>{
  if(m.type==='disconnect'){close(m.id,m.session);return;}
  if(m.type!=='offer'||!find(m.id))return;
  close(m.id);
  const pc=new RTCPeerConnection({iceServers:[]}),p={pc,session:m.session};peers.set(m.id,p);
  function update(){if(peers.get(m.id)!==p)return;window.deviceCards?.refresh();applyScene();}
  function fail(){if(peers.get(m.id)!==p)return;close(m.id,m.session);void api.wirelessSignal({type:'disconnect',id:m.id,session:m.session});}
  pc.onconnectionstatechange=()=>{if(['failed','closed','disconnected'].includes(pc.connectionState))fail();else update();};
  pc.ontrack=e=>{if(e.track.kind!=='video'){e.track.stop();return;}p.stream=new MediaStream([e.track]);const v=document.createElement('video');v.autoplay=true;v.muted=true;v.playsInline=true;v.srcObject=p.stream;p.video=v;v.onloadeddata=update;e.track.onmute=e.track.onunmute=update;e.track.onended=fail;void v.play().catch(()=>{});update();};
  try{await pc.setRemoteDescription({type:'offer',sdp:m.sdp});await pc.setLocalDescription(await pc.createAnswer());await gathering(pc);if(peers.get(m.id)===p)await api.wirelessSignal({type:'answer',id:m.id,session:m.session,sdp:pc.localDescription.sdp});}catch(e){fail();message('Wireless camera: '+e.message);}
 });
 async function sync(){server=await api.wirelessSetSlots(slots());return server;}
 async function initialize(){try{await sync();server=await api.wirelessStart();}catch(e){message('Wireless camera server: '+e.message);}await refreshVideoDevices();}
 function addOptions(select){for(const s of slots())select.add(new Option(label(s),s.id));}
 function make(tag,text){const el=document.createElement(tag);if(text)el.textContent=text;return el;}
 function field(form,name,value='',type='text'){const l=make('label',name),input=make('input');input.type=type;input.value=value;input.required=true;l.append(input);form.append(l);return input;}
 function modal(title){const d=make('dialog'),f=make('form'),head=make('h2',title),error=make('p');error.className='helper';f.append(head);d.append(f);document.body.append(d);d.addEventListener('close',()=>d.remove());d.showModal();return {d,f,error,actions:(submit,handler)=>{const row=make('div'),cancel=make('button','Close'),ok=make('button',submit);cancel.type='button';cancel.className='button secondary';cancel.onclick=()=>d.close();ok.className='button primary';row.className='destination-edit-actions';row.append(cancel,ok);f.append(error,row);f.onsubmit=async e=>{e.preventDefault();ok.disabled=true;try{await handler();d.close();}catch(e){error.textContent=e.message;}finally{ok.disabled=false;}};}};}
 function token(){return Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');}
 async function edit(id){
  const existing=find(id),{f,actions}=modal(existing?'Edit wireless camera':'Add wireless camera');
  let n=1;while(slots().some(s=>s.number===n))n++;
  const number=field(f,'Camera number',existing?.number||n,'number');number.min=1;number.max=999;number.step=1;
  const name=field(f,'Camera name',existing?.name||'Camera '+n);name.maxLength=80;
  actions('Save',async()=>{const num=Number(number.value);if(slots().some(s=>s.number===num&&s.id!==id))throw Error('That camera number is already assigned.');if(!existing&&(slots().length>=12||cameraIds().length>=12))throw Error('Maximum 12 video inputs.');const s={id:existing?.id||'wireless:'+crypto.randomUUID(),token:existing?.token||token(),number:num,name:name.value.trim()};if(!s.name)throw Error('Enter a name.');const old=structuredClone(selectedDevices);selectedDevices.wirelessCameras=[...slots().filter(x=>x.id!==s.id),s];selectedDevices.cameraIds=[...new Set([...cameraIds(),s.id])];if(!selectedDevices.cameraId)selectedDevices.cameraId=s.id;if(!await saveDeviceSelections()){selectedDevices=old;throw Error('Could not save camera.');}await sync();await refreshVideoDevices();applyScene();});
 }
 async function configure(){
  server=await api.wirelessStatus();const {f,actions}=modal('Wireless camera HTTPS setup');
  f.append(make('p','Use a certificate and private key trusted by your phones. The hostname must match the certificate and resolve to this computer on Wi-Fi.'));
  const host=field(f,'HTTPS hostname',server.host||''),bind=make('select'),l=make('label','LAN interface');for(const address of server.addresses)bind.add(new Option(address,address));bind.value=server.bind||server.addresses[0]||'';l.append(bind);f.append(l);
  actions('Choose certificate and key',async()=>{server=await api.wirelessConfigure({host:host.value,bind:bind.value});if(!server.url)throw Error('HTTPS server not started.');message('Wireless camera server ready.');});
 }
 async function pair(id){
  const s=find(id);if(!s)return;server=await api.wirelessStatus();if(!server.url){await configure();return;}
  const url=server.url+'/#'+new URLSearchParams({id:s.id,token:s.token});const {d,f,actions}=modal(label(s));
  const img=make('img');img.alt='Pairing QR code';img.width=240;img.height=240;img.src=await api.wirelessQr(url);f.append(img,make('p','Scan on the same Wi-Fi, grant camera access, then bookmark the page. Anyone with this private link can publish to this slot.'));
  const input=make('input');input.readOnly=true;input.value=url;input.setAttribute('aria-label','Pairing URL');f.append(input);
  const copy=make('button','Copy pairing link');copy.type='button';copy.className='button secondary';copy.onclick=()=>{input.select();document.execCommand('copy');};f.append(copy);
  actions('Done',async()=>{});
 }
 async function remove(id){const old=structuredClone(selectedDevices);selectedDevices.wirelessCameras=slots().filter(s=>s.id!==id);selectedDevices.cameraIds=cameraIds().filter(x=>x!==id);if(selectedDevices.cameraId===id)selectedDevices.cameraId=selectedDevices.cameraIds[0]||'';if(!await saveDeviceSelections()){selectedDevices=old;throw Error('Could not save removal.');}close(id);await sync();await refreshVideoDevices();}
 async function rotate(id){if(!await confirmAction('Revoke the current QR code and bookmarked link?','Revoke link'))return;const s=find(id);if(!s)return;const old=s.token;s.token=token();if(!await saveDeviceSelections()){s.token=old;return;}close(id);await sync();await pair(id);}
 window.wirelessCameras={is,find,label,state,video,addOptions,initialize,edit,pair,remove,rotate,configure};
 $('wireless-camera-setup').onclick=()=>void configure().catch(e=>message(e.message));
 window.addEventListener('beforeunload',()=>{for(const p of peers.values())p.pc.close();});
})();
