(function(root,factory){const api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.streamEffectChain=api;})(globalThis,root=>{
'use strict';
const types={eq:['Six-band EQ','sliders'],notch:['Notch EQ','wave-square'],compressor:['Compressor','compress'],gate:['Noise gate','volume-xmark'],noiseReduction:['Noise reduction','wave-square'],delay:['Sync delay','clock'],gain:['Gain','volume-high'],vst:['VST3 plugin','plug'],legacy:['Legacy effects','wave-square']};
const bandDefaults=[60,180,500,1500,4000,12000];
const number=(v,min,max,d)=>typeof v==='number'&&Number.isFinite(v)?Math.max(min,Math.min(max,v)):d;
const uid=()=>root.crypto?.randomUUID?.()||'fx-'+Date.now()+'-'+Math.random().toString(36).slice(2);
function normalizeInsert(v){if(!v||!Object.hasOwn(types,v.type))return null;const id=typeof v.id==='string'&&v.id.length<=100?v.id:uid(),out={id,type:v.type,enabled:v.enabled!==false};
 switch(v.type){
 case'eq':out.bands=bandDefaults.map((f,i)=>{const b=v.bands?.[i]||{};return {frequency:number(b.frequency,20,20000,f),gain:number(b.gain,-24,24,0),q:number(b.q,.1,12,1)};});break;
 case'notch':out.notches=(Array.isArray(v.notches)?v.notches:[v]).slice(0,24).map(b=>({frequency:number(b?.frequency,20,20000,60),q:number(b?.q,.1,40,15),depth:number(b?.depth,0,80,80),...(['lowpass','highpass','peaking','lowshelf','highshelf'].includes(b?.shape)?{shape:b.shape,gain:number(b.gain,-24,24,0)}:{})}));out.frequency=out.notches[0]?.frequency??60;out.q=out.notches[0]?.q??15;break;
 case'compressor':Object.assign(out,{threshold:number(v.threshold,-60,0,-18),ratio:number(v.ratio,1,20,4),attack:number(v.attack,1,100,10),release:number(v.release,20,1000,150)});break;
 case'gate':Object.assign(out,{gate:number(v.gate,-80,-10,-50),gateRelease:number(v.gateRelease,20,1000,150)});break;
 case'noiseReduction':Object.assign(out,{reduction:number(v.reduction,0,48,28),sensitivity:number(v.sensitivity,0,24,12.5),smoothing:Math.round(number(v.smoothing,0,12,11)),residue:v.residue===true,profile:Array.isArray(v.profile)&&v.profile.length===1025&&v.profile.every(x=>Number.isFinite(x)&&x>=0)?v.profile:null,profileRate:number(v.profileRate,8000,192000,48000)});break;
 case'delay':out.delay=number(v.delay,0,500,0);break;
 case'gain':out.makeup=number(v.makeup,-24,24,0);break;
 case'vst':out.path=typeof v.path==='string'&&/\.vst3$/i.test(v.path)?v.path.slice(0,1024):'';out.params=Object.fromEntries(Object.entries(v.params||{}).filter(([k,x])=>/^[a-zA-Z0-9_ .-]{1,120}$/.test(k)&&!['__proto__','constructor','prototype'].includes(k)&&typeof x==='number'&&Number.isFinite(x)).slice(0,128).map(([k,x])=>[k,number(x,0,1,0)]));break;
 case'legacy':{const api=root.streamAudioEffects||(typeof require==='function'?require('./audioEffects'):null);const raw={...v.value};delete raw.chain;out.value=api.normalize(raw);break;}
 }return out;
}
function normalizeChain(value){if(!Array.isArray(value))return null;const seen=new Set(),out=[];for(const item of value.slice(0,128)){const v=normalizeInsert(item);if(!v)continue;if(seen.has(v.id))v.id=uid();seen.add(v.id);out.push(v);}return out;}
function migrate(value){const cfg=value||{};if(Array.isArray(cfg.chain))return normalizeChain(cfg.chain);const chain=[];if(cfg.enabled)chain.push(normalizeInsert({id:'legacy',type:'legacy',value:{...cfg,vstPath:'',vstEnabled:false}}));if(cfg.vstPath)chain.push(normalizeInsert({id:'legacy-vst',type:'vst',path:cfg.vstPath,params:cfg.vstParams,enabled:cfg.vstEnabled===true}));return chain;}
function create(context){const input=context.createGain(),output=context.createGain(),entries=new Map();let signature='',currentChain=[];
 function make(f){const start=context.createGain(),end=context.createGain(),nodes=[];let insert=null,legacy=null,noise=null,notches=[];
 const set=(param,n)=>param.setTargetAtTime(n,context.currentTime,.015);
 if(f.type==='eq'){for(let i=0;i<6;i++){const b=context.createBiquadFilter();b.type='peaking';nodes.push(b);}}
 else if(f.type==='notch'){}
 else if(f.type==='compressor'){const c=context.createDynamicsCompressor();c.knee.value=12;nodes.push(c);}
 else if(f.type==='delay')nodes.push(context.createDelay(.5));
 else if(f.type==='gain')nodes.push(context.createGain());
 else if(f.type==='gate'||f.type==='vst'){insert=root.streamAudioInsert.create(context,end);}
 else if(f.type==='noiseReduction'){noise=root.streamNoiseReduction.create(context,end);}
 else if(f.type==='legacy'){legacy=root.streamAudioEffects.createRack(context);}
 if(legacy){start.connect(legacy.input);legacy.output.connect(end);}else if(insert)start.connect(insert.input);else if(noise)start.connect(noise.input);else{let prev=start;for(const node of nodes){prev.connect(node);prev=node;}prev.connect(end);}
 return {type:f.type,start,end,update(f){switch(f.type){
 case'eq':f.bands.forEach((b,i)=>{set(nodes[i].frequency,Math.min(b.frequency,context.sampleRate*.49));set(nodes[i].gain,b.gain);set(nodes[i].Q,b.q);});break;
 case'notch':{if(notches.length!==f.notches.length){start.disconnect();for(const n of notches)for(const x of Object.values(n))x.disconnect();notches=[];let prev=start;for(const b of f.notches){const filter=context.createBiquadFilter(),dry=context.createGain(),wet=context.createGain(),sum=context.createGain();filter.type=b.shape||'notch';filter.gain.value=b.gain||0;filter.frequency.value=Math.min(b.frequency,context.sampleRate*.49);filter.Q.value=['lowpass','highpass'].includes(b.shape)?20*Math.log10(b.q):b.q;dry.gain.value=['peaking','lowshelf','highshelf'].includes(b.shape)?0:b.depth>=80?0:10**(-b.depth/20);wet.gain.value=1-dry.gain.value;prev.connect(filter);prev.connect(dry);filter.connect(wet);dry.connect(sum);wet.connect(sum);notches.push({filter,dry,wet,sum});prev=sum;}prev.connect(end);}f.notches.forEach((b,i)=>{const n=notches[i],dry=['peaking','lowshelf','highshelf'].includes(b.shape)?0:b.depth>=80?0:10**(-b.depth/20);n.filter.type=b.shape||'notch';set(n.filter.gain,b.gain||0);set(n.filter.frequency,Math.min(b.frequency,context.sampleRate*.49));set(n.filter.Q,['lowpass','highpass'].includes(b.shape)?20*Math.log10(b.q):b.q);set(n.dry.gain,dry);set(n.wet.gain,1-dry);});break;}
 case'compressor':set(nodes[0].threshold,f.threshold);set(nodes[0].ratio,f.ratio);set(nodes[0].attack,f.attack/1000);set(nodes[0].release,f.release/1000);break;
 case'delay':set(nodes[0].delayTime,f.delay/1000);break;
 case'noiseReduction':noise.update(f);break;
 case'gain':set(nodes[0].gain,10**(f.makeup/20));break;
 case'gate':insert.update({enabled:f.enabled,gate:f.gate,gateRelease:f.gateRelease});break;
 case'vst':insert.update({enabled:false,vstEnabled:f.enabled,vstPath:f.path,vstParams:f.params});break;
 case'legacy':legacy.update(f.value);break;
 }},learnNoise:()=>noise?.learn(),status:()=>noise?.getStatus()||insert?.getStatus()||legacy?.getStatus()||'',params:()=>insert?.getParameters()||legacy?.getParameters()||[],dispose(){noise?.dispose();insert?.dispose();legacy?.dispose();start.disconnect();end.disconnect();for(const n of nodes)n.disconnect();for(const n of notches)for(const x of Object.values(n))x.disconnect();}};
 }
 function update(value){const chain=migrate(value);currentChain=chain;const keep=new Set(chain.map(f=>f.id));for(const [id,e]of entries)if(!keep.has(id)||chain.find(f=>f.id===id)?.type!==e.type){e.dispose();entries.delete(id);}
 for(const f of chain){let e=entries.get(f.id);if(!e){e=make(f);entries.set(f.id,e);}e.update(f);}
 const active=chain.filter(f=>f.enabled),sig=JSON.stringify(active.map(f=>[f.id,f.type]));if(sig!==signature){input.disconnect();for(const e of entries.values())e.end.disconnect();let prev=input;for(const f of active){const e=entries.get(f.id);prev.connect(e.start);prev=e.end;}prev.connect(output);signature=sig;}
 }
 update({chain:[]});return {input,output,update,previewInput(id){let prev=input;for(const f of currentChain){if(f.id===id)return prev;if(f.enabled)prev=entries.get(f.id)?.end||prev;}return prev;},learnNoise:id=>entries.get(id)?.learnNoise(),getStatus:id=>entries.get(id)?.status()||'',getParameters:id=>entries.get(id)?.params()||[],dispose(){input.disconnect();output.disconnect();for(const e of entries.values())e.dispose();entries.clear();}};
}
return {types,normalizeInsert,normalizeChain,migrate,create};
});
