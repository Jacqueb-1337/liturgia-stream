(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.sceneAudio=api;})(globalThis,()=>{
 const MASTER='__master__';
 function normalize(rows){if(!Array.isArray(rows))return null;const result=new Map();for(const r of rows){if(typeof r?.id!=='string'||!r.id)continue;const id=r.id.slice(0,512);result.set(id,{id,muted:r.muted===true});}return result.has(MASTER)?[result.get(MASTER)]:[...result.values()].slice(0,64);}
 function sources(scene){return normalize(scene?.audioSources)??[{id:MASTER,muted:false}];}
 function allowed(scene,id){return sources(scene).some(r=>(r.id===MASTER||r.id===id)&&!r.muted);}
 function edit(scene,inputs,id,action){let rows=sources(scene);const row=rows.find(r=>r.id===id);if(action==='remove')return rows.filter(r=>r.id!==id);if(action==='add'&&!row){if(id===MASTER)return [{id:MASTER,muted:false}];if(!inputs.some(i=>i.id===id))return rows;rows=rows.filter(r=>r.id!==MASTER);rows.push({id,muted:false});}if(action==='mute'&&row)row.muted=!row.muted;return rows;}
 function choices(scene,inputs){const rows=sources(scene);return [{id:MASTER,label:'Master (all mixer inputs)'},...inputs].filter(i=>!rows.some(r=>r.id===i.id));}
 function remap(rows,map){return Array.isArray(rows)?normalize(rows.map(r=>({...r,id:r.id===MASTER?MASTER:map[r.id]||r.id}))):rows;}
 function updateGate(input,target,now,transition){if(!input?.sceneGate||transition?.start===null||input.sceneTarget===target)return;const gain=input.sceneGate.gain;gain.cancelAndHoldAtTime(now);if(transition)gain.linearRampToValueAtTime(target,now+.5);else gain.setTargetAtTime(target,now,.015);input.sceneTarget=target;}
 return {MASTER,normalize,sources,allowed,edit,choices,remap,updateGate};
});
