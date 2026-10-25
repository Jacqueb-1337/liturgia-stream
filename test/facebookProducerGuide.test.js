'use strict';
const {installProducerGuide}=require('../facebookProducerGuide');

describe('Producer setup automation is limited to preparation',()=>{
  let originalDocument,originalWindow,originalInterval;
  afterEach(()=>{
    global.document=originalDocument;
    global.window=originalWindow;
    global.setInterval=originalInterval;
  });
  test('clicks Set up live video once, then Streaming software, never Go live',()=>{
    originalDocument=global.document;originalWindow=global.window;originalInterval=global.setInterval;
    let screen='home';
    const calls={setup:0,software:0,goLive:0};
    const element=(label,fn)=>({
      getClientRects:()=>[{}],
      getAttribute:key=>key==='aria-label'?label:null,
      innerText:label,textContent:label,click:fn,
      matches:()=>false
    });
    const setup=element('Set up live video',()=>{calls.setup++;screen='choice'});
    const software=element('Streaming software',()=>{calls.software++;screen='software'});
    const goLive=element('Go live',()=>{calls.goLive++});
    const head={appendChild:jest.fn()};
    const body={appendChild:jest.fn()};
    Object.defineProperty(body,'innerText',{get:() => screen==='software'?'Streaming software setup':'Live Producer'});
    global.document={
      head,body,
      createElement:()=>({textContent:'',id:''}),
      getElementById:()=>null,
      querySelectorAll:(selector)=>{
        if (selector==='button,[role="button"],[role="radio"]') {
          return screen==='home'?[setup,goLive]:
            screen==='choice'?[software,goLive]:[software,goLive];
        }
        return [];
      }
    };
    global.window={liturgiaProducer:{useThisKey:jest.fn()}};
    global.setInterval=jest.fn();
    installProducerGuide();
    expect(calls).toEqual({setup:1,software:0,goLive:0});
    window.__liturgiaGuide.tick();
    expect(calls).toEqual({setup:1,software:1,goLive:0});
    window.__liturgiaGuide.tick();
    expect(calls).toEqual({setup:1,software:1,goLive:0});
    expect(global.setInterval).toHaveBeenCalledWith(expect.any(Function),2000);
  });
});
