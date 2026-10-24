'use strict';

// Executed only inside the isolated Facebook Producer BrowserWindow.
function installProducerGuide() {
  if (window.__liturgiaGuide) return;
  const style = document.createElement('style');
  style.textContent = `@keyframes liturgiaPulse { 0%,100% { outline:4px solid #ffce52; box-shadow:0 0 10px 4px #ffcb4c88 } 50% { outline:5px solid #fff4b0; box-shadow:0 0 25px 13px #ffce5288 } }
  .liturgia-target { animation:liturgiaPulse 1.15s ease-in-out infinite!important; outline-offset:3px!important; position:relative!important; z-index:2147483646!important }
  #liturgia-assistant { position:fixed!important; inset:0!important; z-index:2147483640!important; background:#030914a8!important; display:flex!important; flex-direction:column!important; align-items:center!important; justify-content:center!important; gap:14px!important; color:white!important; font:600 18px system-ui!important; text-align:center!important; pointer-events:none!important }
  #liturgia-assistant .panel { max-width:540px; background:#142536; border:1px solid #5b7d9a; border-radius:14px; padding:26px; box-shadow:0 15px 35px #0008; pointer-events:auto; }
  #liturgia-assistant button { border-radius:8px; background:#2775c2; color:white; padding:10px 16px; border:0; cursor:pointer; font:600 14px system-ui; }
  #liturgia-assistant small {display:block;color:#c2cad6;font-size:13px;margin-top:10px}`;
  document.head.append(style);
  let mode = 'connect';
  let connected = false;
  let startedSelectingAt = 0;
  let keyHelp = false;
  let softwareReconnectSent = false;
  let softwareReconnectPending = false;
  let softwareClickAttempted = false;
  let lastScrolledTarget = null;
  let reconnectFailure = '';
  const guideStartedAt = Date.now();
  const interactive = () => [...document.querySelectorAll('button,[role="button"],[role="radio"],label,a')];
  const name = el => (el.getAttribute('aria-label') || el.innerText || el.textContent || '').replace(/\s+/g,' ').trim();
  const visible = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const target = (re) => interactive().find(el => visible(el) && re.test(name(el)) && name(el).length < 110);
  function render() {
    document.querySelectorAll('.liturgia-target').forEach(el=>el.classList.remove('liturgia-target'));
    let overlay = document.getElementById('liturgia-assistant');
    if (!overlay) { overlay = document.createElement('div'); overlay.id='liturgia-assistant'; document.body?.append(overlay); }
    if (!overlay) return;
    const setup = target(/^set up live video$/i);
    const software = target(/^streaming software$/i);
    // Facebook's custom tab is sometimes visually active without exposing
    // aria-checked. The streaming setup panel is stronger evidence that the
    // software mode is already active, so do not click it again in that case.
    const softwarePanelVisible = /streaming software setup|connect streaming software to go live/i.test(document.body?.innerText || '');
    const selected = softwarePanelVisible || (!!software && (
      software.getAttribute('aria-checked') === 'true' ||
      software.getAttribute('aria-selected') === 'true' ||
      software.getAttribute('aria-pressed') === 'true' ||
      software.getAttribute('data-state') === 'checked' ||
      software.getAttribute('data-state') === 'active' ||
      software.matches(':checked') ||
      !!software.querySelector('input:checked,[aria-checked="true"],[aria-selected="true"]') ||
      !!software.closest('label')?.querySelector('input:checked') ||
      software.closest('[role="radio"]')?.getAttribute('aria-checked') === 'true'
    ));
    const copy = target(/^(copy stream key|copy key)$/i) || document.querySelector('[aria-label="Copy stream key"]');
    // Exclude the similarly named progress/navigation step, which is not a publish control.
    const publish = interactive().find(el => visible(el) && /^(go live|start live video)$/i.test(name(el)) && !el.hasAttribute('aria-current') && !el.closest('[role="navigation"]') && !el.closest('#liturgia-assistant'));
    if (connected) {
      // A transmitting publisher does not mean the public Go Live button was clicked.
      overlay.remove();
      if (mode === 'publish' && publish) {
        publish.classList.add('liturgia-target');
        if (lastScrolledTarget !== publish) { publish.scrollIntoView({block:'center',behavior:'smooth'}); lastScrolledTarget = publish; }
      }
      return;
    }
    // A successful click is enough to make one attempt even when Meta's
    // custom radio tab never advertises a checked state in its DOM.
    const ready = selected || softwareClickAttempted;
    if (ready && !startedSelectingAt) startedSelectingAt = Date.now();
    // Wait for Facebook to apply the selected software tab before reopening
    // the publisher. Never spin up another reconnect on every 1.5s tick.
    if (ready && Date.now() - startedSelectingAt >= 1800 &&
        !softwareReconnectSent && !softwareReconnectPending) {
      softwareReconnectPending = true;
      softwareReconnectSent = true;
      window.liturgiaProducer.softwareSelected().then(result => {
        if (!result?.ok) {
          reconnectFailure = result?.reason || 'No active output';
          console.warn('[Liturgia Producer] Cannot reconnect:', reconnectFailure);
        } else reconnectFailure = '';
      }).catch(error => {
        reconnectFailure = error.message || 'Publisher retry failed';
        console.warn('[Liturgia Producer] Reconnect failed:', reconnectFailure);
      }).finally(() => { softwareReconnectPending = false; });
    }
    // Still offer recovery when Meta's custom radio component does not expose
    // a checked state that our DOM observer can recognize.
    if (!connected && (software || softwarePanelVisible) && Date.now()-guideStartedAt > 15000) keyHelp = true;
    if (setup) { setup.classList.add('liturgia-target'); if (Date.now() - Number(setup.dataset.liturgiaClicked||0) > 3500) { setup.dataset.liturgiaClicked=String(Date.now()); setup.click(); } }
    else if (software && !selected) {
      software.classList.add('liturgia-target');
      // Meta updates mode asynchronously. Repeated automated clicks can
      // toggle away from the desired mode while RTMPS is still negotiating.
      if (!softwareClickAttempted) { softwareClickAttempted = true; software.click(); }
    }
    if (keyHelp && copy) {
      copy.classList.add('liturgia-target');
      if (lastScrolledTarget !== copy) { copy.scrollIntoView({block:'center',behavior:'smooth'}); lastScrolledTarget = copy; }
    } else if (!keyHelp) lastScrolledTarget = null;
    const msg = keyHelp ? 'Facebook connection is still pending. Choose how to continue.' : 'Connecting Liturgia Stream to Facebook…';
    // Preserve an in-progress pasted key instead of rebuilding the form every poll.
    if (keyHelp && overlay.querySelector('input[aria-label="New Facebook stream key"]')) return;
    overlay.replaceChildren();
    const panel=document.createElement('div'); panel.className='panel';
    const title=document.createElement('div'); title.textContent=msg; panel.append(title);
    const note=document.createElement('small'); note.textContent=reconnectFailure ? 'Could not restart the Facebook publisher: ' + reconnectFailure + '. Check Stream’s destination status, or use the recovery actions below.' : keyHelp ? 'Check the preview and video-input status. You can retry with the page’s stream key, paste another key, or cancel this Facebook connection without affecting other destinations.' : 'Selecting Streaming software and waiting for the RTMPS connection. Other destinations remain active.';panel.append(note);
    if (keyHelp) {
      const actions=document.createElement('div'); actions.style.cssText='display:flex;flex-wrap:wrap;gap:8px;margin-top:15px;justify-content:center';
      const pasted=document.createElement('input'); pasted.type='password';pasted.autocomplete='off';pasted.placeholder='Paste a different stream key';pasted.setAttribute('aria-label','New Facebook stream key');
      pasted.style.cssText='padding:11px;border-radius:7px;border:1px solid #7090ae;background:#091923;color:#fff;width:100%;box-sizing:border-box';
      const action=(label,handler)=>{const b=document.createElement('button');b.type='button';b.textContent=label;b.addEventListener('click',async()=>{b.disabled=true;try{await handler();keyHelp=false;startedSelectingAt=Date.now();}catch(e){note.textContent=e.message||'Could not update connection';}finally{b.disabled=false;}});actions.append(b);};
      const locatePageKey=()=>{
        const candidates=[...document.querySelectorAll('input')].filter(el=>el!==pasted && el.closest('#liturgia-assistant')===null);
        for (const el of candidates) {
          const vicinity=[el.getAttribute('aria-label'),el.getAttribute('placeholder'),el.id,el.closest('label')?.textContent,el.parentElement?.parentElement?.textContent?.slice(0,140)].join(' ');
          if (/stream\s*key/i.test(vicinity) && el.value && el.value.length>=12) return el.value;
        }
        throw new Error('Cannot safely identify the stream key field on this Facebook page. Paste it below instead.');
      };
      panel.append(pasted);
      action('Use key from this page',()=>window.liturgiaProducer.useStreamKey(locatePageKey()));
      action('Use pasted key',()=>window.liturgiaProducer.useStreamKey(pasted.value));
      action('Cancel Facebook connection',async()=>{await window.liturgiaProducer.cancelConnection();overlay.remove();window.close();});
      panel.append(actions);
    }
    overlay.append(panel);
  }
  window.__liturgiaGuide={ setState(data) { mode=data.mode||mode; connected=!!data.connected; if(connected)keyHelp=false;render(); }, tick:render };
  setInterval(render,1500);
  render();
}

module.exports = { installProducerGuide };
