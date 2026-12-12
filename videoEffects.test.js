const fx=require('./videoEffects');
describe('camera effect chains',()=>{
 test('preserves ordering and bypass; neutral filters are omitted',()=>{
  const c=fx.normalizeChain([{id:'a',type:'brightness',value:130},{id:'b',type:'contrast',value:115},{id:'c',type:'invert',value:100,enabled:false},{id:'d',type:'hue',value:0}]);
  expect(fx.filter(c)).toBe('brightness(130%) contrast(115%)');
  expect(fx.combine(fx.filter(c),'saturate(80%)')).toBe('brightness(130%) contrast(115%) saturate(80%)');
 });
 test('normalizes untrusted config, defaults and limits',()=>{
  expect(fx.normalizeChain([{id:'a',type:'blur',value:100},{id:'a',type:'hue',value:2},{id:'x',type:'constructor'},{id:'b',type:'grayscale'}])).toEqual([{id:'a',type:'blur',value:12,enabled:true},{id:'b',type:'grayscale',value:100,enabled:true}]);
 });
 test('isolates devices, remaps IDs and removes chains',()=>{
  const c=[{id:'a',type:'brightness',value:120}];const rows=fx.withChain([], 'cam1', c);
  expect(fx.forDevice(rows,'cam2')).toEqual([]);
  expect(fx.forDevice(fx.remap(rows,{cam1:'cam3'}),'cam3')[0].value).toBe(120);
  expect(fx.withChain(rows,'cam1',[])).toEqual([]);
 });
});
