(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.sceneTransitions=api;})(globalThis,()=>{
 const kinds=['none','fade','reveal','slide-left','slide-right','slide-up','slide-down','zoom'];
 function normalize(raw){const n=(v,f)=>Number.isFinite(Number(v))?Math.max(100,Math.min(3000,Math.round(Number(v)))):f;return {entry:kinds.includes(raw?.entry)?raw.entry:'reveal',exit:kinds.includes(raw?.exit)?raw.exit:'none',entryMs:n(raw?.entryMs,550),exitMs:n(raw?.exitMs,550)};}
 function progress(elapsed,ms){const p=Math.max(0,Math.min(1,elapsed/ms));return 1-Math.pow(1-p,3);}
 function duration(kind,ms){return kind==='none'?0:ms;}
 function sample(kind,p,enter,w,h){p=Math.max(0,Math.min(1,p));const d=enter?1-p:p;const f={alpha:1,x:0,y:0,scale:1,clip:null};switch(kind){case 'fade':f.alpha=1-d;break;case 'reveal':f.clip={x:enter?w*d:0,y:0,w:w*(1-d),h};break;case 'slide-left':f.x=enter?w*d:-w*d;break;case 'slide-right':f.x=enter?-w*d:w*d;break;case 'slide-up':f.y=enter?h*d:-h*d;break;case 'slide-down':f.y=enter?-h*d:h*d;break;case 'zoom':f.scale=1-.15*d;f.alpha=1-d;break;}return f;}
 return {kinds,normalize,progress,duration,sample};
});
