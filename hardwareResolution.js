(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.hardwareResolution=api;})(globalThis,()=>{
'use strict';
const COMMON=[[3840,2160,'4K'],[2592,1944,'2592 × 1944'],[2560,1440,'1440p'],[1920,1080,'1080p'],[1280,720,'720p'],[960,540,'540p'],[800,600,'SVGA'],[640,480,'480p'],[320,240,'240p']];
const key=(w,h)=>w+'x'+h;
function presets(track){
 const caps=track?.getCapabilities?.()||{};
 const w=caps.width,h=caps.height;
 if(!w||!h||!Number.isFinite(w.min)||!Number.isFinite(w.max)||!Number.isFinite(h.min)||!Number.isFinite(h.max)||w.max<=w.min||h.max<=h.min)return [];
 const minW=Math.min(w.min,w.max),maxW=Math.max(w.min,w.max),minH=Math.min(h.min,h.max),maxH=Math.max(h.min,h.max);
 const seen=new Set(),out=[];
 const add=(width,height,label)=>{if(width<minW||width>maxW||height<minH||height>maxH)return;const k=key(width,height);if(seen.has(k))return;seen.add(k);out.push({width,height,label});};
 for(const [width,height,label] of COMMON)add(width,height,label);
 const settings=track.getSettings?.()||{};
 if(Number.isFinite(settings.width)&&Number.isFinite(settings.height))add(Math.round(settings.width),Math.round(settings.height),'Current');
 // If the driver only reports a range, offer its maximum as a best-effort mode too.
 if(out.length<2){const mw=Math.round(maxW/2)*2,mh=Math.round(maxH/2)*2;if(mw>0&&mh>0)add(mw,mh,'Maximum');}
 out.sort((a,b)=>b.width*b.height-a.width*a.height);
 return out;
}
function current(track){
 const s=track?.getSettings?.()||{};
 return Number.isFinite(s.width)&&Number.isFinite(s.height)&&s.width>0&&s.height>0?{width:Math.round(s.width),height:Math.round(s.height)}:null;
}
function label(width,height){
 if(!Number.isFinite(width)||!Number.isFinite(height))return 'Auto';
 const found=COMMON.find(([w,h])=>w===width&&h===height);
 return width+' × '+height+(found?' ('+found[2]+')':'');
}
async function apply(track,width,height){
 if(!track?.applyConstraints||!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0)return false;
 await track.applyConstraints({width:{ideal:width},height:{ideal:height}});
 return true;
}
return {presets,current,label,apply,COMMON};
});
