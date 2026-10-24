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

test('link opens Producer hidden, and repeated clicks reuse the same background session',()=>{
  const first=controller.openFacebookProducer(null,{sourceId:'facebook',mode:'connect'});
  controller.updateFacebookProducer({sourceId:'facebook',state:'connecting'});
  expect(first.isVisible()).toBe(false);
  expect(first.options.show).toBe(false);
  expect(controller.openFacebookProducer(null,{sourceId:'facebook',mode:'connect'})).toBe(first);
  expect(first.isVisible()).toBe(false);
  expect(first.loaded).toHaveLength(1);
  expect(first.options.webPreferences.backgroundThrottling).toBe(false);
});

test('manual Sources action reveals existing session; link returns it to background',()=>{
  const win=controller.openFacebookProducer(null,{sourceId:'facebook',mode:'connect'});
  expect(controller.openFacebookProducer(null,{sourceId:'facebook',mode:'manual'})).toBe(win);
  expect(win.isVisible()).toBe(true);
  controller.updateFacebookProducer({sourceId:'facebook',state:'live'});
  expect(win.isVisible()).toBe(true);
  expect(controller.openFacebookProducer(null,{sourceId:'facebook',mode:'connect'})).toBe(win);
  expect(win.isVisible()).toBe(false);
  expect(win.loaded).toHaveLength(1);
});

test('manually closing an active Producer session hides it without stopping output',()=>{
  const win=controller.openFacebookProducer(null,{sourceId:'facebook',mode:'manual'});
  controller.updateFacebookProducer({sourceId:'facebook',state:'connecting'});
  win.close();
  expect(win.isVisible()).toBe(false);
  expect(win.isDestroyed()).toBe(false);
});

test('persists source-specific session URLs and restores the established ID',()=>{
  const first=controller.openFacebookProducer(null,{sourceId:'facebook-A'});
  const savedA='https://www.facebook.com/live/producer/v2/?page_id=123456789';
  first.webContents.emit('did-navigate-in-page',null,savedA);
  const savedPath=path.join(tempDirectory,'facebook-producer-url.json');
  expect(JSON.parse(fs.readFileSync(savedPath,'utf8')).bySource['facebook-A'].url).toBe(savedA);
  controller.closeFacebookProducer('facebook-A');
  const other=controller.openFacebookProducer(null,{sourceId:'facebook-B'});
  expect(other.loaded[0]).toBe('https://www.facebook.com/live/producer/v2/');
  const savedB='https://www.facebook.com/live/producer/v2/987654321';
  other.webContents.emit('did-navigate-in-page',null,savedB);
  controller.closeFacebookProducer('facebook-B');
  const restored=controller.openFacebookProducer(null,{sourceId:'facebook-A'});
  expect(restored.loaded[0]).toBe(savedA);
  expect(JSON.parse(fs.readFileSync(savedPath,'utf8')).bySource['facebook-B'].url).toBe(savedB);
});

test('quitting Electron allows Producer to close rather than remaining hidden',()=>{
  const win=controller.openFacebookProducer(null,{sourceId:'facebook'});
  controller.updateFacebookProducer({sourceId:'facebook',state:'connecting'});
  app.emit('before-quit');
  win.close();
  expect(win.isDestroyed()).toBe(true);
});
