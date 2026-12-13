(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.sceneAudio=api;})(typeof globalThis!=='undefined'?globalThis:this,()=>{
 function normalize(rows){if(!Array.isArray(rows))return null;const result=new Map();for(const r of rows){if(typeof r?.id!=='string'||!r.id)continue;const id=r.id.slice(0,512);result.set(id,{id,muted:r.muted===true});}return [...result.values()].slice(0,64);}
 function sources(scene,inputs){return normalize(scene?.audioSources)??inputs.map(i=>({id:i.id,muted:false}));}
 function allowed(scene,id){const rows=normalize(scene?.audioSources);return rows===null||rows.some(r=>r.id===id&&!r.muted);}
 function edit(scene,inputs,id,action){const rows=sources(scene,inputs);const row=rows.find(r=>r.id===id);if(action==='remove')return rows.filter(r=>r.id!==id);if(action==='add'&&!row)rows.push({id,muted:false});if(action==='mute'&&row)row.muted=!row.muted;return rows;}
 function remap(rows,map){return Array.isArray(rows)?normalize(rows.map(r=>({...r,id:map[r.id]||r.id}))):rows;}
 return {normalize,sources,allowed,edit,remap};
});
