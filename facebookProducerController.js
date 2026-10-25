'use strict';
const { BrowserWindow, app, shell, clipboard } = require('electron');
const fs = require('fs');
const path = require('path');
const { installProducerGuide } = require('./facebookProducerGuide');
const { inspectProducerReception } = require('./facebookProducerIngest');
const { isProducerUrl, hasProducerSessionId } = require('./facebookProducerSessionUrl');
const HOME = 'https://www.facebook.com/live/producer/v2/';
let popup = null;
let activeMode = 'connect';
let automationEnabled = true;
let activeSourceId = null;
let isConnected = false;
let lastProducerUrl = HOME;
let allowWindowDestruction = false;
let producerOutputActive = false;
let hideTimer = null;
let inspectTimer = null;
let ingestionState = 'unknown';
let onIngestionState = null;
let publisherState = 'offline';
function setIngestionState(next) {
  if (!['confirmed', 'awaiting', 'unknown'].includes(next) || next === ingestionState) return;
  ingestionState = next;
  isConnected = publisherState === 'live' && ingestionState === 'confirmed';
  if (typeof onIngestionState === 'function' && activeSourceId) onIngestionState(activeSourceId, ingestionState);
  pushState();
}
function inspectProducer() {
  const win = popup;
  if (!win || win.isDestroyed() || !isProducerUrl(win.webContents.getURL())) return;
  void win.webContents.executeJavaScript('('+inspectProducerReception.toString()+')()',true)
    .then(state => {
      if (popup === win && !win.isDestroyed()) setIngestionState(state);
    }).catch(() => {});
}
function stopInspection() {
  if (inspectTimer !== null) clearInterval(inspectTimer);
  inspectTimer = null;
}
const HIDE_AFTER_LIVE_MS = 12000;
function clearHideTimer() { if (hideTimer !== null) clearTimeout(hideTimer); hideTimer = null; }
app.on('before-quit', () => { allowWindowDestruction = true; clearHideTimer(); stopInspection(); });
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
function isFacebookReceptionConfirmed(sourceId) {
  return !!sourceId && sourceId === activeSourceId && ingestionState === 'confirmed' && publisherState === 'live';
}
function isActiveProducerSender(sender) {
  return !!popup && !popup.isDestroyed() && popup.webContents === sender;
}
async function readProducerPageKey(sourceId) {
  if (sourceId !== activeSourceId || !popup || popup.isDestroyed())
    throw new Error('Open Facebook Producer for this destination before choosing its page key.');
  // Only inspect Meta's stream-key field. The value never crosses to the
  // renderer, the console, or the diagnostics channel.
  let key = await popup.webContents.executeJavaScript(`(() => {
    const inputs = [...document.querySelectorAll('input,textarea')];
    for (const field of inputs) {
      const parent = field.closest('label') || field.parentElement?.parentElement;
      const text = [field.getAttribute('aria-label'),field.getAttribute('placeholder'),
        field.id,field.name,parent?.innerText?.slice(0,180)].join(' ');
      const value = String(field.value || '').trim();
      if (/stream\\s*key/i.test(text) && value.length >= 12 && value.length <= 1024)
        return value;
    }
    return '';
  })()`, true);
  if (!key && clipboard) {
    // Facebook sometimes renders the key in a custom non-input control.
    // In that case explicitly invoke its Copy stream key button. A changed
    // clipboard is required so we never mistake unrelated old clipboard text
    // for the Facebook key. No key or clipboard contents are logged.
    const before = clipboard.readText();
    const clicked = await popup.webContents.executeJavaScript(`(() => {
      const controls = [...document.querySelectorAll('button,[role="button"]')];
      const copy = controls.find(button => {
        const label = (button.getAttribute('aria-label') || button.innerText || '').trim();
        const vicinity = button.parentElement?.parentElement?.innerText?.slice(0,180) || '';
        return /^copy stream key$/i.test(label) ||
          (/^copy$/i.test(label) && /stream\\s*key/i.test(vicinity));
      });
      if (!copy) return false;
      copy.click();
      return true;
    })()`, true);
    if (clicked) {
      await new Promise(resolve => setTimeout(resolve, 250));
      const copied = clipboard.readText().trim();
      if (copied !== before && copied.length >= 12 && copied.length <= 1024)
        key = copied;
    }
  }
  if (!key) throw new Error('Facebook did not expose a readable stream key. Copy the key in Producer and use Paste key instead.');
  return key;
}
function closeFacebookProducer(sourceId = null) {
  if (sourceId && sourceId !== activeSourceId) return false;
  clearHideTimer();
  stopInspection();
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
  activeMode = options.mode === 'manual' ? 'manual' : options.mode === 'publish' ? 'publish' : 'connect';
  automationEnabled = activeMode !== 'manual';
  activeSourceId = requestedSourceId;
  onIngestionState = typeof options.onIngestionState === 'function' ? options.onIngestionState : onIngestionState;
  if (popup && !popup.isDestroyed()) {
    clearHideTimer();
    if (automationEnabled) {
      popup.hide();
      if (isProducerUrl(popup.webContents.getURL())) {
        void popup.webContents.executeJavaScript('('+installProducerGuide.toString()+')()',true)
          .then(() => pushState()).catch(() => {});
      }
    } else { popup.show(); popup.focus(); pushState(); }
    return popup;
  }
  isConnected = false;
  producerOutputActive = false;
  ingestionState = 'unknown';
  publisherState = 'offline';
  recoverUrl();
  const win=new BrowserWindow({show:!automationEnabled,width:1100,height:850,minWidth:780,minHeight:580,
    parent:mainWindow&&!mainWindow.isDestroyed()?mainWindow:undefined,
    title:'Liturgia Stream · Facebook connection',backgroundColor:'#111b25',autoHideMenuBar:true,
    webPreferences:{partition:'persist:liturgia-facebook',contextIsolation:true,sandbox:true,nodeIntegration:false,
      backgroundThrottling:false,preload:path.join(__dirname,'facebookProducerPreload.js')}
  });
  popup=win;
  // Observe both hidden and manually opened Producer. The observer never
  // changes Facebook settings, clicks buttons, or reads stream keys.
  inspectTimer = setInterval(inspectProducer, 2500);
  inspectTimer.unref?.();
  const inject=async()=>{
    if(win.isDestroyed() || !isProducerUrl(win.webContents.getURL()))return;
    if (automationEnabled) {
      try {await win.webContents.executeJavaScript('('+installProducerGuide.toString()+')()',true);}catch (_){}
    }
    pushState();
  };
  win.webContents.on('did-finish-load',()=>{
    recordUrl(win.webContents.getURL());
    void inject();
    inspectProducer();
    if (isConnected) scheduleBackgroundHide();
  });
  // The FFmpeg publisher can become ready before Electron shows Producer.
  // In that case the original hide scheduling attempt does nothing; retry
  // when the native window actually becomes visible.
  win.on('show',()=>{if(isConnected) scheduleBackgroundHide();});
  win.webContents.on('did-navigate-in-page',(_e,url)=>{recordUrl(url);void inject();inspectProducer();});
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
    stopInspection();
    if(popup===win){
      const oldSource = activeSourceId;
      popup=null;activeSourceId=null;isConnected=false;producerOutputActive=false;
      ingestionState='unknown';publisherState='offline';
      if(oldSource && typeof onIngestionState === 'function') onIngestionState(oldSource,'unknown');
    }
  });
  void win.loadURL(lastProducerUrl).catch(()=>{if(!win.isDestroyed()&&lastProducerUrl!==HOME)void win.loadURL(HOME);});
  return win;
}
function pushState(){
  if(!popup||popup.isDestroyed())return;
  void popup.webContents.executeJavaScript('window.__liturgiaGuide?.setState('+JSON.stringify({mode:activeMode,connected:isConnected,automation:automationEnabled,publisherState})+')').catch(()=>{});
}
function updateFacebookProducer(status){
  if(!popup||popup.isDestroyed()||!status?.sourceId||status.sourceId!==activeSourceId)return;
  publisherState = status.state;
  if(status.state==='live'){
    producerOutputActive=true;
    // FFmpeg's progress counter does not prove Meta received the stream.
    isConnected = ingestionState === 'confirmed';
    if(isConnected) scheduleBackgroundHide();
  }else if(status.state==='reconnecting'||status.state==='connecting'){
    producerOutputActive=true;
    isConnected=false;
    setIngestionState('unknown');
    clearHideTimer();
  }else if(status.state==='stopped'){
    producerOutputActive=false;
    isConnected=false;
    setIngestionState('unknown');
    clearHideTimer();
  }
  pushState();
}
module.exports={openFacebookProducer,closeFacebookProducer,updateFacebookProducer,getActiveSourceId,isFacebookReceptionConfirmed,isActiveProducerSender,readProducerPageKey,isProducerUrl,hasValidProducerSession};
