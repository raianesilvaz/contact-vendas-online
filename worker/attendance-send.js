const reply = (status, body) => Response.json(body, {status, headers:{'Cache-Control':'no-store'}});
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// Called after evolutionHealth verifies the active admin and the request origin.
export async function sendAttendanceMessage(input, env, headers, fetchApi = fetch) {
  const media = input.media;
  const isImage = media?.type === 'image';
  const isAudio=media?.type==='audio';
  if(isAudio && (!/^data:audio\/(ogg|webm|mp4);base64,[A-Za-z0-9+/]+={0,2}$/.test(media.data||'')||media.data.length>2796200))return reply(400,{error:'Áudio inválido ou maior que 2 MB.'});
  if (media && !isAudio && (!isImage || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(media.data || '') || media.data.length > 2796200)) return reply(400,{error:'Imagem inválida ou maior que 2 MB.'});
  const message = typeof input.message === 'string' ? input.message.trim() : '';
  const reservationMessage = (isImage||isAudio) ? (isAudio?'[Áudio] ':'[Imagem] ')+Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(media.data)))).map(x=>x.toString(16).padStart(2,'0')).join('') : message;
  if (!uuid.test(input.cycleId || '') || !uuid.test(input.requestId || '') || !reservationMessage || message.length > 2000) {
    return reply(400, {error:'Informe uma mensagem de até 2.000 caracteres e um atendimento válido.'});
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  const rpc = async (operation, receipt = null) => {
    const response = await fetchApi(`${env.SUPABASE_URL.trim().replace(/\/+$/, '')}/rest/v1/rpc/contact_attendance_send`, {
      method:'POST', headers:{...headers,'Content-Type':'application/json'}, redirect:'manual',
      body:JSON.stringify({p_cycle:input.cycleId,p_request:input.requestId,p_message:reservationMessage,p_operation:operation,p_receipt:receipt})
    });
    if (!response.ok) throw Error('database');
    return response.json();
  };
  let started = false;
  let receipt = '';
  try {
    const job = await rpc('reserve');
    if (!job?.ok) return reply(job?.code === 'not_owner' ? 403 : 409, {error:job?.code === 'not_owner'
      ? 'Assuma esta conversa antes de enviar uma mensagem.'
      : job?.code === 'disconnected' ? 'O WhatsApp está desconectado. Reconecte o número para enviar.'
      : 'Envio em processamento ou sem confirmação. Confira o histórico antes de tentar novamente.'});
    let saved = job;
    if (job.shouldSend) {
      started = true;
      const upstream = await fetchApi(`https://contact-evolution.onrender.com/message/${isAudio?'sendWhatsAppAudio':isImage?'sendMedia':'sendText'}/${encodeURIComponent(job.instance)}`, {
        method:'POST', headers:{apikey:env.EVOLUTION_API_KEY.trim(),'Content-Type':'application/json'},
        redirect:'manual',signal:controller.signal,body:JSON.stringify(isAudio?{number:job.jid,audio:media.data.split(',')[1],encoding:true}:isImage?{number:job.jid,mediatype:'image',mimetype:media.data.slice(5,media.data.indexOf(';')),media:media.data.split(',')[1],caption:message,fileName:'imagem.'+(media.data.startsWith('data:image/jpeg')?'jpg':media.data.slice(11,media.data.indexOf(';')))}:{number:job.jid,text:message,linkPreview:false})
      });
      if (!upstream.ok) throw Error('send');
      const result = await upstream.json();
      if (!result.key?.id || result.key.fromMe !== true) throw Error('unconfirmed');
      receipt = String(result.key.id);
      saved = await rpc('sent', receipt);
      if (!saved?.ok) throw Error('receipt');
    }
    return reply(200, {ok:true,id:saved.receipt,jid:job.instance+'|'+job.jid,body:isAudio?'[Áudio]':isImage?'[Imagem] '+message:message,mediaType:isAudio?'audio':isImage?'image':null,direction:'out',at:saved.at});
  } catch {
    if (started) {
      // Recording the known receipt is safe to retry. The WhatsApp send is never replayed.
      try { await rpc(receipt ? 'sent' : 'uncertain', receipt || null); } catch { /* Keep reservation to prevent duplicates. */ }
    }
    return reply(503, {error:started ? 'Não foi possível confirmar o envio. Confira o histórico antes de tentar novamente.' : 'Não foi possível preparar o envio. Tente novamente.'});
  } finally { clearTimeout(timer); }
}
