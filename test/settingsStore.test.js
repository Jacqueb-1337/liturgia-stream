const fs = require('fs');
const os = require('os');
const path = require('path');
const { createSettingsStore } = require('../settingsStore');

describe('Liturgia Stream settings store', () => {
  let directory;
  let store;
  const safeStorage = {
    isEncryptionAvailable: jest.fn(() => true),
    encryptString: jest.fn((value) => Buffer.from(`protected:${value}`)),
    decryptString: jest.fn((value) => value.toString().replace(/^protected:/, ''))
  };

  beforeEach(async () => {
    directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'liturgia-stream-settings-'));
    store = createSettingsStore(directory, safeStorage);
    jest.clearAllMocks();
    safeStorage.isEncryptionAvailable.mockReturnValue(true);
  });

  afterEach(async () => {
    await fs.promises.rm(directory, { recursive: true, force: true });
  });

  test('stores the stream key encrypted and never returns it to the renderer', async () => {
    const result = await store.save({
      destination: { name: 'Church YouTube', server: 'rtmps://example.test/live', streamKey: 'top-secret-key' },
      output: { width: 1920, height: 1080, fps: 30, videoBitrateKbps: 6000, audioBitrateKbps: 160 }
    });
    const fileText = await fs.promises.readFile(path.join(directory, 'settings.json'), 'utf8');
    const loaded = await store.load();

    expect(fileText).not.toContain('top-secret-key');
    expect(JSON.parse(fileText).destination.encryptedKey).toBe(Buffer.from('protected:top-secret-key').toString('base64'));
    expect(result.destination).toEqual({ name: 'Church YouTube', server: 'rtmps://example.test/live', keySaved: true });
    expect(loaded.destination).toEqual({ name: 'Church YouTube', server: 'rtmps://example.test/live', keySaved: true });
  });

  test('makes destination credentials available only to the main process', async () => {
    await store.save({ destination: { name: 'Test', server: 'rtmps://example.test/live', streamKey: 'main-only-secret' } });
    await expect(store.getDestinationCredentials()).resolves.toEqual({
      name: 'Test', server: 'rtmps://example.test/live', streamKey: 'main-only-secret'
    });
    const fileText = await fs.promises.readFile(path.join(directory, 'settings.json'), 'utf8');
    expect(fileText).not.toContain('main-only-secret');
  });

  test('keeps an existing encrypted key when editing the destination without re-entering it', async () => {
    await store.save({ destination: { name: 'Test', server: 'rtmp://example.test/live', streamKey: 'retain-me' } });
    await store.save({ destination: { name: 'Updated', server: 'rtmps://example.test/live', streamKey: '' } });
    const saved = JSON.parse(await fs.promises.readFile(path.join(directory, 'settings.json'), 'utf8'));

    expect(saved.destination.encryptedKey).toBe(Buffer.from('protected:retain-me').toString('base64'));
    expect(saved.destination.name).toBe('Updated');
  });

  test('persists scene selection without changing encrypted destination data', async () => {
    await store.save({ destination: { name: 'Test', server: 'rtmps://example.test/live', streamKey: 'keep-private' } });
    await store.saveScenes([
      { id: 'camera', name: 'Camera', cameraVisible: true, programVisible: false },
      { id: 'program', name: 'Liturgia Fullscreen', cameraVisible: false, programVisible: true }
    ], 'program');
    const saved = JSON.parse(await fs.promises.readFile(path.join(directory, 'settings.json'), 'utf8'));
    const loaded = await store.load();

    expect(saved.destination.encryptedKey).toBe(Buffer.from('protected:keep-private').toString('base64'));
    expect(loaded.activeSceneId).toBe('program');
    expect(loaded.scenes).toHaveLength(2);
  });

  test('keeps independent ordered custom layers with bounded geometry across restart', async () => {
    await store.saveScenes([{
      id: 'custom', name: 'Custom', custom: true, layers: [
        { id: 'background', type: 'program', name: 'Program', x: 0, y: 0, width: 1920, height: 1080 },
        { id: 'foreground', type: 'program', name: 'Second view', x: 200, y: 300, width: -10, height: 300,
          cropLeft: .2, panX: 50, zoom: 2, opacity: .6, brightness: 140, contrast: 125 }
      ]
    }], 'custom');
    const reloaded = createSettingsStore(directory, safeStorage);
    const { scenes } = await reloaded.load();
    expect(scenes[0].layers.map((layer) => layer.id)).toEqual(['background', 'foreground']);
    expect(scenes[0].layers[0].cropLeft).toBe(0);
    expect(scenes[0].layers[0].brightness).toBe(100);
    expect(scenes[0].layers[1]).toMatchObject({
      x: 200, y: 300, width: 20, height: 300, cropLeft: .2, panX: 50, zoom: 2, opacity: .6,
      brightness: 140, contrast: 125
    });
  });

  test('persists camera and microphone selections without exposing stream keys', async () => {
    await store.save({ destination: { name: 'Test', server: 'rtmps://example.test/live', streamKey: 'secret-device-key' } });
    await store.saveDevices({ cameraId: 'camera-id', microphoneId: 'mic-id' });
    const saved = JSON.parse(await fs.promises.readFile(path.join(directory, 'settings.json'), 'utf8'));
    const loaded = await store.load();

    expect(saved.devices).toEqual({ cameraId: 'camera-id', microphoneId: 'mic-id' });
    expect(JSON.stringify(saved)).not.toContain('secret-device-key');
    expect(loaded.devices).toEqual({ cameraId: 'camera-id', microphoneId: 'mic-id' });
  });

  test('loads settings written with a UTF-8 BOM', async () => {
    const settingsPath = path.join(directory, 'settings.json');
    await fs.promises.writeFile(settingsPath, '\uFEFF' + JSON.stringify({
      scenes: [{ id: 'program', name: 'Liturgia Fullscreen', cameraVisible: false, programVisible: true }],
      activeSceneId: 'program'
    }), 'utf8');

    const loaded = await store.load();

    expect(loaded.activeSceneId).toBe('program');
    expect(loaded.scenes).toHaveLength(1);
  });

  test('refuses to save a stream key if secure storage is unavailable', async () => {
    safeStorage.isEncryptionAvailable.mockReturnValue(false);
    await expect(store.save({
      destination: { name: 'Test', server: 'rtmps://example.test/live', streamKey: 'secret' }
    })).rejects.toThrow('cannot save the stream key safely');
  });
  test('persists tall canvas source geometry without landscape clipping',async()=>{
    await store.saveScenes([{id:'portrait',name:'Portrait',custom:true,layers:[{id:'source',type:'text',x:-2500,y:2800,width:1080,height:3840}]}],'portrait');
    const loaded=await store.load();
    expect(loaded.scenes[0].layers[0]).toMatchObject({x:-2500,y:2800,width:1080,height:3840});
  });
});

test('multiple devices and mixer preferences survive a settings round trip',async()=>{
 const dir=await fs.promises.mkdtemp(path.join(os.tmpdir(),'stream-inputs-'));
 try{
 const store=createSettingsStore(dir,{isEncryptionAvailable:()=>true});
 const devices={cameraId:'cam-a',microphoneId:'mic-a',cameraIds:['cam-a','cam-b'],audioInputs:[{id:'mic-a',label:'A',gain:.5,muted:false},{id:'mic-b',label:'B',gain:.7,muted:true}],masterGain:.8,masterMuted:false};
 await store.saveDevices(devices);expect((await store.load()).devices).toEqual(devices);
 await store.saveScenes([{id:'custom',name:'Test',custom:true,layers:[{id:'c',type:'camera',deviceId:'cam-b'}]}],'custom');
 expect((await store.load()).scenes[0].layers[0].deviceId).toBe('cam-b');
 }finally{await fs.promises.rm(dir,{recursive:true,force:true});}

});

test('every saved wireless camera owns a muted microphone before any phone connects',async()=>{
 const dir=await fs.promises.mkdtemp(path.join(os.tmpdir(),'stream-wireless-audio-'));
 try{
  const store=createSettingsStore(dir,{isEncryptionAvailable:()=>true});
  const a={id:'wireless:11111111-1111-4111-8111-111111111111',token:'a'.repeat(64),number:1,name:'Stage'};
  const b={id:'wireless:22222222-2222-4222-8222-222222222222',token:'b'.repeat(64),number:2,name:'Rear'};
  const aid='wireless-audio:'+a.id,bid='wireless-audio:'+b.id;
  // Migrate a pre-audio version profile with only a physical mic and saved cameras.
  await fs.promises.writeFile(path.join(dir,'settings.json'),JSON.stringify({devices:{microphoneId:'board',wirelessCameras:[a,b]}}));
  let {devices}=await store.load();
  expect(devices.audioInputs).toEqual([
   {id:'board',label:'Microphone',gain:1,muted:false},
   {id:aid,label:'Camera 1 · Stage microphone',gain:1,muted:true},
   {id:bid,label:'Camera 2 · Rear microphone',gain:1,muted:true}
  ]);
  Object.assign(devices.audioInputs[1],{gain:.4,muted:false,effects:{chain:[{id:'test-gain',type:'gain',makeup:-9,enabled:true}]}});
  devices.wirelessCameras[0].name='Pulpit';devices.wirelessCameras[0].number=7;
  await store.saveDevices(devices);
  devices=(await createSettingsStore(dir,{isEncryptionAvailable:()=>true}).load()).devices;
  expect(devices.audioInputs.find(x=>x.id===aid)).toMatchObject({label:'Camera 7 · Pulpit microphone',gain:.4,muted:false,effects:{chain:[{type:'gain',makeup:-9}]}});
  devices.wirelessCameras=devices.wirelessCameras.filter(s=>s.id!==a.id);
  await store.saveDevices(devices);
  expect((await store.load()).devices.audioInputs.map(i=>i.id)).toEqual(['board',bid]);
 }finally{await fs.promises.rm(dir,{recursive:true,force:true});}
});

test('wireless microphone slots are reserved independently of the twelve local input limit',async()=>{
 const dir=await fs.promises.mkdtemp(path.join(os.tmpdir(),'stream-wireless-capacity-'));
 try{
  const store=createSettingsStore(dir,{isEncryptionAvailable:()=>true});
  const cameras=Array.from({length:12},(_,i)=>({id:'wireless:11111111-1111-4111-8111-'+String(i).padStart(12,'0'),token:'a'.repeat(64),number:i+1,name:'Camera '+i}));
  const audioInputs=Array.from({length:13},(_,i)=>({id:'local-'+i,label:'Local '+i,gain:.5,muted:false}));
  audioInputs.push({id:'wireless-audio:'+cameras[11].id,label:'Old name',gain:.25,muted:false});
  await store.saveDevices({audioInputs,wirelessCameras:cameras});
  const {devices}=await store.load();
  expect(devices.audioInputs).toHaveLength(24);
  expect(devices.audioInputs.find(i=>i.id==='wireless-audio:'+cameras[11].id)).toMatchObject({gain:.25,muted:false});
  expect(devices.audioInputs.filter(i=>i.id.startsWith('wireless-audio:'))).toHaveLength(12);
 }finally{await fs.promises.rm(dir,{recursive:true,force:true});}
});

test('added audio output cards preserve independent monitor state and migrate legacy selections',async()=>{
 const dir=await fs.promises.mkdtemp(path.join(os.tmpdir(),'stream-output-monitor-'));
 try{
  const store=createSettingsStore(dir,{isEncryptionAvailable:()=>true});
  await fs.promises.writeFile(path.join(dir,'settings.json'),JSON.stringify({devices:{monitorOutputIds:['headphones','interface','headphones']}}));
  expect((await store.load()).devices.audioOutputs).toEqual([{id:'headphones',label:'Audio output',monitor:true},{id:'interface',label:'Audio output',monitor:true}]);
  const audioOutputs=[{id:'headphones',label:'Headphones',monitor:true},{id:'interface',label:'Interface',monitor:false}];
  await store.saveDevices({audioOutputs,audioInputs:[{id:'mic',label:'Mic',gain:1,monitor:true}]});
  const {devices}=await store.load();
  expect(devices.audioOutputs).toEqual(audioOutputs);
  expect(devices.audioInputs[0].monitor).toBe(true);
  expect(devices.monitorOutputIds).toBeUndefined();
 }finally{await fs.promises.rm(dir,{recursive:true,force:true});}
});
