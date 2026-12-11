'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {UnavailableResend,bindUnavailableResend}=require('../contact-unavailable-resend.cjs');
const NOW=1796948999000;
const ad=(attrs={},content=[{tag:'unavailable',attrs:{}}])=>({tag:'message',attrs:{id:'AC0001',from:'26414334095531@lid',t:String(NOW/1000-5),type:'text',...attrs},content});
function setup(opts={}){const asked=[],records=[];const r=new UnavailableResend({now:()=>NOW,request:async k=>{asked.push(k);return 'req';},record:(s,k,e)=>records.push({s,k,e}),...opts});return {r,asked,records};}
const flush=()=>new Promise(r=>setImmediate(r));

test('ad lead without content asks the phone once and records it',async()=>{const {r,asked,records}=setup();
 assert.deepEqual(r.handle(ad()),{remoteJid:'26414334095531@lid',fromMe:false,id:'AC0001'});r.handle(ad());await flush();
 assert.equal(asked.length,1);assert.equal(records[0].s,'placeholder_requested');assert.equal(records[0].e.outcome,'unavailable');});
test('phone jid with device suffix is normalized',()=>{const {r}=setup();assert.equal(r.handle(ad({from:'5518991871446:3@s.whatsapp.net'})).remoteJid,'5518991871446@s.whatsapp.net');});
test('normal encrypted messages are left to Baileys',()=>{const {r,asked}=setup();
 assert.equal(r.handle(ad({}, [{tag:'enc',attrs:{type:'pkmsg'},content:Buffer.from('x')}])),undefined);
 assert.equal(r.handle(ad({}, [])),undefined);assert.equal(asked.length,0);});
test('groups, own devices, excluded types and old messages are ignored',()=>{const {r,records}=setup();
 assert.equal(r.handle(ad({from:'120363@g.us',participant:'1@lid'})),undefined);
 assert.equal(r.handle(ad({id:'B',recipient:'1@lid'})),undefined);
 assert.equal(r.handle(ad({from:'status@broadcast'})),undefined);
 assert.equal(r.handle(ad({id:'C'},[{tag:'unavailable',attrs:{type:'view_once'}}])),undefined);
 assert.equal(r.handle(ad({id:'D'},[{tag:'unavailable',attrs:{type:'hosted_unavailable_fanout'}}])),undefined);
 assert.equal(r.handle(ad({id:'E',t:String(NOW/1000-15*86400)})),undefined);
 assert.deepEqual(records.map(x=>[x.s,x.e.outcome]),[['placeholder_skipped','view_once'],['placeholder_skipped','hosted_unavailable_fanout']]);});
test('rate limit and failures never throw',async()=>{const {r,records}=setup({maxPerMinute:2,request:async()=>{throw Error('offline');}});
 r.handle(ad({id:'1'}));r.handle(ad({id:'2'}));assert.equal(r.handle(ad({id:'3'})),undefined);await flush();
 assert.ok(records.every(x=>x.e.outcome==='request_failed'));assert.equal(r.handle(null),undefined);});
test('disabled does nothing; bind listens to raw messages and stops on close',async()=>{
 assert.equal(setup({enabled:false}).r.handle(ad()),undefined);
 const ws=new EventEmitter(),ev=new EventEmitter(),asked=[];const socket={ws,ev,requestPlaceholderResend:async k=>{asked.push(k);}};
 assert.ok(bindUnavailableResend(socket,{enabled:true}));ws.emit('CB:message',ad());await flush();assert.equal(asked.length,1);
 ev.emit('connection.update',{connection:'close'});ws.emit('CB:message',ad({id:'Z'}));await flush();assert.equal(asked.length,1);
 assert.equal(bindUnavailableResend({ws,ev},{enabled:true}),undefined);});
