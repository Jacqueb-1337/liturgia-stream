(function(root,factory){
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;else root.streamWirelessAudioSlots=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const prefix='wireless-audio:';
 const isAudio=id=>typeof id==='string'&&id.startsWith(prefix+'wireless:');
 const audioId=id=>prefix+id;
 const cameraId=id=>id.slice(prefix.length);
 const label=slot=>'Camera '+slot.number+' · '+slot.name+' microphone';
 function reconcile(inputs,slots){
  const expected=new Map((slots||[]).map(slot=>[audioId(slot.id),slot]));
  const seen=new Set(),result=[];let localCount=0;
  for(const input of inputs||[]){
   if(!input?.id||seen.has(input.id))continue;
   if(isAudio(input.id)){const slot=expected.get(input.id);if(!slot)continue;input.label=label(slot);expected.delete(input.id);}
   else {if(localCount>=12)continue;localCount++;}
   seen.add(input.id);result.push(input);
  }
  for(const [id,slot] of expected)result.push({id,label:label(slot),gain:1,muted:true});
  return result;
 }
 return {isAudio,audioId,cameraId,label,reconcile};
});
