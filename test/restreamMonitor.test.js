const {RestreamMonitor}=require('../restreamMonitor');
test('channel delivery and expiration are independent, stale status is unknown',()=>{
  let now=100000;
  const m=new RestreamMonitor({}, {now:()=>now});
  m.channels=[{id:1,active:true},{id:2,active:true}];m.sockets.stream={open:true};
  m.ingest('stream',{action:'updateOutgoing',channelId:1,streaming:{status:'CONNECTED',bitrate:2500000}});
  m.ingest('stream',{action:'updateStatuses',channelId:1,online:true});
  m.ingest('chat',{action:'connection_info',payload:{connectionIdentifier:'a',connectionUuid:'u',target:{websiteChannelId:2},status:'error',reason:'restream_channel_connection_expired'}});
  expect(m.snapshot().channels).toMatchObject([{status:'CONNECTED',bitrate:2500000,online:true,expired:false},{expired:true,status:null}]);
  m.ingest('chat',{action:'connection_closed',payload:{connectionUuid:'u'}});
  expect(m.snapshot().channels[1].expired).toBe(true);
  m.ingest('chat',{action:'connection_info',payload:{connectionIdentifier:'a',connectionUuid:'v',target:{websiteChannelId:2},status:'connected'}});
  expect(m.snapshot().channels[1].expired).toBe(false);
  now+=46000;expect(m.snapshot().channels[0].status).toBeNull();
});
test('scheduled event data does not replace shared feed status',()=>{
  const m=new RestreamMonitor({});m.channels=[{id:1,active:true}];m.sockets.stream={open:true};
  m.ingest('stream',{action:'updateOutgoing',eventId:'other-event',channelId:1,streaming:{status:'CONNECTED',bitrate:1000}});
  expect(m.snapshot().channels[0].status).toBeNull();
});
test('viewers preserve zero and unknown, ingest telemetry and chat deduplication',()=>{
 let now=100000;const m=new RestreamMonitor({}, {now:()=>now});m.channels=[{id:1,active:true},{id:2,active:true}];m.sockets.stream={open:true};
 m.ingest('stream',{action:'updateStatuses',channelId:1,online:true,viewers:0});
 m.ingest('stream',{action:'updateStatuses',channelId:2,online:true,viewers:null});
 m.ingest('stream',{action:'updateIncoming',suid:'test',streaming:{fps:30,width:1920,height:1080,lossRate:0,bitrate:{total:6000000}}});
 expect(m.snapshot().channels.map(c=>c.viewers)).toEqual([0,null]);
 expect(m.snapshot().incoming).toMatchObject({fps:30,width:1920,height:1080,loss:0,bitrate:6000000});
 m.ingest('chat',{action:'connection_info',payload:{connectionIdentifier:'c',target:{websiteChannelId:1},status:'connected'}});
 const msg={action:'event',timestamp:100,payload:{connectionIdentifier:'c',eventIdentifier:'e',eventPayload:{author:{displayName:'Test'},text:'Hello'}}};
 m.ingest('chat',msg);m.ingest('chat',msg);
 expect(m.snapshot().messages).toMatchObject([{author:'Test',text:'Hello',channelId:1}]);
 now+=121000;expect(m.snapshot().channels[0].viewers).toBeNull();expect(m.snapshot().incoming).toBeNull();
});

test('local shared feed associates only a fresh unambiguous event',()=>{
 let now=100000;const m=new RestreamMonitor({}, {now:()=>now});
 m.channels=[{id:1,active:true}];m.sockets.stream={open:true};m.beginFeed();
 const incoming=(eventId,createdAt)=>m.ingest('stream',{action:'updateIncoming',eventId,createdAt,streaming:{fps:30,bitrate:{total:2000000}}});
 const outgoing=eventId=>m.ingest('stream',{action:'updateOutgoing',eventId,channelId:1,streaming:{status:'CONNECTED',bitrate:2000000}});
 incoming('old',80);outgoing('old');expect(m.snapshot().incoming).toBeNull();
 incoming('current',101);outgoing('current');m.ingest('stream',{action:'updateStatuses',eventId:'current',channelId:1,online:true,viewers:0});
 expect(m.snapshot().incoming.fps).toBe(30);expect(m.snapshot().channels[0]).toMatchObject({status:'CONNECTED',online:true,viewers:0});
 incoming('other',102);expect(m.snapshot().incoming).toBeNull();expect(m.snapshot().channels[0].online).toBeNull();
 m.ingest('stream',{action:'deleteIncoming',eventId:'other'});expect(m.snapshot().channels[0].online).toBe(true);
 m.endFeed();expect(m.snapshot().incoming).toBeNull();expect(m.snapshot().channels[0].status).toBeNull();
});

test('chat reconnect follows documented 60-second timeout and clears stale connection records, not known expiry',()=>{
 const {EventEmitter}=require('events');let now=100000;
 class Socket extends EventEmitter{constructor(){super();this.readyState=1;}terminate(){this.readyState=3;}}
 const m=new RestreamMonitor({}, {Socket,now:()=>now});m.ensureSocket('chat','test');
 const initial=m.sockets.chat;m.ingest('chat',{action:'connection_info',payload:{connectionIdentifier:'old',connectionUuid:'old',target:{websiteChannelId:1},status:'error',reason:'restream_channel_connection_expired'}});
 now+=61000;m.ensureSocket('chat','test');
 expect(m.sockets.chat).not.toBe(initial);expect(m.connections.size).toBe(0);expect(m.expiredChannels.has(1)).toBe(true);
 m.ingest('chat',{action:'connection_info',payload:{connectionIdentifier:'new',connectionUuid:'new',target:{websiteChannelId:1},status:'connected',reason:null}});
 expect(m.expiredChannels.has(1)).toBe(false);
 m.ingest('chat',{action:'connection_info',payload:{connectionIdentifier:'new',target:{websiteChannelId:1},status:'connecting',reason:'restream_channel_connection_expired'}});
 expect(m.expiredChannels.has(1)).toBe(false);
});
