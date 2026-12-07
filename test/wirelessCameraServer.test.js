const {normalizeSlots}=require('../wirelessCameraServer');
const a={id:'wireless:550e8400-e29b-41d4-a716-446655440000',token:'a'.repeat(64),number:1,name:'Sanctuary'};
const b={id:'wireless:550e8400-e29b-41d4-a716-446655440001',token:'b'.repeat(64),number:2,name:'Stage left'};
test('stable IDs, names and tokens survive normalization',()=>expect(normalizeSlots([a,b])).toEqual([a,b]));
test('duplicate IDs or numbers and malformed tokens are rejected',()=>expect(normalizeSlots([a,{...b,number:1},{...a,number:3},{...b,token:'bad'},b])).toEqual([a,b]));
test('empty configuration has no cameras',()=>expect(normalizeSlots(null)).toEqual([]));
test('invalid slot number and excessive name are normalized',()=>{expect(normalizeSlots([{...a,number:0}])).toEqual([]);expect(normalizeSlots([{...a,name:'x'.repeat(100)}])[0].name.length).toBe(80);});

const fs=require('fs/promises'),os=require('os'),path=require('path'),crypto=require('crypto'),tls=require('tls'),https=require('https');
const {createLocalCertificate,inspectCertificate}=require('../wirelessCameraTls');
const {createWirelessCameraServer}=require('../wirelessCameraServer');
const {WebSocket}=require('ws');
const addr='127.0.0.1';
let dir;
beforeEach(async()=>{dir=await fs.mkdtemp(path.join(os.tmpdir(),'wireless-test-'));});
afterEach(async()=>{await fs.rm(dir,{recursive:true,force:true});});
test('generated TLS chain has exact host SAN and no stored CA private key',async()=>{
 const config=await createLocalCertificate(dir,'192.168.1.2');
 const leaf=await fs.readFile(config.cert),root=new crypto.X509Certificate(await fs.readFile(config.ca)),cert=new crypto.X509Certificate(leaf);
 expect(cert.checkIP('192.168.1.2')).toBe('192.168.1.2');expect(cert.verify(root.publicKey)).toBe(true);expect(root.ca).toBe(true);expect(cert.ca).toBe(false);
 expect(inspectCertificate(leaf,'192.168.1.2')).toBe(config.expires.replace(/\.\d{3}Z$/,'.000Z'));
 expect(()=>inspectCertificate(leaf,'192.168.1.3')).toThrow(/does not match/);
 expect(await fs.readdir(path.dirname(config.cert))).toHaveLength(3);
 tls.createSecureContext({cert:leaf,key:await fs.readFile(config.key)});
},15000);
const clients=new Set();
afterEach(()=>{for(const ws of clients){ws.terminate();}clients.clear();});
function client(url,ca,origin=url){const ws=new WebSocket(url.replace('https','wss')+'/signal',{origin,ca,handshakeTimeout:3000});clients.add(ws);ws.on('error',()=>{});return ws;}
const waitFor=(ws,event)=>new Promise((resolve,reject)=>{
 const cleanup=()=>{clearTimeout(timer);ws.off(event,done);ws.off('error',fail);};
 const done=(...args)=>{cleanup();resolve(args);};
 const fail=error=>{cleanup();reject(error);};
 const timer=setTimeout(()=>fail(Error('Timed out waiting for WebSocket '+event)),3500);
 ws.once(event,done);ws.once('error',fail);
});
async function waitUntil(fn){const end=Date.now()+3000;do{const value=fn();if(value)return value;await new Promise(r=>setTimeout(r,20));}while(Date.now()<end);throw Error('Timed out waiting for signaling event');}
async function join(url,ca,slot){
 const ws=client(url,ca);
 await waitFor(ws,'open');const reply=waitFor(ws,'message');ws.send(JSON.stringify({type:'join',id:slot.id,token:slot.token}));return {ws,reply:JSON.parse((await reply)[0].toString())};
}
(addr?test:test.skip)('authenticated local TLS signaling, duplicate rejection, reconnect and revocation',async()=>{
 const config={host:addr,bind:addr,...await createLocalCertificate(dir,addr)};
 await fs.writeFile(path.join(dir,'wireless-camera-tls.json'),JSON.stringify(config));
 const ca=new crypto.X509Certificate(await fs.readFile(config.ca)).toString(),events=[],server=createWirelessCameraServer({userData:dir,notify:m=>events.push(m),port:0,addresses:()=>[addr]});
 try{
  server.setSlots([a,b]);const {url}=await server.start();
  const page=await new Promise((resolve,reject)=>{const request=https.get(url,{ca,agent:false},res=>{let body='';res.on('data',x=>body+=x);res.on('end',()=>resolve({status:res.statusCode,body}));res.on('error',reject);});request.setTimeout(3000,()=>request.destroy(Error('HTTPS request timed out')));request.on('error',reject);});
  expect(page.status).toBe(200);expect(page.body).toContain('Connect camera');
  const wrongOrigin=client(url,ca,'https://untrusted.example');await expect(waitFor(wrongOrigin,'open')).rejects.toThrow();
  const {ws,reply}=await join(url,ca,a);expect(reply.name).toBe(a.name);
  const rejected=client(url,ca);
  await waitFor(rejected,'open');const rejectedClosed=waitFor(rejected,'close');rejected.send(JSON.stringify({type:'join',id:a.id,token:a.token}));expect((await rejectedClosed)[0]).toBe(4001);
  ws.send(JSON.stringify({type:'offer',sdp:'v=0'}));
  const event=await waitUntil(()=>events.find(x=>x.type==='offer'));const answer=waitFor(ws,'message');expect(server.signal({id:a.id,session:event.session,type:'answer',sdp:'v=0'})).toBe(true);expect(JSON.parse((await answer)[0].toString()).type).toBe('answer');
  const closed=waitFor(ws,'close');ws.close();await closed;
  await new Promise(r=>setTimeout(r,100));expect(server.status().connected).toEqual([]);
  const second=await join(url,ca,a);expect(second.reply.number).toBe(1);
  const revoked=waitFor(second.ws,'close');server.setSlots([{...a,token:'c'.repeat(64)},b]);expect((await revoked)[0]).toBe(1008);
  expect(server.status().connected).toEqual([]);
 }finally{for(const ws of clients)ws.terminate();server.stop();}
},20000);

test('hosted pairing identity remains available during failed registration and recovery',async()=>{
 const {createHostedCameraServer}=require('../wirelessCameraHosted');
 let fail=true;
 const fetchImpl=jest.fn(async()=>{if(fail)throw new TypeError('fetch failed',{cause:{code:'ERR_CERT_AUTHORITY_INVALID'}});return {ok:true,json:async()=>({session:null})};});
 const server=createHostedCameraServer({userData:dir,notify:()=>{},fetchImpl});
 const pause=()=>new Promise(r=>setImmediate(r));
 try{
  const initial=server.setSlots([a]);const pairId=initial.pairIds[a.id];expect(pairId).toMatch(/^[a-f0-9]{64}$/);
  server.start();await pause();
  expect(server.status().online).toEqual([]);
  expect(server.status().registrationErrors[a.id]).toContain('ERR_CERT_AUTHORITY_INVALID');
  expect(server.status().pairIds[a.id]).toBe(pairId);
  fail=false;server.start();await pause();
  expect(server.status().online).toEqual([a.id]);expect(server.status().registrationErrors[a.id]).toBeUndefined();
  expect(server.status().pairIds[a.id]).toBe(pairId);
 }finally{server.stop();}
});
