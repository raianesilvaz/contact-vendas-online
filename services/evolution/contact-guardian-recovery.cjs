'use strict';
// Recovery coordinator. Raw keys remain in memory; never emit them to telemetry.
// Adapter must use the existing inbound pipeline, never send a customer message.
class GuardianRecovery {
 constructor({exists,request,now=Date.now,enabled=false,maxEntries=500,maxPerTick=5}={}){
  if(typeof exists!=='function'||typeof request!=='function')throw Error('adapter_required');
  Object.assign(this,{exists,request,now,enabled,maxEntries,maxPerTick});
  this.entries=new Map();this.running=false;this.nextAt=0;
 }
 observe(key){
  if(!this.enabled||key?.fromMe!==false||typeof key.id!=='string'||!key.id||key.id.length>200||!/^\d+@(lid|s\.whatsapp\.net)$/.test(key.remoteJid||''))return;
  if(this.entries.has(key.id)||this.entries.size>=this.maxEntries)return;
  this.entries.set(key.id,{key:{id:key.id,remoteJid:key.remoteJid,fromMe:false},first:this.now(),attempts:0,next:this.now()+180000});
 }
 async tick(){
  if(!this.enabled||this.running||this.now()<this.nextAt)return {status:'skipped'};
  this.running=true;this.nextAt=this.now()+180000;
  const result={status:'checked',requested:0,resolved:0,failed:0,expired:0};
  try{
   let processed=0;
   for(const [id,e] of this.entries){
    if(this.now()-e.first>1800000){this.entries.delete(id);result.expired++;continue;}
    if(e.next>this.now()||processed>=this.maxPerTick)continue;
    processed++;
    try{
     if(await this.exists(e.key)){this.entries.delete(id);result.resolved++;continue;}
     if(e.attempts>=2){e.next=this.now()+180000;continue;}
     e.attempts++;e.next=this.now()+360000;
     await this.request(e.key);result.requested++;
    }catch{result.failed++;e.next=this.now()+360000;}
   }
   return result;
  }finally{this.running=false;}
 }
}
module.exports={GuardianRecovery};
