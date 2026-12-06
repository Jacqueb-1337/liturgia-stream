'use strict';
const WebSocket = require('ws');
const URLS = {stream:'wss://streaming.api.restream.io/ws',chat:'wss://chat.api.restream.io/ws'};
class RestreamMonitor {
  constructor(client, {Socket=WebSocket, now=Date.now}={}) {
    this.client=client; this.Socket=Socket; this.now=now;
    this.generation=0; this.sockets={}; this.channels=[]; this.outgoing=new Map();
    this.events=new Map();this.feedStartedAt=null;this.connections=new Map();this.expiredChannels=new Set(); this.incoming=null; this.scopes=[];
    this.error=null; this.pending=null; this.token=null; this.platforms=new Map();this.messages=[];this.messageKeys=new Set();
  }
  reset() {
    this.generation++; this.closeSockets(); this.channels=[]; this.outgoing.clear();this.events.clear();this.feedStartedAt=null;
    this.messages=[];this.messageKeys.clear();this.connections.clear();this.expiredChannels.clear(); this.incoming=null; this.scopes=[]; this.token=null;
    this.error=null; this.pending=null;
  }
  beginFeed() { this.feedStartedAt=this.now();this.events.clear();this.outgoing.clear();this.incoming=null; }
  endFeed() { this.feedStartedAt=null;this.events.clear();this.outgoing.clear();this.incoming=null; }
  feedEvent() {
    if(this.feedStartedAt===null)return null;
    const now=this.now();
    const candidates=[...this.events.values()].filter(e=>e.incoming&&now-e.incoming.seen<45000&&e.startedAt>=this.feedStartedAt-5000&&e.startedAt<=now+5000);
    return candidates.length===1?candidates[0]:null;
  }
  closeSockets() {
    const old=this.sockets; this.sockets={};
    for(const entry of Object.values(old)) try{entry.ws.terminate();}catch{}
  }
  refresh() {
    if(this.pending)return this.pending;
    const generation=this.generation;
    const job=this.refreshInner(generation).catch(()=>{
      if(generation===this.generation)this.error='Restream channel information unavailable. Check connection or reconnect your account.';
    }).finally(()=>{if(this.pending===job)this.pending=null;});
    this.pending=job; return job;
  }
  async refreshInner(generation) {
    if(!await this.client.linked()){if(generation===this.generation)this.reset();return;}
    const [token,channels,scopes]=await Promise.all([this.client.access(),this.client.channels(),this.client.scopes()]);
    if(generation!==this.generation)return;
    this.channels=channels;this.scopes=scopes;this.error=null;
    for(const id of this.expiredChannels)if(!channels.some(c=>c.id===id))this.expiredChannels.delete(id);
    if(!this.platforms.size && !this.platformFetch) this.platformFetch=fetch("https://api.restream.io/v2/platform/all",{signal:AbortSignal.timeout(10000)}).then(r=>r.ok?r.json():[]).then(p=>{if(Array.isArray(p))for(const v of p)this.platforms.set(v.id,String(v.name));}).catch(()=>{}).finally(()=>this.platformFetch=null);
    if(token!==this.token){this.closeSockets();this.outgoing.clear();this.events.clear();this.incoming=null;this.token=token;}
    this.ensureSocket('stream',token);
    if(scopes.includes('chat.read'))this.ensureSocket('chat',token);
    else if(this.sockets.chat){const old=this.sockets.chat;delete this.sockets.chat;this.connections.clear();try{old.ws.terminate();}catch{}}
  }
  ensureSocket(kind,token) {
    const now=this.now(), old=this.sockets[kind];
    if(old && old.ws.readyState<=1 && now-old.seen<(kind==="chat"?60000:90000))return;
    if(old && now-old.at<15000)return;
    if(old)try{old.ws.terminate();}catch{}
    if(kind==="chat")this.connections.clear();
    const url=new URL(URLS[kind]);url.searchParams.set('accessToken',token);
    const ws=new this.Socket(url.href,{handshakeTimeout:10000,maxPayload:1048576});
    const e={ws,at:now,seen:now,open:false};this.sockets[kind]=e;
    ws.on('open',()=>{e.open=true;e.seen=this.now();console.log("[Restream socket]",kind,"open");});
    ws.on('ping',()=>{e.seen=this.now();});
    ws.on('message',raw=>{
      if(this.sockets[kind]!==e)return;
      e.seen=this.now();try{this.ingest(kind,JSON.parse(String(raw)));}catch{}
    });
    ws.on('error',err=>{e.open=false;console.log('[Restream socket]',kind,'error',err.code||err.name,/Unexpected server response: (\d+)/.exec(err.message)?.[1]||'');});
    ws.on('close',code=>{e.open=false;console.log('[Restream socket]',kind,'close',code);});
  }
  ingest(kind,m) {
    const now=this.now();
    if(kind==='chat'){
      const p=m.payload||{};
      if(m.action==='event' && typeof p.eventPayload?.text==='string' && p.eventPayload.text.trim()) {
        const e=p.eventPayload,a=e.author||{},key=JSON.stringify([p.connectionIdentifier,p.eventIdentifier,m.timestamp,e.text]);
        if(!this.messageKeys.has(key)){this.messageKeys.add(key);this.messages.push({id:key,author:String(a.displayName||a.name||a.username||'Viewer').slice(0,120),text:e.text.slice(0,1000),channelId:this.connections.get(p.connectionIdentifier)?.id??null,time:Number(m.timestamp)||0});if(this.messages.length>150)this.messageKeys.delete(this.messages.shift().id);}
      }
      if(m.action==='connection_info' && p.target?.websiteChannelId!=null){
        const id=Number(p.target.websiteChannelId);
        if(!Number.isSafeInteger(id)||id<=0||typeof p.connectionIdentifier!=="string")return;
        this.connections.set(p.connectionIdentifier,{id,uuid:p.connectionUuid,status:p.status,reason:p.reason});
        if(p.status==="error"&&p.reason==="restream_channel_connection_expired")this.expiredChannels.add(id);
        else if(p.status==='connected'&&![...this.connections.values()].some(x=>x.id===id&&x.reason==='restream_channel_connection_expired'))this.expiredChannels.delete(id);
      }
      if(m.action==='connection_closed')for(const [k,v] of this.connections)
        if(v.uuid===p.connectionUuid)this.connections.delete(k);
      return;
    }
    let state=this;
    if(m.eventId!=null){
      if(this.feedStartedAt===null||typeof m.eventId!=='string'||!m.eventId)return;
      let e=this.events.get(m.eventId);
      if(!e){if(this.events.size>=32)return;e={outgoing:new Map(),incoming:null,startedAt:0};this.events.set(m.eventId,e);}
      state=e;
      if(m.action==='updateIncoming')e.startedAt=Number(m.createdAt)*1000;
      if(m.action==='deleteIncoming'){this.events.delete(m.eventId);return;}
    }
    if(m.action==='updateIncoming')state.incoming={seen:now,suid:m.suid,fps:m.streaming?.fps,width:m.streaming?.width,height:m.streaming?.height,loss:m.streaming?.lossRate,bitrate:m.streaming?.bitrate?.total};
    if(m.action==='deleteIncoming'){state.incoming=null;state.outgoing.clear();}
    const id=Number(m.channelId);
    if(!Number.isSafeInteger(id)||id<=0)return;
    if(m.action==='deleteOutgoing'){state.outgoing.set(id,{seen:now,status:'DISCONNECTED'});return;}
    const prior=state.outgoing.get(id)||{};
    if(m.action==='updateOutgoing')state.outgoing.set(id,{...prior,seen:now,status:m.streaming?.status,bitrate:m.streaming?.bitrate||0});
    if(m.action==='updateStatuses')state.outgoing.set(id,{...prior,online:m.online,viewers:Number.isFinite(m.viewers)&&m.viewers>=0?m.viewers:null,title:typeof m.title==="string"?m.title:null,platformSeen:now});
  }
  snapshot() {
    const now=this.now(), stream=Boolean(this.sockets.stream?.open), chat=Boolean(this.sockets.chat?.open);
    const event=this.feedEvent(),state=event||(this.events.size&&this.feedStartedAt!==null?{incoming:null,outgoing:new Map()}:this);
    return {incoming:stream&&state.incoming&&now-state.incoming.seen<45000?state.incoming:null,messages:this.messages,error:this.error,stream,chat,needsChatScope:!this.scopes.includes('chat.read'),channels:this.channels.map(c=>{
      const o=state.outgoing.get(c.id);
      const expired=this.expiredChannels.has(c.id);
      const fresh=stream&&o&&now-o.seen<45000;
      return {...c,platform:this.platforms.get(c.platformId)||null,expired,viewers:stream&&o?.platformSeen&&now-o.platformSeen<120000?o.viewers??null:null,title:o?.title??null,status:fresh?o.status:null,bitrate:fresh?o.bitrate||0:0,online:stream&&o?.platformSeen&&now-o.platformSeen<120000?o.online:null};
    })};
  }
}
module.exports={RestreamMonitor};
