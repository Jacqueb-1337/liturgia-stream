(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.cameraIdentity=api;})(globalThis,function(){
 const record=d=>({id:String(d.deviceId||d.id||''),label:String(d.label||''),groupId:String(d.groupId||'')});
 function reconcile(config,available){
  const ids=[...new Set([config.cameraId,...(config.cameraIds||[])].filter(Boolean))], cameras=available.map(record).filter(d=>d.id);
  const saved=new Map((config.cameraIdentities||[]).map(d=>[d.id,d])),next=new Map(),remap=Object.create(null);
  const byId=new Map(cameras.map(d=>[d.id,d])),assigned=new Set(ids.filter(id=>byId.has(id)));
  for(const id of ids){
   if(id.startsWith('wireless:'))continue;
   const old=saved.get(id);let match=byId.get(id);
   if(!match&&old?.label){
    const same=cameras.filter(d=>d.label===old.label),group=old.groupId?same.filter(d=>d.groupId===old.groupId):[];
    if(group.length===1&&!assigned.has(group[0].id))match=group[0];
    else if(same.length===1&&!assigned.has(same[0].id))match=same[0];
   }
   if(!match&&!old?.label&&cameras.length===1&&cameras[0].label)match=cameras[0];
   if(match){assigned.add(match.id);if(id!==match.id)remap[id]=match.id;next.set(match.id,{id:match.id,label:match.label||old?.label||'',groupId:match.groupId||old?.groupId||''});}
   else if(old)next.set(id,old);
  }
  const map=id=>remap[id]||id;
  return {cameraId:map(config.cameraId||''),cameraIds:[...new Set(ids.map(map))],cameraIdentities:[...next.values()],remap};
 }
function reconcileAudio(records,devices){
 const available=devices.map(record).filter(d=>d.id), physical=available.filter(d=>!['default','communications'].includes(d.id));
 const byId=new Map(available.map(d=>[d.id,d])),next=new Map(),remap=Object.create(null);
 for(const item of records){
  const label=String(item.label||''), candidates=physical.filter(d=>d.label&&d.label===label);
  const grouped=item.groupId?candidates.filter(d=>d.groupId===item.groupId):[];
  const match=byId.get(item.id)||(grouped.length===1?grouped[0]:candidates.length===1?candidates[0]:null);
  const id=match?.id||item.id;
  if(id!==item.id)remap[item.id]=id;
  const restored={...item,id,label:match?.label||label,groupId:match?.groupId||item.groupId||''};
  const prior=next.get(id);
  if(!prior)next.set(id,restored);
  else if(!prior.effects&&restored.effects)next.set(id,{...prior,...restored});
 }
 return {records:[...next.values()],remap};
}
 return {record,reconcile,reconcileAudio};
});
