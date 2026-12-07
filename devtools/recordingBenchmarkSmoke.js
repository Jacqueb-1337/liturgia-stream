'use strict';
const {spawn,execFileSync}=require('child_process'),{once}=require('events'),fs=require('fs/promises'),os=require('os'),path=require('path');
const {MultiOutputManager,RECORDING_ID}=require('../multiOutputManager');
const {BenchmarkSession,loopbackSink}=require('../streamBenchmark');
const {executableCandidates,probeFirstAvailable}=require('../ffmpegRuntime');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label,ms=18000){const end=Date.now()+ms;while(Date.now()<end){if(await fn())return;await delay(200);}throw Error('Timed out: '+label);}
(async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'liturgia-output-check-'));
 const runtime=await probeFirstAvailable(executableCandidates({chocolateyRoot:process.env.ChocolateyInstall,localAppData:process.env.LOCALAPPDATA}));if(!runtime.available)throw Error(runtime.error||'No FFmpeg');
 const exe=runtime.executablePath,profile={width:640,height:360,fps:30,videoBitrateKbps:1400,audioBitrateKbps:128,audioSampleRate:48000,encoderPreference:'libx264'};
 let producer,sink,manager,bench;
 const killer=new MultiOutputManager();
 async function stopProducer(){const p=producer;producer=null;if(!p)return;p.stdout.removeAllListeners('data');p.stdout.destroy();await killer.terminateProcess(p);}

 function generate(write){
  const p=spawn(exe,['-hide_banner','-loglevel','error','-re','-f','lavfi','-i','testsrc2=size=640x360:rate=30','-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-c:v','libvpx','-deadline','realtime','-cpu-used','8','-b:v','900k','-c:a','libopus','-cluster_time_limit','100','-f','webm','pipe:1'],{stdio:['ignore','pipe','pipe'],windowsHide:true});
  let error='';p.stderr.on('data',d=>error+=d);p.on('error',e=>console.error(e));p.on('close',code=>{if(code&&error)console.error(error);});
  let chain=Promise.resolve();p.stdout.on('data',chunk=>{p.stdout.pause();chain=chain.then(()=>write(chunk)).catch(e=>console.error(e)).finally(()=>p.stdout.resume());});
  return p;
 }
 try{
  sink=await loopbackSink();manager=new MultiOutputManager();
  const file=path.join(dir,'recording.mkv');
  await manager.start({runtime,output:profile,destinations:[{id:RECORDING_ID,name:'Local recording',outputUrl:file}]});
  const encoder=manager.encoder;producer=generate(b=>manager?.writeChunk(b));
  await until(()=>manager.snapshot().sources.some(s=>s.id===RECORDING_ID&&s.state==='live'),'record-only');
  await manager.start({runtime,output:profile,destinations:[{id:'test-stream',name:'Local simulated stream',outputUrl:sink.url}]});
  await until(()=>manager.snapshot().sources.some(s=>s.id==='test-stream'&&s.state==='live'),'simultaneous recording and stream');
  if(manager.encoder!==encoder)throw Error('Second encoder started');
  await delay(2000);await manager.stop('test-stream');
  if(manager.encoder!==encoder||!manager.targets.has(RECORDING_ID))throw Error('Stopping live stopped recording');
  await manager.start({runtime,output:profile,destinations:[{id:'test-stream',name:'Local simulated stream',outputUrl:sink.url}]});
  await until(()=>manager.snapshot().sources.some(s=>s.id==='test-stream'&&s.state==='live'),'resume stream');
  await manager.stop(RECORDING_ID);
  if(manager.encoder!==encoder||!manager.targets.has('test-stream'))throw Error('Stopping record stopped stream');
  if((await fs.stat(file)).size<10000)throw Error('Empty recording');
  // Decode both streams using FFmpeg, without trusting the extension.
  execFileSync(exe,['-v','error','-xerror','-i',file,'-map','0:v:0','-map','0:a:0','-f','null','-'],{timeout:20000,windowsHide:true});
  console.log('PASS recording alone, concurrently, independent stopping, shared encoder and playable video/audio MKV');
  await stopProducer();await manager.stop();manager=null;await sink.close();sink=null;
  bench=new BenchmarkSession({getRuntime:async()=>runtime,getAppMetrics:()=>[]});
  bench.begin();await bench.start(profile,2);producer=generate(b=>bench?.chunk(b));
  await until(async()=>{const s=await bench.sample();return s.output.sources.length===2&&s.output.sources.every(x=>x.state==='live')&&s.receivedBytes.every(x=>x>0);},'two benchmark publishers');
  const first=await bench.sample();await delay(5000);const last=await bench.sample();
  if(!last.receivedBytes.every((x,i)=>x>first.receivedBytes[i])||last.restarts)throw Error('Benchmark output stalled');
  console.log('PASS two simulated publishers, real encoder',JSON.stringify({cpu:last.resources.systemCpu,ramBytes:last.resources.systemRamBytes-last.resources.systemFreeBytes,encoder:last.output.encoderMetrics,receivedBytes:last.receivedBytes}));
  await stopProducer();await bench.finish();bench=null;
 }finally{await stopProducer();await manager?.stop();await sink?.close();await bench?.finish();await fs.rm(dir,{recursive:true,force:true}).catch(()=>{});}
})().catch(e=>{console.error(e);process.exitCode=1;});
