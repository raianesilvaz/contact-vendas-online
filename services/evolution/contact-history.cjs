'use strict';
const { randomUUID, createHash } = require('node:crypto');
class ContactHistory {
 constructor({sendFull,anchors,sendChat,now=Date.now}) { this.sendFull=sendFull;this.anchors=anchors;this.sendChat=sendChat;this.now=now;this.state=null;this.lastStart=0; }
 static timestampMs(value){const n=Number(value?.toNumber?.()??value);if(!Number.isFinite(n)||n<=0)throw Error('Invalid history timestamp');return n<1e12?n*1000:n;}
 static messageId(instance,key){return 'contact-history-'+createHash('sha256').update(JSON.stringify([instance,key.remoteJid,key.id,!!key.fromMe])).digest('hex');}
 status() {
  if(this.state&&['requesting','waiting'].includes(this.state.status)&&this.now()-this.state.startedAt>90000)this.state.status=this.state.received?'received':this.state.inWindow?'no_new':'no_data';
  return this.state?{...this.state}:{status:'idle',received:0,saved:0,windowHours:9};
 }
 async start() {
  const previous=this.status();
  if(['requesting','waiting'].includes(previous.status)||this.now()-this.lastStart<120000)return previous;
  this.lastStart=this.now();this.state={id:randomUUID(),status:'requesting',startedAt:this.now(),received:0,saved:0,requests:0,rawReceived:0,inWindow:0,batches:0,windowHours:9,source:'whatsapp'};
  // A protocol request to the paired phone, never a customer-facing chat message.
  try {await this.sendFull(this.state.id);this.state.requests++;}catch{this.state.fullRequestFailed=true;}
  // Documented per-chat history is also requested for known recent conversations.
  for(const anchor of (await this.anchors()).slice(0,30)) {
   try{await this.sendChat(anchor);this.state.requests++;}catch{this.state.chatRequestFailures=(this.state.chatRequestFailures||0)+1;}
  }
  this.state.status=this.state.received?'received':this.state.requests?'waiting':'failed';return this.status();
 }
 filter(messages) {
  const now=this.now(),cutoff=now-9*3600000;
  const accepted=messages.filter(m=>{
   const ts=Number(m.messageTimestamp?.toNumber?.()??m.messageTimestamp)*1000;
   return m.message&&m.key?.id&&/^\d+@(s\.whatsapp\.net|lid)$/.test(m.key.remoteJid||'')&&Number.isFinite(ts)&&ts>=cutoff&&ts<=now;
  });
  if(this.state){this.state.rawReceived+=messages.length;this.state.inWindow+=accepted.length;this.state.batches++;}
  console.info('CONTACT history batch: raw='+messages.length+' eligible9h='+accepted.length);
  return accepted;
 }
 observe(received,saved,isLatest,progress) {
  if(!this.state||!['requesting','waiting','received'].includes(this.state.status))return;
  this.state.received+=received;this.state.saved+=saved;
  if(received)this.state.status='received';
  if(isLatest===true||progress===100)this.state.deliveryFinished=true;
 }
}
module.exports={ContactHistory};
