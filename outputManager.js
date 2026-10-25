'use strict';

const { EventEmitter } = require('events');
const { spawn } = require('child_process');
const { buildWebmOutputArgs } = require('./ffmpegRuntime');

const RECONNECT_DELAYS_MS = [0, 2000, 5000, 10000];
const ENCODER_FAILURE = /unknown encoder|error while opening encoder|no capable devices found|device setup failed|cannot load lib(cuda|mfx|amfrt)/i;

class StreamOutputManager extends EventEmitter {
  constructor(options = {}) {
    super();
    this.spawnProcess = options.spawnProcess || spawn;
    this.setTimeoutImpl = options.setTimeout || setTimeout;
    this.clearTimeoutImpl = options.clearTimeout || clearTimeout;
    this.reconnectDelaysMs = options.reconnectDelaysMs || RECONNECT_DELAYS_MS;
    this.state = 'idle';
    this.child = null;
    this.config = null;
    this.encoders = [];
    this.encoderIndex = 0;
    this.retryIndex = 0;
    this.retryTimer = null;
    this.stopRequested = false;
    this.lastError = '';
    this.progressBuffer = '';
    // Every new FFmpeg process must receive a fresh WebM EBML header.
    this.waitingForHeader = true;
    this.pendingHeaderChunks = [];
    this.pendingHeaderBytes = 0;
  }

  publish(state, detail = {}) {
    this.state = state;
    this.emit('status', { state, encoder: this.currentEncoder?.label || null, ...detail });
  }

  async start(config) {
    if (this.state !== 'idle' && this.state !== 'stopped') {
      throw new Error('A stream is already starting or running.');
    }
    if (!config?.runtime?.available || !config.runtime.executablePath) {
      throw new Error(config?.runtime?.error || 'FFmpeg is not available.');
    }
    if (!config.outputUrl) throw new Error('A stream destination is required.');
    const encoders = config.runtime.supported || [];
    if (!encoders.length) throw new Error('This FFmpeg build has no supported H.264 encoder.');

    this.config = config;
    this.encoders = encoders;
    this.encoderIndex = Math.max(0, encoders.findIndex((item) => item.id === config.runtime.encoder?.id));
    this.retryIndex = 0;
    this.stopRequested = false;
    this.lastError = '';
    try {
      await this.launch();
    } catch (error) {
      this.lastError = error.message;
      this.scheduleReconnect();
    }
    return { state: this.state, encoder: this.currentEncoder.id };
  }

  get currentEncoder() {
    return this.encoders[this.encoderIndex] || this.encoders[this.encoders.length - 1];
  }

  async launch() {
    if (this.stopRequested) return;
    const options = { ...this.config.output, encoder: this.currentEncoder.id, outputUrl: this.config.outputUrl };
    const args = buildWebmOutputArgs(options);
    this.publish('connecting', { message: 'Starting stream encoder…' });
    const child = this.spawnProcess(this.config.runtime.executablePath, args, {
      windowsHide: true,
      stdio: ['pipe', 'ignore', 'pipe']
    });
    this.child = child;
    this.lastError = '';
    this.progressBuffer = '';
    this.waitingForHeader = true;
    this.pendingHeaderChunks = [];
    this.pendingHeaderBytes = 0;
    let handled = false;

    const finish = (error) => {
      if (handled) return;
      handled = true;
      if (error && !this.lastError) this.lastError = error.message || String(error);
      this.handleExit(child, error);
    };

    child.once('spawn', () => {
      if (this.child !== child || this.stopRequested) return;
      this.publish('awaiting-input', { message: 'Ready for composed video and audio.' });
    });
    child.stderr?.on('data', (chunk) => {
      const text = String(chunk);
      if (/error|failed|invalid|cannot load|no capable devices/i.test(text)) {
        this.lastError = (this.lastError + text).slice(-4000);
        console.warn('[stream-encoder]', text.replace(/rtmps?:\/\/\S+/gi, '[stream destination]').trim().slice(-1000));
      }
      this.handleProgress(chunk);
    });
    // A child process can close stdin before its own 'close' event. Node emits
    // EPIPE on the writable stream independently of the write callback; without
    // this listener Electron treats it as an uncaught main-process exception.
    child.stdin?.on('error', (error) => {
      if (this.child === child && !this.stopRequested && !this.lastError) {
        this.lastError = error.message || String(error);
      }
      // Let the child 'close' event finish recovery so we retain FFmpeg stderr.
    });
    child.once('error', (error) => finish(error));
    child.once('close', (code) => finish(code === 0 ? null : new Error(this.lastError || `FFmpeg exited with code ${code}.`)));
  }

  handleProgress(chunk) {
    this.progressBuffer += String(chunk);
    // FFmpeg writes -stats updates with CR, but -progress pipe:2 uses LF.
    // Both use stderr, so records can be fragmented or interleaved.
    const lines = this.progressBuffer.split(/[\r\n]+/);
    this.progressBuffer = (lines.pop() || '').slice(-2048);
    const update = {};
    for (const line of lines) {
      const frame = /^frame\s*=\s*(\d+)(?:\s|$)/.exec(line.trim());
      if (frame) {
        update.frame = Number(frame[1]);
        continue;
      }
      const separator = line.indexOf('=');
      if (separator < 0) continue;
      const key = line.slice(0, separator).trim();
      const value = line.slice(separator + 1).trim();
      if (key === 'fps') update.fps = Number(value) || 0;
      else if (key === 'bitrate') update.bitrate = value;
      else if (key === 'drop_frames') update.droppedFrames = Number(value) || 0;
      else if (key === 'progress' && value !== 'continue') update.progress = value;
    }
    if (Object.keys(update).length) {
      // FFmpeg emits a zero-frame progress report every second while it waits
      // for input. Re-publishing 'awaiting-input' here repeatedly retriggers
      // renderer recorder setup and obscures the actual input failure.
      if (Number(update.frame) > 0) this.publish('live', update);
    }
  }

  writeChunk(data) {
    if (this.state === 'reconnecting' || this.state === 'stopping' || this.state === 'stopped') return Promise.resolve(false);
    const child = this.child;
    if (!child || !child.stdin || child.stdin.destroyed || !child.stdin.writable) {
      return Promise.reject(new Error('The stream encoder is reconnecting.'));
    }
    const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data);
    let payload = buffer;
    if (this.waitingForHeader) {
      // Chromium can split EBML's first four magic bytes (1A 45 DF A3)
      // across successive MediaRecorder blobs. The multistream encoder
      // buffered those fragments, but the restored direct publisher did not.
      this.pendingHeaderChunks.push(buffer);
      this.pendingHeaderBytes += buffer.length;
      if (this.pendingHeaderBytes < 4) {
        this.emit('diagnostic', {
          category:'direct-webm-header-fragment',bytes:this.pendingHeaderBytes
        });
        return Promise.resolve(true); // Buffered, not dropped.
      }
      payload = Buffer.concat(this.pendingHeaderChunks, this.pendingHeaderBytes);
      this.pendingHeaderChunks = [];
      this.pendingHeaderBytes = 0;
      // Reconnected FFmpeg must never receive a midstream WebM fragment
      // instead of a fresh EBML header.
      if (payload.readUInt32BE(0) !== 0x1a45dfa3) {
        this.emit('diagnostic', {
          category:'direct-webm-header-rejected',first4:payload.subarray(0,4).toString('hex')
        });
        return Promise.resolve(false);
      }
      this.waitingForHeader = false;
      this.emit('diagnostic', {
        category:'direct-webm-header-accepted',bytes:payload.length
      });
    }
    return new Promise((resolve, reject) => {
      child.stdin.write(payload, (error) => {
        if (error?.code === 'EPIPE' || error?.code === 'ERR_STREAM_DESTROYED') return resolve(false);
        if (error) return reject(error);
        resolve(true);
      });
    });
  }

  handleExit(child, error) {
    if (this.child !== child) return;
    this.child = null;
    if (this.stopRequested) return;
    if (error && !this.lastError) this.lastError = error.message || String(error);
    this.scheduleReconnect();
  }

  scheduleReconnect() {
    if (this.stopRequested) return;
    if (ENCODER_FAILURE.test(this.lastError) && this.encoderIndex < this.encoders.length - 1) {
      this.encoderIndex += 1;
      this.retryIndex = 0;
    }
    const delayMs = this.reconnectDelaysMs[Math.min(this.retryIndex, this.reconnectDelaysMs.length - 1)];
    this.retryIndex += 1;
    this.publish('reconnecting', {
      message: 'Connection lost. Reconnecting…',
      retryInMs: delayMs,
      error: this.lastError ? this.lastError.replace(/rtmps?:\/\/\S+/gi, '[stream destination]').slice(-600) : null
    });
    this.retryTimer = this.setTimeoutImpl(() => {
      this.retryTimer = null;
      void this.launch().catch((launchError) => {
        this.child = null;
        this.lastError = launchError.message;
        this.scheduleReconnect();
      });
    }, delayMs);
  }

  async stop() {
    if (this.state === 'idle' || this.state === 'stopped') return;
    this.stopRequested = true;
    if (this.retryTimer !== null) {
      this.clearTimeoutImpl(this.retryTimer);
      this.retryTimer = null;
    }
    const child = this.child;
    this.publish('stopping');
    if (child?.stdin && child.stdin.writable) child.stdin.end();
    if (child) {
      await new Promise((resolve) => {
        let done = false;
        let killTimer = null;
        const finish = () => {
          if (done) return;
          done = true;
          if (killTimer !== null) this.clearTimeoutImpl(killTimer);
          resolve();
        };
        child.once('close', finish);
        killTimer = this.setTimeoutImpl(() => {
          if (!done) {
            try { child.kill(); } catch (_) {}
            finish();
          }
        }, 5000);
      });
    }
    this.child = null;
    this.publish('stopped');
  }
}

module.exports = { StreamOutputManager, RECONNECT_DELAYS_MS };
