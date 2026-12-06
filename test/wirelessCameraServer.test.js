const {normalizeSlots}=require('../wirelessCameraServer');
const a={id:'wireless:550e8400-e29b-41d4-a716-446655440000',token:'a'.repeat(64),number:1,name:'Sanctuary'};
const b={id:'wireless:550e8400-e29b-41d4-a716-446655440001',token:'b'.repeat(64),number:2,name:'Stage left'};
test('stable IDs, names and tokens survive normalization',()=>expect(normalizeSlots([a,b])).toEqual([a,b]));
test('duplicate IDs or numbers and malformed tokens are rejected',()=>expect(normalizeSlots([a,{...b,number:1},{...a,number:3},{...b,token:'bad'},b])).toEqual([a,b]));
test('empty configuration has no cameras',()=>expect(normalizeSlots(null)).toEqual([]));
test('invalid slot number and excessive name are normalized',()=>{expect(normalizeSlots([{...a,number:0}])).toEqual([]);expect(normalizeSlots([{...a,name:'x'.repeat(100)}])[0].name.length).toBe(80);});
