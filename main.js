const {openWebWindow,safeWebUrl}=require('./webWindow');
const {RestreamMonitor}=require('./restreamMonitor');
const {createRestreamClient}=require('./restreamAuth');
const { app, BrowserWindow, ipcMain, session, safeStorage, dialog } = require('electron');
const { createSettingsStore } = require('./settingsStore');
const { executableCandidates, probeFirstAvailable, buildRtmpUrl } = require('./ffmpegRuntime');
const { MultiOutputManager, RECORDING_ID } = require('./multiOutputManager');
const { analyzeEncodedSample } = require('./mediaSampleAnalyzer');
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
let wirelessServer = null;
const {createDiscovery,selectAddress}=require('./worshipDiscovery');
let discovery=null;
const discovered = new Map();
const publicInstances = () => [...discovered.values()].map(({ styleToken, ...instance }) => instance);
const widgetCapture=require('./widgetCapture').createWidgetCapture({getInstance:key=>discovered.get(key),send:frame=>{if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('widget:frame',frame);}});
ipcMain.on('widget:sync',(event,requests)=>{if(event.sender===mainWindow?.webContents)widgetCapture.sync(requests);});
ipcMain.on('widget:ack',(event,id)=>{if(event.sender===mainWindow?.webContents)widgetCapture.ack(id);});
let settingsStore = null;
let encoderProbe = null;
let outputManager = null;
let benchmarkSession = null, liveStartPending = false;
let updateService = null;
let quitAfterOutputStopped = false;

function getEncoderInfo() {
  if (!encoderProbe) {
    encoderProbe = probeFirstAvailable(executableCandidates({
      platform: process.platform,
      configuredPath: process.env.LITURGIA_FFMPEG_PATH,
      resourcesPath: process.resourcesPath,
      appPath: __dirname,
      chocolateyRoot: process.env.ChocolateyInstall || 'C:\\ProgramData\\chocolatey',
      localAppData: process.env.LOCALAPPDATA
    }), undefined, true).then(info=>{if(!info.available)encoderProbe=null;return info;},error=>{encoderProbe=null;throw error;});
  }
  return encoderProbe;
}

function publishDiscovery() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('worship:instances', publicInstances());
  }
}

function normalizeService(service) {
  const address=selectAddress(service);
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

function startDiscovery(){
  if(!discovery)discovery=createDiscovery({Bonjour,normalize:normalizeService,onChange:items=>{discovered.clear();for(const [key,item] of items)discovered.set(key,item);publishDiscovery();},onError:error=>console.warn('[discovery] mDNS error:',error.message)});
  discovery.start();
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
  mainWindow.webContents.setWindowOpenHandler(({url})=>{openWebWindow(url,{parent:mainWindow});return {action:'deny'};});
  mainWindow.webContents.on('will-navigate',(e,url)=>{e.preventDefault();if(safeWebUrl(url))openWebWindow(url,{parent:mainWindow});});
  mainWindow.loadFile(path.join(__dirname, 'index.html'));
  mainWindow.on('closed', () => {
    widgetCapture.stop(); wirelessServer?.stop();
    void benchmarkSession?.finish();
    mainWindow = null;
    if (process.platform !== 'darwin') app.quit();
  });
}

const dockPending=new Map();
ipcMain.on('stream:dock:result',(event,m)=>{if(event.sender!==mainWindow?.webContents)return;const p=dockPending.get(m?.id);if(!p)return;dockPending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(m.error)):p.resolve(m.result);});
function dockRequest(m){
 if(!mainWindow||mainWindow.isDestroyed())throw Error('Stream window unavailable');
 if(m.action==='focus'){mainWindow.show();mainWindow.focus();return {ok:true};}

 return new Promise((resolve,reject)=>{const id=require('crypto').randomUUID(),timer=setTimeout(()=>{dockPending.delete(id);reject(Error('Stream did not respond'));},['start','stop'].includes(m.action)?60000:3500);dockPending.set(id,{resolve:result=>{if(m.action==='edit-fx'){mainWindow.show();mainWindow.focus();}resolve(result);},reject,timer});mainWindow.webContents.send('stream:dock:request',{id,...m});});
}
const networkDock=require('./networkStreamControl').client({request:dockRequest,connected:async url=>{const r=await dockRequest({action:'status'});return r.programConnected&&r.programStreamUrl===url;},approve:async(code,url)=>{if(!mainWindow||mainWindow.isDestroyed())return false;const r=await dialog.showMessageBox(mainWindow,{type:'question',title:'Pair Worship controls',message:'Allow this Worship computer to control Stream?',detail:'Compare this code with the Worship computer: '+code+'\n'+new URL(url).hostname+'\nOnly allow if the codes match.',buttons:['Decline','Allow'],defaultId:0,cancelId:0});return r.response===1;}});
ipcMain.handle('stream:network-dock:select',(event,key)=>{if(event.sender!==mainWindow?.webContents)throw Error('Unauthorized');const instance=key?discovered.get(key):null;networkDock.select(instance?.programStreamUrl||'');});
app.whenReady().then(() => {
  app.once('will-quit',()=>networkDock.stop());
  const closeDock=require('./streamDockServer').startStreamDock({appData:app.getPath('appData'),request:dockRequest});app.once('will-quit',closeDock);
  settingsStore = createSettingsStore(app.getPath('userData'), safeStorage);
  if (app.isPackaged && process.platform === 'win32') {
    // Windows applies GPU preference at process startup; this sets it for
    // the next launch and never changes a shared development electron.exe.
    void settingsStore.load().then(config => config.output.renderingGpuPreference === 'system' ? null :
      applyRenderingGpuPreference(config.output.renderingGpuPreference,
        {packaged:true,executablePath:process.execPath})).catch(error =>
      console.warn('[Stream GPU]', error.message));
  }
  const wirelessOptions={userData:app.getPath('userData'),fetchImpl:(url,options)=>require('electron').net.fetch(url,options),dialog,window:()=>mainWindow,notify:m=>{if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('wireless:signal',m);}};
  const localWireless=process.argv.includes('--wireless-local-test');
  wirelessServer=localWireless?require('./wirelessCameraServer').createWirelessCameraServer(wirelessOptions):require('./wirelessCameraHosted').createHostedCameraServer(wirelessOptions);
  const wirelessIpc=(name,fn)=>ipcMain.handle('wireless:'+name,(event,arg)=>{if(event.sender!==mainWindow?.webContents)throw Error('Unauthorized');return fn(arg);});
  wirelessIpc('status',()=>wirelessServer.status());
  wirelessIpc('start',()=>wirelessServer.start());
  wirelessIpc('configure',arg=>wirelessServer.configure?.(arg)??wirelessServer.start());
  wirelessIpc('export-root',()=>wirelessServer.exportRoot?.()??false);
  wirelessIpc('slots',arg=>wirelessServer.setSlots(arg));
  wirelessIpc('send',arg=>wirelessServer.signal(arg));
  wirelessIpc('qr',url=>{if(typeof url!=='string'||url.length>1024||!url.startsWith(wirelessServer.status().url+'/#')||!wirelessServer.status().url)throw Error('Invalid pairing URL');const qr=require('qrcode-generator')(0,'M');qr.addData(url);qr.make();return qr.createDataURL(5,20);});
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
    isStreaming: () => !outputManager || liveStartPending || !!benchmarkSession?.active || !!benchmarkSession?.trial || !['idle', 'stopped'].includes(outputManager.state),
    publish: (state) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('stream:update:status', state);
    }
  });
  ipcMain.handle('stream:update:get', () => updateService.snapshot());
  ipcMain.handle('stream:update:check', () => updateService.check());
  ipcMain.handle('stream:update:download', () => updateService.download());
  ipcMain.handle('stream:update:run', () => updateService.install());
  ipcMain.handle('stream:update:release', () => openWebWindow('https://github.com/Jacqueb-1337/liturgia-stream/releases/latest',{parent:mainWindow}));
  outputManager.on('status', (status) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('stream:output:status', status);
  });
  outputManager.on('metrics',status=>{if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('stream:output:metrics',status);});
  const {createResourceSampler,safeOutput}=require('./diagnostics');
  const sampleHardware=require("./hardwareDiagnostics").createHardwareSampler();const hardwareGroups=()=>[{label:"Electron",pids:app.getAppMetrics().map(m=>m.pid)},...outputManager.diagnosticProcesses().map(p=>({label:p.label,pids:[p.pid]}))];const sampleResources=createResourceSampler();const sampleProcesses=require("./processDiagnostics").createProcessSampler();
  ipcMain.handle('stream:performance:get',async()=>({resources:sampleResources(app.getAppMetrics()),output:safeOutput(outputManager.snapshot()),processes:await sampleProcesses(outputManager.diagnosticProcesses()),hardware:await sampleHardware(hardwareGroups())}));
  ipcMain.handle('stream:performance:export',async(_event,render)=>{
    const numeric=v=>Number.isFinite(v)&&v>=0?v:null;
    const local=Object.fromEntries(['fps','targetFps','paintMs','inputKbps','pendingChunks'].map(k=>[k,numeric(render?.[k])]));
    const report={version:app.getVersion(),platform:process.platform,createdAt:new Date().toISOString(),resources:sampleResources(app.getAppMetrics()),output:safeOutput(outputManager.snapshot()),processes:await sampleProcesses(outputManager.diagnosticProcesses()),hardware:await sampleHardware(hardwareGroups()),render:local};
    const choice=await dialog.showSaveDialog(mainWindow,{title:'Export Liturgia performance report',defaultPath:'liturgia-performance.json',filters:[{name:'JSON',extensions:['json']}]});
    if(choice.canceled||!choice.filePath)return false;
    await fs.promises.writeFile(choice.filePath,JSON.stringify(report,null,2),'utf8');return true;
  });
  benchmarkSession=new (require('./streamBenchmark').BenchmarkSession)({getRuntime:getEncoderInfo,getAppMetrics:()=>app.getAppMetrics()});
  const bench=(name,fn)=>ipcMain.handle('stream:benchmark:'+name,(event,...args)=>{if(event.sender!==mainWindow?.webContents)throw Error('Unauthorized');return fn(...args);});
  bench('begin',()=>{if(liveStartPending||!['idle','stopped'].includes(outputManager.state))throw Error('Stop all live outputs before benchmarking.');return benchmarkSession.begin();});
  bench('upload',()=>benchmarkSession.upload());
  bench('start',(profile,feeds)=>benchmarkSession.start(profile,feeds));
  bench('chunk',data=>{if(!data||data.byteLength>8*1024*1024)throw Error('Invalid benchmark chunk.');return benchmarkSession.chunk(data);});
  bench('sample',()=>benchmarkSession.sample());
  bench('stop-trial',()=>benchmarkSession.stopTrial());
  bench('finish',()=>benchmarkSession.finish());
  const recordingFolder=async()=> (await settingsStore.load()).recordingDirectory||path.join(app.getPath('videos'),'Liturgia Stream');
  const record=(name,handler)=>ipcMain.handle('stream:recording:'+name,(event,...args)=>{if(event.sender!==mainWindow?.webContents)throw Error('Unauthorized');return handler(...args);});
  record('directory',recordingFolder);
  record('choose-directory',async()=>{const result=await dialog.showOpenDialog(mainWindow,{title:'Choose recording folder',defaultPath:await recordingFolder(),properties:['openDirectory','createDirectory']});if(result.canceled)return null;return settingsStore.saveRecordingDirectory(result.filePaths[0]);});
  record('start',async()=>{
    if(benchmarkSession.active||benchmarkSession.trial||liveStartPending)throw Error('Wait for the current output operation to finish.');
    if(outputManager.targets.has(RECORDING_ID))throw Error('A recording is already running.');
    liveStartPending=true;
    try{
      const directory=await recordingFolder(),config=await settingsStore.load(),runtime=await getEncoderInfo();
      await fs.promises.mkdir(directory,{recursive:true});await fs.promises.access(directory,fs.constants.W_OK);
      const timestamp=new Date().toISOString().replace(/[:.]/g,'-');
      const file=path.join(directory,'Liturgia-'+timestamp+'-'+require('crypto').randomBytes(3).toString('hex')+'.mkv');
      await outputManager.start({runtime,output:config.output,destinations:[{id:RECORDING_ID,name:'Local recording',outputUrl:file}]});
      return {file};
    }finally{liveStartPending=false;}
  });
  record('stop',async()=>{if(liveStartPending)throw Error('An output is starting. Try again shortly.');liveStartPending=true;try{await outputManager.stop(RECORDING_ID);}finally{liveStartPending=false;}});
  record('stop-broadcasts',async()=>{if(liveStartPending)throw Error('An output is starting. Try again shortly.');liveStartPending=true;try{const ids=outputManager.snapshot().sources.filter(s=>s.id!==RECORDING_ID).map(s=>s.id);for(const id of ids)await outputManager.stop(id);restreamMonitor.endFeed();recovery.reset();}finally{liveStartPending=false;}});
  ipcMain.handle('stream:config:get', () => settingsStore.load());
  ipcMain.handle('stream:output:start', async (_event, ids = null) => {
    if(benchmarkSession.active||benchmarkSession.trial||liveStartPending)throw Error('Wait for the benchmark or pending output startup to finish.');liveStartPending=true;
    try{
    const [destinations, config, runtime] = await Promise.all([
      settingsStore.getDestinationCredentialsByIds(ids),
      settingsStore.load(),
      getEncoderInfo()
    ]);
    if(destinations.some(d=>d.id==="restream-account"))await restream.prepareChannels();
    const mapped = destinations.map(({id,name,server,streamKey}) => ({id,name,outputUrl:buildRtmpUrl(server,streamKey)}));
    const newFeed=mapped.some(d=>d.id==='restream-account')&&!outputManager.snapshot().sources.some(d=>d.id==='restream-account');
    if(newFeed){restreamMonitor.beginFeed();recovery.reset();}
    let starting;
    try{starting=await outputManager.start({ runtime, output: config.output, destinations: mapped });}
    catch(error){if(newFeed){restreamMonitor.endFeed();recovery.reset();}throw error;}
    return starting;
    }finally{liveStartPending=false;}
  });
  ipcMain.handle('stream:output:chunk', (_event, data) => outputManager.writeChunk(data));
  ipcMain.handle('stream:diagnostic:sample', async () => {
    // User explicitly requests this local recording; it is never uploaded.
    const directory=path.join(app.getPath('userData'),'media-diagnostics');
    const sample=await outputManager.captureEncodedSample(directory,12000);
    const runtime=await getEncoderInfo();
    const analysis=await analyzeEncodedSample(sample.path,runtime.executablePath);
    return {...sample,...analysis};
  });
  ipcMain.handle('stream:output:stop', async (_event, id = null) => {
    await outputManager.stop(id);
    if(!id||id==="restream-account"){restreamMonitor.endFeed();recovery.reset();}
  });
  ipcMain.handle('stream:output:status:get', () => outputManager.snapshot());
  ipcMain.handle('stream:destination:save', async (_event, item) => {
    const saved=await settingsStore.saveDestination(item);
    if (outputManager.snapshot().sources.some(source=>source.id===saved.id) &&
        (String(item.streamKey || '').trim() || String(item.server || '').trim())) {
      const [credentials]=await settingsStore.getDestinationCredentialsByIds([saved.id]);
      const result=await outputManager.replaceDestination(saved.id,
        buildRtmpUrl(credentials.server,credentials.streamKey));
      if (!result.ok) throw new Error('Destination saved, but reconnect failed: '+result.reason);
      return {...saved,reconnecting:true};
    }
    return saved;
  });
  ipcMain.handle('stream:destination:delete', async (_event, id) => {
    await outputManager.stop(id);
    if(!id||id==="restream-account"){restreamMonitor.endFeed();recovery.reset();}
    if(id==='restream-account') {await restream.unlink();restreamMonitor.reset();recovery.reset();}
    return settingsStore.deleteDestination(id);
  });
  ipcMain.handle('stream:quality:save', (_event, output) => settingsStore.saveOutput(output));
  ipcMain.handle('stream:rendering-gpu:apply', (_event, preference) =>
    applyRenderingGpuPreference(preference, {packaged:app.isPackaged,executablePath:process.execPath}));
  require('./vstHost').registerVst({ipcMain,dialog,app,getWindow:()=>mainWindow,loadDevices:async()=> (await settingsStore.load()).devices});
  const restream = createRestreamClient({directory:app.getPath('userData'),safeStorage,openExternal:url=>require('electron').shell.openExternal(url),clientId:process.env.RESTREAM_CLIENT_ID || require('./restreamConfig.json').clientId,brokerUrl:process.env.RESTREAM_BROKER_URL || require('./restreamConfig.json').brokerUrl,fetchImpl:(url,options)=>require('electron').net.fetch(url,options)});
  const restreamMonitor = new RestreamMonitor(restream);
  const recovery=new (require('./restreamRecovery').RestreamRecovery)(restream,{
    isLive:()=>outputManager.snapshot().sources.some(d=>d.id==='restream-account'&&d.state==='live'),
    snapshot:()=>restreamMonitor.snapshot()
  });
  const recoverySnapshot=()=>({...restreamMonitor.snapshot(),recovery:recovery.state()});
  let restorePreference;
  ipcMain.handle('stream:restream:auto-restore',(_e,enabled)=>{restorePreference=!!enabled;recovery.setEnabled(restorePreference);return settingsStore.saveRestreamAutoRestore(enabled);});
  ipcMain.handle('stream:restream:retry-channel',async(_e,id)=>{
    await restreamMonitor.refresh();await recovery.retry(id);await restreamMonitor.refresh();return recoverySnapshot();
  });
  app.once('before-quit',()=>restreamMonitor.reset());
  ipcMain.handle('stream:restream:title',(_e,id,title,desc)=>restream.setTitle(id,title,desc));
  ipcMain.handle('stream:restream:history',()=>restream.history());
  ipcMain.handle('stream:restream:analytics',(_e,id)=>restream.analytics(id));
  ipcMain.handle('stream:restream:health',async()=>{await restreamMonitor.refresh();const stored=await settingsStore.load();await recovery.observe(restorePreference??stored.restreamAutoRestore);return recoverySnapshot();});
  ipcMain.handle('stream:restream:set-channel',async(_event,id,active)=>{await recovery.select(id,active);await restreamMonitor.refresh();return recoverySnapshot();});
  ipcMain.handle('stream:restream:link', async () => {
    if (!['idle','stopped'].includes(outputManager.state)) throw Error('Stop streaming before linking Restream.');
    const {streamKey}=await restream.link();
    restreamMonitor.reset();recovery.reset();
    if(typeof streamKey!=='string'||!streamKey) throw Error('Restream did not provide a stream key.');
    const saved = await settingsStore.saveDestination({id:'restream-account',name:'Restream',server:'rtmp://live.restream.io/live',streamKey});
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      if (process.platform === 'darwin') app.focus({steal:true});
      mainWindow.focus();
      if (!mainWindow.isFocused()) mainWindow.flashFrame(true);
    }
    return saved;
  });
  ipcMain.handle('stream:restream:cancel',()=>restream.cancel());
  ipcMain.handle('stream:restream:linked',()=>restream.linked());
  ipcMain.handle('stream:restream:channels',()=>restream.channels());
  ipcMain.handle('stream:restream:unlink',async()=>{
    await outputManager.stop('restream-account');await restream.unlink();restreamMonitor.reset();recovery.reset();return settingsStore.deleteDestination('restream-account');
  });
  ipcMain.handle('stream:restream:dashboard', async (_event, page,id) => {
    const target=require('./webWindow').restreamPageTarget(page);
    if(target.external){await require('electron').shell.openExternal(target.url);return true;}
    return openWebWindow(target.url,{parent:mainWindow});
  });
  ipcMain.handle('stream:encoder:info', async () => {
    let renderingAdapter=null;
    try {
      const gpu=await Promise.race([app.getGPUInfo('complete'),new Promise(resolve=>setTimeout(()=>resolve(null),2000))]);
      renderingAdapter=gpu?.auxAttributes?.glRenderer||null;
    } catch (_) {}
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
      renderingAdapter, renderingPlatform:process.platform, renderingPreferenceSupported:process.platform==="win32"&&app.isPackaged,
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
  const widgetImagePath=require('./widgetImagePath');
  ipcMain.handle('widget:image:choose',async(event)=>{
    if(event.sender!==mainWindow?.webContents)return null;
    const selected=await dialog.showOpenDialog(mainWindow,{properties:['openFile'],filters:[{name:'Images',extensions:['png','jpg','jpeg','webp','bmp']}]});
    if(selected.canceled)return null;
    const source=selected.filePaths[0],stat=await fs.promises.stat(source);
    if(!stat.isFile()||stat.size>25*1024*1024)throw Error('Choose an image smaller than 25 MB.');
    const image=require('electron').nativeImage.createFromPath(source);
    if(image.isEmpty())throw Error('Could not decode image.');
    const size=image.getSize();if(size.width*size.height>40e6)throw Error('Image is too large.');
    const dir=path.join(app.getPath('userData'),'widget-backgrounds');await fs.promises.mkdir(dir,{recursive:true});
    const dest=path.join(dir,require('crypto').randomUUID()+'.png');
    await fs.promises.writeFile(dest,image.toPNG());return dest;
  });
  ipcMain.handle('widget:image:preview',async(event,file)=>{
    if(event.sender!==mainWindow?.webContents||!widgetImagePath.managed(file,app.getPath('userData')))return null;
    const stat=await fs.promises.stat(file);if(!stat.isFile()||stat.size>50*1024*1024)return null;
    return 'data:image/png;base64,'+(await fs.promises.readFile(file)).toString('base64');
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
    discovery?.refresh();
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
  if(benchmarkSession?.active||benchmarkSession?.trial){event.preventDefault();void benchmarkSession.finish().finally(()=>app.quit());return;}
  if (!quitAfterOutputStopped && outputManager && !['idle', 'stopped'].includes(outputManager.state)) {
    event.preventDefault();
    void outputManager.stop().finally(() => {
      quitAfterOutputStopped = true;
      app.quit();
    });
    return;
  }
  wirelessServer?.stop();
  discovery?.stop();
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
app.on('activate', () => {
  // The hidden Producer BrowserWindow must not prevent macOS from reopening
  // the main Stream UI when the user activates the application.
  if (!mainWindow || mainWindow.isDestroyed()) createWindow();
});
