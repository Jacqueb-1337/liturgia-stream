'use strict';
const {BrowserWindow,session,shell,Menu}=require('electron');
function safeWebUrl(value){
  try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password?u.href:null;}catch{return null;}
}
function authPage(value){
  try{const u=new URL(value);return /(?:^|\/)(?:login|log-in|signin|sign-in|oauth|authorize|authorization)(?:\/|$)/i.test(u.pathname)||/^(accounts\.google\.com|login\.microsoftonline\.com)$/i.test(u.hostname);}
  catch{return false;}
}
function restreamPageTarget(page){
  switch(page){
    case 'facebook-privacy':return {url:'https://www.facebook.com/settings?tab=business_tools',external:true};
    case 'signup':return {url:'https://restream.io/signup',external:true};
    case 'channels':return {url:'https://app.restream.io/channels',external:true};
    case 'chat':return {url:'https://chat.restream.io/',external:false};
    default:return {url:'https://app.restream.io/home',external:true};
  }
}
function highlightDestination(label){
  if(location.origin!=='https://app.restream.io'||!/^\/channels\/?$/.test(location.pathname))return false;
  const normalize=s=>String(s||'').trim().replace(/\s+/g,' ').toLowerCase();
  const matches=[...document.querySelectorAll('span,div,p,strong,a')].filter(e=>e.childElementCount===0&&normalize(e.textContent)===normalize(label)&&e.getClientRects().length);
  if(matches.length!==1)return false;
  const element=matches[0],row=element.closest('[role=row],tr,li,[role=listitem]')||element;
  row.scrollIntoView({block:'center',behavior:'smooth'});
  row.style.outline='3px solid #f5b942';row.style.outlineOffset='4px';
  return true;
}
let webSession;const windows=new Set();
function openWebWindow(value,{parent,label}={}){
  const url=safeWebUrl(value);if(!url||windows.size>=8)return false;
  if(!webSession){
    webSession=session.fromPartition('persist:liturgia-web-links');
    webSession.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false));
    webSession.setPermissionCheckHandler(()=>false);
  }
  const win=new BrowserWindow({parent,width:1060,height:780,minWidth:640,minHeight:480,title:'Liturgia Stream | Web',webPreferences:{session:webSession,contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true,webviewTag:false}});
  windows.add(win);win.on('closed',()=>windows.delete(win));
  const external=()=>shell.openExternal(url).catch(()=>{});
  if(process.platform!=='darwin')win.setMenu(Menu.buildFromTemplate([{label:'Page',submenu:[{label:'Open in system browser',accelerator:'Ctrl+O',click:external},{label:'Reload',role:'reload'},{label:'Close',role:'close'}]}]));
  const wc=win.webContents;
  const title=()=>{try{win.setTitle('Liturgia Stream | '+new URL(wc.getURL()||url).hostname+' | '+(process.platform==='darwin'?'Cmd':'Ctrl')+'+O: Open in browser');}catch{}};
  wc.on('page-title-updated',e=>{e.preventDefault();title();});
  wc.on('before-input-event',(e,input)=>{if(input.type==='keyDown'&&(input.control||input.meta)&&input.key.toLowerCase()==='o'){e.preventDefault();void external();}});
  const navigate=(e,next)=>{if(!safeWebUrl(next))e.preventDefault();};
  wc.on('will-navigate',navigate);wc.on('will-redirect',navigate);
  wc.on('will-attach-webview',e=>e.preventDefault());
  wc.setWindowOpenHandler(({url:next})=>{if(safeWebUrl(next))openWebWindow(next,{parent});return {action:'deny'};});

  let attempts=0,timer=null,navigationGeneration=0;
  function stopHighlight(){if(timer)clearTimeout(timer);timer=null;}
  function highlight(){
    stopHighlight();if(!label||win.isDestroyed()||attempts++>=20)return;
    const current=wc.getURL(),generation=navigationGeneration;
    if(!current.startsWith('https://app.restream.io/channels')||authPage(current))return;
    wc.executeJavaScriptInIsolatedWorld(1001,[{code:'('+highlightDestination.toString()+')('+JSON.stringify(label)+')'}]).then(found=>{if(!found&&!win.isDestroyed()&&generation===navigationGeneration)timer=setTimeout(highlight,500);}).catch(()=>{});
  }
  wc.on('did-finish-load',()=>{title();attempts=0;highlight();});
  wc.on('did-navigate-in-page',()=>{title();attempts=0;highlight();});
  wc.on('did-start-navigation',()=>{navigationGeneration++;stopHighlight();});
  wc.on('did-fail-load',(_e,code,_desc,_url,isMainFrame)=>{if(isMainFrame&&code!==-3&&!win.isDestroyed())win.setTitle('Page unavailable | Open in browser with Ctrl/Cmd+O');});
  win.on('closed',stopHighlight);
  win.loadURL(url).catch(()=>{});return true;
}
module.exports={openWebWindow,safeWebUrl,authPage,highlightDestination,restreamPageTarget};
