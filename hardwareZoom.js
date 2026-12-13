(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.hardwareZoom=api;})(globalThis,()=>{
function range(track){const z=track?.getCapabilities?.().zoom;return z&&Number.isFinite(z.min)&&Number.isFinite(z.max)&&z.max>z.min?{min:z.min,max:z.max,step:z.step>0?z.step:0}:null;}
function target(r,percent){let z=r.min+(r.max-r.min)*Math.max(0,Math.min(100,percent))/100;if(r.step)z=r.min+Math.round((z-r.min)/r.step)*r.step;return Math.max(r.min,Math.min(r.max,z));}
function controller(track,onError=()=>{}){let wanted=null,running=false,last=null;return async function set(percent){const r=range(track);if(!r)return false;wanted=target(r,percent);if(running)return true;running=true;try{while(wanted!==null){const z=wanted;wanted=null;if(z===last)continue;await track.applyConstraints({advanced:[{zoom:z}]});const actual=track.getSettings?.().zoom;if(Number.isFinite(actual)&&Math.abs(actual-z)>Math.max(r.step,.001))throw Error('Camera did not accept hardware zoom');last=z;}return true;}catch(e){wanted=null;onError(e);return false;}finally{running=false;}};}
return {range,target,controller};
});
