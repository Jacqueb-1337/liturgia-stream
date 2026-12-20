(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.streamBenchmarkPlan=api;})(globalThis,()=>{
'use strict';
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const finite=v=>Number.isFinite(v);
function budget({uploadMbps,network='medium',feeds=1,audio=128}){
 const known=finite(uploadMbps)&&uploadMbps>0,mbps=known?uploadMbps:({low:3,medium:10,high:25}[network]||10);
 const fraction={low:.45,medium:.6,high:.7}[network]||.6;
 return {videoKbps:Math.max(0,Math.floor((mbps*1000*fraction/Math.max(1,feeds)/1.08-audio)/100)*100),measured:known,uploadMbps:mbps};
}
function directEligible(profile){
 return !!profile&&profile.width<=1920&&profile.height<=1920&&profile.width*profile.height<=2073600&&profile.fps<=30&&Number(profile.audioSampleRate||48000)===48000;
}
function candidates({output,encoders,networkBudget,quality='balanced',cpu='balanced',ram='balanced'}){
 const preferred=['browser_h264','h264_nvenc','h264_qsv','h264_amf','libx264'];
 const supplied=[...new Set(encoders||[])];
 const enc=preferred.filter(x=>supplied.includes(x));
 const aspect=output.width/output.height,major=Math.max(output.width,output.height);
 const sizes=[...new Set([Math.min(major,1920),1280,960,854].filter(n=>n<=major))].sort((a,b)=>b-a);
 const even=n=>Math.max(160,Math.round(n/2)*2),fps=Math.min(60,Math.max(15,output.fps||30)),profiles=[];
 for(const size of sizes){
  const width=even(aspect>=1?size:size*aspect),height=even(aspect>=1?size/aspect:size);
  for(const rate of [...new Set([Math.min(fps,quality==='quality'?60:30),Math.min(fps,30),Math.min(fps,24),Math.min(fps,15)])]){
   if(rate<24&&size>960)continue;
   const ideal=Math.round((6000*width*height/2073600*Math.sqrt(rate/30))/100)*100;
   const video=Math.min(networkBudget.videoKbps,Math.max(1000,ideal));
   if(video<1000||video<ideal*.45&&size>960)continue;
   profiles.push({width,height,fps:rate,videoBitrateKbps:video,audioBitrateKbps:128,audioSampleRate:48000,renderingGpuPreference:output.renderingGpuPreference||'system'});
  }
 }
 const list=[];const add=(p,e)=>{if(!p||!e)return;if(e==='browser_h264'&&!directEligible(p))return;const v={...p,encoderPreference:e};if(!list.some(x=>JSON.stringify(x)===JSON.stringify(v)))list.push(v);};
 const best=profiles[0];for(const e of enc)add(best,e);
 const fallback=profiles.find(p=>Math.max(p.width,p.height)<=1280&&p.fps<=30);
 for(const e of enc)add(fallback,e);
 const lower=profiles.find(p=>Math.max(p.width,p.height)<=960&&p.fps<=24);
 for(const e of enc)add(lower,e);
 const smallest=profiles.at(-1);for(const e of enc)add(smallest,e);
 // Prefer lower memory/CPU profiles early, without eliminating the higher quality comparison.
 if(cpu==='low'||ram==='low')list.sort((a,b)=>Math.abs(a.width*a.height*a.fps-1280*720*30)-Math.abs(b.width*b.height*b.fps-1280*720*30));
 return list.slice(0,12);
}
function evaluate(samples,profile,prefs={}){
 const reasons=[];if(samples.length<3)return {stable:false,score:-Infinity,reasons:['Insufficient measurements']};
 const max=arr=>arr.length?Math.max(...arr):null,avg=arr=>arr.length?arr.reduce((a,b)=>a+b,0)/arr.length:null;
 const cpus=samples.map(s=>s.cpu).filter(finite),rams=samples.map(s=>s.ramFraction).filter(finite),memory=samples.map(s=>s.appRamMiB).filter(finite),gpus=samples.map(s=>s.gpu).filter(finite);
 const cpu=max(cpus),ram=max(rams),appRam=max(memory),gpu=max(gpus);
 const render=avg(samples.map(s=>s.renderFps).filter(finite)),encoded=avg(samples.map(s=>s.encoderFps).filter(finite));
 const drops=samples.reduce((n,s)=>n+(s.dropped||0),0),dups=samples.reduce((n,s)=>n+(s.duplicated||0),0);
 const maxQueue=max(samples.map(s=>s.queueBytes).filter(finite)),last=samples.at(-1);
 const cpuLimit={low:60,balanced:80,high:92}[prefs.cpu]||80,ramLimit={low:.65,balanced:.8,high:.94}[prefs.ram]||.8;
 if(cpu===null||ram===null)reasons.push('Resource measurements unavailable');
 if(cpu!==null&&cpu>cpuLimit)reasons.push('CPU headroom below preference');
 if(ram!==null&&ram>ramLimit)reasons.push('RAM headroom below preference');
 if(!finite(render)||render<profile.fps*.95)reasons.push('Render FPS below target');
 if(!finite(encoded)||encoded<profile.fps*.95)reasons.push('Encoder FPS below target');
 if(drops>0||dups>Math.max(2,profile.fps*.1))reasons.push('Frames discarded or duplicated');
 if(samples.some(s=>!s.publishersHealthy||s.restarted))reasons.push('Publisher or encoder interrupted');
 if(maxQueue!==null&&maxQueue>2*1024*1024||last.queueBytes>samples[0].queueBytes+512*1024)reasons.push('Growing output queue');
 const quality=Math.log2(profile.width*profile.height/230400)*12+profile.fps*.35+Math.log2(profile.videoBitrateKbps/1000)*8;
 const weight=prefs.quality==='quality'?1.7:prefs.quality==='stability'?.6:1;
 const score=quality*weight-(cpu??100)*(prefs.cpu==='low'?.8:.25)-(appRam??1024)*(prefs.ram==='low'?.035:.009)-(gpu??0)*.04;
 return {stable:reasons.length===0,score,reasons,cpu,ram,appRam,gpu,render,encoded,drops,dups,maxQueue};
}
return {budget,directEligible,candidates,evaluate};
});