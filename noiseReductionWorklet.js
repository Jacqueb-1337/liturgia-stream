'use strict';
// Streaming spectral noise reduction, 2048-point FFT with 75% overlap.
const N=2048,H=512,B=N/2+1,TAU=2*Math.PI;
const windowFn=Float64Array.from({length:N},(_,i)=>.5-.5*Math.cos(TAU*i/N));
const cos=Float64Array.from({length:N/2},(_,i)=>Math.cos(TAU*i/N));
const sin=Float64Array.from({length:N/2},(_,i)=>Math.sin(TAU*i/N));
const rev=Uint16Array.from({length:N},(_,i)=>{let r=0;for(let j=0;j<11;j++)r=(r<<1)|((i>>j)&1);return r;});
function fft(r,m,inverse=false){
 for(let i=0;i<N;i++){const j=rev[i];if(j>i){let x=r[i];r[i]=r[j];r[j]=x;x=m[i];m[i]=m[j];m[j]=x;}}
 for(let len=2;len<=N;len*=2){const half=len/2,stride=N/len;for(let p=0;p<N;p+=len)for(let j=0;j<half;j++){
 const a=p+j,b=a+half,c=cos[j*stride],s=sin[j*stride]*(inverse?1:-1),x=r[b]*c-m[b]*s,y=r[b]*s+m[b]*c;
 r[b]=r[a]-x;m[b]=m[a]-y;r[a]+=x;m[a]+=y;
 }}
 if(inverse)for(let i=0;i<N;i++){r[i]/=N;m[i]/=N;}
}
class SpectralChannel{
 constructor(){this.input=new Float64Array(N);this.output=new Float64Array(N);this.r=new Float64Array(N);this.m=new Float64Array(N);this.gain=new Float64Array(B).fill(1);this.prefix=new Float64Array(B+1);this.previous=new Float64Array(B);this.older=new Float64Array(B);this.pos=0;this.count=0;}
 step(x,config,learn){const p=this.pos,y=this.output[p];this.output[p]=0;this.input[p]=x;this.pos=(p+1)%N;if(++this.count%H===0)this.frame(config,learn);return y;}
 frame(config,learn){const {r,m,pos,input,output,gain,prefix,previous,older}=this;
 for(let i=0;i<N;i++){r[i]=input[(pos+i)%N]*windowFn[i];m[i]=0;}fft(r,m);
 const floor=10**(-config.reduction/20),threshold=config.sensitivity*Math.LN10,profile=config.profile,band=config.smoothing;
 prefix[0]=0;
 for(let i=0;i<B;i++){
 const power=r[i]*r[i]+m[i]*m[i];if(learn)learn[i]+=power;
 const median=Math.max(Math.min(power,previous[i]),Math.min(Math.max(power,previous[i]),older[i]));
 older[i]=previous[i];previous[i]=power;
 const target=profile&&median<=Math.max(1e-20,profile[i]*threshold)?floor:1;
 gain[i]=target>=gain[i]?target:Math.max(target,gain[i]*.7);
 prefix[i+1]=prefix[i]+Math.log(Math.max(floor,gain[i]));
 }
 for(let i=0;i<N;i++){const k=i<=N/2?i:N-i,lo=Math.max(0,k-band),hi=Math.min(B,k+band+1);
 let g=profile?Math.exp((prefix[hi]-prefix[lo])/(hi-lo)):1;
 if(config.residue&&profile)g=1-g;r[i]*=g;m[i]*=g;}
 fft(r,m,true);for(let i=0;i<N;i++)output[(pos+i)%N]+=r[i]*windowFn[i]/1.5;
 }
}
if(typeof module==='object')module.exports={SpectralChannel,N,H,B,fft};
if(typeof AudioWorkletProcessor!=='undefined'){
 class NoiseReductionProcessor extends AudioWorkletProcessor{
 constructor(){super();this.channels=[];this.config={reduction:28,sensitivity:12.5,smoothing:11,residue:false,profile:null};this.learn=null;
 this.port.onmessage=({data:d})=>{if(d.type==='config')this.config=d.config;else if(d.type==='learn')this.learn={id:d.id,sum:new Float64Array(B),frames:0,remaining:Math.ceil(sampleRate*2/H),skip:4};else if(d.type==='cancel')this.learn=null;};}
 process(inputs,outputs){const input=inputs[0],output=outputs[0];if(!input?.length||!output?.length)return true;
 for(let i=0;i<output.length;i++)if(!this.channels[i])this.channels[i]=new SpectralChannel();
 for(let i=0;i<output[0].length;i++){
 const l=this.learn,frame=(this.channels[0].count+1)%H===0;
 for(let c=0;c<output.length;c++)output[c][i]=this.channels[c].step(input[c]?.[i]??input[0][i]??0,this.config,l&&!l.skip?l.sum:null);
 if(l&&frame){if(l.skip)l.skip--;else{l.frames+=output.length;if(--l.remaining===0){this.learn=null;const profile=Array.from(l.sum,x=>x/l.frames);this.port.postMessage({type:'profile',id:l.id,profile,rate:sampleRate});}}}
 }return true;}
 }
 registerProcessor('liturgia-noise-reduction',NoiseReductionProcessor);
}
