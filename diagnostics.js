'use strict';
const os=require('os');
const finite=v=>Number.isFinite(v)&&v>=0?v:null;
function cpuTotals(cpus){
 let idle=0,total=0;for(const c of cpus){idle+=c.times.idle;total+=Object.values(c.times).reduce((a,b)=>a+b,0);}return {idle,total};
}
function createResourceSampler({system=os,clock=Date.now}={}){
 let previous=null;
 return function sample(metrics){
  const now=clock(),curr=cpuTotals(system.cpus()),dt=previous?curr.total-previous.total:0;
  const systemCpu=dt>0?Math.max(0,Math.min(100,100*(1-(curr.idle-previous.idle)/dt))):null;
  previous=curr;
  const cpu=metrics.map(m=>finite(m.cpu?.percentCPUUsage)).filter(v=>v!==null);
  const memory=metrics.map(m=>finite(m.memory?.workingSetSize)).filter(v=>v!==null);
  return {sampledAt:now,systemCpu,systemRamBytes:system.totalmem(),systemFreeBytes:system.freemem(),appCpu:cpu.length?cpu.reduce((a,b)=>a+b,0):null,appWorkingSetKiB:memory.length?memory.reduce((a,b)=>a+b,0):null,appProcessCount:metrics.length};
 };
}
function pickStats(m){
 if(!m)return null;
 return Object.fromEntries(['frame','fps','bitrate','drop_frames','speed','updatedAt'].map(k=>[k,finite(m[k])]));
}
function safeOutput(s){
 return {encoder:typeof s.encoder==='string'?s.encoder:null,state:s.state,encoderMetrics:pickStats(s.encoderMetrics),encoderQueueBytes:finite(s.encoderQueueBytes),sources:(s.sources||[]).map((p,i)=>({number:i+1,state:p.state,metrics:pickStats(p.metrics),queueBytes:finite(p.queueBytes)}))};
}
module.exports={createResourceSampler,safeOutput};
