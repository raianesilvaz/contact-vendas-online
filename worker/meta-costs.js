// Teste (só administrador): a chave da Datafy consegue ler o relatório de custos da Meta (pricing_analytics)?
// Só leitura: não envia mensagem nem altera nada. Devolve o status de cada tentativa e um resumo do retorno.
import {DATAFY_BASE} from './meta-send.js';
const reply = (status, body) => Response.json(body, {status, headers: {'Cache-Control': 'no-store'}});

export function costAttempts(waba, start, end) {
  const dims = encodeURIComponent('["PRICING_CATEGORY","PRICING_TYPE"]');
  return [
    {label: 'campo pricing_analytics', url: `${DATAFY_BASE}/${waba}?fields=pricing_analytics.start(${start}).end(${end}).granularity(DAILY).dimensions(${dims})`},
    {label: 'rota /pricing_analytics', url: `${DATAFY_BASE}/${waba}/pricing_analytics?start=${start}&end=${end}&granularity=DAILY`},
  ];
}

export function summarize(status, data) {
  const error = data?.error ? String(data.error.message || data.error.error_user_msg || data.error.type || JSON.stringify(data.error)).slice(0, 200) : null;
  const block = data?.pricing_analytics || data;
  const rows = [];
  for (const d of Array.isArray(block?.data) ? block.data : []) for (const p of Array.isArray(d?.data_points) ? d.data_points : [d]) {
    if (p && (p.cost !== undefined || p.volume !== undefined)) rows.push({start: p.start, cost: p.cost, volume: p.volume, category: p.pricing_category, type: p.pricing_type});
  }
  return {status, ok: status >= 200 && status < 300 && !error, error, points: rows.length, sample: rows.slice(0, 10),
    keys: data && typeof data === 'object' ? Object.keys(data).slice(0, 10) : []};
}

export async function testMetaCosts(env, headers, fetchApi = fetch, now = Date.now()) {
  const token = String(env.DATAFY_TOKEN || '').trim();
  if (!/^sk_live_[A-Za-z0-9_-]{8,}$/.test(token)) return reply(503, {error: 'Token da Datafy não configurado.'});
  const base = String(env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const ch = await fetchApi(`${base}/rest/v1/rpc/meta_channels_admin`, {method: 'POST', redirect: 'manual', headers: {...headers, 'Content-Type': 'application/json'}, body: '{}'});
  if (!ch.ok) return reply(403, {error: 'Não foi possível ler os números oficiais.'});
  const channels = (await ch.json()).filter(c => /^[0-9]{5,30}$/.test(String(c.waba_id || '')));
  const end = Math.floor(now / 1000), start = end - 30 * 86400;
  const results = [];
  for (const c of channels) for (const a of costAttempts(c.waba_id, start, end)) {
    let status = 0, data = null;
    try {
      const r = await fetchApi(a.url, {method: 'GET', redirect: 'manual', headers: {Authorization: 'Bearer ' + token}, signal: AbortSignal.timeout(20000)});
      status = r.status; data = await r.json().catch(() => null);
    } catch (e) { data = {error: {message: 'Sem resposta da Datafy'}}; }
    results.push({channel: c.name, attempt: a.label, ...summarize(status, data)});
  }
  return reply(200, {ok: true, results});
}
