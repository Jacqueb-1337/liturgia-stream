const {app,BrowserWindow}=require('electron'),fs=require('fs'),path=require('path'),http=require('http'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../deploy/stream-camera'),wait=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
 let delayed;const request=new Promise(r=>delayed=r);
 const server=http.createServer((q,r)=>{const n=q.url.split('?')[0].slice(1)||'index.html';if(n==='seed'){r.end('<html>seed</html>');return;}const p=path.join(root,n);if(!fs.existsSync(p)){r.writeHead(404);return r.end();}r.setHeader('Content-Type',({'.html':'text/html','.css':'text/css','.js':'text/javascript','.png':'image/png','.woff2':'font/woff2'})[path.extname(p)]);const send=()=>r.end(fs.readFileSync(p));if(n==='phoneCamera.js'){delayed();setTimeout(send,1500);}else send();});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const url='http://127.0.0.1:'+server.address().port;
 const w=new BrowserWindow({width:390,height:844,show:false,webPreferences:{backgroundThrottling:false}}),js=x=>w.webContents.executeJavaScript(x);
 await w.loadURL(url+'/seed');
 await js("localStorage.setItem('liturgia-phone-camera-preferences:default',JSON.stringify({facing:'user',quality:'720',microphone:true}))");
 const cdp=w.webContents.debugger;cdp.attach('1.3');
 const loading=w.loadURL(url+'/');await request;await wait(180);
 const early=await cdp.sendCommand('Runtime.evaluate',{expression:"({native:getComputedStyle(document.querySelector('#facing')).display,mic:getComputedStyle(document.querySelector('#microphone-toggle')).visibility,pending:document.querySelector('.camera-settings').hasAttribute('data-controls-pending')})",returnByValue:true});
 assert.deepEqual(early.result.value,{native:'none',mic:'hidden',pending:true});console.log('PASS slow-load first paint gate');
 await loading;
 for(let i=0;i<60;i++){if(await js("!document.querySelector('.camera-settings').hasAttribute('data-controls-pending')"))break;await wait(100);}
 const restored=await js("({facing:document.querySelector('#facing + button span').textContent,quality:document.querySelector('#quality + button span').textContent,mic:document.querySelector('#microphone-toggle').getAttribute('aria-checked'),visible:getComputedStyle(document.querySelector('#microphone-toggle')).visibility})");
 assert.deepEqual(restored,{facing:'Front',quality:'720p',mic:'true',visible:'visible'});console.log('PASS restored state on first reveal');
 await js("document.querySelector('#quality + button').click()");
 for(let i=0;i<80;i++){if(await js("document.querySelector('.source-add-menu:not([hidden])')?.style.transform===''"))break;await wait(100);}
 const marks=await js("[...document.querySelectorAll('.source-add-menu:not([hidden]) button')].map(b=>({name:b.textContent,check:!!b.querySelector('.fa-check'),icon:getComputedStyle(b.querySelector('i')).visibility}))");
 assert.deepEqual(marks,[{name:'1080p',check:false,icon:'hidden'},{name:'720p',check:true,icon:'visible'},{name:'480p',check:false,icon:'hidden'}]);
 console.log('PASS only selected option has a checkmark');server.close();app.exit(0);
}).catch(e=>{console.error(e);app.exit(1)});
