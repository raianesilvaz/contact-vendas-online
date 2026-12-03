(async()=>{
 'use strict';
 if(!await window.authReady)return;
 const db=window.supabaseClient,$=id=>document.getElementById(id);
 const {data:{user}}=await db.auth.getUser();if(!user)return;
 const {data:profile}=await db.from('profiles').select('role,active').eq('id',user.id).single();
 if(profile?.active!==true||profile.role!=='admin'){location.replace('vendas.html');return;}
 $('credits').hidden=false;
 const number=n=>Number(n||0).toLocaleString('pt-BR');
 const money=n=>'US$ '+Number(n||0).toLocaleString('pt-BR',{minimumFractionDigits:4,maximumFractionDigits:6});
 const elem=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;};
 const kind={reply:'Resposta',reengagement:'Retomada',classifier:'Classificação'};
 let busy=false;
 function startDay(){const now=new Date(),s=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);const part=t=>s.find(x=>x.type===t).value;const today=part('year')+'-'+part('month')+'-'+part('day');if($('period').value==='month')return today.slice(0,8)+'01';if($('period').value==='today')return today;const d=new Date(today+'T12:00:00Z');d.setUTCDate(d.getUTCDate()-Number($('period').value)+1);return d.toISOString().slice(0,10);}
 async function load(){if(busy)return;busy=true;$('refresh').disabled=true;$('credit-message').textContent='';
 try{
 const {data,error}=await db.rpc('contact_ai_usage_report',{p_from:startDay(),p_agent:$('agent').value||null});if(error)throw error;
 const t=data.totals,rows=data.rows||[];
 $('cost').textContent=t.calls?(t.unpriced===t.calls?'Tarifa pendente':money(t.cost_usd)):'—';$('tokens').textContent=number(t.input_tokens+t.output_tokens);$('calls').textContent=number(t.calls);
 $('average').textContent=t.cycles&&t.unpriced===0?money(t.cost_usd/t.cycles):'—';$('cycles').textContent=number(t.cycles)+' atendimentos com consumo registrado';
 if(t.unpriced)$('credit-message').textContent=number(t.unpriced)+' chamadas sem tarifa identificada. O custo exibido é parcial.';
 if(!t.calls)$('cost').textContent='Sem consumo';
 const selected=$('agent').value;$('agent').replaceChildren(new Option('Todos os agentes',''));for(const a of data.agents||[])$('agent').add(new Option(a.name,a.id));$('agent').value=selected;
 const body=$('usage-rows');body.replaceChildren();
 for(const r of rows){const tr=elem('tr'),name=elem('td');name.append(elem('strong',r.agent_name),elem('small',r.model));tr.append(name);for(const text of [kind[r.kind]||r.kind,number(r.calls),number(r.input_tokens),number(r.cached_tokens),number(r.output_tokens),r.unpriced===r.calls?'Tarifa pendente':money(r.cost_usd)+(r.unpriced?' · parcial':'')])tr.append(elem('td',text));body.append(tr);}
 if(!rows.length){const td=elem('td','Nenhum consumo registrado neste período. As próximas chamadas dos agentes aparecerão aqui.');td.colSpan=7;td.className='credit-empty';const tr=elem('tr');tr.append(td);body.append(tr);}
 const daily=$('daily');daily.replaceChildren();const days=data.daily||[],max=Math.max(1,...days.map(d=>d.input_tokens+d.output_tokens));
 for(const d of days){const row=elem('div');row.className='credit-day';const track=elem('div');track.className='credit-track';const bar=elem('i');bar.style.width=Math.max(2,(d.input_tokens+d.output_tokens)/max*100)+'%';track.append(bar);row.append(elem('span',d.day.slice(8,10)+'/'+d.day.slice(5,7)),track,elem('strong',number(d.input_tokens+d.output_tokens)+' tokens'));daily.append(row);}
 if(!days.length)daily.append(elem('p','O consumo diário aparecerá após as primeiras chamadas registradas.'));
 $('updated').textContent='Atualizado às '+new Date().toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit',timeZone:'America/Sao_Paulo'});
 }catch{$('credit-message').textContent='Não foi possível carregar o consumo. Tente atualizar novamente.';$('updated').textContent='Falha na atualização';}
 finally{busy=false;$('refresh').disabled=false;}}
 $('refresh').onclick=load;$('period').onchange=load;$('agent').onchange=load;await load();
})();
