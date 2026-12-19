'use strict';
const fs=require('fs'),path=require('path'),vm=require('vm');
const renderer=fs.readFileSync(path.join(__dirname,'../renderer.js'),'utf8');

function cameraContext(openCameraInput){
  const notice={textContent:''},warnings=[];
  const context={
    console:{warn:(...args)=>warnings.push(args.join(' '))},
    document:{getElementById:id=>id==='video-message'?notice:null},
    selectedDevices:{cameraId:'cam-1',cameraIds:['cam-1']},
    cameraIds:()=>['cam-1'],
    sceneHasSource:(scene,type)=>type==='camera',
    openCameraInput,
    Date,Promise
  };
  vm.createContext(context);
  const code=renderer.slice(renderer.indexOf('var cameraFailedAt;'),renderer.indexOf('function renderLayerCameraDevice'));
  vm.runInContext(code,context);
  return {context,notice,warnings};
}

test('missing camera is non-fatal and produces a readable notice',async()=>{
  const missing=Object.assign(new Error(''),{name:'OverconstrainedError'});
  const openCameraInput=jest.fn().mockRejectedValue(missing);
  const {context,notice,warnings}=cameraContext(openCameraInput);
  const scene={custom:true,layers:[{type:'camera',visible:true,deviceId:'cam-1'}]};
  await expect(context.syncSceneCameras(scene,true)).resolves.toBe(false);
  expect(openCameraInput).toHaveBeenCalledTimes(1);
  expect(notice.textContent).toMatch(/^Camera unavailable:/);
  expect(notice.textContent).toMatch(/not found/i);
  expect(notice.textContent).toMatch(/Video Devices/i);
  expect(warnings.join(' ')).toContain('Camera unavailable');
  expect(context.errorMessage(missing)).toBe('OverconstrainedError');
});

test('live startup keeps recording when camera sync fails',()=>{
  const start=renderer.slice(renderer.indexOf('async function startOutputRecorderInner('),renderer.indexOf('function compactDestinationError'));
  expect(start).toMatch(/if\(sceneHasSource\(scene,'camera'\)\)await syncSceneCameras\(scene,true\);/);
  expect(start).not.toMatch(/syncSceneCameras\([^)]*\)\s*\.catch/);
  const sync=renderer.slice(renderer.indexOf('async function syncSceneCameras('),renderer.indexOf('function renderLayerCameraDevice'));
  expect(sync).not.toContain('throw e');
  expect(sync).toContain("const message='Camera unavailable: '+cameraErrorMessage(e);");
});

test('startup error detail is not erased by the stopped status reset',()=>{
  expect(renderer).toContain("pendingStreamError = errorMessage(error, 'Unable to start the local video encoder. Check the selected devices.');");
  expect(renderer).toContain("streamStatusDetail.textContent = pendingStreamError || 'Your settings are saved for next time.';");
  expect(renderer).toContain("pendingStreamError = '';");
});
