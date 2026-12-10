import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sendMetaMessage, DATAFY_BASE} from '../worker/meta-send.js';
import {webmToOgg, oggChannels} from '../worker/opus-ogg.js';

// Gravações reais do Chromium (MediaRecorder, 3 s, audio/webm;codecs=opus), como o navegador do atendente produz.
const monoWebm = readFileSync(new URL('./fixtures/chrome-mono.webm', import.meta.url));
const stereoWebm = readFileSync(new URL('./fixtures/chrome-stereo.webm', import.meta.url));
const dataUrl = (mime, bytes) => 'data:' + mime + ';base64,' + Buffer.from(bytes).toString('base64');

const env = {SUPABASE_URL: 'https://db.example.invalid', DATAFY_TOKEN: 'sk_live_abcdefgh12345678'};
const headers = {authorization: 'Bearer user', apikey: 'pub'};
const conv = '11111111-1111-4111-8111-111111111111';
const req = '22222222-2222-4222-8222-222222222222';
const job = {ok: true, shouldSend: true, phoneNumberId: '123456789', to: '5511999990000', at: 'x'};

function fakeApi({reserve = job, upload = () => Response.json({id: '998877'}),
  send = () => Response.json({messages: [{id: 'wamid.HBgMNTUxMTk5OTk5MDAwMBUCABEYEjA='}]})} = {}) {
  const calls = [];
  const api = async (url, options) => {
    if (url.endsWith('/rpc/meta_attendance_send')) {
      const body = JSON.parse(options.body);
      calls.push({kind: 'rpc', body});
      return Response.json(body.p_operation === 'reserve' ? reserve : {ok: true, at: 'y'});
    }
    if (url === DATAFY_BASE + '/123456789/media') {
      const form = options.body;
      const file = form.get('file');
      calls.push({kind: 'upload', headers: options.headers, product: form.get('messaging_product'), type: form.get('type'),
        name: file.name, bytes: new Uint8Array(await file.arrayBuffer())});
      return upload();
    }
    if (url === DATAFY_BASE + '/123456789/messages') {
      calls.push({kind: 'send', body: JSON.parse(options.body)});
      return send();
    }
    throw Error('url inesperada ' + url);
  };
  return {api, calls};
}
const ops = calls => calls.filter(c => c.kind === 'rpc').map(c => c.body.p_operation);

// Lê as páginas de um Ogg e confere a soma de verificação (CRC) de cada uma.
function oggPages(bytes) {
  const crcTable = Array.from({length: 256}, (_, i) => { let r = i << 24; for (let j = 0; j < 8; j++) r = r & 0x80000000 ? (r << 1) ^ 0x04C11DB7 : r << 1; return r >>> 0; });
  const pages = [];
  let pos = 0;
  while (pos < bytes.length) {
    assert.equal(Buffer.from(bytes.subarray(pos, pos + 4)).toString(), 'OggS');
    const n = bytes[pos + 26];
    const len = 27 + n + bytes.subarray(pos + 27, pos + 27 + n).reduce((a, b) => a + b, 0);
    const page = Uint8Array.from(bytes.subarray(pos, pos + len));
    const view = new DataView(page.buffer);
    const crc = view.getUint32(22, true);
    view.setUint32(22, 0, true);
    let c = 0; for (const b of page) c = ((c << 8) ^ crcTable[((c >>> 24) ^ b) & 0xFF]) >>> 0;
    assert.equal(c, crc, 'CRC da página');
    pages.push({flags: page[5], granule: view.getUint32(6, true), segments: n});
    pos += len;
  }
  return pages;
}

test('áudio do Chrome (WebM) vira Ogg/Opus válido, mono, sem perder pacotes', () => {
  const {ogg, channels} = webmToOgg(monoWebm);
  assert.equal(channels, 1);
  assert.equal(oggChannels(ogg), 1);
  const pages = oggPages(ogg);
  assert.equal(pages[0].flags, 0x02); // início do fluxo
  assert.equal(pages.at(-1).flags, 0x04); // fim do fluxo
  for (let i = 3; i < pages.length; i++) assert.ok(pages[i].granule > pages[i - 1].granule);
  // 3 s a 48 kHz: cerca de 144 mil amostras.
  assert.ok(pages.at(-1).granule > 120000 && pages.at(-1).granule < 160000, String(pages.at(-1).granule));
  assert.equal(webmToOgg(stereoWebm).channels, 2);
});

test('imagem: sobe o arquivo na Datafy e envia com o id e a legenda; grava "[Imagem] legenda"', async () => {
  const jpeg = Uint8Array.from([0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3, 0xFF, 0xD9]);
  const {api, calls} = fakeApi();
  const res = await sendMetaMessage({cycleId: conv, requestId: req, message: ' Veja o plano ', media: {type: 'image', data: dataUrl('image/jpeg', jpeg)}}, env, headers, api);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).body, '[Imagem] Veja o plano');
  const reserve = calls[0].body;
  assert.equal(reserve.p_type, 'image');
  assert.equal(reserve.p_message, '[Imagem] Veja o plano');
  const up = calls.find(c => c.kind === 'upload');
  assert.equal(up.headers.Authorization, 'Bearer sk_live_abcdefgh12345678');
  assert.equal(up.product, 'whatsapp');
  assert.equal(up.type, 'image/jpeg');
  assert.equal(up.name, 'imagem.jpg');
  assert.deepEqual([...up.bytes], [...jpeg]);
  assert.deepEqual(calls.find(c => c.kind === 'send').body, {messaging_product: 'whatsapp', recipient_type: 'individual',
    to: '5511999990000', type: 'image', image: {id: '998877', caption: 'Veja o plano'}});
  assert.deepEqual(ops(calls), ['reserve', 'sent']);
});

test('áudio gravado no Chrome: converte para Ogg e envia como mensagem de voz', async () => {
  const {api, calls} = fakeApi();
  const res = await sendMetaMessage({cycleId: conv, requestId: req, message: '', media: {type: 'audio', data: dataUrl('audio/webm', monoWebm)}}, env, headers, api);
  assert.equal(res.status, 200);
  assert.equal(calls[0].body.p_message, '[Áudio]');
  assert.equal(calls[0].body.p_type, 'audio');
  const up = calls.find(c => c.kind === 'upload');
  assert.equal(up.type, 'audio/ogg');
  assert.equal(up.name, 'audio.ogg');
  assert.equal(oggChannels(up.bytes), 1);
  assert.deepEqual(calls.find(c => c.kind === 'send').body.audio, {id: '998877', voice: true});
});

test('áudio do Safari (MP4) vai como arquivo de áudio comum', async () => {
  const {api, calls} = fakeApi();
  const res = await sendMetaMessage({cycleId: conv, requestId: req, message: '', media: {type: 'audio', data: dataUrl('audio/mp4', [0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70])}}, env, headers, api);
  assert.equal(res.status, 200);
  assert.equal(calls.find(c => c.kind === 'upload').name, 'audio.m4a');
  assert.deepEqual(calls.find(c => c.kind === 'send').body.audio, {id: '998877'});
});

test('documento PDF: envia com nome limpo e legenda; grava "[Documento] nome"', async () => {
  const {api, calls} = fakeApi();
  const res = await sendMetaMessage({cycleId: conv, requestId: req, message: 'Contrato', media: {type: 'document', name: 'Contrato: cliente/final.PDF',
    data: dataUrl('application/pdf', Buffer.from('%PDF-1.4 teste'))}}, env, headers, api);
  assert.equal(res.status, 200);
  assert.equal(calls[0].body.p_message, '[Documento] Contrato cliente final.pdf\nContrato');
  assert.equal(calls.find(c => c.kind === 'upload').type, 'application/pdf');
  assert.deepEqual(calls.find(c => c.kind === 'send').body.document, {id: '998877', filename: 'Contrato cliente final.pdf', caption: 'Contrato'});
});

test('recusa antes de qualquer chamada: CSV, WebP, áudio estéreo, áudio com texto e arquivo grande', async () => {
  const cases = [
    [{type: 'document', name: 'a.csv', data: dataUrl('text/csv', Buffer.from('a,b'))}, '', /CSV/],
    [{type: 'image', data: dataUrl('image/webp', [1, 2, 3])}, '', /JPEG ou PNG/],
    [{type: 'audio', data: dataUrl('audio/webm', stereoWebm)}, '', /mono/],
    [{type: 'audio', data: dataUrl('audio/webm', monoWebm)}, 'oi', /sem texto/],
    [{type: 'audio', data: dataUrl('audio/webm', Buffer.from('não é áudio'))}, '', /Grave de novo/],
    [{type: 'image', data: dataUrl('image/png', Buffer.alloc(2200000))}, '', /2 MB/],
    [{type: 'video', data: dataUrl('video/mp4', [1])}, '', /não suportado/],
  ];
  for (const [media, message, why] of cases) {
    const {api, calls} = fakeApi();
    const res = await sendMetaMessage({cycleId: conv, requestId: req, message, media}, env, headers, api);
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, why);
    assert.equal(calls.length, 0);
  }
});

test('regras do número oficial valem para mídia: janela de 24 h fechada não sobe nem envia nada', async () => {
  const {api, calls} = fakeApi({reserve: {ok: false, code: 'window_closed'}});
  const res = await sendMetaMessage({cycleId: conv, requestId: req, message: '', media: {type: 'image', data: dataUrl('image/png', [1, 2, 3])}}, env, headers, api);
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /24 horas/);
  assert.deepEqual(calls.map(c => c.kind), ['rpc']);
});

test('falha no upload: registra a falha e não envia a mensagem', async () => {
  const {api, calls} = fakeApi({upload: () => Response.json({error: {code: 131053, message: 'Media upload error'}}, {status: 400})});
  const res = await sendMetaMessage({cycleId: conv, requestId: req, message: '', media: {type: 'image', data: dataUrl('image/png', [1, 2, 3])}}, env, headers, api);
  assert.equal(res.status, 502);
  assert.match((await res.json()).error, /recusou o arquivo/);
  assert.deepEqual(ops(calls), ['reserve', 'failed']);
  assert.equal(calls.some(c => c.kind === 'send'), false);

  const down = fakeApi({upload: () => { throw Error('rede'); }});
  const r2 = await sendMetaMessage({cycleId: conv, requestId: req, message: '', media: {type: 'image', data: dataUrl('image/png', [1, 2, 3])}}, env, headers, down.api);
  assert.equal(r2.status, 503);
  assert.deepEqual(ops(down.calls), ['reserve', 'failed']);
});

test('texto continua igual (sem p_type, compatível com o banco atual)', async () => {
  const {api, calls} = fakeApi();
  const res = await sendMetaMessage({cycleId: conv, requestId: req, message: 'Oi'}, env, headers, api);
  assert.equal(res.status, 200);
  assert.equal('p_type' in calls[0].body, false);
  assert.equal(calls.some(c => c.kind === 'upload'), false);
});
