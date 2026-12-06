'use strict';
const fs=require('fs'),path=require('path');
const renderer=fs.readFileSync(path.join(__dirname,'../renderer.js'),'utf8');

test('destination startup explicitly starts MediaRecorder after output process begins',()=>{
  const section=renderer.slice(renderer.indexOf("goLiveButton.addEventListener('click'"),
    renderer.indexOf("window.liturgiaStream.onOutputStatus("));
  expect(section).toMatch(/await window\.liturgiaStream\.startOutput\(ids\);\s+if \(outputActive && !userStoppingOutput\) await startOutputRecorder\(\);/);
  const single=renderer.slice(renderer.indexOf('async function toggleDestination('),
    renderer.indexOf("document.getElementById('apply-scene-live')", renderer.indexOf("async function toggleDestination(")));
  expect(single).toContain('await window.liturgiaStream.startOutput([id]);');
  expect(single).toContain('if (outputActive && !userStoppingOutput) await startOutputRecorder();');
});
test('single-flight guard prevents two MediaRecorders on startup and reconnect races',()=>{
  expect(renderer).toContain('let recorderStartPromise = null;');
  expect(renderer).toContain('if (recorderStartPromise) return recorderStartPromise;');
  expect(renderer).toContain('const attempt = startOutputRecorderInner(generation);');
  expect(renderer).toContain('finally { if (recorderStartPromise === attempt) recorderStartPromise = null; }');
});
test('recorder still restarts on FFmpeg replacement process ready event',()=>{
  expect(renderer).toContain("status.state === 'awaiting-input'");
  expect(renderer).toContain('await outputReconnectPreparation;');
  expect(renderer).toContain('if (outputActive && !userStoppingOutput) await startOutputRecorder();');
});

test('output frames are explicitly requested by one paced pump, not preview rendering',()=>{
 const preview=renderer.slice(renderer.indexOf('function drawPreview()'),renderer.indexOf('function acceptProgramFrame'));
 expect(preview).not.toContain('paintScene(liveProgramContext');
 expect(renderer).toContain('liveProgramCanvas.captureStream(0)');
 const pump=renderer.slice(renderer.indexOf('const framePump ='),renderer.indexOf('const firstFrameKick ='));
 expect(pump).toContain('drawRestreamComment(liveProgramContext)');
 expect(pump).toContain('Math.min(60, currentOutputConfig.fps || 30)');
 expect(pump).toContain('requestFrame');
 expect(preview).toContain('editorCanvas.getClientRects().length');
});

test('operator preview uses physical display size without changing output resolution',()=>{
 const vm=require('vm'),paintScene=jest.fn();
 const code=renderer.slice(renderer.indexOf('function paintOperatorPreview('),renderer.indexOf('function drawPreview()'));
 const context={sceneFormat:{width:1080,height:1920},window:{devicePixelRatio:2},paintScene};vm.createContext(context);vm.runInContext(code,context);
 const canvas={width:1080,height:1920,getClientRects:()=>[1],getBoundingClientRect:()=>({width:180,height:320})};
 context.paintOperatorPreview(canvas,{},{});expect([canvas.width,canvas.height]).toEqual([360,640]);expect(context.sceneFormat).toEqual({width:1080,height:1920});
 canvas.getClientRects=()=>[];context.paintOperatorPreview(canvas,{},{});expect(paintScene).toHaveBeenCalledTimes(1);
 expect(renderer).toContain('liveProgramCanvas.width=currentOutputConfig.width;liveProgramCanvas.height=currentOutputConfig.height;');
});

test('capture cancellation invalidates pending startup and drains it before cleanup',()=>{
 const stop=renderer.slice(renderer.indexOf('async function stopOutputRecorder()'),renderer.indexOf('async function startOutputRecorderInner('));
 expect(stop).toContain('recorderGeneration++');
 expect(stop).toContain('if(recorderStopPromise)await recorderStopPromise;');
 expect(stop).toContain('if(recorderStartPromise)await Promise.allSettled([recorderStartPromise]);');
 const inner=renderer.slice(renderer.indexOf('async function startOutputRecorderInner('),renderer.indexOf('function compactDestinationError'));
 expect(inner).toMatch(/await connectMixer\(destination\);\s+if\(generation!==recorderGeneration/);
 expect(inner).toContain('const blob=event.data;');
});