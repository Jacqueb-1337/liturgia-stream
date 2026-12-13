const {app,BrowserWindow}=require('electron'),a=require('assert/strict'),fs=require('fs'),path=require('path'),os=require('os');
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'inspector-')));
app.whenReady().then(async()=>{
const w=new BrowserWindow({show:false,width:1000,height:800,webPreferences:{backgroundThrottling:false}});
await w.loadURL('data:text/html,<div id="layer-properties"><input id="field"></div>');
await w.webContents.insertCSS(fs.readFileSync(path.join(__dirname,'../styles.css'),'utf8'));
const run=s=>w.webContents.executeJavaScript(s);
await run(fs.readFileSync(path.join(__dirname,'../sourceInspector.js'),'utf8'));
await run("sourceInspector.showVisual('s','v','Camera')");
const get=()=>run("(()=>{const e=document.querySelector('#source-inspector'),r=e.getBoundingClientRect();return {hidden:e.hidden,x:r.x,y:r.y,w:r.width,h:r.height,handles:e.querySelectorAll('.inspector-resize').length}})()");
let r=await get();a.equal(r.hidden,false);a.equal(r.handles,8);
await run("document.querySelector('#source-inspector button').click()");a.equal((await get()).h,44);
await run("document.querySelector('#source-inspector button').click()");a.equal((await get()).h,r.h);
await run("sourceInspector.showAudio('s','a','Mic',p=>p.textContent='Audio test')");a.equal(await run("document.querySelector('#audio-source-properties').textContent"),'Audio test');
w.setSize(420,300);await new Promise(r=>setTimeout(r,700));r=await get();const v=await run("({w:innerWidth,h:innerHeight})");console.log(JSON.stringify({r,v}));a.ok(r.x>=0&&r.y>=0&&r.x+r.w<=v.w&&r.y+r.h<=v.h);
await run("sourceInspector.sync('other',null,[])");a.equal((await get()).hidden,true);
console.log('PASS inspector Electron smoke');app.exit(0);
}).catch(e=>{console.error(e);app.exit(1)});