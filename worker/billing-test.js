import {evolutionConnectionOpen} from './evolution-connection.js';
import {billingMessage} from './billing-dispatch.js';
import {evolutionServerFor} from './evolution-servers.js';
const reply=(status,body)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// Reached only after evolutionHealth authenticates an active admin and same-origin POST.
export async function sendBillingTest(input,env,headers,fetchApi=fetch){
 if(!uuid.test(input.agent||'')||!uuid.test(input.request||'')||typeof input.instance!=='string'||!/^\+?[0-9 ()-]{10,22}$/.test(input.phone||'')||!['reminder','overdue','urgent'].includes(input.kind)||input.confirmOwnNumber!==true)return reply(400,{error:'Informe seu WhatsApp de teste, o agente e o número conectado.'});
 const rpc=async(operation,data={})=>{const r=await fetchApi(env.SUPABASE_URL.trim().replace(/\/+$/,'')+'/rest/v1/rpc/contact_billing_test',{method:'POST',headers:{...headers,'Content-Type':'application/json'},redirect:'manual',body:JSON.stringify({p_operation:operation,p_data:{...data,request:input.request}})});let result;try{result=await r.json()}catch{}if(!r.ok||!result?.ok)throw Error(result?.message||result?.error||'Não foi possível preparar o teste.');return result};
 let reserved=false,sending=false,receipt='';
 let sendTimer;
 try{
  const available=await rpc('config',{agent:input.agent});
  const selected=available.numbers?.find(n=>n.id===input.instance);
  if(!selected||selected.state!=='open')throw Error('O número de cobrança está desconectado ou não está vinculado a este agente.');
  if(!await evolutionConnectionOpen(selected.name,env,fetchApi))throw Error('O número de cobrança está desconectado.');
  const job=await rpc('reserve',{agent:input.agent,instance:input.instance,phone:input.phone,kind:input.kind});reserved=true;
  if(!/^[1-9][0-9]{10,14}@s\.whatsapp\.net$/.test(job.jid||'')||!job.instance)throw Error('Destino de teste inválido.');
  const message='🧪 TESTE DE COBRANÇA — DADOS FICTÍCIOS\n\n'+billingMessage({address:'Rua Exemplo, 123 - Centro - Cidade/SP',...job});
  const controller=new AbortController();sendTimer=setTimeout(()=>controller.abort(),45000);
  const server=await evolutionServerFor(env,job.instance,fetchApi);
  const opts={headers:{apikey:server.key,'Content-Type':'application/json'},redirect:'manual',signal:controller.signal};
  await rpc('prepare',{message});sending=true;
  const sent=await fetchApi(server.base+'/message/sendText/'+encodeURIComponent(job.instance),{...opts,method:'POST',body:JSON.stringify({number:job.jid,text:message,linkPreview:false})});
  if(!sent.ok)throw Error('Envio não confirmado.');const data=await sent.json();if(!data.key?.id||data.key.fromMe!==true)throw Error('Envio não confirmado.');receipt=String(data.key.id);
  await rpc('sent',{receipt});return reply(200,{ok:true,request:input.request,message});
 }catch(e){if(reserved){try{await rpc(receipt?'sent':'fail',receipt?{receipt}:{})}catch{}}
  return reply(sending?503:400,{error:sending?'Envio sem confirmação completa. Confira seu WhatsApp e o histórico; não repita o disparo.':e.message});
 }finally{clearTimeout(sendTimer)}
}
