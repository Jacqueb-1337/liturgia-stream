(() => {
'use strict';
const api=window.liturgiaStream,plan=window.streamBenchmarkPlan,$=id=>document.getElementById(id);
const dialog=$('benchmark-dialog'),start=$('benchmark-start'),cancel=$('benchmark-cancel'),apply=$('benchmark-apply'),message=$('benchmark-status'),report=$('benchmark-results'),progress=$('benchmark-progress');
let running=false,cancelled=false,recommended=null;
const delay=ms=>new Promise(r=>setTimeout(r,ms)),check=()=>{if(cancelled)throw Error('Benchmark cancelled.');};
function log(text){const item=document.createElement('p');item.textContent=text;report.append(item);report.scrollTop=report.scrollHeight;}
const fmt=(n,places=1)=>Number.isFinite(n)?n.toFixed(places):'Unavailable';
function describe(p){return p.width+' × '+p.height+' · '+p.fps+' FPS · '+p.videoBitrateKbps+' kbps · '+p.encoderPreference;}
async function trial(profile,feeds,seconds,scene){
 let canvas,video,context,dest,silent,recorder,timer,frames=0,queue=Promise.resolve(),queued=0,failed=false,lastTime,lastFrames=0,prior=null;
 try{
  await api.benchmarkStart(profile,feeds);check();
  canvas=document.createElement('canvas');canvas.width=profile.width;canvas.height=profile.height;
  const ctx=canvas.getContext('2d');video=canvas.captureStream(0);const track=video.getVideoTracks()[0];
  releaseOfflineMixer();context=new AudioContext({sampleRate:48000});outputAudioContext=context;await context.resume();check();
  dest=context.createMediaStreamDestination();await connectMixer(dest,{monitor:false});check();
  silent=context.createConstantSource();const gain=context.createGain();gain.gain.value=0;silent.connect(gain).connect(dest);silent.start();
  // Actual selected scene and configured audio effect graph. No real
  // destination credentials are ever accessed by the benchmark session.
  function paint(){const size=logicalSize();ctx.save();ctx.setTransform(canvas.width/size.width,0,0,canvas.height/size.height,0,0);try{paintSceneContent(ctx,scene,size.width,size.height);}finally{ctx.restore();}track.requestFrame?.();frames++;}
  paint();
  const stream=new MediaStream([...video.getVideoTracks(),...dest.stream.getAudioTracks()]);
  const mimeType=MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')?'video/webm;codecs=vp8,opus':'video/webm';
  recorder=new MediaRecorder(stream,{mimeType,videoBitsPerSecond:Math.max(2500000,profile.videoBitrateKbps*1000),audioBitsPerSecond:128000});
  recorder.ondataavailable=e=>{if(!e.data.size||cancelled||failed)return;if(queued>40){failed=true;return;}queued++;queue=queue.then(async()=>{if(!cancelled&&!failed){const bytes=await e.data.arrayBuffer();if(!await api.benchmarkChunk(bytes))failed=true;}}).catch(()=>{failed=true;}).finally(()=>queued--);};
  recorder.onerror=()=>{failed=true;};recorder.start(100);timer=setInterval(()=>{try{paint();}catch{failed=true;}},1000/profile.fps);
  // Allow initial WebM probing and each independent publisher to settle.
  await delay(2500);check();
  const warmupEnd=performance.now()+10000;
  let warm;
  do{check();if(failed)throw Error('Capture or encoder could not keep up.');warm=await api.benchmarkSample();if(warm.restarts)throw Error('Encoder or publisher restarted.');if(warm.output?.encoderMetrics?.frame>0&&warm.output.sources.length===feeds&&warm.output.sources.every(x=>x.state==='live'))break;await delay(700);}while(performance.now()<warmupEnd);
  if(!warm.output?.encoderMetrics||warm.output.sources.length!==feeds||!warm.output.sources.every(x=>x.state==='live'))throw Error('Timed out waiting for simulated publishers.');
  lastTime=performance.now();lastFrames=frames;prior=warm;const samples=[],until=lastTime+seconds*1000;
  while(performance.now()<until||samples.length<3){
   await delay(1800);check();if(failed)throw Error('Capture or encoder could not keep up.');
   const raw=await api.benchmarkSample(),now=performance.now(),elapsed=(now-lastTime)/1000,o=raw.output||{},r=raw.resources,m=o.encoderMetrics||{},p=prior.output?.encoderMetrics||{};
   const processRam=raw.processes.map(x=>x.ramBytes).filter(Number.isFinite),gpu=raw.hardware.gpu.map(x=>x.busiestEnginePct).filter(Number.isFinite);
   const sample={cpu:r.systemCpu,ramFraction:1-r.systemFreeBytes/r.systemRamBytes,appRamMiB:r.appWorkingSetKiB/1024+processRam.reduce((a,b)=>a+b,0)/1048576,gpu:gpu.length?Math.max(...gpu):null,renderFps:(frames-lastFrames)/elapsed,encoderFps:Number.isFinite(m.frame)&&Number.isFinite(p.frame)?(m.frame-p.frame)/elapsed:null,dropped:Math.max(0,(m.drop_frames||0)-(p.drop_frames||0)),duplicated:Math.max(0,(m.dup_frames||0)-(p.dup_frames||0)),queueBytes:Math.max(o.encoderQueueBytes||0,...(o.sources||[]).map(x=>x.queueBytes||0)),publishersHealthy:o.sources?.length===feeds&&o.sources.every((x,i)=>x.state==='live'&&raw.receivedBytes[i]>prior.receivedBytes[i]),restarted:raw.restarts>0};
   samples.push(sample);prior=raw;lastFrames=frames;lastTime=now;
   message.textContent=describe(profile)+' | '+fmt(sample.renderFps)+' render FPS | '+fmt(sample.cpu,0)+'% CPU | '+fmt(sample.ramFraction*100,0)+'% RAM';
  }
  return samples;
 }finally{
  clearInterval(timer);if(recorder&&recorder.state!=='inactive'){recorder.ondataavailable=null;recorder.stop();}
  video?.getTracks().forEach(t=>t.stop());dest?.stream.getTracks().forEach(t=>t.stop());try{silent?.stop();}catch{}
  await api.benchmarkStopTrial().catch(()=>{});await queue.catch(()=>{});
  if(context&&outputAudioContext===context){cleanupMixer();outputAudioContext=null;}if(context&&context.state!=='closed')await context.close().catch(()=>{});
 }
}
function show(){if(running||outputActive){destinationStatus.textContent='Stop all outputs before benchmarking.';return;}recommended=null;apply.hidden=true;report.replaceChildren();progress.value=0;message.textContent='Ready. Tests your configured program locally; never broadcasts it.';window.streamMotion.openDialog(dialog);}
$('open-benchmark').onclick=show;
cancel.onclick=()=>{if(running){cancelled=true;cancel.disabled=true;message.textContent='Stopping benchmark…';void api.benchmarkFinish().catch(()=>{});}else window.streamMotion.closeDialog(dialog);};
document.addEventListener('cancel',e=>{if(e.target===dialog&&running){e.preventDefault();e.stopImmediatePropagation();cancel.click();}},true);
start.onclick=async()=>{
 if(running||outputActive)return;running=true;cancelled=false;recommended=null;apply.hidden=true;start.disabled=true;cancel.disabled=false;cancel.textContent='Cancel';report.replaceChildren();progress.value=0;
 let began=false;
 try{
  await api.benchmarkBegin();began=true;check();
  const config=await api.getConfig(),runtime=await api.getEncoderInfo(),scene=structuredClone(confirmedScene());
  if(!scene)throw Error('Choose a program scene before testing.');
  if(sceneHasSource(scene,'camera'))await syncSceneCameras(scene,true);check();
  const prefs={cpu:$('benchmark-cpu').value,ram:$('benchmark-ram').value,network:$('benchmark-network').value,quality:$('benchmark-quality').value};
  const feeds=$('benchmark-multi').checked?Math.max(1,config.destinations.filter(x=>x.keySaved).length):1;
  if(feeds>8)throw Error('Benchmark supports up to eight independent outgoing feeds.');
  let uploadMbps=Number($('benchmark-mbps').value)||null;
  if($('benchmark-upload').checked){
   message.textContent='Measuring real upload speed to Liturgia WebEU…';const measured=await api.benchmarkUpload();check();
   if(measured.available){uploadMbps=measured.mbps;log('Measured WebEU upload: '+fmt(uploadMbps,2)+' Mbps.');}
   else log('Upload measurement unavailable: '+measured.error+'. Using '+(uploadMbps?'entered bandwidth':'connection-quality estimate')+'.');
  }
  const networkBudget=plan.budget({uploadMbps,network:prefs.network,feeds});log(feeds+' independent publisher(s) · '+(uploadMbps?'Measured or entered':'Estimated')+' bandwidth budget '+networkBudget.videoKbps+' kbps per feed.');
  const profiles=plan.candidates({output:config.output,encoders:(runtime.gpuOptions||[]).map(e=>e.id),networkBudget,...prefs});
  if(!profiles.length)throw Error('No available encoder or insufficient bandwidth for the minimum quality.');
  const passes=[];
  for(let i=0;i<profiles.length;i++){
   check();const profile=profiles[i];message.textContent='Testing '+describe(profile);progress.value=i/(profiles.length+1)*100;
   try{const samples=await trial(profile,feeds,7,scene);check();const result=plan.evaluate(samples,profile,prefs);log(describe(profile)+' · '+(result.stable?'PASS':'Not stable: '+result.reasons.join(', '))+' · CPU '+fmt(result.cpu,0)+'% · RAM '+fmt(result.appRam,0)+' MiB · '+fmt(result.encoded)+' encoded FPS · '+result.drops+' discarded');if(result.stable)passes.push({profile,result});}catch(e){check();log(describe(profile)+' · '+e.message);}
  }
  passes.sort((a,b)=>b.result.score-a.result.score);
  for(const p of passes){check();message.textContent='Validating '+describe(p.profile);progress.value=95;try{const result=plan.evaluate(await trial(p.profile,feeds,25,scene),p.profile,prefs);check();if(result.stable){recommended=p.profile;log('Validated: '+describe(p.profile)+' · CPU '+fmt(result.cpu,0)+'% · RAM '+fmt(result.appRam,0)+' MiB · '+result.drops+' discarded.');break;}log('Validation failed: '+result.reasons.join(', '));}catch(e){check();log('Validation failed: '+e.message);}}
  progress.value=100;message.textContent=recommended?'Optimized settings validated. Apply to save for your next stream.':'No stable profile met your preferences. Existing settings unchanged.';
  apply.hidden=!recommended;
 }catch(e){message.textContent=cancelled?'Benchmark cancelled. Existing settings unchanged.':e.message;}
 finally{if(began)await api.benchmarkFinish().catch(()=>{});running=false;start.disabled=false;cancel.disabled=false;cancel.textContent='Close';}
};
apply.onclick=async()=>{if(running||!recommended||outputActive)return;apply.disabled=true;try{const saved=await api.saveQuality(recommended);syncFormatFields(saved);$('output-preset').value=Object.entries(presetOutput).find(([,p])=>p.width===saved.width&&p.height===saved.height&&p.fps===saved.fps)?.[0]||'custom';$('video-bitrate').value=saved.videoBitrateKbps;$('audio-bitrate').value=saved.audioBitrateKbps;$('encoder-gpu').value=saved.encoderPreference;setCanvasFormat(saved);renderScenes();await persistScenes();message.textContent='Optimized quality saved.';apply.hidden=true;}catch(e){message.textContent=e.message;}finally{apply.disabled=false;}};
window.addEventListener('pagehide',()=>{if(running){cancelled=true;void api.benchmarkFinish().catch(()=>{});}});
})();