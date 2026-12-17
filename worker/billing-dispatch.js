import {evolutionConnectionOpen} from './evolution-connection.js';
import {evolutionServerFor} from './evolution-servers.js';
const json=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
async function timed(fetchApi,url,options,ms){const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),ms);try{return await fetchApi(url,{...options,signal:controller.signal,redirect:'manual'})}finally{clearTimeout(timer)}}

// Endereço parcial para a cobrança: sem CEP e com os números escondidos (rua e bairro continuam).
// Os cadastros têm formatos variados, então em vez de separar rua/número/bairro, todo número vira "••".
export function maskAddress(raw){
  let text=String(raw||'').replace(/\s+/g,' ').trim();
  text=text.replace(/\bCEP\s*:?\s*/gi,' ').replace(/(^|[^\d])\d{5}\s?-?\s?\d{3}(?!\d)/g,'$1 ');
  text=text.replace(/\d+/g,'••');
  text=text.replace(/\s*([,;])\s*/g,'$1 ').replace(/\s+-\s+/g,' - ').replace(/\s+/g,' ');
  text=text.replace(/(?:\s*[-,;]\s*){2,}/g,m=>m.includes(',')?', ':' - ');
  text=text.replace(/^[\s,;-]+|[\s,;-]+$/g,'').slice(0,200).trim();
  return /[A-Za-zÀ-ÿ]{3}/.test(text)?text:'';
}

// Desktop: texto próprio (editável no agente de cobrança); nunca usa o texto da Claro.
export const DESKTOP_DEFAULTS={reminder:'Olá, [NOME]! Tudo bem? 😊 Aqui é da CONTACT, sobre a sua internet Desktop. Passando para lembrar que sua fatura de [VALOR] vence em [VENCIMENTO]. Se já pagou, por favor, desconsidere. Precisa de ajuda?',
  overdue:'Olá, [NOME]! Aqui é da CONTACT, sobre a sua internet Desktop. Sua fatura de [VALOR], com vencimento em [VENCIMENTO], consta em aberto. Se já pagou, nos avise para conferirmos. Podemos ajudar?',
  urgent:'Olá, [NOME]! Aqui é da CONTACT, sobre a sua internet Desktop. A fatura de [VALOR], com vencimento em [VENCIMENTO], permanece em aberto. Podemos ajudar na regularização? Se já pagou, nos avise para conferirmos.'};
export function billingMessage(job){
  const desktop=String(job.operator||'').toLowerCase()==='desktop';
  const templates=desktop?{reminder:job.agent.billingDesktopReminder,overdue:job.agent.billingDesktopOverdue,urgent:job.agent.billingDesktopUrgent}
    :{reminder:job.agent.billingReminder,overdue:job.agent.billingOverdue,urgent:job.agent.billingUrgent};
  const defaults=desktop?DESKTOP_DEFAULTS:{reminder:'Olá, [NOME]! Tudo bem? 😊 Passando para lembrar que sua fatura de [VALOR] vence em [VENCIMENTO]. Se já realizou o pagamento, por favor, desconsidere. Precisa de ajuda?',
    overdue:'Olá, [NOME]! Sua fatura de [VALOR], com vencimento em [VENCIMENTO], consta em aberto no nosso financeiro. Caso já tenha pago, nos avise para conferirmos. Podemos ajudar?',
    urgent:'Olá, [NOME]! A fatura de [VALOR], com vencimento em [VENCIMENTO], permanece em aberto no nosso financeiro. Podemos ajudar na regularização? Se já pagou, nos avise para conferirmos.'};
  if(!Object.hasOwn(defaults,job.kind)||!/^\d{4}-\d{2}-\d{2}$/.test(job.due_date)||!Number.isFinite(Number(job.amount))||Number(job.amount)<=0)throw Error('invalid_financial_context');
  const replacements={NOME:String(job.customer_name||'').trim()||'cliente',VENCIMENTO:job.due_date.split('-').reverse().join('/'),VALOR:Number(job.amount).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}),CONTRATO:String(job.contract||''),FATURA:String(job.invoice||''),ENDERECO:maskAddress(job.address)};
  let template=String(templates[job.kind]||defaults[job.kind]);
  // Sem endereço cadastrado: a linha com [ENDERECO] sai da mensagem.
  if(!replacements.ENDERECO)template=template.split('\n').filter(line=>!line.includes('[ENDERECO]')).join('\n');
  let message=template.replace(/\[([A-Z_]+)\]/g,(all,key)=>{if(!Object.hasOwn(replacements,key))throw Error('unknown_billing_variable');return replacements[key]});
  if(job.agent.sign&&job.agent.name)message=`*${String(job.agent.name).slice(0,100)}*\n${message}`;
  if(!message.trim()||message.length>4000)throw Error('invalid_billing_message');
  return message;
}

// Motivos que a resposta pode devolver (ficam em net._http_response para diagnóstico).
const REASONS=new Set(['invalid_destination','invalid_financial_context','unknown_billing_variable','invalid_billing_message','number_disconnected','connection_check_timeout','connection_check_failed','billing_job_unavailable','send_unconfirmed','receipt_pending']);

// Confere só o número da cobrança (connectionState, leve). Se essa consulta falhar ou não
// disser "open", usa a lista completa (fetchInstances) como segunda opinião.
export async function billingConnectionOpen(instance,env,fetchApi=fetch){
  const server=await evolutionServerFor(env,instance,fetchApi);
  try{
    const response=await timed(fetchApi,server.base+'/instance/connectionState/'+encodeURIComponent(instance),{headers:{apikey:server.key,Accept:'application/json'}},15000);
    if(response.ok){const body=await response.json().catch(()=>null);if((body?.instance?.state||body?.state)==='open')return true}
  }catch{}
  try{return await evolutionConnectionOpen(instance,env,fetchApi)}
  catch(e){throw Error(/demorou/.test(String(e?.message))?'connection_check_timeout':'connection_check_failed')}
}

export async function billingDispatch(request,env,fetchApi=fetch){
  if(request.method!=='POST')return json({error:'method_not_allowed'},405);
  if(env.SUPABASE_URL!=='https://loemekgsmzijuccekfei.supabase.co'||!env.SUPABASE_PUBLISHABLE_KEY||!env.EVOLUTION_API_KEY)return json({error:'configuration_missing'},503);
  let input;try{
    if(Number(request.headers.get('Content-Length'))>256)return json({error:'invalid_job'},400);
    const reader=request.body?.getReader();if(!reader)return json({error:'invalid_job'},400);
    const chunks=[];let size=0;while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>256){await reader.cancel();return json({error:'invalid_job'},400)}chunks.push(...value)}
    input=JSON.parse(new TextDecoder().decode(new Uint8Array(chunks)));
    if(!/^[a-f0-9]{64}$/.test(input?.token||''))return json({error:'invalid_job'},400);
  }catch{return json({error:'invalid_job'},400)}
  const rpc=async(operation,data={})=>{
    const response=await timed(fetchApi,env.SUPABASE_URL+'/rest/v1/rpc/contact_billing_job',{method:'POST',headers:{apikey:env.SUPABASE_PUBLISHABLE_KEY,'Content-Type':'application/json'},body:JSON.stringify({p_token:input.token,p_operation:operation,p_data:data})},10000);
    if(!response.ok)throw Error('billing_job_unavailable');return response.json();
  };
  let sending=false,receipt='';
  try{
    const job=await rpc('start');if(!job?.ok)return json({ok:false,skipped:true});
    if(!/^[1-9][0-9]{6,14}@s\.whatsapp\.net$/.test(job.jid||'')||!job.instance)throw Error('invalid_destination');
    // No generation is needed for the opening: interpolate only verified financial data.
    const message=billingMessage(job);
    if(!await billingConnectionOpen(job.instance,env,fetchApi))throw Error('number_disconnected');
    const prepared=await rpc('prepare',{message});if(!prepared?.ok)return json({ok:false,cancelled:true});
    const server=await evolutionServerFor(env,job.instance,fetchApi);
    sending=true;
    const response=await timed(fetchApi,server.base+'/message/sendText/'+encodeURIComponent(job.instance),{method:'POST',headers:{apikey:server.key,'Content-Type':'application/json'},body:JSON.stringify({number:job.jid,text:message,linkPreview:false})},45000);
    if(!response.ok)throw Error('send_unconfirmed');
    const sent=await response.json();if(!sent.key?.id||sent.key.fromMe!==true)throw Error('send_unconfirmed');receipt=String(sent.key.id);
    if(!(await rpc('sent',{messageId:receipt}))?.ok)throw Error('receipt_pending');
    return json({ok:true});
  }catch(e){
    // A timeout after send begins cannot be retried as a new demand.
    const reason=REASONS.has(e?.message)?e.message:(e?.name==='AbortError'?'timeout':'unexpected_error');
    try{if(receipt)await rpc('sent',{messageId:receipt});else await rpc('fail',{reason})}catch{}
    return json({ok:false,error:sending?'send_requires_review':'pre_send_failed',reason},502);
  }
}
