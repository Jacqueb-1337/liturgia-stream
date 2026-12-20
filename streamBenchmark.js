'use strict';
const net=require('net'),crypto=require('crypto'),{performance}=require('perf_hooks');
const {MultiOutputManager}=require('./multiOutputManager');
const {createResourceSampler}=require('./diagnostics');
const {createProcessSampler}=require('./processDiagnostics');
const {createHardwareSampler}=require('./hardwareDiagnostics');
const {directEligible}=require('./streamBenchmarkPlan');
const allowed=new Set(['browser_h264','libx264','h264_amf','h264_nvenc','h264_qsv']);
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
function validate(output,feeds){
 if(!output||!allowed.has(output.encoderPreference)||(output.encoderPreference==='browser_h264'&&!directEligible(output))||![output.width,output.height].every(n=>Number.isInteger(n)&&n>=160&&n<=3840&&n%2===0)||!Number.isInteger(output.fps)||output.fps<5||output.fps>60||!Number.isInteger(output.videoBitrateKbps)||output.videoBitrateKbps<1000||output.videoBitrateKbps>20000||!Number.isInteger(feeds)||feeds<1||feeds>8)throw Error('Invalid benchmark profile.');
 return {width:output.width,height:output.height,fps:output.fps,videoBitrateKbps:output.videoBitrateKbps,audioBitrateKbps:128,audioSampleRate:48000,encoderPreference:output.encoderPreference};
}
async function loopbackSink(){
 let bytes=0;const sockets=new Set();
 const server=net.createServer(socket=>{sockets.add(socket);socket.on('data',data=>bytes+=data.length);socket.on('error',()=>{});socket.on('close',()=>sockets.delete(socket));});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 return {url:'tcp://127.0.0.1:'+server.address().port,bytes:()=>bytes,close:()=>new Promise(resolve=>{for(const socket of sockets)socket.destroy();server.close(()=>resolve());})};
}
class BenchmarkSession{
 constructor({getRuntime,getAppMetrics,fetchImpl=fetch}){
  this.getRuntime=getRuntime;this.getAppMetrics=getAppMetrics;this.fetch=fetchImpl;this.active=false;this.trial=null;this.controller=null;
  this.resource=createResourceSampler();this.processes=createProcessSampler();this.hardware=createHardwareSampler();
 }
 begin(){if(this.active)throw Error('Benchmark already running.');this.active=true;this.controller=new AbortController();this.resource(this.getAppMetrics());return true;}
 async upload(){
  if(!this.active)throw Error('Benchmark not active.');
  const signal=this.controller.signal,measurements=[];let bytesSent=0;
  const sizes=[100000,1000000,4000000,8000000,8000000,8000000];
  // Bounded synthetic data only. No source media, keys, or measurement logs.
  // WebEU reports received bytes; a generic HTTP 200 is not proof of upload.
  for(const bytes of sizes){
   if(signal.aborted)throw Error('Benchmark cancelled.');
   const body=crypto.randomBytes(bytes),started=performance.now();
   try{
    const headers={'Content-Type':'application/octet-stream'};
    const res=await this.fetch('https://apiliturgia.jacqueb.me/stream-benchmark/upload.php',{method:'POST',body,headers,redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(12000)])});
    if(!res.ok)throw Error('Upload test HTTP '+res.status+(res.status===401||res.status===403?' (authorization required)':''));
    const result=await res.json();if(result.receivedBytes!==bytes)throw Error('Upload byte count mismatch');const seconds=(performance.now()-started)/1000;bytesSent+=bytes;
    if(bytes>=1000000&&seconds>=.05)measurements.push({mbps:bytes*8/seconds/1e6,seconds,bytes});
    if(seconds>=4&&measurements.length>=3)break;
   }catch(error){
    if(signal.aborted)throw Error('Benchmark cancelled.');
    if(!measurements.length)return {available:false,error:error.message,bytesSent};
    break;
   }
  }
  if(measurements.length<2)return {available:false,error:'Not enough sustained upload samples.',bytesSent};
  const speeds=measurements.map(m=>m.mbps).sort((a,b)=>a-b);
  return {available:true,mbps:speeds[Math.floor((speeds.length-1)*.25)],samples:measurements,bytesSent};
 }
 async start(output,feeds){
  if(!this.active||this.trial)throw Error('Benchmark is not ready for a new trial.');
  const config=validate(output,feeds),trial={manager:new MultiOutputManager(),sinks:[],restarts:0,closing:false};this.trial=trial;
  try{
   const runtime=await this.getRuntime();
   if(this.trial!==trial||!this.active||trial.closing)throw Error('Benchmark cancelled.');
   if(config.encoderPreference!=='browser_h264'&&!runtime.supported?.some(e=>e.id===config.encoderPreference))throw Error('Encoder is unavailable.');
   for(let i=0;i<feeds;i++){
    const sink=await loopbackSink();if(this.trial!==trial||!this.active||trial.closing){await sink.close();throw Error('Benchmark cancelled.');}trial.sinks.push(sink);
   }
   trial.manager.on('status',s=>{if(s.state==='reconnecting')trial.restarts++;});
   await trial.manager.start({runtime,output:config,destinations:trial.sinks.map((sink,i)=>({id:'test-'+i,name:'Simulated publisher '+(i+1),outputUrl:sink.url}))});
   return true;
  }catch(e){if(this.trial===trial)await this.stopTrial();throw e;}
 }
 chunk(data){return this.active&&this.trial&&!this.trial.closing?this.trial.manager.writeChunk(data):false;}
 async sample(){
  if(!this.active)throw Error('Benchmark not active.');
  const trial=this.trial,manager=trial?.manager,metrics=this.getAppMetrics(),resources=this.resource(metrics),entries=manager?.diagnosticProcesses()||[];
  const [processes,hardware]=await Promise.all([this.processes(entries),this.hardware([{label:'Electron',pids:metrics.map(m=>m.pid)},...entries.map(p=>({label:p.label,pids:[p.pid]}))])]);
  const output=manager?.snapshot()||null;
  return {resources,processes,hardware,output,restarts:trial?.restarts||0,receivedBytes:trial?.sinks.map(s=>s.bytes())||[]};
 }
 async stopTrial(){
  const t=this.trial;if(!t)return;if(t.stopping)return t.stopping;t.closing=true;
  t.stopping=(async()=>{
   const children=[t.manager.encoder,...[...t.manager.targets.values()].map(x=>x.child)].filter(Boolean);
   // Wait for actual termination before starting another profile.
   const closed=children.map(child=>new Promise(resolve=>{if(child.exitCode!=null||child.signalCode!=null)return resolve();const timer=setTimeout(resolve,4000);child.once('close',()=>{clearTimeout(timer);resolve();});}));
   await t.manager.stop();await Promise.all(t.sinks.map(s=>s.close()));await Promise.all(closed);
   if(this.trial===t)this.trial=null;
  })();return t.stopping;
 }
 async finish(){this.active=false;this.controller?.abort();await this.stopTrial();return true;}
}
module.exports={BenchmarkSession,validate,loopbackSink};
