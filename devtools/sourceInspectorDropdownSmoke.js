const {app,BrowserWindow}=require('electron'),a=require('assert/strict'),fs=require('fs'),path=require('path'),os=require('os');
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'inspector-dropdown-')));
const wait=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
const w=new BrowserWindow({show:false,width:1000,height:800,webPreferences:{backgroundThrottling:false}});
await w.loadURL('data:text/html,<div id="layer-properties"><label for="cam">Camera</label><select id="cam"><option>Camera A</option><option>Camera B</option></select></div>');
await w.webContents.insertCSS(fs.readFileSync(path.join(__dirname,'../styles.css'),'utf8'));
const run=s=>w.webContents.executeJavaScript(s);
for(const file of ['sourcePopupMath.js','sourceAddMenu.js','morphSelect.js','sourceInspector.js'])await run('(function(){'+fs.readFileSync(path.join(__dirname,'..',file),'utf8')+'\n})();true');
await run("sourceInspector.showVisual('s','v','Camera')");await wait(700);
const button=await run("(()=>{const b=document.querySelector('#source-inspector button.morph-select');if(!b)return null;const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
a.ok(button,'camera dropdown button is mounted inside the source inspector');
await run("document.querySelector('#source-inspector button.morph-select').click()");await wait(100);
const result=await run("(()=>{const menu=document.querySelector('.source-add-menu:not([hidden])'),panel=document.querySelector('#source-inspector'),item=menu?.querySelector('[role=menuitem]');if(!menu||!item)return {missing:true};const r=item.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return {menuZ:Number(getComputedStyle(menu).zIndex),panelZ:Number(getComputedStyle(panel).zIndex),hitInMenu:!!hit?.closest('.source-add-menu'),hitText:hit?.textContent}})()");
console.log(JSON.stringify(result));a.equal(result.missing,undefined);a.ok(result.menuZ>result.panelZ,'dropdown menu stacks above source properties');a.equal(result.hitInMenu,true,'dropdown item is hit-testable above the panel');
console.log('PASS source inspector dropdown stacks above properties');app.exit(0);
}).catch(e=>{console.error(e);app.exit(1)});
