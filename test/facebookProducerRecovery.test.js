'use strict';

const {createFacebookProducerRecovery, READY_SETTLE_MS, WAITING_POLL_MS, RETRY_DELAYS_MS} =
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

describe('per-destination continuous Producer recovery',()=>{
  let state, reconnect, notify, recovery, tick, timers, clock, next;
  beforeEach(()=>{
    state={state:'live',sources:[{id:'fb',state:'live'},{id:'yt',state:'live'},{id:'fb2',state:'live'}]};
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
      snapshot:()=>state, reconnect,notify,now:()=>clock,
      schedule:(callback,delay)=>{const id=++next;timers.set(id,{callback,deadline:clock+delay});return id;},
      unschedule:id=>timers.delete(id)
    });
  });
  afterEach(()=>recovery.dispose());

  test('starts after Producer opens late and retries Facebook only',async()=>{
    recovery.handleReception('fb','unknown');
    recovery.handleReception('fb','awaiting');
    await tick(READY_SETTLE_MS-1);
    expect(reconnect).not.toHaveBeenCalled();
    await tick(1);
    expect(reconnect).toHaveBeenCalledTimes(1);
    expect(reconnect).toHaveBeenCalledWith('fb',true);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({sourceId:'fb',state:'reconnecting',attempt:1}));
    expect(timers.size).toBe(1);
    expect(state.sources.find(x=>x.id==='yt').state).toBe('live');
  });

  test('keeps retrying forever with bounded backoff until Producer receives video',async()=>{
    recovery.handleReception('fb','awaiting');
    for(let i=0;i<9;i++) {
      await tick(RETRY_DELAYS_MS[Math.min(i,RETRY_DELAYS_MS.length-1)]);
      expect(reconnect).toHaveBeenCalledTimes(i+1);
      expect(reconnect).toHaveBeenLastCalledWith('fb',true);
    }
    recovery.handleReception('fb','receiving');
    expect(timers.size).toBe(0);
    await tick(1000000);
    expect(reconnect).toHaveBeenCalledTimes(9);
  });

  test('separate Facebook destinations run independent retries and success cancels only one',async()=>{
    recovery.handleReception('fb','awaiting');
    recovery.handleReception('fb2','awaiting');
    await tick(READY_SETTLE_MS);
    expect(reconnect.mock.calls).toEqual([['fb',true],['fb2',true]]);
    recovery.handleReception('fb','receiving');
    await tick(RETRY_DELAYS_MS[1]);
    expect(reconnect.mock.calls).toEqual([['fb',true],['fb2',true],['fb2',true]]);
  });

  test('does not restart after Producer confirms reception during settle interval',async()=>{
    recovery.handleReception('fb','awaiting');
    recovery.handleReception('fb','receiving');
    await tick(READY_SETTLE_MS+1);
    expect(reconnect).not.toHaveBeenCalled();
  });

  test('keeps monitoring during FFmpeg native reconnect, without creating competing processes',async()=>{
    state.sources[0].state='reconnecting';
    recovery.handleReception('fb','awaiting');
    await tick(READY_SETTLE_MS);
    await tick(WAITING_POLL_MS);
    expect(reconnect).not.toHaveBeenCalled();
    expect(timers.size).toBe(1);
    state.sources[0].state='live';
    await tick(WAITING_POLL_MS);
    expect(reconnect).toHaveBeenCalledTimes(1);
  });

  test('stopping one source prevents its future retries even if other outputs continue',async()=>{
    recovery.handleReception('fb','awaiting');
    await tick(READY_SETTLE_MS);
    state.sources=state.sources.filter(x=>x.id!=='fb');
    await tick(RETRY_DELAYS_MS[1]);
    expect(reconnect).toHaveBeenCalledTimes(1);
    expect(timers.size).toBe(0);
  });

  test('manual Use this key update delays rather than permanently disables automatic recovery',async()=>{
    recovery.handleReception('fb','awaiting');
    recovery.suppressAfterManualReconnect('fb');
    await tick(READY_SETTLE_MS+1);
    expect(reconnect).not.toHaveBeenCalled();
    await tick(15000);
    expect(reconnect).toHaveBeenCalledTimes(1);
    await tick(RETRY_DELAYS_MS[1]);
    expect(reconnect).toHaveBeenCalledTimes(2);
  });

  test('remembers retry history across temporary unknown after a restart',async()=>{
    recovery.handleReception('fb','awaiting');
    await tick(READY_SETTLE_MS);
    recovery.handleReception('fb','unknown');
    recovery.handleReception('fb','awaiting');
    await tick(READY_SETTLE_MS);
    expect(reconnect).toHaveBeenCalledTimes(1);
    await tick(RETRY_DELAYS_MS[1]);
    expect(reconnect).toHaveBeenCalledTimes(2);
  });

  test('preview errors keep retrying until Facebook confirms reception',async()=>{
    recovery.handleReception('fb','preview-error');
    await tick(READY_SETTLE_MS);
    expect(reconnect).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({
      sourceId:'fb',state:'reconnecting',message:expect.stringContaining('preview failed')
    }));
    await tick(RETRY_DELAYS_MS[1]);
    expect(reconnect).toHaveBeenCalledTimes(2);
    recovery.handleReception('fb','receiving');
    await tick(100000);
    expect(reconnect).toHaveBeenCalledTimes(2);
  });

  test('a publicly live broadcast with preview error is not interrupted',async()=>{
    recovery.handleReception('fb','broadcasting-preview-error');
    await tick(120000);
    expect(reconnect).not.toHaveBeenCalled();
  });

  test('successful reception resets backoff for a later independent outage',async()=>{
    recovery.handleReception('fb','awaiting');
    await tick(READY_SETTLE_MS);
    await tick(RETRY_DELAYS_MS[1]);
    recovery.handleReception('fb','receiving');
    recovery.handleReception('fb','awaiting');
    await tick(READY_SETTLE_MS);
    expect(reconnect).toHaveBeenCalledTimes(3);
  });

  test('clearing an intentionally disconnected source makes new broadcast start fresh',async()=>{
    recovery.handleReception('fb','awaiting');
    await tick(READY_SETTLE_MS);
    recovery.clear('fb');
    recovery.handleReception('fb','awaiting');
    await tick(READY_SETTLE_MS);
    expect(reconnect).toHaveBeenCalledTimes(2);
  });

  test('failed reconnect remains scheduled and does not leak stream key in messages',async()=>{
    reconnect.mockRejectedValueOnce(new Error('rtmps://secret.example/live/FB-KEY'));
    recovery.handleReception('fb','awaiting');
    await tick(READY_SETTLE_MS);
    const message=notify.mock.calls.at(-1)[0].message;
    expect(message).toContain('Retrying automatically');
    expect(message).not.toContain('secret.example');
    await tick(RETRY_DELAYS_MS[1]);
    expect(reconnect).toHaveBeenCalledTimes(2);
  });

  test('does not falsely prompt after reception succeeds during an in-flight reconnect',async()=>{
    let complete;
    reconnect.mockImplementationOnce(()=>new Promise(resolve=>{complete=resolve}));
    recovery.handleReception('fb','awaiting');
    const pending=tick(READY_SETTLE_MS);
    await Promise.resolve();
    recovery.handleReception('fb','receiving');
    complete({ok:true});
    await pending;
    expect(notify.mock.calls.map(x=>x[0].state)).toEqual(['reconnecting']);
    expect(timers.size).toBe(0);
  });

  test('dispose cancels all timers for every destination',async()=>{
    recovery.handleReception('fb','awaiting');
    recovery.handleReception('fb2','awaiting');
    recovery.dispose();
    expect(timers.size).toBe(0);
    await tick(200000);
    expect(reconnect).not.toHaveBeenCalled();
  });
});
