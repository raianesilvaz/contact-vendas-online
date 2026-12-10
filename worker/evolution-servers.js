// Servidores da Evolution (WhatsApp por QR Code).
// - render: o servidor atual no Render (padrão para tudo que já existe).
// - vps: servidor de teste numa VPS própria. Só existe quando EVOLUTION_VPS_URL
//   e EVOLUTION_VPS_API_KEY estão configurados no Worker.
// Os dois gravam no mesmo Supabase, cada um com o seu DATABASE_CONNECTION_CLIENT_NAME,
// então cada servidor só enxerga e conecta os próprios números.
export const RENDER_EVOLUTION_URL = 'https://contact-evolution.onrender.com';

export function evolutionServer(env, id = 'render') {
  if (id === 'vps') {
    const base = String(env.EVOLUTION_VPS_URL || '').trim().replace(/\/+$/, '');
    const key = String(env.EVOLUTION_VPS_API_KEY || '').trim();
    if (!/^https:\/\/[a-z0-9.-]+(:\d{2,5})?$/i.test(base) || !key) return null;
    return {id: 'vps', base, key};
  }
  return {id: 'render', base: RENDER_EVOLUTION_URL, key: String(env.EVOLUTION_API_KEY || '').trim()};
}

const owners = new Map();
const OWNER_TTL = 5 * 60 * 1000;

// Descobre em qual servidor está um número. Sem VPS configurada, é sempre o Render.
// Pergunta à VPS se ela tem o número; se ela não tem (404), é do Render.
// Se a VPS não responder, cai no Render sem guardar a resposta.
export async function evolutionServerFor(env, instance, fetchApi = fetch) {
  const render = evolutionServer(env, 'render');
  const vps = evolutionServer(env, 'vps');
  if (!vps || !instance) return render;
  const known = owners.get(instance);
  if (known && known.until > Date.now()) return known.id === 'vps' ? vps : render;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetchApi(vps.base + '/instance/connectionState/' + encodeURIComponent(instance), {
      headers: {apikey: vps.key, Accept: 'application/json'}, redirect: 'manual', signal: controller.signal
    });
    if (!response.ok && response.status !== 404) return render;
    const id = response.ok ? 'vps' : 'render';
    owners.set(instance, {id, until: Date.now() + OWNER_TTL});
    return id === 'vps' ? vps : render;
  } catch {
    return render;
  } finally {
    clearTimeout(timer);
  }
}

export function forgetEvolutionOwner(instance) {
  owners.delete(instance);
}
