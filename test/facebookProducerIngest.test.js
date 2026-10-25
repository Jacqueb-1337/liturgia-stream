'use strict';
const { inspectProducerReception } = require('../facebookProducerIngest');

describe('Producer confirmation is independent of FFmpeg frames', () => {
  afterEach(() => { delete global.document; });
  function page(text, videoReady = true) {
    global.document = {
      body: {innerText:text},
      querySelectorAll: () => [{ videoWidth:videoReady?640:0, videoHeight:360, readyState:videoReady?4:0 }]
    };
    return inspectProducerReception();
  }
  test('a preview without a Meta reception statement is not confirmation', () => {
    expect(page('Streaming software setup')).toBe('unknown');
  });
  test('Meta still requesting streaming software overrides a video element', () => {
    expect(page('Connect streaming software to go live. Receiving video',true)).toBe('awaiting');
  });
  test('Meta reception plus decoded video preview confirms ingestion', () => {
    expect(page('Facebook is receiving video',true)).toBe('confirmed');
  });
  test('reception text alone without decoded preview is unverified', () => {
    expect(page('Facebook is receiving video',false)).toBe('unknown');
  });
});
test('Live destination main action is independent of always-visible link button', () => {
  const fs = require('fs'), path = require('path');
  const renderer=fs.readFileSync(path.join(__dirname,'../renderer.js'),'utf8');
  expect(renderer).toContain("action.className = 'live-target-connect'");
  expect(renderer).toContain("action.addEventListener('click', () => { void toggleDestination(d.id); })");
  expect(renderer).toContain('line.append(action)');
  expect(renderer).toContain('if (fbHelp) line.append(fbHelp)');
});
test('FFmpeg transport progress alone must not close Facebook key recovery', () => {
  const fs = require('fs'), path = require('path');
  const src=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
  expect(src('facebookProducerController.js')).toContain("isConnected = ingestionState === 'confirmed'");
  expect(src('renderer.js')).toContain("facebookIngestionStates.get(status.sourceId) === 'confirmed'");
  expect(src('main.js')).toContain('stream:facebook:ingestion-state');
  expect(src('main.js')).toContain('reconnectDestination(id, !isFacebookReceptionConfirmed(id))');
  expect(src('preload.js')).toContain('onFacebookIngestionState');
});
