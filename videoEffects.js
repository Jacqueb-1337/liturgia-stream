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
 invert:['Invert colors','adjust',0,100,1,100,'%','invert'],
 whiteBalance:['White balance','temperature-half',-100,100,1,0,'%'],
 sharpen:['Sharpening','crosshairs',0,100,1,25,'%'],
 denoise:['Video noise reduction','filter',0,100,1,30,'%'],
 gamma:['Gamma correction','sun',0.2,3,.05,1,''],
 curves:['Color curves','chart-line',0,100,1,50,'%'],
 chroma:['Chroma key','eye-dropper',0,100,1,25,'%'],
 lut:['LUT / color grade','palette',0,100,1,100,'%'],
 lens:['Lens correction','bullseye',-100,100,1,0,'%'],
 transform:['Flip and rotation','rotate',-180,180,90,0,'°'],
 stabilize:['Digital stabilization','video',0,100,1,50,'%'],
 delay:['Video delay','clock',0,1000,10,100,' ms'],
 exposure:['Automatic exposure','sun',0,100,1,50,'%'],
 highlights:['Highlight compression','lightbulb',0,100,1,30,'%'],
 vignette:['Vignette','circle',0,100,1,25,'%']
});
function normalizeChain(raw){
 const result=[],seen=new Set();
 for(const f of Array.isArray(raw)?raw:[]){
  if(!f||!Object.hasOwn(types,f.type)||typeof f.id!=='string'||!f.id||f.id.length>100||seen.has(f.id))continue;
  const [, ,min,max,,initial]=types[f.type],n=typeof f.value==='number'&&Number.isFinite(f.value)?f.value:initial;
  seen.add(f.id);const item={id:f.id,type:f.type,value:Math.max(min,Math.min(max,n)),enabled:f.enabled!==false};
  const bounded=(v,lo,hi,def)=>typeof v==='number'&&Number.isFinite(v)?Math.max(lo,Math.min(hi,v)):def;
  if(f.type==='whiteBalance')item.tint=bounded(f.tint,-100,100,0);
  if(f.type==='curves')for(const k of ['red','green','blue'])item[k]=bounded(f[k],0,100,50);
  if(f.type==='chroma'){item.color=typeof f.color==='string'&&/^#[0-9a-f]{6}$/i.test(f.color)?f.color:'#00ff00';item.softness=bounded(f.softness,1,100,15);item.spill=bounded(f.spill,0,100,50);}
  if(f.type==='transform'){item.flipX=f.flipX===true;item.flipY=f.flipY===true;}
  if(f.type==='exposure')item.target=bounded(f.target,10,80,45);
  if(f.type==='lut'&&validLut(f.lut)){item.lut=f.lut;item.label=String(f.label||'Imported LUT').slice(0,100);}
  result.push(item);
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
function filter(chain){return (chain||[]).filter(f=>f.enabled&&Object.hasOwn(types,f.type)&&types[f.type][7]&&f.value!==(['brightness','contrast','saturation'].includes(f.type)?100:0)).map(f=>{const t=types[f.type];return t[7]+'('+f.value+t[6]+')';}).join(' ')||'none';}
function combine(first,second){return [first,second].filter(x=>x&&x!=='none').join(' ')||'none';}
function validLut(lut){return !!lut&&Number.isInteger(lut.size)&&lut.size>=2&&lut.size<=33&&typeof lut.data==='string'&&lut.data.length===4*Math.ceil(lut.size**3*3/3)&&/^[A-Za-z0-9+/]*={0,2}$/.test(lut.data)&&Array.isArray(lut.min)&&Array.isArray(lut.max)&&lut.min.length===3&&lut.max.length===3&&lut.min.every((v,i)=>Number.isFinite(v)&&Number.isFinite(lut.max[i])&&lut.max[i]>v);}
function parseCube(text){
 if(typeof text!=='string'||text.length>8*1024*1024)throw Error('LUT file too large');
 let size=0,min=[0,0,0],max=[1,1,1],data=[];
 for(const line of text.split(/\r?\n/)){const s=line.split('#')[0].trim();if(!s||s.startsWith('TITLE'))continue;const [k,...v]=s.split(/\s+/);
 if(k==='LUT_3D_SIZE'){size=Number(v[0]);if(!Number.isInteger(size)||size<2||size>33)throw Error('Use a 3D .cube LUT of size 2–33');continue;}
 if(k==='DOMAIN_MIN'||k==='DOMAIN_MAX'){if(v.length!==3||v.some(x=>!Number.isFinite(Number(x))))throw Error('Invalid LUT domain');if(k==='DOMAIN_MIN')min=v.map(Number);else max=v.map(Number);continue;}
 const rgb=[k,...v].map(Number);if(rgb.length!==3||rgb.some(x=>!Number.isFinite(x)))throw Error('Unsupported or malformed LUT');data.push(...rgb.map(x=>Math.round(Math.max(0,Math.min(1,x))*255)));if(data.length>33**3*3)throw Error('LUT too large');
 }
 if(!size||data.length!==size**3*3||max.some((v,i)=>v<=min[i]))throw Error('Invalid LUT dimensions or domain');
 let bytes='';for(let i=0;i<data.length;i+=4096)bytes+=String.fromCharCode(...data.slice(i,i+4096));return {size,min,max,data:btoa(bytes)};
}
function advanced(chain){return (chain||[]).some(f=>f.enabled&&types[f.type]&&!types[f.type][7]&&(f.type!=='lut'||f.lut));}
return {types,normalizeChain,normalizeDevices,forDevice,withChain,remap,filter,combine,advanced,parseCube,validLut};
});
