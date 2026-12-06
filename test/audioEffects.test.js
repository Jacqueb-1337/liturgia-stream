const {normalize}=require('../audioEffects');
test('effects default to bypass with neutral gain and disabled plugin',()=>{
 expect(normalize()).toMatchObject({enabled:false,highpass:0,low:0,mid:0,high:0,ratio:1,delay:0,makeup:0,gate:-80,vstEnabled:false});
});
test('settings clamp effect ranges and reject unsupported plugin types',()=>{
 expect(normalize({enabled:true,highpass:900,ratio:50,delay:-1,gate:-120,makeup:Infinity,vstPath:'test.dll',vstEnabled:true})).toMatchObject({enabled:true,highpass:400,ratio:20,delay:0,gate:-80,makeup:0,vstPath:'',vstEnabled:false});
 expect(normalize({vstPath:'C:/plugins/Example.vst3',vstEnabled:true})).toMatchObject({vstPath:'C:/plugins/Example.vst3',vstEnabled:true});
});
test('VST3 worklet keeps the delayed dry block when no plugin reply arrives',()=>{
 const processors={};global.AudioWorkletProcessor=class{constructor(){this.port={postMessage(){}}}};
 global.registerProcessor=(name,ctor)=>processors[name]=ctor;
 try{jest.isolateModules(()=>require('../audioEffectsWorklet'));const p=new processors['liturgia-vst-bridge']();
 for(let block=0;block<5;block++){const a=new Float32Array(1024).fill(.1*(block+1)),b=new Float32Array(1024);p.process([[a,a]],[[b,new Float32Array(1024)]]);
 if(block<4)expect(b[500]).toBe(0);else expect(b[500]).toBeCloseTo(.1);}
 expect(p.dry.size).toBeLessThanOrEqual(4);
 }finally{delete global.AudioWorkletProcessor;delete global.registerProcessor;}
});
