'use strict';
const fs=require('fs');
const path=require('path');
const crypto=require('crypto');
const {normalizeSlots}=require('./wirelessCameraServer');
const BASE='https://apiliturgia.jacqueb.me/stream-camera';
function createHostedCameraServer({userData,notify,fetchImpl=globalThis.fetch,base=BASE}){
 const file=path.join(userData,'wireless-host-identity');
 let secret;try{secret=fs.readFileSync(file,'utf8').trim();}catch(e){if(e.code!=='ENOENT')throw e;fs.mkdirSync(userData,{recursive:true});secret=crypto.randomBytes(32).toString('hex');try{fs.writeFileSync(file,secret,{flag:'wx',mode:0o600});}catch(e){if(e.code!=='EEXIST')throw e;secret=fs.readFileSync(file,'utf8').trim();}}
 if(!/^[a-f0-9]{64}$/.test(secret))throw Error('Invalid wireless camera identity file');
 const states=new Map();let running=false;
 function credentials(id){const key=crypto.createHmac('sha256',Buffer.from(secret,'hex')).update(id).digest('hex');return {key,id:crypto.createHash('sha256').update(key).digest('hex')};}
 function status(){return {url:base,hosted:true,registrationErrors:Object.fromEntries([...states].filter(([,s])=>s.lastError).map(([id,s])=>[id,s.lastError])),host:'',addresses:[],connected:[...states].filter(([,s])=>s.session).map(([id])=>id),online:[...states].filter(([,s])=>s.online).map(([id])=>id),pairIds:Object.fromEntries([...states].map(([id])=>[id,credentials(id).id]))};}
 async function rpc(s,op,extra={}){let r;try{r=await fetchImpl(base+'/signal.php',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...credentials(s.slot.id),op,...extra}),signal:AbortSignal.timeout(10000),redirect:'error'});}catch(e){const code=String(e?.cause?.code||e?.code||e?.message||'').match(/(?:ERR_[A-Z0-9_]+|E(?:CONNREFUSED|CONNRESET|TIMEDOUT|HOSTUNREACH|NETUNREACH|AI_AGAIN|NOTFOUND)|UNABLE_TO_VERIFY_LEAF_SIGNATURE|CERT_HAS_EXPIRED|SELF_SIGNED_CERT_IN_CHAIN)/)?.[0];throw Error('Pairing API connection failed'+(code?' ('+code+')':e?.name==='TimeoutError'?' (timeout)':''));}if(!r.ok)throw Error('Pairing API returned HTTP '+r.status);try{return await r.json();}catch{throw Error('Pairing API returned invalid JSON');}}
 function disconnect(s){if(s.session)notify({type:'disconnect',id:s.slot.id,session:s.session});s.session=null;s.offerSeen=false;}
 function retire(s){clearTimeout(s.timer);s.retired=true;disconnect(s);if(s.job)void s.job.catch(()=>{}).finally(()=>{if(!states.has(s.slot.id))void rpc(s,'remove').catch(()=>{});});else if(!states.has(s.slot.id))void rpc(s,'remove').catch(()=>{});}
 function loop(s){
  if(!running||s.retired||s.job)return;
  const job=(async()=>{
   try{
    const data=await rpc(s,'host',{token:s.slot.token,name:s.slot.name,number:s.slot.number});
    if(s.retired||!running)return;
    s.online=true;s.lastError=null;s.lastOk=Date.now();
    if(data.session!==s.session){disconnect(s);s.session=data.session||null;}
    // An answer from an earlier application instance cannot be reused.
    if(s.session&&data.answerSet&&!s.offerSeen){await rpc(s,'disconnect',{session:s.session});disconnect(s);return;}
    if(s.session&&typeof data.offer==='string'&&!s.offerSeen){s.offerSeen=true;notify({type:'offer',id:s.slot.id,session:s.session,sdp:data.offer});}
   }catch(e){s.online=false;s.lastError=e.message;if(Date.now()-(s.lastOk||0)>30000)disconnect(s);}
  })();s.job=job;
  void job.finally(()=>{s.job=null;if(running&&!s.retired){s.timer=setTimeout(()=>loop(s),s.session?1500:3000);s.timer.unref?.();}});
 }
 function setSlots(value){
  const slots=normalizeSlots(value);
  for(const [id,s] of states)if(!slots.some(x=>x.id===id)){states.delete(id);retire(s);}
  for(const slot of slots){let s=states.get(slot.id);if(s){if(s.slot.token!==slot.token){disconnect(s);s.online=false;}s.slot=slot;clearTimeout(s.timer);}else{states.set(slot.id,s={slot,session:null,online:false,offerSeen:false});}if(running)loop(s);}
  return status();
 }
 function start(){running=true;for(const s of states.values()){clearTimeout(s.timer);loop(s);}return status();}
 function stop(){running=false;for(const s of states.values()){clearTimeout(s.timer);disconnect(s);s.online=false;}}
 async function signal({id,session,type,sdp}){const s=states.get(id);if(!running||!s||s.session!==session)return false;try{if(type==='answer'&&typeof sdp==='string'){await rpc(s,'answer',{session,sdp});return true;}if(type==='disconnect'){await rpc(s,'disconnect',{session});disconnect(s);return true;}}catch{disconnect(s);}return false;}
 return {status,setSlots,start,stop,signal};
}
module.exports={createHostedCameraServer,BASE};
