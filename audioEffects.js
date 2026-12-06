(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.streamAudioEffects=api;})(typeof globalThis==='object'?globalThis:this,()=>{
'use strict';
const fields=[
 ['highpass','High-pass filter',0,400,1,0,'Hz'],
 ['low','Low shelf (120 Hz)',-18,18,.5,0,'dB'],
 ['mid','Mid EQ (1 kHz)',-18,18,.5,0,'dB'],
 ['high','High shelf (8 kHz)',-18,18,.5,0,'dB'],
 ['threshold','Compressor threshold',-60,0,1,-18,'dB'],
 ['ratio','Compressor ratio',1,20,.5,1,':1'],
 ['attack','Attack',1,100,1,10,'ms'],
 ['release','Release',20,1000,10,150,'ms'],
 ['delay','Audio sync delay',0,500,1,0,'ms'],
 ['gate','Noise gate threshold',-80,-10,1,-80,'dBFS'],
 ['gateRelease','Gate release',20,1000,10,150,'ms'],
 ['makeup','Makeup gain',-18,18,.5,0,'dB']
];
function normalizeParams(value){return Object.fromEntries(Object.entries(value&&typeof value==='object'?value:{}).filter(([k,v])=>/^[a-zA-Z0-9_ .-]{1,120}$/.test(k)&&!['__proto__','prototype','constructor'].includes(k)&&typeof v==='number'&&Number.isFinite(v)).slice(0,128).map(([k,v])=>[k,Math.max(0,Math.min(1,v))]));}
function normalize(value){
 const v=value&&typeof value==='object'?value:{},out={enabled:v.enabled===true};
 for(const [key,,min,max,,def] of fields){const n=typeof v[key]==='number'?v[key]:NaN;out[key]=Number.isFinite(n)?Math.min(max,Math.max(min,n)):def;}
 out.vstPath=typeof v.vstPath==='string'&&/\.vst3$/i.test(v.vstPath)?v.vstPath.slice(0,1024):'';out.vstEnabled=!!out.vstPath&&v.vstEnabled===true;out.vstParams=out.vstPath?normalizeParams(v.vstParams):{};if(Array.isArray(v.chain)){const chain=typeof module==='object'&&module.exports?require('./effectChain'):window.streamEffectChain;out.chain=chain.normalizeChain(v.chain);}return out;
}
function createRack(context){
 const input=context.createGain(),output=context.createGain(),hp=context.createBiquadFilter(),lo=context.createBiquadFilter(),mid=context.createBiquadFilter(),hi=context.createBiquadFilter(),comp=context.createDynamicsCompressor(),delay=context.createDelay(.5),makeup=context.createGain();
 hp.type='highpass';hp.Q.value=.707;lo.type='lowshelf';lo.frequency.value=120;mid.type='peaking';mid.frequency.value=1000;mid.Q.value=1;hi.type='highshelf';hi.frequency.value=8000;
 comp.knee.value=12;
 const nodes=[input,hp,lo,mid,hi,comp,delay,makeup],set=(param,v)=>param.setTargetAtTime(v,context.currentTime,.015);
 const insert=window.streamAudioInsert.create(context,output);
 let signature='';


 function update(value){
 const f=normalize(value),chain=[input];
 set(hp.frequency,Math.max(20,f.highpass));set(lo.gain,f.low);set(mid.gain,f.mid);set(hi.gain,f.high);
 set(comp.threshold,f.threshold);set(comp.ratio,f.ratio);set(comp.attack,f.attack/1000);set(comp.release,f.release/1000);
 set(delay.delayTime,f.delay/1000);set(makeup.gain,10**(f.makeup/20));
 if(f.enabled){if(f.highpass)chain.push(hp);if(f.low||f.mid||f.high)chain.push(lo,mid,hi);if(f.ratio>1)chain.push(comp);if(f.delay)chain.push(delay);if(f.makeup)chain.push(makeup);}
 insert.update(f);chain.push(insert.input);
 const sig=chain.map(n=>nodes.indexOf(n)).join(',');
 if(sig!==signature){for(const n of nodes)n.disconnect();for(let i=1;i<chain.length;i++)chain[i-1].connect(chain[i]);signature=sig;}
 }
 update(null);
 return {input,output,update,getStatus:insert.getStatus,getParameters:insert.getParameters,dispose(){insert.dispose();for(const n of [...nodes,output])n.disconnect();}};
}


function controls(label,value,onChange){
 const cfg=normalize(value),details=document.createElement('details');details.className='audio-effects';details.dataset.audioEffects='true';
 const summary=document.createElement('summary');summary.textContent='Effects: '+(cfg.enabled?'On':'Off');details.append(summary);
 const enabled=document.createElement('input');enabled.type='checkbox';enabled.checked=cfg.enabled;
 const title=document.createElement('label');title.append(enabled,document.createTextNode(' Enable processing'));details.append(title);
 enabled.onchange=()=>{cfg.enabled=enabled.checked;summary.textContent='Effects: '+(cfg.enabled?'On':'Off');onChange({...cfg},true);};
 for(const [key,name,min,max,step,,unit] of fields){
  const line=document.createElement('label'),text=document.createElement('span'),input=document.createElement('input'),out=document.createElement('output');
  text.textContent=name;input.type='range';input.min=min;input.max=max;input.step=step;input.value=cfg[key];input.setAttribute('aria-label',label+' '+name);out.textContent=cfg[key]+' '+unit;
  input.oninput=()=>{cfg[key]=Number(input.value);out.textContent=cfg[key]+' '+unit;onChange({...cfg},false);};input.onchange=()=>onChange({...cfg},true);
  line.append(text,input,out);details.append(line);
 }
 const vrow=document.createElement('div');vrow.className='vst-row';
 const status=document.createElement('small');status.className='vst-status';status.textContent='No plugin';
 const toggle=document.createElement('input');toggle.type='checkbox';toggle.checked=cfg.vstEnabled;toggle.disabled=!cfg.vstPath;toggle.setAttribute('aria-label','Enable VST3 on '+label);
 const selected=document.createElement('span');const reflect=()=>{selected.textContent=cfg.vstPath?cfg.vstPath.split(/[/\\]/).pop():'No VST3 selected';toggle.disabled=!cfg.vstPath;toggle.checked=cfg.vstEnabled;};reflect();
 toggle.onchange=()=>{cfg.vstEnabled=toggle.checked;onChange({...cfg},true);};
 vrow.append(toggle,selected);
 for(const [name,bundle] of [['Add VST3 file',false],['Add VST3 bundle',true]]){const b=document.createElement('button');b.type='button';b.className='button secondary';b.textContent=name;b.onclick=async()=>{try{const path=await window.liturgiaStream.chooseVst(bundle);if(path){cfg.vstPath=path;cfg.vstParams={};cfg.vstEnabled=true;reflect();onChange({...cfg},true);}}catch(e){status.textContent=e.message;}};vrow.append(b);}
 const remove=document.createElement('button');remove.type='button';remove.className='button secondary';remove.textContent='Remove';remove.onclick=()=>{cfg.vstPath='';cfg.vstParams={};cfg.vstEnabled=false;reflect();onChange({...cfg},true);};vrow.append(remove);details.append(vrow,status);
 const paramBox=document.createElement('div');paramBox.className='vst-params';details.append(paramBox);let last='';
 details.renderVstParameters=params=>{const signature=JSON.stringify(params||[]);if(last===signature)return;last=signature;paramBox.replaceChildren();
 for(const param of params||[]){if(typeof param.name!=='string'||!Number.isFinite(param.value))continue;
 const line=document.createElement('label'),name=document.createElement('span'),input=document.createElement('input'),out=document.createElement('output');
 name.textContent=param.name.replaceAll('_',' ');input.type='range';input.min=0;input.max=1;input.step=.001;input.value=cfg.vstParams[param.name]??param.value;out.textContent=Math.round(Number(input.value)*100)+'%';input.setAttribute('aria-label',name.textContent);
 input.oninput=()=>out.textContent=Math.round(Number(input.value)*100)+'%';input.onchange=()=>{cfg.vstParams=normalizeParams({...cfg.vstParams,[param.name]:Number(input.value)});onChange({...cfg},true);};line.append(name,input,out);paramBox.append(line);}
 };

 return details;
}
return {normalize,normalizeParams,createRack,controls,fields};
});
