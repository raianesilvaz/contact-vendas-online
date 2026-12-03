const reply=(status,body)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
export async function openaiHealth(request,env){
 if(request.method!=='GET')return reply(405,{error:'Método não permitido.'});
 const authorization=request.headers.get('Authorization');
 if(!authorization?.match(/^Bearer [^\s]+$/i))return reply(401,{error:'Entre no CONTACT.'});
 let stage='configuração',timer;
 try{
 const base='https://loemekgsmzijuccekfei.supabase.co';
 if(String(env.SUPABASE_URL||'').trim().replace(/\/+$/,'')!==base||!env.SUPABASE_PUBLISHABLE_KEY)return reply(503,{error:'Supabase não configurado.'});
 const headers={authorization,apikey:env.SUPABASE_PUBLISHABLE_KEY.trim()};
 stage='sessão';
 const identity=await fetch(base+'/auth/v1/user',{headers,redirect:'manual'});
 if(!identity.ok)return reply(401,{error:'Sessão não validada.'});
 const user=await identity.json();
 if(!user.id)return reply(401,{error:'Sessão inválida.'});
 const url=new URL(base+'/rest/v1/profiles');
 url.search=new URLSearchParams({select:'role,active',id:'eq.'+user.id,limit:'1'});
 stage='perfil';
 const profiles=await fetch(url.toString(),{headers,redirect:'manual'});
 if(!profiles.ok)return reply(503,{error:'Perfil não validado.'});
 const [profile]=await profiles.json();
 if(profile?.active!==true||profile.role!=='admin')return reply(403,{error:'Acesso exclusivo do administrador.'});
 if(!env.OPENAI_API_KEY)return reply(503,{error:'OpenAI não configurada.'});
 stage='OpenAI';
 const controller=new AbortController();timer=setTimeout(()=>controller.abort(),15000);
 const upstream=await fetch('https://api.openai.com/v1/models',{headers:{Authorization:'Bearer '+env.OPENAI_API_KEY.trim()},redirect:'manual',signal:controller.signal});
 if(!upstream.ok)return reply(502,{error:'OpenAI retornou HTTP '+upstream.status+'.'});
 const data=await upstream.json();
 if(!Array.isArray(data.data))return reply(502,{error:'Resposta inesperada.'});
 return reply(200,{ok:true,provider:'OpenAI',models:data.data.map(m=>m.id).filter(id=>typeof id==='string').sort()});
 }catch(error){const kind=error?.name==='AbortError'?'tempo excedido':/invalid header/i.test(String(error?.message))?'cabeçalho inválido':/network|fetch|connect/i.test(String(error?.message))?'rede':'erro interno';return reply(503,{error:'Falha na etapa '+stage+' ('+kind+').'});}finally{if(timer)clearTimeout(timer);}
}
