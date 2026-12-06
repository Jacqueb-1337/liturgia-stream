const {createResourceSampler,safeOutput}=require('../diagnostics');
test('CPU is interval-based and missing measurements are not zero',()=>{
 let idle=100,user=100;
 const system={cpus:()=>[{times:{idle,user}}],totalmem:()=>1000,freemem:()=>400};
 const sample=createResourceSampler({system,clock:()=>123});
 expect(sample([])).toMatchObject({systemCpu:null,appCpu:null,appWorkingSetKiB:null});
 idle+=70;user+=30;
 const result=sample([{cpu:{percentCPUUsage:2},memory:{workingSetSize:1024}},{cpu:{percentCPUUsage:3},memory:{workingSetSize:2048}}]);expect(result.systemCpu).toBeCloseTo(30);expect(result).toMatchObject({appCpu:5,appWorkingSetKiB:3072});
});
test('report output does not include credentials, destination identity or error text',()=>{
 const output=safeOutput({state:'live',encoder:'h264_amf',encoderMetrics:{fps:30,drop_frames:2,extra:'secret'},encoderQueueBytes:1024,sources:[{id:'account-secret',name:'private name',state:'live',error:'rtmp://secret',outputUrl:'rtmp://secret',metrics:{fps:30,bitrate:1000},queueBytes:0}]});
 expect(output.sources[0]).toMatchObject({number:1,state:'live',queueBytes:0,metrics:{fps:30,bitrate:1000}});
 expect(JSON.stringify(output)).not.toMatch(/secret|private name|rtmp:|extra/);
});
