'use strict';
// Observability only: never requests resends, changes auth state or writes messages.
const {createHmac,randomBytes}=require('node:crypto');
const fs=require('node:fs'),path=require('node:path');
function packageVersion(file){try{return JSON.parse(fs.readFileSync(file,'utf8')).version||'unknown';}catch{return 'unknown';}}
function runtimeVersions(){let baileys='unknown';try{let dir=path.dirname(require.resolve('baileys'));for(let i=0;i<4;i++,dir=path.dirname(dir)){const file=path.join(dir,'package.json');if(fs.existsSync(file)){const pkg=JSON.parse(fs.readFileSync(file,'utf8'));if(pkg.name==='baileys'){baileys=pkg.version;break;}}}}catch{}return 'evolution='+packageVersion(path.join(process.cwd(),'package.json'))+';baileys='+baileys;}
const {GuardianRecovery}=require('./contact-guardian-recovery.cjs');
const PROCESS_KEY=randomBytes(32).toString('hex');
const ERROR_CODES=[['no matching sessions','session_mismatch'],['no session record','session_missing'],['no session found','session_missing'],['bad mac','bad_mac'],['invalid prekey','invalid_prekey'],['message absent','message_absent'],['failed to decrypt','decrypt_failed']];
const classify=value=>{const text=String(value||'').toLowerCase();return ERROR_CODES.find(([fragment])=>text.includes(fragment))?.[1]||'unknown';};
class InboundDiagnostics {
 constructor({instanceId,enabled=false,key=PROCESS_KEY,emit=line=>console.info(line),now=Date.now,maxPending=5000,gapMs=60000,checkOriginal}={}){
  this.checkOriginal=checkOriginal;this.originalChecks=0;this.instanceId=String(instanceId||'');this.enabled=enabled;this.secret=key;this.emit=emit;this.now=now;this.maxPending=maxPending;this.gapMs=gapMs;this.pending=new Map();this.bootstrap=new Map();this.counts={};
 }
 hash(value){return typeof value==='string'&&value?createHmac('sha256',this.secret).update(this.instanceId+'\0'+value).digest('hex').slice(0,24):undefined;}
 meta(message={}){const k=message.key||{},jid=k.remoteJid||'';return {message_id:this.hash(k.id),jid_hash:this.hash(jid),jid_kind:jid.endsWith('@lid')?'lid':jid.endsWith('@s.whatsapp.net')?'phone':jid.endsWith('@g.us')?'group':'other',alt_jid_hash:this.hash(k.remoteJidAlt),from_me:typeof k.fromMe==='boolean'?k.fromMe:undefined};}
 record(stage,message={},extra={}){
  if(!this.enabled)return;
  if(['decrypt_error','original_absent'].includes(stage))this.recovery?.observe(message.key);
  try{const meta=this.meta(message);this.counts[stage]=(this.counts[stage]||0)+1;
   const safe={schema:1,component:'contact_inbound',at:new Date(this.now()).toISOString(),instance_id:this.instanceId,stage,...meta};
   // Explicit allowlist: no raw payload, tokens, URLs, exception text or stack.
   for(const field of ['outcome','error_code','event_type','has_message','stub_type','origin','count','version','receipt_status'])if(extra[field]!==undefined)safe[field]=extra[field];
   this.emit(JSON.stringify(safe));
   if(stage==='upsert_received'){this.bootstrap.delete(meta.jid_hash);this.bootstrap.delete(meta.alt_jid_hash);}
   const id=meta.message_id;if(meta.from_me===true){if(id)this.pending.delete(id);return;}if(!id||meta.jid_kind==='group'||stage==='history_received')return;
   if(stage==='message_update')return;
   const terminal=stage==='persisted'||stage==='duplicate'||(stage==='filtered'&&['edit_event','event_type'].includes(extra.outcome));
   if(terminal){this.pending.delete(id);return;}
   if(!this.pending.has(id)){
    if(this.pending.size>=this.maxPending){this.emit(JSON.stringify({component:'contact_inbound',instance_id:this.instanceId,stage:'diagnostic_capacity',at:safe.at}));return;}
    this.pending.set(id,{at:this.now(),meta,stage,reported:false});
   }else this.pending.get(id).stage=stage;
  }catch{} // Diagnostics must never interrupt the existing flow.
 }
 stanza(node){if(!this.enabled)return;try{const a=node?.attrs||{};
  if(node.tag==='message')this.record('transport_received',{key:{id:a.id,remoteJid:a.from,fromMe:a.recipient?true:undefined}},{event_type:'message'});
  else if(node.tag==='notification'&&a.type==='privacy_token'){this.record('privacy_bootstrap',{key:{remoteJid:a.from}},{event_type:'privacy_token'});const h=this.hash(a.from);if(h&&!this.bootstrap.has(h)&&this.bootstrap.size<this.maxPending)this.bootstrap.set(h,{at:this.now(),reported:false});}
 }catch{}}
 upsert(payload){if(!this.enabled)return;try{for(const m of payload?.messages||[]){
  const stub=Array.isArray(m.messageStubParameters)?m.messageStubParameters.map(classify).find(c=>c!=='unknown'):undefined;
  this.record('upsert_received',m,{event_type:['notify','append'].includes(payload.type)?payload.type:'other',has_message:!!m.message,stub_type:typeof m.messageStubType==='number'?m.messageStubType:undefined,outcome:stub?'decrypt_failed':m.message?'decoded':'empty',error_code:stub});
 }}catch{}}
 loggerRecord(args){if(!this.enabled)return;try{const obj=args.find(x=>x&&typeof x==='object'&&(x.key||x.err));if(!obj?.key)return;
  const code=classify(obj.err?.message||obj.msg);if(code!=='unknown')this.record('decrypt_error',{key:obj.key},{error_code:code,outcome:'failed'});
 }catch{}}
 updates(payload){if(!this.enabled)return;try{for(const item of payload||[]){const m={key:item.key};this.record('message_update',m,{receipt_status:Number.isInteger(item.update?.status)?item.update.status:undefined});
  if(this.checkOriginal&&item.key?.fromMe===false&&typeof item.key.id==='string'&&item.key.id.length<=200&&/^\d+@(lid|s\.whatsapp\.net)$/.test(item.key.remoteJid||'')){
   if(this.originalChecks>=10){this.record('original_check_error',m,{error_code:'check_capacity'});continue;}this.originalChecks++;
   Promise.resolve().then(()=>this.checkOriginal(item.key)).then(found=>{if(!found)this.record('original_absent',m,{outcome:'missing_at_status_update'});}).catch(()=>this.record('original_check_error',m,{error_code:'read_failed'})).finally(()=>this.originalChecks--);
  }
 }}catch{}}
 async persist(message,work){try{const result=await work();this.record('persisted',message,{outcome:'saved'});return result;}catch(error){this.record('persistence_error',message,{outcome:'failed',error_code:'database_write_failed'});throw error;}}
 sweep(){if(!this.enabled)return;try{for(const [jid,item] of this.bootstrap){if(!item.reported&&this.now()-item.at>=this.gapMs){item.reported=true;this.emit(JSON.stringify({schema:1,component:'contact_inbound',at:new Date(this.now()).toISOString(),instance_id:this.instanceId,stage:'bootstrap_without_message',jid_hash:jid}));}if(this.now()-item.at>15*60*1000)this.bootstrap.delete(jid);}
 for(const item of this.pending.values()){
  if(!item.reported&&this.now()-item.at>=this.gapMs){item.reported=true;this.emit(JSON.stringify({schema:1,component:'contact_inbound',at:new Date(this.now()).toISOString(),instance_id:this.instanceId,stage:'unpersisted_gap',last_stage:item.stage,...item.meta}));}
  if(this.now()-item.at>15*60*1000)this.pending.delete(item.meta.message_id);
 }this.emit(JSON.stringify({schema:1,component:'contact_inbound',at:new Date(this.now()).toISOString(),instance_id:this.instanceId,stage:'heartbeat',pending:this.pending.size,counts:{...this.counts}}));}catch{}}
 bind(socket){if(!this.enabled)return;try{this.record('runtime_versions',{}, {version:runtimeVersions()});
  const raw=node=>this.stanza(node),upsert=p=>this.upsert(p),updates=p=>this.updates(p),history=p=>{for(const m of p?.messages||[])this.record('history_received',m,{has_message:!!m.message});};
  socket.ws.on('CB:message',raw);socket.ws.on('CB:notification',raw);socket.ev.on('messages.upsert',upsert);socket.ev.on('messages.update',updates);socket.ev.on('messaging-history.set',history);
  const recovery=new GuardianRecovery({enabled:process.env.CONTACT_GUARDIAN_RECOVERY==='1'&&typeof socket.requestPlaceholderResend==='function'&&typeof this.checkOriginal==='function',exists:key=>this.checkOriginal(key),request:key=>socket.requestPlaceholderResend(key)});
  this.recovery=recovery;
  const timer=setInterval(()=>{this.sweep();recovery.tick().catch(()=>{});},30000);timer.unref?.();
  const cleanup=()=>{recovery.enabled=false;if(this.recovery===recovery)this.recovery=undefined;clearInterval(timer);socket.ws.off?.('CB:message',raw);socket.ws.off?.('CB:notification',raw);socket.ev.off?.('messages.upsert',upsert);socket.ev.off?.('messages.update',updates);socket.ev.off?.('messaging-history.set',history);socket.ev.off?.('connection.update',connection);};
  const connection=update=>{if(update.connection==='close')cleanup();};socket.ev.on('connection.update',connection);return cleanup;
 }catch{}}
}
module.exports={InboundDiagnostics,classify};
