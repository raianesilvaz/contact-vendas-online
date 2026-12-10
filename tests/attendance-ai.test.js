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
 const groundedJob={...job,messages:[{direction:'in',body:'Cliente de teste\n529.982.247-25\n01/01/1990\nNome de teste\nteste@example.com\n(11) 88888-8888'}]};
 const result=await generateAttendanceReply(groundedJob,env,fetch);assert.equal(result.action,'transfer');assert.ok(result.summary.includes('Nome completo: Cliente de teste'));assert.ok(result.message.includes('Vou encaminhar seu pedido'));assert.ok(!result.message.includes('Cliente enviou'));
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

const orderDetails={name:'Miguel Oliveira',cpf:'52998224725',birth:'15/08/1985',mother:'Ana Oliveira',email:'miguel@example.com',phone:'',phone2:'11987654321',cep:'16201193',city:'Birigui',address:'',number:'125',district:'',state:'SP',plan:'600 MEGAS',due:'05',autoDebit:'Não'};
const creditPrompt='ETAPA 5\n"✨Para fazer a sua análise de crédito vou precisar desses dados:✨\n\nNOME COMPLETO:\nData de nascimento:\nCPF:\nNome da mãe:\nEmail:\nSegundo número de contato:"';
const commercialMessages=[{direction:'in',body:'16201193\n125'},{direction:'out',body:'Qual vencimento?'},{direction:'in',body:'5'},{direction:'out',body:'Quer débito automático?'},{direction:'in',body:'n'}];
function orderModel(details=orderDetails){return {action:'complete',reason:'pedido_para_analise_de_credito',message:'Recebi seus dados!',summary:'Dados inventados e aprovação garantida',details};}
for(const mode of ['json','tool','wrong-reason'])test(`invented personal data cannot conclude the order through ${mode}`,async()=>{
 const value=orderModel();
 const fetch=async()=>mode==='json'?modelResponse(value):Response.json({status:'completed',output:[{type:'function_call',name:'transfer_to_human',call_id:'handoff',arguments:JSON.stringify({...value,reason:mode==='wrong-reason'?'atendimento_humano':value.reason})}]});
 const result=await generateAttendanceReply({...job,agent:{...job.agent,prompt:creditPrompt},messages:commercialMessages},env,fetch);
 assert.equal(result.action,'reply');assert.equal(result.summary,'');assert.ok(!result.details);
 assert.equal(result.message,'✨Para fazer a sua análise de crédito vou precisar desses dados:✨\n\nNOME COMPLETO:\nData de nascimento:\nCPF:\nNome da mãe:\nEmail:\nSegundo número de contato:');
 assert.ok(!result.message.includes('Miguel'));
});
test('assistant messages and examples cannot supply personal evidence',async()=>{
 const result=await generateAttendanceReply({...job,agent:{...job.agent,prompt:creditPrompt+JSON.stringify(orderDetails)},messages:[...commercialMessages,{direction:'out',body:Object.values(orderDetails).join('\n')}]},env,async()=>modelResponse(orderModel()));
 assert.equal(result.action,'reply');assert.ok(result.message.includes('CPF:'));assert.ok(result.message.includes('NOME COMPLETO:'));
});
test('already supplied personal fields are omitted from the missing-data form',async()=>{
 const result=await generateAttendanceReply({...job,agent:{...job.agent,prompt:creditPrompt},messages:[...commercialMessages,{direction:'in',body:'Meu nome é MIGUEL OLIVEIRA.\nCPF 529.982.247-25'}]},env,async()=>modelResponse(orderModel()));
 assert.equal(result.action,'reply');assert.ok(!result.message.includes('NOME COMPLETO:'));assert.ok(!result.message.includes('\nCPF:'));assert.ok(result.message.includes('Data de nascimento:'));
});
test('complete customer evidence allows handoff and rebuilds summary from checked fields',async()=>{
 const result=await generateAttendanceReply({...job,messages:[...commercialMessages,{direction:'in',body:'Miguel Oliveira\n15/08/1985\n529.982.247-25\nAna Oliveira\nmiguel@example.com\n+55 (11) 98765-4321'}]},env,async()=>modelResponse(orderModel()));
 assert.equal(result.action,'transfer');assert.equal(result.details.phone2,'11987654321');assert.ok(result.summary.includes('Nome completo: Miguel Oliveira'));assert.ok(!result.summary.includes('aprovação garantida'));
});
test('guard prevents model-generated order data from reaching persistence or WhatsApp handoff',async()=>{
 const f=fixture({start:{...job,messages:commercialMessages},model:orderModel()});
 assert.equal((await attendanceAi(request(),env,f.fetch)).status,200);
 const prepared=f.calls.find(c=>c.body?.p_operation==='prepare').body.p_data;
 assert.equal(prepared.action,'reply');assert.equal(prepared.summary,'');
 assert.ok(!JSON.stringify(prepared).includes('Miguel'));
 assert.ok(f.calls.find(c=>c.url.includes('/sendText/')).body.text.includes('CPF:'));
});

test('personal identifiers cannot be assembled from fragments or taken from larger numbers',async()=>{
 const {customerDetailsWithEvidence}=await import('../worker/customer-evidence.js');
 for(const messages of [
  [{direction:'in',body:'529982'},{direction:'in',body:'24725'}],
  [{direction:'in',body:'1234567890123452998224725'}],
  [{direction:'out',body:'529.982.247-25'}]
 ])assert.equal(customerDetailsWithEvidence({cpf:'52998224725'},messages).cpf,'');
});
test('names and email must match whole values and preserve formatting variations',async()=>{
 const {customerDetailsWithEvidence}=await import('../worker/customer-evidence.js');
 const safe=customerDetailsWithEvidence({name:'José Silva',mother:'Ana',email:'teste@example.com'},[{direction:'in',body:'JOSE SILVA\nMariana\nmeuteste@example.com'}]);
 assert.equal(safe.name,'José Silva');assert.equal(safe.mother,'');assert.equal(safe.email,'');
});

test('after the first form missing phone and city produce one natural reminder',async()=>{
 const result=await generateAttendanceReply({...job,agent:{...job.agent,prompt:creditPrompt},messages:[...commercialMessages,{direction:'out',body:creditPrompt},{direction:'in',body:'Miguel Oliveira\n15/08/1985\n529.982.247-25\nAna Oliveira\nmiguel@example.com'}]},env,async()=>modelResponse(orderModel({...orderDetails,city:''})));
 assert.equal(result.action,'reply');assert.ok(result.message.includes('segundo telefone'));assert.ok(result.message.includes('cidade'));
 assert.ok(!result.message.includes('análise de crédito'));assert.ok(!result.message.includes('\n'));assert.ok(!result.message.includes('CPF'));
});
test('single missing city gets a short question without another form',async()=>{
 const {missingFieldsMessage}=await import('../worker/missing-fields.js');
 assert.equal(missingFieldsMessage(['cidade'],{},[],{}),'Ops, ainda falta a sua cidade. Pode me mandar, por favor? 😊');
});
test('missing-data reminders vary the opening without changing pending fields',async()=>{
 const {missingFieldsMessage}=await import('../worker/missing-fields.js');
 const first=missingFieldsMessage(['segundo telefone'],{},[{direction:'out',body:creditPrompt}],{});
 const second=missingFieldsMessage(['segundo telefone'],{},[{direction:'out',body:creditPrompt},{direction:'out',body:first}],{});
 assert.notEqual(first,second);assert.ok(second.includes('segundo telefone'));assert.ok(!second.includes('CPF'));
});
test('an invalid CPF asks for correction instead of treating it as absent',async()=>{
 const {missingFieldsMessage}=await import('../worker/missing-fields.js');
 const message=missingFieldsMessage(['CPF válido'],{},[{direction:'out',body:creditPrompt}],{cpf:'11111111111'});
 assert.ok(message.includes('não passou na validação'));assert.ok(message.includes('conferir os números'));assert.ok(!message.includes('NOME COMPLETO'));assert.ok(!message.includes('11111111111'));
});
test('larger follow-up requests keep a readable list without the initial credit heading',async()=>{
 const {missingFieldsMessage}=await import('../worker/missing-fields.js');
 const message=missingFieldsMessage(['nome completo','CPF válido','e-mail'],{},[{direction:'out',body:creditPrompt}],{});
 assert.ok(message.includes('NOME COMPLETO:\nCPF:\nEmail:'));assert.ok(!message.includes('Para fazer a sua análise'));
});

test('billing replies keep the same agent instructions and layout for incoming and automatic-origin conversations',async()=>{
 const agent={category:'Cobrança',model:'configured-billing-model',tone:'Amigável',sign:true,name:'Financeiro',prompt:'📄 *DADOS DA FATURA*\n\n🗓️ Vencimento: [DD/MM/AAAA]\n💰 Valor: [Valor em reais]',billingLookup:{state:'verified',pending:[{contract:'TESTE-0001',amount:99.9,due_date:'2026-12-07'}]}};
 const requests=[];const fetch=async(url,options)=>{requests.push(JSON.parse(options.body));return modelResponse({action:'reply',message:'📄 *DADOS DA FATURA*\n\n🗓️ Vencimento: 07/12/2026\n💰 Valor: R$ 99,90',summary:''})};
 const incoming=await generateAttendanceReply({agent,messages:[{direction:'in',body:'Quero consultar minha fatura'}]},env,fetch);
 const automatic=await generateAttendanceReply({agent,origin:'billing_automatic',messages:[{direction:'out',body:'Sua fatura vence em 07/12/2026.'},{direction:'in',body:'Quero consultar minha fatura'}]},env,fetch);
 assert.equal(requests[0].instructions,requests[1].instructions);assert.ok(requests[0].instructions.includes(agent.prompt));assert.match(requests[0].instructions,/preserve literalmente seu texto, emojis/);assert.equal(incoming.message,automatic.message);assert.match(automatic.message,/^\*Financeiro\*\n📄/);assert.ok(automatic.message.includes('\n\n🗓️'));
});
test('billing transfer uses configured handoff and human hours just like normal attendance',async()=>{
 const config={category:'Cobrança',model:'configured-billing-model',transfer:'Vou encaminhar para nossa equipe financeira. 💚',humanStart:'09:00',humanEnd:'17:00'};
 const result=await generateAttendanceReply({agent:config,messages:[{direction:'in',body:'Preciso do boleto'}]},env,async()=>modelResponse({action:'transfer',message:'Texto alternativo',summary:'Cliente pediu o boleto.'}),new Date('2026-12-04T05:00:00Z'));
 assert.equal(result.message,handoffMessage(config,'atendimento_humano',new Date('2026-12-04T05:00:00Z')));assert.equal(result.summary,'Cliente pediu o boleto.');
});
test('billing test follows normal scripts while keeping fictitious lookup isolated',async()=>{
 let instructions='';await generateAttendanceReply({agent:{category:'Cobrança',model:'configured-model',prompt:'Use o card de fatura configurado.',billingLookup:{state:'cpf_required',test_mode:true}},messages:[{direction:'in',body:'Oi'}]},env,async(url,options)=>{instructions=JSON.parse(options.body).instructions;return modelResponse({action:'reply',message:'Pode me enviar o CPF de teste?',summary:''})});
 assert.match(instructions,/mesmo prompt, tom de voz, scripts/);assert.match(instructions,/sem repetir esse aviso em toda resposta/);assert.match(instructions,/Nunca faça consulta real neste atendimento/);assert.ok(instructions.includes('Use o card de fatura configurado.'));
});

const partialRegistration=[{direction:'out',body:creditPrompt},{direction:'in',body:'Raiane da Silva azvedo'}];
for(const mode of ['json','tool','complete'])test(`partial registration cannot hand off with empty details through ${mode}`,async()=>{
 const value={action:mode==='complete'?'complete':'transfer',reason:'atendimento_humano',summary:'Cliente informou apenas o nome; demais dados pendentes.',message:'Vou chamar uma atendente.',details:{}};
 const fetch=async()=>mode==='tool'?Response.json({status:'completed',output:[{type:'function_call',name:'transfer_to_human',call_id:'partial',arguments:JSON.stringify(value)}]}):modelResponse(value);
 const result=await generateAttendanceReply({...job,agent:{...job.agent,prompt:creditPrompt},messages:partialRegistration},env,fetch);
 assert.equal(result.action,'reply');assert.equal(result.summary,'');assert.ok(!result.message.includes('NOME COMPLETO:'));assert.ok(result.message.includes('Data de nascimento:'));assert.ok(result.message.includes('CPF:'));assert.ok(!result.message.includes('CEP'));assert.ok(!result.message.includes('atendente'));
});
test('partial collection with DOB, CPF and email preserves those values even when model omitted details',async()=>{
 const result=await generateAttendanceReply({...job,messages:[...partialRegistration,{direction:'in',body:'15/08/1985\n529.982.247-25\nteste@example.com'}]},env,async()=>modelResponse({action:'transfer',reason:'outro',message:'Transferindo',summary:'Pendências cadastrais'}));
 assert.equal(result.action,'reply');assert.ok(result.message.includes('nome da sua mãe'));assert.ok(result.message.includes('segundo telefone'));assert.ok(!result.message.includes('nascimento'));assert.ok(!result.message.includes('CPF'));
});
for(const message of ['Quero falar com uma atendente','Já sou cliente e preciso da segunda via','Não tenho segundo telefone','Não quero continuar a contratação'])test(`legitimate request remains allowed during collection: ${message}`,async()=>{
 const result=await generateAttendanceReply({...job,messages:[...partialRegistration,{direction:'in',body:message}]},env,async()=>modelResponse({action:'transfer',reason:'solicitacao_cliente',message:'Encaminhando',summary:message}));assert.equal(result.action,'transfer');
});
test('incomplete registration never reaches the database as a transfer',async()=>{
 const f=fixture({start:{...job,messages:partialRegistration},model:{action:'transfer',reason:'atendimento_humano',message:'Transferindo',summary:'Só nome informado'}});
 await attendanceAi(request(),env,f.fetch);const prepared=f.calls.find(c=>c.body?.p_operation==='prepare').body.p_data;assert.equal(prepared.action,'reply');assert.equal(prepared.summary,'');assert.ok(!prepared.details);
});

test('a surname Pessoa is personal data, not a request for a human',async()=>{
 const result=await generateAttendanceReply({...job,messages:[{direction:'out',body:creditPrompt},{direction:'in',body:'Nome completo: Carla Pessoa'}]},env,async()=>modelResponse({action:'transfer',reason:'outro',message:'Transferindo',summary:'Só o nome'}));assert.equal(result.action,'reply');assert.ok(!result.message.includes('NOME COMPLETO:'));
});
test('explicit human request during registration remains allowed even if model includes incomplete order details',async()=>{
 const result=await generateAttendanceReply({...job,messages:[...partialRegistration,{direction:'in',body:'Prefiro falar com uma pessoa, por favor'}]},env,async()=>modelResponse({...orderModel(),action:'transfer'}));assert.equal(result.action,'transfer');assert.equal(result.reason,'atendimento_humano');assert.equal(result.details,undefined);
});

test('saying already has a CPF is not an existing-customer support request',async()=>{
 const result=await generateAttendanceReply({...job,messages:[...partialRegistration,{direction:'in',body:'Já tenho CPF'}]},env,async()=>modelResponse({action:'transfer',reason:'suporte',message:'Transferindo',summary:'CPF'}));assert.equal(result.action,'reply');
});

test('retomada usa o classificador cadastrado no agente de vendas', async () => {
  const {followupClassifierPrompt} = await import('../worker/attendance-ai.js');
  const custom = 'Classifique em INTERESTED, DECLINED, NEUTRAL ou CONVERTED. Recusa por PREÇO é DECLINED.';
  const vendas = followupClassifierPrompt({category: 'Vendas', followClassifierPrompt: custom});
  assert.ok(vendas.startsWith(custom));
  assert.match(vendas, /action reply para INTERESTED ou NEUTRAL/);
  assert.match(vendas, /action complete para DECLINED ou CONVERTED/);
  const padrao = followupClassifierPrompt({category: 'Vendas', followClassifierPrompt: 'Texto de como escrever a retomada'});
  assert.match(padrao, /^Classifique a conversa para reengajamento/);
  assert.equal(followupClassifierPrompt({category: 'Cobrança', followClassifierPrompt: custom}), padrao);
});

test('CEP mandado antes vira endereço conhecido em toda resposta (não pergunta a cidade de novo)', async () => {
  const {lastCustomerCep} = await import('../worker/attendance-ai.js');
  assert.equal(lastCustomerCep([{direction:'in',body:'16201193'},{direction:'out',body:'Obrigada! O CEP é de Birigui'},{direction:'in',body:'240'}]), '16201193');
  assert.equal(lastCustomerCep([{direction:'in',body:'meu cep é 16201-193'}]), '16201193');
  assert.equal(lastCustomerCep([{direction:'in',body:'CPF 123.456.789-09 tel 18996381712'}]), '');
  const calls = [];
  const fetchApi = async (url, options) => {
    calls.push({url, body: options?.body ? JSON.parse(options.body) : null});
    if (url.includes('viacep.com.br/ws/16201193/')) return Response.json({logradouro:'Rua X', bairro:'Centro', localidade:'Birigui', uf:'SP'});
    if (url.includes('openai.com')) return modelResponse({action:'reply', message:'Qual o número da casa?', summary:''});
    throw Error('Unexpected URL ' + url);
  };
  await generateAttendanceReply({...job, agent:{...job.agent, tools:['Consultar CEP']},
    messages:[{direction:'in',body:'Oi'},{direction:'in',body:'16201193'},{direction:'out',body:'O CEP é de Birigui. Qual o número?'},{direction:'in',body:'240'}]}, env, fetchApi);
  const ai = calls.find(c => c.url.includes('openai.com'));
  assert.match(ai.body.instructions, /CEP 16201-193 .*Birigui\/SP.*não pergunte a cidade/);
  const semFerramenta = [];
  await generateAttendanceReply({...job, messages:[{direction:'in',body:'16201193'}]}, env, async (url, o) => { semFerramenta.push(url); return modelResponse(answer); });
  assert.ok(!semFerramenta.some(u => u.includes('viacep')));
});

test('cliente achou caro e não quis seguir: passa para a equipe mesmo com a lista de dados pendente', async () => {
  const messages = [{direction:'in',body:'16201193'},{direction:'out',body:'✨Para fazer a sua análise de crédito vou precisar desses dados:✨\n\nNOME COMPLETO:\nData de nascimento:\nCPF:'},{direction:'in',body:'tá caro, não quero'}];
  const fetchApi = async url => {
    if (url.includes('viacep')) return Response.json({erro:true});
    if (url.includes('openai.com')) return Response.json({status:'completed',output:[{type:'function_call',name:'transfer_to_human',call_id:'c1',
      arguments:JSON.stringify({reason:'cliente_achou_caro',summary:'Cliente achou caro e não quis seguir — verificar condição',message:'Vou chamar um atendente',details:Object.fromEntries(['name','cpf','birth','mother','email','phone','phone2','cep','city','address','number','district','state','plan','due','autoDebit'].map(k=>[k,k==='cep'?'16201193':'']))})}]});
    throw Error('Unexpected URL ' + url);
  };
  const out = await generateAttendanceReply({...job, messages}, env, fetchApi);
  assert.equal(out.action, 'transfer');
  assert.equal(out.reason, 'cliente_achou_caro');
});

test('pedido completo usa a cidade do CEP quando a IA deixa a cidade vazia', async () => {
  const keys = ['name','cpf','birth','mother','email','phone','phone2','cep','city','address','number','district','state','plan','due','autoDebit'];
  const filled = {name:'Raiane Silva',cpf:'52998224725',birth:'22/09/1995',mother:'Hilda Bernardo',email:'r@x.com',phone:'',phone2:'18996381712',cep:'16201193',city:'',address:'',number:'240',district:'',state:'',plan:'Internet R$99,90',due:'05',autoDebit:'Não'};
  const messages = [{direction:'in',body:'16201193'},{direction:'in',body:'240'},{direction:'out',body:'✨Para fazer a sua análise de crédito vou precisar desses dados:✨\n\nNOME COMPLETO:'},
    {direction:'in',body:'Raiane Silva\n22/09/1995\n52998224725\nHilda Bernardo\nr@x.com'},{direction:'in',body:'18996381712'}];
  const fetchApi = async url => {
    if (url.includes('viacep')) return Response.json({logradouro:'Rua Paschoal Palhota', bairro:'Recanto Verde', localidade:'Birigui', uf:'SP'});
    if (url.includes('openai.com')) return Response.json({status:'completed',output:[{type:'function_call',name:'transfer_to_human',call_id:'c1',
      arguments:JSON.stringify({reason:'pedido_para_analise_de_credito',summary:'Pedido',message:'ok',details:Object.fromEntries(keys.map(k=>[k,filled[k]]))})}]});
    throw Error('Unexpected URL ' + url);
  };
  const out = await generateAttendanceReply({...job, agent:{...job.agent, tools:['Consultar CEP','Validar CPF']}, messages}, env, fetchApi);
  assert.equal(out.action, 'transfer');
  assert.match(out.summary, /Birigui/);
});

const residencialConversa=[{direction:'in',body:'Quero consultar meu CEP'},{direction:'out',body:'Claro! Me passa o CEP, por favor 😊'},
 {direction:'in',body:'18010260'},{direction:'out',body:'Perfeito, temos viabilidade.\nNós trabalhamos com internet residencial e internet residencial + internet móvel, qual a sua necessidade?'},
 {direction:'in',body:'Residencial'}];
function sequencedModel(outputs){
 const bodies=[];
 const fetch=async(url,options)=>{bodies.push(JSON.parse(options.body));const next=outputs[Math.min(bodies.length-1,outputs.length-1)];
  return next.tool?Response.json({status:'completed',output:[{type:'function_call',name:'transfer_to_human',call_id:'t'+bodies.length,arguments:JSON.stringify(next.tool)}]}):modelResponse(next);};
 return {fetch,bodies};
}
const emptyDetails=Object.fromEntries(["name","cpf","birth","mother","email","phone","phone2","cep","city","address","number","district","state","plan","due","autoDebit"].map(k=>[k,'']));
for(const mode of ['json','tool'])test(`cliente responde "Residencial" e a IA transfere: revisa e envia o plano em vez de passar para a equipe (${mode})`,async()=>{
 const transfer={action:'transfer',reason:'atendimento_humano',message:'Vou passar.',summary:'Cliente já informou interesse em plano residencial, mas ainda não foi apresentado o plano.',details:emptyDetails};
 const plano={action:'reply',reason:'',message:'🎯 PLANO PREMIUM 600 MEGAS + GLOBOPLAY',summary:'',details:emptyDetails};
 const m=sequencedModel([mode==='tool'?{tool:transfer}:transfer,plano]);
 const result=await generateAttendanceReply({...job,messages:residencialConversa},env,m.fetch);
 assert.equal(result.action,'reply');assert.equal(result.message,plano.message);
 assert.equal(m.bodies.length,2);assert.match(m.bodies[1].instructions,/REVISÃO: você decidiu passar/);
 assert.doesNotMatch(m.bodies[0].instructions,/REVISÃO/);
});
test('se a IA confirma a transferência na revisão, transfere (sem terceira tentativa)',async()=>{
 const transfer={action:'transfer',reason:'atendimento_humano',message:'Vou passar.',summary:'Cliente quer falar sobre a instalação já agendada.',details:emptyDetails};
 const m=sequencedModel([transfer]);
 const result=await generateAttendanceReply({...job,messages:residencialConversa},env,m.fetch,new Date('2026-12-10T15:00:00Z'));
 assert.equal(result.action,'transfer');assert.equal(m.bodies.length,2);
});
for(const latest of ['Quero falar com uma atendente','Minha internet caiu'])test(`pedido claro de atendimento humano transfere direto, sem revisão: ${latest}`,async()=>{
 const transfer={action:'transfer',reason:'atendimento_humano',message:'Vou passar.',summary:'Pedido do cliente.',details:emptyDetails};
 const m=sequencedModel([transfer]);
 const result=await generateAttendanceReply({...job,messages:[...residencialConversa.slice(0,-1),{direction:'in',body:latest}]},env,m.fetch);
 assert.equal(result.action,'transfer');assert.equal(m.bodies.length,1);
});
test('cliente achou caro e pedido completo não passam pela revisão',async()=>{
 const caro={action:'transfer',reason:'cliente_achou_caro',message:'Vou passar.',summary:'Cliente achou caro e não quis seguir',details:emptyDetails};
 const m=sequencedModel([caro]);
 const result=await generateAttendanceReply({...job,messages:residencialConversa},env,m.fetch);
 assert.equal(result.action,'transfer');assert.equal(m.bodies.length,1);
});
test('agente de cobrança não passa pela revisão de transferência',async()=>{
 const transfer={action:'transfer',reason:'atendimento_humano',message:'Vou passar.',summary:'Cliente pagou.',details:emptyDetails};
 const m=sequencedModel([transfer]);
 await generateAttendanceReply({...job,agent:{...job.agent,category:'Cobrança'},messages:residencialConversa},env,m.fetch);
 assert.equal(m.bodies.length,1);
});
