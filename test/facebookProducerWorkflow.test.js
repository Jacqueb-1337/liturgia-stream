const fs=require('fs');const path=require('path');
const src=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
test('Producer is opened exclusively through the user-invoked IPC handler',()=>{
  const main=src('main.js');
  expect(main).toMatch(/ipcMain\.handle\('stream:facebook:open'/);
  expect(main).not.toMatch(/destinations\.some\([^\n]*openFacebookProducer/);
  expect(main).not.toMatch(/facebookPromptedAt\.set\([\s\S]{0,65}openFacebookProducer\(/);
});
test('connection helper does not automatically publish and distinguishes publish from connect',()=>{
  const guide=src('facebookProducerGuide.js');
  const controller=src('facebookProducerController.js');
  expect(guide).toContain("mode === 'publish'");
  expect(guide).toContain("!el.hasAttribute('aria-current')");
  expect(guide).not.toMatch(/publish\.click\(/);
  // An encoder reporting frames is not proof Facebook has accepted the live
  // preview: keep Producer open to see a later rejection or confirm video.
  expect(controller).not.toContain("if(activeMode==='connect'){popup.close();return;}");
  expect(controller).toContain('isConnected=true');
  expect(controller).toContain('recordUrl(url)');
});
test('stream key recovery uses an explicitly selected key without accessing the clipboard',()=>{
  const main=src('main.js');
  const handler=main.slice(main.indexOf("ipcMain.handle('stream:facebook:use-key'"),main.indexOf("ipcMain.handle('stream:encoder:info'"));
  expect(handler).toContain('String(suppliedKey');
  expect(handler).not.toContain('clipboard.readText');
  expect(handler).toContain('settingsStore.saveDestination');
  expect(handler).toContain('outputManager.stop(id)');
});
test('Producer retries even when Meta omits tab selection attributes', () => {
  const guide = src('facebookProducerGuide.js');
  expect(guide).toContain('softwarePanelVisible');
  expect(guide).toContain('selected || softwareClickAttempted');
  expect(guide).toContain('softwareReconnectSent = true');
});
test('Producer recovery does not repeatedly scroll to the key button', () => {
  const guide = src('facebookProducerGuide.js');
  expect(guide).toContain('lastScrolledTarget !== copy');
});
test('all Facebook Producer entry points initialize the destination output', () => {
  const renderer = src('renderer.js');
  expect(renderer).toContain('await openFacebookWithOutput(item)');
  expect(renderer).toContain('await openFacebookWithOutput(source)');
  expect(renderer).toContain('await toggleDestination(item.id)');
});
test('long Facebook error cannot push the help button off the live destination row', () => {
  const css = src('styles.css');
  const renderer = src('renderer.js');
  expect(css).toMatch(/\.live-target-row \.destination-error-detail\s*\{[^}]*min-width:0/);
  expect(css).toMatch(/\.live-target-row > \.facebook-connection-help\s*\{[^}]*flex:0 0 30px/);
  expect(renderer).toContain('failure.textContent = compactDestinationError(destinationErrors.get(d.id))');
  expect(renderer).toContain('failure.title = destinationErrors.get(d.id)');
});
