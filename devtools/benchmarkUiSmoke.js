'use strict';
const {app,BrowserWindow}=require('electron'),fs=require('fs/promises'),os=require('os'),path=require('path');
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label,timeout=20000){const end=Date.now()+timeout;while(Date.now()<end){if(await fn())return;await wait(250);}throw Error('Timed out: '+label);}
(async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'liturgia-benchmark-ui-'));app.setPath('userData',dir);require('../main');await app.whenReady();let w;
 await until(()=>w=BrowserWindow.getAllWindows().find(x=>x.webContents.getURL().endsWith('index.html')),'window');
 const rx=s=>w.webContents.executeJavaScript(s,true);
 await until(()=>rx("!!window.streamBenchmarkPlan&&!!document.getElementById('open-benchmark').onclick"),'benchmark UI');
 await until(()=>rx("Array.from(document.getElementById('video-device').options).some(o=>o.value)"),'fake camera enumeration');
 await rx("addVideoDevice(Array.from(document.getElementById('video-device').options).find(o=>o.value).value)");
 await rx("window.liturgiaStream.saveQuality({width:640,height:360,fps:15,videoBitrateKbps:1400,audioBitrateKbps:128,audioSampleRate:48000,encoderPreference:'libx264',renderingGpuPreference:'system'})");
 await rx("document.querySelector('[data-page=stream]').click();document.getElementById('open-benchmark').click()");
 await until(()=>rx("document.getElementById('benchmark-dialog').open"),'dialog');
 await rx("document.getElementById('benchmark-upload').checked=false;document.getElementById('benchmark-multi').checked=false;document.getElementById('benchmark-mbps').value='10';document.getElementById('benchmark-cpu').value='high';document.getElementById('benchmark-ram').value='high';document.getElementById('benchmark-start').click()");
 let previous='';
 await until(async()=>{const x=await rx("({status:document.getElementById('benchmark-status').textContent,report:document.getElementById('benchmark-results').innerText,busy:document.getElementById('benchmark-start').disabled})");if(x.status!==previous){console.log(x.status);previous=x.status;}if(!x.busy){console.log(x.report);return true;}return false;},'benchmark completion',180000);
 if(await rx("document.getElementById('benchmark-apply').hidden"))throw Error('No validated profile');
 await rx("document.getElementById('benchmark-apply').click()");
 await until(()=>rx("document.getElementById('benchmark-status').textContent==='Optimized quality saved.'"),'save optimized quality');
 const result=await rx("window.liturgiaStream.getConfig().then(x=>x.output)");
 console.log('PASS automatic benchmark with actual Electron scene capture, validation and saved settings',JSON.stringify(result));
 app.exit(0);
})().catch(e=>{console.error(e);app.exit(1);});
