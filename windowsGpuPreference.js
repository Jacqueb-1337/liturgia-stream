'use strict';

const { execFile } = require('child_process');
const REGISTRY_PATH = 'HKCU\\Software\\Microsoft\\DirectX\\UserGpuPreferences';
const ALLOWED = new Set(['system', 'integrated', 'dedicated']);

function normalizedRenderingGpu(value) {
  return ALLOWED.has(value) ? value : 'system';
}

function graphicsRegistryArgs(executablePath, preference) {
  const mode = normalizedRenderingGpu(preference);
  if (!executablePath || !/\.exe$/i.test(executablePath)) throw new Error('A Windows application executable is required.');
  if (mode === 'system') return ['DELETE', REGISTRY_PATH, '/v', executablePath, '/f'];
  return ['ADD', REGISTRY_PATH, '/v', executablePath, '/t', 'REG_SZ',
    '/d', mode === 'integrated' ? 'GpuPreference=1;' : 'GpuPreference=2;', '/f'];
}

async function applyRenderingGpuPreference(preference, options = {}) {
  const mode = normalizedRenderingGpu(preference);
  const platform = options.platform || process.platform;
  if (platform !== 'win32') return {applied:false,reason:'Windows GPU preference is only available on Windows.'};
  // npm start shares electron.exe with other development applications;
  // never change the global GPU setting for that executable.
  if (!options.packaged) return {applied:false,reason:'The GPU rendering preference will apply in the installed app, not shared Electron development binaries.'};
  const executablePath = options.executablePath || process.execPath;
  const run = options.execFile || execFile;
  const args = graphicsRegistryArgs(executablePath,mode);
  return new Promise((resolve,reject)=>{
    run('reg.exe',args,{windowsHide:true,timeout:5000},error=>{
      if (error) {
        if (mode === 'system' && error.code === 1) return resolve({applied:true,restartRequired:true});
        return reject(new Error('Windows graphics preference could not be changed: '+error.message));
      }
      resolve({applied:true,restartRequired:true});
    });
  });
}

module.exports = { normalizedRenderingGpu, graphicsRegistryArgs, applyRenderingGpuPreference };
