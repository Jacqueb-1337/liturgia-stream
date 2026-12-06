const {RestreamRecovery}=require('../restreamRecovery');
function fixture(){
 const h={stream:true,chat:true,channels:[{id:1,active:true,expired:true,online:false,status:'DISCONNECTED'},{id:2,active:true,online:true,status:'CONNECTED'}]};
 let live=true;
 const client={channels:jest.fn(async()=>h.channels),setChannel:jest.fn(async()=>{})};
 const recovery=new RestreamRecovery(client,{isLive:()=>live,snapshot:()=>h});
 return {h,client,recovery,stop:()=>live=false};
}
test('opt-in restores only reauthorized selected destination once',async()=>{
 const {h,client,recovery}=fixture();
 await recovery.observe(true);expect(client.setChannel).not.toHaveBeenCalled();
 h.channels[0].expired=false;await recovery.observe(true);await recovery.observe(true);
 expect(client.setChannel.mock.calls).toEqual([[1,true]]);
 expect(recovery.state()[1].status).toBe('requested');
 h.channels[0].online=true;await recovery.observe(true);
 expect(recovery.state()[1]).toBeUndefined();
});
test('off by default, disabled or stopped destinations never automatically resume',async()=>{
 const {h,client,recovery,stop}=fixture();
 await recovery.observe(false);h.channels[0].expired=false;await recovery.observe(true);
 expect(client.setChannel).not.toHaveBeenCalled();
 h.channels[0].expired=true;await recovery.observe(true);h.channels[0].active=false;h.channels[0].expired=false;
 await recovery.observe(true);expect(client.setChannel).not.toHaveBeenCalled();
 stop();await expect(recovery.retry(1)).rejects.toThrow('not ready');
});
test('manual retry never touches healthy or expired channels',async()=>{
 const {h,client,recovery}=fixture();
 await expect(recovery.retry(1)).rejects.toThrow('not ready');
 await expect(recovery.retry(2)).rejects.toThrow('not ready');
 h.channels[0].expired=false;await recovery.retry(1);expect(client.setChannel.mock.calls).toEqual([[1,true]]);
});

function pendingLookup(client){let release;client.channels.mockImplementationOnce(()=>new Promise(r=>{release=r}));return rows=>release(rows);}
test('automatic retry is cancelled if opt-in is withdrawn during lookup',async()=>{
 const {h,client,recovery}=fixture();await recovery.observe(true);h.channels[0].expired=false;
 const release=pendingLookup(client),pending=recovery.observe(true);recovery.setEnabled(false);release(h.channels);await pending;
 expect(client.setChannel).not.toHaveBeenCalled();expect(recovery.state()[1]).toBeUndefined();
});
test('reset invalidates a pending retry even if a new feed is already live',async()=>{
 const {h,client,recovery}=fixture();h.channels[0].expired=false;
 const release=pendingLookup(client),pending=recovery.retry(1);recovery.reset();release(h.channels);
 await expect(pending).rejects.toThrow('state changed');expect(client.setChannel).not.toHaveBeenCalled();expect(recovery.state()).toEqual({});
});
test('stopping during lookup prevents a pending manual retry',async()=>{
 const {h,client,recovery,stop}=fixture();h.channels[0].expired=false;
 const release=pendingLookup(client),pending=recovery.retry(1);stop();release(h.channels);
 await expect(pending).rejects.toThrow('state changed');expect(client.setChannel).not.toHaveBeenCalled();
});

test('withdrawal during an already dispatched write clears stale retry status',async()=>{
 const {h,client,recovery}=fixture();await recovery.observe(true);h.channels[0].expired=false;
 let release;client.setChannel.mockImplementationOnce(()=>new Promise(r=>{release=r}));
 const pending=recovery.observe(true);await Promise.resolve();expect(client.setChannel).toHaveBeenCalledWith(1,true);
 recovery.setEnabled(false);release();await pending;expect(recovery.state()[1]).toBeUndefined();
});
