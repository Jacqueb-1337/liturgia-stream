const N=1024,LATENCY=4;
class VstBridge extends AudioWorkletProcessor{
 constructor(){super();this.index=0;this.seq=0;this.input=new Float32Array(N*2);this.dry=new Map();this.wet=new Map();this.play=null;this.port.onmessage=e=>{const {seq,data}=e.data;if(data instanceof ArrayBuffer&&data.byteLength===N*8&&seq>=this.seq-LATENCY&&seq<this.seq)this.wet.set(seq,new Float32Array(data));};}
 process(inputs,outputs){
  const src=inputs[0]||[],out=outputs[0];
  if(!out?.length)return true;
  for(let i=0;i<out[0].length;i++){
   if(this.index===0){
    const target=this.seq-LATENCY;this.play=this.wet.get(target)||this.dry.get(target)||null;
    this.wet.delete(target);this.dry.delete(target);
    for(const key of this.wet.keys())if(key<target)this.wet.delete(key);
   }
   const k=this.index;
   this.input[k]=src[0]?.[i]||0;this.input[N+k]=src[1]?.[i]??this.input[k];
   for(let c=0;c<out.length;c++)out[c][i]=this.play?.[(c%2)*N+k]||0;
   if(++this.index===N){
    const block=this.input;this.dry.set(this.seq,block);
    const copy=block.slice();this.port.postMessage({seq:this.seq,data:copy.buffer},[copy.buffer]);
    this.seq++;this.index=0;this.input=new Float32Array(N*2);
   }
  }
  return true;
 }
}
registerProcessor('liturgia-vst-bridge',VstBridge);

class NoiseGate extends AudioWorkletProcessor{
 static get parameterDescriptors(){return [{name:'threshold',defaultValue:-80,minValue:-80,maxValue:-10,automationRate:'k-rate'},{name:'release',defaultValue:.15,minValue:.02,maxValue:1,automationRate:'k-rate'}];}
 constructor(){super();this.gain=1;this.level=0;}
 process(inputs,outputs,p){
  const src=inputs[0]||[],out=outputs[0];if(!out?.length)return true;
  const threshold=10**(p.threshold[0]/20),release=Math.exp(-1/(sampleRate*p.release[0])),attack=Math.exp(-1/(sampleRate*.004));
  for(let i=0;i<out[0].length;i++){
   let peak=0;for(let c=0;c<src.length;c++)peak=Math.max(peak,Math.abs(src[c][i]||0));
   this.level=Math.max(peak,this.level*.999);
   const target=p.threshold[0]<=-80||this.level>=threshold?1:0,alpha=target>this.gain?attack:release;
   this.gain=target+(this.gain-target)*alpha;
   for(let c=0;c<out.length;c++)out[c][i]=(src[c]?.[i]??src[0]?.[i]??0)*this.gain;
  }
  return true;
 }
}
registerProcessor('liturgia-noise-gate',NoiseGate);
