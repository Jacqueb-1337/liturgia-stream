const a=require('../sceneAudio');
const inputs=[{id:'mic',muted:false},{id:'music',muted:true}];
test('legacy scene inherits Master including future devices',()=>{expect(a.sources({})).toEqual([{id:a.MASTER,muted:false}]);expect(a.allowed({},'new')).toBe(true);});
test('master can mute the whole scene and remains isolated from global mute',()=>{const s={audioSources:a.edit({},inputs,a.MASTER,'mute')};expect(a.allowed(s,'mic')).toBe(false);expect(a.allowed({},'mic')).toBe(true);expect(inputs[0].muted).toBe(false);});
test('choosing individual input replaces Master; choosing Master replaces individual routes',()=>{const s={audioSources:a.edit({},inputs,'mic','add')};expect(a.allowed(s,'mic')).toBe(true);expect(a.allowed(s,'music')).toBe(false);expect(a.choices({},inputs).map(r=>r.id)).toEqual(['mic','music']);expect(a.edit(s,inputs,a.MASTER,'add')).toEqual([{id:a.MASTER,muted:false}]);});
test('empty routing is silent and edits do not mutate a snapshot',()=>{const scene={audioSources:[{id:'mic',muted:false}]},live=structuredClone(scene);scene.audioSources=a.edit(scene,inputs,'mic','mute');expect(a.allowed(live,'mic')).toBe(true);expect(a.allowed(scene,'mic')).toBe(false);scene.audioSources=a.edit(scene,inputs,'mic','remove');expect(a.allowed(scene,'mic')).toBe(false);});
test('unregistered input cannot be added and ID migration keeps mute',()=>{expect(a.edit({audioSources:[]},inputs,'other','add')).toEqual([]);expect(a.remap([{id:'old',muted:true}],{old:'new'})).toEqual([{id:'new',muted:true}]);});

test('scene gates hold until transition begins, ramp in and out for 500ms, and leave shared routes alone',()=>{
 const gain={cancelAndHoldAtTime:jest.fn(),linearRampToValueAtTime:jest.fn(),setTargetAtTime:jest.fn()};
 const input={sceneGate:{gain},sceneTarget:1};
 a.updateGate(input,0,10,{start:null});expect(gain.cancelAndHoldAtTime).not.toHaveBeenCalled();
 a.updateGate(input,1,10,{start:1});expect(gain.cancelAndHoldAtTime).not.toHaveBeenCalled();
 a.updateGate(input,0,10,{start:1});expect(gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0,10.5);
 a.updateGate(input,0,10.1,{start:1});expect(gain.linearRampToValueAtTime).toHaveBeenCalledTimes(1);
 a.updateGate(input,1,10.2,{start:2});expect(gain.cancelAndHoldAtTime).toHaveBeenLastCalledWith(10.2);expect(gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(1,10.7);
});
