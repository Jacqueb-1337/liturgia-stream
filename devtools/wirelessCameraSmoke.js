'use strict';
// Isolated end-to-end test. Never installs a certificate or changes the
// operator's settings. Only the generated test leaf is accepted by this
// throwaway browser session, and the fake camera is provided by Chromium.
const {app,BrowserWindow,session}=require('electron');
const fs=require('fs/promises'),os=require('os'),path=require('path'),crypto=require('crypto');
const {createLocalCertificate}=require('../wirelessCameraTls');
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
// Deterministic continuous 440 Hz microphone input, rather than a browser
// fake device whose default audio can be silent.
const syncFs=require('fs'),tonePath=path.join(os.tmpdir(),'liturgia-phone-tone-'+crypto.randomUUID()+'.wav');
const samples=48000*3,wav=Buffer.alloc(44+samples*2);
wav.write('RIFF',0);wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(48000,24);wav.writeUInt32LE(96000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(samples*2,40);
for(let i=0;i<samples;i++)wav.writeInt16LE(Math.round(9000*Math.sin(2*Math.PI*440*i/48000)),44+i*2);
syncFs.writeFileSync(tonePath,wav);app.commandLine.appendSwitch('use-file-for-fake-audio-capture',tonePath);
app.on('will-quit',()=>{try{syncFs.unlinkSync(tonePath);}catch{}});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label,ms=45000){const end=Date.now()+ms;let last;while(Date.now()<end){try{last=await fn();if(last)return last;}catch(e){last=e.message;}await wait(250);}throw Error('Timed out: '+label+' ('+last+')');}
let dir,phone,receiver;
(async()=>{
 dir=await fs.mkdtemp(path.join(os.tmpdir(),'liturgia-wireless-e2e-'));
 app.setPath('userData',dir);
 const addr=Object.values(os.networkInterfaces()).flat().filter(x=>x.family==='IPv4'&&!x.internal).find(x=>/^192\.168\./.test(x.address))?.address||Object.values(os.networkInterfaces()).flat().find(x=>x.family==='IPv4'&&!x.internal)?.address;
 if(!addr)throw Error('No LAN address for test');
 const tls={host:addr,bind:addr,...await createLocalCertificate(dir,addr)};
 const id='wireless:'+crypto.randomUUID(),token=crypto.randomBytes(32).toString('hex'),slot={id,token,name:'Smoke test',number:1};
 await fs.writeFile(path.join(dir,'wireless-camera-tls.json'),JSON.stringify(tls));
 await fs.writeFile(path.join(dir,'settings.json'),JSON.stringify({devices:{cameraId:id,cameraIds:[id],wirelessCameras:[slot]},activeSceneId:'camera'}));
 process.argv.push('--wireless-local-test');require('../main');
 await app.whenReady();
 receiver=await until(()=>BrowserWindow.getAllWindows().find(w=>!w.isDestroyed()&&w.webContents.getURL().endsWith('index.html')),'main renderer');
 receiver.hide();
 const rx=source=>receiver.webContents.executeJavaScript(source);
 const url=await until(()=>rx('window.liturgiaStream?.wirelessStatus().then(s=>s.url)'),'HTTPS server');
 const qr=await rx('window.liturgiaStream.wirelessQr('+JSON.stringify(url+'/#'+new URLSearchParams({id,token}))+')');
 if(!qr.startsWith('data:image/gif;base64,'))throw Error('Pairing QR not generated');
 console.log('PAIRING QR OK');
 const partition=session.fromPartition('wireless-smoke-'+crypto.randomUUID());
 const expected=new crypto.X509Certificate(await fs.readFile(tls.cert)).fingerprint256.replaceAll(':','').toUpperCase();
 partition.setCertificateVerifyProc((request,done)=>{try{const actual=new crypto.X509Certificate(request.certificate.data).fingerprint256.replaceAll(':','').toUpperCase();done(request.hostname===addr&&actual===expected?0:-2);}catch{done(-2);}});
 partition.setPermissionRequestHandler((_wc,permission,done)=>done(permission==='media'));
 partition.setPermissionCheckHandler((_wc,permission)=>permission==='media');
 phone=new BrowserWindow({show:false,webPreferences:{session:partition,backgroundThrottling:false,contextIsolation:true,nodeIntegration:false}});
 await phone.loadURL(url+'/#'+new URLSearchParams({id,token}));
 const tx=s=>phone.webContents.executeJavaScript(s,true);
 await tx("document.getElementById('start').click()");
 const video=()=>rx('(()=>{const v=window.wirelessCameras.video('+JSON.stringify(id)+');return v&&v.videoWidth&&v.videoHeight?[v.videoWidth,v.videoHeight]:null;})()');
 console.log('FIRST VIDEO',await until(video,'first camera video'));
 const aid='wireless-audio:'+id, q=JSON.stringify(aid);
 if(await tx("document.getElementById('microphone').checked"))throw Error('Microphone enabled by default');
 if(await rx('audioInputs().some(i=>i.id==='+q+')'))throw Error('Unexpected audio input from video-only phone');
 const scene=await rx('currentScene().layers.some(l=>l.type==="camera")&&cameraForLayer(currentScene().layers.find(l=>l.type==="camera"))===window.wirelessCameras.video('+JSON.stringify(id)+')');
 if(!scene)throw Error('Camera is not routed through scene layer');
 await tx("document.getElementById('stop').click()");
 await until(()=>rx('window.wirelessCameras.state('+JSON.stringify(id)+')==="Awaiting connection"&&!window.wirelessCameras.video('+JSON.stringify(id)+')&&cameraIds().includes('+JSON.stringify(id)+')'),'persistent disconnected slot');
 await tx("document.getElementById('microphone').checked=true;document.getElementById('start').click()");
 console.log('RECONNECTED VIDEO',await until(video,'reconnected camera video'));
 await until(()=>rx('window.wirelessCameras.audio('+q+')?.getAudioTracks()[0]?.readyState==="live"&&audioInputs().some(i=>i.id==='+q+')'),'phone audio track and mixer channel');
 if(!await rx('audioInputs().find(i=>i.id==='+q+').muted'))throw Error('New microphone not muted by default');
 await rx('(async()=>{outputAudioContext=new AudioContext({sampleRate:48000});await outputAudioContext.resume();const d=outputAudioContext.createMediaStreamDestination();await connectMixer(d);window.smokeDestination=d;})()');
 await until(()=>rx('mixInputs.has('+q+')'),'remote microphone mixer attachment');
 if(!await rx('mixInputs.get('+q+').shared&&mixInputs.get('+q+').stream===window.wirelessCameras.audio('+q+')'))throw Error('Mixer did not borrow the actual received stream');
 if(await rx('mixInputs.get('+q+').gain.gain.value')!==0)throw Error('Muted gain not zero');
 await rx('audioInputs().find(i=>i.id==='+q+').muted=false;updateMixGains();saveDeviceSelections()');
 try{console.log('PHONE MIC PEAK',await until(async()=>{const db=await rx('readMixPeak(mixProtection.meter)');return db>-55?db:null;},'nonzero master audio',15000));}catch(e){console.log('MIX DIAGNOSTICS',await rx('({ctx:outputAudioContext.state,time:outputAudioContext.currentTime,input:readMixPeak(mixInputs.get('+q+').meter),gain:mixInputs.get('+q+').gain.gain.value,master:mixMaster.gain.value,muted:window.wirelessCameras.audio('+q+').getAudioTracks()[0].muted})'));console.log('PHONE DIAGNOSTICS',await tx('(async()=>({track:stream.getAudioTracks().map(t=>({enabled:t.enabled,muted:t.muted,settings:t.getSettings()})),stats:[...(await pc.getStats()).values()].filter(x=>x.kind==="audio"&&(x.type==="outbound-rtp"||x.type==="media-source"))}))()'));throw e;}
 await rx('audioInputs().find(i=>i.id==='+q+').effects={chain:[{id:"smoke-gain",type:"gain",makeup:-12,enabled:true}]};mixInputs.get('+q+').rack.update(audioInputs().find(i=>i.id==='+q+').effects);saveDeviceSelections()');
 await rx('audioInputs().find(i=>i.id==='+q+').muted=true;updateMixGains();saveDeviceSelections()');
 await until(()=>rx('readMixPeak(mixProtection.meter)<-58'),'master silence after mute');
 await rx('audioInputs().find(i=>i.id==='+q+').muted=false;updateMixGains();saveDeviceSelections()');
 await tx("document.getElementById('stop').click()");
 await until(()=>rx('!mixInputs.has('+q+')&&!window.wirelessCameras.audio('+q+')&&audioInputs().some(i=>i.id==='+q+')'),'audio disconnect keeps channel');
 await tx("document.getElementById('start').click()");
 await until(()=>rx('mixInputs.has('+q+')&&audioInputs().find(i=>i.id==='+q+').effects?.chain?.[0]?.makeup===-12&&!audioInputs().find(i=>i.id==='+q+').muted'),'audio reconnect preserves effects and mute');
 console.log('AUDIO RECONNECT PEAK',await until(async()=>{const db=await rx('readMixPeak(mixProtection.meter)');return db>-60?db:null;},'reconnected microphone audio'));
 await rx('cleanupMixer();outputAudioContext.close();outputAudioContext=null;');
 if(!await rx('window.wirelessCameras.audio('+q+')?.getAudioTracks()[0]?.readyState==="live"'))throw Error('Stopping mixer stopped borrowed phone track');
 console.log('PASS: opt-in microphone, mixer mute, signal, effects settings and reconnect');
 console.log('PASS: real browser camera to WebRTC to Stream scene, disconnect and reconnect');
 phone.destroy();receiver.destroy();app.exit(0);
})().catch(e=>{console.error(e);phone?.destroy();receiver?.destroy();app.exit(1);});
