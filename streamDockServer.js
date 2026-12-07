'use strict';
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const ACTIONS=new Set(['status','mixer-status','focus','preview-scene','take-scene','mute','gain','monitor','edit-fx','start','stop']);
function startStreamDock({appData,request}){
 const dir=path.join(appData,'LiturgiaLocalControl'),file=path.join(dir,'stream.json'),token=crypto.randomBytes(32).toString('hex');
 fs.mkdirSync(dir,{recursive:true,mode:0o700});
 const server=http.createServer((req,res)=>{
  const answer=(code,data)=>{if(res.destroyed)return;res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
  if(req.method!=='POST'||req.url!=='/control'||req.headers.authorization!=='Bearer '+token){answer(403,{error:'Unauthorized'});return;}
  let body='';req.on('data',chunk=>{body+=chunk;if(body.length>8192)req.destroy();});
  req.on('end',async()=>{try{const m=JSON.parse(body);if(!ACTIONS.has(m.action))throw Error('Unknown action');answer(200,await request(m));}catch(e){answer(400,{error:e.message||'Stream request failed'});}});
 });
 server.on('error',e=>console.warn('[Stream dock]',e.message));
 server.listen(0,'127.0.0.1',()=>{const tmp=file+'.'+process.pid;fs.writeFileSync(tmp,JSON.stringify({port:server.address().port,token}),{mode:0o600});fs.renameSync(tmp,file);});
 return ()=>{server.close();try{if(JSON.parse(fs.readFileSync(file,'utf8')).token===token)fs.unlinkSync(file);}catch(_){}};
}
module.exports={startStreamDock};
