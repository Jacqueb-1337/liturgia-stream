const {normalize}=require('../widgetConfig');
test('legacy widget sources follow Worship automatically',()=>{expect(normalize(undefined).mode).toBe('follow');});
test('independent widget settings persist independently',()=>{const w=normalize({mode:'independent',kind:'lowerthird',params:{name:'Pastor',primary:'#112233',style:'6',unknown:'discard'},layout:{x:.1,y:.7,w:.8,h:.2},shown:false,entry:'slide-up',exit:'scale'});expect(w).toMatchObject({mode:'independent',kind:'lowerthird',params:{name:'Pastor',primary:'#112233',style:'6'},layout:{x:.1,y:.7,w:.8,h:.2},shown:false,entry:'slide-up',exit:'scale'});expect(w.params.unknown).toBeUndefined();expect(normalize(w)).toEqual(w);});
test('timer defaults and invalid bounds are normalized',()=>{expect(normalize({mode:'independent',kind:'timer'}).layout).toEqual({x:0,y:0,w:1,h:1});expect(normalize({kind:'alert',layout:{x:-5,y:5,w:-1,h:10},entry:'bad'})).toMatchObject({layout:{x:0,y:1,w:.05,h:1},entry:'fade'});});

test('custom widget designs survive scene normalization and reject invalid data',()=>{
 const d=require('../obs/designer/design').defaults('timer');d.layers[0].text='Starts in {{timer}}';
 const w=normalize({mode:'independent',kind:'timer',design:JSON.stringify(d)});
 expect(w.design.layers[0].text).toBe('Starts in {{timer}}');expect(normalize(w)).toEqual(w);
 expect(normalize({design:{version:99}}).design).toBeNull();
});
test('widget backgrounds are restricted to managed PNGs',()=>{
 const path=require('path'),m=require('../widgetImagePath'),root=path.resolve('test-user-data'),file=path.join(root,'widget-backgrounds','12345678-1234-1234-1234-123456789abc.png');
 expect(m.managed(file,root)).toBe(true);expect(m.url(file,root)).toMatch(/^file:/);
 expect(m.managed(path.join(root,'other','12345678-1234-1234-1234-123456789abc.png'),root)).toBe(false);
 expect(m.managed(path.join(root,'widget-backgrounds','..','private.png'),root)).toBe(false);
});
