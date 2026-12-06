'use strict';
const http = require('http');
const {randomBytes} = require('crypto');
const REDIRECT = 'http://localhost:8791/callback';
const SCOPES = 'profile.read stream.read channels.read channels.write chat.read';
async function authorize({clientId, openExternal, signal, timeout=300000}) {
  if (!clientId) throw Error('Restream account linking is not configured.');
  const state=randomBytes(32).toString('hex');
  const url=new URL('https://api.restream.io/login');
  url.search=new URLSearchParams({response_type:'code',client_id:clientId,redirect_uri:REDIRECT,state,scope:SCOPES});
  return new Promise((resolve,reject)=>{
    let timer,finished=false;
    const abort=()=>finish(Error("Restream authorization cancelled."));
    const finish=(err,code)=>{if(finished)return;finished=true;clearTimeout(timer);signal?.removeEventListener("abort",abort);const done=()=>err?reject(err):resolve(code);if(!server.listening)return done();server.close(done);server.closeIdleConnections?.();};
    const server=http.createServer((req,res)=>{
      res.setHeader('Connection','close');
      let u;try{u=new URL(req.url,REDIRECT);}catch{res.writeHead(400);res.end('Invalid callback.');return;}
      if(req.method!=='GET'||u.pathname!=='/callback'||u.searchParams.get('state')!==state){
        res.writeHead(400);res.end('Invalid callback.');return;
      }
      const code=u.searchParams.get('code');
      res.writeHead(code?200:400,{'Content-Type':'text/plain','Cache-Control':'no-store'});
      res.end(code?'Authorization received. Return to Liturgia Stream.':'Authorization cancelled.');
      finish(code?null:Error('Restream authorization cancelled.'),code);
    });
    if(signal?.aborted)return abort();
    signal?.addEventListener('abort',abort,{once:true});
    server.once('error',e=>finish(e));
    server.listen(8791,'localhost',()=>{
      if(finished){server.close();return;}
      timer=setTimeout(()=>finish(Error('Restream authorization timed out.')),timeout);
      Promise.resolve().then(()=>openExternal(url.href)).catch(finish);
    });
  });
}
module.exports={authorize,REDIRECT,SCOPES};
const fs=require('fs/promises'),path=require('path');
function createRestreamClient({directory,safeStorage,openExternal,clientId,brokerUrl,fetchImpl=(...args)=>globalThis.fetch(...args)}) {
  const file=path.join(directory,'restream-account.enc');
  let busy=false, authorization;
  async function request(url,options,stage){
    try{return await fetchImpl(url,options);}
    catch(error){
      const detail=String(error?.cause?.code||error?.code||error?.message||'network error').match(/(?:ERR_[A-Z0-9_]+|E(?:CONNREFUSED|CONNRESET|TIMEDOUT|HOSTUNREACH|NETUNREACH|AI_AGAIN|NOTFOUND)|UNABLE_TO_VERIFY_LEAF_SIGNATURE|CERT_HAS_EXPIRED|SELF_SIGNED_CERT_IN_CHAIN|TimeoutError|AbortError)/)?.[0]||(error?.name==='TimeoutError'?'timeout':'connection failed');
      throw Error(stage+' could not connect ('+detail+'). Check internet access, proxy and certificate trust, then retry.');
    }
  }
  async function exchange(input,previousScope){
    const url=new URL(brokerUrl);
    if(url.protocol!=='https:')throw Error('Restream token broker requires HTTPS.');
    const res=await request(url.href,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify(input),signal:AbortSignal.timeout(20000)},'Liturgia Restream token service');
    if(!res.ok)throw Error('Liturgia Restream token service returned HTTP '+res.status+'. '+(res.status===400||res.status===401?'Start a new authorization and retry.':'Retry when the service is available.'));
    const t=await res.json();
    if(!t.access_token||!t.refresh_token)throw Error('Invalid Restream token response.');
    if(t.scope==null && t.scopeJson!=null)t.scope=t.scopeJson; if(t.scope==null && previousScope!=null)t.scope=previousScope;
    t.expiresAt=Date.now()+Number(t.expires_in||3600)*1000;
    await fs.mkdir(directory,{recursive:true});
    await fs.writeFile(file+'.tmp',safeStorage.encryptString(JSON.stringify(t)),{mode:0o600});
    await fs.rename(file+'.tmp',file);
    return t.access_token;
  }
  async function api(token,route,options={}){
    const res=await request('https://api.restream.io/v2/user/'+route,{redirect:'error',...options,headers:{Authorization:'Bearer '+token,...options.headers},signal:AbortSignal.timeout(15000)},'Restream API');
    if(!res.ok){const e=Error('Restream API request failed ('+res.status+').');e.status=res.status;throw e;}
    if(res.status===204)return null;
    const body=await res.text();return body?JSON.parse(body):null;
  }
  let refreshInFlight, chatProbe;
  async function access(){
    const t=JSON.parse(safeStorage.decryptString(await fs.readFile(file)));
    if(t.expiresAt>Date.now()+60000)return t.access_token;
    if(!refreshInFlight)refreshInFlight=exchange({grant_type:'refresh_token',refresh_token:t.refresh_token},t.scope).finally(()=>{refreshInFlight=null;});
    return refreshInFlight;
  }
  return {cancel(){authorization?.abort();},async linked(){try{await fs.access(file);return true;}catch{return false;}},
    async unlink(){if(busy||refreshInFlight)throw Error('Wait for Restream authorization to finish.');await fs.rm(file,{force:true});},
    async scopes(){const token=await access();const t=JSON.parse(safeStorage.decryptString(await fs.readFile(file)));const scopes=String(t.scope??t.scopeJson??'').split(/[\s,]+/).filter(Boolean);if(!scopes.includes('chat.read')){if(chatProbe?.token!==token||Date.now()-chatProbe.at>60000){chatProbe={token,at:Date.now(),allowed:false};try{await api(token,'webchat/url');chatProbe.allowed=true;}catch{}}if(chatProbe.allowed)scopes.push('chat.read');}return scopes;},
    access,
    async setTitle(id,title,description){if(!Number.isSafeInteger(id)||id<=0||typeof title!=="string"||!title.trim()||title.length>300||typeof description!=="string"||description.length>5000)throw Error("Invalid title or description.");await api(await access(),"channel-meta/"+id,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({title,...(description.trim()?{description}:{})})});},
    async history(){const d=await api(await access(),"events/history?page=1&limit=20");return (d.items||[]).filter(e=>e.status==="finished").map(({id,title,startedAt,finishedAt})=>({id,title,startedAt,finishedAt}));},
    async analytics(id){if(typeof id!=="string"||!/^[a-f0-9-]{36}$/i.test(id))throw Error("Invalid event.");return api(await access(),"events/"+id+"/analytics/viewers");},
    async channels(){const data=await api(await access(),'channel/all');if(!Array.isArray(data))throw Error('Unexpected Restream channel response.');return data.map(c=>({id:Number(c.id),displayName:String(c.displayName||'Channel '+c.id),platformId:Number(c.streamingPlatformId??c.platformId),active:typeof c.active==='boolean'?c.active:typeof c.enabled==='boolean'?c.enabled:null}));},
    async setChannel(id,active){if(!Number.isSafeInteger(id)||id<=0||typeof active!=='boolean')throw Error('Invalid channel selection.');for(let attempt=0;attempt<3;attempt++){try{await api(await access(),'channel/'+id,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({active})});return;}catch(e){if(![502,503,504].includes(e.status))throw e;await new Promise(r=>setTimeout(r,400*(attempt+1)));try{if((await this.channels()).some(c=>c.id===id&&c.active===active))return;}catch{}if(attempt===2)throw Error('Restream could not confirm the channel change. Retry or manage the destination on Restream.');}}},
    async prepareChannels(){const selected=(await this.channels()).filter(c=>c.active===true);if(!selected.length)throw Error("No Restream destinations enabled. Select a channel before starting.");for(const c of selected)await this.setChannel(c.id,true);const verified=await this.channels();if(selected.some(c=>!verified.some(v=>v.id===c.id&&v.active===true)))throw Error("Restream could not confirm selected destinations. Check the channel settings before starting.");return verified;},
    async link(){
    if(busy)throw Error('Restream authorization already in progress.');
    if(!clientId||!brokerUrl)throw Error('Restream OAuth is not configured yet. Use manual setup.');
    if(!safeStorage.isEncryptionAvailable()||safeStorage.getSelectedStorageBackend?.()==='basic_text')throw Error('Secure storage is unavailable.');
    busy=true; authorization=new AbortController();
    try{
      const code=await authorize({clientId,openExternal,signal:authorization.signal});
      const token=await exchange({grant_type:'authorization_code',code});
      return await api(token,'streamKey');
    }finally{busy=false;authorization=null;}
  }};
}
module.exports.createRestreamClient=createRestreamClient;
