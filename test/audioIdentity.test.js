const {reconcileAudio}=require('../cameraIdentity');
test('restores USB audio input ID without losing mixer settings or effects',()=>{
 const fx={chain:[{type:'noiseReduction',reduction:28}]};
 const old={id:'old',label:'Line (USB AUDIO CODEC)',gain:.4,muted:true,monitor:true,effects:fx};
 const r=reconcileAudio([old,{id:'new',label:old.label,gain:1}],[{deviceId:'new',label:old.label,groupId:'usb'},{deviceId:'default',label:'Default - '+old.label}]);
 expect(r.records).toEqual([{...old,id:'new',groupId:'usb'}]);expect(r.remap.old).toBe('new');
});
test('preserves disconnected devices and avoids ambiguous audio matches',()=>{
 const old={id:'old',label:'USB Audio',gain:.2};
 expect(reconcileAudio([old],[{deviceId:'a',label:old.label},{deviceId:'b',label:old.label}]).records[0].id).toBe('old');
 expect(reconcileAudio([old],[]).records[0].id).toBe('old');
});
test('restores monitor output ID without changing monitoring preference',()=>{
 const old={id:'old',label:'Speakers',monitor:true};const r=reconcileAudio([old],[{deviceId:'new',label:'Speakers'}]);expect(r.records[0]).toMatchObject({id:'new',monitor:true});
});
