// Reuse the same instance listing used by the Numbers screen. Each read has its
// own deadline, so database latency cannot consume the WhatsApp request budget.
import {evolutionServerFor} from './evolution-servers.js';
export async function evolutionConnectionOpen(instance,env,fetchApi=fetch){
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),90000);
 try{
  const server=await evolutionServerFor(env,instance,fetchApi);
  const response=await fetchApi(server.base+'/instance/fetchInstances',{headers:{apikey:server.key,Accept:'application/json'},redirect:'manual',signal:controller.signal});
  if(!response.ok)throw Error('Não foi possível conferir a conexão com o WhatsApp.');
  const records=await response.json();if(!Array.isArray(records))throw Error('A integração retornou uma lista de números inválida.');
  const row=records.find(x=>(x.name||x.instance?.instanceName)===instance);
  return !!row&&(row.connectionStatus||row.instance?.state)==='open';
 }catch(e){if(e?.name==='AbortError'||controller.signal.aborted)throw Error('A consulta ao WhatsApp demorou para responder. Nenhuma mensagem foi enviada. Tente novamente em instantes.');throw e}
 finally{clearTimeout(timer)}
}
