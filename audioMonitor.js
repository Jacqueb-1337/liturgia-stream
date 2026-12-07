(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.streamAudioMonitor=api;})(globalThis,()=>{
'use strict';
// Monitoring taps are parallel to the program path. Nothing from this bus
// is connected back into the program mix or the AudioContext default sink.
function selectedTaps(settings,inputs,master,previewId=null){
 // Keep the normal mix intact while editing. Master already includes every input.
 if(settings.masterMonitor||previewId==='master')return master?[master]:[];
 const taps=new Set((settings.audioInputs||[]).filter(i=>i.monitor).map(i=>inputs?.get(i.id)?.meter?.node).filter(Boolean));
 const preview=previewId&&inputs?.get(previewId)?.meter?.node;if(preview)taps.add(preview);
 return [...taps];
}
function create(context,{makeAudio=()=>document.createElement('audio'),append=el=>document.body.append(el),onError=()=>{}}={}){
 const bus=context.createGain(),limit=context.createDynamicsCompressor(),dest=context.createMediaStreamDestination();
 bus.gain.value=1;limit.threshold.value=-6;limit.knee.value=0;limit.ratio.value=20;bus.connect(limit).connect(dest);
 const taps=new Set(),outputs=new Map();let disposed=false,wanted=new Set();
 function setTaps(nodes){
  if(disposed)return;const desired=new Set(nodes);
  for(const node of taps)if(!desired.has(node)){try{node.disconnect(bus);}catch{}taps.delete(node);}
  for(const node of desired)if(!taps.has(node)){node.connect(bus);taps.add(node);}
 }
 function remove(id){const e=outputs.get(id);if(!e)return;outputs.delete(id);e.audio.pause();e.audio.srcObject=null;e.audio.remove();}
 async function setOutputs(ids){
  if(disposed)return;wanted=new Set(taps.size?ids:[]);
  for(const id of outputs.keys())if(!wanted.has(id))remove(id);
  for(const id of wanted){
   if(disposed||!wanted.has(id)||outputs.has(id))continue;
   const audio=makeAudio(),entry={audio};outputs.set(id,entry);audio.hidden=true;audio.autoplay=false;audio.muted=true;append(audio);
   try{
    if(typeof audio.setSinkId!=='function')throw Error('Audio output selection is not available on this system.');
    // Route before attaching the stream or unmuting: never leak to default speakers.
    await audio.setSinkId(id);
    if(disposed||!wanted.has(id)||outputs.get(id)!==entry)continue;
    audio.srcObject=dest.stream;audio.muted=false;await audio.play();
   }catch(e){if(outputs.get(id)===entry){remove(id);onError(id,e.message);}}
  }
 }
 function dispose(){if(disposed)return;setTaps([]);disposed=true;for(const id of outputs.keys())remove(id);bus.disconnect();limit.disconnect();dest.stream.getTracks().forEach(t=>t.stop());}
 return {setTaps,setOutputs,dispose};
}
return {create,selectedTaps};
});