const r=require('../deviceRegistry');
const a={id:'old',label:'Capture card',groupId:'g'};
test('removal preserves identity and pins implicit camera assignments',()=>{
 const scenes=[{layers:[{type:'camera',x:50},{type:'camera',deviceId:'other',opacity:.7}]}];r.pinDefault(scenes,'old');expect(scenes[0].layers).toEqual([{type:'camera',x:50,deviceId:'old'},{type:'camera',deviceId:'other',opacity:.7}]);expect(r.archive([],a)).toEqual([a]);
});
test('readding same hardware restores old identity',()=>{
 const d={deviceId:'new',label:'Capture card',groupId:'g'};expect(r.restore([a],d,[d])).toEqual(a);expect(r.restore([a],{...d,deviceId:'old'},[])).toEqual(a);
});
test('does not guess between identical connected devices',()=>{
 const d={deviceId:'new',label:'Capture card',groupId:'g'};expect(r.restore([a],d,[d,{...d,deviceId:'other'}])).toBeNull();
});
test('removed input must not steal identity from connected original',()=>{
 const d={deviceId:'new',label:'Capture card',groupId:'other'};expect(r.restore([a],d,[d,{deviceId:'old',label:'Capture card',groupId:'g'}])).toBeNull();
});
