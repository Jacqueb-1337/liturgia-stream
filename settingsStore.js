'use strict';

const fs = require('fs');
const path = require('path');
const {normalize:normalizeEffects}=require('./audioEffects');
const wirelessAudio=require('./wirelessAudioSlots');
const videoEffects=require('./videoEffects');
const { normalizedEncoderChoice } = require('./ffmpegRuntime');
const { normalizedRenderingGpu } = require('./windowsGpuPreference');

const DEFAULT_CONFIG = {
  destination: null,
  restreamAutoRestore: false,
  output: { width: 1920, height: 1080, fps: 30, videoBitrateKbps: 6000, audioBitrateKbps: 160, audioSampleRate: 48000, encoderPreference: 'auto', renderingGpuPreference: 'system' },
  scenes: [
    { id: 'camera', name: 'Camera', cameraVisible: true, programVisible: false },
    { id: 'camera-program', name: 'Camera + Liturgia', cameraVisible: true, programVisible: true },
    { id: 'program', name: 'Liturgia Fullscreen', cameraVisible: false, programVisible: true }
  ],
  activeSceneId: 'camera-program'
};

function standardLayer(id, type, name, transparent = false) {
  return {
    id, type, name, x: 0, y: 0, width: 1920, height: 1080,
    cropLeft: 0, cropTop: 0, cropRight: 0, cropBottom: 0,
    panX: 0, panY: 0, zoom: 1, opacity: 1, brightness: 100,
    contrast: 100, saturation: 100, hue: 0, visible: true, locked: false,
    text: '', fontSize: 72, color: '#ffffff', imagePath: '', transparent, sourceStyles: {}
  };
}

function configuredScenes(stored) {
  const scenes = Array.isArray(stored.scenes) ? stored.scenes : DEFAULT_CONFIG.scenes;
  const withDefaultWidgets = list => list.map(scene => {
    if (!['camera','camera-program','program'].includes(scene.id)||!scene.custom||!Array.isArray(scene.layers)||scene.layers.some(l=>l.type==='widgets')) return scene;
    // Upgrade only the exact stock layer IDs; preserve edited/custom layouts.
    const stock=scene.id==='camera-program'?[['builtin-cp-camera','builtin-cp-program'],['builtin-camera-program-camera','builtin-camera-program-program']]:[['builtin-'+scene.id+'-'+(scene.id==='camera'?'camera':'program')]];
    if(!stock.some(ids=>ids.length===scene.layers.length&&ids.every((id,i)=>scene.layers[i].id===id)))return scene;
    const full=scene.layers[0],layer=standardLayer('builtin-'+scene.id+'-widgets','widgets','Worship Widgets',true);
    if(full.x===0&&full.y===0&&full.width>0&&full.height>0){layer.width=full.width;layer.height=full.height;}
    return {...scene,layers:[...scene.layers,layer]};
  });
  if (scenes.some(s => s.id === 'camera-program' && s.custom)) return withDefaultWidgets(scenes);
  const custom = scenes.find(s => s.custom && s.name === 'Custom Scene 1' &&
    s.layers?.some(layer => layer.type === 'camera') && s.layers?.some(layer => layer.type === 'program'));
  const cameraProgram = {
    id: 'camera-program', name: 'Camera + Liturgia', custom: true,
    cameraVisible: true, programVisible: true,
    layers: custom ? structuredClone(custom.layers).map((layer, index) => ({
      ...layer, id: 'builtin-cp-' + index
    })) : [
      standardLayer('builtin-cp-camera', 'camera', 'Camera'),
      standardLayer('builtin-cp-program', 'program', 'Liturgia Program', true)
    ]
  };
  return withDefaultWidgets(scenes.map(scene => scene.id === 'camera-program' ? cameraProgram : scene));
}

function normalizeDeviceConfig(d={}){
 d=d||{};
 const result={cameraId:String(d.cameraId||'').slice(0,512),microphoneId:String(d.microphoneId||'').slice(0,512)};
 if(Array.isArray(d.cameraIds))result.cameraIds=[...new Set(d.cameraIds.map(x=>String(x).slice(0,512)).filter(Boolean))].slice(0,12);
 if(Array.isArray(d.videoEffects))result.videoEffects=videoEffects.normalizeDevices(d.videoEffects);
 if(Array.isArray(d.cameraIdentities))result.cameraIdentities=d.cameraIdentities.filter(x=>x?.id).slice(0,12).map(x=>({id:String(x.id).slice(0,512),label:String(x.label||'').slice(0,240),groupId:String(x.groupId||'').slice(0,512)}));
 if(Array.isArray(d.wirelessCameras))result.wirelessCameras=require('./wirelessCameraServer').normalizeSlots(d.wirelessCameras);
 if(Array.isArray(d.removedWirelessSlots))result.removedWirelessSlots=d.removedWirelessSlots.filter(x=>typeof x?.id==='string'&&x.id.startsWith('wireless:')&&Number.isInteger(x.number)&&x.number>=1&&x.number<=999).slice(-64).map(x=>({id:x.id.slice(0,64),number:x.number,name:String(x.name||'').slice(0,80)}));
 for(const key of ['removedCameraIdentities','removedAudioIdentities'])if(Array.isArray(d[key]))result[key]=d[key].filter(x=>x?.id).slice(-64).map(x=>({id:String(x.id).slice(0,512),label:String(x.label||'').slice(0,240),groupId:String(x.groupId||'').slice(0,512)}));
 const gain=x=>Number.isFinite(Number(x))?Math.max(0,Math.min(1,Number(x))):1;
 if(Array.isArray(d.audioInputs)||result.wirelessCameras?.length||wirelessAudio.isAudio(result.microphoneId)){
  const inputs=Array.isArray(d.audioInputs)?d.audioInputs:result.microphoneId&&!wirelessAudio.isAudio(result.microphoneId)?[{id:result.microphoneId,label:'Microphone',gain:1,muted:false}]:[];
  const normalized=inputs.filter(x=>x?.id).map(x=>({id:String(x.id).slice(0,512),label:String(x.label||'Microphone').slice(0,120),...(x.groupId?{groupId:String(x.groupId).slice(0,512)}:{}),gain:gain(x.gain),muted:x.muted===true,...(x.monitor===true?{monitor:true}:{}),...(x.effects?{effects:normalizeEffects(x.effects)}:{})}));
  result.audioInputs=wirelessAudio.reconcile(normalized,result.wirelessCameras);
  if(!result.audioInputs.some(i=>i.id===result.microphoneId))result.microphoneId=result.audioInputs[0]?.id||'';
 }
 // Old versions treated every added monitor output as enabled. Preserve that choice on migration.
 if(Array.isArray(d.audioOutputs)||Array.isArray(d.monitorOutputIds)){
  const raw=Array.isArray(d.audioOutputs)?d.audioOutputs:d.monitorOutputIds.map(id=>({id,monitor:true}));
  const seen=new Set();result.audioOutputs=[];
  for(const x of raw){if(!x||typeof x.id!=='string'||!x.id||x.id.length>512||seen.has(x.id))continue;seen.add(x.id);result.audioOutputs.push({id:x.id,label:String(x.label||'Audio output').slice(0,120),...(x.groupId?{groupId:String(x.groupId).slice(0,512)}:{}),monitor:x.monitor===true});if(result.audioOutputs.length>=8)break;}
 }
 if(d.masterMonitor===true)result.masterMonitor=true;
 if(d.masterGain!=null)result.masterGain=gain(d.masterGain);
 if(d.masterEffects)result.masterEffects=normalizeEffects(d.masterEffects);
 if(d.masterMuted!=null)result.masterMuted=d.masterMuted===true;
 return result;
}
function createSettingsStore(userDataPath, safeStorage, fileSystem = fs) {
  const filePath = path.join(userDataPath, 'settings.json');
  const savedDestinations = (doc) => Array.isArray(doc.destinations) ? doc.destinations :
    (doc.destination ? [{ ...doc.destination, id: 'legacy-primary' }] : []);
  const publicDestination = (entry) => {
    let keySaved = false;
    if (typeof entry.encryptedKey === 'string' && safeStorage.isEncryptionAvailable()) {
      try { safeStorage.decryptString(Buffer.from(entry.encryptedKey, 'base64')); keySaved = true; } catch (_) {}
    }
    return { id: entry.id, name: String(entry.name || ''), server: String(entry.server || ''), keySaved };
  };

  async function readRaw() {
    try {
      const text = await fileSystem.promises.readFile(filePath, 'utf8');
      return JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch (error) {
      if (error.code === 'ENOENT') return {};
      throw error;
    }
  }

  async function writeRaw(document) {
    await fileSystem.promises.mkdir(userDataPath, { recursive: true });
    const temporaryPath = filePath + '.tmp';
    await fileSystem.promises.writeFile(temporaryPath, JSON.stringify(document, null, 2), { encoding: 'utf8', mode: 0o600 });
    await fileSystem.promises.rename(temporaryPath, filePath);
  }

  const store = {
    async load() {
      const stored = await readRaw();
      let destination = null;
      if (stored.destination && typeof stored.destination === 'object') {
        const { name, server, encryptedKey } = stored.destination;
        let keySaved = false;
        if (typeof encryptedKey === 'string' && safeStorage.isEncryptionAvailable()) {
          try {
            safeStorage.decryptString(Buffer.from(encryptedKey, 'base64'));
            keySaved = true;
          } catch (_) {}
        }
        destination = { name: String(name || ''), server: String(server || ''), keySaved };
      }
      return {
        destination,
        destinations: savedDestinations(stored).map(publicDestination),
        output: { ...DEFAULT_CONFIG.output, ...(stored.output || {}), encoderPreference: normalizedEncoderChoice(stored.output?.encoderPreference), renderingGpuPreference: normalizedRenderingGpu(stored.output?.renderingGpuPreference) },
        recordingDirectory: typeof stored.recordingDirectory==='string'?stored.recordingDirectory:'',
        restreamAutoRestore: stored.restreamAutoRestore===true,
        devices: normalizeDeviceConfig(stored.devices),
        scenes: configuredScenes(stored),
        activeSceneId: stored.activeSceneId || DEFAULT_CONFIG.activeSceneId
      };
    },

    async save(config) {
      const name = String(config?.destination?.name || '').trim();
      const server = String(config?.destination?.server || '').trim();
      const streamKey = String(config?.destination?.streamKey || '');
      if (!name) throw new Error('Enter a destination name.');
      if (!/^rtmps?:\/\//i.test(server)) throw new Error('Enter an RTMP or RTMPS server address.');
      if (!safeStorage.isEncryptionAvailable()) {
        throw new Error('Windows secure storage is not available, so Liturgia Stream cannot save the stream key safely.');
      }

      const previous = await readRaw();
      const existingEncryptedKey = previous.destination && previous.destination.encryptedKey;
      let existingKeyAvailable = false;
      if (typeof existingEncryptedKey === 'string') {
        try {
          safeStorage.decryptString(Buffer.from(existingEncryptedKey, 'base64'));
          existingKeyAvailable = true;
        } catch (_) {}
      }
      if (!streamKey.trim() && !existingKeyAvailable) throw new Error('Enter a stream key.');
      const output = { ...DEFAULT_CONFIG.output, ...(config.output || {}) };
      const encryptedKey = streamKey.trim()
        ? safeStorage.encryptString(streamKey).toString('base64')
        : existingEncryptedKey;
      const document = {
        ...previous,
        destination: { name, server, encryptedKey },
        output
      };
      await writeRaw(document);
      return { destination: { name, server, keySaved: true }, output };
    },

    async saveDestination(item) {
      const name = String(item?.name || '').trim().slice(0, 80);
      const server = String(item?.server || '').trim();
      const freshKey = String(item?.streamKey || '').trim();
      const id = typeof item?.id === 'string' && /^[a-zA-Z0-9_-]{4,90}$/.test(item.id)
        ? item.id : require('crypto').randomUUID();
      if (!name) throw new Error('Enter a destination name.');
      if (!/^rtmps?:\/\//i.test(server)) throw new Error('Enter a valid RTMP or RTMPS server.');
      // Parse URLs early to avoid saving malformed destinations.
      const u = new URL(server);
      if (!['rtmp:', 'rtmps:'].includes(u.protocol) || !u.hostname || u.username || u.password || u.search || u.hash) {
        throw new Error('Use a server URL without credentials or query parameters.');
      }
      if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure key storage is not available on this device.');
      const previous = await readRaw();
      const destinations = savedDestinations(previous);
      const existing = destinations.find((d) => d.id === id);
      if (!existing && destinations.length >= 12) throw new Error('At most 12 stream destinations can be saved.');
      const encryptedKey = freshKey ? safeStorage.encryptString(freshKey).toString('base64') : existing?.encryptedKey;
      if (!encryptedKey) throw new Error('Enter a stream key.');
      if (!freshKey) {
        try { safeStorage.decryptString(Buffer.from(encryptedKey, 'base64')); }
        catch (_) { throw new Error('The saved stream key is unavailable. Enter a new one.'); }
      }
      const updated = { id, name, server, encryptedKey };
      const next = existing ? destinations.map((d) => d.id === id ? updated : d) : [...destinations, updated];
      await writeRaw({ ...previous, destinations: next });
      return publicDestination(updated);
    },

    async deleteDestination(id) {
      const previous = await readRaw();
      const next = savedDestinations(previous).filter((d) => d.id !== id);
      await writeRaw({ ...previous, destinations: next });
      return next.map(publicDestination);
    },

    async saveRestreamAutoRestore(enabled) {
      if(typeof enabled!=='boolean')throw Error('Invalid recovery preference.');
      const previous=await readRaw();
      await writeRaw({...previous,restreamAutoRestore:enabled});
      return enabled;
    },

    async saveRecordingDirectory(directory) {
      if(typeof directory!=='string'||!path.isAbsolute(directory))throw Error('Choose a local recording folder.');
      const previous=await readRaw();await writeRaw({...previous,recordingDirectory:directory});return directory;
    },

    async saveOutput(output) {
      const previous = await readRaw();
      const next = { ...DEFAULT_CONFIG.output, ...(output || {}), encoderPreference: normalizedEncoderChoice(output?.encoderPreference), renderingGpuPreference: normalizedRenderingGpu(output?.renderingGpuPreference) };
      await writeRaw({ ...previous, output: next });
      return next;
    },

    async getDestinationCredentialsByIds(ids) {
      const previous = await readRaw();
      const destinations = savedDestinations(previous);
      const selected = Array.isArray(ids) && ids.length ? destinations.filter((d) => ids.includes(d.id)) : destinations;
      if (!selected.length) throw new Error('Add a destination in Stream Setup first.');
      if (Array.isArray(ids) && ids.length && selected.length !== new Set(ids).size) throw new Error('A destination was not found.');
      return selected.map((entry) => {
        if (!entry.encryptedKey) throw new Error('A destination has no saved stream key.');
        let streamKey;
        try { streamKey = safeStorage.decryptString(Buffer.from(entry.encryptedKey, 'base64')); }
        catch (_) { throw new Error('A saved stream key is unavailable. Edit the destination.'); }
        return { id: entry.id, name: entry.name, server: entry.server, streamKey };
      });
    },

    async getDestinationCredentials() {
      const stored = await readRaw();
      const destination = stored.destination || {};
      if (typeof destination.encryptedKey !== 'string' || !safeStorage.isEncryptionAvailable()) {
        throw new Error('Save a destination and stream key before going live.');
      }
      let streamKey;
      try {
        streamKey = safeStorage.decryptString(Buffer.from(destination.encryptedKey, 'base64'));
      } catch (_) {
        throw new Error('The saved stream key cannot be opened. Enter it again in Stream Setup.');
      }
      return {
        name: String(destination.name || ''),
        server: String(destination.server || ''),
        streamKey
      };
    },

    async saveDevices(devices) {
      const previous = await readRaw();
      const selected = normalizeDeviceConfig(devices);
      await writeRaw({ ...previous, devices: selected });
      return selected;
    },

    async saveScenes(scenes, activeSceneId) {
      if (!Array.isArray(scenes) || !scenes.length) throw new Error('At least one scene is required.');
      const bounded = (value, fallback, min, max) => {
        const number = Number(value);
        return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
      };
      const normalized = scenes.slice(0, 20).map((scene, index) => {
        const common = {
          id: String(scene.id || `scene-${index + 1}`).slice(0, 64),
          name: String(scene.name || `Scene ${index + 1}`).trim().slice(0, 48),
          cameraVisible: scene.cameraVisible === true,
          programVisible: scene.programVisible === true,
          transition:require('./sceneTransitions').normalize(scene.transition),
          ...(Array.isArray(scene.audioSources)?{audioSources:require('./sceneAudio').normalize(scene.audioSources)}:{})
        };
        if (scene.custom !== true) return common;
        return {
          ...common,
          custom: true,
          layers: (Array.isArray(scene.layers) ? scene.layers : []).slice(0, 20)
            .filter((layer) => ['program', 'widgets', 'camera', 'image', 'text'].includes(layer?.type))
            .map((layer, layerIndex) => ({
              id: String(layer.id || `layer-${layerIndex + 1}`).slice(0, 64),
              type: layer.type,
              name: String(layer.name || layer.type).slice(0, 48),
              x: bounded(layer.x, 0, -3840, 3840),
              y: bounded(layer.y, 0, -3840, 3840),
              width: bounded(layer.width, 960, 20, 3840),
              height: bounded(layer.height, 540, 20, 3840),
              cropLeft: bounded(layer.cropLeft, 0, 0, .95),
              cropTop: bounded(layer.cropTop, 0, 0, .95),
              cropRight: bounded(layer.cropRight, 0, 0, .95),
              cropBottom: bounded(layer.cropBottom, 0, 0, .95),
              panX: bounded(layer.panX, 0, -100, 100),
              panY: bounded(layer.panY, 0, -100, 100),
              zoom: bounded(layer.zoom, 1, 1, 5),
              opacity: bounded(layer.opacity, 1, 0, 1),
              brightness: bounded(layer.brightness, 100, 0, 200),
              contrast: bounded(layer.contrast, 100, 0, 200),
              saturation: bounded(layer.saturation, 100, 0, 200),
              hue: bounded(layer.hue, 0, -180, 180),
              videoEffects: videoEffects.normalizeChain(layer.videoEffects),
              visible: layer.visible !== false,
              locked: layer.locked === true,
              text: String(layer.text || '').slice(0, 2000),
              fontSize: bounded(layer.fontSize, 72, 8, 300),
              color: /^#[0-9a-f]{6}$/i.test(layer.color) ? layer.color : '#ffffff',
              ...(layer.type==='camera'&&layer.deviceId?{deviceId:String(layer.deviceId).slice(0,512)}:{}),
              imagePath: typeof layer.imagePath === 'string' ? layer.imagePath.slice(0, 2048) : '',
              transparent: layer.transparent === true,
              ...(layer.type==='widgets'?{widget:require('./widgetConfig').normalize(layer.widget)}:{}),
              offlineMode: layer.type === 'program' && ['none','preserve','placeholder'].includes(layer.offlineMode)
                ? layer.offlineMode : 'none',
              offlineText: layer.type === 'program' ? String(layer.offlineText || '').slice(0,500) : '',
              worshipProfileId: layer.type === 'program' && /^[a-z0-9-]{8,80}$/i.test(layer.worshipProfileId || '')
                ? layer.worshipProfileId : '',
              worshipProfileRevision: layer.type === 'program'
                ? bounded(layer.worshipProfileRevision, 0, 0, Number.MAX_SAFE_INTEGER) : 0,
              sourceStyles: Object.fromEntries(
                Object.entries(layer.sourceStyles || {})
                  .filter(([key, css]) => ['verseText', 'verseNumber', 'verseSubscript', 'verseReference',
                    'songText', 'songTitle', 'songReference', 'global'].includes(key) && typeof css === 'string')
                  .map(([key, css]) => [key, css.slice(0, 8192)])
              )
            }))
        };
      });
      if (normalized.some((scene) => !scene.name)) throw new Error('Scene names cannot be blank.');
      const selected = normalized.some((scene) => scene.id === activeSceneId) ? activeSceneId : normalized[0].id;
      const previous = await readRaw();
      await writeRaw({ ...previous, scenes: normalized, activeSceneId: selected });
      return { scenes: normalized, activeSceneId: selected };
    }
  };
  let pending=Promise.resolve();
  for(const key of Object.keys(store)){const fn=store[key];store[key]=(...args)=>{const next=pending.then(()=>fn(...args));pending=next.catch(()=>{});return next;};}
  return store;
}

module.exports = { createSettingsStore, DEFAULT_CONFIG };
