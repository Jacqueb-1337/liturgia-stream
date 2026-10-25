const fs = require('fs');
const path = require('path');
const src = name => fs.readFileSync(path.join(__dirname,'..',name),'utf8');

test('Facebook link always exists and launches a hidden Producer session', () => {
  const renderer = src('renderer.js');
  const controller = src('facebookProducerController.js');
  expect(renderer).toContain('if (!isFacebookDestination(item)) return null;');
  expect(renderer).not.toContain('if (!needsHelp) return null;');
  expect(renderer).toContain("const mode = 'connect'");
  expect(controller).toContain('show:!automationEnabled');
  expect(controller).toContain('if (automationEnabled) {');
  expect(controller).toContain('popup.hide()');
});
test('manual Producer is a compact per-Facebook action in Stream Setup, not a separate tab', () => {
  const html = src('index.html');
  const renderer = src('renderer.js');
  const controller = src('facebookProducerController.js');
  expect(html).not.toContain('data-page="sources"');
  expect(html).toContain('id="page-stream"');
  expect(renderer).toContain("className = 'facebook-producer-settings'");
  expect(renderer).toContain("openFacebookProducer('manual', item.id)");
  expect(controller).toContain("activeMode = options.mode === 'manual'");
  expect(controller).toContain('automationEnabled = activeMode !==');
});
test('Producer automation never renders an overlay or clicks the public Go Live button', () => {
  const guide = src('facebookProducerGuide.js');
  expect(guide).not.toContain('liturgia-assistant');
  expect(guide).not.toContain('scrollIntoView');
  expect(guide).not.toMatch(/publish\.click\(/);
  expect(guide).toContain('requestRecovery(');
  expect(guide).toContain('if (!enabled || connected');
});
test('recovery UI belongs to the Liturgia renderer, not Facebook', () => {
  const main = src('main.js');
  const html = src('index.html');
  const renderer = src('renderer.js');
  expect(main).toContain("'stream:facebook:request-recovery'");
  expect(main).toContain("isActiveProducerSender(event.sender)");
  expect(html).toContain('facebook-recovery-dialog');
  expect(html).toContain('facebook-recovery-page');
  expect(html).toContain('facebook-recovery-pasted');
  expect(html).toContain('facebook-recovery-cancel');
  expect(renderer).toContain('onFacebookRecoveryNeeded');
  expect(renderer).toContain('recoverFacebookPageKey(id)');
  expect(renderer).toContain('recoverFacebookPastedKey(id, facebookRecoveryUi.key.value)');
});
test('stream key recovery keeps shared encoder and does not log key', () => {
  const main = src('main.js');
  const handler = main.slice(main.indexOf('async function recoverFacebookKey('),main.indexOf("ipcMain.handle('stream:encoder:info'"));
  expect(handler).toContain('settingsStore.saveDestination');
  expect(handler).toContain('outputManager.replaceDestination(sourceId, url)');
  expect(handler).not.toContain('outputManager.stop(');
  expect(handler).not.toContain('console.log(key)');
});
test('stream status button refreshes backend state and respects the clicked action', () => {
  const renderer = src('renderer.js');
  expect(renderer).toContain('const clickedToStop');
  expect(renderer).toContain('if (clickedToStop !== (activeIds.size > 0)) return;');
  expect(renderer).toContain("goLiveButton.textContent = anyActive ? 'Stop all outputs'");
  expect(renderer).toContain('closeFacebookRecovery(status.sourceId)');
  expect(renderer).toContain('renderAggregateStreamStatus()');
});
test('long Facebook errors cannot push help control off the destination row', () => {
  const css=src('styles.css');
  expect(css).toMatch(/\.live-target-connect \.destination-error-detail\s*\{[^}]*min-width:0/);
  expect(css).toMatch(/\.live-target-row > \.facebook-connection-help\s*\{[^}]*flex:0 0 30px/);
});
