const { EventEmitter } = require('events');
const { StreamOutputManager, RECONNECT_DELAYS_MS } = require('../outputManager');

function makeChild() {
  const child = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdin = Object.assign(new EventEmitter(), {
    destroyed: false,
    writable: true,
    write: jest.fn((_buffer, callback) => callback()),
    end: jest.fn(() => setTimeout(() => child.emit('close', 0), 0))
  });
  child.kill = jest.fn(() => child.emit('close', 1));
  return child;
}

function createConfig() {
  return {
    runtime: {
      available: true,
      executablePath: 'ffmpeg.exe',
      encoder: { id: 'h264_nvenc', label: 'NVIDIA NVENC' },
      supported: [
        { id: 'h264_nvenc', label: 'NVIDIA NVENC' },
        { id: 'libx264', label: 'Software H.264' }
      ]
    },
    output: { width: 1920, height: 1080, fps: 30, videoBitrateKbps: 6000, audioBitrateKbps: 160, audioSampleRate: 48000 },
    outputUrl: 'rtmps://example.test/live/key'
  };
}

describe('Liturgia Stream output manager', () => {
  test('starts FFmpeg with browser WebM input and reports live progress', async () => {
    const child = makeChild();
    const spawnProcess = jest.fn(() => child);
    const manager = new StreamOutputManager({ spawnProcess });
    const states = [];
    manager.on('status', (status) => states.push(status.state));

    await manager.start(createConfig());
    expect(spawnProcess).toHaveBeenCalledWith('ffmpeg.exe', expect.arrayContaining(['-f', 'webm', '-i', 'pipe:0']), expect.any(Object));
    child.emit('spawn');
    const header = Buffer.from('1a45dfa30001', 'hex');
    await manager.writeChunk(header);
    expect(child.stdin.write).toHaveBeenCalledWith(header, expect.any(Function));

    child.stderr.emit('data', Buffer.from('frame=30\nfps=29.9\nbitrate=6100.0kbits/s\ndrop_frames=0\nprogress=continue\n'));
    expect(states).toContain('awaiting-input');
    expect(states).toContain('live');
    await manager.stop();
    expect(states.at(-1)).toBe('stopped');
  });

  test('buffers fragmented WebM EBML header before forwarding input to direct FFmpeg', async () => {
    const child = makeChild();
    const manager = new StreamOutputManager({spawnProcess:()=>child});
    const diagnostics=[];
    manager.on('diagnostic',event=>diagnostics.push(event));
    await manager.start(createConfig());
    child.emit('spawn');

    // Chromium may emit the first EBML magic byte in its own Blob.
    expect(await manager.writeChunk(Buffer.from('1a','hex'))).toBe(true);
    expect(await manager.writeChunk(Buffer.from('45df','hex'))).toBe(true);
    expect(child.stdin.write).not.toHaveBeenCalled();
    const remainder=Buffer.from('a301020304','hex');
    expect(await manager.writeChunk(remainder)).toBe(true);
    expect(child.stdin.write).toHaveBeenCalledTimes(1);
    expect(child.stdin.write.mock.calls[0][0])
      .toEqual(Buffer.from('1a45dfa301020304','hex'));
    expect(diagnostics.some(e=>e.category==='direct-webm-header-fragment')).toBe(true);
    expect(diagnostics.some(e=>e.category==='direct-webm-header-accepted')).toBe(true);
    const frame=Buffer.from('next-frame');
    expect(await manager.writeChunk(frame)).toBe(true);
    expect(child.stdin.write).toHaveBeenNthCalledWith(2,frame,expect.any(Function));
    await manager.stop();
  });

  test('rejects stale midstream input and accepts new fragmented EBML header', async () => {
    const child=makeChild();
    const manager=new StreamOutputManager({spawnProcess:()=>child});
    await manager.start(createConfig());
    child.emit('spawn');
    expect(await manager.writeChunk(Buffer.from('stale'))).toBe(false);
    expect(child.stdin.write).not.toHaveBeenCalled();
    expect(await manager.writeChunk(Buffer.from('1a45','hex'))).toBe(true);
    expect(await manager.writeChunk(Buffer.from('dfa302','hex'))).toBe(true);
    expect(child.stdin.write.mock.calls[0][0]).toEqual(Buffer.from('1a45dfa302','hex'));
    await manager.stop();
  });

  test('recognizes CR-only FFmpeg stats and fragmented mixed progress as live', async () => {
    const child = makeChild();
    const manager = new StreamOutputManager({ spawnProcess: () => child });
    const states = [];
    manager.on('status', status => states.push(status));
    await manager.start(createConfig());
    child.emit('spawn');

    child.stderr.emit('data', Buffer.from('frame=    0 fps=0.0 q=0.0 size=0kB\r'));
    expect(manager.state).toBe('awaiting-input');
    child.stderr.emit('data', Buffer.from('frame=   18 fps=30.0 q=23.0 size=123kB\r'));
    expect(manager.state).toBe('live');
    expect(states.at(-1)).toMatchObject({state:'live',frame:18});

    // FFmpeg can split an individual record across stderr data events.
    child.stderr.emit('data', Buffer.from('frame='));
    child.stderr.emit('data', Buffer.from('   25 fps=30.0 q=22.0\rframe=26\nfps=29.9\nprogress=continue\n'));
    expect(states.at(-1)).toMatchObject({state:'live',frame:26,fps:29.9});
    await manager.stop();
  });

  test('zero-frame FFmpeg progress does not reissue awaiting-input repeatedly', async () => {
    const child = makeChild();
    const manager = new StreamOutputManager({spawnProcess:()=>child});
    const states=[];
    manager.on('status',status=>states.push(status.state));
    await manager.start(createConfig());
    child.emit('spawn');
    child.stderr.emit('data', Buffer.from('frame=0\nfps=0\nprogress=continue\n'));
    child.stderr.emit('data', Buffer.from('frame=0\nfps=0\nprogress=continue\n'));
    expect(states.filter(state=>state==='awaiting-input')).toHaveLength(1);
    child.stderr.emit('data', Buffer.from('frame=10\nfps=30\nprogress=continue\n'));
    expect(states.at(-1)).toBe('live');
    await manager.stop();
  });

  test('retries after connection loss using the requested first delay', async () => {
    const firstChild = makeChild();
    const secondChild = makeChild();
    const children = [firstChild, secondChild];
    let retryCallback;
    const manager = new StreamOutputManager({
      spawnProcess: jest.fn(() => children.shift()),
      setTimeout: (callback, delay) => {
        if (delay === RECONNECT_DELAYS_MS[0] && !retryCallback) retryCallback = callback;
        return 42;
      },
      clearTimeout: jest.fn()
    });
    const states = [];
    manager.on('status', (status) => states.push(status));

    await manager.start(createConfig());
    firstChild.emit('spawn');
    firstChild.emit('close', 1);
    expect(states.at(-1)).toMatchObject({ state: 'reconnecting', retryInMs: 0 });
    retryCallback();
    secondChild.emit('spawn');
    expect(states.at(-1).state).toBe('awaiting-input');
    // Delayed chunks from the previous MediaRecorder must not corrupt the new
    // ffmpeg process. A fresh EBML header is required before resuming input.
    expect(await manager.writeChunk(Buffer.from('old-midstream-frame'))).toBe(false);
    expect(secondChild.stdin.write).not.toHaveBeenCalled();
    const header = Buffer.from('1a45dfa30002', 'hex');
    expect(await manager.writeChunk(header)).toBe(true);
    expect(secondChild.stdin.write).toHaveBeenNthCalledWith(1, header, expect.any(Function));
    const frame = Buffer.from('later-frame');
    expect(await manager.writeChunk(frame)).toBe(true);
    expect(secondChild.stdin.write).toHaveBeenNthCalledWith(2, frame, expect.any(Function));
    await manager.stop();
  });

  test('drops closed-pipe chunks and hides stream credentials in reconnect errors', async () => {
    const child = makeChild();
    const manager = new StreamOutputManager({
      spawnProcess: () => child,
      setTimeout: () => 1,
      clearTimeout: jest.fn()
    });
    const states = [];
    manager.on('status', (status) => states.push(status));
    await manager.start(createConfig());
    child.emit('spawn');
    child.stdin.write.mockImplementation((_buffer, callback) => {
      callback(Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }));
    });
    expect(await manager.writeChunk(Buffer.from('frame'))).toBe(false);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      child.stderr.emit('data', Buffer.from('Error opening output rtmps://example.test/live/key: I/O error\\n'));
      child.emit('close', 1);
      expect(states.at(-1).state).toBe('reconnecting');
      expect(states.at(-1).error).toContain('[stream destination]');
      expect(states.at(-1).error).not.toContain('/live/key');
      expect(await manager.writeChunk(Buffer.from('late-frame'))).toBe(false);
    } finally {
      warn.mockRestore();
      await manager.stop();
    }
  });

  test('handles asynchronous EPIPE events on encoder stdin without crashing Electron', async () => {
    const child = makeChild();
    const manager = new StreamOutputManager({
      spawnProcess: () => child,
      setTimeout: () => 1,
      clearTimeout: jest.fn()
    });
    const states = [];
    manager.on('status', (status) => states.push(status));
    await manager.start(createConfig());
    child.emit('spawn');
    expect(() => child.stdin.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }))).not.toThrow();
    child.stderr.emit('data', Buffer.from('Error opening output: server rejected connection\n'));
    child.emit('close', 1);
    expect(states.at(-1)).toMatchObject({ state: 'reconnecting' });
    expect(states.at(-1).error).toContain('server rejected connection');
    await manager.stop();
  });

  test('falls back to software when a hardware encoder cannot initialize', async () => {
    const child = makeChild();
    let retryCallback;
    const manager = new StreamOutputManager({
      spawnProcess: jest.fn(() => child),
      setTimeout: (callback) => { retryCallback = callback; return 1; }
    });

    await manager.start(createConfig());
    child.emit('spawn');
    child.stderr.emit('data', Buffer.from('No capable devices found\n'));
    child.emit('close', 1);
    expect(manager.currentEncoder.id).toBe('libx264');
    retryCallback();
    expect(manager.state).toBe('connecting');
    await manager.stop();
  });
});
