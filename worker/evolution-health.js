import { sendBillingTest } from './billing-test.js';
import { sendAttendanceMessage } from './attendance-send.js';
import { sendMetaMessage } from './meta-send.js';
import { testMetaCosts } from './meta-costs.js';
import { evolutionServer, evolutionServerFor, forgetEvolutionOwner } from './evolution-servers.js';
function reply(status, body) {
  return Response.json(body, {status, headers: {'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
function contactPhone(key) {
  const jid=String(key?.remoteJid||'');
  const candidate=jid.endsWith('@s.whatsapp.net')?jid:jid.endsWith('@lid')?String(key?.remoteJidAlt||''):'';
  const match=/^([1-9][0-9]{6,14})@s\.whatsapp\.net$/.exec(candidate);
  return match?'+'+match[1]:'';
}
export async function evolutionHealth(request, env, fetchApi = fetch) {
  if (!['GET','POST'].includes(request.method)) return reply(405,{error:'Método não permitido.'});
  const authorization = request.headers.get('Authorization');
  if (!authorization?.match(/^Bearer [^\s]+$/i)) return reply(401,{error:'Entre no CONTACT.'});
  let stage = 'sessão';
  let timer;
  try {
    const base = String(env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
    if (base !== 'https://loemekgsmzijuccekfei.supabase.co') return reply(503,{error:'Endereço Supabase inválido no Worker.'});
    const key = env.SUPABASE_PUBLISHABLE_KEY;
    if (!key || typeof key !== 'string') return reply(503,{error:'Variável SUPABASE_PUBLISHABLE_KEY ausente no Worker.'});
    const headers = {authorization,apikey:key.trim()};
    stage = 'requisição de sessão';
    const identity = await fetchApi(base+'/auth/v1/user',{headers,redirect:'manual'});
    if (identity.status >= 300 && identity.status < 400) return reply(503,{error:'Supabase retornou redirecionamento HTTP '+identity.status+'.'});
    if (!identity.ok) return reply(identity.status===401||identity.status===403?401:503,{error:'Não foi possível validar a sessão.'});
    stage = 'leitura da sessão';
    const user = await identity.json();
    if (!user.id) return reply(401,{error:'Sessão inválida.'});
    stage = 'perfil';
    const url = new URL(base+'/rest/v1/profiles');
    url.search = new URLSearchParams({select:'role,active,attendance_enabled',id:'eq.'+user.id,limit:'1'});
    const profiles = await fetchApi(url.toString(),{headers,redirect:'manual'});
    if (!profiles.ok) return reply(503,{error:'Não foi possível validar o perfil.'});
    const [profile] = await profiles.json();
    if (profile?.active !== true || (profile.role !== 'admin' && profile.attendance_enabled !== true)) return reply(403,{error:'Acesso exclusivo do administrador.'});
    if (!env.EVOLUTION_API_KEY) return reply(503,{error:'Integração ainda não configurada.'});
    const pickServer = id => {
      if (id !== undefined && id !== 'render' && id !== 'vps') return {error:reply(400,{error:'Servidor inválido.'})};
      const found = evolutionServer(env, id || 'render');
      return found ? {server:found} : {error:reply(503,{error:'Servidor VPS ainda não configurado.',notConfigured:true})};
    };
    let server;
    if (request.method === 'GET') {
      const picked = pickServer(new URL(request.url).searchParams.get('server') || undefined);
      if (picked.error) return picked.error;
      server = picked.server;
    }
    stage = 'Evolution';
    const controller = new AbortController();
    timer = setTimeout(() => controller.abort(), 90000);
    let endpoint='/instance/fetchInstances', method='GET', body;
    let readHistory=false, readRestore=false, requestedJid='', activeCycles=null, deleted=false;
    if(request.method==='POST'){
      if(request.headers.get('Origin')!==new URL(request.url).origin) return reply(403,{error:'Origem inválida.'});
      let input; try{input=await request.json()}catch{return reply(400,{error:'Dados inválidos.'})}
      if(profile.role!=='admin'&&!['send','meta_send','image','history'].includes(input.action))return reply(403,{error:'Acesso exclusivo do administrador.'});
      if(input.action==='billing_test')return sendBillingTest(input,env,headers,fetchApi);
      if(input.action==='send')return sendAttendanceMessage(input,env,headers,fetchApi);
      if(input.action==='meta_send')return sendMetaMessage(input,env,headers,fetchApi);
      if(input.action==='meta_costs')return testMetaCosts(env,headers,fetchApi);
      if(input.action==='image'){const q=await fetchApi(base+'/rest/v1/rpc/contact_attendance_queue_v3',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:'{}'});if(!q.ok)return reply(403,{error:'Fila indisponível.'});const cycle=(await q.json()).find(c=>c.cycle_id===input.cycleId);if(!cycle||!/^.{1,200}$/.test(input.id||''))return reply(403,{error:'Atendimento inválido.'});const media=await evolutionServerFor(env,cycle.instance_name,fetchApi);const upstreamHeaders={apikey:media.key,'Content-Type':'application/json'};const h=await fetchApi(media.base+'/chat/findMessages/'+encodeURIComponent(cycle.instance_name),{method:'POST',headers:upstreamHeaders,body:JSON.stringify({where:{key:{remoteJid:cycle.jid}},page:1,offset:100}),signal:controller.signal});if(!h.ok)return reply(502,{error:'Histórico indisponível.'});const record=(await h.json())?.messages?.records?.find(x=>String(x.id)===input.id&&x.key?.remoteJid===cycle.jid&&Number(x.messageTimestamp)*1000>=Date.parse(cycle.opened_at)&&/^(imageMessage|audioMessage)$/.test(x.messageType||Object.keys(x.message||{})[0]||''));if(!record)return reply(404,{error:'Mídia não encontrada nesta conversa.'});if(record.status==='EDITED'&&(!record.message||typeof record.message!=='object'))return reply(410,{error:'O cliente apagou esta mensagem para todos no WhatsApp.'});if(!record.message?.imageMessage&&!record.message?.audioMessage)return reply(410,{error:'Esta mídia não ficou salva no servidor. Confira no celular do número.'});const m=await fetchApi(media.base+'/chat/getBase64FromMediaMessage/'+encodeURIComponent(cycle.instance_name),{method:'POST',headers:upstreamHeaders,body:JSON.stringify({message:{key:record.key},convertToMp4:false}),signal:controller.signal});if(!m.ok)return reply(502,{error:'Não foi possível recuperar a imagem.'});const v=await m.json();let mime=String(v.mimetype||(record.message.imageMessage||record.message.audioMessage).mimetype).split(';')[0];const b=String(v.base64||'').replace(/^data:(image\/(jpeg|png|webp)|audio\/(ogg|mpeg|webm|mp4));base64,/,'');if(!/^(image\/(jpeg|png|webp)|audio\/(ogg|mpeg|webm|mp4))$/.test(mime)||b.length>2796200||! /^[A-Za-z0-9+/]+={0,2}$/.test(b))return reply(422,{error:'Imagem indisponível ou acima de 2 MB.'});if(record.message.audioMessage){const head=atob(b.slice(0,Math.min(64,b.length)));if(head.startsWith('OggS'))mime='audio/ogg';else if(head.charCodeAt(0)===26&&head.charCodeAt(1)===69&&head.charCodeAt(2)===223&&head.charCodeAt(3)===163)mime='audio/webm';else if(head.slice(4,8)==='ftyp')mime='audio/mp4';else if(head.startsWith('ID3')||(head.charCodeAt(0)===255&&(head.charCodeAt(1)&224)===224))mime='audio/mpeg';else return reply(422,{error:'A Evolution retornou conteúdo sem formato de áudio reconhecido.'});}return reply(200,{data:'data:'+mime+';base64,'+b});}
      const name=typeof input.name==='string'?input.name.trim():'';
      if(!/^[a-zA-Z0-9][a-zA-Z0-9 _-]{0,59}$/.test(name))return reply(400,{error:'Use um nome de até 60 caracteres, sem acentos.'});
      if(input.action==='history'||input.server===undefined&&!['create'].includes(input.action))server=await evolutionServerFor(env,name,fetchApi);
      else{const picked=pickServer(input.server);if(picked.error)return picked.error;server=picked.server;}
      if(input.action==='create'||input.action==='delete')forgetEvolutionOwner(name);
      if(input.action==='restore'){readRestore=true;endpoint='/chat/restoreHistory/'+encodeURIComponent(name);method='POST';body=JSON.stringify({statusOnly:input.statusOnly===true});}
      else if(input.action==='history'){if(profile.role!=='admin'){const q=await fetchApi(base+'/rest/v1/rpc/contact_attendance_queue_v3',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:'{}'});if(!q.ok)return reply(403,{error:'Fila indisponível.'});activeCycles=(await q.json()).filter(c=>c.instance_name===name);}readHistory=true;requestedJid=typeof input.jid==='string'?input.jid:'';if(requestedJid&&!/^\d+@(s\.whatsapp\.net|lid)$/.test(requestedJid)) return reply(400,{error:'Contato inválido.'});endpoint='/chat/findMessages/'+encodeURIComponent(name);method='POST';body=JSON.stringify({where:requestedJid?{key:{remoteJid:requestedJid}}:{},page:1,offset:100});}
      else if(input.action==='create'){endpoint='/instance/create';method='POST';body=JSON.stringify({instanceName:name,integration:'WHATSAPP-BAILEYS',qrcode:true});}
      else if(input.action==='qr'){
        // Só busca o QR se a conexão está em andamento NA MEMÓRIA da Evolution; nunca abre conexão nova.
        const st=await fetchApi(server.base+'/instance/connectionState/'+encodeURIComponent(name),{headers:{apikey:server.key,Accept:'application/json'},redirect:'manual',signal:controller.signal});
        if(!st.ok)return reply(502,{error:'Evolution retornou HTTP '+st.status+'.'});
        const state=String((await st.json().catch(()=>({})))?.instance?.state||'');
        if(state!=='connecting')return reply(200,{ok:true,state,qr:null});
        endpoint='/instance/connect/'+encodeURIComponent(name);
      }
      else if(input.action==='connect'){endpoint='/instance/connect/'+encodeURIComponent(name);}
      else if(input.action==='disconnect'){endpoint='/instance/logout/'+encodeURIComponent(name);method='DELETE';}
      else if(input.action==='delete'){endpoint='/instance/delete/'+encodeURIComponent(name);method='DELETE';deleted=true;}
      else return reply(400,{error:'Ação inválida.'});
    }
    const upstream = await fetchApi(server.base+endpoint,{
      method,body,headers:{apikey:server.key,Accept:'application/json','Content-Type':'application/json'},redirect:'manual',signal:controller.signal
    });
    if (!upstream.ok) return reply(502,{error:'Evolution retornou HTTP '+upstream.status+'.'});
    const data = await upstream.json();
    if(readRestore){
      if(!['idle','requesting','waiting','received','no_new','no_data','failed'].includes(data?.status))return reply(502,{error:'Servidor sem suporte à restauração do WhatsApp.'});
      // The sync cron (every 5 s) holds the same lock for a moment: "busy" is a collision, not a failure.
      const restoreBody=JSON.stringify({p_name:decodeURIComponent(endpoint.split('/').pop())});
      for(let attempt=0;attempt<4;attempt++){
        const recovered=await fetchApi(base+'/rest/v1/rpc/contact_restore_number_messages',{method:'POST',redirect:'manual',headers:{...headers,'Content-Type':'application/json'},body:restoreBody});
        if(recovered.ok)return reply(200,{ok:true,history:data,recovery:await recovered.json()});
        const detail=await recovered.text().catch(()=>'');
        if(!/Sincroniza[çc][ãa]o em andamento/i.test(detail))return reply(502,{error:'Não foi possível integrar o histórico recebido ao atendimento.'});
        if(attempt<3)await new Promise(resolve=>setTimeout(resolve,1500));
      }
      return reply(200,{ok:true,history:data,recovery:{busy:true,restored:0}});
    }
    if(readHistory){
      const records=data?.messages?.records;
      if(!Array.isArray(records))return reply(502,{error:'Formato de histórico inesperado.'});
      const messages=records.slice(0,100).filter(x=>/^\d+@(s\.whatsapp\.net|lid)$/.test(x.key?.remoteJid||'')&&(!requestedJid||x.key.remoteJid===requestedJid)&&(!activeCycles||activeCycles.some(c=>c.jid===x.key.remoteJid&&Number(x.messageTimestamp)*1000>=Date.parse(c.opened_at)))).map(x=>({id:String(x.id||''),jid:x.key.remoteJid,phone:contactPhone(x.key),name:x.key.fromMe?'':String(x.pushName||'').slice(0,100),direction:x.key.fromMe?'out':'in',at:Number(x.messageTimestamp)*1000,mediaType:x.message?.imageMessage?'image':x.message?.audioMessage?'audio':null,body:String(x.message?.conversation||x.message?.extendedTextMessage?.text||x.message?.imageMessage?.caption||(x.message?.audioMessage?'[Áudio]':'[Mensagem não textual]')).slice(0,8000)})).filter(x=>Number.isFinite(x.at)&&x.at>0&&x.at<=Date.now()+86400000);
      return reply(200,{ok:true,messages});
    }
    if(deleted){
      // Número excluído: encerra as conversas abertas dele (não apaga nada). Falha aqui não desfaz a exclusão.
      const closed=await fetchApi(base+'/rest/v1/rpc/contact_close_deleted_number_cycles',{method:'POST',redirect:'manual',headers:{...headers,'Content-Type':'application/json'},body:'{}'}).catch(()=>null);
      return reply(200,{ok:true,closedConversations:closed?.ok?await closed.json().catch(()=>null):null});
    }
    if(request.method==='POST'){
      const qr=data?.qrcode?.base64||data?.base64;
      return reply(200,{ok:true,qr:typeof qr==='string'&&/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(qr)&&qr.length<500000?qr:null});
    }
    if (!Array.isArray(data)) return reply(502,{error:'Resposta inesperada da Evolution.'});
    return reply(200,{ok:true,server:server.id,instances:data.length,numbers:data.map(x=>({name:String(x.name||x.instance?.instanceName||''),state:String(x.connectionStatus||x.instance?.state||'unknown'),phone:profile.role!=='admin'?'':String(x.ownerJid||x.instance?.owner||'').split('@')[0].replace(/[^0-9]/g,'').slice(0,15),profileName:String(x.profileName||'').slice(0,100)})).filter(x=>x.name)});
  } catch (error) {
    console.error('Evolution health failure', stage, error?.name, /invalid header/i.test(String(error?.message)) ? 'invalid_header' : /network|fetch|connect/i.test(String(error?.message)) ? 'network' : 'other');
    return reply(503,{error:stage === 'Evolution' ? 'Falha ao consultar a Evolution. '+(error?.name === 'AbortError' ? 'Tempo de espera excedido.' : 'Falha de comunicação.') : 'Falha ao verificar '+stage+' ('+(/invalid header/i.test(String(error?.message)) ? 'cabeçalho inválido' : /network|fetch|connect/i.test(String(error?.message)) ? 'rede' : error?.name === 'TypeError' ? 'TypeError' : 'erro interno')+').'});
  } finally {
    if (timer) clearTimeout(timer);
  }
}
