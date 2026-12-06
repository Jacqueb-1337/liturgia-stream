const fs=require('fs'),vm=require('vm');
const source=fs.readFileSync(require('path').join(__dirname,'../renderer.js'),'utf8');
const code=source.slice(source.indexOf('function restreamChannelState('),source.indexOf('async function refreshRestreamHealth('));
function state(c,health={stream:true},feed='live'){
 const ctx={destinationState:()=>feed,restreamHealth:health,restreamFeedSince:Date.now()-40000};
 vm.runInNewContext(code,ctx);return Array.from(ctx.restreamChannelState(c));
}
test('unknown selection does not hide confirmed live platform',()=>{
 expect(state({active:null,online:true})).toEqual(['live','Live on platform']);
});
test('sending video is not confirmation of public broadcast',()=>{
 expect(state({active:true,status:'CONNECTED',bitrate:1500000,online:false})[0]).toBe('connecting');
 expect(state({active:true,status:'DISCONNECTED'})[0]).toBe('reconnecting');
});
test('missing telemetry never implies a live destination',()=>{
 expect(state({active:null},{stream:false})[0]).toBe('unconfirmed');
});
test('counts confirmed enabled destinations separately from unknown selection and disabled live channels',()=>{
 const ctx={destinationState:()=> 'live',restreamHealth:{stream:true},restreamFeedSince:Date.now()-40000};
 vm.runInNewContext(code,ctx);
 const channels=[{active:true,online:true,status:'CONNECTED'},{active:true,online:false,status:'DISCONNECTED'},{active:false,status:'DISCONNECTED'},{active:null},{active:false,online:true,status:'CONNECTED'}];
 const summary=ctx.restreamDeliverySummary(channels);
 expect(summary.selected).toHaveLength(2);expect(summary.delivered).toHaveLength(1);expect(summary.unknown).toHaveLength(1);expect(summary.unselectedLive).toHaveLength(1);
 expect(summary.label).toContain('1/2 destinations confirmed live.');
 expect(ctx.restreamChannelState(channels[2])[0]).toBe('offline');
});
