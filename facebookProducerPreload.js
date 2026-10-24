'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('liturgiaProducer',{
  softwareSelected:()=>ipcRenderer.invoke('stream:facebook:software-selected'),
  requestRecovery:(reason)=>ipcRenderer.invoke('stream:facebook:request-recovery',reason)
});
