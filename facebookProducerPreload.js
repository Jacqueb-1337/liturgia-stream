'use strict';
const { contextBridge, ipcRenderer } = require('electron');
// No DOM automation beyond the optional use-key button. Credentials never
// travel to Liturgia's renderer and are never written to logs.
contextBridge.exposeInMainWorld('liturgiaProducer', {
  useThisKey: () => ipcRenderer.invoke('stream:facebook:use-page-key')
});
