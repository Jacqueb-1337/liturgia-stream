const {gpuForPids,networkDelta,createHardwareSampler}=require('../hardwareDiagnostics');
const {classify}=require('../diagnosticHealth');
const eng=(pid,id,v)=>({Name:'pid_'+pid+'_luid_0x0_phys_0_eng_'+id+'_engtype_3D',UtilizationPercentage:v});
test('GPU groups sum matching physical engines, ignore other processes and preserve unavailable',()=>{
 const data={engines:[eng(1,0,15),eng(2,0,25),eng(1,1,10),eng(3,0,90)],memory:[{Name:'pid_1_luid_a',DedicatedUsage:1024,SharedUsage:20},{Name:'pid_2_luid_a',DedicatedUsage:2048,SharedUsage:30}]};
 expect(gpuForPids(data,[1,2])).toEqual({busiestEnginePct:40,dedicatedBytes:3072,sharedBytes:50});
 expect(gpuForPids(data,[4]).busiestEnginePct).toBeNull();
});
const net=(Name,t,s,r)=>({Name,Timestamp_PerfTime:t,Frequency_PerfTime:10,BytesSentPersec:s,BytesReceivedPersec:r});
test('network deltas use actual counter interval and exclude resets',()=>{
 expect(networkDelta([net('Ethernet',20,1000,2000),net('Reset',20,10,10)],[net('Ethernet',10,0,0),net('Reset',10,100,100)])).toEqual({txKbps:8,rxKbps:16,interfaceCount:1});
 expect(networkDelta([],null).txKbps).toBeNull();
});
test('lag classification separates upstream rendering, encoding and publisher without claiming loss',()=>{
 const output={encoderMetrics:{fps:20},sources:[{number:1,metrics:{fps:10},queueBytes:100000}]};
 expect(classify({targetFps:30,fps:20},output).encoder).toMatch(/upstream/);
 expect(classify({targetFps:30,fps:30},output).encoder).toBe('Possible encoding lag');
 output.encoderMetrics.fps=30;
 expect(classify({targetFps:30,fps:30},output,{sources:[{queueBytes:0}]}).publishers[0].status).toMatch(/publisher bottleneck.*queue growing/);
 expect(classify({targetFps:30,fps:30},output).remote).toBe('Network loss not measured');
});
