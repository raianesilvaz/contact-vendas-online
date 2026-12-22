import {test} from 'node:test';
import assert from 'node:assert/strict';
import {postSaleMessage,postSaleDispatch} from '../worker/post-sale-dispatch.js';
const env={SUPABASE_URL:'https://loemekgsmzijuccekfei.supabase.co',SUPABASE_PUBLISHABLE_KEY:'public-test',EVOLUTION_API_KEY:'server-test'};
const job={ok:true,instance:'Pos Venda 1',jid:'5511999990000@s.whatsapp.net',kind:'contract',customer_name:'Cliente Teste Silva',contract:'ABC123',operator:'Claro',plan:'500 Mega',install_date:'2026-12-20',install_start:'08:00:00',install_end:'12:00:00',agent:{}};
const request=()=>new Request('https://contact.test/api/agents/post-sale/dispatch',{method:'POST',body:JSON.stringify({token:'a'.repeat(64)})});
const res=x=>Response.json(x);

test('contract message fills sale data with default template',()=>{
 const text=postSaleMessage(job);
 assert.match(text,/Olá, Cliente Teste Silva!/);assert.match(text,/ABC123/);assert.match(text,/20\/12\/2026/);assert.match(text,/08:00 às 12:00/);assert.match(text,/Claro/);
});
test('[NOME] uses the full customer name in the three messages',()=>{
 for(const kind of ['contract','install_reminder','welcome'])assert.match(postSaleMessage({...job,kind,customer_name:' Cliente  Teste Silva '}),/, Cliente Teste Silva!/);
 assert.match(postSaleMessage({...job,customer_name:''}),/Olá, cliente!/);
});
test('custom templates per kind, single start time and unknown variable',()=>{
 assert.equal(postSaleMessage({...job,kind:'install_reminder',install_end:null,agent:{postSaleReminder:'[NOME_COMPLETO] às [HORARIO]'}}),'Cliente Teste Silva às 08:00');
 assert.match(postSaleMessage({...job,kind:'welcome',install_date:null,install_start:null,agent:{sign:true,name:'Pós-venda'}}),/^\*Pós-venda\*\nSeja bem-vindo/);
 assert.throws(()=>postSaleMessage({...job,agent:{postSaleContract:'[VALOR]'}}),/unknown_post_sale_variable/);
 assert.throws(()=>postSaleMessage({...job,install_date:null}),/invalid_sale_context/);
 assert.throws(()=>postSaleMessage({...job,kind:'other'}),/invalid_sale_context/);
});
test('sends exactly once after start, prepare and receipt',async()=>{
 const calls=[];const fake=async(url,options)=>{calls.push([url,options]);
 if(url.endsWith('/contact_post_sale_job')){const b=JSON.parse(options.body);return res(b.p_operation==='start'?job:{ok:true})}
 if(url.includes('/fetchInstances'))return res([{name:job.instance,connectionStatus:'open'}]);
 if(url.includes('/sendText/'))return res({key:{id:'TEST_RECEIPT',fromMe:true}});
 throw Error('Unexpected endpoint');};
 assert.equal((await postSaleDispatch(request(),env,fake)).status,200);
 assert.equal(calls.filter(([u])=>u.includes('/sendText/')).length,1);
 assert.deepEqual(calls.filter(([u])=>u.endsWith('/contact_post_sale_job')).map(([,o])=>JSON.parse(o.body).p_operation),['start','prepare','sent']);
});
test('sale changed at prepare cancels without sending',async()=>{
 const calls=[];const fake=async(url,o)=>{calls.push(url);if(url.includes('fetchInstances'))return res([{name:job.instance,connectionStatus:'open'}]);if(!url.endsWith('_job'))throw Error('x');const op=JSON.parse(o.body).p_operation;return res(op==='start'?job:{ok:false})};
 const r=await postSaleDispatch(request(),env,fake);assert.equal((await r.json()).cancelled,true);assert.equal(calls.some(u=>u.includes('sendText')),false);
});
test('disconnected number records failure with reason and does not send',async()=>{
 const bodies=[];const fake=async(url,o)=>{if(url.includes('fetchInstances'))return res([{name:job.instance,connectionStatus:'close'}]);if(!url.endsWith('_job'))throw Error('x');const b=JSON.parse(o.body);bodies.push(b);return res(b.p_operation==='start'?job:{ok:true})};
 assert.equal((await postSaleDispatch(request(),env,fake)).status,502);
 assert.deepEqual(bodies.map(b=>b.p_operation),['start','fail']);assert.equal(bodies[1].p_data.reason,'number_disconnected');
});
test('ambiguous send is never retried by the worker',async()=>{
 let sends=0;const ops=[];const fake=async(url,o)=>{if(url.includes('fetchInstances'))return res([{name:job.instance,connectionStatus:'open'}]);if(url.includes('sendText')){sends++;throw Error('timeout')};if(!url.endsWith('_job'))throw Error('x');const op=JSON.parse(o.body).p_operation;ops.push(op);return res(op==='start'?job:{ok:true})};
 const r=await postSaleDispatch(request(),env,fake);assert.equal((await r.json()).error,'send_requires_review');assert.equal(sends,1);assert.deepEqual(ops,['start','prepare','fail']);
});
