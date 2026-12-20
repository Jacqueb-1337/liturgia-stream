const fs=require('fs'),path=require('path');
const source=fs.readFileSync(path.join(__dirname,'../programPip.js'),'utf8');
test('live preview remembers a minimized circle across tab changes',()=>{
 expect(source).toContain('preferMinimized');
 expect(source).toMatch(/minimize\.onclick=\(\)=>\{[^}]*preferMinimized=true/);
 expect(source).toContain('const remembered=preferMinimized;setMinimized(remembered,false)');
 expect(source).toContain('if(minimized){preferMinimized=false;setMinimized(false);}');
 expect(source).toContain('function syncPage(live){if(live){returnHome();return;}if(mode===\'home\')detach();');
});
