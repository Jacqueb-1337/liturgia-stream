'use strict';
const { BrowserWindow, app, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { installProducerGuide } = require('./facebookProducerGuide');
const { isProducerUrl, hasProducerSessionId } = require('./facebookProducerSessionUrl');
const HOME = 'https://www.facebook.com/live/producer/v2/';
let popup = null;
let activeMode = 'connect';
let activeSourceId = null;
let isConnected = false;
let lastProducerUrl = HOME;
let allowWindowDestruction = false;
let producerOutputActive = false;
let hideTimer = null;
const HIDE_AFTER_LIVE_MS = 12000;
function clearHideTimer() { if (hideTimer !== null) clearTimeout(hideTimer); hideTimer = null; }
app.on('before-quit', () => { allowWindowDestruction = true; clearHideTimer(); });
const savedPath = () => path.join(app.getPath('userData'),'facebook-producer-url.json');
const PRODUCER_TTL_MS = 4 * 60 * 60 * 1000;
function hasValidProducerSession(sourceId) {
  if (!sourceId) return false;
  const entry = readUrls()[sourceId];
  return !!entry && typeof entry === 'object' && hasProducerSessionId(entry.url) &&
    Number.isFinite(entry.savedAt) && Date.now() - entry.savedAt >= 0 && Date.now() - entry.savedAt < PRODUCER_TTL_MS;
}
function readUrls() {
  try {const value=JSON.parse(fs.readFileSync(savedPath(),'utf8'));return value?.bySource && typeof value.bySource==='object' ? value.bySource : {};}
  catch (_) {return {};}
}
function recordUrl(url) {
  if (!hasProducerSessionId(url)) return;
  lastProducerUrl=url;
  if (!activeSourceId) return;
  try {
    const existing=readUrls();
    if (existing[activeSourceId]?.url === url) return;
    fs.writeFileSync(savedPath(),JSON.stringify({bySource:{...existing,[activeSourceId]:{url,savedAt:Date.now()}}}),{mode:0o600});
    console.info('[Liturgia Producer] Saved identified Producer URL for destination',activeSourceId);
  } catch (error) {
    console.warn('[Liturgia Producer] Could not save Producer URL:',error.code || error.message);
  }
}
function recoverUrl() {
  lastProducerUrl=HOME;
  const entry=activeSourceId && readUrls()[activeSourceId];
  if(hasValidProducerSession(activeSourceId))lastProducerUrl=entry.url;
  console.info('[Liturgia Producer] Restore destination URL:', activeSourceId,
    lastProducerUrl === HOME ? 'Producer setup page' : 'saved session URL');
}
function getActiveSourceId(){return activeSourceId;}
function closeFacebookProducer(sourceId = null) {
  if (sourceId && sourceId !== activeSourceId) return false;
  clearHideTimer();
  const win = popup;
  if (!win || win.isDestroyed()) return false;
  // Explicit disconnect releases the embedded web session and its resources.
  // A user closing the window while connecting only hides it instead.
  win.destroy();
  return true;
}
function scheduleBackgroundHide() {
  if (hideTimer !== null || !popup || popup.isDestroyed() ||
      !popup.isVisible() || activeMode !== 'connect') return;
  const win = popup;
  hideTimer = setTimeout(() => {
    hideTimer = null;
    if (popup === win && !win.isDestroyed() && producerOutputActive &&
        isConnected && activeMode === 'connect') win.hide();
  }, HIDE_AFTER_LIVE_MS);
  hideTimer.unref?.();
}
function openFacebookProducer(mainWindow, options = {}) {
  const requestedSourceId = options.sourceId || activeSourceId;
  // Never attach a different source to the previous source's live Producer page.
  if (popup && !popup.isDestroyed() && requestedSourceId !== activeSourceId) closeFacebookProducer();
  activeMode = options.mode === 'publish' ? 'publish' : 'connect';
  activeSourceId = requestedSourceId;
  if (popup && !popup.isDestroyed()) {
    clearHideTimer();
    popup.show(); popup.focus(); pushState();
    if (isConnected) scheduleBackgroundHide();
    return popup;
  }
  isConnected = false;
  producerOutputActive = false;
  recoverUrl();
  const win=new BrowserWindow({width:1100,height:850,minWidth:780,minHeight:580,
    parent:mainWindow&&!mainWindow.isDestroyed()?mainWindow:undefined,
    title:'Liturgia Stream · Facebook connection',backgroundColor:'#111b25',autoHideMenuBar:true,
    webPreferences:{partition:'persist:liturgia-facebook',contextIsolation:true,sandbox:true,nodeIntegration:false,
      backgroundThrottling:false,preload:path.join(__dirname,'facebookProducerPreload.js')}
  });
  popup=win;
  const inject=async()=>{
    if(win.isDestroyed() || !isProducerUrl(win.webContents.getURL()))return;
    try {await win.webContents.executeJavaScript('('+installProducerGuide.toString()+')()',true);}catch (_){}
    pushState();
  };
  win.webContents.on('did-finish-load',()=>{
    recordUrl(win.webContents.getURL());
    void inject();
    if (isConnected) scheduleBackgroundHide();
  });
  // The FFmpeg publisher can become ready before Electron shows Producer.
  // In that case the original hide scheduling attempt does nothing; retry
  // when the native window actually becomes visible.
  win.on('show',()=>{if(isConnected) scheduleBackgroundHide();});
  win.webContents.on('did-navigate-in-page',(_e,url)=>{recordUrl(url);void inject();});
  win.webContents.on('did-navigate',(_e,url)=>recordUrl(url));
  win.webContents.on('will-navigate',(event,url)=>{
    try { const u=new URL(url);if(u.protocol!=='https:' || !/(^|\.)facebook\.com$/.test(u.hostname)) {event.preventDefault();if(u.protocol==='https:') void shell.openExternal(url);} }catch (_){event.preventDefault();}
  });
  win.webContents.setWindowOpenHandler(({url})=>{
    if(isProducerUrl(url))void win.loadURL(url);
    else if(/^https:\/\//.test(url))void shell.openExternal(url);
    return {action:'deny'};
  });
  win.on('close', event => {
    if (!allowWindowDestruction && producerOutputActive) {
      event.preventDefault();
      clearHideTimer();
      win.hide(); // Keep the existing Producer tab and session running.
    }
  });
  win.on('closed',()=>{
    clearHideTimer();
    if(popup===win){popup=null;activeSourceId=null;isConnected=false;producerOutputActive=false;}
  });
  void win.loadURL(lastProducerUrl).catch(()=>{if(!win.isDestroyed()&&lastProducerUrl!==HOME)void win.loadURL(HOME);});
  return win;
}
function pushState(){
  if(!popup||popup.isDestroyed())return;
  void popup.webContents.executeJavaScript('window.__liturgiaGuide?.setState('+JSON.stringify({mode:activeMode,connected:isConnected})+')').catch(()=>{});
}
function updateFacebookProducer(status){
  if(!popup||popup.isDestroyed()||!status?.sourceId||status.sourceId!==activeSourceId)return;
  if(status.state==='live'){
    producerOutputActive=true;
    isConnected=true;
    // Keep the DOM/session alive even if the visible window is dismissed.
    // Delay auto-hiding so Meta's preview has time to appear; users can
    // reopen the same tab at any time without a page reload.
    scheduleBackgroundHide();
  }else if(status.state==='reconnecting'||status.state==='connecting'){
    producerOutputActive=true;
    isConnected=false;
    clearHideTimer();
  }else if(status.state==='stopped'){
    producerOutputActive=false;
    isConnected=false;
    clearHideTimer();
  }
  pushState();
}
module.exports={openFacebookProducer,closeFacebookProducer,updateFacebookProducer,getActiveSourceId,isProducerUrl,hasValidProducerSession};
