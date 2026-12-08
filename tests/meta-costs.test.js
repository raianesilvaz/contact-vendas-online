import test from 'node:test';
import assert from 'node:assert/strict';
import {costAttempts, summarize, testMetaCosts} from '../worker/meta-costs.js';

test('monta as consultas de custo pela Datafy', () => {
  const [a, b] = costAttempts('998134186668731', 100, 200);
  assert.match(a.url, /\/998134186668731\?fields=pricing_analytics\.start\(100\)\.end\(200\)\.granularity\(DAILY\)/);
  assert.match(b.url, /\/998134186668731\/pricing_analytics\?start=100&end=200/);
});

test('resume custos e erros sem expor o restante', () => {
  const ok = summarize(200, {pricing_analytics: {data: [{data_points: [{start: 1, end: 2, volume: 3, cost: 0.5, pricing_category: 'MARKETING', pricing_type: 'REGULAR'}]}]}, id: 'x'});
  assert.equal(ok.ok, true); assert.equal(ok.points, 1); assert.equal(ok.sample[0].cost, 0.5);
  const fail = summarize(403, {error: {message: 'Permission denied'}});
  assert.equal(fail.ok, false); assert.equal(fail.error, 'Permission denied');
});

test('teste só lê: GET na Datafy com o token, sem enviar mensagens', async () => {
  const calls = [];
  const api = async (url, opt = {}) => {
    calls.push({url, opt});
    if (url.endsWith('/rpc/meta_channels_admin')) return Response.json([{name: 'Anúncio 1', waba_id: '998134186668731'}]);
    return Response.json({error: {message: 'Unsupported get request'}}, {status: 400});
  };
  const res = await testMetaCosts({DATAFY_TOKEN: 'sk_live_abcdefgh12345678', SUPABASE_URL: 'https://x.supabase.co'}, {authorization: 'Bearer u'}, api, 1e12);
  const body = await res.json();
  assert.equal(body.results.length, 2);
  assert.equal(body.results[0].ok, false);
  const datafy = calls.filter(c => c.url.includes('datafyapi'));
  assert.ok(datafy.every(c => c.opt.method === 'GET' && c.opt.headers.Authorization === 'Bearer sk_live_abcdefgh12345678'));
  assert.ok(!calls.some(c => c.url.includes('/messages')));
});
