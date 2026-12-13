const {app,nativeImage}=require('electron'),fs=require('fs'),path=require('path'),http=require('http'),{WebSocketServer}=require('ws');
const {createWidgetCapture}=require('../widgetCapture'),D=require('../obs/designer/design');
const worship=path.resolve(__dirname,'../../liturgia-2');
app.whenReady().then(async()=>{
 const d=D.defaults();d.layers=[];Object.assign(d.background,{mode:'solid',cropLeft:25});d.background.stops[0].color='#ff0000';
 const url='/obs/designer/index.html?'+new URLSearchParams({design:JSON.stringify(d)});
 const server=http.createServer((req,res)=>{const u=new URL(req.url,'http://localhost'),name=u.pathname==='/'?'network-receiver.html':u.pathname.slice(1);const file=path.join(worship,name);
 if(!['network-receiver.html','obs/designer/index.html','obs/designer/design.js','obs/designer/runtime.js'].includes(name)){res.writeHead(404);return res.end();}
 res.setHeader('Content-Type',name.endsWith('.js')?'application/javascript':'text/html');res.end(fs.readFileSync(file));});
 const ws=new WebSocketServer({server});ws.on('connection',s=>s.send(JSON.stringify({type:'content',data:{isWebsite:true,obsWidgetVisible:true,obsWidgetUrl:url,obsWidgetLayout:{x:0,y:0,w:1,h:1}}})));
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let capture;
 const timeout=setTimeout(()=>{capture.stop();console.error('Timeout');app.exit(1)},15000);
 capture=createWidgetCapture({getInstance:()=>({url:'http://127.0.0.1:'+server.address().port}),send:f=>{const i=nativeImage.createFromBuffer(f.png),b=i.toBitmap(),w=i.getSize().width;if(b[4*(100*w+10)+3]===0&&b[4*(100*w+200)+2]>240){clearTimeout(timeout);capture.stop();console.log('PASS Worship receiver to Stream follow capture');app.exit(0);}else capture.ack(f.id)}});
 capture.sync([{id:'follow',key:'fixture',width:400,height:240,widget:{mode:'follow'}}]);
});