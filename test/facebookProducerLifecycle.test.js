'use strict';
const fs=require('fs');
const os=require('os');
const path=require('path');
const {EventEmitter}=require('events');

let tempDirectory;
let controller;
let createdWindows;
let app;

beforeEach(()=>{
  jest.resetModules();
  jest.useRealTimers();
  tempDirectory=fs.mkdtempSync(path.join(os.tmpdir(),'liturgia-producer-session-'));
  createdWindows=[];
  app=new EventEmitter();
  app.getPath=jest.fn(()=>tempDirectory);
  class FakeWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options=options;
      this.shown=options.show !== false;
      this.destroyed=false;
      this.loaded=[];
      this.url='';
      this.webContents=new EventEmitter();
      this.webContents.getURL=()=>this.url;
      this.webContents.executeJavaScript=jest.fn(async()=>undefined);
      this.webContents.setWindowOpenHandler=jest.fn();
      createdWindows.push(this);
    }
    loadURL(url) {
      this.url=url;
      this.loaded.push(url);
      this.webContents.emit('did-navigate',null,url);
      this.webContents.emit('did-finish-load');
      return Promise.resolve();
    }
    show(){this.shown=true;this.emit('show');}
    hide(){this.shown=false;}
    focus(){}
    isVisible(){return this.shown;}
    isDestroyed(){return this.destroyed;}
    destroy(){if(this.destroyed)return;this.destroyed=true;this.emit('closed');}
    close(){
      const event={preventDefault:jest.fn()};
      this.emit('close',event);
      if(!event.preventDefault.mock.calls.length)this.destroy();
    }
  }
  jest.doMock('electron',()=>({
    BrowserWindow:FakeWindow,
    app,
    shell:{openExternal:jest.fn(async()=>{})}
  }));
  controller=require('../facebookProducerController');
});

afterEach(()=>{
  controller?.closeFacebookProducer();
  jest.useRealTimers();
  fs.rmSync(tempDirectory,{recursive:true,force:true});
});

test('Facebook Producer opens visibly and reuses existing window',()=>{
  const first=controller.openFacebookProducer(null,{sourceId:'facebook',mode:'manual'});
  controller.updateFacebookProducer({sourceId:'facebook',state:'connecting'});
  expect(first.isVisible()).toBe(true);
  expect(first.options.show).toBe(true);
  expect(controller.openFacebookProducer(null,{sourceId:'facebook',mode:'manual'})).toBe(first);
  expect(first.isVisible()).toBe(true);
  expect(first.loaded).toHaveLength(1);
  expect(first.options.webPreferences.backgroundThrottling).toBe(false);
});

test('background Producer starts truly hidden and can later be opened manually',()=>{
  expect(controller.hasProducerWindow('facebook')).toBe(false);
  const win=controller.openFacebookProducer(null,{sourceId:'facebook',mode:'headless'});
  expect(win.options.show).toBe(false);
  expect(win.isVisible()).toBe(false);
  expect(controller.hasProducerWindow('facebook')).toBe(true);
  expect(controller.hasProducerWindow('other')).toBe(false);
  expect(controller.hasValidProducerSession('facebook')).toBe(true);
  expect(win.loaded).toHaveLength(1);
  controller.openFacebookProducer(null,{sourceId:'facebook',mode:'headless'});
  expect(win.isVisible()).toBe(false);
  expect(win.loaded).toHaveLength(1);
  controller.openFacebookProducer(null,{sourceId:'facebook',mode:'manual'});
  expect(win.isVisible()).toBe(true);
  expect(win.loaded).toHaveLength(1);
  controller.closeFacebookProducer('facebook');
  expect(controller.hasProducerWindow('facebook')).toBe(false);
});

test('a background request never hides an already visible Producer',()=>{
  const win=controller.openFacebookProducer(null,{sourceId:'facebook',mode:'manual'});
  const again=controller.openFacebookProducer(null,{sourceId:'facebook',mode:'headless'});
  expect(again).toBe(win);
  expect(win.isVisible()).toBe(true);
  expect(win.loaded).toHaveLength(1);
});

test('hidden Producer navigating through login still counts as an open window',()=>{
  const win=controller.openFacebookProducer(null,{sourceId:'facebook',mode:'headless'});
  win.url='https://www.facebook.com/login/';
  expect(controller.hasProducerWindow('facebook')).toBe(true);
  expect(controller.hasValidProducerSession('facebook')).toBe(false);
});

test('closing window hides and reopening restores without page reload',()=>{
  const win=controller.openFacebookProducer(null,{sourceId:'facebook',mode:'manual'});
  win.close();
  expect(win.isVisible()).toBe(false);
  expect(win.isDestroyed()).toBe(false);
  expect(controller.openFacebookProducer(null,{sourceId:'facebook',mode:'manual'})).toBe(win);
  expect(win.isVisible()).toBe(true);
  expect(win.loaded).toHaveLength(1);
});

test('manually closing an active Producer session hides it without stopping output',()=>{
  const win=controller.openFacebookProducer(null,{sourceId:'facebook',mode:'manual'});
  controller.updateFacebookProducer({sourceId:'facebook',state:'connecting'});
  win.close();
  expect(win.isVisible()).toBe(false);
  expect(win.isDestroyed()).toBe(false);
});

test('new session ignores a stale saved URL belonging to a deleted broadcast',()=>{
  const savedPath=path.join(tempDirectory,'facebook-producer-url.json');
  fs.writeFileSync(savedPath, JSON.stringify({bySource:{
    facebook:{url:'https://www.facebook.com/live/producer/v2/123456789',savedAt:Date.now()}
  }}));
  const win=controller.openFacebookProducer(null,{sourceId:'facebook'});
  expect(win.loaded[0]).toBe('https://www.facebook.com/live/producer/v2/');
  expect(controller.hasValidProducerSession('facebook')).toBe(true);
  controller.closeFacebookProducer('facebook');
  const again=controller.openFacebookProducer(null,{sourceId:'facebook'});
  expect(again.loaded[0]).toBe('https://www.facebook.com/live/producer/v2/');
});

test('normal Facebook navigation is blocked and returns to Producer',async()=>{
  const win=controller.openFacebookProducer(null,{sourceId:'facebook'});
  const event={preventDefault:jest.fn()};
  win.webContents.emit('will-navigate',event,'https://www.facebook.com/');
  expect(event.preventDefault).toHaveBeenCalledTimes(1);
  await Promise.resolve();
  await Promise.resolve();
  expect(win.loaded.at(-1)).toBe('https://www.facebook.com/live/producer/v2/');
});

test('Facebook SPA navigation away from Producer is recovered',async()=>{
  const win=controller.openFacebookProducer(null,{sourceId:'facebook'});
  win.url='https://www.facebook.com/watch/';
  win.webContents.emit('did-navigate-in-page',null,win.url);
  await Promise.resolve();
  await Promise.resolve();
  expect(win.loaded.at(-1)).toBe('https://www.facebook.com/live/producer/v2/');
});

test('Meta account login remains permitted for authentication',()=>{
  const win=controller.openFacebookProducer(null,{sourceId:'facebook'});
  const event={preventDefault:jest.fn()};
  win.webContents.emit('will-navigate',event,'https://www.facebook.com/login/');
  expect(event.preventDefault).not.toHaveBeenCalled();
});

test('deleted broadcast content recovers from the Producer URL to a fresh setup page',async()=>{
  const win=controller.openFacebookProducer(null,{sourceId:'facebook'});
  win.url='https://www.facebook.com/live/producer/v2/123456789';
  // Simulate a Facebook DOM page that reports the deleted broadcast.
  win.webContents.executeJavaScript=jest.fn(async code =>
    code.includes('unavailable') ? {state:'unknown',unavailable:true} : undefined);
  win.webContents.emit('did-finish-load');
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  expect(win.loaded.at(-1)).toBe('https://www.facebook.com/live/producer/v2/');
});

test('closing a Producer window does not depend on its parent window',()=>{
  const win=controller.openFacebookProducer({isDestroyed:()=>false},{sourceId:'facebook'});
  expect(win.options.parent).toBeUndefined();
  win.close();
  expect(win.isDestroyed()).toBe(false);
});
test('quitting Electron allows Producer to close rather than remaining hidden',()=>{
  const win=controller.openFacebookProducer(null,{sourceId:'facebook'});
  controller.updateFacebookProducer({sourceId:'facebook',state:'connecting'});
  app.emit('before-quit');
  win.close();
  expect(win.isDestroyed()).toBe(true);
});
