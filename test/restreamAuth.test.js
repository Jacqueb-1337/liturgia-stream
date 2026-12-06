'use strict';
const {authorize,REDIRECT,SCOPES}=require('../restreamAuth');
const http=require('http');
const get=url=>new Promise((resolve,reject)=>http.get(url,r=>{r.resume();r.on('end',()=>resolve(r.statusCode));}).on('error',reject));
test('OAuth uses registered URI and rejects forged state before accepting valid code',async()=>{
  const code=await authorize({clientId:'public-test-id',timeout:5000,openExternal:async raw=>{
    const u=new URL(raw);
    expect(u.origin).toBe('https://api.restream.io');
    expect(u.searchParams.get('redirect_uri')).toBe(REDIRECT);
    expect(u.searchParams.get('scope')).toBe(SCOPES);
    const state=u.searchParams.get('state');
    expect(state).toMatch(/^[a-f0-9]{64}$/);
    expect(await get(REDIRECT+'?code=forged&state=wrong')).toBe(400);
    expect(await get(REDIRECT+'?code=valid-code&state='+state)).toBe(200);
  }});
  expect(code).toBe('valid-code');
});
test('missing client configuration fails closed',async()=>{
  await expect(authorize({clientId:''})).rejects.toThrow('not configured');
});


test('preflight reasserts selected channels only and verifies selection',async()=>{
 const fs=require('fs/promises'),os=require('os'),path=require('path');
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'restream-test-')), prior=global.fetch;
 try{
  await fs.writeFile(path.join(dir,'restream-account.enc'),JSON.stringify({access_token:'mock',expiresAt:Date.now()+3600000}));
  const data=[{id:1,enabled:true},{id:2,active:false},{id:3}];
  global.fetch=jest.fn(async (url,opts)=>({ok:true,status:opts.method==='PATCH'?204:200,text:async()=>JSON.stringify(data)}));
  const client=require('../restreamAuth').createRestreamClient({directory:dir,safeStorage:{decryptString:b=>String(b)}});
  expect((await client.prepareChannels()).map(c=>c.active)).toEqual([true,false,null]);
  const writes=global.fetch.mock.calls.filter(([,o])=>o.method==='PATCH');
  expect(writes).toHaveLength(1);expect(writes[0][0]).toMatch(/channel\/1$/);expect(JSON.parse(writes[0][1].body)).toEqual({active:true});
  data[0].enabled=false;await expect(client.prepareChannels()).rejects.toThrow('No Restream destinations enabled');
 }finally{global.fetch=prior;await fs.rm(dir,{recursive:true,force:true});}
});


test('502 after a successful channel update reconciles without another write',async()=>{
 const fs=require('fs/promises'),os=require('os'),path=require('path');
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'restream-test-')),prior=global.fetch;
 try{
  await fs.writeFile(path.join(dir,'restream-account.enc'),JSON.stringify({access_token:'mock',expiresAt:Date.now()+3600000}));
  let active=false,writes=0;
  global.fetch=jest.fn(async (url,opts)=>{if(opts.method==='PATCH'){writes++;active=JSON.parse(opts.body).active;return {ok:false,status:502};}return {ok:true,status:200,text:async()=>JSON.stringify([{id:1,enabled:active}])};});
  const client=require('../restreamAuth').createRestreamClient({directory:dir,safeStorage:{decryptString:b=>String(b)}});
  await client.setChannel(1,true);expect(writes).toBe(1);expect(active).toBe(true);
 }finally{global.fetch=prior;await fs.rm(dir,{recursive:true,force:true});}
});

test('channel update retries temporary gateway failures but stops on permanent auth errors',async()=>{
 const fs=require('fs/promises'),os=require('os'),path=require('path');
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'restream-test-')),prior=global.fetch;
 try{
  await fs.writeFile(path.join(dir,'restream-account.enc'),JSON.stringify({access_token:'mock',expiresAt:Date.now()+3600000}));
  let writes=0,active=false;
  global.fetch=jest.fn(async(_url,opts)=>{if(opts.method==='PATCH'){writes++;if(writes<3)return {ok:false,status:writes===1?502:503};active=true;return {ok:true,status:204};}return {ok:true,status:200,text:async()=>JSON.stringify([{id:1,active}])};});
  const client=require('../restreamAuth').createRestreamClient({directory:dir,safeStorage:{decryptString:b=>String(b)}});
  await client.setChannel(1,true);expect(writes).toBe(3);expect(active).toBe(true);
  global.fetch=jest.fn(async()=>({ok:false,status:401}));await expect(client.setChannel(1,false)).rejects.toThrow('401');expect(global.fetch).toHaveBeenCalledTimes(1);
 }finally{global.fetch=prior;await fs.rm(dir,{recursive:true,force:true});}
});

test('link uses injected transport for token exchange and stream key request',async()=>{
 const fs=require('fs/promises'),os=require('os'),path=require('path');
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'restream-link-'));
 try{
  const fetchImpl=jest.fn(async(url,options)=>url.includes('token.php')?{ok:true,json:async()=>({access_token:'mock-access',refresh_token:'mock-refresh'})}:{ok:true,status:200,text:async()=>JSON.stringify({streamKey:'mock-key'})});
  const client=require('../restreamAuth').createRestreamClient({directory:dir,clientId:'test',brokerUrl:'https://example.test/token.php',safeStorage:{isEncryptionAvailable:()=>true,encryptString:v=>Buffer.from(v)},fetchImpl,openExternal:async raw=>{const state=new URL(raw).searchParams.get('state');await get(REDIRECT+'?code=test-code&state='+state);}});
  await expect(client.link()).resolves.toEqual({streamKey:'mock-key'});
  expect(fetchImpl).toHaveBeenCalledTimes(2);
  expect(fetchImpl.mock.calls[0][0]).toBe('https://example.test/token.php');
  expect(fetchImpl.mock.calls[1][0]).toBe('https://api.restream.io/v2/user/streamKey');
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
test('token broker connection failure is attributed without exposing authorization credentials',async()=>{
 const client=require('../restreamAuth').createRestreamClient({directory:require('os').tmpdir(),clientId:'test',brokerUrl:'https://example.test/token.php',safeStorage:{isEncryptionAvailable:()=>true},fetchImpl:async()=>{throw new TypeError('fetch failed',{cause:{code:'UNABLE_TO_VERIFY_LEAF_SIGNATURE'}});},openExternal:async raw=>{await get(REDIRECT+'?code=private-test-code&state='+new URL(raw).searchParams.get('state'));}});
 await expect(client.link()).rejects.toThrow('Liturgia Restream token service could not connect (UNABLE_TO_VERIFY_LEAF_SIGNATURE)');
});
