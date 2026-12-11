'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {LidPhone,collectPairs,FILL_SQL,MISSING_SQL}=require('../contact-lid-phone.cjs');
const NOW=1796948999000;
function setup(opts={}){const calls={select:[],execute:[],store:[],resolve:[]};
 const f=new LidPhone({instanceId:'inst-1',now:()=>NOW,
  select:async(sql,...a)=>{calls.select.push({sql,a});return opts.rows||[];},
  execute:async(sql,...a)=>{calls.execute.push({sql,a});return opts.updated??3;},
  resolve:async lid=>{calls.resolve.push(lid);return (opts.map||{})[lid]||null;},
  store:async p=>{calls.store.push(p);},...opts.extra});
 return {f,calls};}

test('history contacts and phoneNumberToLidMappings become LID→phone pairs',()=>{
 const pairs=collectPairs([
  {id:'26414334095531@lid',name:'Ana',phoneNumber:'5514999990000@s.whatsapp.net'},
  {id:'5910026027186@lid',lid:'5910026027186@lid',phoneNumber:'5511988887777:0@s.whatsapp.net'},
  {id:'5518999990000@s.whatsapp.net',lid:'133251410726960@lid'},
  {id:'247738612617229@lid'},{id:'120363@g.us',phoneNumber:'5511@s.whatsapp.net'},null]);
 assert.deepEqual(Object.fromEntries(pairs),{
  '26414334095531@lid':'5514999990000@s.whatsapp.net',
  '5910026027186@lid':'5511988887777@s.whatsapp.net',
  '133251410726960@lid':'5518999990000@s.whatsapp.net'});});

test('apply only adds remoteJidAlt where it is missing, for this number',async()=>{const {f,calls}=setup();
 const n=await f.apply(new Map([['26414334095531@lid','5514999990000@s.whatsapp.net'],['bad','x']]));
 assert.equal(n,3);assert.equal(calls.execute.length,1);
 assert.equal(calls.execute[0].sql,FILL_SQL);assert.match(FILL_SQL,/remoteJidAlt'\) is null|remoteJidAlt' is null/);
 assert.deepEqual(calls.execute[0].a,['inst-1',JSON.stringify({'26414334095531@lid':'5514999990000@s.whatsapp.net'})]);
 assert.deepEqual(calls.store[0],[{lid:'26414334095531@lid',pn:'5514999990000@s.whatsapp.net'}]);});

test('nothing to apply means no database write',async()=>{const {f,calls}=setup();
 assert.equal(await f.apply(new Map()),0);assert.equal(await f.apply(new Map([['1@lid','não é telefone']])),0);
 assert.equal(calls.execute.length,0);});

test('scan asks Baileys only for conversations still without phone, once a minute',async()=>{
 const {f,calls}=setup({rows:[{jid:'26414334095531@lid'},{jid:'247738612617229@lid'}],map:{'26414334095531@lid':'5514999990000:0@s.whatsapp.net'}});
 await f.scan();
 assert.equal(calls.select[0].sql,MISSING_SQL);assert.deepEqual(calls.select[0].a,['inst-1',Math.floor(NOW/1000)-30*86400]);
 assert.deepEqual(calls.resolve,['26414334095531@lid','247738612617229@lid']);
 assert.deepEqual(JSON.parse(calls.execute[0].a[1]),{'26414334095531@lid':'5514999990000@s.whatsapp.net'});
 assert.equal(await f.scan(),0);assert.equal(calls.select.length,1);
 await f.scan({force:true});assert.equal(calls.select.length,2);});

test('a failing lookup does not stop the others',async()=>{
 const {f,calls}=setup({rows:[{jid:'1@lid'},{jid:'2@lid'}],extra:{resolve:async lid=>{if(lid==='1@lid')throw Error('x');return '5511999990000@s.whatsapp.net';}}});
 await f.scan();assert.deepEqual(JSON.parse(calls.execute[0].a[1]),{'2@lid':'5511999990000@s.whatsapp.net'});});

test('live message fixes the older rows of its conversation once',async()=>{const {f,calls}=setup();
 await f.applyLive('26414334095531@lid','5514999990000@s.whatsapp.net');
 await f.applyLive('26414334095531@lid','5514999990000@s.whatsapp.net');
 assert.equal(calls.execute.length,1);});

test('lid-mapping.update from Baileys fills the conversation',async()=>{const {f,calls}=setup();
 await f.applyMappingUpdate({lid:'76798461247612@lid',pn:'5516999990000@s.whatsapp.net'});
 await f.applyMappingUpdate([{lid:'1@lid',pn:'x'},{lid:'2:3@lid',phoneNumber:'5511988887777:1@s.whatsapp.net'}]);
 assert.deepEqual(JSON.parse(calls.execute[0].a[1]),{'76798461247612@lid':'5516999990000@s.whatsapp.net'});
 assert.deepEqual(JSON.parse(calls.execute[1].a[1]),{'2@lid':'5511988887777@s.whatsapp.net'});});
