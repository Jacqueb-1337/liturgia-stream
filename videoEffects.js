(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.streamVideoEffects=api;})(globalThis,()=>{
'use strict';
const types=Object.freeze({
 brightness:['Brightness','sun',0,200,1,100,'%','brightness'],
 contrast:['Contrast','circle-half-stroke',0,200,1,100,'%','contrast'],
 saturation:['Saturation','palette',0,200,1,100,'%','saturate'],
 hue:['Hue shift','droplet',-180,180,1,0,'deg','hue-rotate'],
 blur:['Soft focus','cloud',0,12,.1,0,'px','blur'],
 grayscale:['Black & white','circle',0,100,1,100,'%','grayscale'],
 sepia:['Warm vintage','image',0,100,1,50,'%','sepia'],
 invert:['Invert colors','adjust',0,100,1,100,'%','invert']
});
function normalizeChain(raw){
 const result=[],seen=new Set();
 for(const f of Array.isArray(raw)?raw:[]){
  if(!f||!Object.hasOwn(types,f.type)||typeof f.id!=='string'||!f.id||f.id.length>100||seen.has(f.id))continue;
  const [, ,min,max,,initial]=types[f.type],n=typeof f.value==='number'&&Number.isFinite(f.value)?f.value:initial;
  seen.add(f.id);result.push({id:f.id,type:f.type,value:Math.max(min,Math.min(max,n)),enabled:f.enabled!==false});
  if(result.length>=64)break;
 }
 return result;
}
function normalizeDevices(raw){
 const result=[],seen=new Set();
 for(const item of Array.isArray(raw)?raw:[]){
  if(!item||typeof item.id!=='string'||!item.id||item.id.length>512||seen.has(item.id))continue;
  seen.add(item.id);const chain=normalizeChain(item.chain);if(chain.length)result.push({id:item.id,chain});
  if(result.length>=24)break;
 }
 return result;
}
function forDevice(devices,id){return devices?.find(x=>x.id===id)?.chain||[];}
function withChain(devices,id,chain){return normalizeDevices([...(devices||[]).filter(x=>x.id!==id),{id,chain}]);}
function remap(devices,ids){return normalizeDevices((devices||[]).map(x=>({...x,id:Object.hasOwn(ids,x.id)?ids[x.id]:x.id})));}
function filter(chain){return (chain||[]).filter(f=>f.enabled&&Object.hasOwn(types,f.type)&&f.value!==(['brightness','contrast','saturation'].includes(f.type)?100:0)).map(f=>{const t=types[f.type];return t[7]+'('+f.value+t[6]+')';}).join(' ')||'none';}
function combine(first,second){return [first,second].filter(x=>x&&x!=='none').join(' ')||'none';}
return {types,normalizeChain,normalizeDevices,forDevice,withChain,remap,filter,combine};
});
