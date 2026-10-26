'use strict';

// Facebook Producer is a normal browser window. Closing it hides the same
// WebContents rather than destroying the signed-in page or interrupting RTMP.
const { BrowserWindow, app, shell, clipboard } = require('electron');
const path = require('path');
const { inspectProducerReception } = require('./facebookProducerIngest');
const { installProducerGuide } = require('./facebookProducerGuide');
const { isProducerUrl } = require('./facebookProducerSessionUrl');
const { PRODUCER_HOME: HOME, isAllowedProducerNavigation, isUnavailableProducerPage } = require('./facebookProducerNavigation');
let popup = null;
let activeSourceId = null;
let allowWindowDestruction = false;
let inspectTimer = null;
let receptionState = 'unknown';
let onReceptionState = null;
const recoveringProducerWindows = new WeakSet();
function restoreProducerHome(win) {
  if (!win || win.isDestroyed() || popup !== win || recoveringProducerWindows.has(win)) return;
  // If the home page itself is unavailable, do not create a reload loop.
  if (win.webContents.getURL() === HOME) return;
  recoveringProducerWindows.add(win);
  emitReception('unknown');
  void Promise.resolve().then(() => {
    if (!win.isDestroyed()) return win.loadURL(HOME);
  }).catch(error => {
    console.warn('[Liturgia Producer] Failed to return to Producer:', error.message);
  }).finally(() => recoveringProducerWindows.delete(win));
}
// Only keep the currently loaded page for the life of this Electron window.
// Old broadcast URLs can expire or be deleted, so never persist/reload them
// across application launches. The isolated Facebook partition retains login.
function hasProducerWindow(sourceId) {
  // Window existence is intentionally independent of its URL and visibility.
  // A hidden Producer navigating through Facebook login is still an active
  // session, and must not cause another background window or repeated prompt.
  return Boolean(sourceId && sourceId === activeSourceId && popup && !popup.isDestroyed());
}
function hasValidProducerSession(sourceId) {
  return hasProducerWindow(sourceId) && isProducerUrl(popup.webContents.getURL());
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
  const script='(() => ({state:('+inspectProducerReception.toString()+')(), unavailable:('+
    isUnavailableProducerPage.toString()+')(document.body?.innerText || "")}))()';
  void win.webContents.executeJavaScript(script, true)
    .then(result => {
      if (popup !== win || win.isDestroyed()) return;
      if (result?.unavailable) {
        restoreProducerHome(win);
        return;
      }
      emitReception(result?.state || 'unknown');
    })
    .catch(() => { if (popup === win && !win.isDestroyed()) emitReception('unknown'); });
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
  const headless = options.mode === 'headless';
  if (typeof options.onIngestionState === 'function') onReceptionState = options.onIngestionState;
  if (popup && !popup.isDestroyed()) {
    if (!isAllowedProducerNavigation(popup.webContents.getURL())) restoreProducerHome(popup);
    if (!headless) { popup.show(); popup.focus(); }
    inspectProducer();
    return popup;
  }
  receptionState = 'unknown';
  const win = new BrowserWindow({
    show:!headless, width:1100, height:850, minWidth:780, minHeight:580,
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
  function handleLoadedPage(url) {
    if (!isAllowedProducerNavigation(url)) {
      restoreProducerHome(win);
      return;
    }
    if (isProducerUrl(url)) {
      void enhance();
      inspectProducer();
    }
  }
  win.webContents.on('did-finish-load', () => handleLoadedPage(win.webContents.getURL()));
  // Facebook often changes routes via history.pushState, not normal navigation.
  win.webContents.on('did-navigate-in-page', (_event,url) => handleLoadedPage(url));
  win.webContents.on('did-navigate', (_event,url) => handleLoadedPage(url));
  function guardNavigation(event,url) {
    if (isAllowedProducerNavigation(url)) return;
    event.preventDefault();
    // Keep this window reserved for Producer. An external destination can
    // open in the normal browser without replacing this retained session.
    try {
      const u=new URL(url);
      if (u.protocol==='https:' && !/(^|\.)facebook\.com$/i.test(u.hostname))
        void shell.openExternal(url);
    } catch (_) {}
    restoreProducerHome(win);
  }
  win.webContents.on('will-navigate', guardNavigation);
  win.webContents.on('will-redirect', guardNavigation);
  win.webContents.setWindowOpenHandler(({url}) => {
    if (isProducerUrl(url)) void win.loadURL(url);
    else {
      try {
        const external = new URL(url);
        if (external.protocol === 'https:' && !/(^|\.)facebook\.com$/i.test(external.hostname))
          void shell.openExternal(url);
      } catch (_) {}
    }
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
  void win.loadURL(HOME).catch(error => {
    console.warn('[Liturgia Producer] Could not open Producer home:', error.message);
  });
  return win;
}
module.exports = {
  openFacebookProducer, closeFacebookProducer, updateFacebookProducer,
  getActiveSourceId, isActiveProducerSender, readProducerPageKey,
  hasProducerWindow, hasValidProducerSession, isProducerUrl
};
