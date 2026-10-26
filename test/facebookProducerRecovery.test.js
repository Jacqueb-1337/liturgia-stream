'use strict';

const {createFacebookProducerRecovery, READY_SETTLE_MS, MIN_RETRY_INTERVAL_MS} =
  require('../facebookProducerRecovery');
const fs=require('fs'), path=require('path');

test('Producer waiting state is wired to recovery and renderer progress',()=>{
  const main=fs.readFileSync(path.join(__dirname,'../main.js'),'utf8');
  const renderer=fs.readFileSync(path.join(__dirname,'../renderer.js'),'utf8');
  expect(main).toContain('producerRecovery.handleReception(id,state)');
  expect(main).toContain('producerRecovery.suppressAfterManualReconnect(id)');
  expect(renderer).toContain('onFacebookRecovery');
  expect(renderer).toContain('Facebook waiting · Reconnecting');
});

describe('Facebook Producer opened after streaming begins',()=>{
  let state, reconnect, notify, recovery, tick, timers, clock, next;
  beforeEach(()=>{
    state={state:'live',sources:[{id:'fb',state:'live'},{id:'yt',state:'live'}]};
    reconnect=jest.fn(async()=>({ok:true}));
    notify=jest.fn();
    clock=100000;
    next=0;
    timers=new Map();
    tick=async ms=>{
      clock+=ms;
      const due=[...timers].filter(([,value])=>value.deadline<=clock);
      for(const [id,value] of due){timers.delete(id);await value.callback();}
    };
    recovery=createFacebookProducerRecovery({
      snapshot:()=>state,
      reconnect,notify,now:()=>clock,
      schedule:(callback,delay)=>{const id=++next;timers.set(id,{callback,deadline:clock+delay});return id;},
      unschedule:id=>timers.delete(id)
    });
  });
  afterEach(()=>recovery.dispose());

  test('restarts Facebook publisher once after Producer becomes ready, without touching YouTube',async()=>{
    recovery.handleReception('fb','unknown');
    recovery.handleReception('fb','awaiting');
    await tick(READY_SETTLE_MS-1);
    expect(reconnect).not.toHaveBeenCalled();
    await tick(1);
    expect(reconnect).toHaveBeenCalledTimes(1);
    expect(reconnect).toHaveBeenCalledWith('fb',true);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({sourceId:'fb',state:'reconnecting'}));
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({sourceId:'fb',state:'waiting'}));
  });

  test('does not repeatedly restart while Facebook still waits',async()=>{
    recovery.handleReception('fb','awaiting');
    await tick(READY_SETTLE_MS);
    recovery.handleReception('fb','unknown');
    recovery.handleReception('fb','awaiting');
    await tick(MIN_RETRY_INTERVAL_MS-READY_SETTLE_MS-1);
    expect(reconnect).toHaveBeenCalledTimes(1);
  });

  test('does not restart once Producer starts receiving during settle interval',async()=>{
    recovery.handleReception('fb','awaiting');
    recovery.handleReception('fb','receiving');
    await tick(READY_SETTLE_MS+1);
    expect(reconnect).not.toHaveBeenCalled();
  });

  test('does not reconnect offline or internally-retrying publishers',async()=>{
    state.sources[0].state='reconnecting';
    recovery.handleReception('fb','awaiting');
    await tick(READY_SETTLE_MS+1);
    expect(reconnect).not.toHaveBeenCalled();
    recovery.handleReception('fb','unknown');
    state.sources[0].state='offline';
    recovery.handleReception('fb','awaiting');
    await tick(READY_SETTLE_MS+1);
    expect(reconnect).not.toHaveBeenCalled();
  });

  test('does not reconnect a new source after the stream was stopped',async()=>{
    recovery.handleReception('fb','awaiting');
    state.sources=state.sources.filter(x=>x.id!=='fb');
    await tick(READY_SETTLE_MS);
    expect(reconnect).not.toHaveBeenCalled();
  });

  test('manual Use this key restart suppresses the automatic retry',async()=>{
    recovery.handleReception('fb','awaiting');
    recovery.suppressAfterManualReconnect('fb');
    await tick(READY_SETTLE_MS+1);
    recovery.handleReception('fb','unknown');
    recovery.handleReception('fb','awaiting');
    await tick(READY_SETTLE_MS+1);
    expect(reconnect).not.toHaveBeenCalled();
  });

  test('allows one new attempt after deliberate disconnect and a new broadcast',async()=>{
    recovery.handleReception('fb','awaiting');
    await tick(READY_SETTLE_MS);
    recovery.clear('fb');
    recovery.handleReception('fb','awaiting');
    await tick(READY_SETTLE_MS);
    expect(reconnect).toHaveBeenCalledTimes(2);
  });

  test('failed reconnect gets an actionable error without leaking destination URL',async()=>{
    reconnect.mockRejectedValueOnce(new Error('rtmps://secret.example/live/FB-KEY'));
    recovery.handleReception('fb','awaiting');
    await tick(READY_SETTLE_MS);
    const message=notify.mock.calls.at(-1)[0].message;
    expect(message).toContain('Check the stream key');
    expect(message).not.toContain('secret.example');
  });

  test('does not falsely instruct key retry when producer confirms receiving during reconnect',async()=>{
    let complete;
    reconnect.mockImplementationOnce(()=>new Promise(resolve=>{complete=resolve}));
    recovery.handleReception('fb','awaiting');
    const wait=tick(READY_SETTLE_MS);
    await Promise.resolve();
    recovery.handleReception('fb','receiving');
    complete({ok:true});
    await wait;
    expect(notify.mock.calls.map(x=>x[0].state)).toEqual(['reconnecting']);
  });
});
