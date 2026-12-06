(function(root){
 const known=v=>Number.isFinite(v)&&v>=0;
 function classify(render,output,previous=null,remote=null){
  const target=render?.targetFps,actual=render?.fps,encoder=output?.encoderMetrics;
  if(!known(target)||target===0)return {render:'Idle',encoder:'Idle',publishers:[],remote:'Not measured'};
  const low=v=>known(v)&&v<target*.90;
  const frameStatus=v=>!known(v)?'Waiting':low(v)?'Below target':'On target';
  const growth=(now,before)=>known(now)&&known(before)&&now-before>65536;
  const renderStatus=frameStatus(actual);
  let encoderStatus=frameStatus(encoder?.fps);
  if(low(encoder?.fps)&&low(actual))encoderStatus='Below target; upstream render also slow';
  else if(low(encoder?.fps)&&known(actual)&&!low(actual))encoderStatus='Possible encoding lag';
  if(growth(output.encoderQueueBytes,previous?.encoderQueueBytes))encoderStatus+='; input queue growing';
  const publishers=(output.sources||[]).map((p,i)=>{
   let status=frameStatus(p.metrics?.fps);
   if(low(p.metrics?.fps)&&!low(encoder?.fps)&&known(encoder?.fps))status='Possible publisher bottleneck';
   if(growth(p.queueBytes,previous?.sources?.[i]?.queueBytes))status+='; local queue growing';
   return {number:p.number,status};
  });
  return {render:renderStatus,encoder:encoderStatus,publishers,remote:known(remote?.loss)?'Restream-reported loss rate: '+remote.loss+' (provider units)':'Network loss not measured'};
 }
 const api={classify};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.streamDiagnosticHealth=api;
})(typeof window!=='undefined'?window:globalThis);
