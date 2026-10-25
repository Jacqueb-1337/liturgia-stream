'use strict';
const fs=require('fs'),path=require('path');
const renderer=fs.readFileSync(path.join(__dirname,'../renderer.js'),'utf8');

test('direct Facebook startup explicitly starts MediaRecorder after output process begins',()=>{
  const section=renderer.slice(renderer.indexOf("goLiveButton.addEventListener('click'"),
    renderer.indexOf("window.liturgiaStream.onOutputStatus("));
  expect(section).toMatch(/await window\.liturgiaStream\.startOutput\(ids\);\s+if \(outputActive && !userStoppingOutput\) await startOutputRecorder\(\);/);
  const single=renderer.slice(renderer.indexOf('async function toggleDestination('),
    renderer.indexOf('window.liturgiaStream.onFacebookIngestionState('));
  expect(single).toContain('await window.liturgiaStream.startOutput([id]);');
  expect(single).toContain('if (outputActive && !userStoppingOutput) await startOutputRecorder();');
});
test('single-flight guard prevents two MediaRecorders on startup and reconnect races',()=>{
  expect(renderer).toContain('let recorderStartPromise = null;');
  expect(renderer).toContain('if (recorderStartPromise) return recorderStartPromise;');
  expect(renderer).toContain('const attempt = startOutputRecorderInner();');
  expect(renderer).toContain('finally { if (recorderStartPromise === attempt) recorderStartPromise = null; }');
});
test('recorder still restarts on FFmpeg replacement process ready event',()=>{
  expect(renderer).toContain("status.state === 'awaiting-input'");
  expect(renderer).toContain('await outputReconnectPreparation;');
  expect(renderer).toContain('if (outputActive && !userStoppingOutput) await startOutputRecorder();');
});
