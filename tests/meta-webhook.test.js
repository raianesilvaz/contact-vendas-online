import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {metaWebhook, verifySignature} from '../worker/meta-webhook.js';

const env = {
  SUPABASE_URL: 'https://loemekgsmzijuccekfei.supabase.co/',
  SUPABASE_SECRET_KEY: ' secret-db-key\n',
  META_APP_SECRET: 'app-secret-test',
  META_VERIFY_TOKEN: 'verify-token-test',
};
const payload = {
  object: 'whatsapp_business_account',
  entry: [{id: '1011678455349366', changes: [{field: 'messages', value: {
    messaging_product: 'whatsapp',
    metadata: {display_phone_number: '15551945234', phone_number_id: '1396518613551845'},
    contacts: [{profile: {name: 'Cliente'}, wa_id: '5511999990000', user_id: 'BR.1'}],
    messages: [{from: '5511999990000', from_user_id: 'BR.1', id: 'wamid.TEST', timestamp: '1796494856', text: {body: 'Oi'}, type: 'text'}],
  }}]}],
};
const sign = (body, secret = env.META_APP_SECRET) => 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');
const post = (body, headers = {}) => new Request('https://x.test/api/meta/webhook', {method: 'POST', body, headers: {'x-hub-signature-256': sign(body), ...headers}});
const dbOk = (calls) => async (url, options) => {
  calls.push({url, options, body: JSON.parse(options.body)});
  return Response.json({ok: true, event_id: 7, messages_new: 1});
};

test('GET com token correto devolve o challenge; token errado e modo errado sao recusados', async () => {
  const get = (q) => metaWebhook(new Request('https://x.test/api/meta/webhook?' + q), env);
  const ok = await get('hub.mode=subscribe&hub.verify_token=verify-token-test&hub.challenge=12345');
  assert.equal(ok.status, 200);
  assert.equal(await ok.text(), '12345');
  assert.equal((await get('hub.mode=subscribe&hub.verify_token=errado&hub.challenge=1')).status, 403);
  assert.equal((await get('hub.mode=unsubscribe&hub.verify_token=verify-token-test&hub.challenge=1')).status, 403);
  assert.equal((await metaWebhook(new Request('https://x.test/api/meta/webhook?hub.mode=subscribe&hub.verify_token=x&hub.challenge=1'), {})).status, 403);
});

test('assinatura: aceita a correta e rejeita adulterada, ausente ou malformada', async () => {
  const body = new TextEncoder().encode('{"a":1}');
  assert.equal(await verifySignature(body, sign('{"a":1}'), env.META_APP_SECRET), true);
  assert.equal(await verifySignature(body, sign('{"a":2}'), env.META_APP_SECRET), false);
  assert.equal(await verifySignature(body, sign('{"a":1}', 'outro'), env.META_APP_SECRET), false);
  assert.equal(await verifySignature(body, null, env.META_APP_SECRET), false);
  assert.equal(await verifySignature(body, 'sha256=xyz', env.META_APP_SECRET), false);
  assert.equal(await verifySignature(body, sign('{"a":1}'), ''), false);
});

test('POST assinado grava no banco com a chave de servidor e responde 200', async () => {
  const calls = [];
  const body = JSON.stringify(payload);
  const res = await metaWebhook(post(body), env, dbOk(calls));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {ok: true, stored: true, processed: true});
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://loemekgsmzijuccekfei.supabase.co/rest/v1/rpc/meta_attendance_ingest');
  assert.equal(calls[0].options.headers.apikey, 'secret-db-key');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer secret-db-key');
  assert.deepEqual(calls[0].body, {p_payload: payload});
});

test('POST sem assinatura valida nunca chega ao banco', async () => {
  const calls = [];
  const body = JSON.stringify(payload);
  for (const headers of [{'x-hub-signature-256': sign(body, 'outro')}, {'x-hub-signature-256': ''}]) {
    const res = await metaWebhook(post(body, headers), env, dbOk(calls));
    assert.equal(res.status, 403);
  }
  const semHeader = new Request('https://x.test/api/meta/webhook', {method: 'POST', body});
  assert.equal((await metaWebhook(semHeader, env, dbOk(calls))).status, 403);
  assert.equal(calls.length, 0);
});

test('corpo alterado depois de assinado e recusado', async () => {
  const calls = [];
  const signed = JSON.stringify(payload);
  const res = await metaWebhook(post(signed.replace('Oi', 'Hack'), {'x-hub-signature-256': sign(signed)}), env, dbOk(calls));
  assert.equal(res.status, 403);
  assert.equal(calls.length, 0);
});

test('falha ou queda do banco responde 503 para a Meta reenviar o evento', async () => {
  const body = JSON.stringify(payload);
  assert.equal((await metaWebhook(post(body), env, async () => new Response('x', {status: 500}))).status, 503);
  assert.equal((await metaWebhook(post(body), env, async () => { throw Error('network'); })).status, 503);
});

test('evento gravado mas com erro de processamento responde 200 (sem reenvio infinito)', async () => {
  const body = JSON.stringify(payload);
  const res = await metaWebhook(post(body), env, async () => Response.json({ok: false, code: 'process_failed', event_id: 9}));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {ok: true, stored: true, processed: false});
});

test('JSON invalido, objeto de outro produto, metodo e tamanho', async () => {
  const calls = [];
  assert.equal((await metaWebhook(post('nao e json'), env, dbOk(calls))).status, 400);
  const other = JSON.stringify({object: 'instagram', entry: []});
  const ignored = await metaWebhook(post(other), env, dbOk(calls));
  assert.equal(ignored.status, 200);
  assert.equal((await ignored.json()).ignored, true);
  assert.equal((await metaWebhook(new Request('https://x.test/api/meta/webhook', {method: 'PUT'}), env)).status, 405);
  const big = 'x'.repeat(1024 * 1024 + 1);
  assert.equal((await metaWebhook(post(big), env, dbOk(calls))).status, 413);
  assert.equal(calls.length, 0);
});
