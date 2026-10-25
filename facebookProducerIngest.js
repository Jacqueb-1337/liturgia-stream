'use strict';

// Executed in Facebook Live Producer's DOM. Never returns page content or
// credentials, only one of three low-information reception states.
function inspectProducerReception() {
  const text = String(document.body?.innerText || '');
  const waiting = /connect streaming software to go live/i.test(text);
  const received = /receiving (?:video|output|stream)|(?:stream|video) (?:is )?(?:connected|received|detected)|we(?:'re| are) receiving|video input (?:is )?connected/i.test(text);
  const preview = [...document.querySelectorAll('video')].some(video =>
    video.videoWidth > 0 && video.videoHeight > 0 && video.readyState >= 2);
  // An encoder's frame counter or an unrelated page video is not evidence.
  // Only Meta's reception text plus a decoded preview can confirm ingestion.
  if (!waiting && received && preview) return 'confirmed';
  return waiting ? 'awaiting' : 'unknown';
}
module.exports = { inspectProducerReception };
