const {EventEmitter}=require('events');
const {MultiOutputManager,buildSharedEncoderArgs,buildPublisherArgs,sanitize}=require('../multiOutputManager');

function fakeProcess() {
  const child=new EventEmitter();
  child.stdout=new EventEmitter();
  child.stderr=new EventEmitter();
  child.stdin=Object.assign(new EventEmitter(), {
    writable:true,destroyed:false,writableLength:0,
    write:jest.fn((_chunk,callback)=>{if(callback)callback();return true}),
    destroy:jest.fn(function(){this.destroyed=true;this.writable=false}),
    end:jest.fn()
  });
  child.kill=jest.fn(()=>child.emit('close',1));
  return child;
}
const config=(destinations)=>({
  runtime:{available:true,executablePath:'ffmpeg',supported:[{id:'libx264',label:'H.264'}],encoder:{id:'libx264'}},
  output:{width:1280,height:720,fps:30,videoBitrateKbps:2100,audioBitrateKbps:128,audioSampleRate:48000},
  destinations
});
const one={id:'facebook',name:'Facebook',outputUrl:'rtmps://example.invalid/rtmp/key1'};
const two={id:'youtube',name:'YouTube',outputUrl:'rtmps://example.invalid/live/key2'};

describe('shared local encoder with independent RTMP publishers',()=>{
  test('RTMP publishers ingest MPEG-TS at real-time speed, never in an unbounded buffered burst',()=>{
    const args=buildPublisherArgs('rtmps://example.invalid/rtmp/test');
    const readrateIndex=args.indexOf('-readrate');
    const inputIndex=args.indexOf('-i');
    expect(readrateIndex).toBeGreaterThan(0);
    expect(readrateIndex).toBeLessThan(inputIndex);
    expect(args[readrateIndex+1]).toBe('1');
    expect(args.slice(inputIndex+1)).toContain('-c');
    expect(args.slice(inputIndex+1)).toContain('copy');
  });

  test('uses selected AMD Radeon GPU instead of automatic NVIDIA NVENC',async()=>{
    const spawned=[];
    const manager=new MultiOutputManager({spawnProcess:jest.fn((_path,args)=>{spawned.push({args,child:fakeProcess()});return spawned.at(-1).child})});
    const selected=config([one]);
    selected.runtime.supported=[{id:'h264_nvenc'},{id:'h264_amf'},{id:'libx264'}];
    selected.runtime.encoder={id:'h264_nvenc'};
    selected.output.encoderPreference='h264_amf';
    await manager.start(selected);
    expect(spawned[0].args).toContain('h264_amf');
    expect(spawned[0].args).not.toContain('h264_nvenc');
    expect(manager.currentEncoder.id).toBe('h264_amf');
    await manager.stop();
  });

  test('only one encode is used when adding a second destination',async()=>{
    const spawned=[];
    const manager=new MultiOutputManager({spawnProcess:jest.fn(()=>{const c=fakeProcess();spawned.push(c);return c})});
    await manager.start(config([one]));
    expect(spawned).toHaveLength(2);
    await manager.start(config([two]));
    expect(spawned).toHaveLength(3);
    expect(spawned[0].stdout).toBeDefined();
    const packet=Buffer.from('mpeg-ts-packet');
    spawned[0].stdout.emit('data',packet);
    expect(spawned[1].stdin.write).toHaveBeenCalledWith(packet);
    expect(spawned[2].stdin.write).toHaveBeenCalledWith(packet);
    expect(manager.snapshot().sources.map(s=>s.id)).toEqual(['facebook','youtube']);
    await manager.stop('facebook');
    expect(manager.snapshot().sources.map(s=>s.id)).toEqual(['youtube']);
    expect(spawned[0].kill).not.toHaveBeenCalled();
    await manager.stop();
    expect(manager.state).toBe('stopped');
  });

  test('reconnects only Facebook publisher when Producer switches to streaming software',async()=>{
    const children=[];
    const manager=new MultiOutputManager({spawnProcess:()=>{const c=fakeProcess();children.push(c);return c}});
    await manager.start(config([one,two]));
    expect(children).toHaveLength(3);
    expect(await manager.reconnectDestination('facebook')).toEqual({ok:true});
    expect(children).toHaveLength(4);
    expect(children[1].kill).toHaveBeenCalledTimes(1);
    expect(children[0].kill).not.toHaveBeenCalled();
    expect(children[2].kill).not.toHaveBeenCalled();
    expect((await manager.reconnectDestination('unknown')).ok).toBe(false);
    await manager.stop();
  });

  test('recovering a Facebook key replaces only its publisher, preserving encoder and YouTube',async()=>{
    const children=[];
    const args=[];
    const manager=new MultiOutputManager({spawnProcess:(_path,a)=>{args.push(a);const child=fakeProcess();children.push(child);return child}});
    await manager.start(config([one,two]));
    const next='rtmps://example.invalid/rtmp/new-facebook-key';
    expect(await manager.replaceDestination('facebook',next)).toEqual({ok:true});
    expect(children).toHaveLength(4);
    expect(args[3].at(-1)).toBe(next);
    expect(children[0].kill).not.toHaveBeenCalled();
    expect(children[2].kill).not.toHaveBeenCalled();
    expect(children[1].kill).toHaveBeenCalledTimes(1);
    await manager.stop();
  });

  test('recognizes FFmpeg stats and -progress mixed with carriage returns',async()=>{
    const children=[];
    const manager=new MultiOutputManager({spawnProcess:()=>{const c=fakeProcess();children.push(c);return c}});
    const states=[];
    manager.on('status',status=>{if(status.sourceId==='facebook')states.push(status.state)});
    await manager.start(config([one]));
    expect(manager.snapshot().sources[0].state).toBe('connecting');
    children[1].stderr.emit('data','frame=  599 fps= 45 q=-1.0 time=00:00:19.98\rframe=599\nfps=45.33\nprogress=continue\n');
    expect(manager.snapshot().sources[0].state).toBe('live');
    expect(states.filter(x=>x==='live')).toHaveLength(1);
    children[1].stderr.emit('data','frame=  600 fps=30\rframe=600\n');
    expect(states.filter(x=>x==='live')).toHaveLength(1);
    await manager.stop();
  });

  test('recognizes a frame field split between stderr chunks',async()=>{
    const children=[];
    const manager=new MultiOutputManager({spawnProcess:()=>{const c=fakeProcess();children.push(c);return c}});
    await manager.start(config([one]));
    children[1].stderr.emit('data','frame=  12 fps=24\rfram');
    children[1].stderr.emit('data','e=12\nfps=24\n');
    expect(manager.snapshot().sources[0].state).toBe('live');
    await manager.stop();
  });

  test('does not disrupt a healthy Facebook publisher when Producer selects software mode',async()=>{
    const children=[];
    const manager=new MultiOutputManager({spawnProcess:()=>{const c=fakeProcess();children.push(c);return c}});
    await manager.start(config([one,two]));
    children[1].stderr.emit('data','frame=20\n');
    expect(manager.snapshot().sources.find(s=>s.id==='facebook').state).toBe('live');
    expect(await manager.reconnectDestination('facebook')).toEqual({ok:true,skipped:true});
    expect(children).toHaveLength(3);
    expect(children[1].kill).not.toHaveBeenCalled();
    await manager.stop();
  });

  test('forces a retry of FFmpeg-live Facebook when Producer has not confirmed reception',async()=>{
    const children=[];
    const manager=new MultiOutputManager({spawnProcess:()=>{const c=fakeProcess();children.push(c);return c}});
    await manager.start(config([one,two]));
    children[1].stderr.emit('data','frame=20\n');
    expect(manager.snapshot().sources.find(s=>s.id==='facebook').state).toBe('live');
    expect(await manager.reconnectDestination('facebook',true)).toEqual({ok:true});
    expect(children).toHaveLength(4);
    expect(children[1].kill).toHaveBeenCalledTimes(1);
    expect(children[0].kill).not.toHaveBeenCalled();
    expect(children[2].kill).not.toHaveBeenCalled();
    await manager.stop();
  });

  test('independently retries each failed destination on every repeated disconnect',async()=>{
    const spawned=[];
    const tasks=[];
    const manager=new MultiOutputManager({
      spawnProcess:()=>{const c=fakeProcess();spawned.push(c);return c},
      setTimeout:(cb,delay)=>{const item={cb,delay,cancelled:false};tasks.push(item);return item},
      clearTimeout:item=>{item.cancelled=true}
    });
    await manager.start(config([one,two]));
    expect(spawned).toHaveLength(3);
    const encoder=spawned[0], originalYoutube=spawned[2];
    for(let i=0;i<5;i++){
      const facebook=i===0 ? spawned[1] : spawned.at(-1);
      facebook.emit('close',1);
      const next=tasks.find(item=>!item.cancelled && item.delay===2000);
      expect(next).toBeDefined();
      next.cancelled=true;
      next.cb();
      expect(spawned).toHaveLength(4+i);
    }
    expect(encoder.kill).not.toHaveBeenCalled();
    expect(originalYoutube.kill).not.toHaveBeenCalled();
    expect(manager.snapshot().sources.map(x=>x.id)).toEqual(['facebook','youtube']);
    await manager.stop();
  });

  test('stalled RTMP publisher is independently recycled when live encoded frames continue',async()=>{
    const children=[];
    let clock=100000;
    const manager=new MultiOutputManager({
      spawnProcess:()=>{const c=fakeProcess();children.push(c);return c},
      now:()=>clock
    });
    await manager.start(config([one,two]));
    const encoder=children[0], facebook=children[1], youtube=children[2];
    facebook.stderr.emit('data','frame=30\n');
    youtube.stderr.emit('data','frame=30\n');
    clock+=25000;
    youtube.stderr.emit('data','frame=600\n');
    clock+=21000;
    encoder.stdout.emit('data',Buffer.from('mpegts packet'));
    expect(facebook.kill).toHaveBeenCalledTimes(1);
    expect(youtube.kill).not.toHaveBeenCalled();
    expect(encoder.kill).not.toHaveBeenCalled();
    expect(manager.snapshot().sources.find(x=>x.id==='facebook').state).toBe('reconnecting');
    await manager.stop();
  });

  test('encoder idle does not cause arbitrary publisher shutdowns',async()=>{
    const children=[];
    let clock=100000;
    const manager=new MultiOutputManager({
      spawnProcess:()=>{const c=fakeProcess();children.push(c);return c},
      now:()=>clock
    });
    await manager.start(config([one,two]));
    clock+=300000;
    expect(children[1].kill).not.toHaveBeenCalled();
    expect(children[2].kill).not.toHaveBeenCalled();
    await manager.stop();
  });

  test('never sends stale headerless WebM data to a restarted encoder',async()=>{
    const children=[];
    let retry;
    const manager=new MultiOutputManager({
      spawnProcess:()=>{const c=fakeProcess();children.push(c);return c},
      setTimeout:(cb)=>{retry=cb;return 1},clearTimeout:jest.fn()
    });
    await manager.start(config([one]));
    expect(await manager.writeChunk(Buffer.from('late-media-data'))).toBe(false);
    const header=Buffer.from('1a45dfa30001','hex');
    expect(await manager.writeChunk(header)).toBe(true);
    children[0].emit('close',1);
    expect(manager.state).toBe('reconnecting');
    retry();
    expect(await manager.writeChunk(Buffer.from('old-data'))).toBe(false);
    expect(await manager.writeChunk(header)).toBe(true);
    await manager.stop();
  });

  test('buffers WebM EBML header fragmented across MediaRecorder chunks',async()=>{
    const children=[];
    const manager=new MultiOutputManager({spawnProcess:()=>{const c=fakeProcess();children.push(c);return c}});
    await manager.start(config([one]));
    expect(await manager.writeChunk(Buffer.from('1a','hex'))).toBe(true);
    expect(children[0].stdin.write).not.toHaveBeenCalled();
    expect(await manager.writeChunk(Buffer.from('45dfa39f4286','hex'))).toBe(true);
    expect(children[0].stdin.write).toHaveBeenCalledTimes(1);
    expect(children[0].stdin.write.mock.calls[0][0].toString('hex')).toBe('1a45dfa39f4286');
    expect(await manager.writeChunk(Buffer.from('001122','hex'))).toBe(true);
    expect(children[0].stdin.write).toHaveBeenCalledTimes(2);
    await manager.stop();
  });

  test('uses MPEGTS only between encoder and copy-only publishers',()=>{
    const args=buildSharedEncoderArgs(config([]).output,'libx264');
    expect(args.slice(-1)).toEqual(['pipe:1']);
    expect(args.slice(-7)).toEqual(['-mpegts_flags','+resend_headers','-muxdelay','0','-f','mpegts','pipe:1']);
    expect(args.lastIndexOf('-f')).toBe(args.indexOf('mpegts') - 1);
    const dest=buildPublisherArgs(one.outputUrl);
    expect(dest).toContain('copy');
    expect(dest).toContain('pipe:0');
    expect(dest.at(-1)).toBe(one.outputUrl);
  });

  test('preserves the upstream RTMPS rejection reason ahead of FFmpeg generic output error', async()=>{
    const children=[];
    const manager=new MultiOutputManager({spawnProcess:()=>{const c=fakeProcess();children.push(c);return c},setTimeout:()=>1,clearTimeout:jest.fn()});
    await manager.start(config([one]));
    children[1].stderr.emit('data','[rtmp] Server error: publish rejected\n[out#0/flv] Error opening output: Operation not permitted\n');
    children[1].emit('close',1);
    const failed=manager.snapshot().sources.find(s=>s.id==='facebook');
    expect(failed.state).toBe('reconnecting');
    expect(failed.error).toContain('publish rejected');
    expect(failed.error).toContain('Operation not permitted');
    await manager.stop();
  });

  test('hides stream destination credentials in errors',()=>{
    expect(sanitize('I/O error rtmps://example.com/rtmp/FB-secret')).not.toContain('FB-secret');
  });
});

test('known live inputs use bounded probing while publisher stays real-time',()=>{
 const shared=buildSharedEncoderArgs({width:1920,height:1080,fps:30},'h264_amf');
 const pub=buildPublisherArgs('rtmps://example.invalid/live/key');
 for(const args of [shared,pub]){
  expect(args[args.indexOf('-probesize')+1]).toBe('524288');
  expect(args.indexOf('-analyzeduration')).toBeLessThan(args.indexOf('-i'));
 }
 expect(shared[shared.indexOf('-analyzeduration')+1]).toBe('1000000');
 expect(pub[pub.indexOf('-analyzeduration')+1]).toBe('2500000');
 expect(pub[pub.indexOf('-readrate')+1]).toBe('1');
});

test('shared encoder and publisher metrics are independent and stale samples expire',async()=>{
 const children=[];let clock=100000;
 const manager=new MultiOutputManager({now:()=>clock,spawnProcess:()=>{const c=fakeProcess();children.push(c);return c}});
 await manager.start(config([one]));
 children[0].stderr.emit('data','frame=  19 fps= 30 drop=2\rframe=19\nfps=29.');
 children[0].stderr.emit('data','97\nbitrate= 1234.5kbits/s\ndrop_frames=2\ndup_frames=0\nspeed=1.02x\nprogress=continue\n');
 children[1].stderr.emit('data','frame=17\nfps=29.5\nbitrate=1120kbits/s\ndrop_frames=0\nprogress=continue\n');
 const s=manager.snapshot();
 expect(s.encoderMetrics).toMatchObject({frame:19,fps:29.97,bitrate:1234.5,drop_frames:2});
 expect(s.sources[0].metrics).toMatchObject({frame:17,fps:29.5,bitrate:1120,drop_frames:0});
 clock+=6000;expect(manager.snapshot().encoderMetrics).toBeNull();expect(manager.snapshot().sources[0].metrics).toBeNull();
 await manager.stop();
});

test('snapshot reports transmitting publisher and ignores late encoder metrics after stop',async()=>{
 const children=[];
 const manager=new MultiOutputManager({spawnProcess:()=>{const c=fakeProcess();children.push(c);return c}});
 await manager.start(config([one]));
 children[0].emit('spawn');
 expect(manager.snapshot().state).toBe('awaiting-input');
 children[1].stderr.emit('data','frame=5\nfps=30\nprogress=continue\n');
 expect(manager.snapshot().state).toBe('live');
 await manager.stop();
 children[0].stderr.emit('data','frame=999\nfps=999\nprogress=continue\n');
 expect(manager.snapshot().state).toBe('stopped');
 expect(manager.snapshot().encoderMetrics).toBeNull();
});

test('browser H264 uses MP4 copy-only transport and accepts split initialization headers',async()=>{
 const children=[];const manager=new MultiOutputManager({spawnProcess:(_exe,args)=>{const c=fakeProcess();c.args=args;children.push(c);return c}});
 const cfg=config([one]);cfg.output.encoderPreference='browser_h264';
 await manager.start(cfg);
 expect(manager.snapshot().encoder).toBe('browser_h264');
 const args=children[0].args;
 expect(args.slice(args.indexOf('-f'),args.indexOf('-i'))).toEqual(['-f','mp4']);
 expect(args).toContain('h264_mp4toannexb');expect(args[args.indexOf('-c')+1]).toBe('copy');
 const header=Buffer.from([0,0,0,24,102,116,121,112,105,115,111,109]);
 expect(await manager.writeChunk(header.subarray(0,3))).toBe(true);
 expect(children[0].stdin.write).not.toHaveBeenCalled();
 expect(await manager.writeChunk(header.subarray(3))).toBe(true);
 expect(children[0].stdin.write).toHaveBeenCalledWith(header,expect.any(Function));
 await manager.stop();
});

test('MP4 restart rejects stale fragments and accepts fresh initialization',async()=>{
 const children=[];let retry;
 const manager=new MultiOutputManager({spawnProcess:()=>{const c=fakeProcess();children.push(c);return c},setTimeout:cb=>{retry=cb;return 1},clearTimeout:jest.fn()});
 const cfg=config([one]);cfg.output.encoderPreference='browser_h264';
 await manager.start(cfg);
 const init=Buffer.from('000000186674797069736f6d','hex'),fragment=Buffer.from('000000186d6f6f6600000000','hex');
 expect(await manager.writeChunk(init)).toBe(true);
 expect(await manager.writeChunk(fragment)).toBe(true);
 children[0].emit('close',1);expect(manager.state).toBe('reconnecting');
 expect(await manager.writeChunk(fragment)).toBe(false);
 retry();expect(await manager.writeChunk(fragment)).toBe(false);
 expect(children[2].stdin.write).not.toHaveBeenCalled();
 expect(await manager.writeChunk(init.subarray(0,5))).toBe(true);
 expect(await manager.writeChunk(init.subarray(5))).toBe(true);
 expect(children[2].stdin.write).toHaveBeenCalledWith(init,expect.any(Function));
 await manager.stop();
});
