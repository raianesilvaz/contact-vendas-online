"use strict";
// Isolated preparation only. No socket, fetch, database, queue or AI dependencies.
const {createHash}=require('node:crypto');
const INTERVAL_MS=180000;
const fixtureAdapters=new WeakSet();
function identity(instanceId,key){
 if(typeof instanceId!=='string'||!instanceId||typeof key?.id!=='string'||!key.id||key.fromMe!==false||!/^\d+@(lid|s\.whatsapp\.net)$/.test(key.remoteJid||''))throw Error('invalid_private_inbound_key');
 return createHash('sha256').update(JSON.stringify([instanceId,key.remoteJid,key.id])).digest('hex');
}
function fixtureAdapter(fixtures=[]){
 const indexed=new Map(fixtures.map(f=>[identity(f.instanceId,f.message.key),structuredClone(f.message)]));
 const calls=[];
 const adapter={calls,async requestPlaceholderResend(instanceId,key){calls.push('placeholder');return structuredClone(indexed.get(identity(instanceId,key)));},async fetchMessageHistory(instanceId,key,anchor){if(!Number.isSafeInteger(anchor?.timestampMs)||anchor.timestampMs<1000000000000)throw Error('timestamp_must_be_milliseconds');calls.push('history');return structuredClone(indexed.get(identity(instanceId,key)));}};
 fixtureAdapters.add(adapter);return adapter;
}
class RecoverySandbox{
 constructor({adapter,maxEntries=100}={}){if(!fixtureAdapters.has(adapter))throw Error('fixture_adapter_required');if(!Number.isInteger(maxEntries)||maxEntries<1)throw Error('invalid_capacity');this.adapter=adapter;this.maxEntries=maxEntries;this.entries=new Map();}
 async recover({instanceId,key,method='placeholder',anchor}={}){
  const id=identity(instanceId,key);if(!['placeholder','history'].includes(method))throw Error('invalid_method');
  if(this.entries.has(id))return this.entries.get(id);
  if(this.entries.size>=this.maxEntries)throw Error('quarantine_capacity');
  // Reserve synchronously: concurrent calls share one request, including failures.
  const task=Promise.resolve().then(async()=>{
   try{const message=method==='placeholder'?await this.adapter.requestPlaceholderResend(instanceId,key):await this.adapter.fetchMessageHistory(instanceId,key,anchor);
    if(!message)return {status:'not_recovered',aiEligible:false};
    if(identity(instanceId,message.key)!==id||!message.message)throw Error('recovered_key_mismatch');
    return {status:'quarantined',aiEligible:false,message:structuredClone(message)};
   }catch{return {status:'recovery_failed',aiEligible:false};}
  });this.entries.set(id,task);return task;
 }
}
class GuardianSandbox{
 constructor({probe,now=Date.now}={}){if(typeof probe!=='function')throw Error('probe_required');this.probe=probe;this.now=now;this.nextAt=now();this.running=false;}
 async tick(){
  if(this.running)return {status:'busy'};
  if(this.now()<this.nextAt)return {status:'waiting',nextAt:this.nextAt};
  this.running=true;this.nextAt=this.now()+INTERVAL_MS;
  try{const signals=await this.probe();return {status:'checked',signals,nextAt:this.nextAt};}
  catch{return {status:'monitoring_unavailable',nextAt:this.nextAt};}
  finally{this.running=false;}
 }
}
module.exports={RecoverySandbox,GuardianSandbox,fixtureAdapter,INTERVAL_MS};
