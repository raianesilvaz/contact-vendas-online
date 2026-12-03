import test from 'node:test';
import assert from 'node:assert/strict';
import { attendanceAi, generateAttendanceReply, handoffMessage } from '../worker/attendance-ai.js';

const env = {SUPABASE_URL:'https://loemekgsmzijuccekfei.supabase.co',SUPABASE_PUBLISHABLE_KEY:'publishable-test',
 OPENAI_API_KEY:'openai-test',EVOLUTION_API_KEY:'evolution-test'};
const token='a'.repeat(64);
const job={ok:true,instance:'test number',jid:'5511999999999@s.whatsapp.net',
 agent:{name:'Vendas',model:'configured-model',category:'Vendas',prompt:'Peça o CEP.',tools:[],tokens:'600'},
 messages:[{direction:'in',body:'Oi'}]};
const answer={action:'reply',message:'Oi! Qual é seu CEP?',summary:''};
const modelResponse=value=>Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(value)}]}]});
const request=()=>new Request('https://contact.test/api/agents/attendance/reply',{method:'POST',body:JSON.stringify({token})});
function fixture({start=job,prepare={ok:true},model=answer,sendFailure=false,receiptFailure=false}={}){
 const calls=[];
 const fetch=async(url,options)=>{
  const body=options?.body?JSON.parse(options.body):null;
  calls.push({url,body});
  if(url.includes('/rpc/')){
   if(body.p_operation==='start')return Response.json(start);
   if(body.p_operation==='prepare')return Response.json(prepare);
   if(body.p_operation==='sent'&&receiptFailure)throw Error('database timeout');
   return Response.json({ok:true});
  }
  if(url.includes('openai.com'))return modelResponse(model);
  if(url.includes('/message/sendText/')){
   if(sendFailure)throw Error('network timeout');
   return Response.json({key:{id:'WA-test-receipt',fromMe:true}});
  }
  throw Error('Unexpected URL');
 };
 return {fetch,calls};
}
test('received message generates one response and persists WhatsApp acceptance',async()=>{
 const f=fixture();assert.equal((await attendanceAi(request(),env,f.fetch)).status,200);
 const ai=f.calls.find(c=>c.url.includes('openai.com'));
 assert.equal(ai.body.model,'configured-model');assert.equal(ai.body.store,false);
 assert.deepEqual(ai.body.input,[{role:'user',content:'Oi'}]);
 const sent=f.calls.filter(c=>c.url.includes('/message/sendText/'));
 assert.equal(sent.length,1);assert.equal(sent[0].body.number,job.jid);assert.equal(sent[0].body.text,answer.message);
 assert.ok(sent[0].url.endsWith('/test%20number'));
 assert.deepEqual(f.calls.at(-1).body.p_data,{messageId:'WA-test-receipt'});
});
test('replayed or invalid job cannot call OpenAI or send',async()=>{
 const f=fixture({start:{ok:false}});await attendanceAi(request(),env,f.fetch);assert.equal(f.calls.length,1);
 const bad=new Request('https://contact.test',{method:'POST',body:JSON.stringify({token:'invalid'})});
 assert.equal((await attendanceAi(bad,env,f.fetch)).status,400);assert.equal(f.calls.length,1);
});
test('human takeover or new message during generation cancels the send',async()=>{
 const f=fixture({prepare:{ok:false}});await attendanceAi(request(),env,f.fetch);
 assert.equal(f.calls.some(c=>c.url.includes('/sendText/')),false);
});
test('transfer stores internal summary separately from customer message',async()=>{
 const f=fixture({model:{action:'transfer',message:'Vou passar para a equipe.',summary:'Resumo privado do cliente'}});
 await attendanceAi(request(),env,f.fetch);
 assert.equal(f.calls.find(c=>c.body?.p_operation==='prepare').body.p_data.summary,'Resumo privado do cliente');
 assert.ok(f.calls.find(c=>c.url.includes('/sendText/')).body.text.includes('Vou encaminhar seu atendimento'));
 assert.ok(!f.calls.find(c=>c.url.includes('/sendText/')).body.text.includes('Resumo privado'));
});
test('uncertain send is recorded without retrying the WhatsApp request',async()=>{
 const f=fixture({sendFailure:true});assert.equal((await attendanceAi(request(),env,f.fetch)).status,503);
 assert.equal(f.calls.filter(c=>c.url.includes('/sendText/')).length,1);
 assert.equal(f.calls.at(-1).body.p_data.code,'send_uncertain');
});
test('lost database receipt preserves known WhatsApp ID for reconciliation',async()=>{
 const f=fixture({receiptFailure:true});await attendanceAi(request(),env,f.fetch);
 assert.deepEqual(f.calls.at(-1).body.p_data,{code:'receipt_pending',messageId:'WA-test-receipt'});
});
test('incomplete model output never sends partial response',async()=>{
 const f=fixture();const fetch=async(url,opts)=>url.includes('openai.com')?Response.json({status:'incomplete',output:[]}):f.fetch(url,opts);
 await attendanceAi(request(),env,fetch);assert.equal(f.calls.some(c=>c.url.includes('/sendText/')),false);
 assert.equal(f.calls.at(-1).body.p_data.code,'generation_failed');
});
test('CPF tool uses backend validation and feeds actual result to model',async()=>{
 let round=0;const inputs=[];
 const fetch=async(url,options)=>{
  const body=JSON.parse(options.body);inputs.push(body);
  if(round++===0)return Response.json({status:'completed',output:[{type:'function_call',name:'validar_cpf',call_id:'cpf-1',arguments:JSON.stringify({cpf:'11111111111'})}]});
  return modelResponse({action:'reply',message:'Confira o CPF, por favor.',summary:''});
 };
 await generateAttendanceReply({...job,agent:{...job.agent,tools:['Validar CPF']}},env,fetch);
 const output=inputs[1].input.find(x=>x.type==='function_call_output');assert.equal(JSON.parse(output.output).valid,false);
});
test('CEP tool cannot turn address lookup into a coverage confirmation',async()=>{
 let round=0;let toolResult;
 const fetch=async(url,options)=>{
  if(url.includes('viacep'))return Response.json({localidade:'Birigui',uf:'SP',logradouro:'Rua de teste',bairro:'Centro'});
  if(round++===0)return Response.json({status:'completed',output:[{type:'function_call',name:'consultar_cep',call_id:'cep-1',arguments:JSON.stringify({cep:'16200-001'})}]});
  toolResult=JSON.parse(JSON.parse(options.body).input.find(x=>x.type==='function_call_output').output);
  return modelResponse(answer);
 };
 await generateAttendanceReply({...job,agent:{...job.agent,tools:['Consultar CEP']}},env,fetch);
 assert.equal(toolResult.city,'Birigui');assert.equal(toolResult.confirmsCoverage,false);
});
test('transfer function returns customer message and internal summary',async()=>{
 const fetch=async()=>Response.json({status:'completed',output:[{type:'function_call',name:'transfer_to_human',call_id:'transfer-1',arguments:JSON.stringify({reason:'pedido_para_analise_de_credito',summary:'Dados recebidos.',message:'Cliente enviou todos os dados para análise de crédito.',details:{name:'Cliente de teste',cpf:'52998224725',birth:'01/01/1990',mother:'Nome de teste',email:'teste@example.com',phone:'11999999999',phone2:'11888888888',cep:'01001000',city:'Cidade de teste',address:'',number:'1',district:'',state:'',plan:'Plano de teste',due:'10',autoDebit:'Não'}})}]});
 const result=await generateAttendanceReply(job,env,fetch);assert.equal(result.action,'transfer');assert.equal(result.summary,'Dados recebidos.');assert.ok(result.message.includes('Vou encaminhar seu pedido'));assert.ok(!result.message.includes('Cliente enviou'));
});
test('server credentials are trimmed before making authenticated requests',async()=>{
 const f=fixture();
 const fetch=async(url,options)=>{
  assert.equal(options.redirect,'manual');
  for(const value of Object.values(options.headers))assert.equal(value,value.trim());
  return f.fetch(url,options);
 };
 const whitespace={...env,SUPABASE_PUBLISHABLE_KEY:' publishable-test\n',OPENAI_API_KEY:' openai-test\n',EVOLUTION_API_KEY:' evolution-test\n'};
 assert.equal((await attendanceAi(request(),whitespace,fetch)).status,200);
});

test('order handoff addresses customer and gives tomorrow opening after hours',()=>{
 const message=handoffMessage({},'pedido_para_analise_de_credito',new Date('2026-12-03T01:30:00Z'));
 assert.ok(message.includes('Vou encaminhar seu pedido'));
 assert.ok(message.includes('amanhã às 9h'));
 assert.ok(!message.includes('Cliente enviou'));
});
test('after midnight handoff correctly says today at nine in Brasilia',()=>{
 const message=handoffMessage({},'pedido_para_analise_de_credito',new Date('2026-12-03T03:05:00Z'));
 assert.ok(message.includes('hoje às 9h'));assert.ok(!message.includes('amanhã'));
});
test('human schedule stays independent from 24-hour AI operation',()=>{
 const message=handoffMessage({start:'00:00',end:'00:00'},'',new Date('2026-12-03T01:00:00Z'));
 assert.ok(message.includes('fora do expediente'));
});
test('during office hours and at opening handoff has no after-hours promise',()=>{
 for(const instant of ['2026-12-03T12:00:00Z','2026-12-03T16:00:00Z'])assert.ok(!handoffMessage({},'',new Date(instant)).includes('fora do expediente'));
 assert.ok(handoffMessage({},'',new Date('2026-12-03T20:00:00Z')).includes('amanhã às 9h'));
});
test('configured human hours and custom order message are respected',()=>{
 const message=handoffMessage({humanStart:'08:30',humanEnd:'18:00',orderHandoffMessage:'Pedido recebido!'},'pedido_para_analise_de_credito',new Date('2026-12-03T10:00:00Z'));
 assert.ok(message.startsWith('Pedido recebido!'));assert.ok(message.includes('hoje às 8h30'));
});
test('follow-up classification suppresses a declined or neutral conversation before sending',async()=>{
 const f=fixture({start:{...job,followup:true,followupAttempt:1},model:{action:'complete',message:'DECLINED',summary:'Cliente recusou.'}});
 await attendanceAi(request(),env,f.fetch);
 assert.equal(f.calls.some(c=>c.url.includes('/sendText/')),false);
 assert.equal(f.calls.at(-1).body.p_operation,'suppress');
});
test('interested follow-up uses pending conversation context and attempt number',async()=>{
 const f=fixture({start:{...job,followup:true,followupAttempt:2},model:answer});
 await attendanceAi(request(),env,f.fetch);
 const calls=f.calls.filter(c=>c.url.includes('openai.com'));
 assert.equal(calls.length,2);assert.ok(calls[1].body.instructions.includes('tentativa 2'));
 assert.equal(f.calls.filter(c=>c.url.includes('/sendText/')).length,1);
});
test('records provider usage without sending customer content to the ledger',async()=>{
 const f=fixture();let measured;
 const fetch=async(url,options)=>{
  if(url.includes('openai.com'))return Response.json({id:'resp-usage',model:'gpt-6-luna',status:'completed',usage:{input_tokens:1000,output_tokens:100,input_tokens_details:{cached_tokens:200}},output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(answer)}]}]});
  if(url.includes('/rpc/contact_ai_record_usage')){measured=JSON.parse(options.body);return Response.json(true);}
  return f.fetch(url,options);
 };
 assert.equal((await attendanceAi(request(),env,fetch)).status,200);
 assert.equal(measured.p_token,token);assert.equal(measured.p_usage.cost_usd,0.000132);
 assert.equal(JSON.stringify(measured).includes('CEP'),false);
});
