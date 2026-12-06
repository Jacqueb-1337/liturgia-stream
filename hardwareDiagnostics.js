'use strict';
const {execFile}=require('child_process');
const {promisify}=require('util');
const run=promisify(execFile);
const asArray=x=>Array.isArray(x)?x:x?[x]:[];
const number=x=>typeof x==='number'&&Number.isFinite(x)&&x>=0?x:null;
async function readWindowsHardware(execute=run){
 const script="$ErrorActionPreference='Stop';$result=@{};try{$result.engines=@(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine | Select-Object Name,UtilizationPercentage)}catch{$result.engines=$null};try{$result.memory=@(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUProcessMemory | Select-Object Name,DedicatedUsage,SharedUsage)}catch{$result.memory=$null};try{$result.network=@(Get-CimInstance Win32_PerfRawData_Tcpip_NetworkInterface | Select-Object Name,BytesSentPersec,BytesReceivedPersec,Timestamp_PerfTime,Frequency_PerfTime)}catch{$result.network=$null};$result|ConvertTo-Json -Depth 4 -Compress";
 const {stdout}=await execute('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,timeout:8000,maxBuffer:2*1024*1024});
 return JSON.parse(stdout.trim());
}
function gpuForPids(data,pids){
 const ids=new Set(pids);const engines=new Map();let dedicated=0,shared=0,engineCount=0,memoryCount=0;
 for(const r of asArray(data.engines)){
  const m=/^pid_(\d+)_(luid_.+_phys_\d+_eng_\d+)_engtype_.+$/.exec(r.Name||'');
  const v=number(r.UtilizationPercentage);

  if(!m||!ids.has(Number(m[1]))||v===null)continue;
  engineCount++;engines.set(m[2],(engines.get(m[2])||0)+v);
 }
 for(const r of asArray(data.memory)){
  const m=/^pid_(\d+)_luid_/.exec(r.Name||'');
  const d=number(r.DedicatedUsage),s=number(r.SharedUsage);
  if(!m||!ids.has(Number(m[1]))||d===null||s===null)continue;
  memoryCount++;dedicated+=d;shared+=s;
 }
 return {busiestEnginePct:engineCount?Math.min(100,Math.max(...engines.values())):null,dedicatedBytes:memoryCount?dedicated:null,sharedBytes:memoryCount?shared:null};
}
function networkDelta(rows,previous){
 const old=new Map(asArray(previous).map(r=>[r.Name,r]));let tx=0,rx=0,count=0;
 for(const r of asArray(rows)){
  const p=old.get(r.Name);if(!p||/loopback|isatap|teredo|_total/i.test(r.Name))continue;
  const elapsed=(r.Timestamp_PerfTime-p.Timestamp_PerfTime)/r.Frequency_PerfTime;
  const sent=r.BytesSentPersec-p.BytesSentPersec,received=r.BytesReceivedPersec-p.BytesReceivedPersec;
  if(!(elapsed>0)||!Number.isFinite(sent)||!Number.isFinite(received)||sent<0||received<0)continue;
  tx+=sent*0.008/elapsed;rx+=received*0.008/elapsed;count++;
 }
 return {txKbps:count?tx:null,rxKbps:count?rx:null,interfaceCount:count};
}
function createHardwareSampler({platform=process.platform,read=readWindowsHardware,clock=Date.now}={}){
 let cached=null,previous=null,at=0,busy=null,network={txKbps:null,rxKbps:null,interfaceCount:0};
 return async function sample(groups){

  if(platform!=='win32')return {gpu:[],network:null};
  if(!cached||clock()-at>=5000){
   if(!busy)busy=(async()=>{try{const data=await read();network=networkDelta(data.network,previous);previous=data.network;cached=data;at=clock();}catch{cached=null;previous=null;network={txKbps:null,rxKbps:null,interfaceCount:0};}finally{busy=null;}})();
   await busy;
  }
  return {gpu:groups.filter(g=>g.pids.length).map(g=>({label:g.label,...gpuForPids(cached||{},g.pids)})),network};
 };
}
module.exports={readWindowsHardware,gpuForPids,networkDelta,createHardwareSampler};
