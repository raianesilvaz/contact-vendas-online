import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {JSDOM} from 'jsdom';

const now = '2026-01-10T15:00:00Z';
const before = minutes => new Date(Date.parse(now) - minutes * 60000).toISOString();
const send = (sent, failed, uncertain, lastSent, lastFailed) => ({sent, failed, uncertain, last_sent: lastSent, last_failed: lastFailed});
const healthy = () => ({
  measured_at: now, database_bytes: 460 * 1024 ** 2, sales_count: 10, profiles_count: 2, notifications_count: 3,
  storage: {whatsapp: 200 * 1024 ** 2, logs: 100 * 1024 ** 2},
  numbers: [{label: 'Número A', server: 'vps', state: 'open', last_signal: before(1), last_message: before(2)}],
  sends: {ai: send(50, 1, 0, before(1), before(60)), billing: send(0, 0, 0), post_sale: send(5, 0, 0, before(3))},
  routines: [{name: 'contact-billing-automatic', active: true, last_run: before(1), failed_24h: 0, late: false}]
});
async function open(data, role = 'admin', fetchReply = {ok: true}) {
  const html = fs.readFileSync('public/saude.html', 'utf8').replace(/<script[^>]*>[\s\S]*?<\/script>/g, '').replace(/<link[^>]*>/g, '');
  const dom = new JSDOM(html, {runScripts: 'outside-only', url: 'https://contact.test/saude'});
  const w = dom.window;
  w.setInterval = () => 0;
  w.authReady = Promise.resolve({profile: {role}});
  w.supabaseClient = {rpc: async () => data ? {data} : {error: {}}, auth: {getSession: async () => ({data: {session: {access_token: 't'}}})}};
  w.fetch = async () => ({ok: fetchReply.ok, status: 200, json: async () => fetchReply});
  w.eval(fs.readFileSync('public/saude.js', 'utf8'));
  await new Promise(resolve => setTimeout(resolve, 30));
  return w;
}

test('tudo normal: sem alertas e limite do plano Pro', async () => {
  const w = await open(healthy()), text = id => w.document.getElementById(id).textContent;
  assert.equal(text('summaryTitle'), 'Tudo funcionando');
  assert.equal(text('dbUsage'), '460 MB de 8 GB');
  assert.equal(text('numbersCount'), '1 de 1 conectados');
  assert.equal(w.document.getElementById('issues').hidden, true);
});
test('número "open" sem sinal recente não aparece como conectado', async () => {
  const data = healthy();
  data.numbers.push({label: 'Número B', server: 'render', state: 'open', last_signal: before(36), last_message: null});
  const w = await open(data);
  assert.match(w.document.getElementById('issues').textContent, /Número B: sem sinal do servidor Render.*há 36 min/);
  assert.equal(w.document.getElementById('healthSummary').dataset.level, 'bad');
});
test('envios: distingue falha atual de falha já recuperada', async () => {
  const {sendStatus} = (await open(healthy())).contactHealth;
  assert.equal(sendStatus(send(71, 11, 0, before(90), before(50))).text, 'Falhando');
  assert.equal(sendStatus(send(23, 18, 4, before(10), before(170))).text, 'Teve falhas, já voltou');
  assert.equal(sendStatus(send(0, 0, 0)).level, 'idle');
});
test('rotina parada, banco cheio e serviço fora viram alerta', async () => {
  const data = healthy();
  data.routines[0].late = true; data.database_bytes = 7.5 * 1024 ** 3;
  const text = (await open(data, 'admin', {ok: false, error: 'Falha X'})).document.getElementById('issues').textContent;
  assert.match(text, /Rotina parada: Cobrança automática/);
  assert.match(text, /94% do espaço usado/);
  assert.match(text, /OpenAI\) não respondeu/);
});
test('erro na consulta não mostra "tudo funcionando"', async () => {
  const w = await open(null);
  assert.equal(w.document.getElementById('summaryTitle').textContent, 'Não foi possível consultar os dados');
});
test('nome do número é escapado', async () => {
  const data = healthy(); data.numbers[0].label = '<img src=x>'; data.numbers[0].state = 'close';
  assert.equal((await open(data)).document.querySelectorAll('#numbers img,#issues img').length, 0);
});
