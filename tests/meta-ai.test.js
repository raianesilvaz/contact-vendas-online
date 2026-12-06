import test from 'node:test';
import assert from 'node:assert/strict';
import {inboundMessages, runMetaAi, withAdContext} from '../worker/meta-ai.js';
import {metaWebhook} from '../worker/meta-webhook.js';
import {DATAFY_BASE} from '../worker/meta-send.js';

const env = {SUPABASE_URL: 'https://loemekgsmzijuccekfei.supabase.co', SUPABASE_SECRET_KEY: 'secret-db-key',
  DATAFY_TOKEN: 'sk_live_abcdefgh12345678', OPENAI_API_KEY: 'sk-test', META_APP_SECRET: 'x'};
const noWait = async () => {};
const payload = {object: 'whatsapp_business_account', entry: [{id: '1', changes: [{field: 'messages', value: {
  metadata: {phone_number_id: '1301073559759957'},
  messages: [{from: '5514999990000', id: 'wamid.PRIMEIRA0001', type: 'text', text: {body: 'Oi'}},
             {from: '5514999990000', id: 'wamid.SEGUNDA00002', type: 'text', text: {body: 'Quero internet'}}]}}]}]};
const agent = {name: 'contact vendas', category: 'Vendas', prompt: 'Venda internet.', tone: 'Amigável'};

function fake({start, reserve = {ok: true, phoneNumberId: '1301073559759957', to: '5514999990000'}, model, datafy}) {
  const calls = [];
  const api = async (url, options) => {
    const body = options.body ? JSON.parse(options.body) : null;
    calls.push({url, body, headers: options.headers});
    if (url.endsWith('/rpc/meta_attendance_ai_start')) return Response.json(start(body));
    if (url.endsWith('/rpc/meta_attendance_ai_reply')) return Response.json(body.p_operation === 'reserve' ? reserve : {ok: true});
    if (url.endsWith('/rpc/meta_attendance_ai_usage')) return Response.json(true);
    if (url === 'https://api.openai.com/v1/responses') return Response.json({id: 'resp_1', model: 'gpt-4.1-mini', status: 'completed',
      usage: {input_tokens: 10, output_tokens: 5}, output: [{type: 'message', content: [{type: 'output_text', text: JSON.stringify(model)}]}]});
    if (url.startsWith(DATAFY_BASE)) return datafy();
    throw Error('url inesperada ' + url);
  };
  return {api, calls};
}
const emptyDetails = Object.fromEntries(['name','cpf','birth','mother','email','phone','phone2','cep','city','address','number','district','state','plan','due','autoDebit'].map(k => [k, '']));

test('lista as mensagens recebidas do payload com o número oficial', () => {
  assert.deepEqual(inboundMessages(payload), [
    {phoneNumberId: '1301073559759957', wamid: 'wamid.PRIMEIRA0001'},
    {phoneNumberId: '1301073559759957', wamid: 'wamid.SEGUNDA00002'}]);
  assert.deepEqual(inboundMessages({entry: [{changes: [{field: 'messages', value: {metadata: {phone_number_id: '1'}, statuses: [{id: 'x'}]}}]}]}), []);
});

test('IA responde a mensagem mais recente pela Datafy e registra o wamid', async () => {
  const {api, calls} = fake({
    start: b => b.p_wamid === 'wamid.SEGUNDA00002'
      ? {reply: true, message_id: 'm2', conversation_id: 'c1', agent_id: 'a1', agent, messages: [{direction: 'in', body: 'Oi'}, {direction: 'in', body: 'Quero internet'}]}
      : {reply: false, reason: 'superseded'},
    model: {action: 'reply', message: 'Olá! Qual o seu CEP?', summary: '', reason: '', details: emptyDetails},
    datafy: () => Response.json({messages: [{id: 'wamid.RESPOSTAIA123'}]}),
  });
  const results = await runMetaAi(inboundMessages(payload), env, api, noWait);
  assert.deepEqual(results.map(r => r.done), [true, false]);
  const send = calls.find(c => c.url.startsWith(DATAFY_BASE));
  assert.equal(send.url, DATAFY_BASE + '/1301073559759957/messages');
  assert.equal(send.headers.Authorization, 'Bearer sk_live_abcdefgh12345678');
  assert.equal(send.body.to, '5514999990000');
  assert.equal(send.body.text.body, 'Olá! Qual o seu CEP?');
  const ops = calls.filter(c => c.url.endsWith('/meta_attendance_ai_reply')).map(c => c.body.p_operation);
  assert.deepEqual(ops, ['reserve', 'sent']);
  assert.equal(calls.find(c => c.body?.p_operation === 'sent').body.p_wamid, 'wamid.RESPOSTAIA123');
  assert.equal(calls.filter(c => c.url.startsWith(DATAFY_BASE)).length, 1);
  assert.equal(calls.find(c => c.url.endsWith('/meta_attendance_ai_usage')).body.p_agent, 'a1');
  // O historico do banco vai para o modelo.
  const openai = calls.find(c => c.url.includes('openai'));
  assert.deepEqual(openai.body.input, [{role: 'user', content: 'Oi'}, {role: 'user', content: 'Quero internet'}]);
});

test('sem permissão do banco (humano assumiu, sem agente...) não chama a IA nem a Datafy', async () => {
  const {api, calls} = fake({start: () => ({reply: false, reason: 'human_handler'}), model: {}, datafy: () => { throw Error('x'); }});
  const results = await runMetaAi(inboundMessages(payload), env, api, noWait);
  assert.deepEqual(results.map(r => r.reason), ['human_handler', 'human_handler']);
  assert.equal(calls.some(c => c.url.includes('openai') || c.url.startsWith(DATAFY_BASE)), false);
});

test('reserva recusada (cliente mandou outra mensagem) não envia; erro da Datafy registra falha', async () => {
  const start = () => ({reply: true, message_id: 'm2', agent_id: 'a1', agent, messages: [{direction: 'in', body: 'Oi'}]});
  const model = {action: 'reply', message: 'Olá!', summary: '', reason: '', details: emptyDetails};
  const late = fake({start, model, reserve: {ok: false, code: 'superseded'}, datafy: () => { throw Error('x'); }});
  await runMetaAi([inboundMessages(payload)[1]], env, late.api, noWait);
  assert.equal(late.calls.some(c => c.url.startsWith(DATAFY_BASE)), false);

  const bad = fake({start, model, datafy: () => Response.json({error: {code: 131047, message: 'Re-engagement'}}, {status: 400})});
  const [r] = await runMetaAi([inboundMessages(payload)[1]], env, bad.api, noWait);
  assert.equal(r.reason, 'send_failed');
  assert.deepEqual(bad.calls.filter(c => c.url.endsWith('/meta_attendance_ai_reply')).map(c => c.body.p_operation), ['reserve', 'failed']);
});

test('pedido para humano: envia o aviso de transferência e manda o resumo para o banco', async () => {
  const {api, calls} = fake({
    start: () => ({reply: true, message_id: 'm2', agent_id: 'a1', agent, messages: [{direction: 'in', body: 'Quero falar com atendente'}]}),
    model: {action: 'transfer', message: 'x', summary: 'Cliente pediu humano', reason: 'atendimento_humano', details: emptyDetails},
    datafy: () => Response.json({messages: [{id: 'wamid.TRANSFERE1234'}]}),
  });
  const [r] = await runMetaAi([inboundMessages(payload)[1]], env, api, noWait);
  assert.equal(r.action, 'transfer');
  const reserve = calls.find(c => c.body?.p_operation === 'reserve').body;
  assert.equal(reserve.p_action, 'transfer');
  assert.equal(reserve.p_summary, 'Cliente pediu humano');
  assert.ok(reserve.p_body.length > 0);
});

test('sem token da Datafy ou da OpenAI a IA não roda', async () => {
  const {api, calls} = fake({start: () => { throw Error('x'); }});
  assert.deepEqual(await runMetaAi(inboundMessages(payload), {...env, DATAFY_TOKEN: ''}, api, noWait), []);
  assert.deepEqual(await runMetaAi(inboundMessages(payload), {...env, OPENAI_API_KEY: ''}, api, noWait), []);
  assert.equal(calls.length, 0);
});

test('webhook: responde 200 na hora e agenda a IA só quando há mensagem nova', async () => {
  const {createHmac} = await import('node:crypto');
  const raw = JSON.stringify(payload);
  const sig = 'sha256=' + createHmac('sha256', 'app').update(raw).digest('hex');
  for (const [messagesNew, expected] of [[2, 1], [0, 0]]) {
    const scheduled = [];
    const db = async () => Response.json({ok: true, event_id: 1, messages_new: messagesNew});
    const res = await metaWebhook(new Request('https://x.test/api/meta/webhook', {method: 'POST', body: raw, headers: {'x-hub-signature-256': sig}}),
      {...env, META_APP_SECRET: 'app', OPENAI_API_KEY: ''}, db, {waitUntil: p => scheduled.push(p)});
    assert.equal(res.status, 200);
    assert.equal(scheduled.length, expected);
    await Promise.all(scheduled);
  }
});

test('anúncio de origem vai para a IA como conhecimento; sem anúncio nada muda', async () => {
  assert.equal(withAdContext(agent, null), agent);
  const withAd = withAdContext({...agent, knowledge: 'Base'}, {headline: 'Internet 600 megas', body: 'Plano  Premium\n+ Globoplay'});
  assert.match(withAd.knowledge, /^Base\n\n/);
  assert.match(withAd.knowledge, /Título: "Internet 600 megas"/);
  assert.match(withAd.knowledge, /Texto: "Plano Premium \+ Globoplay"/);
  const {api, calls} = fake({
    start: () => ({reply: true, message_id: 'm2', agent_id: 'a1', agent, messages: [{direction: 'in', body: 'Oi'}], ad: {headline: 'Promo 600 megas'}}),
    model: {action: 'reply', message: 'Oi!', summary: '', reason: '', details: emptyDetails},
    datafy: () => Response.json({messages: [{id: 'wamid.RESPOSTAIA999'}]}),
  });
  await runMetaAi([inboundMessages(payload)[1]], env, api, noWait);
  assert.match(calls.find(c => c.url.includes('openai')).body.instructions, /Promo 600 megas/);
});
