'use strict';

const {EventEmitter}=require('events');
const {MultiOutputManager}=require('../multiOutputManager');
const {buildWebmOutputArgs}=require('../ffmpegRuntime');

function fakeProcess() {
  const child=new EventEmitter();
  child.pid=0;
  child.stdin=Object.assign(new EventEmitter(),{
    writable:true,destroyed:false,writableLength:0,
    write:jest.fn((_chunk,callback)=>{callback?.();return true}),
    end:jest.fn(()=>{setImmediate(()=>child.emit('close',0))}),
    destroy:jest.fn()
  });
  child.stdout=new EventEmitter();
  child.stderr=new EventEmitter();
  child.kill=jest.fn(()=>{setImmediate(()=>child.emit('close',0));return true});
  return child;
}
const output={width:1920,height:1080,fps:30,videoBitrateKbps:3000,
  audioBitrateKbps:160,audioSampleRate:48000};
const runtime={available:true,executablePath:'ffmpeg',
  supported:[{id:'h264_amf',label:'AMD hardware encoder'},
    {id:'libx264',label:'Software H.264'}],
  encoder:{id:'h264_amf',label:'AMD hardware encoder'}};
const fb={id:'fb',name:'Facebook',platform:'facebook',outputUrl:'rtmps://example.invalid/rtmp/key'};
const yt={id:'yt',name:'YouTube',platform:'other',outputUrl:'rtmps://example.invalid/youtube/key'};

test('single Facebook destination uses original one-stage WebM to FFmpeg to FLV RTMP path',async()=>{
  const calls=[];
  const instances=[];
  const manager=new MultiOutputManager({spawnProcess:(_binary,args)=>{
    calls.push(args);const child=fakeProcess();instances.push(child);return child;
  }});
  const statuses=[];
  manager.on('status',status=>statuses.push(status));
  await manager.start({runtime,output,destinations:[fb]});
  expect(calls).toHaveLength(1);
  const args=calls[0];
  expect(args).toContain('webm');
  expect(args).toContain('flv');
  expect(args).not.toContain('mpegts');
  expect(args.at(-1)).toBe(fb.outputUrl);
  expect(args).toEqual(buildWebmOutputArgs({...output,encoder:'libx264',outputUrl:fb.outputUrl}));
  instances[0].emit('spawn');
  expect(statuses.some(s=>s.state==='awaiting-input'&&!s.sourceId)).toBe(true);
  await manager.writeChunk(Buffer.from([0x1a,0x45,0xdf,0xa3,0,0]));
  expect(instances[0].stdin.write).toHaveBeenCalled();
  instances[0].stderr.emit('data','frame=12\nfps=30\nbitrate=2000kbits/s\nprogress=continue\n');
  expect(manager.snapshot().sources[0].state).toBe('live');
  expect(statuses.some(s=>s.state==='live'&&s.sourceId==='fb')).toBe(true);
  await manager.stop('fb');
  expect(manager.snapshot().sources).toHaveLength(0);
});
test('Facebook-only overrides the selected AMF hardware encoder but other destinations do not',async()=>{
  const calls=[];
  const manager=new MultiOutputManager({spawnProcess:(_binary,args)=>{
    calls.push(args);return fakeProcess();
  }});
  const diagnostics=[];
  manager.on('diagnostic',event=>diagnostics.push(event));
  await manager.start({runtime,output:{...output,encoderPreference:'h264_amf'},destinations:[fb]});
  expect(calls).toHaveLength(1);
  expect(calls[0][calls[0].indexOf('-c:v')+1]).toBe('libx264');
  expect(calls[0]).toContain('veryfast');
  expect(diagnostics).toContainEqual(expect.objectContaining({
    category:'facebook-direct-mode',encoder:'libx264'
  }));
  await manager.stop();
  const otherManager=new MultiOutputManager({spawnProcess:(_binary,args)=>{
    calls.push(args);return fakeProcess();
  }});
  await otherManager.start({runtime,output:{...output,encoderPreference:'h264_amf'},destinations:[yt]});
  expect(calls[1][calls[1].indexOf('-c:v')+1]).toBe('h264_amf');
  await otherManager.stop();
});

test('direct Facebook independently reconnects after every repeated FFmpeg disconnect until explicitly stopped',async()=>{
  const children=[], tasks=[];
  const manager=new MultiOutputManager({
    spawnProcess:()=>{const child=fakeProcess();children.push(child);return child;},
    setTimeout:(callback,delay)=>{const task={callback,delay};tasks.push(task);return task;},
    clearTimeout:jest.fn()
  });
  await manager.start({runtime,output,destinations:[fb]});
  for (let i=0;i<5;i++) {
    children.at(-1).emit('close',1);
    const retry=tasks.shift();
    expect(retry.delay).toBe(2000);
    retry.callback();
    expect(children).toHaveLength(i+2);
    expect(manager.snapshot().sources.map(x=>x.id)).toEqual(['fb']);
  }
  await manager.stop();
  expect(manager.snapshot().sources).toHaveLength(0);
});

test('Facebook-only fails clearly if software H.264 is unavailable, rather than testing AMF again',async()=>{
  const spawnProcess=jest.fn(()=>fakeProcess());
  const manager=new MultiOutputManager({spawnProcess});
  await expect(manager.start({
    runtime:{...runtime,supported:runtime.supported.filter(e=>e.id!=='libx264')},
    output,destinations:[fb]
  })).rejects.toThrow('requires an FFmpeg build with libx264');
  expect(spawnProcess).not.toHaveBeenCalled();
});

test('multiple destinations retain shared encoder and independent publisher paths',async()=>{
  const calls=[];
  const manager=new MultiOutputManager({spawnProcess:(_binary,args)=>{
    calls.push(args);return fakeProcess();
  }});
  await manager.start({runtime,output,destinations:[fb,yt]});
  expect(calls).toHaveLength(3);
  expect(calls[0]).toContain('mpegts');
  expect(calls[0][calls[0].indexOf('-c:v') + 1]).toBe('libx264');
  expect(calls[0]).not.toContain('h264_amf');
  expect(calls[1]).toContain('mpegts');
  expect(calls[2]).toContain('mpegts');
  expect(manager.snapshot().sources).toHaveLength(2);
  await manager.stop();
});
test('adding YouTube during direct Facebook converts to shared x264 and preserves both destinations',async()=>{
  const calls=[];
  const manager=new MultiOutputManager({spawnProcess:(_exe,args)=>{const child=fakeProcess();calls.push({args,child});return child;}});
  await manager.start({runtime,output,destinations:[fb]});
  expect(calls[0].args).toContain('libx264');
  await manager.start({runtime,output,destinations:[yt]});
  expect(calls).toHaveLength(4);
  expect(calls[0].child.stdin.end).toHaveBeenCalledTimes(1);
  expect(calls[1].args).toContain('mpegts');
  expect(calls[1].args).toContain('libx264');
  expect(manager.snapshot()).toMatchObject({mode:'shared',encoder:'libx264'});
  expect(manager.snapshot().sources.map(x=>x.id)).toEqual(['fb','yt']);
  await manager.stop();
});

test('software x264 is used when Facebook joins YouTube GPU stream, preserving independent publishers',async()=>{
  const calls=[];
  const manager=new MultiOutputManager({spawnProcess:(_exe,args)=>{const child=fakeProcess();calls.push({args,child});return child;}});
  await manager.start({runtime,output:{...output,encoderPreference:'h264_amf'},destinations:[yt]});
  expect(calls[0].args).toContain('h264_amf');
  await manager.start({runtime,output:{...output,encoderPreference:'h264_amf'},destinations:[fb]});
  expect(calls).toHaveLength(5);
  expect(calls[0].child.kill).toHaveBeenCalledTimes(1);
  expect(calls[1].child.kill).toHaveBeenCalledTimes(1);
  expect(calls[2].args).toContain('libx264');
  expect(calls[2].args).not.toContain('h264_amf');
  expect(calls[3].args).toContain('copy');
  expect(calls[4].args).toContain('copy');
  expect(manager.snapshot()).toMatchObject({mode:'shared',encoder:'libx264'});
  expect(manager.snapshot().sources.map(x=>x.id)).toEqual(['yt','fb']);
  await manager.stop();
});

test('multi-output Facebook refuses a GPU fallback when x264 is unavailable',async()=>{
  const manager=new MultiOutputManager({spawnProcess:()=>fakeProcess()});
  await expect(manager.start({
    runtime:{...runtime,supported:[{id:'h264_amf',label:'AMD hardware encoder'}]},
    output,destinations:[fb,yt]
  })).rejects.toThrow('requires software H.264');
  expect(manager.snapshot().sources).toHaveLength(0);
});
