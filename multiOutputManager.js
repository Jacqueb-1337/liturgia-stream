'use strict';

// A single H.264/AAC encoder produces MPEG-TS. Each destination has its own
// lightweight copy-only RTMP remuxer so a failing destination cannot cause
// another platform to re-encode or lose its live program feed.
const { EventEmitter } = require('events');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { buildWebmOutputArgs, selectStreamingEncoder } = require('./ffmpegRuntime');

const PUBLISH_RETRY_MS = 2000; // Every failed destination is retried independently at a fixed interval.
const PUBLISH_STALL_MS = 45000; // An alive FFmpeg process can still have a dead RTMP connection.
const ENCODER_RETRY_MS = 2000;
const EBML_HEADER = 0x1a45dfa3;
const MAX_PUBLISH_BUFFER = 6 * 1024 * 1024;
const RECORDING_ID = '__local-recording';
function buildRecordingArgs(file){return ['-hide_banner','-loglevel','warning','-nostdin','-fflags','+genpts+discardcorrupt','-probesize','524288','-analyzeduration','2500000','-f','mpegts','-i','pipe:0','-map','0:v:0','-map','0:a:0','-c','copy','-progress','pipe:2','-stats_period','1','-f','matroska','-n',file];}
const sanitize = (s) => String(s || '')
  .replace(/rtmps?:\/\/\S+/gi, '[stream destination]')
  .replace(/FB-[\w?&=%.-]+/gi, '[stream key]')
  .slice(-900);

function buildSharedEncoderArgs(output, encoder) {
  if(encoder==='browser_h264')return ['-hide_banner','-loglevel','warning','-nostdin','-fflags','+genpts','-probesize','524288','-analyzeduration','1000000','-f','mp4','-i','pipe:0','-map','0:v:0','-map','0:a:0','-c','copy','-bsf:v','h264_mp4toannexb','-progress','pipe:2','-stats_period','1','-mpegts_flags','+resend_headers','-muxdelay','0','-f','mpegts','pipe:1'];
  const args = buildWebmOutputArgs({ ...output, encoder, outputUrl: 'pipe:1' });
  // Our renderer produces a known two-track Matroska/WebM stream; long generic
  // probing needlessly buffers several seconds before the encoder can start.
  args.splice(args.indexOf('-i'),0,'-probesize','524288','-analyzeduration','1000000');
  const flv = args.lastIndexOf('flv');
  if (flv < 0) throw new Error('FFmpeg output format was not found.');
  args[flv] = 'mpegts';
  args.splice(flv - 1, 0, '-mpegts_flags', '+resend_headers', '-muxdelay', '0');
  return args;
}

function buildPublisherArgs(url) {
  return [
    '-hide_banner', '-loglevel', 'verbose', '-nostdin',
    '-fflags', '+genpts+discardcorrupt', '-probesize', '524288',
    '-analyzeduration', '2500000',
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

function readProgressField(line, stats) {
  const match=/^(frame|fps|bitrate|drop_frames|dup_frames|speed|total_size|out_time_us)=(.*)$/.exec(line.trim());
  if(!match)return;
  const [,key,raw]=match;
  if(key==='bitrate'||key==='speed'){
    const value=Number.parseFloat(raw);if(Number.isFinite(value)&&value>=0)stats[key]=value;
  }else if(/^\s*\d+(?:\.\d+)?\s*$/.test(raw))stats[key]=Number(raw);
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
    this.progressBuffer = '';this.encoderStats={};this.encoderProgress={};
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
    return this.config?.output?.encoderPreference==="browser_h264"?{id:"browser_h264"}:this.config?.runtime?.supported?.[this.encoderIndex];
  }

  async start(config) {
    if (!config?.runtime?.available || !config.runtime.executablePath) throw new Error(config?.runtime?.error || 'FFmpeg is not available.');
    if (config.output?.encoderPreference!=="browser_h264"&&!config.runtime.supported?.length) throw new Error('No H.264 encoder is available.');
    if (!config.destinations?.length) throw new Error('Choose at least one destination.');
    if (this.state === 'stopping') throw new Error('Wait until the previous stream disconnects.');
    if (this.state === 'idle' || this.state === 'stopped') {
      this.config = { runtime: config.runtime, output: config.output };
      const encoderId = config.output?.encoderPreference==="browser_h264"?"browser_h264":selectStreamingEncoder(config.runtime, config.output?.encoderPreference);
      if (!encoderId) throw new Error('No supported H.264 encoder is available.');
      this.explicitEncoder = (config.output?.encoderPreference && config.output.encoderPreference !== 'auto');
      this.encoderIndex = config.runtime.supported.findIndex(e => e.id === encoderId);
      this.diagnostic('encoder-selection', { requested: (config.output?.encoderPreference || 'auto'), selected: encoderId });
      this.stopRequested = false;
      this.encoderRetries = 0;
      this.targets.clear();
      this.startEncoder();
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
    this.progressBuffer = '';this.encoderStats={};this.encoderProgress={};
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
        if (!target.recording && lastFrameAt && this.nowImpl() - lastFrameAt > PUBLISH_STALL_MS) {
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
          if(target.recording){target.error='Recording disk cannot keep up.';void this.failRecording(target);}else this.terminateProcess(target.child);
          continue;
        }
        try { sink.write(chunk); } catch (_) {}
      }
    });
    let errorText = '';
    child.stderr?.on('data', chunk => {
      if(this.encoder!==child||this.stopRequested)return;
      const str = String(chunk);
      if (/error|failed|invalid|warning|frame=|fps=|bitrate=/i.test(str)) this.diagnostic('encoder-stderr',{pid:child.pid,text:sanitize(str)});
      if (/error|failed|invalid|no capable devices|cannot load/i.test(str)) errorText = sanitize(errorText+'\n'+str);
      this.progressBuffer += str;
      const lines = this.progressBuffer.split(/[\r\n]+/);
      this.progressBuffer = (lines.pop() || "").slice(-1024);
      for(const line of lines){
        readProgressField(line,this.encoderProgress);
        if(/^progress=(continue|end)$/.test(line.trim())){
          this.encoderStats={...this.encoderProgress,updatedAt:this.nowImpl()};
          this.encoderProgress={};
          this.emit('metrics',this.snapshot());
        }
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
        if(d.recording){if(prior)void this.finalizeRecording(prior);this.targets.delete(d.id);this.emitStatus('recording-error',{sourceId:d.id,name:d.name,error:'Encoder restarted. Recording stopped; existing file retained.',file:d.url});}
        else if (prior) this.terminateProcess(prior);
      }
      if(!this.targets.size){void this.stop();return;}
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
      recording:d.id===RECORDING_ID,child: null, timer: null, retry: 0, error: '', state: 'connecting' };
    this.targets.set(d.id, target);
    if (startPublisher && !this.encoderTimer) this.startPublisher(target);
    this.emitStatus('connecting', { sourceId: d.id, name: d.name });
  }

  async replaceDestination(id, outputUrl) {
    const target = this.targets.get(id);
    if (!target || target.recording || this.stopRequested) return {ok:false,reason:'Destination is not currently running.'};
    target.url = outputUrl;
    target.error = '';
    // A connection attempt already in progress reads target.url immediately
    // before spawning, so it will use the latest key without restarting MPEGTS.
    if (target.reconnectPending) return {ok:true,pending:true};
    return this.reconnectDestination(id, true);
  }

  async reconnectDestination(id, force = false) {
    const target = this.targets.get(id);
    if (!target || target.recording || this.stopRequested) return { ok: false, reason: 'Destination is not running in Stream.' };
    if (!force && target.state === 'live' && target.child) {
      this.diagnostic('destination-already-live', {sourceId:id, name:target.name});
      return {ok:true, skipped:true};
    }
    if (target.reconnectPending) return {ok:true, skipped:true};
    target.reconnectPending = true;
    if (target.timer !== null) this.clearTimeoutImpl(target.timer);
    target.timer = null;
    const prior = target.child;
    target.child = null;
    if (prior) await this.terminateProcess(prior);
    if (this.stopRequested || this.targets.get(id) !== target) return {ok:false,reason:'Destination was stopped.'};
    target.retry = 0;
    this.diagnostic('destination-reconnect', { sourceId:id, name:target.name });
    try {
      this.startPublisher(target);
      return {ok:true};
    } finally { target.reconnectPending = false; }
  }

  startPublisher(target) {
    if (this.stopRequested || !this.targets.has(target.id)) return;
    const child = this.spawnProcess(this.config.runtime.executablePath, (target.recording?buildRecordingArgs(target.url):buildPublisherArgs(target.url)), {
      stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true
    });
    target.child = child;
    target.publisherOpenedAt = this.nowImpl();
    target.lastPublisherProgressAt = 0;
    target.lastPublisherFrame = 0;target.metrics={};
    target.stallTerminationRequested = false;
    this.diagnostic('publisher-spawn',{sourceId:target.id,name:target.name,pid:child.pid});
    target.state = 'connecting';
    target.error = '';
    this.emitStatus('connecting', { sourceId: target.id, name: target.name });
    child.stdin?.on('error',error=>this.diagnostic('publisher-stdin-error',{sourceId:target.id,code:error.code,message:error.message}));
    let log = '', failureHint = '', completed = false, progress = '', lastProgressLogged=0, publisherProgress={};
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
        readProgressField(line,publisherProgress);
        if(/^progress=(continue|end)$/.test(line.trim())){
          target.metrics={...publisherProgress,updatedAt:this.nowImpl()};
          publisherProgress={};
          this.emit('metrics',this.snapshot());
        }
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
      if(target.recording){target.error=log||'Recording ended unexpectedly.';void this.failRecording(target);return;}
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
      const mp4=this.currentEncoder?.id==="browser_h264";
      if (this.pendingHeaderBytes < (mp4?8:4)) {
        this.diagnostic((mp4?'mp4-header-fragment':'webm-header-fragment'),{receivedBytes:this.pendingHeaderBytes});
        return Promise.resolve(true);
      }
      payload = Buffer.concat(this.pendingHeaderChunks, this.pendingHeaderBytes);
      this.pendingHeaderChunks = [];
      this.pendingHeaderBytes = 0;
      if (mp4?(payload.toString("ascii",4,8)!=="ftyp"||payload.readUInt32BE(0)<8):payload.readUInt32BE(0)!==EBML_HEADER) {
        this.diagnostic((mp4?'invalid-mp4-header':'invalid-webm-header'),{bytes:payload.length,first16:payload.subarray(0,16).toString('hex')});
        return Promise.resolve(false);
      }
      this.waitingForHeader = false;
      this.diagnostic((mp4?'mp4-header-accepted':'webm-header-accepted'),{bytes:payload.length,first16:payload.subarray(0,4).toString('hex')});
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

  async finalizeRecording(child){
    if(!child)return {ok:false,error:'No recording process.'};
    if(child.exitCode!=null)return {ok:child.exitCode===0,error:child.exitCode===0?'':'Recorder exited with code '+child.exitCode};
    return new Promise(resolve=>{
      let finished=false;const finish=(ok,error='')=>{if(finished)return;finished=true;clearTimeout(timer);resolve({ok,error});};
      const timer=setTimeout(()=>{void this.terminateProcess(child);finish(false,'Recording finalization timed out. Partial MKV retained.');},10000);
      child.once('close',code=>finish(code===0,code===0?'':'Recording did not finalize cleanly. Partial MKV retained.'));
      child.once('error',error=>finish(false,error.message));
      try{child.stdin.end();}catch(error){finish(false,error.message);}
    });
  }
  async failRecording(target){
    if(!this.targets.has(target.id))return;
    this.targets.delete(target.id);if(target.child)await this.finalizeRecording(target.child);
    this.emitStatus('recording-error',{sourceId:target.id,name:target.name,error:target.error||'Recording failed.',file:target.url});
    if(!this.targets.size)await this.stop();
  }
  async stop(id = null) {
    if (id) {
      const target = this.targets.get(id);
      if (!target) return;
      this.targets.delete(id);
      if (target.timer !== null) this.clearTimeoutImpl(target.timer);
      if(target.recording){const result=await this.finalizeRecording(target.child);this.emitStatus(result.ok?'stopped':'recording-error',{sourceId:id,name:target.name,file:target.url,error:result.error});}
      else {if (target.child) this.terminateProcess(target.child);this.emitStatus('stopped', { sourceId: id, name: target.name });}
      if (this.targets.size) return;
    }
    if (this.state === 'idle' || this.state === 'stopped') return;
    this.stopRequested = true;
    this.emitStatus('stopping');
    if (this.encoderTimer !== null) this.clearTimeoutImpl(this.encoderTimer);
    this.encoderTimer = null;
    for (const target of this.targets.values()) {
      if (target.timer !== null) this.clearTimeoutImpl(target.timer);
      if(target.recording){const result=await this.finalizeRecording(target.child);this.emitStatus(result.ok?'stopped':'recording-error',{sourceId:target.id,name:target.name,file:target.url,error:result.error});}
      else {if(target.child)this.terminateProcess(target.child);this.emitStatus('stopped',{sourceId:target.id,name:target.name});}
    }
    this.targets.clear();
    const child = this.encoder;
    this.encoder = null;
    if (child) this.terminateProcess(child);
    this.emitStatus('stopped');
  }

  diagnosticProcesses(){return [{label:"Encoder",pid:this.encoder?.pid},...[...this.targets.values()].map((t,i)=>({label:"Publisher "+(i+1),pid:t.child?.pid}))].filter(p=>p.pid);}
  snapshot() {
    const fresh=stats=>stats?.updatedAt!=null&&this.nowImpl()-stats.updatedAt<5000?{...stats}:null;
    const state=!this.stopRequested&&this.encoder&&[...this.targets.values()].some(t=>t.child&&t.state==="live")?"live":this.state;
    return { state, mode:'shared', encoder:this.currentEncoder?.id || null,
      encoderMetrics:this.encoder&&!this.stopRequested?fresh(this.encoderStats):null,encoderQueueBytes:this.encoder?.stdin?.writableLength??null,
      sources: [...this.targets.values()].map(({id,name,state,error,metrics,child}) =>
      ({ id, name, state, error, metrics:child&&state==="live"?fresh(metrics):null,queueBytes:child?.stdin?.writableLength??null })) };
  }
}

module.exports = { MultiOutputManager, buildSharedEncoderArgs, buildPublisherArgs, buildRecordingArgs, RECORDING_ID, sanitize };
