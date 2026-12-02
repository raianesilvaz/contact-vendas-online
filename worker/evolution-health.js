function reply(status, body) {
  return Response.json(body, {status, headers: {'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
export async function evolutionHealth(request, env) {
  if (request.method !== 'GET') return reply(405,{error:'Método não permitido.'});
  const authorization = request.headers.get('Authorization');
  if (!authorization?.match(/^Bearer [^\s]+$/i)) return reply(401,{error:'Entre no CONTACT.'});
  let stage = 'sessão';
  let timer;
  try {
    const base = String(env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
    if (base !== 'https://loemekgsmzijuccekfei.supabase.co') return reply(503,{error:'Endereço Supabase inválido no Worker.'});
    const key = env.SUPABASE_PUBLISHABLE_KEY;
    if (!key || typeof key !== 'string') return reply(503,{error:'Variável SUPABASE_PUBLISHABLE_KEY ausente no Worker.'});
    const headers = {authorization,apikey:key.trim()};
    stage = 'requisição de sessão';
    const identity = await fetch(base+'/auth/v1/user',{headers,redirect:'manual'});
    if (identity.status >= 300 && identity.status < 400) return reply(503,{error:'Supabase retornou redirecionamento HTTP '+identity.status+'.'});
    if (!identity.ok) return reply(identity.status===401||identity.status===403?401:503,{error:'Não foi possível validar a sessão.'});
    stage = 'leitura da sessão';
    const user = await identity.json();
    if (!user.id) return reply(401,{error:'Sessão inválida.'});
    stage = 'perfil';
    const url = new URL(base+'/rest/v1/profiles');
    url.search = new URLSearchParams({select:'role,active',id:'eq.'+user.id,limit:'1'});
    const profiles = await fetch(url.toString(),{headers,redirect:'manual'});
    if (!profiles.ok) return reply(503,{error:'Não foi possível validar o perfil.'});
    const [profile] = await profiles.json();
    if (profile?.active !== true || profile.role !== 'admin') return reply(403,{error:'Acesso exclusivo do administrador.'});
    if (!env.EVOLUTION_API_KEY) return reply(503,{error:'Integração ainda não configurada.'});
    stage = 'Evolution';
    const controller = new AbortController();
    timer = setTimeout(() => controller.abort(), 90000);
    const upstream = await fetch('https://contact-evolution.onrender.com/instance/fetchInstances',{
      headers:{apikey:env.EVOLUTION_API_KEY,Accept:'application/json'},redirect:'manual',signal:controller.signal
    });
    if (!upstream.ok) return reply(502,{error:'Evolution indisponível ou autenticação recusada.'});
    const data = await upstream.json();
    if (!Array.isArray(data)) return reply(502,{error:'Resposta inesperada da Evolution.'});
    return reply(200,{ok:true,instances:data.length});
  } catch (error) {
    console.error('Evolution health failure', stage, error?.name, /invalid header/i.test(String(error?.message)) ? 'invalid_header' : /network|fetch|connect/i.test(String(error?.message)) ? 'network' : 'other');
    return reply(503,{error:stage === 'Evolution' ? 'Falha ao consultar a Evolution. '+(error?.name === 'AbortError' ? 'Tempo de espera excedido.' : 'Falha de comunicação.') : 'Falha ao verificar '+stage+' ('+(/invalid header/i.test(String(error?.message)) ? 'cabeçalho inválido' : /network|fetch|connect/i.test(String(error?.message)) ? 'rede' : error?.name === 'TypeError' ? 'TypeError' : 'erro interno')+').'});
  } finally {
    if (timer) clearTimeout(timer);
  }
}
