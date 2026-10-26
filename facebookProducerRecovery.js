'use strict';

// Facebook Producer can become ready after FFmpeg has started streaming. An
// FFmpeg "live" status only means bytes were sent, not that Meta received them.
// Retry the affected publisher while Producer explicitly reports "awaiting".
// FFmpeg itself retries closed RTMP connections for all destinations.
const READY_SETTLE_MS = 1800;
const WAITING_POLL_MS = 2500;
const RETRY_DELAYS_MS = [READY_SETTLE_MS, 10000, 15000, 30000];
const MIN_RETRY_INTERVAL_MS = RETRY_DELAYS_MS[1]; // Compatibility export.

function createFacebookProducerRecovery(options) {
  const {
    snapshot, reconnect, notify = () => {},
    now = Date.now, schedule = setTimeout, unschedule = clearTimeout
  } = options;
  const observed = new Map();
  const attempts = new Map();
  const pending = new Map();
  const active = new Set();
  const manualQuietUntil = new Map();
  let disposed = false;
  const needsRecovery = state => state === 'awaiting' || state === 'preview-error';

  function cancel(id) {
    const timer = pending.get(id);
    if (timer !== undefined) unschedule(timer);
    pending.delete(id);
  }

  function queue(id, delay = RETRY_DELAYS_MS[
    Math.min(attempts.get(id) || 0, RETRY_DELAYS_MS.length - 1)
  ]) {
    if (disposed || !needsRecovery(observed.get(id)) ||
        pending.has(id) || active.has(id)) return;
    const quiet = Math.max(0, (manualQuietUntil.get(id) || 0) - now());
    const timer = schedule(() => check(id), Math.max(delay, quiet));
    pending.set(id, timer);
  }

  async function check(id) {
    pending.delete(id);
    if (disposed || !needsRecovery(observed.get(id))) return;
    if (active.has(id)) return;
    const source = snapshot()?.sources?.find(item => item.id === id);
    // Explicitly stopped destinations never restart themselves.
    if (!source) return;
    const quiet = (manualQuietUntil.get(id) || 0) - now();
    if (quiet > 0) { queue(id, quiet); return; }
    // Let the existing per-publisher FFmpeg retry loop finish first. If
    // FFmpeg is still connecting, keep checking until it sends frames.
    if (source.state !== 'live') {
      queue(id, WAITING_POLL_MS);
      return;
    }

    active.add(id);
    attempts.set(id, (attempts.get(id) || 0) + 1);
    const count = attempts.get(id);
    notify({sourceId:id, state:'reconnecting', attempt:count,
      message:observed.get(id) === 'preview-error'
        ? 'Facebook preview failed. Reconnecting only this destination.'
        : 'Facebook Producer is waiting. Reconnecting only this destination.'});
    try {
      const result = await reconnect(id, true);
      if (disposed) return;
      if (!result?.ok) {
        notify({sourceId:id, state:'error', attempt:count,
          message:'Facebook reconnect failed. Retrying automatically. Check the stream key if Producer keeps waiting.'});
      } else if (needsRecovery(observed.get(id))) {
        notify({sourceId:id, state:'waiting', attempt:count,
          message:'Facebook has not confirmed a playable feed. Automatic retries will continue; check Use this key in Producer if needed.'});
      }
    } catch (_) {
      if (!disposed) notify({sourceId:id, state:'error', attempt:count,
        message:'Facebook reconnect failed. Retrying automatically. Check the stream key if Producer keeps waiting.'});
    } finally {
      active.delete(id);
      // Keep trying for the lifetime of this selected destination. Each
      // source is independently scheduled and a healthy feed is never reset.
      if (!disposed && needsRecovery(observed.get(id)) &&
          snapshot()?.sources?.some(item => item.id === id)) queue(id);
    }
  }

  function clear(id) {
    cancel(id);
    observed.delete(id);
    attempts.delete(id);
    manualQuietUntil.delete(id);
  }

  function suppressAfterManualReconnect(id) {
    if (!id || disposed) return;
    cancel(id);
    // Give an operator-supplied key time to propagate. Then resume recovery
    // automatically if the Producer is still waiting.
    manualQuietUntil.set(id, now() + 15000);
    queue(id, WAITING_POLL_MS);
  }

  function handleReception(sourceId, state) {
    if (!sourceId || disposed) return;
    observed.set(sourceId, state);
    if (needsRecovery(state)) {
      queue(sourceId);
      return;
    }
    cancel(sourceId);
    if (state === 'receiving' || state === 'broadcasting' ||
        state === 'broadcasting-preview-error') {
      attempts.delete(sourceId);
      manualQuietUntil.delete(sourceId);
    }
  }

  function dispose() {
    disposed = true;
    for (const id of pending.keys()) cancel(id);
    observed.clear();
    attempts.clear();
    manualQuietUntil.clear();
  }

  return {handleReception,clear,suppressAfterManualReconnect,dispose};
}

module.exports = {
  createFacebookProducerRecovery, READY_SETTLE_MS, WAITING_POLL_MS,
  RETRY_DELAYS_MS, MIN_RETRY_INTERVAL_MS
};
