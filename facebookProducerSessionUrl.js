'use strict';

// Facebook Producer sessions can be identified by either the URL path or a
// query parameter. Keep the *whole* producer URL when restoring the session.
function parseProducerUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' ||
        !['facebook.com', 'www.facebook.com'].includes(url.hostname) ||
        !/^\/live\/producer(?:\/|$)/.test(url.pathname)) return null;
    return url;
  } catch (_) { return null; }
}

function isProducerUrl(value) { return !!parseProducerUrl(value); }

function hasProducerSessionId(value) {
  const url = parseProducerUrl(value);
  if (!url) return false;
  const segments = url.pathname.split('/').filter(Boolean);
  if (segments.some(part => /^\d{3,}$/.test(part))) return true;
  const keys = ['video_id', 'broadcast_id', 'live_video_id', 'page_id',
    'target_id', 'id', 'videoId', 'broadcastId', 'liveVideoId', 'pageId', 'targetId'];
  return keys.some(key => {
    const id = url.searchParams.get(key);
    return typeof id === 'string' && id.trim().length >= 3;
  });
}

module.exports = { isProducerUrl, hasProducerSessionId };
