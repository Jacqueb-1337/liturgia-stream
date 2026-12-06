const {execFile}=require('child_process');
const os=require('os');
const {promisify}=require('util');
const run=promisify(execFile);
async function readWindowsProcesses(ids,execute=run){
 if(!ids.length)return [];
 const valid=ids.filter(n=>Number.isSafeInteger(n)&&n>0);
 if(!valid.length)return [];
 const script='Get-Process -Id '+valid.join(',')+' -ErrorAction SilentlyContinue | ForEach-Object { [string]::Format([Globalization.CultureInfo]::InvariantCulture,"{0},{1},{2},{3}",$_.Id,$_.CPU,$_.WorkingSet64,$_.StartTime.ToFileTimeUtc()) }';
 const {stdout}=await execute('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,timeout:3500,maxBuffer:32768});
 return stdout.trim().split(/\r?\n/).map(line=>{const [pid,cpu,ram,start]=line.split(',');return {pid:Number(pid),cpu:Number(cpu),ram:Number(ram),start};}).filter(x=>valid.includes(x.pid)&&Number.isFinite(x.cpu)&&Number.isFinite(x.ram)&&x.start);
}
function processDelta(rows,previous,elapsed,cores){
 const old=new Map(previous.map(r=>[r.pid,r]));
 return rows.map(r=>{const p=old.get(r.pid);return {pid:r.pid,ramBytes:r.ram,cpu:p&&p.start===r.start&&elapsed>0&&r.cpu>=p.cpu?Math.min(100,(r.cpu-p.cpu)*100/(elapsed*Math.max(1,cores))):null};});
}
module.exports={readWindowsProcesses,processDelta};
function createProcessSampler({platform=process.platform,read=readWindowsProcesses,clock=Date.now,cores=os.cpus().length}={}){
 let previous=[],previousAt=0,last=null,lastAt=0,busy=null,key='';
 return async function sample(entries){
  const valid=entries.filter(e=>Number.isSafeInteger(e.pid)&&e.pid>0);
  const signature=valid.map(e=>e.pid+':'+e.label).join('|'),now=clock();
  if(platform!=='win32'||!valid.length){previous=[];last=null;key='';return [];}
  if(signature!==key){key=signature;previous=[];last=null;lastAt=0;previousAt=0;}
  if(last&&now-lastAt<5000)return last;
  if(busy)return last||[];
  const requestedKey=key;
  busy=Promise.resolve().then(()=>read(valid.map(e=>e.pid)));
  try{
   const rows=await busy,at=clock();
   if(key!==requestedKey)return [];
   const values=processDelta(rows,previous,(at-previousAt)/1000,cores);
   previous=rows;previousAt=at;lastAt=at;
   last=valid.map(e=>{const m=values.find(v=>v.pid===e.pid);return {label:e.label,cpu:m?.cpu??null,ramBytes:m?.ramBytes??null};});
   return last;
  }catch{previous=[];last=null;return [];}finally{busy=null;}
 };
}
module.exports.createProcessSampler=createProcessSampler;
