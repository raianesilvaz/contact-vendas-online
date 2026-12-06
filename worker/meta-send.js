// Envio de texto pelo canal oficial do WhatsApp (Meta Cloud API via Datafy).
// Chamado depois que evolutionHealth validou a sessão, o perfil e a origem.
// Segredo (Cloudflare): DATAFY_TOKEN = token do canal na Datafy (sk_live_...).
const reply = (status, body) => Response.json(body, {status, headers: {'Cache-Control': 'no-store'}});
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const DATAFY_BASE = 'https://cloud.datafyapi.com.br/v1';

const errors = {
  not_owner: [403, 'Assuma esta conversa antes de enviar uma mensagem.'],
  window_closed: [409, 'A janela de 24 horas fechou. Só é possível falar com este cliente por um template aprovado.'],
  closed: [409, 'Este atendimento já foi encerrado.'],
  channel_inactive: [409, 'Este número oficial está pausado.'],
  no_phone: [409, 'Este contato não tem telefone para envio.'],
  invalid: [400, 'Informe uma mensagem de até 4.096 caracteres.'],
  forbidden: [403, 'Acesso não permitido.'],
};

export async function sendMetaMessage(input, env, headers, fetchApi = fetch) {
  const message = typeof input.message === 'string' ? input.message.trim() : '';
  if (input.media) return reply(400, {error: 'Por enquanto, o canal oficial envia só texto.'});
  if (!uuid.test(input.cycleId || '') || !uuid.test(input.requestId || '') || !message || message.length > 4096) {
    return reply(400, {error: 'Informe uma mensagem de até 4.096 caracteres e um atendimento válido.'});
  }
  const token = String(env.DATAFY_TOKEN || '').trim();
  if (!/^sk_live_[A-Za-z0-9_-]{8,}$/.test(token)) return reply(503, {error: 'Canal oficial ainda não configurado (token da Datafy).'});

  const base = String(env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const rpc = async (operation, extra = {}) => {
    const response = await fetchApi(`${base}/rest/v1/rpc/meta_attendance_send`, {
      method: 'POST', headers: {...headers, 'Content-Type': 'application/json'}, redirect: 'manual',
      body: JSON.stringify({p_conversation: input.cycleId, p_request: input.requestId, p_message: message, p_operation: operation, ...extra}),
    });
    if (!response.ok) throw Error('database');
    return response.json();
  };
  const done = (receipt, at) => reply(200, {ok: true, id: receipt || input.requestId, jid: 'meta|' + input.cycleId, body: message,
    mediaType: null, direction: 'out', at});

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  let started = false;
  try {
    const job = await rpc('reserve');
    if (job?.code === 'duplicate') {
      if (!job.ok) return reply(409, {error: 'Envio em processamento. Confira o histórico.'});
      return job.receipt ? done(job.receipt, job.at)
        : reply(409, {error: 'Envio em processamento ou sem confirmação. Confira o histórico antes de tentar novamente.'});
    }
    if (!job?.ok || !job.shouldSend) {
      const [status, error] = errors[job?.code] || [409, 'Não foi possível enviar agora.'];
      return reply(status, {error});
    }
    if (!/^[0-9]{5,30}$/.test(String(job.phoneNumberId)) || !/^[0-9]{8,15}$/.test(String(job.to))) {
      await rpc('failed', {p_error: 'Número inválido no cadastro'}).catch(() => {});
      return reply(409, {error: 'Cadastro do número oficial inválido.'});
    }
    started = true;
    const upstream = await fetchApi(`${DATAFY_BASE}/${job.phoneNumberId}/messages`, {
      method: 'POST', redirect: 'manual', signal: controller.signal,
      headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'},
      body: JSON.stringify({messaging_product: 'whatsapp', recipient_type: 'individual', to: String(job.to), type: 'text',
        text: {preview_url: false, body: message}}),
    });
    const result = await upstream.json().catch(() => null);
    if (!upstream.ok) {
      // A API respondeu com erro: a mensagem não saiu. Registra a falha (sem risco de duplicar).
      const detail = result?.error?.error_user_msg || result?.error?.message || ('HTTP ' + upstream.status);
      await rpc('failed', {p_error: String(detail).slice(0, 200)}).catch(() => {});
      const why = upstream.status === 401 ? 'Token da Datafy inválido.' : upstream.status === 402 ? 'Assinatura da Datafy inativa.'
        : result?.error?.code === 131047 ? 'A janela de 24 horas fechou. Use um template aprovado.' : 'A Datafy recusou o envio: ' + String(detail).slice(0, 120);
      return reply(502, {error: why});
    }
    const wamid = result?.messages?.[0]?.id;
    if (typeof wamid !== 'string') throw Error('unconfirmed');
    const saved = await rpc('sent', {p_wamid: wamid});
    if (!saved?.ok) throw Error('receipt');
    return done(wamid, saved.at || job.at);
  } catch {
    // Sem confirmação: a mensagem fica pendente (nunca reenviada automaticamente).
    return reply(503, {error: started ? 'Não foi possível confirmar o envio. Confira o histórico antes de tentar novamente.'
      : 'Não foi possível preparar o envio. Tente novamente.'});
  } finally { clearTimeout(timer); }
}
