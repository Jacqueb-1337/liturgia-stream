(() => {
'use strict';
const api=window.liturgiaStream,plan=window.streamBenchmarkPlan,$=id=>document.getElementById(id);
const dialog=$('benchmark-dialog'),start=$('benchmark-start'),cancel=$('benchmark-cancel'),apply=$('benchmark-apply'),message=$('benchmark-status'),report=$('benchmark-results'),progress=$('benchmark-progress');
let running=false,cancelled=false,recommended=null,stageAnimation=null,validationResult=null,detailCount=0,totalDropped=0;
const delay=ms=>new Promise(r=>setTimeout(r,ms)),check=()=>{if(cancelled)throw Error('Benchmark cancelled.');};
function log(text){const item=document.createElement('p');item.textContent=text;report.append(item);$('benchmark-detail-count').textContent=String(++detailCount);if($('benchmark-details').open)report.scrollTop=report.scrollHeight;}
const fmt=(n,places=1)=>Number.isFinite(n)?n.toFixed(places):'Unavailable';
function encoderLabel(id){return ({browser_h264:'Browser H.264/AAC',h264_nvenc:'NVIDIA NVENC',h264_amf:'AMD AMF',h264_qsv:'Intel Quick Sync',libx264:'Software (x264)'})[id]||id;}
function describe(p){return p.width+' × '+p.height+' · '+p.fps+' FPS · '+p.videoBitrateKbps+' kbps · '+encoderLabel(p.encoderPreference);}
function setProgress(value){progress.value=value;$('benchmark-percent').textContent=Math.round(value)+'%';}
function setStage(stage){stageAnimation?.cancel();stageAnimation=null;const names={setup:'setup',running:'running',summary:'summary'};dialog.dataset.stage=stage;for(const key of Object.keys(names))$('benchmark-'+key).hidden=key!==stage;$('benchmark-stage-label').textContent=({setup:1,running:2,summary:3})[stage]+' / 3';$('benchmark-details').hidden=stage==='setup';$('benchmark-details').open=false;start.hidden=stage==='running';start.textContent=stage==='summary'?'Run again':'Run benchmark';$('benchmark-footer-note').textContent=stage==='running'?'Testing locally.':'Your settings won’t change until applied.';const view=$('benchmark-'+stage);dialog.querySelector('.benchmark-body').scrollTop=0;if(!matchMedia('(prefers-reduced-motion: reduce)').matches&&window.anime?.animate){window.streamMotion?.resumeVisibleMotion();stageAnimation=window.anime.animate(view,{opacity:[0,1],translateY:[6,0],duration:180,ease:'out(3)'});}if(stage==='running')cancel.focus({preventScroll:true});else if(stage==='summary')(!apply.hidden?apply:start).focus({preventScroll:true});}
function prepareRun(){detailCount=0;totalDropped=0;validationResult=null;report.replaceChildren();$('benchmark-detail-count').textContent='0';for(const id of ['cpu','ram','fps','drops'])$('benchmark-live-'+id).textContent='—';$('benchmark-run-title').textContent='Preparing test';$('benchmark-profile').textContent='Checking your computer';message.textContent='';setProgress(0);setStage('running');}
function showSummary(){const ok=!!recommended;$('benchmark-result-icon').dataset.success=String(ok);$('benchmark-result-icon').querySelector('i').className='fa-solid '+(ok?'fa-check':'fa-circle-exclamation');$('benchmark-result-title').textContent=ok?'Recommended settings':cancelled?'Benchmark cancelled':'No stable profile';$('benchmark-result-subtitle').textContent=ok?'Validated against your preferences.':'Your current settings are unchanged.';$('benchmark-recommendation').hidden=!ok;if(ok){const p=recommended,m=validationResult;$('benchmark-result-resolution').textContent=p.width+' × '+p.height;$('benchmark-result-encoder').textContent=encoderLabel(p.encoderPreference);$('benchmark-result-fps').textContent=p.fps+' FPS';$('benchmark-result-bitrate').textContent=(p.videoBitrateKbps/1000).toFixed(1)+' Mbps';$('benchmark-result-cpu').textContent=fmt(m.cpu,0)+'%';$('benchmark-result-ram').textContent=fmt(m.appRam,0)+' MiB';}apply.hidden=!ok;setStage('summary');}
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
  const direct=profile.encoderPreference==='browser_h264';
  const mimeType=direct?'video/mp4;codecs=avc1.420028,mp4a.40.2':MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')?'video/webm;codecs=vp8,opus':'video/webm';
  recorder=new MediaRecorder(stream,{mimeType,videoBitsPerSecond:direct?profile.videoBitrateKbps*1000:Math.max(2500000,profile.videoBitrateKbps*1000),audioBitsPerSecond:128000,...(direct?{videoKeyFrameIntervalDuration:1000}:{})});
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
   totalDropped+=sample.dropped;$('benchmark-live-cpu').textContent=fmt(sample.cpu,0)+'%';$('benchmark-live-ram').textContent=fmt(sample.ramFraction*100,0)+'%';$('benchmark-live-fps').textContent=fmt(sample.renderFps);$('benchmark-live-drops').textContent=String(totalDropped);
  }
  return samples;
 }finally{
  clearInterval(timer);if(recorder&&recorder.state!=='inactive'){recorder.ondataavailable=null;recorder.stop();}
  video?.getTracks().forEach(t=>t.stop());dest?.stream.getTracks().forEach(t=>t.stop());try{silent?.stop();}catch{}
  await api.benchmarkStopTrial().catch(()=>{});await queue.catch(()=>{});
  if(context&&outputAudioContext===context){cleanupMixer();outputAudioContext=null;}if(context&&context.state!=='closed')await context.close().catch(()=>{});
 }
}
function show(){if(running||outputActive){destinationStatus.textContent='Stop all outputs before benchmarking.';return;}recommended=null;apply.hidden=true;report.replaceChildren();setProgress(0);message.textContent='';setStage('setup');window.streamMotion.openDialog(dialog);}
$('open-benchmark').onclick=show;
cancel.onclick=()=>{if(running){cancelled=true;cancel.disabled=true;message.textContent='Stopping benchmark…';void api.benchmarkFinish().catch(()=>{});}else window.streamMotion.closeDialog(dialog);};
document.addEventListener('cancel',e=>{if(e.target===dialog&&running){e.preventDefault();e.stopImmediatePropagation();cancel.click();}},true);
start.onclick=async()=>{
 if(running||outputActive)return;if(dialog.dataset.stage==='summary'){recommended=null;apply.hidden=true;message.textContent='';setStage('setup');return;}running=true;cancelled=false;recommended=null;apply.hidden=true;start.disabled=true;cancel.disabled=false;cancel.textContent='Cancel';window.__liturgiaBenchmarkRunning=true;prepareRun();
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
   $('benchmark-run-title').textContent='Measuring upload speed';$('benchmark-profile').textContent='Connecting to Liturgia WebEU';const measured=await api.benchmarkUpload();check();
   if(measured.available){uploadMbps=measured.mbps;log('Measured WebEU upload: '+fmt(uploadMbps,2)+' Mbps.');}
   else log('Upload measurement unavailable: '+measured.error+'. Using '+(uploadMbps?'entered bandwidth':'connection-quality estimate')+'.');
  }
  const networkBudget=plan.budget({uploadMbps,network:prefs.network,feeds});log(feeds+' independent publisher(s) · '+(uploadMbps?'Measured or entered':'Estimated')+' bandwidth budget '+networkBudget.videoKbps+' kbps per feed.');
  const encoders=(runtime.gpuOptions||[]).map(e=>e.id);if(MediaRecorder.isTypeSupported('video/mp4;codecs=avc1.420028,mp4a.40.2'))encoders.unshift('browser_h264');
  const profiles=plan.candidates({output:config.output,encoders,networkBudget,...prefs});
  if(!profiles.length)throw Error('No available encoder or insufficient bandwidth for the minimum quality.');
  const passes=[];
  for(let i=0;i<profiles.length;i++){
   check();const profile=profiles[i];$('benchmark-run-title').textContent='Testing profile '+(i+1)+' of '+profiles.length;$('benchmark-profile').textContent=describe(profile);totalDropped=0;setProgress(i/(profiles.length+1)*100);
   try{const samples=await trial(profile,feeds,7,scene);check();const result=plan.evaluate(samples,profile,prefs);log(describe(profile)+' · '+(result.stable?'PASS':'Not stable: '+result.reasons.join(', '))+' · CPU '+fmt(result.cpu,0)+'% · RAM '+fmt(result.appRam,0)+' MiB · '+fmt(result.encoded)+' encoded FPS · '+result.drops+' discarded');if(result.stable)passes.push({profile,result});}catch(e){check();log(describe(profile)+' · '+e.message);}
  }
  passes.sort((a,b)=>b.result.score-a.result.score);
  for(const p of passes){check();$('benchmark-run-title').textContent='Validating best profile';$('benchmark-profile').textContent=describe(p.profile);totalDropped=0;setProgress(95);try{const result=plan.evaluate(await trial(p.profile,feeds,25,scene),p.profile,prefs);check();if(result.stable){recommended=p.profile;validationResult=result;log('Validated: '+describe(p.profile)+' · CPU '+fmt(result.cpu,0)+'% · RAM '+fmt(result.appRam,0)+' MiB · '+result.drops+' discarded.');break;}log('Validation failed: '+result.reasons.join(', '));}catch(e){check();log('Validation failed: '+e.message);}}
  setProgress(100);message.textContent=recommended?'Optimized settings validated. Apply to save for your next stream.':'No stable profile met your preferences. Existing settings unchanged.';
  apply.hidden=!recommended;
 }catch(e){message.textContent=cancelled?'Benchmark cancelled. Existing settings unchanged.':e.message;}
 finally{window.__liturgiaBenchmarkRunning=false;if(began)await api.benchmarkFinish().catch(()=>{});running=false;start.disabled=false;cancel.disabled=false;cancel.textContent='Close';showSummary();}
};
apply.onclick=async()=>{if(running||!recommended||outputActive)return;apply.disabled=true;try{const saved=await api.saveQuality(recommended);syncFormatFields(saved);$('output-preset').value=Object.entries(presetOutput).find(([,p])=>p.width===saved.width&&p.height===saved.height&&p.fps===saved.fps)?.[0]||'custom';$('video-bitrate').value=saved.videoBitrateKbps;$('audio-bitrate').value=saved.audioBitrateKbps;$('encoder-gpu').value=saved.encoderPreference;setCanvasFormat(saved);renderScenes();await persistScenes();message.textContent='Optimized quality saved.';apply.hidden=true;}catch(e){message.textContent=e.message;}finally{apply.disabled=false;}};
dialog.addEventListener('close',()=>{stageAnimation?.cancel();stageAnimation=null;});
window.addEventListener('pagehide',()=>{stageAnimation?.cancel();if(running){cancelled=true;void api.benchmarkFinish().catch(()=>{});}});
})();