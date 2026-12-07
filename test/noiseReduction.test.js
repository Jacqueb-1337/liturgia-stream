const {SpectralChannel,N,H,B}=require('../noiseReductionWorklet');
const {normalizeInsert}=require('../effectChain');
const config={reduction:28,sensitivity:12.5,smoothing:11,residue:false,profile:null};
const signal=i=>.02*Math.sin(2*Math.PI*80*i/N)+.01*Math.sin(2*Math.PI*121*i/N);
function process(c,fn,length){const ch=new SpectralChannel();return Array.from({length},(_,i)=>ch.step(fn(i),c,null));}
function rms(x){return Math.sqrt(x.reduce((a,v)=>a+v*v,0)/x.length);}
test('without profile passes through after exact FFT frame delay',()=>{const out=process(config,signal,N*5);expect(Math.max(...out.slice(N*2).map((x,i)=>Math.abs(x-signal(i+N))))).toBeLessThan(1e-10);});
test('learned noise attenuates stationary background and residue reconstructs the removed signal',()=>{
 const ch=new SpectralChannel(),sum=new Float64Array(B),length=N*50;
 for(let i=0;i<length;i++)ch.step(signal(i),config,i>=N?sum:null);
 const profile=Array.from(sum,x=>x/((length-N)/H));
 const reduced=process({...config,profile},signal,N*40).slice(N*20);
 const residue=process({...config,profile,residue:true},signal,N*40).slice(N*20);
 const dry=reduced.map((_,i)=>signal(i+N*19));
 expect(rms(reduced)/rms(dry)).toBeLessThan(.055);
 expect(rms(dry.map((x,i)=>x-reduced[i]-residue[i]))).toBeLessThan(1e-10);
});
test('defaults and persistent profile survive effect normalization',()=>{const profile=Array(B).fill(.01);expect(normalizeInsert({type:'noiseReduction',profile,profileRate:48000})).toMatchObject({...config,profile,profileRate:48000});expect(normalizeInsert({type:'noiseReduction',profile:[1]}).profile).toBeNull();});
