'use strict';
const { normalizedRenderingGpu, graphicsRegistryArgs, applyRenderingGpuPreference } = require('../windowsGpuPreference');
const EXE='C:\\Apps\\Liturgia Stream\\Liturgia Stream.exe';

test('integrated GPU is Windows power-saving and discrete is high-performance',()=>{
  expect(graphicsRegistryArgs(EXE,'integrated')).toContain('GpuPreference=1;');
  expect(graphicsRegistryArgs(EXE,'dedicated')).toContain('GpuPreference=2;');
  expect(graphicsRegistryArgs(EXE,'system')[0]).toBe('DELETE');
  expect(normalizedRenderingGpu('invalid')).toBe('system');
});

test('never alters the GPU preference for a shared npm Electron executable',async()=>{
  const mock=jest.fn();
  expect((await applyRenderingGpuPreference('integrated',{platform:'win32',packaged:false,execFile:mock})).applied).toBe(false);
  expect(mock).not.toHaveBeenCalled();
});

test('applies only to packaged Liturgia Stream exe and requires restart',async()=>{
  const mock=jest.fn((_exe,args,_opts,done)=>done(null));
  const result=await applyRenderingGpuPreference('integrated',{platform:'win32',packaged:true,executablePath:EXE,execFile:mock});
  expect(result).toEqual({applied:true,restartRequired:true});
  expect(mock.mock.calls[0][0]).toBe('reg.exe');
  expect(mock.mock.calls[0][1]).toContain(EXE);
  expect(mock.mock.calls[0][1]).toContain('GpuPreference=1;');
});
