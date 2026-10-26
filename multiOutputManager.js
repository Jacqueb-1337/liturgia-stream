'use strict';

// A single H.264/AAC encoder produces MPEG-TS. Each destination has its own
// lightweight copy-only RTMP remuxer so a failing destination cannot cause
// another platform to re-encode or lose its live program feed.
const { EventEmitter } = require('events');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { buildWebmOutputArgs, selectStreamingEncoder } = require('./ffmpegRuntime');
const { StreamOutputManager } = require('./outputManager');

const PUBLISH_RETRY_MS = 2000; // Every failed destination is retried independently at a fixed interval.
const PUBLISH_STALL_MS = 45000; // An alive FFmpeg process can still have a dead RTMP connection.
const ENCODER_RETRY_MS = 2000;
const EBML_HEADER = 0x1a45dfa3;
const MAX_PUBLISH_BUFFER = 6 * 1024 * 1024;
const sanitize = (s) => String(s || '')
  .replace(/rtmps?:\/\/\S+/gi, '[stream destination]')
  .replace(/FB-[\w?&=%.-]+/gi, '[stream key]')
  .slice(-900);

function buildSharedEncoderArgs(output, encoder) {
  const args = buildWebmOutputArgs({ ...output, encoder, outputUrl: 'pipe:1' });
  const flv = args.lastIndexOf('flv');
  if (flv < 0) throw new Error('FFmpeg output format was not found.');
  args[flv] = 'mpegts';
  args.splice(flv - 1, 0, '-mpegts_flags', '+resend_headers', '-muxdelay', '0');
  return args;
}

function buildPublisherArgs(url) {
  return [
    '-hide_banner', '-loglevel', 'verbose', '-nostdin',
    '-fflags', '+genpts+discardcorrupt', '-probesize', '1500000',
    '-analyzeduration', '5000000',
    // A restarted publisher receives buffered MPEG-TS immediately. Without
    // real-time pacing FFmpeg drains that backlog at >4x speed, producing
    // artificial FPS/audio-bitrate spikes at the ingest server. Limit each
    // destination to its media clock without altering the shared encoder.
    '-readrate', '1', '-f', 'mpegts', '-i', 'pipe:0',
    '-map', '0:v:0', '-map', '0:a:0', '-c', 'copy',
    '-progress', 'pipe:2', '-stats_period', '1',
    '-rw_timeout', '15000000', '-flvflags', 'no_duration_filesize',
    '-f', 'flv', url
  ];
}

class MultiOutputManager extends EventEmitter {
  constructor(options = {}) {
    super();
    this.spawnProcess = options.spawnProcess || spawn;
    this.setTimeoutImpl = options.setTimeout || setTimeout;
    this.clearTimeoutImpl = options.clearTimeout || clearTimeout;
    this.nowImpl = options.now || Date.now;
    this.encoder = null;
    this.targets = new Map();
    this.config = null;
    this.state = 'idle';
    this.stopRequested = false;
    this.waitingForHeader = true;
    this.encoderIndex = 0;
    this.encoderRetries = 0;
    this.encoderTimer = null;
    this.progressBuffer = '';
    this.directPublisher = null;
    this.directDestination = null;
    this.directRestarting = false;
  }

  diagnostic(category, details = {}) { this.emit('diagnostic', { category, ...details }); }

  terminateProcess(child) {
    if (!child) return Promise.resolve();
    // Some Windows FFmpeg executables (notably Chocolatey shims) launch a
    // child process. Kill the entire tree *before* closing stdin, which could
    // otherwise exit the shim first and orphan the actual RTMPS publisher.
    if (process.platform === 'win32' && Number.isInteger(child.pid) && child.pid > 0) {
      return new Promise(resolve => {
        try {
          const killer = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'],
            { windowsHide: true, stdio: 'ignore' });
          let done = false;
          const finish = failed => {
            if (done) return;
            done = true;
            if (failed) { try { child.kill(); } catch (_) {} }
            resolve();
          };
          killer.once('error', () => finish(true));
          killer.once('close', code => finish(code !== 0));
        } catch (_) { try { child.kill(); } catch (_) {} resolve(); }
      });
    }
    try { child.stdin?.destroy(); } catch (_) {}
    try { child.kill(); } catch (_) {}
    return Promise.resolve();
  }

  emitStatus(state, details = {}) {
    this.diagnostic('state', {state, ...details});
    if (!details.sourceId) this.state = state;
    this.emit('status', { state, ...details });
  }

  get currentEncoder() {
    return this.config?.runtime?.supported?.[this.encoderIndex];
  }

  // The original single-output path encoded browser WebM directly to RTMPS.
  // It was replaced by MPEG-TS fan-out for multi-destination streaming in
  // October 2026. Keep that older publishing path for a single Facebook
  // destination so we can verify and recover the known working architecture.
  async startDirectFacebook(config, destination) {
    // Facebook-only diagnostic: OBS software x264 produced playable video,
    // while both OBS AMF and Liturgia AMF produced Facebook playback errors.
    // Isolate the codec implementation without altering keys, RTMPS, or the
    // encoder preference for any other streaming destination.
    const encoder = config.runtime.supported.find(e => e.id === 'libx264');
    if (!encoder) throw new Error('Facebook software H.264 test requires an FFmpeg build with libx264. This FFmpeg runtime does not provide it.');
    const runtime = { ...config.runtime, encoder };
    this.config = {runtime, output:config.output};
    this.stopRequested = false;
    this.state = 'connecting';
    this.directDestination = {...destination, state:'connecting', error:''};
    const direct = new StreamOutputManager({
      spawnProcess:this.spawnProcess,
      setTimeout:this.setTimeoutImpl,
      clearTimeout:this.clearTimeoutImpl,
      reconnectDelaysMs:[2000]
    });
    this.directPublisher = direct;
    direct.on('diagnostic', event => {
      if (this.directPublisher === direct) this.diagnostic(event.category, {...event,sourceId:destination.id});
    });
    direct.on('status', status => {
      if (this.directPublisher !== direct || this.stopRequested) return;
      if (this.directRestarting && ['stopping','stopped'].includes(status.state)) return;
      const target = this.directDestination;
      if (!target) return;
      if (status.state === 'awaiting-input') {
        this.emitStatus('awaiting-input', {message:'Direct Facebook FFmpeg publisher ready.'});
      } else if (status.state === 'reconnecting') {
        target.state = 'reconnecting';
        target.error = sanitize(status.error);
        // Trigger a fresh MediaRecorder WebM header for FFmpeg on reconnect.
        this.emitStatus('reconnecting', {retryInMs:status.retryInMs,error:target.error});
        this.emitStatus('reconnecting',{sourceId:target.id,name:target.name,
          retryInMs:status.retryInMs,error:target.error});
      } else if (status.state === 'stopped') {
        target.state='stopped';
        this.emitStatus('stopped',{sourceId:target.id,name:target.name});
        this.emitStatus('stopped');
      } else if (status.state === 'live') {
        target.state='live';
        target.error='';
        this.state='live';
        this.emitStatus('live',{sourceId:target.id,name:target.name,
          frame:status.frame,fps:status.fps,bitrate:status.bitrate});
      } else if (status.state === 'connecting') {
        target.state='connecting';
        this.emitStatus('connecting',{sourceId:target.id,name:target.name});
      } else if (status.state === 'stopping') {
        this.emitStatus('stopping');
      }
    });
    this.diagnostic('facebook-direct-mode',{sourceId:destination.id,architecture:'webm-to-ffmpeg-to-rtmps',encoder:'libx264'});
    try {
      await direct.start({runtime,output:config.output,outputUrl:destination.outputUrl});
      return {state:this.state,destinations:[destination.id],mode:'direct'};
    } catch(error) {
      this.directPublisher=null;
      this.directDestination=null;
      this.state='stopped';
      throw error;
    }
  }

  // Meta's preview accepted software H.264, but rejected the same feed
  // encoded with AMD AMF. All publishers share one elementary video stream,
  // so a Facebook destination requires x264 for the entire shared session.
  softwareEncoder(runtime) {
    const candidate = runtime?.supported?.find(encoder => encoder.id === 'libx264');
    if (!candidate) throw new Error('Facebook streaming requires software H.264 (libx264), which is missing from this FFmpeg installation.');
    return candidate.id;
  }

  async switchSharedEncoderForFacebook(destination) {
    const id = this.softwareEncoder(this.config.runtime);
    if (this.currentEncoder?.id === id) return;
    const previous = this.currentEncoder?.id;
    this.diagnostic('encoder-selection', {requested:'facebook-compatibility',selected:id,previous});
    // A new codec configuration requires a fresh WebM header and MPEG-TS
    // sequence. Reconnect existing publishers; never send mixed streams.
    this.emitStatus('reconnecting', {error:'Switching to Facebook-compatible software H.264.',retryInMs:0});
    for (const target of this.targets.values()) {
      target.state = 'reconnecting';
      this.emitStatus('reconnecting', {sourceId:target.id,name:target.name,retryInMs:0,error:'Switching shared video encoder.'});
    }
    const previousEncoder = this.encoder;
    this.encoder = null;
    if (this.encoderTimer !== null) this.clearTimeoutImpl(this.encoderTimer);
    this.encoderTimer = null;
    const oldPublishers = [...this.targets.values()].map(target => {
      if (target.timer !== null) this.clearTimeoutImpl(target.timer);
      target.timer = null;
      const child = target.child;
      target.child = null;
      return child;
    }).filter(Boolean);
    await Promise.all([...oldPublishers, previousEncoder].filter(Boolean).map(child => this.terminateProcess(child)));
    if (this.stopRequested) return;
    this.encoderIndex = this.config.runtime.supported.findIndex(encoder => encoder.id === id);
    this.explicitEncoder = true; // Never fall back to a Meta-incompatible GPU codec.
    this.addDestination(destination, false);
    this.startEncoder();
    for (const target of this.targets.values()) this.startPublisher(target);
  }

  async start(config) {
    if (!config?.runtime?.available || !config.runtime.executablePath) throw new Error('FFmpeg is not available.');
    if (!config.runtime.supported?.length) throw new Error('No H.264 encoder is available.');
    if (!config.destinations?.length) throw new Error('Choose at least one destination.');
    if (this.state === 'stopping') throw new Error('Wait until the previous stream disconnects.');
    if (this.directPublisher) {
      if (config.destinations.every(d => d.id === this.directDestination?.id))
        return {state:this.state,destinations:[this.directDestination.id],mode:'direct'};
      // Convert the working single-Facebook direct stream into a shared x264
      // encoder when a second platform joins. The old FFmpeg must stop before
      // we open the new pipeline, and the recorder must send a fresh header.
      const previous = {...this.directDestination, platform:'facebook', outputUrl:this.directDestination.outputUrl};
      const direct = this.directPublisher;
      this.directRestarting = true;
      this.emitStatus('reconnecting',{error:'Switching to shared software H.264 for multiple platforms.',retryInMs:0});
      try { await direct.stop(); }
      finally {
        this.directPublisher = null;
        this.directDestination = null;
        this.directRestarting = false;
        this.state = 'stopped';
      }
      const joined = [previous,...config.destinations.filter(d=>d.id!==previous.id)];
      return this.start({...config,destinations:joined});
    }
    if ((this.state === 'idle' || this.state === 'stopped') &&
        config.destinations.length === 1 && config.destinations[0].platform === 'facebook')
      return this.startDirectFacebook(config,config.destinations[0]);
    const incomingFacebook = config.destinations.some(d => d.platform === 'facebook');
    if (this.state === 'idle' || this.state === 'stopped') {
      this.config = { runtime: config.runtime, output: config.output };
      const encoderId = incomingFacebook
        ? this.softwareEncoder(config.runtime)
        : selectStreamingEncoder(config.runtime, config.output?.encoderPreference);
      if (!encoderId) throw new Error('No supported H.264 encoder is available.');
      this.explicitEncoder = incomingFacebook || (config.output?.encoderPreference && config.output.encoderPreference !== 'auto');
      this.encoderIndex = config.runtime.supported.findIndex(e => e.id === encoderId);
      this.diagnostic('encoder-selection', { requested: incomingFacebook ? 'facebook-compatibility' : (config.output?.encoderPreference || 'auto'), selected: encoderId });
      this.stopRequested = false;
      this.encoderRetries = 0;
      this.targets.clear();
      this.startEncoder();
    } else if (incomingFacebook && this.currentEncoder?.id !== 'libx264') {
      // Adding Facebook during a GPU-encoded stream is a controlled encoder
      // transition. Renderer confirms the brief interruption beforehand.
      this.softwareEncoder(this.config.runtime);
      for (const d of config.destinations) {
        if (d.platform === 'facebook' && !this.targets.has(d.id))
          await this.switchSharedEncoderForFacebook(d);
      }
    }
    for (const d of config.destinations) this.addDestination(d);
    return { state: this.state, destinations: [...this.targets.keys()] };
  }

  startEncoder() {
    if (this.stopRequested) return;
    const runtime = this.config.runtime;
    const args = buildSharedEncoderArgs(this.config.output, this.currentEncoder.id);
    this.waitingForHeader = true;
    this.pendingHeaderChunks = [];
    this.pendingHeaderBytes = 0;
    this.progressBuffer = '';
    this.emitStatus('connecting', { message: 'Starting the shared encoder…' });
    const child = this.spawnProcess(runtime.executablePath, args, {
      stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true
    });
    this.encoder = child;
    this.diagnostic('encoder-spawn', {pid:child.pid,encoder:this.currentEncoder.id,argumentCount:args.length});
    child.stdin?.on('error', error => this.diagnostic('encoder-stdin-error',{code:error.code,message:error.message}));
    let encodedBytes=0, lastEncodedLog=0;
    child.stdout?.on('data', chunk => {
      if (this.encoder !== child || this.stopRequested) return;
      encodedBytes += chunk.length;
      if (Date.now()-lastEncodedLog>3000) {lastEncodedLog=Date.now();this.diagnostic('encoder-output',{pid:child.pid,chunkBytes:chunk.length,totalBytes:encodedBytes,targets:this.targets.size});}
      for (const target of this.targets.values()) {
        const sink = target.child?.stdin;
        if (!sink?.writable || sink.destroyed) continue;
        // Only check while the shared encoder actually produces media. A
        // publisher can be stuck on a dead TCP/RTMPS session without exiting.
        // Recycle that one publisher; its normal 2s retry loop will reopen it.
        const lastFrameAt = target.lastPublisherProgressAt || target.publisherOpenedAt;
        if (lastFrameAt && this.nowImpl() - lastFrameAt > PUBLISH_STALL_MS) {
          if (!target.stallTerminationRequested) {
            target.stallTerminationRequested = true;
            target.error = 'Publisher stopped processing live video; reconnecting.';
            this.diagnostic('publisher-stalled',{sourceId:target.id,name:target.name});
            void this.terminateProcess(target.child);
          }
          continue;
        }
        if (sink.writableLength > MAX_PUBLISH_BUFFER) {
          target.error = 'The publisher cannot keep up with the encoded stream.';
          this.terminateProcess(target.child);
          continue;
        }
        try { sink.write(chunk); } catch (_) {}
      }
    });
    let errorText = '';
    child.stderr?.on('data', chunk => {
      const str = String(chunk);
      if (/error|failed|invalid|warning|frame=|fps=|bitrate=/i.test(str)) this.diagnostic('encoder-stderr',{pid:child.pid,text:sanitize(str)});
      if (/error|failed|invalid|no capable devices|cannot load/i.test(str)) errorText = sanitize(str);
      this.progressBuffer += str;
      const lines = this.progressBuffer.split(/\r?\n/);
      this.progressBuffer = lines.pop() || '';
      const update = {};
      for (const line of lines) {
        const pivot = line.indexOf('=');
        if (pivot < 0) continue;
        const key = line.slice(0, pivot), value = line.slice(pivot + 1);
        if (key === 'frame') update.frame = Number(value) || 0;
        if (key === 'fps') update.fps = Number(value) || 0;
        if (key === 'bitrate') update.bitrate = value;
      }
      if (Object.keys(update).length) {
        // Encoding frames doesn't mean every destination has accepted RTMP.
        this.emit('status', { state: this.state, ...update });
      }
    });
    child.once('spawn', () => {
      if (this.encoder === child && !this.stopRequested) this.emitStatus('awaiting-input', { message: 'Shared encoder ready.' });
    });
    let done = false;
    const finish = () => {
      if (done || this.encoder !== child) return;
      done = true;
      this.encoder = null;
      if (this.stopRequested) return;
      // All publisher input streams depend on this transport; reconnect each
      // after the encoder has restarted with a new WebM recording header.
      for (const d of this.targets.values()) {
        if (d.timer !== null) this.clearTimeoutImpl(d.timer);
        d.timer = null;
        const prior = d.child;
        d.child = null;
        if (prior) this.terminateProcess(prior);
      }
      if (!this.explicitEncoder && /unknown encoder|no capable devices|error while opening encoder|cannot load/i.test(errorText)
        && this.encoderIndex < this.config.runtime.supported.length - 1) this.encoderIndex++;
      this.encoderRetries++;
      const wait = ENCODER_RETRY_MS;
      this.emitStatus('reconnecting', { retryInMs: wait, error: errorText || 'Encoder stopped.' });
      this.encoderTimer = this.setTimeoutImpl(() => {
        this.encoderTimer = null;
        if (this.stopRequested) return;
        this.startEncoder();
        for (const target of this.targets.values()) this.startPublisher(target);
      }, wait);
    };
    child.once('error', finish);
    child.once('close', finish);
  }

  addDestination(d, startPublisher = true) {
    if (this.targets.has(d.id)) return;
    const target = { id: d.id, name: d.name, platform:d.platform || 'other', url: d.outputUrl,
      child: null, timer: null, retry: 0, error: '', state: 'connecting' };
    this.targets.set(d.id, target);
    if (startPublisher && !this.encoderTimer) this.startPublisher(target);
    this.emitStatus('connecting', { sourceId: d.id, name: d.name });
  }

  async replaceDestination(id, outputUrl) {
    if (this.directPublisher) {
      if (id !== this.directDestination?.id) return {ok:false,reason:'Destination does not match active direct Facebook stream.'};
      this.directDestination.url=outputUrl;
      const direct=this.directPublisher;
      this.directRestarting=true;
      try {
        await direct.stop();
        this.directDestination.state='reconnecting';
        this.emitStatus('reconnecting',{retryInMs:0,error:'Restarting direct Facebook publisher with updated stream key.'});
        await direct.start({runtime:this.config.runtime,output:this.config.output,outputUrl});
        return {ok:true};
      } finally { this.directRestarting=false; }
    }
    const target = this.targets.get(id);
    if (!target || this.stopRequested) return {ok:false,reason:'Destination is not currently running.'};
    target.url = outputUrl;
    target.error = '';
    // A connection attempt already in progress reads target.url immediately
    // before spawning, so it will use the latest key without restarting MPEGTS.
    if (target.reconnectPending) return {ok:true,pending:true};
    return this.reconnectDestination(id, true);
  }

  async reconnectDestination(id, force = false) {
    if (this.directPublisher) {
      if (id !== this.directDestination?.id) return {ok:false,reason:'Unknown destination.'};
      if (!force && this.directDestination.state === 'live') return {ok:true,skipped:true};
      return this.replaceDestination(id,this.directDestination.url);
    }
    const target = this.targets.get(id);
    if (!target || this.stopRequested) return { ok: false, reason: 'Destination is not running in Stream.' };
    if (!force && target.state === 'live' && target.child) {
      this.diagnostic('producer-mode-already-live', {sourceId:id, name:target.name});
      return {ok:true, skipped:true};
    }
    if (target.reconnectPending) return {ok:true, skipped:true};
    target.reconnectPending = true;
    if (target.timer !== null) this.clearTimeoutImpl(target.timer);
    target.timer = null;
    const prior = target.child;
    target.child = null;
    if (prior) await this.terminateProcess(prior);
    if (this.stopRequested || this.targets.get(id) !== target) return {ok:false,reason:'Facebook output was stopped.'};
    target.retry = 0;
    this.diagnostic('producer-mode-reconnect', { sourceId:id, name:target.name });
    try {
      this.startPublisher(target);
      return {ok:true};
    } finally { target.reconnectPending = false; }
  }

  startPublisher(target) {
    if (this.stopRequested || !this.targets.has(target.id)) return;
    const child = this.spawnProcess(this.config.runtime.executablePath, buildPublisherArgs(target.url), {
      stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true
    });
    target.child = child;
    target.publisherOpenedAt = this.nowImpl();
    target.lastPublisherProgressAt = 0;
    target.lastPublisherFrame = 0;
    target.stallTerminationRequested = false;
    this.diagnostic('publisher-spawn',{sourceId:target.id,name:target.name,pid:child.pid});
    target.state = 'connecting';
    target.error = '';
    this.emitStatus('connecting', { sourceId: target.id, name: target.name });
    child.stdin?.on('error',error=>this.diagnostic('publisher-stdin-error',{sourceId:target.id,code:error.code,message:error.message}));
    let log = '', failureHint = '', completed = false, progress = '', lastProgressLogged=0;
    const openedAt = Date.now();
    child.stderr?.on('data', data => {
      if (this.stopRequested || target.child !== child) return;
      const raw = String(data);
      if (/error|failed|invalid|denied|rejected|refused|io error|unable/i.test(raw) || Date.now()-lastProgressLogged>3000) {lastProgressLogged=Date.now();this.diagnostic('publisher-stderr',{sourceId:target.id,pid:child.pid,text:sanitize(raw)});}
      if (/error|failed|invalid|denied|rejected|refused|io error|unable/i.test(raw)) log = sanitize(raw);
      progress += raw;
      // -stats prints frame=...\r while -progress prints frame=...\n.
      // Both share stderr. If we only split on '\n', the stats line and
      // progress record are fused and Number('500 fps=...') becomes NaN,
      // leaving a healthy transmitting publisher stuck at Connecting.
      const lines = progress.split(/[\r\n]+/);
      progress = (lines.pop() || '').slice(-1024);
      for (const line of lines) {
        // The final FFmpeg line often just says "Operation not permitted".
        // Preserve the preceding RTMP/TLS server reason, if any, so the
        // operator can distinguish a rejected stream from network failure.
        if (/(?:rtmp|server|tls|ssl|handshake|publish|auth|connect)/i.test(line) &&
            /(?:error|fail|reject|denied|refused|invalid|forbidden|unauthoriz|expired)/i.test(line) &&
            !/error opening output/i.test(line)) failureHint = sanitize(line).slice(-320);
        const frameMatch = /^frame\s*=\s*(\d+)(?:\s|$)/.exec(line.trim());
        if (!frameMatch) continue;
        const frame = Number(frameMatch[1]);
        if (target.child === child && frame > target.lastPublisherFrame) {
          target.lastPublisherFrame = frame;
          target.lastPublisherProgressAt = this.nowImpl();
        }
        if (frame > 0 && target.state !== 'live') {
          target.state = 'live';
          target.retry = 0;
          this.diagnostic('publisher-transmitting', {sourceId:target.id,pid:child.pid,frames:Number(frameMatch[1]),elapsedMs:Date.now()-openedAt});
          // Transmitting bytes is not proof the Meta Producer preview is live.
          this.emitStatus('live', { sourceId: target.id, name: target.name });
        }
      }
    });
    const finish = (exitCode, signal) => {
      if (completed || target.child !== child) return;
      completed = true;
      this.diagnostic('publisher-exit', {sourceId:target.id,pid:child.pid,
        exitCode:typeof exitCode==='number'?exitCode:null,
        signal:typeof signal==='string'?signal:null,
        elapsedMs:Date.now()-openedAt,wasLive:target.state==='live',error:log || target.error || ''});
      target.child = null;
      if (this.stopRequested || !this.targets.has(target.id)) return;
      target.retry++;
      const delayMs = PUBLISH_RETRY_MS;
      target.state = 'reconnecting';
      const genericError = log || target.error || 'Destination closed the connection.';
      target.error = failureHint && !genericError.includes(failureHint)
        ? `${failureHint} | ${genericError}`.slice(-900)
        : genericError;
      this.emitStatus('reconnecting', {
        sourceId: target.id, name: target.name,
        retryInMs: delayMs, error: target.error
      });
      target.timer = this.setTimeoutImpl(() => {
        target.timer = null;
        if (!this.stopRequested && this.targets.has(target.id)) this.startPublisher(target);
      }, delayMs);
    };
    child.once('error', finish);
    child.once('close', finish);
  }

  writeChunk(data) {
    if (this.directPublisher) return this.directPublisher.writeChunk(data);
    if (this.stopRequested || this.state === 'stopping' || this.state === 'reconnecting') return Promise.resolve(false);
    const input = this.encoder?.stdin;
    if (!input?.writable || input.destroyed) return Promise.resolve(false);
    const chunk = Buffer.isBuffer(data) ? data : Buffer.from(data);
    this.inputBytes = (this.inputBytes || 0) + chunk.length;
    if (Date.now()-(this.lastInputDiagnostic || 0)>3000) {this.lastInputDiagnostic=Date.now();this.diagnostic('encoder-input',{chunkBytes:chunk.length,totalBytes:this.inputBytes,waitingForHeader:this.waitingForHeader,encoderWritableLength:input.writableLength});}
    let payload = chunk;
    if (this.waitingForHeader) {
      this.pendingHeaderChunks.push(chunk);
      this.pendingHeaderBytes += chunk.length;
      // Chromium may emit a one-byte first WebM chunk. Do not discard it:
      // the remaining EBML magic bytes arrive in the next MediaRecorder blob.
      if (this.pendingHeaderBytes < 4) {
        this.diagnostic('webm-header-fragment',{receivedBytes:this.pendingHeaderBytes});
        return Promise.resolve(true);
      }
      payload = Buffer.concat(this.pendingHeaderChunks, this.pendingHeaderBytes);
      this.pendingHeaderChunks = [];
      this.pendingHeaderBytes = 0;
      if (payload.readUInt32BE(0) !== EBML_HEADER) {
        this.diagnostic('invalid-webm-header',{bytes:payload.length,first16:payload.subarray(0,16).toString('hex')});
        return Promise.resolve(false);
      }
      this.waitingForHeader = false;
      this.diagnostic('webm-header-accepted',{bytes:payload.length,first16:payload.subarray(0,4).toString('hex')});
    }
    return new Promise((resolve, reject) => {
      input.write(payload, err => {
        if (err?.code === 'EPIPE' || err?.code === 'ERR_STREAM_DESTROYED') return resolve(false);
        return err ? reject(err) : resolve(true);
      });
    });
  }

  // User-triggered, local-only diagnostic. Record the *actual* MPEG-TS
  // packets emitted by the shared encoder, without disturbing any publisher.
  // The file contains program video/audio, so no capture runs implicitly.
  async captureEncodedSample(directory, durationMs = 12000) {
    if (this.directPublisher)
      throw new Error('The direct Facebook publishing path does not expose intermediate MPEG-TS. Use the saved encoder diagnostic from the shared mode for comparison.');
    const child = this.encoder;
    if (!child?.stdout || this.stopRequested || !this.targets.size)
      throw new Error('Start a stream before capturing a local media diagnostic.');
    if (this.sampleInProgress) throw new Error('A media diagnostic is already running.');
    const safeDuration = Math.max(100, Math.min(15000, Math.floor(durationMs)));
    fs.mkdirSync(directory, { recursive:true, mode:0o700 });
    const filename = 'liturgia-encoded-' + new Date().toISOString().replace(/[:.]/g,'-') + '.ts';
    const file = path.join(directory, filename);
    // File streams commonly return false from write() when their small
    // highWaterMark fills. That is normal backpressure, NOT a disk failure.
    // Never pause the live encoder or reject the diagnostic on that signal.
    // Instead, buffer a bounded 12-second sample in memory, detach from the
    // live data events, then asynchronously save the sample to disk.
    this.sampleInProgress = true;
    return new Promise((resolve,reject) => {
      const chunks = [];
      let bytes = 0, timer = null, settled = false;
      const maxBytes = 24 * 1024 * 1024;
      const cleanup = () => {
        child.stdout.removeListener('data', onData);
        child.removeListener('close', onClosed);
        if (timer !== null) clearTimeout(timer);
      };
      const finish = error => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error || !bytes) {
          this.sampleInProgress = false;
          reject(error || new Error('No encoded media was captured.'));
          return;
        }
        const captured = Buffer.concat(chunks, bytes);
        // Disk I/O takes place only after the streaming listener is detached.
        void fs.promises.writeFile(file, captured, { flag:'wx', mode:0o600 })
          .then(() => resolve({ path:file, bytes, durationMs:safeDuration, format:'mpegts' }))
          .catch(reject)
          .finally(() => { this.sampleInProgress = false; });
      };
      const onData = chunk => {
        if (bytes + chunk.length > maxBytes)
          return finish(new Error('Diagnostic exceeded the 24 MB memory limit.'));
        bytes += chunk.length;
        chunks.push(Buffer.from(chunk));
      };
      const onClosed = () => finish(new Error('The shared encoder ended during the diagnostic.'));
      child.stdout.on('data',onData);
      child.once('close',onClosed);
      timer = setTimeout(() => finish(null),safeDuration);
    });
  }

  async stop(id = null) {
    if (this.directPublisher) {
      if (id && id !== this.directDestination?.id) return;
      const direct=this.directPublisher;
      await direct.stop();
      this.directPublisher=null;
      this.directDestination=null;
      this.directRestarting=false;
      this.state='stopped';
      return;
    }
    if (id) {
      const target = this.targets.get(id);
      if (!target) return;
      this.targets.delete(id);
      if (target.timer !== null) this.clearTimeoutImpl(target.timer);
      if (target.child) this.terminateProcess(target.child);
      this.emitStatus('stopped', { sourceId: id, name: target.name });
      if (this.targets.size) return;
    }
    if (this.state === 'idle' || this.state === 'stopped') return;
    this.stopRequested = true;
    this.emitStatus('stopping');
    if (this.encoderTimer !== null) this.clearTimeoutImpl(this.encoderTimer);
    this.encoderTimer = null;
    for (const target of this.targets.values()) {
      if (target.timer !== null) this.clearTimeoutImpl(target.timer);
      if (target.child) this.terminateProcess(target.child);
      this.emitStatus('stopped', { sourceId: target.id, name: target.name });
    }
    this.targets.clear();
    const child = this.encoder;
    this.encoder = null;
    if (child) this.terminateProcess(child);
    this.emitStatus('stopped');
  }

  snapshot() {
    if (this.directPublisher) {
      const d=this.directDestination;
      return {state:this.state,mode:'direct',sources:d?[{
        id:d.id,name:d.name,state:d.state,error:d.error
      }]:[]};
    }
    return { state: this.state, mode:'shared', encoder:this.currentEncoder?.id || null,
      sources: [...this.targets.values()].map(({id,name,state,error}) =>
      ({ id, name, state, error })) };
  }
}

module.exports = { MultiOutputManager, buildSharedEncoderArgs, buildPublisherArgs, sanitize };
