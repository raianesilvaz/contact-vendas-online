const reply=(status,body)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
export function validCpf(value){
 if(typeof value!=='string'||! /^(\d{11}|\d{3}\.\d{3}\.\d{3}-\d{2})$/.test(value))return false;
 const n=value.replace(/\D/g,'');if(/^(\d)\1{10}$/.test(n))return false;
 for(const len of [9,10]){let sum=0;for(let i=0;i<len;i++)sum+=Number(n[i])*(len+1-i);if((sum*10%11)%10!==Number(n[len]))return false;}return true;
}
export async function agentTools(request,env){
 if(request.method!=='POST')return reply(405,{error:'Método não permitido.'});
 if(request.headers.get('Origin')!==new URL(request.url).origin)return reply(403,{error:'Origem inválida.'});
 const authorization=request.headers.get('Authorization');
 if(!authorization?.match(/^Bearer [^\s]+$/i))return reply(401,{error:'Entre no CONTACT.'});
 let timer;
 try{
 const base='https://loemekgsmzijuccekfei.supabase.co';
 if(String(env.SUPABASE_URL||'').trim().replace(/\/+$/,'')!==base||!env.SUPABASE_PUBLISHABLE_KEY)return reply(503,{error:'Configuração indisponível.'});
 const headers={authorization,apikey:env.SUPABASE_PUBLISHABLE_KEY.trim()};
 const controller=new AbortController();timer=setTimeout(()=>controller.abort(),12000);
 const opts={headers,redirect:'manual',signal:controller.signal};
 const identity=await fetch(base+'/auth/v1/user',opts);if(!identity.ok)return reply(401,{error:'Sessão inválida.'});
 const user=await identity.json();if(!user.id)return reply(401,{error:'Sessão inválida.'});
 const url=new URL(base+'/rest/v1/profiles');url.search=new URLSearchParams({select:'role,active',id:'eq.'+user.id,limit:'1'});
 const p=await fetch(url,opts);if(!p.ok)return reply(503,{error:'Perfil indisponível.'});
 const [profile]=await p.json();if(profile?.active!==true||profile.role!=='admin')return reply(403,{error:'Acesso exclusivo do administrador.'});
 const reader=request.body?.getReader();if(!reader)return reply(400,{error:'Entrada inválida.'});let size=0;const decoder=new TextDecoder();let raw='';while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>1024){await reader.cancel();return reply(413,{error:'Entrada muito grande.'});}raw+=decoder.decode(value,{stream:true});}raw+=decoder.decode();
 let body;try{body=JSON.parse(raw);}catch{return reply(400,{error:'Entrada inválida.'});}
 const {tool,value}=body||{};
 if(tool==='cpf')return reply(200,{ok:true,valid:validCpf(value),note:'Validação matemática; não confirma identidade ou situação cadastral.'});
 if(tool!=='cep'||typeof value!=='string'||! /^(\d{8}|\d{5}-\d{3})$/.test(value))return reply(400,{error:'Informe um CEP de oito dígitos.'});
 const result=await fetch('https://viacep.com.br/ws/'+value.replace(/-/g,'')+'/json/',{redirect:'manual',signal:controller.signal});
 if(!result.ok)return reply(502,{error:'Serviço de CEP indisponível.'});
 const data=await result.json();if(data.erro===true||data.erro==='true')return reply(200,{ok:true,found:false});
 if(typeof data.localidade!=='string'||typeof data.uf!=='string')return reply(502,{error:'Resposta de CEP inválida.'});
 return reply(200,{ok:true,found:true,street:data.logradouro||'',district:data.bairro||'',city:data.localidade,state:data.uf});
 }catch{return reply(503,{error:'Não foi possível concluir o teste.'});}finally{clearTimeout(timer);}
}