'use strict';
const {isProducerUrl,hasProducerSessionId}=require('../facebookProducerSessionUrl');

describe('Facebook Producer session URL persistence',()=>{
  test('recognizes a session ID in the final path segment without a trailing slash',()=>{
    const url='https://www.facebook.com/live/producer/v2/123456789';
    expect(isProducerUrl(url)).toBe(true);
    expect(hasProducerSessionId(url)).toBe(true);
  });
  test('recognizes a live video or selected page ID in query parameters',()=>{
    expect(hasProducerSessionId('https://www.facebook.com/live/producer/v2/?video_id=123456789')).toBe(true);
    expect(hasProducerSessionId('https://www.facebook.com/live/producer/v2/?page_id=777888')).toBe(true);
    expect(hasProducerSessionId('https://www.facebook.com/live/producer/v2/?target_id=777888')).toBe(true);
  });
  test('does not mistake the v2 path or generic homepage for a saved session',()=>{
    expect(isProducerUrl('https://www.facebook.com/live/producer/v2/')).toBe(true);
    expect(hasProducerSessionId('https://www.facebook.com/live/producer/v2/')).toBe(false);
    expect(hasProducerSessionId('https://www.facebook.com/live/producer/v2/?search=12345')).toBe(false);
  });
  test('rejects other websites and deceptive producer URLs',()=>{
    expect(hasProducerSessionId('https://facebook.com.evil.example/live/producer/v2/?page_id=12345')).toBe(false);
    expect(hasProducerSessionId('http://facebook.com/live/producer/v2/?page_id=12345')).toBe(false);
    expect(hasProducerSessionId('https://www.facebook.com/other?video_id=12345')).toBe(false);
  });
});
