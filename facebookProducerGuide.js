'use strict';

// Runs inside the isolated Facebook Producer page. This is intentionally
// headless: all recovery controls belong to Liturgia Stream, not Meta's DOM.
function installProducerGuide() {
  if (window.__liturgiaGuide) return;
  let enabled = true;
  let connected = false;
  let publisherState = 'offline';
  let startedAt = Date.now();
  let softwareReadyAt = 0;
  let softwareClickAttempted = false;
  let reconnectSent = false;
  let reconnectPending = false;
  let recoverySent = false;
  let lastFailure = '';

  const interactive = () => [...document.querySelectorAll('button,[role="button"],[role="radio"],label,a')];
  const label = el => (el.getAttribute('aria-label') || el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
  const visible = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const find = regex => interactive().find(el => visible(el) && regex.test(label(el)) && label(el).length < 110);

  function tick() {
    if (!enabled || connected || !document.body) return;
    const setup = find(/^set up live video$/i);
    const software = find(/^streaming software$/i);
    const softwarePanel = /streaming software setup|connect streaming software to go live/i.test(document.body.innerText || '');
    const selected = softwarePanel || (!!software && (
      ['aria-checked', 'aria-selected', 'aria-pressed'].some(a => software.getAttribute(a) === 'true') ||
      ['checked', 'active'].includes(software.getAttribute('data-state')) ||
      software.matches(':checked') ||
      !!software.querySelector('input:checked,[aria-checked="true"],[aria-selected="true"]') ||
      software.closest('[role="radio"]')?.getAttribute('aria-checked') === 'true'
    ));

    if (setup && !softwarePanel) {
      if (Date.now() - Number(setup.dataset.liturgiaClicked || 0) > 3500) {
        setup.dataset.liturgiaClicked = String(Date.now());
        setup.click();
      }
    } else if (software && !selected && !softwareClickAttempted) {
      softwareClickAttempted = true;
      software.click();
    }

    if ((selected || softwareClickAttempted) && !softwareReadyAt) softwareReadyAt = Date.now();
    if (softwareReadyAt && Date.now() - softwareReadyAt >= 1800 && !reconnectSent && !reconnectPending) {
      reconnectSent = true;
      reconnectPending = true;
      Promise.resolve(window.liturgiaProducer.softwareSelected()).then(result => {
        if (!result?.ok) lastFailure = result?.reason || 'The Facebook publisher is not running.';
      }).catch(error => {
        lastFailure = error?.message || 'The Facebook reconnect request failed.';
      }).finally(() => { reconnectPending = false; });
    }

    // Do not ask for another key immediately. Give the first publisher
    // attempt time to reach Meta. Report once and let Liturgia display
    // recovery controls in its own dialog, without navigating the page.
    const producerWaiting = /connect streaming software to go live/i.test(document.body.innerText || '');
    const timedOut = Date.now() - startedAt >= 30000;
    const failed = !!lastFailure || publisherState === 'reconnecting' || producerWaiting || timedOut;
    // FFmpeg output without an explicit Facebook rejection remains unverified,
    // not an automatic stream-key failure. Do not interrupt a valid preview.
    if (!recoverySent && Date.now() - startedAt >= 17000 && !connected && failed) {
      recoverySent = true;
      window.liturgiaProducer.requestRecovery(lastFailure || 'Facebook has not confirmed a video connection.').catch(() => {});
    }
  }

  window.__liturgiaGuide = {
    setState(data = {}) {
      const nextEnabled = data.automation !== false;
      if (nextEnabled && !enabled) {
        startedAt = Date.now();
        softwareReadyAt = 0;
        softwareClickAttempted = false;
        reconnectSent = false;
        reconnectPending = false;
        recoverySent = false;
      }
      enabled = nextEnabled;
      connected = !!data.connected;
      publisherState = data.publisherState || publisherState;
      if (connected) recoverySent = false;
      tick();
    },
    tick
  };
  setInterval(tick, 1500);
  tick();
}

module.exports = { installProducerGuide };
