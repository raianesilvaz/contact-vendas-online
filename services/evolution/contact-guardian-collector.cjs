'use strict';
// Monitor only: inserts minimized telemetry into a private schema. No business writes.
const {randomUUID}=require('node:crypto');
const PROCESS_ID=randomUUID(),collectors=new WeakMap();
const STAGES=new Set(['runtime_versions','transport_received','privacy_bootstrap','upsert_received','handler_entered','decrypt_error','filtered','duplicate','persisted','persistence_error','persistence_disabled','history_received','message_update','original_absent','original_check_error','unpersisted_gap','bootstrap_without_message','heartbeat','diagnostic_capacity','placeholder_requested','placeholder_skipped']);
const INSERT=`INSERT INTO contact_guardian.events(event_id,instance_id,process_id,observed_at,stage,message_id,jid_kind,from_me,metadata) SELECT (v->>'event_id')::uuid,v->>'instance_id',v->>'process_id',(v->>'at')::timestamptz,v->>'stage',v->>'message_id',v->>'jid_kind',(v->>'from_me')::boolean,v->'metadata' FROM jsonb_array_elements($1::jsonb) v ON CONFLICT DO NOTHING`;
class GuardianCollector{
 constructor({write,maxQueue=2000,emit=line=>console.info(line)}={}){this.write=write;this.maxQueue=maxQueue;this.emit=emit;this.queue=[];this.busy=false;this.dropped=0;}
 capture(line){try{const e=typeof line==='string'?JSON.parse(line):line;if(!STAGES.has(e?.stage)||!e.instance_id||!e.at)return;const metadata={};for(const k of ['outcome','error_code','has_message','version','receipt_status','pending','counts','last_stage'])if(e[k]!==undefined)metadata[k]=e[k];if(this.queue.length>=this.maxQueue){this.dropped++;return;}this.queue.push({event_id:randomUUID(),process_id:PROCESS_ID,instance_id:e.instance_id,at:e.at,stage:e.stage,message_id:e.message_id,jid_kind:e.jid_kind,from_me:e.from_me,metadata});}catch{}}
 async flush(){if(this.busy||!this.queue.length)return;this.busy=true;const batch=this.queue.splice(0,200);try{await this.write(INSERT,JSON.stringify(batch));if(this.dropped){this.emit(JSON.stringify({component:'contact_guardian',stage:'collector_dropped',count:this.dropped}));this.dropped=0;}}catch{this.queue=batch.concat(this.queue).slice(0,this.maxQueue);try{this.emit(JSON.stringify({component:'contact_guardian',stage:'collector_unavailable'}));}catch{}}finally{this.busy=false;}}
}
function getGuardianCollector(prisma){if(!collectors.has(prisma)){const c=new GuardianCollector({write:(sql,body)=>prisma.$executeRawUnsafe(sql,body)});const timer=setInterval(()=>void c.flush(),30000);timer.unref?.();collectors.set(prisma,c);}return collectors.get(prisma);}
module.exports={GuardianCollector,getGuardianCollector};
