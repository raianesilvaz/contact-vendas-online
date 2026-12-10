import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {metaWebhook, verifyDatafySignature} from '../worker/meta-webhook.js';
import {sendMetaMessage, DATAFY_BASE} from '../worker/meta-send.js';

const SECRET = 'whsec_test_secret_123';
const env = {
  SUPABASE_URL: 'https://loemekgsmzijuccekfei.supabase.co',
  SUPABASE_SECRET_KEY: 'secret-db-key',
  META_APP_SECRET: 'app-secret-test',
  DATAFY_WEBHOOK_SECRET: ' ' + SECRET + '\n',
  DATAFY_TOKEN: 'sk_live_abcdefgh12345678',
};
const now = () => Math.floor(Date.now() / 1000);
const datafySign = (ts, body, secret = SECRET) => 'sha256=' + createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex');
const payload = JSON.stringify({object: 'whatsapp_business_account', entry: [{id: '1', changes: [{field: 'messages', value: {
  metadata: {phone_number_id: '123456789'}, messages: [{from: '5511999990000', id: 'wamid.X', timestamp: '1796494856', type: 'text', text: {body: 'Oi'}}],
}}]}]});

test('assinatura Datafy: aceita a correta; recusa adulterada, secret errado, sem timestamp e entrega velha', async () => {
  const ts = String(now());
  const raw = new TextEncoder().encode(payload).buffer;
  assert.equal(await verifyDatafySignature(raw, datafySign(ts, payload), ts, SECRET), true);
  assert.equal(await verifyDatafySignature(raw, datafySign(ts, payload + ' '), ts, SECRET), false);
  assert.equal(await verifyDatafySignature(raw, datafySign(ts, payload, 'whsec_outro'), ts, SECRET), false);
  assert.equal(await verifyDatafySignature(raw, datafySign(ts, payload), '', SECRET), false);
  const old = String(now() - 600);
  assert.equal(await verifyDatafySignature(raw, datafySign(old, payload), old, SECRET), false);
  assert.equal(await verifyDatafySignature(raw, datafySign(ts, payload), ts, ''), false);
});

test('webhook: entrega da Datafy válida é gravada; inválida é recusada sem tocar no banco', async () => {
  const calls = [];
  const db = async (url, options) => { calls.push({url, body: JSON.parse(options.body)}); return Response.json({ok: true, event_id: 3}); };
  const ts = String(now());
  const ok = await metaWebhook(new Request('https://x.test/api/meta/webhook', {method: 'POST', body: payload,
    headers: {'x-datafy-signature-256': datafySign(ts, payload), 'x-datafy-timestamp': ts, 'x-datafy-delivery-id': 'd1'}}), env, db);
  assert.equal(ok.status, 200);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /meta_attendance_ingest$/);
  assert.equal(calls[0].body.p_payload.entry[0].changes[0].value.messages[0].text.body, 'Oi');
  const bad = await metaWebhook(new Request('https://x.test/api/meta/webhook', {method: 'POST', body: payload,
    headers: {'x-datafy-signature-256': datafySign(ts, payload, 'whsec_errado'), 'x-datafy-timestamp': ts}}), env, db);
  assert.equal(bad.status, 403);
  assert.equal(calls.length, 1);
});

const conv = '11111111-1111-4111-8111-111111111111';
const req = '22222222-2222-4222-8222-222222222222';
const headers = {authorization: 'Bearer user', apikey: 'pub'};
function fakeApi(reserve, datafy) {
  const calls = [];
  const api = async (url, options) => {
    const body = options.body ? JSON.parse(options.body) : null;
    calls.push({url, body, headers: options.headers});
    if (url.endsWith('/rpc/meta_attendance_send')) {
      if (body.p_operation === 'reserve') return Response.json(reserve);
      return Response.json({ok: true, at: '2026-12-06T18:00:00Z', receipt: body.p_wamid});
    }
    if (url.startsWith(DATAFY_BASE)) return datafy();
    throw Error('url inesperada ' + url);
  };
  return {api, calls};
}

test('envio: reserva, chama a Datafy com o token e registra o wamid', async () => {
  const {api, calls} = fakeApi({ok: true, shouldSend: true, phoneNumberId: '123456789', to: '5511999990000', at: 'x'},
    () => Response.json({messaging_product: 'whatsapp', messages: [{id: 'wamid.HBgMNTUxMTk5OTk5MDAwMBUCABEYEjA='}]}));
  const res = await sendMetaMessage({cycleId: conv, requestId: req, message: ' Olá! '}, env, headers, api);
  assert.equal(res.status, 200);
  const value = await res.json();
  assert.equal(value.id, 'wamid.HBgMNTUxMTk5OTk5MDAwMBUCABEYEjA=');
  assert.equal(value.body, 'Olá!');
  const send = calls.find(c => c.url.startsWith(DATAFY_BASE));
  assert.equal(send.url, DATAFY_BASE + '/123456789/messages');
  assert.equal(send.headers.Authorization, 'Bearer sk_live_abcdefgh12345678');
  assert.deepEqual(send.body, {messaging_product: 'whatsapp', recipient_type: 'individual', to: '5511999990000', type: 'text', text: {preview_url: false, body: 'Olá!'}});
  assert.deepEqual(calls.map(c => c.body?.p_operation).filter(Boolean), ['reserve', 'sent']);
  assert.equal(calls[0].headers.authorization, 'Bearer user'); // banco valida o atendente pela sessão dele
});

test('envio: janela fechada e conversa de outro atendente não chamam a Datafy', async () => {
  for (const [code, status] of [['window_closed', 409], ['not_owner', 403]]) {
    const {api, calls} = fakeApi({ok: false, code}, () => { throw Error('não deveria enviar'); });
    const res = await sendMetaMessage({cycleId: conv, requestId: req, message: 'Oi'}, env, headers, api);
    assert.equal(res.status, status);
    assert.equal(calls.some(c => c.url.startsWith(DATAFY_BASE)), false);
  }
});

test('envio: erro da Datafy registra falha; repetição do mesmo pedido não reenvia', async () => {
  const fail = fakeApi({ok: true, shouldSend: true, phoneNumberId: '123456789', to: '5511999990000'},
    () => Response.json({error: {code: 131047, message: 'Re-engagement message'}}, {status: 400}));
  const res = await sendMetaMessage({cycleId: conv, requestId: req, message: 'Oi'}, env, headers, fail.api);
  assert.equal(res.status, 502);
  assert.match((await res.json()).error, /24 horas/);
  assert.deepEqual(fail.calls.map(c => c.body?.p_operation).filter(Boolean), ['reserve', 'failed']);

  const dup = fakeApi({ok: true, shouldSend: false, code: 'duplicate', receipt: 'wamid.JAENVIADO123', at: 'x'}, () => { throw Error('não deveria enviar'); });
  const again = await sendMetaMessage({cycleId: conv, requestId: req, message: 'Oi'}, env, headers, dup.api);
  assert.equal(again.status, 200);
  assert.equal((await again.json()).id, 'wamid.JAENVIADO123');
});

test('envio: sem token configurado ou com mídia inválida é recusado antes de qualquer chamada', async () => {
  const {api, calls} = fakeApi({}, () => { throw Error('x'); });
  assert.equal((await sendMetaMessage({cycleId: conv, requestId: req, message: 'Oi'}, {...env, DATAFY_TOKEN: ''}, headers, api)).status, 503);
  assert.equal((await sendMetaMessage({cycleId: conv, requestId: req, message: 'Oi', media: {type: 'image'}}, env, headers, api)).status, 400);
  assert.equal(calls.length, 0);
});
