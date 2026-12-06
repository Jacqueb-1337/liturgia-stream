'use strict';
const http=require('http');
const {REDIRECT}=require('./restreamAuth');
const id=process.env.RESTREAM_CLIENT_ID, secret=process.env.RESTREAM_CLIENT_SECRET;
if(!id||!secret) throw Error('Set RESTREAM_CLIENT_ID and RESTREAM_CLIENT_SECRET on the server.');
http.createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Content-Type','application/json');
  const send=(status,body)=>{res.writeHead(status);res.end(JSON.stringify(body));};
  if(req.method!=='POST'||req.url!=='/restream/token')return send(404,{error:'Not found'});
  try{
    let raw='';
    for await(const chunk of req){raw+=chunk;if(raw.length>8192)return send(413,{error:'Too large'});}
    const input=JSON.parse(raw);
    const params=input.grant_type==='authorization_code'&&typeof input.code==='string'
      ? {grant_type:'authorization_code',code:input.code,redirect_uri:REDIRECT}
      : input.grant_type==='refresh_token'&&typeof input.refresh_token==='string'
      ? {grant_type:'refresh_token',refresh_token:input.refresh_token}:null;
    if(!params)return send(400,{error:'Invalid grant'});
    const upstream=await fetch('https://api.restream.io/oauth/token',{method:'POST',headers:{
      Authorization:'Basic '+Buffer.from(id+':'+secret).toString('base64'),
      'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(params),signal:AbortSignal.timeout(15000)});
    const data=await upstream.json();
    if(!upstream.ok)return send(upstream.status,{error:'Restream rejected authorization'});
    send(200,{access_token:data.access_token,refresh_token:data.refresh_token,expires_in:data.expires_in});
  }catch{send(502,{error:'Token exchange unavailable'});}
}).listen(Number(process.env.PORT||8792),'127.0.0.1');
