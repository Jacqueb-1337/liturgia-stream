'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const renderer = fs.readFileSync(path.join(__dirname,'../renderer.js'),'utf8');
const index = fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const policyStart = renderer.indexOf('async function chooseFacebookStreamDestinations(');
const policyEnd = renderer.indexOf('async function toggleDestination(',policyStart);
if (policyStart < 0 || policyEnd < 0) throw new Error('Facebook preflight policy not found');

function harness({decision='confirm',available=true}={}) {
  const facebook={id:'facebook',name:'Facebook',server:'rtmps://live-api-s.facebook.com/rtmp/'};
  const youtube={id:'youtube',name:'YouTube',server:'rtmps://a.rtmp.youtube.com/live2/'};
  const choice=jest.fn(async()=>decision);
  const getEncoderInfo=jest.fn(async()=>({encoder:{id:'h264_amf'},
    supported:available?[{id:'h264_amf'},{id:'libx264'}]:[{id:'h264_amf'}]}));
  const context={
    destinations:[facebook,youtube],
    chooseAction:choice,
    streamStatusDetail:{textContent:''},
    window:{liturgiaStream:{getEncoderInfo}},
    isFacebookDestination:d=>d?.id==='facebook'
  };
  vm.runInNewContext(renderer.slice(policyStart,policyEnd)+
    '\nthis.preflight = chooseFacebookStreamDestinations;',context);
  return {...context,choice,getEncoderInfo,preflight:context.preflight};
}
const config=(encoderPreference='h264_amf')=>({output:{encoderPreference}});

test('pre-stream warning offers x264 software, exclude Facebook, or cancel',()=>{
  expect(index).toContain('value="exclude-facebook"');
  expect(index).toContain('id="action-confirm-accept"');
  expect(index).toContain('value="cancel"');
  expect(renderer).toContain('chooseFacebookStreamDestinations(config, proposed, actual)');
  expect(renderer).toContain('window.liturgiaStream.startOutput(ids)');
});

test('software choice includes both destinations but does not save GPU preference',async()=>{
  const h=harness({decision:'confirm'});
  expect(await h.preflight(config(),['facebook','youtube'])).toEqual(['facebook','youtube']);
  expect(h.choice).toHaveBeenCalledWith(
    expect.stringContaining('Your saved GPU setting will not change.'),
    'Switch to software x264',true);
  expect(h.choice.mock.calls[0][0]).toContain('AMD AMF');
});
test('exclude option leaves YouTube selected and Facebook saved but offline',async()=>{
  const h=harness({decision:'exclude-facebook'});
  expect(await h.preflight(config(),['facebook','youtube'])).toEqual(['youtube']);
  expect(h.destinations).toHaveLength(2);
});
test('cancel option prevents any new publisher from starting',async()=>{
  const h=harness({decision:'cancel'});
  expect(await h.preflight(config(),['facebook','youtube'])).toBeNull();
});
test('known compatible x264 skips unnecessary warning',async()=>{
  const h=harness();
  expect(await h.preflight(config('libx264'),['facebook','youtube'])).toEqual(['facebook','youtube']);
  expect(h.choice).not.toHaveBeenCalled();
});
test('Facebook alone remains on tested direct pipeline without multi-output warning',async()=>{
  const h=harness();
  expect(await h.preflight(config(),['facebook'])).toEqual(['facebook']);
  expect(h.choice).not.toHaveBeenCalled();
});
test('GPU-only YouTube streaming remains GPU based',async()=>{
  const h=harness();
  expect(await h.preflight(config(),['youtube'])).toEqual(['youtube']);
  expect(h.choice).not.toHaveBeenCalled();
});
test('adding Facebook to an active GPU shared stream warns before re-encoding',async()=>{
  const h=harness({decision:'confirm'});
  const status={mode:'shared',encoder:'h264_amf',sources:[{id:'youtube'}]};
  expect(await h.preflight(config(),['facebook'],status)).toEqual(['facebook']);
  expect(h.choice).toHaveBeenCalledTimes(1);
});
test('adding YouTube to direct x264 Facebook does not warn about incompatible GPU',async()=>{
  const h=harness();
  const status={mode:'direct',sources:[{id:'facebook'}]};
  expect(await h.preflight(config(),['youtube'],status)).toEqual(['youtube']);
  expect(h.choice).not.toHaveBeenCalled();
});
test('when x264 is missing, warn and permit cancelling rather than streaming AMF',async()=>{
  const h=harness({available:false,decision:'cancel'});
  expect(await h.preflight(config(),['facebook','youtube'])).toBeNull();
  expect(h.choice).toHaveBeenCalledWith(expect.stringContaining('does not provide it'),
    'Switch to software x264',true,false);
});
test('when x264 is missing, exclusion still streams other destinations',async()=>{
  const h=harness({available:false,decision:'exclude-facebook'});
  expect(await h.preflight(config(),['facebook','youtube'])).toEqual(['youtube']);
});
