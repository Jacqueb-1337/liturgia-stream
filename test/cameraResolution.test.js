const r=require('../hardwareResolution');
test('hardware resolution filters presets to camera capabilities',()=>{
 const track={getCapabilities:()=>({width:{min:320,max:3840},height:{min:240,max:2160}}),getSettings:()=>({width:1280,height:720})};
 const p=r.presets(track);
 expect(p.some(x=>x.width===1920&&x.height===1080)).toBe(true);
 expect(p.some(x=>x.width===3840&&x.height===2160)).toBe(true);
 expect(p.every(x=>x.width>=320&&x.width<=3840&&x.height>=240&&x.height<=2160)).toBe(true);
 expect(r.current(track)).toEqual({width:1280,height:720});
 expect(r.label(1920,1080)).toContain('1080p');
});
test('hardware resolution has no presets without capability ranges',()=>{expect(r.presets({getCapabilities:()=>({})})).toEqual([]);});
