const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('liturgiaStream', {
  chooseWidgetImage:()=>ipcRenderer.invoke('widget:image:choose'),previewWidgetImage:file=>ipcRenderer.invoke('widget:image:preview',file),
  syncWidgets:requests=>ipcRenderer.send('widget:sync',requests),ackWidget:id=>ipcRenderer.send('widget:ack',id),onWidgetFrame:cb=>ipcRenderer.on('widget:frame',(_e,frame)=>cb(frame)),
  selectNetworkDock:key=>ipcRenderer.invoke('stream:network-dock:select',key),
  onDockRequest:cb=>ipcRenderer.on('stream:dock:request',(_e,m)=>cb(m)),dockResult:m=>ipcRenderer.send('stream:dock:result',m),
  wirelessStatus:()=>ipcRenderer.invoke('wireless:status'),
  wirelessStart:()=>ipcRenderer.invoke('wireless:start'),
  wirelessConfigure:arg=>ipcRenderer.invoke('wireless:configure',arg),
  wirelessExportRoot:()=>ipcRenderer.invoke('wireless:export-root'),
  wirelessSetSlots:slots=>ipcRenderer.invoke('wireless:slots',slots),
  wirelessSignal:signal=>ipcRenderer.invoke('wireless:send',signal),
  wirelessQr:url=>ipcRenderer.invoke('wireless:qr',url),
  onWirelessSignal:cb=>{const listener=(_event,m)=>cb(m);ipcRenderer.on('wireless:signal',listener);return ()=>ipcRenderer.removeListener('wireless:signal',listener);},
  chooseVst:bundle=>ipcRenderer.invoke('vst:choose',bundle),
  startVst:(path,rate)=>ipcRenderer.invoke('vst:start',path,rate),
  processVst:(id,data)=>ipcRenderer.invoke('vst:block',id,data),
  configureVst:(id,params)=>ipcRenderer.invoke('vst:configure',id,params),
  stopVst:id=>ipcRenderer.invoke('vst:stop',id),
  discoverWorship: () => ipcRenderer.invoke('worship:discover'),
  refreshWorship: () => ipcRenderer.invoke('worship:refresh'),
  getWorshipInstances: () => ipcRenderer.invoke('worship:instances'),
  getProgramDisplayProfiles: (key) => ipcRenderer.invoke('worship:profiles:list', key),
  createProgramDisplayProfile: (key, data) => ipcRenderer.invoke('worship:profiles:create', key, data),
  updateProgramDisplayProfile: (key, id, data) => ipcRenderer.invoke('worship:profiles:update', key, id, data),
  deleteProgramDisplayProfile: (key, id) => ipcRenderer.invoke('worship:profiles:delete', key, id),
  getWorshipStyles: (key) => ipcRenderer.invoke('worship:styles:get', key),
  saveWorshipStyles: (key, styles) => ipcRenderer.invoke('worship:styles:save', key, styles),
  getConfig: () => ipcRenderer.invoke('stream:config:get'),
  getUpdateStatus: () => ipcRenderer.invoke('stream:update:get'),
  checkForUpdates: () => ipcRenderer.invoke('stream:update:check'),
  downloadUpdate: () => ipcRenderer.invoke('stream:update:download'),
  runUpdate: () => ipcRenderer.invoke('stream:update:run'),
  openReleasePage: () => ipcRenderer.invoke('stream:update:release'),
  onUpdateStatus: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('stream:update:status', listener);
    return () => ipcRenderer.removeListener('stream:update:status', listener);
  },
  getEncoderInfo: () => ipcRenderer.invoke('stream:encoder:info'),
  saveConfig: (config) => ipcRenderer.invoke('stream:config:save', config),
  benchmarkBegin:()=>ipcRenderer.invoke('stream:benchmark:begin'),
  benchmarkUpload:()=>ipcRenderer.invoke('stream:benchmark:upload'),
  benchmarkStart:(profile,feeds)=>ipcRenderer.invoke('stream:benchmark:start',profile,feeds),
  benchmarkChunk:data=>ipcRenderer.invoke('stream:benchmark:chunk',data),
  benchmarkSample:()=>ipcRenderer.invoke('stream:benchmark:sample'),
  benchmarkStopTrial:()=>ipcRenderer.invoke('stream:benchmark:stop-trial'),
  benchmarkFinish:()=>ipcRenderer.invoke('stream:benchmark:finish'),
  recordingDirectory:()=>ipcRenderer.invoke('stream:recording:directory'),
  chooseRecordingDirectory:()=>ipcRenderer.invoke('stream:recording:choose-directory'),
  startRecording:()=>ipcRenderer.invoke('stream:recording:start'),
  stopRecording:()=>ipcRenderer.invoke('stream:recording:stop'),
  stopBroadcasts:()=>ipcRenderer.invoke('stream:recording:stop-broadcasts'),
  startOutput: (ids) => ipcRenderer.invoke('stream:output:start', ids),
  getPerformance:()=>ipcRenderer.invoke("stream:performance:get"),
  exportPerformance:render=>ipcRenderer.invoke("stream:performance:export",render),
  getOutputStatus: () => ipcRenderer.invoke('stream:output:status:get'),
  saveDestination: (item) => ipcRenderer.invoke('stream:destination:save', item),
  deleteDestination: (id) => ipcRenderer.invoke('stream:destination:delete', id),
  saveQuality: (output) => ipcRenderer.invoke('stream:quality:save', output),
  applyRenderingGpuPreference: (preference) => ipcRenderer.invoke('stream:rendering-gpu:apply', preference),
  restreamLinked: () => ipcRenderer.invoke('stream:restream:linked'),
  restreamTitle:(id,title,desc)=>ipcRenderer.invoke('stream:restream:title',id,title,desc),
  restreamHistory:()=>ipcRenderer.invoke('stream:restream:history'),
  restreamAnalytics:id=>ipcRenderer.invoke('stream:restream:analytics',id),
  restreamHealth: () => ipcRenderer.invoke('stream:restream:health'),
  saveRestreamAutoRestore: enabled=>ipcRenderer.invoke('stream:restream:auto-restore',enabled),
  retryRestreamChannel: id=>ipcRenderer.invoke('stream:restream:retry-channel',id),
  setRestreamChannel: (id,active) => ipcRenderer.invoke('stream:restream:set-channel',id,active),
  restreamChannels: () => ipcRenderer.invoke('stream:restream:channels'),
  unlinkRestream: () => ipcRenderer.invoke('stream:restream:unlink'),
  cancelRestreamLink: () => ipcRenderer.invoke('stream:restream:cancel'),
  linkRestream: () => ipcRenderer.invoke('stream:restream:link'),
  openRestreamDashboard: (page,id) => ipcRenderer.invoke('stream:restream:dashboard', page,id),
  sendOutputChunk: (data) => ipcRenderer.invoke('stream:output:chunk', data),
  captureMediaDiagnostic: () => ipcRenderer.invoke('stream:diagnostic:sample'),
  logDiagnostic: (category, details) => ipcRenderer.invoke('stream:diagnostic', category, details),
  onDiagnostic: (callback) => {
    const listener = (_event, entry) => callback(entry);
    ipcRenderer.on('stream:diagnostics', listener);
    return () => ipcRenderer.removeListener('stream:diagnostics', listener);
  },
  stopOutput: (id) => ipcRenderer.invoke('stream:output:stop', id),
  onOutputMetrics: callback => {ipcRenderer.on('stream:output:metrics', (_event, stats)=>callback(stats));},
  onOutputStatus: (callback) => {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on('stream:output:status', listener);
    return () => ipcRenderer.removeListener('stream:output:status', listener);
  },
  saveScenes: (scenes, activeSceneId) => ipcRenderer.invoke('stream:scenes:save', scenes, activeSceneId),
  saveOfflineProgramFrame: (id, data) => ipcRenderer.invoke('stream:offline-frame:save',id,data),
  loadOfflineProgramFrame: (id) => ipcRenderer.invoke('stream:offline-frame:load',id),
  chooseLayerImage: () => ipcRenderer.invoke('stream:image:choose'),
  readLayerImage: (path) => ipcRenderer.invoke('stream:image:read', path),
  saveDevices: (devices) => ipcRenderer.invoke('stream:devices:save', devices),
  onWorshipInstances: (callback) => {
    const listener = (_event, instances) => callback(instances);
    ipcRenderer.on('worship:instances', listener);
    return () => ipcRenderer.removeListener('worship:instances', listener);
  }
});
