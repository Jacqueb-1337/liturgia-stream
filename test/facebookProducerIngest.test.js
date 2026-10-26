'use strict';
const fs=require('fs'),path=require('path');
const {inspectProducerReception}=require('../facebookProducerIngest');
const html=fs.readFileSync(path.join(__dirname,'../renderer.js'),'utf8');
describe('Producer read-only DOM statuses',()=>{
  afterEach(()=>{delete global.document;});
  const simulate=(text,opts={})=>{
    const controls=opts.endLive?[{getAttribute:key=>key==='aria-label'?'End live video':null,innerText:'End live video'}]:[];
    global.document={body:{innerText:text},querySelectorAll:selector=>
      selector==='button,[role="button"]'?controls:
      selector==='video'?[{videoWidth:opts.preview?640:0,videoHeight:360,readyState:opts.preview?4:0,error:null}]:[]};
    return inspectProducerReception();
  };
  test('FFmpeg frames or thumbnail alone cannot establish Meta reception',()=>expect(simulate('Streaming software setup',{preview:true})).toBe('unknown'));
  test('Facebook asks to connect streaming software',()=>expect(simulate('Connect streaming software to go live')).toBe('awaiting'));
  test('Facebook receiving video and a decodable preview',()=>expect(simulate('Facebook is receiving video',{preview:true})).toBe('receiving'));
  test('End live video aria-label means publicly live',()=>expect(simulate('Now that you are live',{endLive:true})).toBe('broadcasting'));
  test('public broadcast with player failure retains BOTH states',()=>{
    expect(simulate("Sorry, we're having trouble playing this video.",{endLive:true})).toBe('broadcasting-preview-error');
  });
});
test('Source cards open Producer manually and do not start publishing on click',()=>{
  expect(html).toContain('openManualFacebookProducer');
  expect(html).toContain('if (isFacebookDestination(d)) void openManualFacebookProducer(d)');
});
test('Facebook statuses show transport, Meta reception, and playback errors separately',()=>{
  expect(html).toContain("if (meta === 'broadcasting-preview-error') return 'Live · Playback error'");
  expect(html).toContain("if (meta === 'awaiting') {");
  expect(html).toContain("return 'Sending data · Facebook waiting'");
  expect(html).toContain("return 'Facebook waiting · Reconnecting'");
  expect(html).toContain('streamStatusLabel.textContent');
});
