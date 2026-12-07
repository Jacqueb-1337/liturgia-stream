const {filterChoices,filterIconPath,response}=require('../eqVisual');
test('all six filter menu icons are generated from distinct real response curves',()=>{
 const icons=filterChoices.map(([shape])=>filterIconPath(shape));
 expect(new Set(icons).size).toBe(6);
 for(const d of icons){expect(d).toMatch(/^M2\.00 /);expect(d).not.toMatch(/NaN|Infinity/);expect(d.match(/[ML]/g)).toHaveLength(97);}
 const b={frequency:1000,q:.707,depth:80,gain:12};
 expect(response({...b,shape:'highpass'},100,48000,true)).toBeLessThan(response({...b,shape:'highpass'},10000,48000,true));
 expect(response({...b,shape:'lowpass'},100,48000,true)).toBeGreaterThan(response({...b,shape:'lowpass'},10000,48000,true));
 expect(response({...b,q:2},1000,48000,true)).toBeLessThan(-60);
 expect(response({...b,shape:'peaking'},1000,48000,true)).toBeCloseTo(12);
 expect(response({...b,shape:'highshelf'},10000,48000,true)).toBeGreaterThan(response({...b,shape:'highshelf'},100,48000,true));
 expect(response({...b,shape:'lowshelf'},100,48000,true)).toBeGreaterThan(response({...b,shape:'lowshelf'},10000,48000,true));
});
