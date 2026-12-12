const os=require('os'),net=require('net');
const usable=ip=>net.isIPv4(ip)&&!ip.startsWith('169.254.')&&!ip.startsWith('127.')&&ip!=='0.0.0.0';
const interfaces=n=>[...new Set(Object.values(n).flat().filter(d=>d&&!d.internal&&usable(d.address)&&d.netmask!=='255.255.255.255').map(d=>d.address))].sort();
const selectAddress=s=>usable(s.referer?.address)?s.referer.address:(s.addresses||[]).find(usable)||s.host;
function createDiscovery({Bonjour,normalize,onChange,networks=()=>os.networkInterfaces(),interval=5000,onError=()=>{}}){
 let clients=[],timer=null,signature=null;
 function publish(){onChange(new Map(clients.flatMap(c=>[...c.items])));}
 function close(){for(const c of clients){try{c.browser?.stop();c.bonjour.destroy();}catch(e){onError(e);}}clients=[];}
 function refresh(){
  const ips=interfaces(networks()),key=ips.join(',');
  if(signature!==key||!clients.length){
   close();signature=key;
   for(const ip of ips.length?ips:[null])try{
    const c={bonjour:new Bonjour(ip?{interface:ip,bind:'0.0.0.0'}:{},onError),items:new Map()};clients.push(c);
    const up=s=>{const i=normalize(s);if(i){c.items.set(i.key,i);publish();}};
    c.browser=c.bonjour.find({type:'liturgia-display',protocol:'tcp'},up);
    c.browser.on('srv-update',up);c.browser.on('txt-update',up);
    c.browser.on('down',s=>{const i=normalize(s);if(i)c.items.delete(i.key);publish();});
   }catch(e){onError(e);}
   publish();
  }
  for(const c of clients)c.browser?.update();
 }
 return {start(){refresh();if(!timer){timer=setInterval(refresh,interval);timer.unref?.();}},refresh,stop(){clearInterval(timer);timer=null;close();signature=null;}};
}
module.exports={createDiscovery,selectAddress,interfaces};
