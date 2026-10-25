'use strict';
const {
  PRODUCER_HOME,isAllowedProducerNavigation,isUnavailableProducerPage
} = require('../facebookProducerNavigation');

test('Producer route is permitted, ordinary Facebook route is rejected',()=>{
  expect(isAllowedProducerNavigation(PRODUCER_HOME)).toBe(true);
  expect(isAllowedProducerNavigation('https://www.facebook.com/live/producer/v2/?page_id=12345')).toBe(true);
  expect(isAllowedProducerNavigation('https://www.facebook.com/watch/')).toBe(false);
  expect(isAllowedProducerNavigation('https://www.facebook.com/')).toBe(false);
  expect(isAllowedProducerNavigation('https://evil.facebook.com/live/producer/v2/')).toBe(false);
  expect(isAllowedProducerNavigation('javascript:alert(1)')).toBe(false);
});
test('authentication checkpoint stays accessible',()=>{
  expect(isAllowedProducerNavigation('https://www.facebook.com/login/')).toBe(true);
  expect(isAllowedProducerNavigation('https://www.facebook.com/checkpoint/')).toBe(true);
});
test('deleted or unavailable broadcast DOM is recognized',()=>{
  expect(isUnavailableProducerPage("This content isn't available right now")).toBe(true);
  expect(isUnavailableProducerPage('The link you followed may be broken')).toBe(true);
  expect(isUnavailableProducerPage('Facebook Live Producer - Streaming software setup')).toBe(false);
});
test('sending status after renderer teardown checks the webContents first',()=>{
  const fs=require('fs'),path=require('path');
  const main=fs.readFileSync(path.join(__dirname,'../main.js'),'utf8');
  expect(main).toContain('!contents.isDestroyed()');
  expect(main).toContain("contents.send('stream:facebook:ingestion-state'");
});
