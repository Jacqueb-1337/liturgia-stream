'use strict';
// Isolated end-to-end test. Never installs a certificate or changes the
// operator's settings. Only the generated test leaf is accepted by this
// throwaway browser session, and the fake camera is provided by Chromium.
const {app,BrowserWindow,session}=require('electron');
const fs=require('fs/promises'),os=require('os'),path=require('path'),crypto=require('crypto');
const {createLocalCertificate}=require('../wirelessCameraTls');
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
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
 const scene=await rx('currentScene().layers.some(l=>l.type==="camera")&&cameraForLayer(currentScene().layers.find(l=>l.type==="camera"))===window.wirelessCameras.video('+JSON.stringify(id)+')');
 if(!scene)throw Error('Camera is not routed through scene layer');
 await tx("document.getElementById('stop').click()");
 await until(()=>rx('window.wirelessCameras.state('+JSON.stringify(id)+')==="Awaiting connection"&&!window.wirelessCameras.video('+JSON.stringify(id)+')&&cameraIds().includes('+JSON.stringify(id)+')'),'persistent disconnected slot');
 await tx("document.getElementById('start').click()");
 console.log('RECONNECTED VIDEO',await until(video,'reconnected camera video'));
 console.log('PASS: real browser camera to WebRTC to Stream scene, disconnect and reconnect');
 phone.destroy();receiver.destroy();app.exit(0);
})().catch(e=>{console.error(e);phone?.destroy();receiver?.destroy();app.exit(1);});
