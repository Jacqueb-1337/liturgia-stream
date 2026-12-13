(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.cameraLifecycle=api;})(globalThis,()=>{
 const stop=s=>s?.getTracks().forEach(t=>t.stop());
 const live=s=>!!s?.getVideoTracks().some(t=>t.readyState==='live');
 const retryable=e=>['NotReadableError','NotFoundError','AbortError','OverconstrainedError','TimeoutError'].includes(e?.name);
 function timeout(p,ms,onLate=()=>{}){return new Promise((resolve,reject)=>{let expired=false;const timer=setTimeout(()=>{expired=true;const e=new Error('Camera did not respond');e.name='TimeoutError';reject(e);},ms);Promise.resolve(p).then(v=>{clearTimeout(timer);if(expired)onLate(v);else resolve(v);},e=>{clearTimeout(timer);if(!expired)reject(e);});});}
 async function acquire(open,valid,{delays=[0,400,1200],ms=5000,wait=n=>new Promise(r=>setTimeout(r,n))}={}){
 let last;for(const delay of delays){if(delay)await wait(delay);if(!valid())throw Error('Camera is no longer available');try{const s=await timeout(open(),ms,stop);if(!valid()||!live(s)){stop(s);const e=new Error('Camera capture ended');e.name='NotReadableError';throw e;}return s;}catch(e){last=e;if(!retryable(e)||e.name==='TimeoutError')throw e;}}throw last;
 }
function captureHealthy(entry,now,visible=true){
 if(!entry?.stream)return true; // an in-flight request owns its slot
 if(!live(entry.stream))return false;
 if(!visible||!entry.video)return true;
 const v=entry.video,track=entry.stream.getVideoTracks()[0],clock=v.currentTime;
 const frames=v.getVideoPlaybackQuality?.().totalVideoFrames;
 if(!entry.health||entry.health.clock!==clock||entry.health.frames!==frames)entry.health={clock,frames,at:now};
 return now-entry.health.at<8000&&(!track?.muted||now-entry.health.at<4000);
}
function topology(devices){return devices.filter(d=>d.kind==='videoinput'&&d.deviceId).map(d=>[d.deviceId,d.label,d.groupId].join('|')).sort().join('\n');}
 return {stop,live,timeout,acquire,captureHealthy,topology};
});