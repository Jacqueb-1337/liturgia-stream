'use strict';
// Offline smoke test for the production WebM -> shared libx264 MPEG-TS ->
// independently remuxed FLV outputs. No account keys or network access.
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawn, execFileSync} = require('child_process');
const {MultiOutputManager} = require('../multiOutputManager');
const ffmpeg = process.env.LITURGIA_FFMPEG ||
  (process.platform === 'win32'
    ? 'C:\\ProgramData\\chocolatey\\lib\\ffmpeg\\tools\\ffmpeg\\bin\\ffmpeg.exe'
    : 'ffmpeg');
const ffprobe = path.join(path.dirname(ffmpeg),
  process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe');
const source = process.argv[2] ||
  path.join(os.tmpdir(), 'liturgia-transport-test', 'source.webm');
const outputDir = path.join(os.tmpdir(), 'liturgia-multistream-x264-smoke');
fs.mkdirSync(outputDir, {recursive:true});
const paths = ['facebook.flv', 'youtube.flv'].map(name=>path.join(outputDir,name));
for(const f of paths) { try{fs.unlinkSync(f);}catch(error){if(error.code!=='ENOENT')throw error;} }
const manager = new MultiOutputManager({spawnProcess:(_bin,args,options)=>spawn(ffmpeg,args,options)});
const active = new Set();
const failures = [];
manager.on('status', status=>{
  if (status.sourceId && status.state === 'live') active.add(status.sourceId);
  if(status.state === 'reconnecting') failures.push({source:status.sourceId||'encoder',error:status.error});
});
const runtime = {available:true,executablePath:ffmpeg,
  supported:[{id:'libx264',label:'Software H264'}],encoder:{id:'libx264',label:'Software H264'}};
const output = {width:640,height:360,fps:30,videoBitrateKbps:1600,
  audioBitrateKbps:128,audioSampleRate:48000};
function inspect(file) {
  const metadata=JSON.parse(execFileSync(ffprobe,['-v','error',
    '-show_entries','stream=codec_name,codec_type,width,height,profile,level',
    '-of','json',file],{encoding:'utf8',timeout:15000}));
  const streams=metadata.streams||[];
  if(!streams.some(s=>s.codec_name==='h264')||!streams.some(s=>s.codec_name==='aac'))
    throw new Error('FLV missing H264/AAC: '+JSON.stringify({file,streams}));
  execFileSync(ffmpeg,['-hide_banner','-loglevel','error','-i',file,'-map','0:v:0',
    '-frames:v','30','-f','null','-'],{timeout:20000,stdio:['ignore','ignore','pipe']});
  return {file,bytes:fs.statSync(file).size,streams};
}
(async()=>{
  try {
    await manager.start({runtime,output,destinations:[
      {id:'facebook',name:'Facebook offline test',platform:'facebook',outputUrl:paths[0]},
      {id:'youtube',name:'YouTube offline test',platform:'other',outputUrl:paths[1]}
    ]});
    const media=fs.createReadStream(source,{highWaterMark:32768});
    for await(const chunk of media) await manager.writeChunk(chunk);
    await new Promise(resolve=>setTimeout(resolve,18000));
    await manager.stop();
    const reports=paths.map(inspect);
    console.log(JSON.stringify({ok:true,selectedEncoder:manager.currentEncoder?.id,
      publishersTransmitting:[...active],failures,reports},null,2));
  } catch(error) {
    console.error(JSON.stringify({ok:false,message:error.message,
      failures,files:paths.map(f=>({path:f,exists:fs.existsSync(f),
      bytes:fs.existsSync(f)?fs.statSync(f).size:0}))},null,2));
    await manager.stop().catch(()=>{});
    process.exitCode=1;
  }
})();
