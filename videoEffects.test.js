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

describe('advanced video effects',()=>{
 test('normalizes advanced parameters and preserves bypass',()=>{
  const [f,g]=fx.normalizeChain([{id:'a',type:'chroma',color:'bad',softness:0,spill:999},{id:'b',type:'gamma',value:1.5,enabled:false}]);
  expect([f.color,f.softness,f.spill]).toEqual(['#00ff00',1,100]);expect(g.enabled).toBe(false);
 });
 test('advanced effects do not create invalid CSS filters',()=>{
  const c=fx.normalizeChain([{id:'g',type:'gamma',value:1.3},{id:'b',type:'brightness',value:125}]);expect(fx.advanced(c)).toBe(true);expect(fx.filter(c)).toBe('brightness(125%)');
 });
 test('parses a valid identity cube and rejects incomplete LUTs',()=>{
  const c=fx.parseCube('LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1');expect(c.size).toBe(2);expect(fx.validLut(c)).toBe(true);expect(()=>fx.parseCube('LUT_3D_SIZE 2\n0 0 0')).toThrow();
 });
});

describe('camera framing',()=>{
 test('linked pan stays adjacent and crop bounds are normalized',()=>{
  const c=fx.normalizeChain([{id:'p',type:'pan',cropId:'c',x:200,y:-200},{id:'b',type:'brightness'},{id:'c',type:'crop',width:0,height:50}]);
  expect(c.map(f=>f.id)).toEqual(['b','c','p']);expect([c[1].width,c[2].x,c[2].y]).toEqual([5,100,-100]);
 });
 test('dragging box changes pan and preserves dimensions',()=>{
  const box=fx.resizeBox({x:.25,y:.25,w:.5,h:.5},'move',.25,-.25),s=fx.boxSettings(box);
  expect(s).toEqual({width:50,height:50,x:100,y:-100});expect(fx.cropBox({width:50,height:50},{enabled:true,x:100,y:-100})).toEqual(box);
 });
 test('crop corner clamps to frame and minimum size',()=>{
  const box=fx.resizeBox({x:.25,y:.25,w:.5,h:.5},'nw',-2,2);expect(box.x).toBe(0);expect(box.w).toBe(.75);expect(Math.round(box.h*100)).toBe(5);
 });
 test('crop uses exact input region and preserves proportions in fit mode',()=>{
  const r=fx.framing({type:'crop',width:50,height:50,mode:'fit'},1920,1080,1920,1080,{enabled:true,x:100,y:-100});
  expect(r.src).toEqual({x:960,y:0,w:960,h:540});expect(r.dst).toEqual({x:0,y:0,w:1920,h:1080});
 });
 test('neutral framing stays on fast path and linked pan bypass centers crop',()=>{
  const c=fx.normalizeChain([{id:'c',type:'crop'},{id:'p',type:'pan',cropId:'c',x:100}]);expect(fx.advanced(c)).toBe(false);
  expect(fx.cropBox({width:50,height:50},{enabled:false,x:100,y:100})).toEqual({x:.25,y:.25,w:.5,h:.5});
 });
});

describe('3D perspective',()=>{
 test('neutral perspective is identity',()=>{const f=fx.normalizeChain([{id:'p',type:'perspective'}])[0];expect(fx.active(f)).toBe(false);expect(fx.projectPoint(fx.perspectiveMatrix(f,16/9),.4,-.3)).toEqual([.4,-.3]);});
 test('projection and inverse recover original coordinates',()=>{const f=fx.normalizeChain([{id:'p',type:'perspective',rx:25,ry:-45,rz:15,scale:80,x:10,y:-5,value:80}])[0],m=fx.perspectiveMatrix(f,16/9),q=fx.projectPoint(m,.32,-.28),p=fx.projectPoint(fx.invertMatrix(m),...q);expect(Math.round(p[0]*1000)).toBe(320);expect(Math.round(p[1]*1000)).toBe(-280);});
 test('swivel creates asymmetric perspective and clamps values',()=>{const f=fx.normalizeChain([{id:'p',type:'perspective',ry:900,scale:900}])[0];expect(f.ry).toBe(80);expect(f.scale).toBe(150);const m=fx.perspectiveMatrix(f,16/9);expect(Math.abs(fx.projectPoint(m,.5,.5)[1])>Math.abs(fx.projectPoint(m,-.5,.5)[1])).toBe(true);});
});
