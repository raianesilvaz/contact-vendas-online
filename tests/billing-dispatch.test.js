import {test} from 'node:test';
import assert from 'node:assert/strict';
import {billingMessage,billingDispatch} from '../worker/billing-dispatch.js';
const env={SUPABASE_URL:'https://loemekgsmzijuccekfei.supabase.co',SUPABASE_PUBLISHABLE_KEY:'public-test',EVOLUTION_API_KEY:'server-test'};
const job={ok:true,instance:'Billing 1',jid:'5511999990000@s.whatsapp.net',kind:'reminder',customer_name:'Cliente Teste',contract:'123',invoice:2,due_date:'2026-12-07',amount:99.9,agent:{}};
const request=()=>new Request('https://contact.test/api/agents/billing/dispatch',{method:'POST',body:JSON.stringify({token:'a'.repeat(64)})});
const res=x=>Response.json(x);
test('opening uses configured template and verified financial values without AI generation',()=>{
 const text=billingMessage({...job,agent:{billingReminder:'Olá [NOME], fatura [FATURA] do contrato [CONTRATO]: [VALOR], vence [VENCIMENTO].'}});
 assert.match(text,/Cliente Teste/);assert.match(text,/fatura 2 do contrato 123/);assert.match(text,/07\/12\/2026/);assert.match(text,/99,90/);
 assert.throws(()=>billingMessage({...job,amount:0}),/financial/);
 assert.throws(()=>billingMessage({...job,agent:{billingReminder:'[UNKNOWN]'}}),/unknown/);
});
test('checks live connection and final database permission before exactly one send',async()=>{
 const calls=[];const fake=async(url,options)=>{calls.push([url,options]);
 if(url.endsWith('/contact_billing_job')){const b=JSON.parse(options.body);return res(b.p_operation==='start'?job:{ok:true})}
 if(url.includes('/fetchInstances'))return res([{name:job.instance,connectionStatus:'open'}]);
 if(url.includes('/sendText/'))return res({key:{id:'TEST_RECEIPT',fromMe:true}});
 throw Error('Unexpected endpoint');};
 assert.equal((await billingDispatch(request(),env,fake)).status,200);
 assert.equal(calls.filter(([u])=>u.includes('/sendText/')).length,1);
 assert.deepEqual(calls.filter(([u])=>u.endsWith('/contact_billing_job')).map(([,o])=>JSON.parse(o.body).p_operation),['start','prepare','sent']);
 assert.equal(calls.some(([u])=>u.includes('openai')),false);
});
test('payment/handoff detected at final prepare cancels without sending',async()=>{
 const calls=[];const fake=async(url,o)=>{calls.push(url);if(url.includes('fetchInstances'))return res([{name:job.instance,connectionStatus:'open'}]);const op=JSON.parse(o.body).p_operation;return res(op==='start'?job:{ok:false})};
 const r=await billingDispatch(request(),env,fake);assert.equal((await r.json()).cancelled,true);assert.equal(calls.some(u=>u.includes('sendText')),false);
});
test('disconnected number never sends, and failure is recorded',async()=>{
 const ops=[];const fake=async(url,o)=>{if(url.includes('fetchInstances'))return res([{name:job.instance,connectionStatus:'close'}]);const op=JSON.parse(o.body).p_operation;ops.push(op);return res(op==='start'?job:{ok:true})};
 assert.equal((await billingDispatch(request(),env,fake)).status,502);assert.deepEqual(ops,['start','fail']);
});
test('ambiguous send is recorded once with no automatic resend',async()=>{
 let sends=0;const ops=[];const fake=async(url,o)=>{if(url.includes('fetchInstances'))return res([{name:job.instance,connectionStatus:'open'}]);if(url.includes('sendText')){sends++;throw Error('timeout')};const op=JSON.parse(o.body).p_operation;ops.push(op);return res(op==='start'?job:{ok:true})};
 const r=await billingDispatch(request(),env,fake);assert.equal((await r.json()).error,'send_requires_review');assert.equal(sends,1);assert.deepEqual(ops,['start','prepare','fail']);
});
test('lost receipt persistence retries only receipt, not WhatsApp send',async()=>{
 let sends=0,receipts=0;const fake=async(url,o)=>{if(url.includes('fetchInstances'))return res([{name:job.instance,connectionStatus:'open'}]);if(url.includes('sendText')){sends++;return res({key:{id:'receipt',fromMe:true}})}const op=JSON.parse(o.body).p_operation;if(op==='sent'&&++receipts===1)throw Error('database timeout');return res(op==='start'?job:{ok:true})};
 await billingDispatch(request(),env,fake);assert.equal(sends,1);assert.equal(receipts,2);
});
test('invalid capability and repeated/expired jobs cannot reach WhatsApp',async()=>{
 assert.equal((await billingDispatch(new Request('https://test',{method:'POST',body:'{"token":"x"}'}),env,()=>{throw Error('must not call')})).status,400);
 let calls=0;const response=await billingDispatch(request(),env,async()=>{calls++;return res({ok:false})});assert.equal(calls,1);assert.equal((await response.json()).skipped,true);
});
test('address is masked (no CEP, no house number) and the line disappears when missing',async()=>{
 const {maskAddress}=await import('../worker/billing-dispatch.js');
 assert.equal(maskAddress('Rua Quaresma Delgado, 4, Jardim Rodolfo Pirani, São Paulo; 08310490'),'Rua Quaresma Delgado, ••, Jardim Rodolfo Pirani, São Paulo');
 assert.equal(maskAddress('16015-000 - Rua das Flores, 123 - Centro - Araçatuba/SP'),'Rua das Flores, •• - Centro - Araçatuba/SP');
 assert.equal(maskAddress('  '),'');assert.equal(maskAddress('08310-490'),'');
 const t='Olá [NOME]\n📍 Endereço: [ENDERECO]\nValor [VALOR]';
 assert.match(billingMessage({...job,address:'Rua A, 10 - Centro - X/SP',agent:{billingReminder:t}}),/📍 Endereço: Rua A, •• - Centro - X\/SP\n/);
 assert.doesNotMatch(billingMessage({...job,agent:{billingReminder:t}}),/Endereço/);
});
test('connectionState open is enough; list is not fetched',async()=>{
 const urls=[];const fake=async(url,o)=>{urls.push(url);if(url.includes('/connectionState/'))return res({instance:{instanceName:job.instance,state:'open'}});if(url.includes('sendText'))return res({key:{id:'r',fromMe:true}});const op=JSON.parse(o.body).p_operation;return res(op==='start'?job:{ok:true})};
 assert.equal((await billingDispatch(request(),env,fake)).status,200);assert.equal(urls.some(u=>u.includes('fetchInstances')),false);
});
test('pre-send failure returns and records the real reason',async()=>{
 const fails=[];const fake=async(url,o)=>{if(url.includes('/connectionState/'))return res({instance:{state:'close'}});if(url.includes('fetchInstances'))return new Response('err',{status:500});const b=JSON.parse(o.body);if(b.p_operation==='fail')fails.push(b.p_data);return res(b.p_operation==='start'?job:{ok:true})};
 const r=await billingDispatch(request(),env,fake);const body=await r.json();
 assert.equal(body.error,'pre_send_failed');assert.equal(body.reason,'connection_check_failed');assert.deepEqual(fails,[{reason:'connection_check_failed'}]);
 const r2=await billingDispatch(request(),env,async(url,o)=>{if(url.includes('/connectionState/'))return res({instance:{state:'close'}});if(url.includes('fetchInstances'))return res([{name:job.instance,connectionStatus:'close'}]);const op=JSON.parse(o.body).p_operation;return res(op==='start'?job:{ok:true})});
 assert.equal((await r2.json()).reason,'number_disconnected');
});

test('Desktop usa mensagem própria, nunca a da Claro',()=>{
 const base={kind:'reminder',due_date:'2026-12-09',amount:99.9,customer_name:'Ana',agent:{billingReminder:'CLARO [NOME]'}};
 assert.equal(billingMessage(base),'CLARO Ana');
 assert.match(billingMessage({...base,operator:'desktop'}),/internet Desktop/);
 assert.equal(billingMessage({...base,operator:'Desktop',agent:{billingReminder:'CLARO',billingDesktopReminder:'DESK [NOME]'}}),'DESK Ana');
});
