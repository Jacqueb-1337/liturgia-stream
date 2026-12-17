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
 transform:['Flip and rotation','rotate',-180,180,1,0,'°'],
 perspective:['3D perspective','cube',0,100,1,45,'%'],
 crop:['Crop / framing','crop',0,100,1,100,'%'],
 pan:['Pan / tilt','arrows-up-down-left-right',0,100,1,0,'%'],
 hardwareZoom:['Hardware zoom (USB)','magnifying-glass-plus',0,100,1,0,'%'],
 usbResolution:['USB capture resolution','video',0,0,1,0,''],
 zoom:['Digital zoom','magnifying-glass-plus',100,500,1,100,'%'],
 position:['Position and scale','up-right-and-down-left-from-center',10,300,1,100,'%'],
 aspect:['Aspect ratio','expand',0,1,1,0,''],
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
  if(f.type==='usbResolution'){const w=Math.round(Number(f.width)),h=Math.round(Number(f.height));if(Number.isFinite(w)&&Number.isFinite(h)&&w>=16&&w<=8192&&h>=16&&h<=8192){item.width=w;item.height=h;}else{item.width=0;item.height=0;}item.label=String(f.label||'').slice(0,100);}
  if(f.type==='curves')for(const k of ['red','green','blue'])item[k]=bounded(f[k],0,100,50);
  if(f.type==='chroma'){item.color=typeof f.color==='string'&&/^#[0-9a-f]{6}$/i.test(f.color)?f.color:'#00ff00';item.softness=bounded(f.softness,1,100,15);item.spill=bounded(f.spill,0,100,50);}
  if(f.type==='transform'){item.flipX=f.flipX===true;item.flipY=f.flipY===true;}
  if(f.type==='perspective'){item.rx=bounded(f.rx,-80,80,0);item.ry=bounded(f.ry,-80,80,0);item.rz=bounded(f.rz,-180,180,0);item.scale=bounded(f.scale,25,150,100);item.x=bounded(f.x,-100,100,0);item.y=bounded(f.y,-100,100,0);}
  if(f.type==='crop'){
   item.width=bounded(f.width,5,100,100);item.height=bounded(f.height,5,100,100);
   item.mode=['fit','fill','mask','stretch'].includes(f.mode)?f.mode:'fit';
  }
  if(['pan','zoom','position'].includes(f.type)){item.x=bounded(f.x,-100,100,0);item.y=bounded(f.y,-100,100,0);}
  if(f.type==='pan'&&typeof f.cropId==='string'&&f.cropId.length<=100)item.cropId=f.cropId;
  if(f.type==='position')item.scaleY=bounded(f.scaleY,10,300,item.value);
  if(f.type==='aspect'){item.ratio=['original','16:9','4:3','1:1','9:16','21:9'].includes(f.ratio)?f.ratio:'original';item.mode=f.mode==='fit'?'fit':'fill';}
  if(f.type==='exposure')item.target=bounded(f.target,10,80,45);
  if(f.type==='lut'&&validLut(f.lut)){item.lut=f.lut;item.label=String(f.label||'Imported LUT').slice(0,100);}
  result.push(item);
  if(result.length>=64)break;
 }
 // A linked pan is kept immediately after its crop. Dragging a crop moves its pair.
 const crops=new Set(result.filter(f=>f.type==='crop').map(f=>f.id)),links=new Map();
 for(const f of result){if(f.type==='pan'&&f.cropId){if(crops.has(f.cropId)&&!links.has(f.cropId))links.set(f.cropId,f);else delete f.cropId;}}
 return result.filter(f=>!f.cropId).flatMap(f=>links.has(f.id)?[f,links.get(f.id)]:[f]);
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
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
function active(f){
 if(!f.enabled||!Object.hasOwn(types,f.type))return false;
 switch(f.type){
 case 'hardwareZoom':return false;
 case 'usbResolution':return false;
 case 'crop':return f.width!==100||f.height!==100;
 case 'pan':return !f.cropId&&!!(f.x||f.y);
 case 'zoom':return f.value!==100;
 case 'position':return f.value!==100||f.scaleY!==100||!!(f.x||f.y);
 case 'aspect':return f.ratio!=='original';
 case 'transform':return !!(f.value||f.flipX||f.flipY);
 case 'perspective':return !!(f.rx||f.ry||f.rz||f.x||f.y||f.scale!==100);
 case 'lut':return !!f.lut&&f.value!==0;
 default:return true;
 }
}
function advanced(chain){return (chain||[]).some(f=>active(f)&&!types[f.type][7]);}
// Project a plane with Rz * Ry * Rx into normalized output coordinates.
function perspectiveMatrix(f,aspect=1){
 aspect=Math.max(.01,aspect);const rad=Math.PI/180;
 const rx=(f.rx||0)*rad,ry=(f.ry||0)*rad,rz=(f.rz||0)*rad;
 const cx=Math.cos(rx),sx=Math.sin(rx),cy=Math.cos(ry),sy=Math.sin(ry),cz=Math.cos(rz),sz=Math.sin(rz);
 const r00=cz*cy,r01=cz*sy*sx-sz*cx,r10=sz*cy,r11=sz*sy*sx+cz*cx,r20=-sy,r21=cy*sx;
 const depth=Math.max(1,aspect)*(.8+(100-(f.value??45))/35),g=r20*aspect/depth,h=r21/depth,s=(f.scale??100)/100,x=(f.x||0)/100,y=(f.y||0)/100;
 return [s*r00+x*g,s*r01/aspect+x*h,x,s*r10*aspect+y*g,s*r11+y*h,y,g,h,1];
}
function invertMatrix(m){const [a,b,c,d,e,f,g,h,i]=m,A=e*i-f*h,B=c*h-b*i,C=b*f-c*e,D=f*g-d*i,E=a*i-c*g,F=c*d-a*f,G=d*h-e*g,H=b*g-a*h,I=a*e-b*d,det=a*A+b*D+c*G;if(Math.abs(det)<1e-9)throw Error('Perspective plane is edge-on');return [A,B,C,D,E,F,G,H,I].map(x=>x/det);}
function projectPoint(m,x,y){const z=m[6]*x+m[7]*y+m[8];return [(m[0]*x+m[1]*y+m[2])/z,(m[3]*x+m[4]*y+m[5])/z];}
function cropBox(crop,pan){
 const w=clamp(crop.width/100,.05,1),h=clamp(crop.height/100,.05,1),x=pan?.enabled?pan.x/100:0,y=pan?.enabled?pan.y/100:0;
 return {x:(1-w)*(1+x)/2,y:(1-h)*(1+y)/2,w,h};
}
function boxSettings(box){
 const w=clamp(box.w,.05,1),h=clamp(box.h,.05,1),x=clamp(box.x,0,1-w),y=clamp(box.y,0,1-h);
 return {width:w*100,height:h*100,x:1-w>1e-7?clamp((2*x/(1-w)-1)*100,-100,100):0,y:1-h>1e-7?clamp((2*y/(1-h)-1)*100,-100,100):0};
}
function resizeBox(box,handle,dx,dy){
 let l=box.x,r=box.x+box.w,t=box.y,b=box.y+box.h;
 if(handle==='move')return {x:clamp(l+dx,0,1-box.w),y:clamp(t+dy,0,1-box.h),w:box.w,h:box.h};
 if(handle.includes('w'))l=clamp(l+dx,0,r-.05);
 if(handle.includes('e'))r=clamp(r+dx,l+.05,1);
 if(handle.includes('n'))t=clamp(t+dy,0,b-.05);
 if(handle.includes('s'))b=clamp(b+dy,t+.05,1);
 return {x:l,y:t,w:r-l,h:b-t};
}
function mapRect(sw,sh,x,y,w,h,mode='fit'){
 const src={x:0,y:0,w:sw,h:sh},dst={x,y,w,h};
 if(mode==='fill'){const k=Math.max(w/sw,h/sh);src.w=w/k;src.h=h/k;src.x=(sw-src.w)/2;src.y=(sh-src.h)/2;}
 else if(mode==='fit'){const k=Math.min(w/sw,h/sh);dst.w=sw*k;dst.h=sh*k;dst.x=x+(w-dst.w)/2;dst.y=y+(h-dst.h)/2;}
 return {src,dst};
}
function framing(f,sw,sh,w,h,pan){
 if(f.type==='crop'){
  const b=cropBox(f,pan),x=sw*b.x,y=sh*b.y,cw=sw*b.w,ch=sh*b.h;
  if(f.mode==='mask')return {src:{x,y,w:cw,h:ch},dst:{x:b.x*w,y:b.y*h,w:b.w*w,h:b.h*h}};
  const r=mapRect(cw,ch,0,0,w,h,f.mode);r.src.x+=x;r.src.y+=y;return r;
 }
 if(f.type==='zoom'){
  const cw=sw*100/f.value,ch=sh*100/f.value;
  return {src:{x:(sw-cw)*(f.x+100)/200,y:(sh-ch)*(f.y+100)/200,w:cw,h:ch},dst:{x:0,y:0,w,h}};
 }
 if(f.type==='pan'||f.type==='position'){
  const dw=f.type==='pan'?w:w*f.value/100,dh=f.type==='pan'?h:h*f.scaleY/100;
  return {src:{x:0,y:0,w:sw,h:sh},dst:{x:(w-dw)/2+w*f.x/100,y:(h-dh)/2+h*f.y/100,w:dw,h:dh}};
 }
 if(f.type==='aspect'){
  const [rw,rh]=f.ratio.split(':').map(Number);const ratio=rw/rh;if(!Number.isFinite(ratio)||ratio<=0)return mapRect(sw,sh,0,0,w,h,'stretch');
  const vw=Math.min(w,h*ratio),vh=vw/ratio;
  return mapRect(sw,sh,(w-vw)/2,(h-vh)/2,vw,vh,f.mode);
 }
 return mapRect(sw,sh,0,0,w,h,'stretch');
}
return {types,normalizeChain,normalizeDevices,forDevice,withChain,remap,filter,combine,advanced,active,perspectiveMatrix,invertMatrix,projectPoint,cropBox,boxSettings,resizeBox,framing,parseCube,validLut};
});
