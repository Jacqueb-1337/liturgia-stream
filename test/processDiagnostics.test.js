const {processDelta,createProcessSampler,readWindowsProcesses}=require('../processDiagnostics');
test('process CPU uses interval deltas and rejects reused PID',()=>{
 expect(processDelta([{pid:1,cpu:4,ram:200,start:'a'},{pid:2,cpu:4,ram:300,start:'new'}],[{pid:1,cpu:2,start:'a'},{pid:2,cpu:2,start:'old'}],2,4)).toEqual([{pid:1,ramBytes:200,cpu:25},{pid:2,ramBytes:300,cpu:null}]);
});
test('Windows reader accepts only requested numeric PIDs',async()=>{
 const execute=jest.fn(async()=>({stdout:'12,1.25,200,abc\n15,4,800,xyz\n'}));
 expect(await readWindowsProcesses([12,'bad'],execute)).toEqual([{pid:12,cpu:1.25,ram:200,start:'abc'}]);
 expect(execute.mock.calls[0][1].join(' ')).not.toContain('bad');
});
test('process sampler caches, resets on new PID and returns unavailable on unsupported platform',async()=>{
 let now=10000,cpu=2;const read=jest.fn(async ids=>ids.map(pid=>({pid,cpu,ram:200,start:'a'})));
 const sample=createProcessSampler({platform:'win32',read,clock:()=>now,cores:4});
 const a=[{label:'Encoder',pid:12}];expect((await sample(a))[0].cpu).toBeNull();now+=2000;await sample(a);expect(read).toHaveBeenCalledTimes(1);
 now+=3000;cpu+=5;expect((await sample(a))[0].cpu).toBe(25);
 expect((await sample([{label:'Encoder',pid:13}]))[0].cpu).toBeNull();
 expect(await createProcessSampler({platform:'linux',read})(a)).toEqual([]);
});
