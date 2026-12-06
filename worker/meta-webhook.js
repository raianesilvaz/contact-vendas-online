// Webhook da WhatsApp Cloud API (Meta). Fase 1: recebimento.
//   GET  /api/meta/webhook  -> verificacao de assinatura do webhook (hub.challenge)
//   POST /api/meta/webhook  -> valida a assinatura, grava o evento e processa no banco
// Segredos (Cloudflare): META_APP_SECRET, META_VERIFY_TOKEN, SUPABASE_SECRET_KEY.
// Via Datafy: DATAFY_WEBHOOK_SECRET (whsec_... da aba Webhooks do número). O payload é o mesmo da Meta.
import {inboundMessages, runMetaAi} from './meta-ai.js';
const MAX_BODY_BYTES = 1024 * 1024;
const encoder = new TextEncoder();
const text = (status, body) => new Response(body, {status, headers: {'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store'}});
const json = (status, body) => Response.json(body, {status, headers: {'Cache-Control': 'no-store'}});

async function digest(value) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
}

// Comparacao sem vazar o tamanho nem o ponto da diferenca.
async function safeEqual(a, b) {
  const [x, y] = await Promise.all([digest(String(a)), digest(String(b))]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

// X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(corpo bruto, App Secret).
export async function verifySignature(rawBody, header, appSecret) {
  if (!appSecret || typeof header !== 'string' || !header.startsWith('sha256=')) return false;
  const hex = header.slice(7);
  if (!/^[0-9a-f]{64}$/i.test(hex)) return false;
  const key = await crypto.subtle.importKey('raw', encoder.encode(appSecret), {name: 'HMAC', hash: 'SHA-256'}, false, ['verify']);
  return crypto.subtle.verify('HMAC', key, hexToBytes(hex), rawBody);
}

// Entregas da Datafy: x-datafy-signature-256 = "sha256=" + HMAC-SHA256("{timestamp}.{corpo bruto}", whsec_...).
// Recusa entregas com mais de 5 minutos (protege contra reenvio de requisição capturada).
export async function verifyDatafySignature(rawBody, header, timestamp, secret, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!secret || typeof header !== 'string' || !header.startsWith('sha256=')) return false;
  if (!/^[0-9]{9,11}$/.test(String(timestamp || '')) || Math.abs(nowSeconds - Number(timestamp)) > 300) return false;
  const hex = header.slice(7);
  if (!/^[0-9a-f]{64}$/i.test(hex)) return false;
  const prefix = encoder.encode(timestamp + '.');
  const body = new Uint8Array(rawBody);
  const signed = new Uint8Array(prefix.length + body.length);
  signed.set(prefix); signed.set(body, prefix.length);
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), {name: 'HMAC', hash: 'SHA-256'}, false, ['verify']);
  return crypto.subtle.verify('HMAC', key, hexToBytes(hex), signed);
}

export async function metaWebhook(request, env, fetchApi = fetch, ctx = null) {
  const url = new URL(request.url);

  if (request.method === 'GET') {
    const token = url.searchParams.get('hub.verify_token') || '';
    const challenge = url.searchParams.get('hub.challenge') || '';
    if (url.searchParams.get('hub.mode') === 'subscribe' && env.META_VERIFY_TOKEN && challenge
      && await safeEqual(token, env.META_VERIFY_TOKEN)) return text(200, challenge);
    return text(403, 'Forbidden');
  }
  if (request.method !== 'POST') return json(405, {error: 'Method not allowed'});

  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > MAX_BODY_BYTES) return json(413, {error: 'Payload too large'});
  const raw = await request.arrayBuffer();
  if (raw.byteLength > MAX_BODY_BYTES) return json(413, {error: 'Payload too large'});

  const datafySignature = request.headers.get('x-datafy-signature-256');
  const valid = datafySignature
    ? await verifyDatafySignature(raw, datafySignature, request.headers.get('x-datafy-timestamp'), String(env.DATAFY_WEBHOOK_SECRET || '').trim())
    : await verifySignature(raw, request.headers.get('x-hub-signature-256'), env.META_APP_SECRET);
  if (!valid) return json(403, {error: 'Invalid signature'});

  let payload;
  try { payload = JSON.parse(new TextDecoder().decode(raw)); } catch { return json(400, {error: 'Invalid JSON'}); }
  // Eventos de outros produtos da Meta: confirma o recebimento e ignora.
  if (payload?.object !== 'whatsapp_business_account') return json(200, {ok: true, ignored: true});

  let response;
  try {
    response = await fetchApi(`${env.SUPABASE_URL.trim().replace(/\/+$/, '')}/rest/v1/rpc/meta_attendance_ingest`, {
      method: 'POST',
      headers: {
        apikey: env.SUPABASE_SECRET_KEY.trim(),
        Authorization: `Bearer ${env.SUPABASE_SECRET_KEY.trim()}`,
        'Content-Type': 'application/json',
      },
      redirect: 'manual',
      body: JSON.stringify({p_payload: payload}),
    });
  } catch {
    // Sem resposta do banco: erro 5xx faz a Meta reenviar o evento depois.
    return json(503, {error: 'Database unavailable'});
  }
  if (!response.ok) return json(503, {error: 'Database error'});

  const result = await response.json().catch(() => null);
  // Mensagem nova de cliente: a IA do canal responde depois de confirmar o recebimento.
  if (result?.ok && Number(result.messages_new) > 0 && ctx?.waitUntil) {
    ctx.waitUntil(runMetaAi(inboundMessages(payload), env, fetchApi).catch(() => {}));
  }
  // ok:false = evento ja gravado com o erro (reprocessavel); responder 200 evita reenvio infinito.
  return json(200, {ok: true, stored: Boolean(result?.event_id), processed: Boolean(result?.ok)});
}
