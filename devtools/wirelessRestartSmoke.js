'use strict';
// A real receiver process is closed/relaunched while one phone page stays open.
const {app,BrowserWindow,session}=require('electron');
const fs=require('fs/promises'),os=require('os'),path=require('path'),crypto=require('crypto'),net=require('net');
const {spawn}=require('child_process'),{WebSocket}=require('ws');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label,ms=60000){const end=Date.now()+ms;let last;while(Date.now()<end){try{last=await fn();if(last)return last;}catch(e){last=e.message;}await wait(250);}throw Error('Timed out: '+label+' ('+last+')');}
if(process.argv.includes('--receiver')){
 const i=process.argv.indexOf('--receiver');
 app.setPath('userData',process.argv[i+1]);
 app.commandLine.appendSwitch('remote-debugging-port',process.argv[i+2]);
 require('../main');
}else{
 app.commandLine.appendSwitch('use-fake-device-for-media-stream');
 app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
 let phone,child,socket,dir;
 const port=()=>new Promise((resolve,reject)=>{const s=net.createServer();s.once('error',reject);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});
 async function launch(){
  const p=await port();
  child=spawn(process.execPath,[__filename,'--receiver',dir,String(p)],{stdio:'ignore',windowsHide:true});
  const endpoint=await until(async()=>{const list=await (await fetch('http://127.0.0.1:'+p+'/json/list')).json();return list.find(t=>t.url.endsWith('/index.html'))?.webSocketDebuggerUrl;},'receiver launched');
  socket=new WebSocket(endpoint);await new Promise((res,rej)=>{socket.once('open',res);socket.once('error',rej);});
  let seq=0;const pending=new Map();
  socket.on('message',raw=>{const m=JSON.parse(raw);const f=pending.get(m.id);if(f){pending.delete(m.id);if(m.error||m.result?.exceptionDetails)f.reject(Error(m.error?.message||m.result.exceptionDetails.text));else f.resolve(m.result?.result?.value);}});
  socket.on('close',()=>{for(const f of pending.values())f.reject(Error('Receiver closed'));pending.clear();});
  return expression=>new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});socket.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression,awaitPromise:true,returnByValue:true}}));});
 }
 async function close(rx){
  const proc=child,exited=new Promise(resolve=>proc.once('exit',resolve));
  void rx('window.close()').catch(()=>{});
  await Promise.race([exited,wait(8000).then(()=>{if(proc.exitCode===null&&proc.signalCode===null)throw Error('Receiver did not exit');})]);
  socket?.close();socket=null;child=null;
 }
 (async()=>{
  dir=await fs.mkdtemp(path.join(os.tmpdir(),'liturgia-restart-smoke-'));
  const id='wireless:'+crypto.randomUUID(),token=crypto.randomBytes(32).toString('hex'),slot={id,token,name:'Restart test',number:1},q=JSON.stringify(id),aid=JSON.stringify('wireless-audio:'+id);
  await fs.writeFile(path.join(dir,'settings.json'),JSON.stringify({devices:{cameraId:id,cameraIds:[id],wirelessCameras:[slot]},activeSceneId:'camera'}));
  await app.whenReady();
  let rx=await launch();
  const registration=()=>rx('window.liturgiaStream?.wirelessStatus().then(s=>s.online?.includes('+q+')?s:null)');
  const server=await until(registration,'initial registration');
  const pairing=server.url+'/'+(process.argv.includes('--preview')?'index-reconnect-preview.html':'')+'#'+new URLSearchParams({id:server.pairIds[id],token});
  const part=session.fromPartition('restart-smoke-'+crypto.randomUUID());
  part.setPermissionRequestHandler((_wc,permission,done)=>done(permission==='media'));
  part.setPermissionCheckHandler((_wc,permission)=>permission==='media');
  phone=new BrowserWindow({show:false,webPreferences:{session:part,backgroundThrottling:false,contextIsolation:true,nodeIntegration:false}});
  await phone.loadURL(pairing);const tx=s=>phone.webContents.executeJavaScript(s,true);
  await tx("document.getElementById('microphone').checked=true;document.getElementById('start').click()");
  const received=()=>rx('(()=>{const v=window.wirelessCameras?.video('+q+');return v?.videoWidth>0&&window.wirelessCameras.audio('+aid+')?.getAudioTracks()[0]?.readyState==="live";})()');
  await until(received,'initial video and audio');
  const tracks=await tx('stream.getTracks().map(t=>t.id).sort().join(",")');
  console.log('INITIAL VIDEO AND AUDIO OK');
  await close(rx);
  await until(()=>tx('desired&&document.getElementById("status").textContent.includes("Reconnecting automatically")'),'phone enters automatic retry');
  // Leave the receiver down long enough for its registration lease to expire.
  await wait(32000);
  if(!await tx('desired&&!document.getElementById("stop").disabled'))throw Error('Phone disarmed while receiver closed');
  rx=await launch();
  const again=await until(registration,'registration after real process restart');
  if(again.pairIds[id]!==server.pairIds[id])throw Error('Pair identity changed');
  await until(received,'automatic video and audio after app restart');
  if(await tx('stream.getTracks().map(t=>t.id).sort().join(",")')!==tracks)throw Error('Live phone capture unnecessarily restarted');
  console.log('PASS: real desktop process closed and restarted; same phone tracks recovered without user input');
  await tx("document.getElementById('stop').click()");
  await until(()=>tx('!desired&&!stream&&!pc'),'manual disconnect stops capture');
  await wait(12000);
  if(!await tx('!desired&&!stream&&!pc'))throw Error('Manual disconnect did not cancel automatic retry');
  console.log('PASS: manual Disconnect cancels capture and retries');
  await rx('window.liturgiaStream.wirelessSetSlots([])');await wait(2000);
  await close(rx);phone.destroy();app.exit(0);
 })().catch(e=>{console.error(e);socket?.close();child?.kill();phone?.destroy();app.exit(1);});
}
