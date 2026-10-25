'use strict';

// Read-only, best-effort signals from the Producer page. This never presses
// buttons or reads keys. No platform state is inferred from FFmpeg progress.
function inspectProducerReception() {
  const body = String(document.body?.innerText || '');
  const controls = [...document.querySelectorAll('button,[role="button"]')];
  const label = el => (el.getAttribute('aria-label') || el.innerText || el.textContent || '').trim();
  const endLiveControl = controls.some(el =>
    /^(?:end|stop|finish) (?:the )?live(?: video| broadcast| stream)?$/i.test(label(el)));
  const previewError = /sorry,? we(?:'re| are) having trouble playing this video/i.test(body);
  // The provided Facebook Live Dashboard DOM contains both the exact
  // aria-label="End live video" control and a simultaneous player error.
  if (endLiveControl) return previewError ? 'broadcasting-preview-error' : 'broadcasting';
  const awaiting = /connect streaming software to go live/i.test(body);
  if (awaiting) return 'awaiting';
  if (previewError) return 'preview-error';
  const receiving = /receiving (?:video|output|stream)|(?:stream|video) (?:is )?(?:connected|received|detected)|we(?:'re| are) receiving|video input (?:is )?connected/i.test(body);
  const playablePreview = [...document.querySelectorAll('video')].some(video =>
    video.videoWidth > 0 && video.videoHeight > 0 && video.readyState >= 2 && !video.error);
  if (receiving && playablePreview) return 'receiving';
  return 'unknown';
}
module.exports = { inspectProducerReception };
