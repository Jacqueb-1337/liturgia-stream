'use strict';

// Small, opt-in conveniences for Facebook Live Producer. No automatic Go Live,
// stream-key extraction, publishing, or Facebook navigation.
function installProducerGuide() {
  if (window.__liturgiaGuide) return;
  let selectedSoftware = false;
  let setupClickAttempted = false;
  let pendingKey = false;
  let keyNoticeUntil = 0;
  const styles = document.createElement('style');
  styles.textContent = [
    '@keyframes liturgia-key-pulse{0%,100%{box-shadow:0 0 0 0 rgba(42,160,255,.65)}65%{box-shadow:0 0 0 9px rgba(42,160,255,0)}}',
    '.liturgia-use-key{animation:liturgia-key-pulse 1.8s ease-out infinite!important;outline:2px solid #25aaff!important;outline-offset:2px!important}',
    '#liturgia-producer-notice{position:fixed;bottom:12px;left:50%;transform:translateX(-50%);z-index:2147483640;',
    'padding:7px 12px;max-width:min(550px,90vw);border-radius:8px;background:#122e44ee;color:white;',
    'box-shadow:0 3px 18px #0005;font:12px/1.5 system-ui,sans-serif;text-align:center;pointer-events:none}'
  ].join('');
  (document.head || document.documentElement).appendChild(styles);

  function name(el) {
    return String(el?.getAttribute('aria-label') || el?.innerText || el?.textContent || '').trim();
  }
  function button(regex) {
    return [...document.querySelectorAll('button,[role="button"],[role="radio"]')]
      .find(el => el.getClientRects().length > 0 && regex.test(name(el)));
  }
  function notice(text) {
    let el=document.getElementById('liturgia-producer-notice');
    if (!text) { el?.remove();return; }
    if (!el) {
      el=document.createElement('div');
      el.id='liturgia-producer-notice';
      document.body?.appendChild(el);
    }
    el.textContent=text;
  }
  function persistentKeyStatus() {
    for (const el of document.querySelectorAll('label,[role="switch"],input[type="checkbox"],button')) {
      const label=[el.getAttribute('aria-label'),el.innerText,el.textContent].filter(Boolean).join(' ').trim();
      if (!/persistent (?:stream )?key/i.test(label) || label.length > 115) continue;
      const root=el.closest('label') || el.parentElement?.parentElement || el;
      const toggle=el.matches('[role="switch"],input[type="checkbox"]') ? el
        : root.querySelector('[role="switch"],input[type="checkbox"]');
      if (!toggle) continue;
      const checked=toggle.matches('input[type="checkbox"]') ? toggle.checked
        : toggle.getAttribute('aria-checked') === 'true';
      return checked ? 'on' : 'off';
    }
    return 'unknown';
  }
  function copyControl() {
    return [...document.querySelectorAll('button,[role="button"]')].find(el => {
      const label=String(el.dataset.liturgiaOriginalLabel ||
        el.getAttribute('aria-label') || el.innerText || '').trim();
      if (/^copy stream key$/i.test(label)) return true;
      if (!/^copy$/i.test(label)) return false;
      const vicinity=el.parentElement?.parentElement?.innerText?.slice(0,180) || '';
      return /stream key/i.test(vicinity) && !/stream url/i.test(vicinity);
    });
  }
  function decorate(copy) {
    if (!copy) return;
    if (copy.dataset.liturgiaPatched !== 'true') {
      copy.dataset.liturgiaPatched='true';
      copy.dataset.liturgiaOriginalLabel=name(copy) || 'Copy';
      copy.addEventListener('click', async event => {
        if (copy.dataset.liturgiaAllowOriginal === 'true') return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (pendingKey) return;
        pendingKey=true;
        copy.setAttribute('aria-busy','true');
        try {
          const result=await window.liturgiaProducer?.useThisKey?.();
          if (!result?.ok) throw new Error(result?.reason || 'Key update failed');
          notice('Facebook key saved in Liturgia. This destination will use it when connecting.');
        } catch (error) {
          notice('Could not save Facebook key: ' + (error?.message || 'Unknown error'));
        } finally {
          keyNoticeUntil=Date.now()+8000;
          copy.removeAttribute('aria-busy');
          pendingKey=false;
        }
      },true);
    }
    copy.classList.add('liturgia-use-key');
    copy.setAttribute('aria-label','Use this key');
    copy.setAttribute('title','Save this key to the Facebook destination in Liturgia Stream');
    if (copy.textContent?.trim() !== 'Use this key') copy.textContent='Use this key';
  }
  function tick() {
    if (!document.body) return;
    const pageText=document.body.innerText || '';
    const selected=/streaming software setup|connect streaming software to go live/i.test(pageText);
    const setup=button(/^set up live video$/i);
    const software=button(/^streaming software$/i);
    // Facebook may start on its Live home screen. Enter setup once, then
    // select Streaming software when Meta has rendered that choice.
    // Neither action publishes the broadcast.
    if (selected) selectedSoftware=true;
    if (setup && !selected && !setupClickAttempted) {
      setupClickAttempted=true;
      setup.click();
    } else if (software && !selected && !selectedSoftware) {
      selectedSoftware=true;
      software.click();
    }
    if (!selected && !software) selectedSoftware=false;
    if (!setup && (selected || software)) setupClickAttempted=false;
    decorate(copyControl());
    const persistence=persistentKeyStatus();
    if (persistence==='off') notice('Persistent stream key is OFF. Enable it in Advanced settings to keep the same key.');
    else if (Date.now() >= keyNoticeUntil) notice('');
  }
  window.__liturgiaGuide={tick};
  setInterval(tick,2000);
  tick();
}
module.exports={installProducerGuide};
