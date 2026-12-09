'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawnSync}=require('node:child_process'),assert=require('node:assert/strict');
function verify(dir){
 const ext=process.platform==='win32'?'.exe':'';
 const bin=path.join(dir,'ffmpeg'+ext),probe=path.join(dir,'ffprobe'+ext);
 for(const f of [bin,probe,path.join(dir,'COPYING.GPLv3'),path.join(dir,'SOURCE.txt')])assert(fs.existsSync(f),'Missing '+f);
 const run=(exe,args)=>{const r=spawnSync(exe,args,{encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:8*1024*1024});assert.equal(r.status,0,exe+': '+(r.error||r.stderr));return r.stdout+'\n'+r.stderr;};
 const version=run(bin,['-version']);assert.match(version,/ffmpeg version 8\.1\.4\b/);
 assert(!version.includes('--enable-nonfree'),'Nonredistributable build');
 const enc=run(bin,['-hide_banner','-encoders']);
 for(const name of ['libx264','aac',...(process.platform==='darwin'?['h264_videotoolbox']:['h264_nvenc','h264_amf','h264_qsv'])])assert(new RegExp('\\b'+name+'\\b').test(enc),'Missing encoder '+name);
 assert.match(run(bin,['-hide_banner','-protocols']),/\brtmps\b/);
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'liturgia-ffmpeg-'));
 try{
 const file=path.join(tmp,'sample.flv');
 run(bin,['-v','error','-f','lavfi','-i','testsrc2=s=320x180:r=15','-f','lavfi','-i','sine=frequency=440','-t','1','-c:v','libx264','-c:a','aac','-f','flv',file]);
 const info=JSON.parse(run(probe,['-v','error','-show_streams','-of','json',file]));
 assert(info.streams.some(s=>s.codec_name==='h264'));assert(info.streams.some(s=>s.codec_name==='aac'));
 }finally{fs.rmSync(tmp,{recursive:true,force:true});}
 console.log('PASS FFmpeg package: '+dir);
}
module.exports=verify;
if(require.main===module)verify(path.resolve(process.argv[2]||'ffmpeg-bundle'));
