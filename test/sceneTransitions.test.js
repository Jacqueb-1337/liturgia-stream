const t=require('../sceneTransitions');
test('legacy scene defaults to reveal and no exit',()=>expect(t.normalize()).toEqual({entry:'reveal',exit:'none',entryMs:550,exitMs:550}));
test('entry and exit durations are independent and bounded',()=>expect(t.normalize({entry:'fade',exit:'zoom',entryMs:10,exitMs:9000})).toEqual({entry:'fade',exit:'zoom',entryMs:100,exitMs:3000}));
test('slide directions enter from opposite side of exit',()=>{expect(t.sample('slide-left',0,true,1920,1080).x).toBe(1920);expect(t.sample('slide-left',1,false,1920,1080).x).toBe(-1920);expect(t.sample('slide-up',1,true,1920,1080).y).toBe(0);});
test('fade endpoints and reveal clipping',()=>{expect(t.sample('fade',0,true,100,100).alpha).toBe(0);expect(t.sample('fade',1,false,100,100).alpha).toBe(0);expect(t.sample('reveal',1,true,100,100).clip.w).toBe(100);expect(t.duration('none',500)).toBe(0);});
