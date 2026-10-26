'use strict';
const fs=require('fs'),path=require('path');
const src=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');

test('Facebook Producer opens visibly on manual request, supports hidden setup, and is retained when closed',()=>{
  const main=src('main.js'), controller=src('facebookProducerController.js');
  expect(main).toContain("'stream:facebook:open'");
  expect(controller).toContain('show:!headless');
  expect(controller).toContain("options.mode === 'headless'");
  expect(controller).toContain('backgroundThrottling:false');
  expect(controller).toContain("win.on('close', event =>");
  expect(controller).toContain('win.hide();');
  expect(main).not.toContain("'stream:facebook:request-recovery'");
  expect(src('index.html')).not.toContain('facebook-recovery-dialog');
});
test('small Producer conveniences do not publish or navigate Facebook',()=>{
  const guide=src('facebookProducerGuide.js');
  expect(guide).toContain("software.click()");
  expect(guide).toContain('persistentKeyStatus()');
  expect(guide).toContain('liturgia-key-pulse');
  expect(guide).toContain("copy.setAttribute('aria-label','Use this key')");
  expect(guide).not.toContain('requestRecovery');
  expect(guide).not.toContain('scrollIntoView');
  expect(guide).not.toMatch(/publish\.click\(/);
});
test('Use this key saves encrypted key and only replaces Facebook output',()=>{
  const main=src('main.js');
  const code=main.slice(main.indexOf("ipcMain.handle('stream:facebook:use-page-key'"),main.indexOf("ipcMain.handle('stream:facebook:open'"));
  expect(code).toContain('isActiveProducerSender(event.sender)');
  expect(code).toContain('readProducerPageKey(id)');
  expect(code).toContain('settingsStore.saveDestination');
  expect(code).toContain('outputManager.replaceDestination');
  expect(code).not.toContain('outputManager.stop(');
  expect(code).not.toContain('console.log(key)');
});
test('per-destination retry uses fixed two second delay',()=>{
  const multi=src('multiOutputManager.js');
  expect(multi).toContain('const PUBLISH_RETRY_MS = 2000');
  expect(multi).toContain('const delayMs = PUBLISH_RETRY_MS');
});
test('live controls remain synchronized and click through to destination',()=>{
  const renderer=src('renderer.js');
  expect(renderer).toContain('const clickedToStop');
  expect(renderer).toContain('if (clickedToStop !== (activeIds.size > 0)) return;');
  expect(renderer).toContain("goLiveButton.textContent = anyActive ? 'Stop all outputs'");
  expect(renderer).toContain('renderAggregateStreamStatus()');
  expect(renderer).toContain("action.className = 'live-target-connect'");
});
test('no separate Sources tab or Producer recovery popup',()=>{
  const html=src('index.html');
  expect(html).not.toContain('data-page="sources"');
  expect(html).not.toContain('facebook-recovery-dialog');
  expect(html).toContain('id="page-stream"');
});
