'use strict';
class RestreamRecovery {
  constructor(client,{isLive,snapshot}) {
    this.client=client;this.isLive=isLive;this.snapshot=snapshot;
    this.generation=0;this.policyGeneration=0;this.enabled=false;this.expired=new Set();this.busy=new Set();this.results=new Map();
  }
  reset(){this.generation++;this.expired.clear();this.results.clear();}
  setEnabled(enabled){enabled=!!enabled;if(this.enabled!==enabled){this.enabled=enabled;this.policyGeneration++;if(!enabled)this.expired.clear();}}
  forget(id){this.expired.delete(id);this.results.delete(id);}
  state(){return Object.fromEntries([...this.results].map(([id,v])=>[id,{...v,busy:this.busy.has(id)}]));}
  async select(id,active){
    if(this.busy.has(id))throw Error('Destination update already in progress.');
    this.forget(id);this.busy.add(id);
    try{await this.client.setChannel(id,active);}finally{this.busy.delete(id);}
  }
  ready(id){
    const h=this.snapshot(),c=h.channels.find(x=>x.id===id);
    return this.isLive()&&h.stream&&!h.error&&c?.active===true&&!c.expired&&c.online!==true?c:null;
  }
  async retry(id,{automatic=false}={}){
    const generation=this.generation,policy=this.policyGeneration;
    const valid=()=>generation===this.generation&&(!automatic||(this.enabled&&policy===this.policyGeneration));
    if(this.busy.has(id))throw Error('Destination update already in progress.');
    if(!this.ready(id))throw Error('Destination is not ready to retry.');
    this.busy.add(id);this.results.set(id,{status:'retrying'});
    try{
      const current=(await this.client.channels()).find(x=>x.id===id),c=this.ready(id);
      if(!valid()||current?.active!==true||!c)throw Error('Destination state changed.');
      // Reassert only; never disable a destination as part of automatic recovery.
      await this.client.setChannel(id,true);
      if(valid())this.results.set(id,{status:'requested'});else if(generation===this.generation)this.results.delete(id);
    }catch(error){if(valid())this.results.set(id,{status:'failed'});else if(generation===this.generation)this.results.delete(id);throw error;}
    finally{this.busy.delete(id);}
  }
  async observe(enabled){
    this.setEnabled(enabled);const generation=this.generation,policy=this.policyGeneration;
    const h=this.snapshot();
    if(!enabled||!this.isLive()){this.expired.clear();return;}
    if(h.error||!h.chat)return;
    const ids=new Set(h.channels.map(c=>c.id));
    for(const id of this.expired)if(!ids.has(id))this.forget(id);
    for(const c of h.channels){
      if(generation!==this.generation||policy!==this.policyGeneration||!this.isLive())return;
      if(this.busy.has(c.id))continue;
      if(c.active!==true){this.expired.delete(c.id);continue;}
      if(c.expired){this.expired.add(c.id);continue;}
      if(c.online===true){this.expired.delete(c.id);this.results.delete(c.id);continue;}
      if(this.expired.has(c.id)&&h.stream&&c.status==='DISCONNECTED'&&c.online!==true){
        this.expired.delete(c.id);
        try{await this.retry(c.id,{automatic:true});}catch{}
      }
    }
  }
}
module.exports={RestreamRecovery};
