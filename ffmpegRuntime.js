'use strict';

const { execFile } = require('child_process');
const path = require('path');
const fs = require('fs');

const ENCODER_PREFERENCE = [
  { id: 'h264_nvenc', label: 'NVIDIA NVENC' },
  { id: 'h264_qsv', label: 'Intel Quick Sync' },
  { id: 'h264_amf', label: 'AMD AMF' },
  { id: 'h264_videotoolbox', label: 'Apple VideoToolbox' },
  { id: 'libx264', label: 'Software H.264' }
];

function parseAvailableEncoders(output) {
  const encoders = new Set();
  for (const line of String(output || '').split(/\r?\n/)) {
    const match = line.match(/^\s*[VAS\.D]{6}\s+([\w]+)\s+/);
    if (match) encoders.add(match[1]);
  }
  return encoders;
}

function choosePreferredEncoder(encoders) {
  return ENCODER_PREFERENCE.find((encoder) => encoders.has(encoder.id)) || null;
}

const ENCODER_CHOICES = new Set(['auto', ...ENCODER_PREFERENCE.map(item => item.id)]);
function normalizedEncoderChoice(value) {
  return value==='browser_h264'||ENCODER_CHOICES.has(value) ? value : 'auto';
}
function selectStreamingEncoder(runtime, preference = 'auto') {
  const requested = normalizedEncoderChoice(preference);
  if (requested === 'auto') return runtime?.encoder?.id || runtime?.supported?.[0]?.id || null;
  if (!runtime?.supported?.some(encoder => encoder.id === requested))
    throw new Error('The selected video encoder (' + requested + ') is not available. Choose a different GPU in Stream Setup.');
  return requested;
}

function executableCandidates(options = {}) {
  const platform = options.platform || process.platform;
  const binaryName = platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const candidates = [];
  if (options.configuredPath) candidates.push(options.configuredPath);
  if (options.resourcesPath) {
    candidates.push(path.join(options.resourcesPath, 'ffmpeg', binaryName));
    candidates.push(path.join(options.resourcesPath, binaryName));
  }
  if (options.appPath) candidates.push(path.join(options.appPath, 'ffmpeg', binaryName));
  // Chocolatey's bin/ffmpeg.exe can be a shim that launches a second FFmpeg
  // process. Prefer the actual binary so stopping one publisher stops it fully.
  if (platform === 'win32' && options.chocolateyRoot)
    candidates.push(path.join(options.chocolateyRoot, 'lib', 'ffmpeg', 'tools', 'ffmpeg', 'bin', binaryName));
  if (platform === 'win32' && options.localAppData) {
    const packages = path.join(options.localAppData,'Microsoft','WinGet','Packages');
    const list=options.readDirectory||((dir)=>fs.readdirSync(dir,{withFileTypes:true}));
    const dirs=dir=>{try{return list(dir).filter(e=>e.isDirectory()).map(e=>e.name).sort().reverse();}catch{return [];}};
    for(const name of dirs(packages).filter(n=>/^Gyan\.FFmpeg(?:\.Essentials)?_/i.test(n))){
      const root=path.join(packages,name);
      for(const folder of dirs(root).filter(n=>/^ffmpeg-/i.test(n)))candidates.push(path.join(root,folder,'bin',binaryName));
      candidates.push(path.join(root,'bin',binaryName),path.join(root,binaryName));
    }
    candidates.push(path.join(options.localAppData,'Microsoft','WinGet','Links',binaryName));
  }
  candidates.push(binaryName);
  return [...new Set(candidates)];
}

function runEncoderProbe(executablePath, execFileImpl = execFile) {
  return new Promise((resolve) => {
    execFileImpl(executablePath, ['-hide_banner', '-encoders'], {
      windowsHide: true,
      timeout: 8000,
      maxBuffer: 5 * 1024 * 1024
    }, (error, stdout, stderr) => {
      if (error) {
        resolve({ available: false, executablePath, encoder: null, supported: [], error: error.message });
        return;
      }
      const encoders = parseAvailableEncoders(String(stdout || '') + '\n' + String(stderr || ''));
      const supported = ENCODER_PREFERENCE.filter((encoder) => encoders.has(encoder.id));
      const preferred = choosePreferredEncoder(encoders);
      resolve({
        available: true,
        executablePath,
        encoder: preferred,
        supported: supported.map((item) => ({ ...item })),
        error: preferred ? null : 'This FFmpeg build has no H.264 encoder.'
      });
    });
  });
}

function buildRtmpUrl(server, streamKey) {
  const value = new URL(String(server || ''));
  if (!['rtmp:', 'rtmps:'].includes(value.protocol) || !value.hostname || value.username || value.password || value.search || value.hash) {
    throw new Error('Enter a valid RTMP or RTMPS server without credentials or query parameters.');
  }
  const key = String(streamKey || '').trim();
  if (!key) throw new Error('Enter a stream key.');
  const question = key.indexOf('?');
  value.pathname = value.pathname.replace(/\/+$/, '') + '/' + encodeURIComponent(question >= 0 ? key.slice(0, question) : key);
  if (question >= 0) value.search = key.slice(question);
  return value.toString();
}

function compatibleH264Level(width, height, fps) {
  // At 1080p/30 Meta's live ingest profile recommends H.264 Level 4.1.
  // Hardware encoders (including AMF) can silently advertise 4.2 when the
  // level is left automatic, even though the frame rate is only 30 FPS.
  if (width <= 1920 && height <= 1080 && fps <= 30) return '4.1';
  if (width <= 1920 && height <= 1080 && fps <= 60) return '4.2';
  return null; // Higher resolutions use encoder-specific automatic levels.
}

function buildOutputArgs(options) {
  const fps = Number(options.fps) || 30;
  const videoBitrate = Number(options.videoBitrateKbps) || 6000;
  const audioBitrate = Number(options.audioBitrateKbps) || 160;
  const keyframeInterval = Math.max(1, Math.round(fps * 2));
  const encoder = options.encoder || 'libx264';
  const args = [
    '-map', '0:v:0', '-map', '1:a:0',
    '-r', String(fps),
    '-c:v', encoder,
    '-b:v', `${videoBitrate}k`,
    '-minrate', `${videoBitrate}k`,
    '-maxrate', `${videoBitrate}k`,
    '-bufsize', `${videoBitrate * 2}k`,
    '-g', String(keyframeInterval),
    '-keyint_min', String(keyframeInterval),
    '-sc_threshold', '0',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-b:a', `${audioBitrate}k`,
    '-ar', String(Number(options.audioSampleRate) || 48000),
    '-ac', '2',
    '-f', 'flv',
    options.outputUrl
  ];
  const level = compatibleH264Level(Number(options.width) || 1920, Number(options.height) || 1080, fps);
  if (level) args.splice(args.indexOf('-pix_fmt'), 0, '-level:v', level);
  if (encoder === 'h264_nvenc') args.splice(6, 0, '-preset', 'p4', '-rc', 'cbr', '-zerolatency', '1');
  else if (encoder === 'h264_qsv') args.splice(6, 0, '-preset', 'medium');
  else if (encoder === 'h264_amf') args.splice(6, 0, '-quality', 'speed', '-rc', 'cbr');
  else if (encoder === 'h264_videotoolbox') args.splice(6, 0, '-realtime', '1', '-allow_sw', '0');
  else args.splice(6, 0, '-preset', 'veryfast', '-tune', 'zerolatency');
  return args;
}

function buildWebmOutputArgs(options = {}) {
  const width = Number(options.width) || 1920;
  const height = Number(options.height) || 1080;
  const fps = Number(options.fps) || 30;
  const videoBitrate = Number(options.videoBitrateKbps) || 6000;
  const audioBitrate = Number(options.audioBitrateKbps) || 160;
  const sampleRate = Number(options.audioSampleRate) || 48000;
  const encoder = options.encoder || 'libx264';
  const outputUrl = String(options.outputUrl || '');
  if (!outputUrl) throw new Error('An RTMP or RTMPS output URL is required.');
  if (![width, height, fps, videoBitrate, audioBitrate, sampleRate].every((value) => Number.isFinite(value) && value > 0)) {
    throw new Error('Output resolution, frame rate, and bitrates must be positive numbers.');
  }
  const args = [
    '-hide_banner', '-loglevel', 'verbose',
    '-progress', 'pipe:2', '-stats_period', '1',
    // Modern FFmpeg removed input thread_queue_size; automatic input queues suffice.
    '-fflags', '+genpts',
    '-f', 'webm', '-i', 'pipe:0',
    '-map', '0:v:0', '-map', '0:a:0',
    '-vf', `scale=${width}:${height}:flags=bicubic`,
    '-r', String(fps),
    '-c:v', encoder
  ];
  if (encoder === 'h264_nvenc') args.push('-preset', 'p4', '-tune', 'll', '-rc', 'cbr');
  else if (encoder === 'h264_qsv') args.push('-preset', 'medium');
  else if (encoder === 'h264_amf') args.push('-quality', 'speed');
  else if (encoder === 'h264_videotoolbox') args.push('-realtime', '1', '-allow_sw', '0');
  else args.push('-preset', 'veryfast', '-tune', 'zerolatency');
  args.push(
    '-b:v', `${videoBitrate}k`,
    '-minrate', `${videoBitrate}k`,
    '-maxrate', `${videoBitrate}k`,
    '-bufsize', `${videoBitrate * 2}k`,
    '-g', String(Math.max(1, Math.round(fps * 2))),
    '-keyint_min', String(Math.max(1, Math.round(fps * 2))),
    '-bf', '0',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-b:a', `${audioBitrate}k`,
    '-ar', String(sampleRate),
    '-ac', '2',
    '-rw_timeout', '15000000',
    '-f', 'flv',
    outputUrl
  );
  const level = compatibleH264Level(width, height, fps);
  if (level) args.splice(args.indexOf('-pix_fmt'), 0, '-level:v', level);
  return args;
}

async function verifyRuntimeEncoders(result, execFileImpl = execFile) {
  const checks=await Promise.all(result.supported.map(item=>new Promise(resolve=>{
    const args=['-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=black:s=640x360:r=30','-frames:v','3','-an','-c:v',item.id,'-pix_fmt','yuv420p','-f','null','-'];
    execFileImpl(result.executablePath,args,{windowsHide:true,timeout:8000,maxBuffer:65536},error=>resolve(error?null:item));
  })));
  const supported=checks.filter(Boolean);
  return {...result,supported,encoder:supported[0]||null,available:supported.length>0,error:supported.length?null:'FFmpeg is installed, but no H.264 encoder could initialize. Check GPU drivers or install FFmpeg with libx264.'};
}

function probeFirstAvailable(candidates, execFileImpl = execFile, verify = false) {
  return new Promise(async (resolve) => {
    let installedError=null;
    for (const candidate of candidates) {
      let result = await runEncoderProbe(candidate, execFileImpl);
      if(result.available&&!result.encoder)installedError=result.error;
      if(verify&&result.available&&result.encoder){result=await verifyRuntimeEncoders(result,execFileImpl);if(!result.available)installedError=result.error;}
      if (result.available && result.encoder) {
        resolve(result);
        return;
      }
    }
    resolve({
      available: false,
      executablePath: null,
      encoder: null,
      supported: [],
      error: installedError || 'FFmpeg was not found. On Windows, run winget install --id Gyan.FFmpeg --exact, then retry. On macOS or Linux, install FFmpeg using your package manager.'
    });
  });
}

module.exports = {
  ENCODER_PREFERENCE,
  parseAvailableEncoders,
  choosePreferredEncoder,
  normalizedEncoderChoice,
  selectStreamingEncoder,
  executableCandidates,
  buildRtmpUrl,
  buildOutputArgs,
  buildWebmOutputArgs,
  runEncoderProbe,
  verifyRuntimeEncoders,
  probeFirstAvailable
};
