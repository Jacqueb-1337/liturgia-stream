const path = require('path');
const {
  parseAvailableEncoders,
  choosePreferredEncoder,
  selectStreamingEncoder,
  normalizedEncoderChoice,
  executableCandidates,
  buildRtmpUrl,
  buildOutputArgs,
  buildWebmOutputArgs,
  runEncoderProbe,
  probeFirstAvailable
} = require('../ffmpegRuntime');

describe('Liturgia Stream FFmpeg runtime', () => {
  test('detects H.264 encoders and honors hardware preference order', () => {
    const encoders = parseAvailableEncoders([
      ' V....D libx264       H.264 / AVC',
      ' V..... h264_qsv       Intel Quick Sync',
      ' V....D h264_amf       AMD AMF',
      ' V....D h264_nvenc     NVIDIA NVENC'
    ].join('\n'));
    expect([...encoders]).toEqual(['libx264', 'h264_qsv', 'h264_amf', 'h264_nvenc']);
    expect(choosePreferredEncoder(encoders)).toEqual({ id: 'h264_nvenc', label: 'NVIDIA NVENC' });
  });

  test('falls back to software H.264 when hardware encoders are absent', () => {
    expect(choosePreferredEncoder(new Set(['h264_amf', 'libx264']))).toEqual({ id: 'h264_amf', label: 'AMD AMF' });
    expect(choosePreferredEncoder(new Set(['libx264']))).toEqual({ id: 'libx264', label: 'Software H.264' });
    expect(choosePreferredEncoder(new Set())).toBeNull();
  });

  test('selects AMD integrated encoding explicitly and never falls back to NVIDIA', () => {
    const runtime={encoder:{id:'h264_nvenc'},supported:[{id:'h264_nvenc'},{id:'h264_amf'},{id:'libx264'}]};
    expect(selectStreamingEncoder(runtime,'auto')).toBe('h264_nvenc');
    expect(selectStreamingEncoder(runtime,'h264_amf')).toBe('h264_amf');
    expect(normalizedEncoderChoice('h264_amf')).toBe('h264_amf');
    expect(normalizedEncoderChoice('arbitrary')).toBe('auto');
    expect(()=>selectStreamingEncoder({encoder:runtime.encoder,supported:[{id:'h264_nvenc'}]},'h264_amf')).toThrow('not available');
  });

  test('checks configured and packaged Windows paths before PATH lookup', () => {
    expect(executableCandidates({
      platform: 'win32',
      configuredPath: 'D:\\tools\\ffmpeg.exe',
      resourcesPath: 'C:\\Liturgia\\resources',
      appPath: 'C:\\Liturgia\\app'
    })).toEqual([
      'D:\\tools\\ffmpeg.exe',
      path.join('C:\\Liturgia\\resources', 'ffmpeg', 'ffmpeg.exe'),
      path.join('C:\\Liturgia\\resources', 'ffmpeg.exe'),
      path.join('C:\\Liturgia\\app', 'ffmpeg', 'ffmpeg.exe'),
      'ffmpeg.exe'
    ]);
  });

  test('prefers the real Chocolatey FFmpeg binary over its process-launching shim', () => {
    const root = path.join('C:', 'ProgramData', 'chocolatey');
    const candidates = executableCandidates({platform:'win32',chocolateyRoot:root});
    expect(candidates[0]).toBe(path.join(root,'lib','ffmpeg','tools','ffmpeg','bin','ffmpeg.exe'));
    expect(candidates[1]).toBe('ffmpeg.exe');
  });

  test('reports supported encoders from an FFmpeg probe', async () => {
    const mockExecFile = (_file, _args, _options, callback) => {
      callback(null, ' V....D libx264 H.264\n V....D h264_nvenc NVIDIA encoder', '');
    };
    const result = await runEncoderProbe('ffmpeg.exe', mockExecFile);
    expect(result.available).toBe(true);
    expect(result.encoder).toEqual({ id: 'h264_nvenc', label: 'NVIDIA NVENC' });
    expect(result.supported.map((encoder) => encoder.id)).toEqual(['h264_nvenc', 'libx264']);
  });

  test('continues candidate search when FFmpeg has no supported H.264 encoder', async () => {
    const calls = [];
    const mockExecFile = (file, _args, _options, callback) => {
      calls.push(file);
      if (file === 'no-h264.exe') callback(null, ' V....D mpeg4 MPEG-4', '');
      else callback(null, ' V....D libx264 H.264', '');
    };
    const result = await probeFirstAvailable(['no-h264.exe', 'working.exe'], mockExecFile);
    expect(calls).toEqual(['no-h264.exe', 'working.exe']);
    expect(result.encoder.id).toBe('libx264');
  });

  test('builds RTMP and RTMPS destinations safely', () => {
    expect(buildRtmpUrl('rtmps://stream.example/live/', 'abc/key')).toBe('rtmps://stream.example/live/abc%2Fkey');
    expect(buildRtmpUrl('rtmp://stream.example/live', 'abc123')).toBe('rtmp://stream.example/live/abc123');
    expect(buildRtmpUrl('rtmps://live-api-s.facebook.com:443/rtmp/', 'FB-example?s_bl=1&s_psm=1&a=abc'))
      .toBe('rtmps://live-api-s.facebook.com:443/rtmp/FB-example?s_bl=1&s_psm=1&a=abc');
    expect(() => buildRtmpUrl('https://stream.example/live', 'abc')).toThrow();
    expect(() => buildRtmpUrl('rtmps://user@stream.example/live', 'abc')).toThrow();
    expect(() => buildRtmpUrl('rtmps://stream.example/live?token=x', 'abc')).toThrow();
    expect(() => buildRtmpUrl('rtmps://stream.example/live', '')).toThrow();
  });

  test('builds default CBR H.264/AAC output arguments', () => {
    const args = buildOutputArgs({
      fps: 30, videoBitrateKbps: 6000, audioBitrateKbps: 160,
      audioSampleRate: 48000, encoder: 'libx264', outputUrl: 'rtmps://example/live/key'
    });
    expect(args).toEqual(expect.arrayContaining([
      '-r', '30', '-c:v', 'libx264', '-b:v', '6000k',
      '-minrate', '6000k', '-maxrate', '6000k', '-bufsize', '12000k',
      '-g', '60', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-f', 'flv',
      'rtmps://example/live/key'
    ]));
  });

  test('maps the browser-composited WebM input to H.264/AAC RTMPS output', () => {
    const args = buildWebmOutputArgs({
      width: 1920, height: 1080, fps: 30,
      videoBitrateKbps: 6000, audioBitrateKbps: 160, audioSampleRate: 48000,
      encoder: 'h264_nvenc', outputUrl: 'rtmps://example/live/key'
    });
    expect(args.slice(args.indexOf('-f'), args.indexOf('-f') + 4)).toEqual(['-f', 'webm', '-i', 'pipe:0']);
    expect(args).toEqual(expect.arrayContaining([
      '-map', '0:v:0', '-map', '0:a:0', '-c:v', 'h264_nvenc',
      '-preset', 'p4', '-rc', 'cbr', '-b:v', '6000k', '-maxrate', '6000k',
      '-g', '60', '-bf', '0', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '160k', '-ar', '48000',
      '-f', 'flv', 'rtmps://example/live/key'
    ]));
  });

  test('1080p30 H.264 encoders advertise Facebook-compatible Level 4.1', () => {
    for (const encoder of ['h264_amf', 'h264_nvenc', 'h264_qsv', 'libx264']) {
      const args = buildWebmOutputArgs({
        width:1920,height:1080,fps:30,encoder,
        videoBitrateKbps:3000,audioBitrateKbps:128,outputUrl:'pipe:1'
      });
      expect(args[args.indexOf('-level:v')+1]).toBe('4.1');
    }
    expect(buildOutputArgs({fps:30,encoder:'libx264',outputUrl:'pipe:1'}))
      .toEqual(expect.arrayContaining(['-level:v','4.1']));
  });
  test('1080p60 uses Level 4.2, while higher resolution retains automatic level', () => {
    const base={width:1920,height:1080,fps:60,encoder:'h264_amf',outputUrl:'pipe:1'};
    const highFrameRate=buildWebmOutputArgs(base);
    expect(highFrameRate[highFrameRate.indexOf('-level:v')+1]).toBe('4.2');
    expect(buildWebmOutputArgs({...base,width:3840,height:2160})).not.toContain('-level:v');
  });

  test('uses the newly requested 2 Mbps rate when restarting the encoder', () => {
    const args = buildWebmOutputArgs({
      width: 1920, height: 1080, fps: 30,
      videoBitrateKbps: 2000, audioBitrateKbps: 160,
      audioSampleRate: 48000, encoder: 'h264_nvenc',
      outputUrl: 'rtmps://example/live/key'
    });
    expect(args).toEqual(expect.arrayContaining([
      '-rc', 'cbr', '-b:v', '2000k', '-minrate', '2000k',
      '-maxrate', '2000k', '-bufsize', '4000k'
    ]));
  });

  test('requires an output destination for browser-composited input', () => {
    expect(() => buildWebmOutputArgs()).toThrow('output URL is required');
  });
});

test('runtime verification excludes compiled encoders that cannot initialize',async()=>{
 const {verifyRuntimeEncoders}=require('../ffmpegRuntime');
 const result={available:true,executablePath:'ffmpeg',encoder:{id:'h264_nvenc'},supported:[{id:'h264_nvenc'},{id:'h264_amf'},{id:'libx264'}]};
 const exec=jest.fn((_f,args,_o,cb)=>cb(args.includes('h264_nvenc')?new Error('no device'):null));
 const checked=await verifyRuntimeEncoders(result,exec);
 expect(checked.supported.map(x=>x.id)).toEqual(['h264_amf','libx264']);
 expect(checked.encoder.id).toBe('h264_amf');
 expect(exec).toHaveBeenCalledTimes(3);
 expect(selectStreamingEncoder(checked,'auto')).toBe('h264_amf');
 expect(()=>selectStreamingEncoder(checked,'h264_nvenc')).toThrow('not available');
});

test('finds the real WinGet FFmpeg executable without refreshing PATH',()=>{
 const root=path.join('C:','Users','Operator','AppData','Local');
 const packages=path.join(root,'Microsoft','WinGet','Packages'),pkg=path.join(packages,'Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe');
 const entries=names=>names.map(name=>({name,isDirectory:()=>true}));
 const readDirectory=dir=>dir===packages?entries(['Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe','unrelated']):dir===pkg?entries(['ffmpeg-9.1-full_build']):[];
 const candidates=executableCandidates({platform:'win32',localAppData:root,readDirectory});
 expect(candidates[0]).toBe(path.join(pkg,'ffmpeg-9.1-full_build','bin','ffmpeg.exe'));
 expect(candidates).toContain(path.join(root,'Microsoft','WinGet','Links','ffmpeg.exe'));
 expect(candidates.at(-1)).toBe('ffmpeg.exe');
});
test('preserves encoder initialization error instead of claiming FFmpeg is missing',async()=>{
 const exec=(_file,args,_options,cb)=>args.includes('-encoders')?cb(null,' V..... libx264 H.264',''):cb(Error('encoder failed'),'','');
 const result=await probeFirstAvailable(['ffmpeg.exe'],exec,true);
 expect(result.available).toBe(false);
 expect(result.error).toMatch(/no H.264 encoder could initialize/);
});

test('WebM input avoids removed FFmpeg input queue option',()=>{
 const args=buildWebmOutputArgs({outputUrl:'pipe:1',encoder:'libx264',width:1280,height:720,fps:30});
 expect(args).not.toContain('-thread_queue_size');
 expect(args.slice(args.indexOf('-f'),args.indexOf('-i')+2)).toEqual(['-f','webm','-i','pipe:0']);
});
test('uses native VideoToolbox options, not x264-only presets',()=>{
 expect(choosePreferredEncoder(new Set(['libx264','h264_videotoolbox']))).toEqual({id:'h264_videotoolbox',label:'Apple VideoToolbox'});
 const args=buildWebmOutputArgs({encoder:'h264_videotoolbox',outputUrl:'rtmp://localhost/live/test'});
 expect(args).toContain('-realtime');expect(args).toContain('-allow_sw');expect(args).not.toContain('veryfast');expect(args).not.toContain('zerolatency');
});
