'use strict';
const fs=require('fs'),path=require('path'),{spawn}=require('child_process'),{randomUUID}=require('crypto');
const SIZE=8192;
const {normalizeParams}=require('./audioEffects');
function runtime(){
 const custom=process.env.LITURGIA_VST_PYTHON;
 if(custom&&path.isAbsolute(custom)&&fs.existsSync(custom))return custom;
 const home=process.env.LOCALAPPDATA;
 const win=home&&path.join(home,'LiturgiaVstHost','Scripts','python.exe');
 if(process.platform==='win32')return win&&fs.existsSync(win)?win:null;
 return 'python3';
}
function validPlugin(p){return typeof p==='string'&&path.isAbsolute(p)&&/\.vst3$/i.test(p)&&fs.existsSync(p)&&!/^\\\\/.test(p);}
class Host{
 constructor(plugin,rate){
  this.pendingParams={};this.queue=[];this.bytes=Buffer.alloc(0);this.closed=false;this.ready=false;
  const python=runtime();if(!python)throw Error('Install the optional VST3 runtime first.');
  const worker=path.join(__dirname.replace(/app\.asar$/,'app.asar.unpacked'),'vst-host','worker.py');
  this.child=spawn(python,['-u',worker,plugin,String(rate)],{windowsHide:true,stdio:['pipe','pipe','ignore'],shell:false});
  this.startup=new Promise((resolve,reject)=>{this.resolveReady=resolve;this.rejectReady=reject;});
  this.timer=setTimeout(()=>this.close(),15000);
  this.child.on('error',()=>this.close());this.child.on('exit',()=>this.close());this.child.stdin.on('error',()=>this.close());
  this.child.stdout.on('data',chunk=>this.receive(chunk));
 }
 receive(chunk){
  if(this.closed)return;
  this.bytes=Buffer.concat([this.bytes,chunk]);
  if(!this.ready){
   if(this.bytes.length<8)return;
   if(this.bytes.subarray(0,4).toString()!=='VST3'){this.close();return;}
   const n=this.bytes.readUInt32LE(4);if(n>65536){this.close();return;}if(this.bytes.length<8+n)return;try{this.parameters=JSON.parse(this.bytes.subarray(8,8+n).toString());if(!Array.isArray(this.parameters))throw Error('Invalid parameters');}catch{this.close();return;}this.ready=true;clearTimeout(this.timer);this.bytes=this.bytes.subarray(8+n);this.resolveReady(this.parameters);
  }


  while(this.bytes.length>=SIZE){
   const item=this.queue.shift();if(!item){this.close();return;}
   clearTimeout(item.timer);const b=this.bytes.subarray(0,SIZE);this.bytes=this.bytes.subarray(SIZE);
   item.resolve(Uint8Array.from(b).buffer);
  }
 }
 process(data){
  if(this.closed||!this.ready||this.queue.length>=3||!(data instanceof ArrayBuffer)||data.byteLength!==SIZE)return Promise.resolve(null);
  return new Promise(resolve=>{const item={resolve,timer:setTimeout(()=>this.close(),200)};this.queue.push(item);try{const params=Object.keys(this.pendingParams).length?Buffer.from(JSON.stringify(this.pendingParams)):Buffer.alloc(0),header=Buffer.alloc(4);header.writeUInt32LE(params.length);this.pendingParams={};this.child.stdin.write(Buffer.concat([header,params,Buffer.from(data)]));}catch{this.close();}});
 }
 configure(params){this.pendingParams={...this.pendingParams,...normalizeParams(params)};}
 close(){
  if(this.closed)return;this.closed=true;clearTimeout(this.timer);
  if(!this.ready)this.rejectReady(Error('VST3 failed to load; check runtime or plugin compatibility.'));
  for(const item of this.queue){clearTimeout(item.timer);item.resolve(null);}this.queue=[];
  this.child.kill();
 }
}
function registerVst({ipcMain,dialog,app,getWindow,loadDevices}){
 const hosts=new Map(),approved=new Set();
 function check(e){if(e.sender!==getWindow()?.webContents||e.senderFrame!==e.sender.mainFrame)throw Error('Invalid audio host request');}
 ipcMain.handle('vst:choose',async(e,bundle)=>{
  check(e);const result=await dialog.showOpenDialog(getWindow(),{title:'Select trusted VST3 effect',properties:[bundle?'openDirectory':'openFile'],...(bundle?{}:{filters:[{name:'VST3 effect',extensions:['vst3']}]})});
  const p=result.filePaths[0];if(result.canceled)return null;if(!validPlugin(p))throw Error('Select a local .vst3 effect or bundle');approved.add(p);return p;
 });
 ipcMain.handle('vst:start',async(e,p,rate)=>{
  check(e);const d=await loadDevices();
  if(!validPlugin(p)||(!approved.has(p)&&![d.masterEffects,...(d.audioInputs||[]).map(i=>i.effects)].some(f=>f?.vstPath===p||f?.chain?.some(x=>x.type==='vst'&&x.path===p))))throw Error('Plugin not selected');
  if(![44100,48000,96000].includes(rate))throw Error('Unsupported sample rate');


  for(const [id,h] of hosts)if(h.closed)hosts.delete(id);
  if(hosts.size>=32)throw Error('Maximum 32 simultaneous VST3 instances; bypass or remove an insert');
  const id=randomUUID(),h=new Host(p,rate);hosts.set(id,h);
  try{const parameters=await h.startup;return {id,parameters};}catch(e){hosts.delete(id);h.close();throw e;}
 });
 ipcMain.handle('vst:configure',(e,id,params)=>{check(e);hosts.get(id)?.configure(params);});
 ipcMain.handle('vst:block',(e,id,data)=>{check(e);return hosts.get(id)?.process(data)??null;});
 ipcMain.handle('vst:stop',(e,id)=>{check(e);hosts.get(id)?.close();hosts.delete(id);});
 app.on('before-quit',()=>{for(const h of hosts.values())h.close();hosts.clear();});
}
module.exports={Host,validPlugin,registerVst};
