(() => {
'use strict';
const modules=new WeakMap();
function create(context,end){
 const input=context.createGain();input.connect(end);
 let node=null,config=null,disposed=false,pending=null,serial=0,status='Loading noise reduction';
 const send=()=>{if(node&&config)node.port.postMessage({type:'config',config:{...config,profile:config.profileRate===context.sampleRate?config.profile:null}});};
 const cancel=()=>{if(pending){clearTimeout(pending.timer);pending.reject(Error('Noise profile capture cancelled'));pending=null;}node?.port.postMessage({type:'cancel'});};
 let ready=modules.get(context);
 if(!ready){ready=context.audioWorklet.addModule('noiseReductionWorklet.js');modules.set(context,ready);}
 ready=ready.then(()=>{if(disposed)return;node=new AudioWorkletNode(context,'liturgia-noise-reduction');node.port.onmessage=({data:d})=>{if(d.type==='profile'&&pending?.id===d.id){const p=pending;pending=null;clearTimeout(p.timer);p.resolve({profile:d.profile,profileRate:d.rate});}};send();input.disconnect(end);input.connect(node).connect(end);status='';}).catch(e=>{status='Noise reduction unavailable: '+e.message;});
 return {input,update(f){config=f;send();},getStatus(){return status||(config?.profileRate!==context.sampleRate&&config?.profile?'Sample rate changed; capture a new profile':'');},async learn(){await ready;if(disposed||!node)throw Error(status||'Noise reduction unavailable');cancel();return new Promise((resolve,reject)=>{const id=++serial,timer=setTimeout(cancel,6000);pending={id,resolve,reject,timer};node.port.postMessage({type:'learn',id});});},cancel,dispose(){disposed=true;cancel();input.disconnect();node?.disconnect();node?.port.close();}};
}
window.streamNoiseReduction={create};
})();
