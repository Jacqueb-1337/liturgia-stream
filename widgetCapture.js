const {BrowserWindow,app}=require('electron'),path=require('path'),{normalize}=require('./widgetConfig');
function createWidgetCapture({getInstance,send}){
 const entries=new Map();function drop(id){const e=entries.get(id);if(!e)return;entries.delete(id);clearTimeout(e.timer);e.pending=null;if(!e.win.isDestroyed())e.win.destroy();}
 function sync(requests){
 const keep=new Set();for(const r of (Array.isArray(requests)?requests:[]).slice(0,8)){
 if(typeof r.id!=='string'||r.id.length>100)continue;const w=normalize(r.widget),instance=getInstance(r.key);
 if(w.mode==='follow'&&!instance)continue;
 const width=Math.max(160,Math.min(1920,Math.round(Number(r.width)||1920))),height=Math.max(160,Math.min(1920,Math.round(Number(r.height)||1080)));
 const signature=JSON.stringify([width,height,w.mode,w.mode==='follow'?instance.url:[w.kind,w.params,w.layout,w.design,w.revision]]);
 keep.add(r.id);if(entries.get(r.id)?.signature===signature)continue;drop(r.id);
 const win=new BrowserWindow({width,height,useContentSize:true,enableLargerThanScreen:true,show:false,frame:false,transparent:true,backgroundColor:'#00000000',webPreferences:{offscreen:true,backgroundThrottling:false,sandbox:true,contextIsolation:true,nodeIntegration:false,partition:'liturgia-widget-capture'}});
 win.setContentSize(width,height);
 const e={win,signature,ready:false,last:0,waiting:false};entries.set(r.id,e);const wc=win.webContents;wc.setWindowOpenHandler(()=>({action:'deny'}));wc.on('will-navigate',ev=>ev.preventDefault());wc.setFrameRate(15);
 function flush(){if(entries.get(r.id)!==e||!e.ready||e.waiting||!e.pending)return;const delay=Math.max(0,100-(Date.now()-e.last));if(delay){if(!e.timer)e.timer=setTimeout(()=>{e.timer=null;flush();},delay);return;}const image=e.pending;e.pending=null;e.last=Date.now();e.waiting=true;send({id:r.id,png:image.toPNG()});}
 e.flush=flush;
 wc.on('paint',(_event,_dirty,image)=>{if(entries.get(r.id)!==e||!e.ready)return;e.pending=image;flush();});
 const load=w.mode==='independent'?win.loadFile(path.join(__dirname,'local-widget.html'),{query:{config:JSON.stringify(w),imageUrl:require('./widgetImagePath').url(w.design?.background?.imagePath,app.getPath('userData'))}}):win.loadURL(new URL('?t=1&c=1',instance.url).href);
 Promise.resolve(load).then(async()=>{if(entries.get(r.id)!==e)return;win.setContentSize(width,height);if(w.mode==='follow')await wc.insertCSS('html,body{background:transparent!important}#bg-canvas,#text-canvas,#gif-bg,#mirror-img,#status{visibility:hidden!important}');if(entries.get(r.id)!==e)return;e.ready=true;wc.invalidate();}).catch(()=>{if(entries.get(r.id)===e)drop(r.id);});
 }
 for(const id of entries.keys())if(!keep.has(id))drop(id);
 }
 return {sync,ack(id){const e=entries.get(id);if(e){e.waiting=false;e.flush();}},stop(){for(const id of entries.keys())drop(id);}};
}
module.exports={createWidgetCapture};
