const {app,nativeImage}=require('electron'),fs=require('fs'),path=require('path'),os=require('os'),assert=require('assert/strict');
const Design=require('../obs/designer/design'),{createWidgetCapture}=require('../widgetCapture');
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'stream-widget-')));
app.whenReady().then(async()=>{
 const folder=path.join(app.getPath('userData'),'widget-backgrounds');fs.mkdirSync(folder);
 const file=path.join(folder,'12345678-1234-1234-1234-123456789abc.png');
 fs.writeFileSync(file,nativeImage.createFromBitmap(Buffer.from([0,0,255,255]),{width:1,height:1}).toPNG());
 const d=Design.defaults();d.layers=[];Object.assign(d.background,{mode:'image',imagePath:file,fit:'fill',cropLeft:25});
 let capture;
 const timeout=setTimeout(()=>{console.error('Timed out waiting for widget pixels');capture.stop();app.exit(1);},12000);
 capture=createWidgetCapture({getInstance:()=>null,send:frame=>{
  const img=nativeImage.createFromBuffer(frame.png),size=img.getSize(),p=img.toBitmap();
  const pixel=(x,y)=>Array.from(p.subarray((y*size.width+x)*4,(y*size.width+x)*4+4));
  const left=pixel(10,100),right=pixel(200,100);
  if(left[3]===0&&right[2]>240&&right[3]===255){
   clearTimeout(timeout);console.log(JSON.stringify({left,right,size}));capture.stop();app.exit(0);
  }else capture.ack(frame.id);
 }});
 capture.sync([{id:'test',width:400,height:240,widget:{mode:'independent',kind:'timer',design:d}}]);
}).catch(e=>{console.error(e);app.exit(1)});