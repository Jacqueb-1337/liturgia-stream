'use strict';

const PRODUCER_HOME='https://www.facebook.com/live/producer/v2/';
const {isProducerUrl} = require('./facebookProducerSessionUrl');

// A Facebook login/checkpoint may be needed after an expired authentication
// session. Everything else in this dedicated window returns to Live Producer.
function isAuthenticationPage(url) {
  try {
    const target=new URL(url);
    return target.protocol==='https:' &&
      ['facebook.com','www.facebook.com','m.facebook.com'].includes(target.hostname) &&
      /^\/(?:login|checkpoint|two_step_verification|recover|security)(?:\/|$)/i.test(target.pathname);
  } catch (_) { return false; }
}
function isAllowedProducerNavigation(url) {
  return isProducerUrl(url) || isAuthenticationPage(url);
}
function isUnavailableProducerPage(text) {
  return /this content isn['’]t available right now|this page isn['’]t available|the link you followed may be broken|content isn't available/i.test(String(text || ''));
}
module.exports={PRODUCER_HOME,isAuthenticationPage,isAllowedProducerNavigation,isUnavailableProducerPage};
