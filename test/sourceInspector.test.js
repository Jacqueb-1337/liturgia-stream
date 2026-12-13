const I=require('../sourceInspector');
const r={x:100,y:100,w:400,h:300};
describe('floating inspector geometry',()=>{
 test('elastic overshoot is bounded on every edge',()=>{
  const p=I.drag(r,-9000,-9000,1000,800);
  expect(p.x).toBeGreaterThan(-16);expect(p.y).toBeGreaterThan(-16);
  const q=I.drag(r,9000,9000,1000,800);
  expect(q.x+q.w).toBeLessThan(1016);expect(q.y+q.h).toBeLessThan(816);
 });
 test('near edges and momentum dock inside viewport',()=>{
  expect(I.dock({...r,x:20,y:20},1000,800)).toEqual({...r,x:8,y:8});
  expect(I.dock({...r,x:490,y:380},1000,800,1000,1000)).toEqual({...r,x:592,y:492});
 });
 test('resize on all eight edges and shrinking viewport stay reachable',()=>{
  for(const e of ['n','s','e','w','nw','ne','sw','se'])for(const delta of [-2000,2000]){
   const p=I.resize(r,e,delta,delta,1000,800);
   expect(p.x).toBeGreaterThanOrEqual(8);expect(p.y).toBeGreaterThanOrEqual(8);expect(p.x+p.w).toBeLessThanOrEqual(992);expect(p.y+p.h).toBeLessThanOrEqual(792);
  }
  expect(I.fit({x:950,y:750,w:600,h:650},320,240)).toEqual({x:8,y:8,w:304,h:224});
 });
});