import {evolutionServerFor} from './evolution-servers.js';
import {billingConnectionOpen} from './billing-dispatch.js';
const json=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
async function timed(fetchApi,url,options,ms){const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),ms);try{return await fetchApi(url,{...options,signal:controller.signal,redirect:'manual'})}finally{clearTimeout(timer)}}

// Pós-venda: 3 mensagens por venda. O banco escolhe a venda e o número; aqui só monta o texto e envia.
export const POST_SALE_DEFAULTS={
  contract:'Olá, [NOME]! 😊 Seu pedido [OPERADORA] foi confirmado!\n\nContrato: [CONTRATO]\nInstalação agendada para [DATA], no período [HORARIO].\n\nQualquer dúvida, estamos à disposição.',
  install_reminder:'Olá, [NOME]! Hoje é o dia da sua instalação [OPERADORA] 🛠️\n\nO técnico vai até você no período [HORARIO]. Por favor, garanta que haja alguém maior de idade em casa para recebê-lo.',
  welcome:'Seja bem-vindo(a), [NOME]! 🎉 Sua instalação [OPERADORA] foi concluída.\n\nObrigado por escolher a CONTACT. Se precisar de algo, é só chamar!'
};
const TEMPLATE_KEYS={contract:'postSaleContract',install_reminder:'postSaleReminder',welcome:'postSaleWelcome'};
const hhmm=t=>/^\d{2}:\d{2}/.test(String(t||''))?String(t).slice(0,5):'';

export function postSaleMessage(job){
  if(!Object.hasOwn(POST_SALE_DEFAULTS,job.kind))throw Error('invalid_sale_context');
  if(job.kind!=='welcome'&&(!/^\d{4}-\d{2}-\d{2}$/.test(job.install_date||'')||!hhmm(job.install_start)))throw Error('invalid_sale_context');
  const start=hhmm(job.install_start),end=hhmm(job.install_end);
  const replacements={
    NOME:String(job.customer_name||'').trim().split(/\s+/)[0]||'cliente',
    NOME_COMPLETO:String(job.customer_name||'').trim()||'cliente',
    CONTRATO:String(job.contract||'').trim(),
    OPERADORA:String(job.operator||'').trim(),
    PLANO:String(job.plan||'').trim(),
    DATA:job.install_date?String(job.install_date).split('-').reverse().join('/'):'',
    HORARIO:start?(end&&end!==start?`${start} às ${end}`:start):''
  };
  const custom=String(job.agent?.[TEMPLATE_KEYS[job.kind]]||'').trim();
  let message=(custom||POST_SALE_DEFAULTS[job.kind]).replace(/\[([A-Z_]+)\]/g,(all,key)=>{if(!Object.hasOwn(replacements,key))throw Error('unknown_post_sale_variable');return replacements[key]});
  message=message.replace(/[ \t]+([\n,.!])/g,'$1').replace(/[ \t]{2,}/g,' ');
  if(job.agent?.sign&&job.agent?.name)message=`*${String(job.agent.name).slice(0,100)}*\n${message}`;
  if(!message.trim()||message.length>4000)throw Error('invalid_post_sale_message');
  return message;
}

const REASONS=new Set(['invalid_destination','invalid_sale_context','unknown_post_sale_variable','invalid_post_sale_message','number_disconnected','connection_check_timeout','connection_check_failed','post_sale_job_unavailable','send_unconfirmed','receipt_pending']);

export async function postSaleDispatch(request,env,fetchApi=fetch){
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
    const response=await timed(fetchApi,env.SUPABASE_URL+'/rest/v1/rpc/contact_post_sale_job',{method:'POST',headers:{apikey:env.SUPABASE_PUBLISHABLE_KEY,'Content-Type':'application/json'},body:JSON.stringify({p_token:input.token,p_operation:operation,p_data:data})},10000);
    if(!response.ok)throw Error('post_sale_job_unavailable');return response.json();
  };
  let sending=false,receipt='';
  try{
    const job=await rpc('start');if(!job?.ok)return json({ok:false,skipped:true});
    if(!/^[1-9][0-9]{6,14}@s\.whatsapp\.net$/.test(job.jid||'')||!job.instance)throw Error('invalid_destination');
    const message=postSaleMessage(job);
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
    const reason=REASONS.has(e?.message)?e.message:(e?.name==='AbortError'?'timeout':'unexpected_error');
    try{if(receipt)await rpc('sent',{messageId:receipt});else await rpc('fail',{reason})}catch{}
    return json({ok:false,error:sending?'send_requires_review':'pre_send_failed',reason},502);
  }
}
