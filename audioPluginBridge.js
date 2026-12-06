(() => {
const loaded=new WeakMap();
function ensure(context){
 let job=loaded.get(context);if(!job){job=context.audioWorklet.addModule('audioEffectsWorklet.js');loaded.set(context,job);job.catch(()=>loaded.delete(context));}return job;
}
function insert(context,output){
 const input=context.createGain();let gate=null,bridge=null,host=null,key='',wanted=false,disposed=false,epoch=0,gateEpoch=0,status='No plugin',parameters=[],paramKey='',pending=0,misses=0;
 function route(){if(disposed)return;input.disconnect();gate?.disconnect();bridge?.disconnect();let prev=input;if(gate){prev.connect(gate);prev=gate;}if(bridge){prev.connect(bridge);prev=bridge;}prev.connect(output);}
 route();
 function setGate(f){
  const enabled=f.enabled&&f.gate>-80;
  if(enabled===wanted){if(gate){gate.parameters.get('threshold').value=f.gate;gate.parameters.get('release').value=f.gateRelease/1000;}return;}
  wanted=enabled;const g=++gateEpoch;
  if(!enabled){gate?.disconnect();gate=null;route();return;}
  ensure(context).then(()=>{if(disposed||g!==gateEpoch)return;gate=new AudioWorkletNode(context,'liturgia-noise-gate');gate.parameters.get('threshold').value=latest.gate;gate.parameters.get('release').value=latest.gateRelease/1000;route();}).catch(()=>{if(g===gateEpoch){wanted=false;status='AudioWorklet unavailable; gate bypassed';}});
 }
 function clearBridge(){
  if(bridge){bridge.port.onmessage=null;bridge.port.close();bridge.disconnect();bridge=null;}
  if(host){void window.liturgiaStream.stopVst(host).catch(()=>{});host=null;}route();
 }
 let latest={};
 function update(f){
  latest=f;setGate(f);
  const next=f.vstEnabled&&f.vstPath?f.vstPath:'';
  const paramSignature=JSON.stringify(f.vstParams||{});if(next===key){if(host&&paramSignature!==paramKey){paramKey=paramSignature;void window.liturgiaStream.configureVst(host,f.vstParams).catch(()=>{});}return;}key=next;paramKey=paramSignature;parameters=[];const rev=++epoch;clearBridge();
  if(!next){status=f.vstPath?'VST3 bypassed':'No plugin';return;}
  status='Loading VST3...';


  (async()=>{
   let id;
   try{
    await ensure(context);if(disposed||rev!==epoch)return;
    const opened=await window.liturgiaStream.startVst(next,context.sampleRate);id=opened.id;
    if(disposed||rev!==epoch){await window.liturgiaStream.stopVst(id);return;}
    host=id;parameters=opened.parameters;await window.liturgiaStream.configureVst(id,latest.vstParams);if(disposed||rev!==epoch){await window.liturgiaStream.stopVst(id);return;}bridge=new AudioWorkletNode(context,'liturgia-vst-bridge',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[2],channelCount:2,channelCountMode:'explicit'});
    misses=0;pending=0;
    bridge.port.onmessage=async e=>{
     if(disposed||rev!==epoch||pending>=3)return;
     const {seq,data}=e.data;pending++;
     try{
      const wet=await window.liturgiaStream.processVst(id,data);
      if(disposed||rev!==epoch)return;
      if(wet){misses=0;status='VST3 active ('+Math.round(4096000/context.sampleRate)+' ms bridge delay)';bridge.port.postMessage({seq,data:wet},[wet]);}
      else if(++misses>=4){status='VST3 unavailable; dry bypass';bridge.port.onmessage=()=>{};void window.liturgiaStream.stopVst(id).catch(()=>{});}
     }catch{if(rev===epoch)status='VST3 unavailable; dry bypass';}
     finally{if(rev===epoch)pending--;}
    };
    route();status='VST3 ready';
   }catch(error){if(id)void window.liturgiaStream.stopVst(id).catch(()=>{});if(rev===epoch){clearBridge();status='VST3 bypass: '+String(error.message).slice(0,150);}}
  })();
 }
 return {input,update,getStatus:()=>status,getParameters:()=>parameters,dispose(){disposed=true;epoch++;gateEpoch++;clearBridge();input.disconnect();gate?.disconnect();}};
}
window.streamAudioInsert={create:insert};
})();
