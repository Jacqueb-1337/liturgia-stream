(() => {
'use strict';
window.createEqAudition=(container,initial,channelId,getRack,onApply,onCancel)=>{
 let draft=structuredClone(initial),generation=0,session=null,disposed=false,starting=false;
 const bar=document.createElement('div');bar.className='eq-audition-actions';
 const button=(label,fn)=>{const b=document.createElement('button');b.type='button';b.className='button secondary';b.textContent=label;b.onclick=fn;bar.append(b);return b;};
 const start=button('Preview audio',()=>session||starting?stop():void begin());

 const cancel=button('Cancel edits',()=>{dispose();onCancel();});
 const status=document.createElement('p');status.className='eq-hint';status.textContent='Draft changes do not affect the program until saved with the checkmark.';
 const legend=document.createElement('p');legend.className='eq-hint';legend.textContent='Gray: before · Green: after (spectrum, -100 to 0 dBFS). No speaker monitoring.';
 status.setAttribute('role','status');status.classList.add('eq-preview-status');
 const visual=window.eqVisual.create(container,draft,(patch)=>{draft={...draft,...patch};session?.rack.update({chain:[{...draft,enabled:true}]});},outputAudioContext?.sampleRate||48000);
 container.prepend(status);container.append(bar,legend);
 function stop(){++generation;starting=false;const s=session;session=null;if(s){clearInterval(s.timer);try{s.tap?.disconnect(s.rack.input);s.tap?.disconnect(s.before);}catch{}for(const n of s.sources||[])try{n.disconnect();}catch{}try{s.rack.dispose();s.before.disconnect();s.after.disconnect();s.silent.disconnect();}catch{}for(const stream of s.streams)stream.getTracks().forEach(t=>t.stop());if(s.own)s.context.close().catch(()=>{});}visual.setSpectrum(null,null,48000);start.textContent='Preview audio';status.textContent='Preview stopped. Click Preview audio to resume.';}
 async function begin(){const g=++generation;starting=true;start.textContent='Stop preview';status.textContent='Starting audio preview...';let context,own=false,tap,streams=[],sources=[],r,before,after,silent;
 try{tap=getRack()?.previewInput(initial.id);if(tap&&tap.context.state!=='closed')context=tap.context;else{own=true;context=new AudioContext({sampleRate:48000});await context.resume();tap=context.createGain();const inputs=channelId==='master'?audioInputs():audioInputs().filter(i=>i.id===channelId);if(!inputs.length)throw Error('Add an audio input first.');for(const i of inputs){const track=audioStream?.getAudioTracks()[0],reuse=track?.readyState==='live'&&(track.getSettings().deviceId===i.id||testedAudioDeviceId===i.id);const stream=reuse?audioStream:await navigator.mediaDevices.getUserMedia({audio:{deviceId:{exact:i.id}},video:false});if(!reuse)streams.push(stream);if(g!==generation||disposed)throw Error('Preview cancelled');const source=context.createMediaStreamSource(stream),gain=context.createGain();gain.gain.value=channelId==='master'?(i.muted?0:i.gain??1):1;source.connect(gain).connect(tap);sources.push(source,gain);}}
 if(g!==generation||disposed)throw Error('Preview cancelled');r=window.streamEffectChain.create(context);r.update({chain:[{...draft,enabled:true}]});before=context.createAnalyser();after=context.createAnalyser();for(const a of [before,after]){a.fftSize=8192;a.smoothingTimeConstant=.35;}silent=context.createGain();silent.gain.value=0;tap.connect(before);tap.connect(r.input);r.output.connect(after);before.connect(silent);after.connect(silent);silent.connect(context.destination);
 const a=new Float32Array(before.frequencyBinCount),b=new Float32Array(after.frequencyBinCount);const s={context,own,tap,streams,sources,rack:r,before,after,silent,timer:null};session=s;starting=false;status.textContent=own?'Previewing raw device audio. Use the checkmark to save its effects.':'Previewing signal at this insert. Program unchanged.';s.timer=setInterval(()=>{if(disposed||!container.isConnected||!container.getClientRects().length||context.state==='closed'){stop();return;}before.getFloatFrequencyData(a);after.getFloatFrequencyData(b);visual.setSpectrum(a,b,context.sampleRate);const peak=Math.max(...a),out=Math.max(...b);status.textContent=Number.isFinite(peak)&&peak>-100?'Input '+peak.toFixed(0)+' dBFS | Processed '+(Number.isFinite(out)?out.toFixed(0):'-inf')+' dBFS | Preview only':'Listening: no measurable input signal';},65);
 }catch(e){try{if(r)tap?.disconnect(r.input);if(before)tap?.disconnect(before);}catch{}r?.dispose();before?.disconnect();after?.disconnect();silent?.disconnect();for(const n of sources)n.disconnect();for(const stream of streams)stream.getTracks().forEach(t=>t.stop());if(own&&context)context.close().catch(()=>{});if(g===generation&&!disposed){starting=false;start.textContent='Preview audio';status.textContent=e.message;}}
 }
 function dispose(){if(disposed)return;disposed=true;visual.finishMotion?.();stop();}
 void begin();
 dispose.commit=()=>{if(disposed)return null;visual.finishMotion?.();const result=structuredClone(draft);dispose();return result;};return dispose;
};
})();
