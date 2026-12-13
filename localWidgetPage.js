const config=window.widgetConfig.normalize(JSON.parse(new URLSearchParams(location.search).get('config')||'{}'));
const path={timer:'timers',lowerthird:'lowerthirds',alert:'alerts'}[config.kind];
const f=document.getElementById('widget'),l=config.layout;
Object.assign(f.style,{left:l.x*100+'%',top:l.y*100+'%',width:l.w*100+'%',height:l.h*100+'%'});
const params=new URLSearchParams(config.params);if(config.design){params.set('design',JSON.stringify(config.design));params.set('kind',config.kind);const image=new URLSearchParams(location.search).get('imageUrl');if(image)params.set('imageUrl',image);f.src='obs/designer/index.html?'+params;}else f.src='obs/'+path+'/1/index.html?'+params;