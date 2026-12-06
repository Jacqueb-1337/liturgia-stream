'use strict';
const https=require('https');
const fs=require('fs');
const path=require('path');
const net=require('net');
const os=require('os');
const {WebSocketServer,WebSocket}=require('ws');
const PORT=8765;
const SLOT=/^wireless:[a-f0-9-]{36}$/;
const TOKEN=/^[a-f0-9]{64}$/;
function normalizeSlots(slots){
 const used=new Set(),numbers=new Set();
 return (Array.isArray(slots)?slots:[]).slice(0,12).filter(s=>s&&SLOT.test(s.id)&&TOKEN.test(s.token)&&Number.isInteger(s.number)&&s.number>=1&&s.number<=999&&!used.has(s.id)&&!numbers.has(s.number)&&used.add(s.id)&&numbers.add(s.number)).map(s=>({id:s.id,token:s.token,number:s.number,name:String(s.name||'Camera').trim().slice(0,80)||'Camera'}));
}
function localAddresses(){return Object.values(os.networkInterfaces()).flat().filter(a=>a.family==='IPv4'&&!a.internal).map(a=>a.address);}
function createWirelessCameraServer({userData,notify,dialog,window}){
 let slots=[],server,wss,config=null,heartbeat;
 const active=new Map(),file=path.join(userData,'wireless-camera-tls.json');
 try{config=JSON.parse(fs.readFileSync(file,'utf8'));}catch{}
 function status(){return {url:server?.listening&&config?'https://'+config.host+':'+PORT:'',addresses:localAddresses(),host:config?.host||'',bind:config?.bind||'',connected:[...active.keys()]};}
 function disconnect(id,ws){if(active.get(id)!==ws)return;active.delete(id);notify({type:'disconnect',id,session:ws.session});}
 function stop(){clearInterval(heartbeat);for(const ws of wss?.clients||[])ws.terminate();for(const [id,ws] of active)disconnect(id,ws);wss?.close();server?.close();server=null;wss=null;}
 function setSlots(value){slots=normalizeSlots(value);for(const [id,ws] of active){if(!slots.some(s=>s.id===id&&s.token===ws.token)){disconnect(id,ws);ws.close(1008,'Slot removed');}}return status();}
 async function start(){
  if(server?.listening)return status();
  if(!config)throw Error('Set up a trusted HTTPS certificate first.');
  if(!localAddresses().includes(config.bind))throw Error('Selected LAN interface is unavailable.');
  const options={cert:fs.readFileSync(config.cert),key:fs.readFileSync(config.key)};
  const listener=https.createServer(options,(req,res)=>{
   const headers={'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Permissions-Policy':'camera=(self), microphone=()','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'"};
   const fileName=req.url==='/'?'phoneCamera.html':req.url==='/phoneCamera.js'?'phoneCamera.js':null;
   if(req.method!=='GET'||!fileName){res.writeHead(404,headers);res.end();return;}
   res.writeHead(200,{...headers,'Content-Type':fileName.endsWith('.js')?'text/javascript; charset=utf-8':'text/html; charset=utf-8'});res.end(fs.readFileSync(path.join(__dirname,fileName)));
  });
  const sockets=new WebSocketServer({noServer:true,maxPayload:128*1024});
  listener.on('upgrade',(req,socket,head)=>{if(req.url!=='/signal'||req.headers.origin!=='https://'+config.host+':'+PORT||sockets.clients.size>=24){socket.destroy();return;}sockets.handleUpgrade(req,socket,head,ws=>sockets.emit('connection',ws));});
  sockets.on('connection',ws=>{
   ws.alive=true;ws.on('pong',()=>ws.alive=true);
   const timeout=setTimeout(()=>{if(!ws.slot)ws.close(1008,'Pairing required');},10000);
   ws.on('error',()=>{});
   ws.on('close',()=>{clearTimeout(timeout);if(ws.slot)disconnect(ws.slot,ws);});
   ws.on('message',raw=>{
    let msg;try{msg=JSON.parse(raw.toString());}catch{return;}
    if(!ws.slot){
     const slot=slots.find(s=>s.id===msg.id&&s.token===msg.token);
     if(msg.type!=='join'||!slot){ws.close(1008,'Invalid pairing link');return;}
     if(active.has(slot.id)){ws.close(4001,'Camera already in use');return;}
     ws.slot=slot.id;ws.token=slot.token;ws.session=require('crypto').randomUUID();active.set(slot.id,ws);clearTimeout(timeout);
     ws.send(JSON.stringify({type:'joined',name:slot.name,number:slot.number}));notify({type:'join',id:slot.id,session:ws.session});return;
    }
    if(msg.type==='offer'&&typeof msg.sdp==='string'&&msg.sdp.length<100000)notify({type:'offer',id:ws.slot,session:ws.session,sdp:msg.sdp});
   });
  });
  try{await new Promise((resolve,reject)=>{listener.once('error',reject);listener.listen(PORT,config.bind,resolve);});}catch(e){sockets.close();listener.close();throw e;}
  server=listener;wss=sockets;server.on('error',()=>stop());
  heartbeat=setInterval(()=>{for(const ws of sockets.clients){if(!ws.alive)ws.terminate();else{ws.alive=false;ws.ping();}}},5000);heartbeat.unref?.();
  return status();
 }
 async function configure({host,bind}){
  host=String(host||'').trim().toLowerCase();bind=String(bind||'').trim();
  if(!/^[a-z0-9][a-z0-9.-]{0,252}$/.test(host)||!localAddresses().includes(bind))throw Error('Enter the certificate hostname and a local IPv4 address.');
  const cert=await dialog.showOpenDialog(window(),{title:'Choose trusted TLS certificate (PEM)',properties:['openFile']});
  if(cert.canceled)return status();
  const key=await dialog.showOpenDialog(window(),{title:'Choose matching TLS private key (PEM)',properties:['openFile']});
  if(key.canceled)return status();
  const next={host,bind,cert:cert.filePaths[0],key:key.filePaths[0]};
  require('tls').createSecureContext({cert:fs.readFileSync(next.cert),key:fs.readFileSync(next.key)});
  stop();config=next;fs.mkdirSync(userData,{recursive:true});fs.writeFileSync(file,JSON.stringify(config),{mode:0o600});return start();
 }
 function signal({id,session,type,sdp}){const ws=active.get(id);if(!ws||ws.session!==session||ws.readyState!==WebSocket.OPEN)return false;
  if(type==='answer'&&typeof sdp==='string'&&sdp.length<100000){ws.send(JSON.stringify({type,sdp}));return true;}
  if(type==='disconnect'){disconnect(id,ws);ws.close(4002,'Receiver disconnected');return true;}return false;
 }
 return {start,stop,status,setSlots,configure,signal};
}
module.exports={createWirelessCameraServer,normalizeSlots};
