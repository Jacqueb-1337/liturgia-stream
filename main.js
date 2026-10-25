const { app, BrowserWindow, ipcMain, session, safeStorage, dialog } = require('electron');
const { createSettingsStore } = require('./settingsStore');
const { executableCandidates, probeFirstAvailable, buildRtmpUrl } = require('./ffmpegRuntime');
const { MultiOutputManager } = require('./multiOutputManager');
const { openFacebookProducer, closeFacebookProducer, updateFacebookProducer, getActiveSourceId, isFacebookReceptionConfirmed, isActiveProducerSender, readProducerPageKey, hasValidProducerSession } = require('./facebookProducerController');
const { createUpdateService } = require('./updateService');
const { autoUpdater } = require('electron-updater');
const { applyRenderingGpuPreference } = require('./windowsGpuPreference');

const { Bonjour } = require('bonjour-service');
const os = require('os');
const net = require('net');
const http = require('http');
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');

let mainWindow = null;
let bonjour = null;
let browser = null;
const discovered = new Map();
const publicInstances = () => [...discovered.values()].map(({ styleToken, ...instance }) => instance);
let settingsStore = null;
let encoderProbe = null;
let outputManager = null;
let updateService = null;
let quitAfterOutputStopped = false;
const targetServerById = new Map();
const facebookPromptedAt = new Map();

function getEncoderInfo() {
  if (!encoderProbe) {
    encoderProbe = probeFirstAvailable(executableCandidates({
      platform: process.platform,
      configuredPath: process.env.LITURGIA_FFMPEG_PATH,
      resourcesPath: process.resourcesPath,
      appPath: __dirname,
      chocolateyRoot: process.env.ChocolateyInstall || 'C:\\ProgramData\\chocolatey'
    }));
  }
  return encoderProbe;
}

function publishDiscovery() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('worship:instances', publicInstances());
  }
}

function normalizeService(service) {
  const addresses = Array.isArray(service.addresses) ? service.addresses : [];
  const address = addresses.find((item) => net.isIPv4(item) && !item.startsWith('169.254.'))
    || service.host;
  if (!address || !Number.isInteger(service.port)) return null;

  const displayId = String((service.txt && service.txt.displayId) ?? '');
  const key = `${service.name}|${displayId}|${service.port}`;
  return {
    key,
    name: service.name || 'Liturgia Worship',
    displayId,
    address,
    port: service.port,
    version: String((service.txt && service.txt.version) || ''),
    url: `http://${address}:${service.port}/`,
    programStreamUrl: displayId === '0' ? `ws://${address}:${service.port}/program-stream` : null,
    styleAvailable: displayId === '0' && !!service.txt?.styleToken,
    styleToken: displayId === '0' ? String(service.txt?.styleToken || '') : ''
  };
}

function requestWorshipStyles(key, method, styles) {
  const instance = discovered.get(key);
  if (!instance?.styleToken || instance.displayId !== '0') {
    return Promise.reject(new Error('This Worship instance does not support LAN style editing.'));
  }
  const body = styles ? JSON.stringify(styles) : '';
  return new Promise((resolve, reject) => {
    const request = http.request({
      hostname: instance.address,
      port: instance.port,
      path: '/program-styles',
      method,
      timeout: 5000,
      headers: {
        'X-Liturgia-Stream-Token': instance.styleToken,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body)
      }
    }, (response) => {
      let result = '';
      response.on('data', (chunk) => {
        result += chunk;
        if (result.length > 32768) response.destroy(new Error('Worship style response is too large.'));
      });
      response.on('end', () => {
        try {
          const parsed = JSON.parse(result);
          if (response.statusCode !== 200) throw new Error(parsed.error || 'Could not edit Worship styles.');
          resolve(parsed.styles);
        } catch (error) { reject(error); }
      });
      response.on('error', reject);
    });
    request.on('timeout', () => request.destroy(new Error('Worship did not respond.')));
    request.on('error', reject);
    request.end(body);
  });
}

function requestWorshipDisplayProfiles(key,method='GET',id=null,body=null) {
  const instance=discovered.get(key);
  if(!instance?.styleToken||instance.displayId!=='0') {
    return Promise.reject(new Error('Connect the primary Liturgia Worship Program instance to edit display profiles.'));
  }
  const encoded=id?'/'+encodeURIComponent(id):'';
  const payload=body?JSON.stringify(body):'';
  return new Promise((resolve,reject)=>{
    const request=http.request({
      hostname:instance.address,port:instance.port,
      path:'/program-displays'+encoded,method,timeout:6000,
      headers:{'X-Liturgia-Stream-Token':instance.styleToken,
        'Content-Type':'application/json','Content-Length':Buffer.byteLength(payload)}
    },response=>{
      let result='';
      response.on('data',chunk=>{
        result+=chunk;
        if(result.length>4*1024*1024)response.destroy(new Error('Display profile response was too large.'));
      });
      response.on('end',()=>{
        try{
          const parsed=JSON.parse(result);
          if(response.statusCode!==200){
            const error=new Error(parsed.error||'Could not synchronize Program displays.');
            error.status=response.statusCode;throw error;
          }
          resolve(parsed.displays||[]);
        }catch(error){reject(error)}
      });
      response.on('error',reject);
    });
    request.on('timeout',()=>request.destroy(new Error('Liturgia Worship did not respond.')));
    request.on('error',reject);
    request.end(payload);
  });
}

function startDiscovery() {
  if (browser) browser.stop();
  if (bonjour) bonjour.destroy();
  discovered.clear();
  bonjour = new Bonjour((error) => console.warn('[discovery] mDNS error:', error.message));
  browser = bonjour.find({ type: 'liturgia-display', protocol: 'tcp' });
  browser.on('up', (service) => {
    const item = normalizeService(service);
    if (!item) return;
    discovered.set(item.key, item);
    publishDiscovery();
  });
  browser.on('down', (service) => {
    const item = normalizeService(service);
    if (item) discovered.delete(item.key);
    else {
      for (const [key, known] of discovered) {
        if (known.name === service.name) discovered.delete(key);
      }
    }
    publishDiscovery();
  });
  browser.start();
  publishDiscovery();
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 840,
    minHeight: 600,
    backgroundColor: '#181a1b',
    title: 'Liturgia Stream',
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  });
  mainWindow.loadFile(path.join(__dirname, 'index.html'));
  mainWindow.on('closed', () => {
    mainWindow = null;
    // A hidden Producer window still counts as an Electron window. Make sure
    // closing the primary application quits normally on Windows/Linux.
    if (process.platform !== 'darwin') app.quit();
  });
}

app.whenReady().then(() => {
  settingsStore = createSettingsStore(app.getPath('userData'), safeStorage);
  if (app.isPackaged && process.platform === 'win32') {
    // Windows applies GPU preference at process startup; this sets it for
    // the next launch and never changes a shared development electron.exe.
    void settingsStore.load().then(config => config.output.renderingGpuPreference === 'system' ? null :
      applyRenderingGpuPreference(config.output.renderingGpuPreference,
        {packaged:true,executablePath:process.execPath})).catch(error =>
      console.warn('[Stream GPU]', error.message));
  }
  outputManager = new MultiOutputManager();
  const diagnosticLog = (category, details = {}) => {
    const safe = JSON.parse(JSON.stringify(details, (key, value) => {
      if (/key|token|secret|password|outputUrl/i.test(key)) return '[REDACTED]';
      if (typeof value === 'string') return value.replace(/rtmps?:\/\/\S+/gi, '[stream destination]').replace(/FB-[\w?&=%.-]+/gi, '[stream key]');
      return value;
    }));
    const event = { timestamp: new Date().toISOString(), category, ...safe };
    console.log('[Stream diagnostics]', event);
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('stream:diagnostics', event);
  };
  outputManager.on('diagnostic', ({category, ...details}) => diagnosticLog(category, details));
  ipcMain.handle('stream:diagnostic', (_event, category, details) => diagnosticLog('renderer:' + String(category).slice(0,80), details));
  updateService = createUpdateService({
    updater: autoUpdater,
    app,
    // Fail closed on unknown/starting/stopping stream states.
    isStreaming: () => !outputManager || !['idle', 'stopped'].includes(outputManager.state),
    publish: (state) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('stream:update:status', state);
    }
  });
  ipcMain.handle('stream:update:get', () => updateService.snapshot());
  ipcMain.handle('stream:update:check', () => updateService.check());
  ipcMain.handle('stream:update:download', () => updateService.download());
  ipcMain.handle('stream:update:run', () => updateService.install());
  ipcMain.handle('stream:update:release', () => require('electron').shell.openExternal('https://github.com/Jacqueb-1337/liturgia-stream/releases/latest'));
  outputManager.on('status', (status) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('stream:output:status', status);
    updateFacebookProducer(status);
    if (status.state === 'reconnecting' && status.sourceId &&
        /facebook\.com/i.test(targetServerById.get(status.sourceId) || '') &&
        /error opening output|io error|end of file|closed|rejected|failed/i.test(status.error || '')) {
      const last = facebookPromptedAt.get(status.sourceId) || 0;
      if (Date.now() - last > 10 * 60 * 1000) {
        facebookPromptedAt.set(status.sourceId, Date.now());
        // Never open Producer automatically; the renderer displays a user-activated link.
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('stream:facebook:help', status.sourceId);
      }
    }
  });
  ipcMain.handle('stream:config:get', () => settingsStore.load());
  ipcMain.handle('stream:output:start', async (_event, ids = null) => {
    const [destinations, config, runtime] = await Promise.all([
      settingsStore.getDestinationCredentialsByIds(ids),
      settingsStore.load(),
      getEncoderInfo()
    ]);
    const mapped = destinations.map(({ id, name, server, streamKey }) => {
      targetServerById.set(id, server);
      return { id, name, outputUrl: buildRtmpUrl(server, streamKey) };
    });
    const starting = outputManager.start({ runtime, output: config.output, destinations: mapped });
    return starting;
  });
  ipcMain.handle('stream:output:chunk', (_event, data) => outputManager.writeChunk(data));
  ipcMain.handle('stream:output:stop', async (_event, id = null) => {
    await outputManager.stop(id);
    // Explicit user stop ends the corresponding hidden Producer session.
    if (id === null || id === getActiveSourceId()) closeFacebookProducer(id);
  });
  ipcMain.handle('stream:output:status:get', () => outputManager.snapshot());
  ipcMain.handle('stream:destination:save', (_event, item) => settingsStore.saveDestination(item));
  ipcMain.handle('stream:destination:delete', async (_event, id) => {
    await outputManager.stop(id);
    closeFacebookProducer(id);
    return settingsStore.deleteDestination(id);
  });
  ipcMain.handle('stream:quality:save', (_event, output) => settingsStore.saveOutput(output));
  ipcMain.handle('stream:rendering-gpu:apply', (_event, preference) =>
    applyRenderingGpuPreference(preference, {packaged:app.isPackaged,executablePath:process.execPath}));
  ipcMain.handle('stream:facebook:session', (_event, sourceId) => ({ valid: hasValidProducerSession(sourceId) }));
  ipcMain.handle('stream:facebook:open', (_event, mode = 'connect', sourceId = null) => {
    openFacebookProducer(mainWindow, { mode, sourceId,
      onIngestionState: (id, state) => {
        if (mainWindow && !mainWindow.isDestroyed())
          mainWindow.webContents.send('stream:facebook:ingestion-state', {sourceId:id,state});
      }
    });
    const id = getActiveSourceId();
    const actual = outputManager.snapshot().sources.find(source => source.id === id);
    if (actual) updateFacebookProducer({sourceId:id,state:actual.state});
    return true;
  });
  ipcMain.handle('stream:facebook:software-selected', () => {
    const id = getActiveSourceId();
    if (!id) return {ok:false,reason:'No Facebook destination selected.'};
    // Reconnect only this RTMPS publisher. Preserve the shared encoder and
    // all other active destinations, and do not publish the Facebook post.
    return outputManager.reconnectDestination(id, !isFacebookReceptionConfirmed(id));
  });
  ipcMain.handle('stream:facebook:cancel', async () => {
    const id=getActiveSourceId();
    if (id) await outputManager.stop(id);
    closeFacebookProducer(id);
    return true;
  });
  ipcMain.handle('stream:facebook:request-recovery', (event, reason) => {
    if (!isActiveProducerSender(event.sender)) return {ok:false};
    const sourceId = getActiveSourceId();
    const active = outputManager.snapshot().sources.find(item => item.id === sourceId);
    if (!sourceId || !active) return {ok:false};
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('stream:facebook:recovery-needed', {
        sourceId, reason: String(reason || 'Facebook has not accepted the connection.').slice(0,200)
      });
    }
    return {ok:true};
  });
  async function recoverFacebookKey(sourceId, suppliedKey) {
    if (!sourceId || sourceId !== getActiveSourceId())
      throw new Error('The Facebook Producer session is no longer linked to this destination.');
    const key = String(suppliedKey || '').trim();
    if (key.length < 12 || key.length > 1024 || /\s/.test(key) || /^https?:/i.test(key))
      throw new Error('The stream key appears invalid. Check the key from Facebook Producer.');
    const config = await settingsStore.load();
    const dest = config.destinations.find(d => d.id === sourceId);
    if (!dest) throw new Error('Facebook destination was not found.');
    const url = buildRtmpUrl(dest.server, key);
    // Restart only the Facebook RTMP publisher. Never stop the shared encoder
    // or the MediaRecorder while recovering a key.
    const active = outputManager.snapshot().sources.some(source => source.id === sourceId);
    if (!active && ['idle','stopped'].includes(outputManager.state))
      throw new Error('Connect the Facebook destination before recovering its key.');
    await settingsStore.saveDestination({ id:sourceId, name:dest.name, server:dest.server, streamKey:key });
    if (active) {
      const result = await outputManager.replaceDestination(sourceId, url);
      if (!result.ok) throw new Error(result.reason || 'Could not restart Facebook output.');
    } else {
      const runtime = await getEncoderInfo();
      await outputManager.start({runtime,output:config.output,destinations:[{id:sourceId,name:dest.name,outputUrl:url}]});
    }
    return {ok:true,state:'connecting'};
  }
  ipcMain.handle('stream:facebook:recover-pasted', (_event, id, key) => recoverFacebookKey(id,key));
  ipcMain.handle('stream:facebook:recover-page', async (_event, id) => {
    const key = await readProducerPageKey(id);
    return recoverFacebookKey(id,key);
  });
  ipcMain.handle('stream:encoder:info', async () => {
    const info = await getEncoderInfo();
    const cards = await new Promise(resolve => {
      if (process.platform !== 'win32') return resolve([]);
      const script = 'Get-CimInstance Win32_VideoController | Where-Object {$_.PNPDeviceID -like "PCI*"} | Select-Object Name,PNPDeviceID | ConvertTo-Json -Compress';
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
        {windowsHide:true,timeout:5000,maxBuffer:65536}, (err,stdout) => {
          if (err) return resolve([]);
          try {resolve([].concat(JSON.parse(stdout || '[]')));} catch (_) {resolve([]);}
        });
    });
    const adapter = (id) => cards.find(card => id === 'h264_amf' ? /VEN_1002/i.test(card.PNPDeviceID) :
      id === 'h264_nvenc' ? /VEN_10DE/i.test(card.PNPDeviceID) :
      id === 'h264_qsv' ? /VEN_8086/i.test(card.PNPDeviceID) : false);
    return {
      available: info.available,
      encoder: info.encoder ? info.encoder.label : null,
      supported: info.supported.map((item) => item.label),
      gpuOptions: info.supported.filter(item => item.id === 'libx264' || !cards.length || !!adapter(item.id))
        .map(item => ({id:item.id, label:adapter(item.id)?.Name || item.label})),
      error: info.error
    };
  });
  ipcMain.handle('stream:config:save', (_event, config) => settingsStore.save(config));
  ipcMain.handle('stream:scenes:save', (_event, scenes, activeSceneId) => settingsStore.saveScenes(scenes, activeSceneId));
  ipcMain.handle('stream:devices:save', (_event, devices) => settingsStore.saveDevices(devices));
  ipcMain.handle('stream:offline-frame:save', async (_event, id, dataUrl) => {
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{4,90}$/.test(id)) throw new Error('Invalid layer ID.');
    if (typeof dataUrl !== 'string' || !/^data:image\/webp;base64,/.test(dataUrl) || dataUrl.length > 9*1024*1024) throw new Error('Invalid offline frame.');
    const directory=path.join(app.getPath('userData'),'offline-program-frames');
    await fs.promises.mkdir(directory,{recursive:true});
    const bytes=Buffer.from(dataUrl.slice(dataUrl.indexOf(',')+1),'base64');
    if(bytes.length>6*1024*1024)throw new Error('Offline frame is too large.');
    await fs.promises.writeFile(path.join(directory,id+'.webp'),bytes);
    return true;
  });
  ipcMain.handle('stream:offline-frame:load', async (_event,id) => {
    if(typeof id!=='string'||!/^[a-zA-Z0-9_-]{4,90}$/.test(id))return null;
    try {
      const bytes=await fs.promises.readFile(path.join(app.getPath('userData'),'offline-program-frames',id+'.webp'));
      return bytes.length<=6*1024*1024?'data:image/webp;base64,'+bytes.toString('base64'):null;
    } catch(error){if(error.code==='ENOENT')return null;throw error}
  });
  ipcMain.handle('stream:image:choose', async () => {
    const selection = await dialog.showOpenDialog(mainWindow, { properties: ['openFile'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }] });
    return selection.canceled ? null : selection.filePaths[0];
  });
  ipcMain.handle('stream:image:read', async (_event, imagePath) => {
    if (typeof imagePath !== 'string' || !/\.(png|jpe?g|webp|gif)$/i.test(imagePath)) throw new Error('Choose a supported image.');
    const stat = await fs.promises.stat(imagePath);
    if (stat.size > 12 * 1024 * 1024) throw new Error('Choose an image smaller than 12 MB.');
    const mime = /\.png$/i.test(imagePath) ? 'image/png' : /\.webp$/i.test(imagePath) ? 'image/webp' : /\.gif$/i.test(imagePath) ? 'image/gif' : 'image/jpeg';
    return `data:${mime};base64,${(await fs.promises.readFile(imagePath)).toString('base64')}`;
  });
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission === 'media');
  });
  ipcMain.handle('worship:discover', () => {
    startDiscovery();
    return publicInstances();
  });
  ipcMain.handle('worship:refresh', () => {
    if (browser) browser.update();
    return publicInstances();
  });
  ipcMain.handle('worship:instances', () => publicInstances());
  ipcMain.handle('worship:profiles:list', (_event, key) => requestWorshipDisplayProfiles(key));
  ipcMain.handle('worship:profiles:create', (_event, key, data) => requestWorshipDisplayProfiles(key,'POST',null,data));
  ipcMain.handle('worship:profiles:update', (_event, key, id, data) => requestWorshipDisplayProfiles(key,'PUT',id,data));
  ipcMain.handle('worship:profiles:delete', (_event, key, id) => requestWorshipDisplayProfiles(key,'DELETE',id));
  ipcMain.handle('worship:styles:get', (_event, key) => requestWorshipStyles(key, 'GET'));
  ipcMain.handle('worship:styles:save', (_event, key, styles) => requestWorshipStyles(key, 'PUT', styles));
  createWindow();
  // Check quietly after the first window renders, and every six hours thereafter.
  mainWindow.webContents.once('did-finish-load', () => {
    const firstCheck = setTimeout(() => { void updateService.check(); }, 5000);
    firstCheck.unref?.();
  });
  const updateInterval = setInterval(() => { void updateService.check(); }, 6 * 60 * 60 * 1000);
  updateInterval.unref?.();
  startDiscovery();
});

app.on('before-quit', (event) => {
  if (!quitAfterOutputStopped && outputManager && !['idle', 'stopped'].includes(outputManager.state)) {
    event.preventDefault();
    void outputManager.stop().finally(() => {
      quitAfterOutputStopped = true;
      app.quit();
    });
    return;
  }
  if (browser) browser.stop();
  if (bonjour) bonjour.destroy();
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
app.on('activate', () => {
  // The hidden Producer BrowserWindow must not prevent macOS from reopening
  // the main Stream UI when the user activates the application.
  if (!mainWindow || mainWindow.isDestroyed()) createWindow();
});
