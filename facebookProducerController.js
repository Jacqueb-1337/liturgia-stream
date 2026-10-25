'use strict';

// Facebook Producer is a normal browser window. Closing it hides the same
// WebContents rather than destroying the signed-in page or interrupting RTMP.
const { BrowserWindow, app, shell, clipboard } = require('electron');
const fs = require('fs');
const path = require('path');
const { inspectProducerReception } = require('./facebookProducerIngest');
const { installProducerGuide } = require('./facebookProducerGuide');
const { isProducerUrl, hasProducerSessionId } = require('./facebookProducerSessionUrl');
const HOME = 'https://www.facebook.com/live/producer/v2/';
const PRODUCER_TTL_MS = 4 * 60 * 60 * 1000;
let popup = null;
let activeSourceId = null;
let lastProducerUrl = HOME;
let allowWindowDestruction = false;
let inspectTimer = null;
let receptionState = 'unknown';
let onReceptionState = null;
const savedPath = () => path.join(app.getPath('userData'), 'facebook-producer-url.json');

function readUrls() {
  try {
    const value = JSON.parse(fs.readFileSync(savedPath(), 'utf8'));
    return value?.bySource && typeof value.bySource === 'object' ? value.bySource : {};
  } catch (_) { return {}; }
}
function hasValidProducerSession(sourceId) {
  if (!sourceId) return false;
  const entry = readUrls()[sourceId];
  return !!entry && hasProducerSessionId(entry.url) && Number.isFinite(entry.savedAt) &&
    Date.now() >= entry.savedAt && Date.now() - entry.savedAt < PRODUCER_TTL_MS;
}
function recordUrl(url) {
  if (!hasProducerSessionId(url)) return;
  lastProducerUrl = url;
  if (!activeSourceId) return;
  try {
    const existing = readUrls();
    if (existing[activeSourceId]?.url !== url)
      fs.writeFileSync(savedPath(), JSON.stringify({bySource:{
        ...existing, [activeSourceId]:{url,savedAt:Date.now()}
      }}), {mode:0o600});
  } catch (error) {
    console.warn('[Liturgia Producer] Could not save Producer URL:', error.code || error.message);
  }
}
function emitReception(state) {
  if (!['unknown','awaiting','receiving','broadcasting','broadcasting-preview-error','preview-error'].includes(state) ||
      state === receptionState) return;
  receptionState = state;
  if (activeSourceId && typeof onReceptionState === 'function')
    onReceptionState(activeSourceId, state);
}
function inspectProducer() {
  const win = popup;
  if (!win || win.isDestroyed() || !isProducerUrl(win.webContents.getURL())) return;
  void win.webContents.executeJavaScript('('+inspectProducerReception.toString()+')()', true)
    .then(state => { if (popup === win && !win.isDestroyed()) emitReception(state); })
    .catch(() => emitReception('unknown'));
}
function stopInspection() {
  if (inspectTimer !== null) clearInterval(inspectTimer);
  inspectTimer = null;
}
app.on('before-quit', () => { allowWindowDestruction = true; stopInspection(); });

function getActiveSourceId() { return activeSourceId; }
function isActiveProducerSender(sender) {
  return !!popup && !popup.isDestroyed() && popup.webContents === sender &&
    isProducerUrl(popup.webContents.getURL());
}
async function readProducerPageKey(sourceId) {
  if (sourceId !== activeSourceId || !popup || popup.isDestroyed())
    throw new Error('Open Facebook Producer for this destination first.');
  const contents=popup.webContents;
  // Prefer the page's current stream-key input when available.
  let key=await contents.executeJavaScript(`(() => {
    for (const field of document.querySelectorAll('input,textarea')) {
      const context=[
        field.getAttribute('aria-label'),field.getAttribute('placeholder'),
        field.name,field.id,field.closest('label')?.textContent,
        field.parentElement?.parentElement?.innerText?.slice(0,140)
      ].filter(Boolean).join(' ');
      const value=String(field.value || '').trim();
      if (/stream\\s*key/i.test(context) && value.length>=12 && value.length<=1024)
        return value;
    }
    return '';
  })()`,true);
  if (!key) {
    // Meta frequently puts Copy behind a custom React control. Invoke its
    // existing handler, capture only the *changed* clipboard, then restore.
    const before=clipboard.readText();
    const clicked=await contents.executeJavaScript(`(() => {
      const copy=[...document.querySelectorAll('button,[role="button"]')].find(el =>
        el.dataset.liturgiaPatched==='true' && el.getAttribute('aria-label')==='Use this key');
      if (!copy) return false;
      copy.dataset.liturgiaAllowOriginal='true';
      try { copy.click(); } finally { delete copy.dataset.liturgiaAllowOriginal; }
      return true;
    })()`,true);
    if (clicked) {
      await new Promise(resolve=>setTimeout(resolve,500));
      const value=clipboard.readText().trim();
      if (value!==before && value.length>=12 && value.length<=1024) {
        key=value;
        if (clipboard.readText()===value) clipboard.writeText(before);
      }
    }
  }
  if (!key) throw new Error('Facebook did not expose a readable stream key. Copy it manually into Stream Setup.');
  return key;
}

function updateFacebookProducer(status) {
  // Never let FFmpeg's progress claim to prove Facebook reception.
  if (status?.sourceId !== activeSourceId) return;
  if (status.state === 'stopped' || status.state === 'reconnecting')
    emitReception('unknown');
}
function closeFacebookProducer(sourceId = null) {
  if (sourceId && sourceId !== activeSourceId) return false;
  const win = popup;
  if (!win || win.isDestroyed()) return false;
  stopInspection();
  win.destroy(); // Explicit deletion/switch/quit, not clicking the X button.
  return true;
}
function openFacebookProducer(mainWindow, options = {}) {
  const requestedSourceId = options.sourceId || activeSourceId;
  if (!requestedSourceId) throw new Error('Choose a Facebook destination first.');
  if (popup && !popup.isDestroyed() && requestedSourceId !== activeSourceId)
    closeFacebookProducer();
  activeSourceId = requestedSourceId;
  if (typeof options.onIngestionState === 'function') onReceptionState = options.onIngestionState;
  if (popup && !popup.isDestroyed()) {
    popup.show();
    popup.focus();
    inspectProducer();
    return popup;
  }
  receptionState = 'unknown';
  lastProducerUrl = hasValidProducerSession(activeSourceId) ? readUrls()[activeSourceId].url : HOME;
  const win = new BrowserWindow({
    show:true, width:1100, height:850, minWidth:780, minHeight:580,
    parent:mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined,
    title:'Facebook Live Producer', backgroundColor:'#111b25', autoHideMenuBar:true,
    webPreferences:{
      partition:'persist:liturgia-facebook', contextIsolation:true, sandbox:true,
      preload:path.join(__dirname,'facebookProducerPreload.js'),
      nodeIntegration:false, backgroundThrottling:false
    }
  });
  popup = win;
  inspectTimer = setInterval(inspectProducer, 2500);
  inspectTimer.unref?.();
  const enhance=async()=>{
    if (win.isDestroyed() || !isProducerUrl(win.webContents.getURL())) return;
    try { await win.webContents.executeJavaScript('('+installProducerGuide.toString()+')()',true); }
    catch (_) { /* Facebook can navigate before the document is ready. */ }
  };
  win.webContents.on('did-finish-load', () => {
    recordUrl(win.webContents.getURL());
    void enhance();
    inspectProducer();
  });
  win.webContents.on('did-navigate-in-page', (_event,url) => {
    recordUrl(url); void enhance(); inspectProducer();
  });
  win.webContents.on('did-navigate', (_event,url) => recordUrl(url));
  win.webContents.on('will-navigate', (event,url) => {
    try {
      const u = new URL(url);
      if (u.protocol !== 'https:' || !/(^|\.)facebook\.com$/i.test(u.hostname)) {
        event.preventDefault();
        if (u.protocol === 'https:') void shell.openExternal(url);
      }
    } catch (_) { event.preventDefault(); }
  });
  win.webContents.setWindowOpenHandler(({url}) => {
    if (isProducerUrl(url)) void win.loadURL(url);
    else if (/^https:\/\//i.test(url)) void shell.openExternal(url);
    return {action:'deny'};
  });
  win.on('close', event => {
    if (!allowWindowDestruction) {
      event.preventDefault();
      win.hide(); // Keep page and authentication alive without interaction.
    }
  });
  win.on('closed', () => {
    stopInspection();
    if (popup === win) {
      const previous = activeSourceId;
      popup = null;
      activeSourceId = null;
      receptionState = 'unknown';
      if (previous && typeof onReceptionState === 'function')
        onReceptionState(previous, 'unknown');
    }
  });
  void win.loadURL(lastProducerUrl).catch(() => {
    if (!win.isDestroyed() && lastProducerUrl !== HOME) void win.loadURL(HOME);
  });
  return win;
}
module.exports = {
  openFacebookProducer, closeFacebookProducer, updateFacebookProducer,
  getActiveSourceId, isActiveProducerSender, readProducerPageKey,
  hasValidProducerSession, isProducerUrl
};
