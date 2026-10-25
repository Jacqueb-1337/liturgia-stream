'use strict';
const {EventEmitter}=require('events');
const fs=require('fs');
const os=require('os');
const path=require('path');
const {MultiOutputManager}=require('../multiOutputManager');

function child() {
  const process=new EventEmitter();
  process.pid=0;
  process.stdin=Object.assign(new EventEmitter(),{
    writable:true,destroyed:false,writableLength:0,
    write:jest.fn((_data,callback)=>{callback?.();return true}),
    destroy:jest.fn(),end:jest.fn()
  });
  process.stdout=new EventEmitter();
  process.stderr=new EventEmitter();
  process.kill=jest.fn();
  return process;
}
describe('explicit local-only encoded sample',()=>{
  let directory;
  beforeEach(()=>{directory=fs.mkdtempSync(path.join(os.tmpdir(),'liturgia-sample-test-'));});
  afterEach(()=>{fs.rmSync(directory,{recursive:true,force:true});});
  test('samples real encoder stdout without stopping or modifying publishers',async()=>{
    const processes=[];
    const manager=new MultiOutputManager({spawnProcess:()=>{const p=child();processes.push(p);return p;}});
    await manager.start({runtime:{available:true,executablePath:'ffmpeg',supported:[{id:'libx264'}],encoder:{id:'libx264'}},
      output:{width:640,height:360,fps:30,videoBitrateKbps:1400,audioBitrateKbps:128,audioSampleRate:48000},
      destinations:[{id:'facebook',name:'Facebook',outputUrl:'rtmps://localhost/rtmp/example'}]});
    const capture=manager.captureEncodedSample(directory,150);
    // Exceeds fs.WriteStream's usual 16 KiB highWaterMark. Previously
    // output.write() === false was incorrectly treated as a disk failure.
    const data=Buffer.alloc(512 * 1024,0x47);
    const chunks=[data.subarray(0,24*1024),data.subarray(24*1024)];
    for (const chunk of chunks) processes[0].stdout.emit('data',chunk);
    const result=await capture;
    expect(result.bytes).toBe(data.length);
    expect(fs.readFileSync(result.path)).toEqual(data);
    expect(processes[1].stdin.write).toHaveBeenNthCalledWith(1,chunks[0]);
    expect(processes[1].stdin.write).toHaveBeenNthCalledWith(2,chunks[1]);
    expect(processes[0].kill).not.toHaveBeenCalled();
    expect(processes[1].kill).not.toHaveBeenCalled();
    expect(manager.snapshot().sources).toHaveLength(1);
    await manager.stop();
  });
  test('cannot record when stream is not running',async()=>{
    const manager=new MultiOutputManager();
    await expect(manager.captureEncodedSample(directory,150)).rejects.toThrow('Start a stream');
  });
  test('only one sample at a time',async()=>{
    const processes=[];
    const manager=new MultiOutputManager({spawnProcess:()=>{const p=child();processes.push(p);return p;}});
    await manager.start({runtime:{available:true,executablePath:'ffmpeg',supported:[{id:'libx264'}],encoder:{id:'libx264'}},
      output:{width:640,height:360,fps:30,videoBitrateKbps:1400,audioBitrateKbps:128,audioSampleRate:48000},
      destinations:[{id:'facebook',name:'Facebook',outputUrl:'rtmps://localhost/rtmp/example'}]});
    const first=manager.captureEncodedSample(directory,150);
    await expect(manager.captureEncodedSample(directory,150)).rejects.toThrow('already running');
    processes[0].stdout.emit('data',Buffer.from('test'));
    await first;
    await manager.stop();
  });
});
