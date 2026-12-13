const config=window.widgetConfig.normalize(JSON.parse(new URLSearchParams(location.search).get('config')||'{}'));
const path={timer:'timers',lowerthird:'lowerthirds',alert:'alerts'}[config.kind];
const f=document.getElementById('widget'),l=config.layout;
Object.assign(f.style,{left:l.x*100+'%',top:l.y*100+'%',width:l.w*100+'%',height:l.h*100+'%'});
f.src='obs/'+path+'/1/index.html?'+new URLSearchParams(config.params);