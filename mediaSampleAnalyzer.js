'use strict';
const {execFile}=require('child_process');
const fs=require('fs');
const path=require('path');

function run(binary,args,timeout=20000) {
  return new Promise((resolve,reject) => {
    execFile(binary,args,{windowsHide:true,timeout,maxBuffer:10*1024*1024},
      (error,stdout,stderr) => error ? reject(new Error(
        String(stderr || error.message || 'FFmpeg failed').replace(/rtmps?:\/\/\S+/gi,'[destination]').slice(-1200)
      )) : resolve({stdout:String(stdout),stderr:String(stderr)}));
  });
}
function summarizeVideoPackets(packets=[]) {
  let previousDts=null, regressedDts=0, missingTimestamps=0;
  const keyframes=[];
  for(const p of packets) {
    const pts=Number(p.pts_time), dts=Number(p.dts_time);
    if (!Number.isFinite(pts) || !Number.isFinite(dts) || p.pts_time === undefined || p.dts_time === undefined) {
      missingTimestamps++;continue;
    }
    if (previousDts !== null && dts < previousDts - 0.00001) regressedDts++;
    previousDts=dts;
    if (String(p.flags || '').includes('K')) keyframes.push(pts);
  }
  const gaps=keyframes.slice(1).map((v,i)=>v-keyframes[i]).filter(Number.isFinite);
  return {
    videoPackets:packets.length,
    keyframes:keyframes.length,
    maximumKeyframeGapSeconds:gaps.length ? Math.round(Math.max(...gaps)*1000)/1000 : null,
    averageKeyframeGapSeconds:gaps.length ? Math.round(gaps.reduce((a,b)=>a+b,0)/gaps.length*1000)/1000 : null,
    timestampRegressions:regressedDts,
    missingTimestamps
  };
}
async function analyzeEncodedSample(file,ffmpegExecutablePath) {
  const probePath=path.join(path.dirname(ffmpegExecutablePath),process.platform==='win32'?'ffprobe.exe':'ffprobe');
  const probeBinary=fs.existsSync(probePath) ? probePath : 'ffprobe';
  const analysis={samplePath:file,analyzedAt:new Date().toISOString(),warnings:[]};
  const input=['-v','error','-f','mpegts','-i',file];
  try {
    const result=await run(probeBinary,['-v','error','-f','mpegts',
      '-show_entries','stream=codec_type,codec_name,profile,width,height,avg_frame_rate,sample_rate:format=duration',
      '-of','json',file]);
    const data=JSON.parse(result.stdout);
    analysis.durationSeconds=Number(data.format?.duration)||null;
    analysis.streams=(data.streams || []).map(({codec_type,codec_name,profile,width,height,avg_frame_rate,sample_rate})=>({
      codec_type,codec_name,profile,width,height,avg_frame_rate,sample_rate
    }));
    const packetResult=await run(probeBinary,['-v','error','-f','mpegts',
      '-select_streams','v:0','-show_packets',
      '-show_entries','packet=pts_time,dts_time,flags','-of','json',file]);
    analysis.videoTiming=summarizeVideoPackets(JSON.parse(packetResult.stdout).packets || []);
  } catch(error) { analysis.warnings.push('FFprobe could not fully inspect sample: '+error.message); }
  try {
    const nullOutput=process.platform==='win32'?'NUL':'/dev/null';
    await run(ffmpegExecutablePath,['-hide_banner','-v','error','-ss','2',
      '-f','mpegts','-i',file,'-map','0:v:0','-frames:v','90','-f','null',nullOutput],30000);
    analysis.videoDecodes=true;
  } catch(error) {
    analysis.videoDecodes=false;
    analysis.warnings.push('Video decode failed: '+error.message);
  }
  const reportPath=file+'.report.json';
  fs.writeFileSync(reportPath,JSON.stringify(analysis,null,2),{mode:0o600});
  return {...analysis,reportPath};
}
module.exports={analyzeEncodedSample,summarizeVideoPackets};
