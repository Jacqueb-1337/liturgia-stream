const {buildWirelessPairingUrl}=require('../wirelessCameraUi');
test('hosted QR has a cache nonce and keeps credentials in its fragment',()=>{
 const server={hosted:true,url:'https://apiliturgia.jacqueb.me/stream-camera'};
 const url=new URL(buildWirelessPairingUrl(server,'slot','secret','nonce-1'));
 expect(url.pathname).toBe('/stream-camera/camera.php');
 expect(url.search).toBe('?t=nonce-1');
 expect(url.hash).toBe('#id=slot&token=secret');
 expect(buildWirelessPairingUrl(server,'slot','secret','nonce-1')).toBe(url.href);
 expect(buildWirelessPairingUrl(server,'slot','secret','nonce-2')).not.toBe(url.href);
});
test('local TLS pairing stays compatible',()=>{
 expect(buildWirelessPairingUrl({hosted:false,url:'https://192.168.1.10:7443'},'wireless:x','key','nonce')).toBe('https://192.168.1.10:7443/#id=wireless%3Ax&token=key');
});
