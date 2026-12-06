const {safeWebUrl,highlightDestination}=require('../webWindow');
const vm=require('vm');
test('web links reject local, insecure and credential-bearing URLs',()=>{
 for(const u of ['file:///C:/Windows','javascript:alert(1)','http://example.com','https://a:b@example.com','data:text/html,x'])expect(safeWebUrl(u)).toBeNull();
 expect(safeWebUrl('https://app.restream.io/channels')).toBe('https://app.restream.io/channels');
});
test('highlight scrolls only to one exact visible destination on Restream channels',()=>{
 const row={style:{},scrollIntoView:jest.fn()};
 const item={textContent:'Example Church',childElementCount:0,getClientRects:()=>[1],closest:()=>row};
 const run=(origin,items)=>vm.runInNewContext('('+highlightDestination.toString()+')("Example Church")',{location:{origin,pathname:'/channels'},document:{querySelectorAll:()=>items}});
 expect(run('https://example.com',[item])).toBe(false);
 expect(run('https://app.restream.io',[item,item])).toBe(false);
 expect(row.scrollIntoView).not.toHaveBeenCalled();
 expect(run('https://app.restream.io',[item])).toBe(true);
 expect(row.scrollIntoView).toHaveBeenCalledTimes(1);
 expect(row.style.outline).toContain('solid');
});

test('Restream account and destination authorization use the system browser, chat stays embedded',()=>{
 const {restreamPageTarget}=require('../webWindow');
 expect(restreamPageTarget('channels')).toEqual({url:'https://app.restream.io/channels',external:true});
 expect(restreamPageTarget('dashboard')).toEqual({url:'https://app.restream.io/home',external:true});
 expect(restreamPageTarget('signup').external).toBe(true);
 expect(restreamPageTarget('facebook-privacy').external).toBe(true);
 expect(restreamPageTarget('chat')).toEqual({url:'https://chat.restream.io/',external:false});
 expect(restreamPageTarget('https://malicious.example').url).toBe('https://app.restream.io/home');
});
