// Envio pelo canal oficial do WhatsApp (Meta Cloud API via Datafy): texto, imagem, áudio e documento.
// Mídia: sobe o arquivo em /{phone_number_id}/media e envia a mensagem com o id devolvido.
// Chamado depois que evolutionHealth validou a sessão, o perfil e a origem.
// Segredo (Cloudflare): DATAFY_TOKEN = token do canal na Datafy (sk_live_...).
const reply = (status, body) => Response.json(body, {status, headers: {'Cache-Control': 'no-store'}});
import {webmToOgg, oggChannels} from './opus-ogg.js';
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

// Regras da Meta para mídia (Cloud API): imagem JPEG/PNG até 5 MB; áudio até 16 MB (voz só Ogg/Opus mono);
// documento PDF, Word, Excel, PowerPoint ou TXT até 100 MB. Aqui ficam os mesmos limites dos números de QR
// (imagem e áudio 2 MB, documento 10 MB), que já cabem nos da Meta.
const DOC_TYPES = {'application/pdf': 'pdf', 'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx', 'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx', 'text/plain': 'txt'};
const MB = n => Math.ceil(n * 1048576 / 3) * 4 + 64; // tamanho do data URL em base64 para n MB
const fromBase64 = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));

// Valida a mídia e prepara o arquivo no formato que a Meta aceita. Devolve {error} ou a mídia pronta.
export function prepareMetaMedia(media, caption) {
  const data = String(media?.data || '');
  const match = /^data:([a-z0-9.+\/-]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(data);
  const mime = match?.[1] || '';
  if (media?.type === 'image') {
    if (!/^image\/(jpeg|png)$/.test(mime) || data.length > MB(2)) return {error: 'Envie uma imagem JPEG ou PNG de até 2 MB.'};
    if (caption.length > 1024) return {error: 'A legenda da imagem pode ter até 1.024 caracteres.'};
    return {kind: 'image', mime, bytes: fromBase64(match[2]), filename: 'imagem.' + (mime === 'image/png' ? 'png' : 'jpg'),
      label: '[Imagem]' + (caption ? ' ' + caption : '')};
  }
  if (media?.type === 'audio') {
    if (!/^audio\/(ogg|webm|mp4)$/.test(mime) || data.length > MB(2)) return {error: 'Áudio inválido ou maior que 2 MB.'};
    if (caption) return {error: 'O áudio vai sem texto. Envie a mensagem escrita separada.'};
    let bytes = fromBase64(match[2]);
    if (mime === 'audio/mp4') return {kind: 'audio', mime, bytes, filename: 'audio.m4a', voice: false, label: '[Áudio]'};
    let channels;
    if (mime === 'audio/webm') {
      // Chrome e Edge gravam em WebM: troca a embalagem para Ogg sem mexer no som.
      try { ({ogg: bytes, channels} = webmToOgg(bytes)); } catch { return {error: 'Não foi possível preparar o áudio. Grave de novo.'}; }
    } else channels = oggChannels(bytes);
    if (channels !== 1) return {error: 'O número oficial só aceita áudio gravado em mono. Grave de novo.'};
    return {kind: 'audio', mime: 'audio/ogg', bytes, filename: 'audio.ogg', voice: true, label: '[Áudio]'};
  }
  if (media?.type === 'document') {
    if (mime === 'text/csv') return {error: 'O número oficial não aceita CSV. Envie em Excel (XLSX) ou TXT.'};
    if (!DOC_TYPES[mime] || data.length > MB(10)) return {error: 'Envie PDF, Word, Excel ou TXT de até 10 MB.'};
    if (caption.length > 1024) return {error: 'A legenda do documento pode ter até 1.024 caracteres.'};
    const filename = (String(media.name || '').normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\.[A-Za-z0-9]{1,5}$/, '')
      .replace(/\s+/g, ' ').replace(/^[\s.]+|[\s.]+$/g, '').slice(0, 120) || 'documento') + '.' + DOC_TYPES[mime];
    return {kind: 'document', mime, bytes: fromBase64(match[2]), filename,
      label: '[Documento] ' + filename + (caption ? '\n' + caption : '')};
  }
  return {error: 'Tipo de mídia não suportado.'};
}


export async function sendMetaMessage(input, env, headers, fetchApi = fetch) {
  const caption = typeof input.message === 'string' ? input.message.trim() : '';
  const media = input.media ? prepareMetaMedia(input.media, caption) : null;
  if (media?.error) return reply(400, {error: media.error});
  // O que fica no histórico: o texto, ou a etiqueta da mídia ("[Imagem] legenda", "[Áudio]", "[Documento] nome").
  const message = media ? media.label : caption;
  if (!uuid.test(input.cycleId || '') || !uuid.test(input.requestId || '') || !message || message.length > 4096) {
    return reply(400, {error: 'Informe uma mensagem de até 4.096 caracteres e um atendimento válido.'});
  }
  const token = String(env.DATAFY_TOKEN || '').trim();
  if (!/^sk_live_[A-Za-z0-9_-]{8,}$/.test(token)) return reply(503, {error: 'Canal oficial ainda não configurado (token da Datafy).'});

  const base = String(env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const rpc = async (operation, extra = {}) => {
    const response = await fetchApi(`${base}/rest/v1/rpc/meta_attendance_send`, {
      method: 'POST', headers: {...headers, 'Content-Type': 'application/json'}, redirect: 'manual',
      body: JSON.stringify({p_conversation: input.cycleId, p_request: input.requestId, p_message: message, p_operation: operation,
        ...(media ? {p_type: media.kind} : {}), ...extra}),
    });
    if (!response.ok) throw Error('database');
    return response.json();
  };
  const done = (receipt, at) => reply(200, {ok: true, id: receipt || input.requestId, jid: 'meta|' + input.cycleId, body: message,
    // mediaType fica vazio: ver/ouvir a mídia do número oficial na tela ainda não existe, então a bolha mostra o texto.
    mediaType: null, direction: 'out', at});

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), media ? 45000 : 25000);
  let started = false, reserved = false;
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
    reserved = true;
    const auth = {Authorization: 'Bearer ' + token};
    const refuse = async (response, result) => {
      // A API respondeu com erro: a mensagem não saiu. Registra a falha (sem risco de duplicar).
      const detail = result?.error?.error_user_msg || result?.error?.message || ('HTTP ' + response.status);
      await rpc('failed', {p_error: String(detail).slice(0, 200)}).catch(() => {});
      const why = response.status === 401 ? 'Token da Datafy inválido.' : response.status === 402 ? 'Assinatura da Datafy inativa.'
        : result?.error?.code === 131047 ? 'A janela de 24 horas fechou. Use um template aprovado.'
        : result?.error?.code === 131053 ? 'A Meta recusou o arquivo (formato ou tamanho). Confira e tente outro.'
        : 'A Datafy recusou o envio: ' + String(detail).slice(0, 120);
      return reply(502, {error: why});
    };
    let content = {type: 'text', text: {preview_url: false, body: message}};
    if (media) {
      // 1) Sobe o arquivo na Meta (via Datafy). Se falhar, nada foi enviado ao cliente.
      const form = new FormData();
      form.append('messaging_product', 'whatsapp');
      form.append('type', media.mime);
      form.append('file', new Blob([media.bytes], {type: media.mime}), media.filename);
      const up = await fetchApi(`${DATAFY_BASE}/${job.phoneNumberId}/media`, {
        method: 'POST', redirect: 'manual', signal: controller.signal, headers: auth, body: form});
      const uploaded = await up.json().catch(() => null);
      if (!up.ok) return refuse(up, uploaded);
      const id = uploaded?.id;
      if (typeof id !== 'string' && typeof id !== 'number') {
        await rpc('failed', {p_error: 'Upload sem id da mídia'}).catch(() => {});
        return reply(502, {error: 'A Datafy não confirmou o arquivo. Tente novamente.'});
      }
      const ref = {id: String(id)};
      content = media.kind === 'image' ? {type: 'image', image: {...ref, ...(caption ? {caption} : {})}}
        : media.kind === 'audio' ? {type: 'audio', audio: {...ref, ...(media.voice ? {voice: true} : {})}}
        : {type: 'document', document: {...ref, filename: media.filename, ...(caption ? {caption} : {})}};
    }
    // 2) Envia a mensagem. Daqui em diante, sem confirmação, nunca reenviamos sozinhos.
    started = true;
    const upstream = await fetchApi(`${DATAFY_BASE}/${job.phoneNumberId}/messages`, {
      method: 'POST', redirect: 'manual', signal: controller.signal,
      headers: {...auth, 'Content-Type': 'application/json'},
      body: JSON.stringify({messaging_product: 'whatsapp', recipient_type: 'individual', to: String(job.to), ...content}),
    });
    const result = await upstream.json().catch(() => null);
    if (!upstream.ok) return refuse(upstream, result);
    const wamid = result?.messages?.[0]?.id;
    if (typeof wamid !== 'string') throw Error('unconfirmed');
    const saved = await rpc('sent', {p_wamid: wamid});
    if (!saved?.ok) throw Error('receipt');
    return done(wamid, saved.at || job.at);
  } catch {
    // Falhou antes de enviar a mensagem (ex.: upload do arquivo caiu): marca como falha, nada chegou ao cliente.
    if (reserved && !started) await rpc('failed', {p_error: 'Falha ao preparar o envio'}).catch(() => {});
    // Sem confirmação: a mensagem fica pendente (nunca reenviada automaticamente).
    return reply(503, {error: started ? 'Não foi possível confirmar o envio. Confira o histórico antes de tentar novamente.'
      : 'Não foi possível preparar o envio. Tente novamente.'});
  } finally { clearTimeout(timer); }
}
