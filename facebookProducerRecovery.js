'use strict';

// Producer can be opened after FFmpeg has already published to RTMPS.
// Re-sync the Facebook transport once the streaming-software setup is ready,
// even when FFmpeg reports "live" (which only proves local transmission).
// Do not repeatedly restart a valid broadcast or touch other publishers.
const READY_SETTLE_MS = 1800;
const MIN_RETRY_INTERVAL_MS = 120000;

function createFacebookProducerRecovery(options) {
  const {
    snapshot, reconnect, notify = () => {},
    now = Date.now, schedule = setTimeout, unschedule = clearTimeout
  } = options;
  const observed = new Map();
  const attempts = new Map();
  const pending = new Map();
  const active = new Set();

  function cancel(id) {
    const timer = pending.get(id);
    if (timer !== undefined) unschedule(timer);
    pending.delete(id);
  }

  function clear(id) {
    cancel(id);
    observed.delete(id);
    attempts.delete(id);
  }

  function suppressAfterManualReconnect(id) {
    if (!id) return;
    cancel(id);
    attempts.set(id, now());
  }

  function dispose() {
    for (const id of pending.keys()) cancel(id);
    observed.clear();
    attempts.clear();
  }

  function handleReception(sourceId, state) {
    if (!sourceId) return;
    observed.set(sourceId, state);
    if (state !== 'awaiting') {
      cancel(sourceId);
      return;
    }
    if (pending.has(sourceId) || active.has(sourceId)) return;
    const last = attempts.get(sourceId);
    if (last !== undefined && now() - last < MIN_RETRY_INTERVAL_MS) return;
    const source = snapshot()?.sources?.find(item => item.id === sourceId);
    // "Connecting" and "Reconnecting" are handled by FFmpeg's own retries.
    // The mismatch requiring recovery is FFmpeg sending frames while
    // Facebook says no streaming software has connected.
    if (source?.state !== 'live') return;
    const timer = schedule(async () => {
      pending.delete(sourceId);
      if (observed.get(sourceId) !== 'awaiting' || active.has(sourceId)) return;
      const latest = snapshot()?.sources?.find(item => item.id === sourceId);
      if (latest?.state !== 'live') return;
      const previous = attempts.get(sourceId);
      if (previous !== undefined && now() - previous < MIN_RETRY_INTERVAL_MS) return;
      attempts.set(sourceId, now());
      active.add(sourceId);
      notify({sourceId, state:'reconnecting',
        message:'Facebook Producer is ready. Reconnecting this destination to its active session.'});
      try {
        const result = await reconnect(sourceId, true);
        if (!result?.ok) {
          notify({sourceId, state:'error',
            message:result?.reason || 'Facebook reconnect failed. Check the stream key in Producer.'});
        } else if (observed.get(sourceId) === 'awaiting') {
          notify({sourceId, state:'waiting',
            message:'Facebook publisher restarted. If Producer still waits, click Use this key on its setup page.'});
        }
      } catch (error) {
        notify({sourceId, state:'error',
          message:'Facebook reconnect failed. Check the stream key in Producer.'});
      } finally {
        active.delete(sourceId);
      }
    }, READY_SETTLE_MS);
    pending.set(sourceId, timer);
  }

  return {handleReception,clear,suppressAfterManualReconnect,dispose};
}

module.exports = {createFacebookProducerRecovery, READY_SETTLE_MS, MIN_RETRY_INTERVAL_MS};
