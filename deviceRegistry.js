(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.deviceRegistry=api;})(globalThis,()=>{
 const record=d=>({id:String(d.id||d.deviceId||''),label:String(d.label||''),groupId:String(d.groupId||'')});
 function archive(rows,d){const item=record(d);return item.id?[...rows.filter(x=>x.id!==item.id),item].slice(-64):rows;}
 function restore(rows,device,available){const d=record(device),exact=rows.find(r=>r.id===d.id);if(exact)return exact;
 if(!d.label||['default','communications'].includes(d.id))return null;
 const same=rows.filter(r=>r.label===d.label&&!['default','communications'].includes(r.id));
 const group=d.groupId?same.filter(r=>r.groupId===d.groupId):[];
 const connected=available.map(record).filter(r=>r.label===d.label&&!['default','communications'].includes(r.id));
 const match=group.length===1&&connected.filter(r=>r.groupId===d.groupId).length===1?group[0]:same.length===1&&connected.length===1?same[0]:null;
 return match&&!available.some(r=>(r.id||r.deviceId)===match.id)?match:null;}
 function pinDefault(scenes,id){for(const s of scenes)for(const l of s.layers||[])if(l.type==='camera'&&!l.deviceId)l.deviceId=id;}
 return {record,archive,restore,pinDefault};
});