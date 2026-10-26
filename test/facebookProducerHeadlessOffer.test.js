'use strict';

const fs=require('fs');
const path=require('path');
const vm=require('vm');
const renderer=fs.readFileSync(path.join(__dirname,'../renderer.js'),'utf8');
const main=fs.readFileSync(path.join(__dirname,'../main.js'),'utf8');
const preload=fs.readFileSync(path.join(__dirname,'../preload.js'),'utf8');
const start=renderer.indexOf('let backgroundProducerOfferPending = false;');
const end=renderer.indexOf('async function toggleDestination(', start);
if (start<0 || end<0) throw new Error('Background Producer prompt implementation missing.');

function harness({approved=true,existing=false,fbRunning=true}={}) {
  const fb={id:'facebook',name:'Facebook',server:'rtmps://live-api-s.facebook.com/rtmp/'};
  const yt={id:'youtube',name:'YouTube',server:'rtmps://a.rtmp.youtube.com/live2/'};
  const status={sources:[{id:'youtube',state:'live'},...(fbRunning?[{id:'facebook',state:'connecting'}]:[])]};
  const session={exists:existing,valid:existing};
  const open=jest.fn(async()=>{session.exists=true;});
  const confirm=jest.fn(async()=>approved);
  const getStatus=jest.fn(async()=>status);
  const getSession=jest.fn(async()=>({...session}));
  const detail={textContent:''};
  const context={
    destinations:[fb,yt],
    isFacebookDestination:d=>d?.id==='facebook',
    confirmAction:confirm,
    window:{liturgiaStream:{
      getOutputStatus:getStatus, getFacebookProducerSession:getSession,
      openFacebookProducer:open
    }},
    streamStatusDetail:detail
  };
  vm.runInNewContext(renderer.slice(start,end) +
    '\nthis.offerBackground = offerBackgroundFacebookProducer;',context);
  return {context,open,confirm,getStatus,getSession,detail,status,session,
    offer:context.offerBackground};
}

test('the prompt is wired after output starts and the recorder is available on every start path',()=>{
  expect(renderer).toContain('await offerBackgroundFacebookProducer([id]);');
  expect(renderer.match(/await offerBackgroundFacebookProducer\(ids\);/g)).toHaveLength(2);
  expect(main).toContain("mode: mode === 'headless' ? 'headless' : 'manual'");
  expect(main).toContain('exists: hasProducerWindow(sourceId)');
  expect(preload).toContain("getFacebookProducerSession: (sourceId)");
});

test('Facebook on stream start prompts, then launches only a hidden Producer on approval',async()=>{
  const h=harness();
  await h.offer(['facebook','youtube']);
  expect(h.confirm).toHaveBeenCalledTimes(1);
  expect(h.confirm.mock.calls[0][0]).toContain('This will not publish publicly');
  expect(h.open).toHaveBeenCalledTimes(1);
  expect(h.open).toHaveBeenCalledWith('headless','facebook');
  expect(h.detail.textContent).toContain('background');
});

test('YouTube-only startup does not query Facebook or prompt',async()=>{
  const h=harness();
  await h.offer(['youtube']);
  expect(h.confirm).not.toHaveBeenCalled();
  expect(h.getSession).not.toHaveBeenCalled();
});

test.each(['headless','headful'])('existing %s Producer suppresses prompt and preserves window',async()=>{
  const h=harness({existing:true});
  await h.offer(['facebook']);
  expect(h.confirm).not.toHaveBeenCalled();
  expect(h.open).not.toHaveBeenCalled();
});

test('declining prompt leaves encoder and selected outputs undisturbed',async()=>{
  const h=harness({approved:false});
  await h.offer(['facebook','youtube']);
  expect(h.confirm).toHaveBeenCalledTimes(1);
  expect(h.open).not.toHaveBeenCalled();
  expect(h.status.sources).toHaveLength(2);
});

test('stopped Facebook destination is not offered, even if other outputs are live',async()=>{
  const h=harness({fbRunning:false});
  await h.offer(['facebook','youtube']);
  expect(h.confirm).not.toHaveBeenCalled();
  expect(h.open).not.toHaveBeenCalled();
});

test('if user stops Facebook while prompt is open, do not open Producer afterward',async()=>{
  const h=harness();
  h.context.confirmAction=jest.fn(async()=>{h.status.sources=h.status.sources.filter(s=>s.id!=='facebook');return true;});
  await h.offer(['facebook']);
  expect(h.open).not.toHaveBeenCalled();
});

test('if user manually opens Producer while prompt is open, do not create another',async()=>{
  const h=harness();
  h.context.confirmAction=jest.fn(async()=>{h.session.exists=true;return true;});
  await h.offer(['facebook']);
  expect(h.open).not.toHaveBeenCalled();
});

test('concurrent start paths prompt only once',async()=>{
  const h=harness();
  let decide;
  h.context.confirmAction=jest.fn(()=>new Promise(resolve=>{decide=resolve;}));
  const first=h.offer(['facebook']);
  await new Promise(resolve=>setImmediate(resolve));
  await h.offer(['facebook']);
  expect(h.context.confirmAction).toHaveBeenCalledTimes(1);
  decide(true);
  await first;
  expect(h.open).toHaveBeenCalledTimes(1);
});

test('Producer open failure is reported without stopping the already-running stream',async()=>{
  const h=harness();
  h.context.window.liturgiaStream.openFacebookProducer=jest.fn(async()=>{throw new Error('Facebook login unavailable');});
  await expect(h.offer(['facebook','youtube'])).resolves.toBeUndefined();
  expect(h.detail.textContent).toContain('Facebook login unavailable');
  expect(h.status.sources).toHaveLength(2);
});
