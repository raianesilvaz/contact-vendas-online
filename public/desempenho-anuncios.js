(async()=>{
 'use strict';
 if(!await window.authReady)return;
 const db=window.supabaseClient,$=id=>document.getElementById(id);
 const {data:{user}}=await db.auth.getUser();if(!user)return;
 const {data:profile}=await db.from('profiles').select('role,active').eq('id',user.id).single();
 if(profile?.active!==true||profile.role!=='admin'){location.replace('vendas.html');return;}
 $('credits').hidden=false;
 const number=n=>Number(n||0).toLocaleString('pt-BR');
 const brl=n=>Number(n||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL',minimumFractionDigits:2,maximumFractionDigits:4});
 const pct=(a,b)=>b?Math.round(a/b*100)+'%':'—';
 const elem=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined&&text!==null)e.textContent=text;if(cls)e.className=cls;return e;};
 const when=v=>v?new Date(v).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:'America/Sao_Paulo'}):'—';
 const phone=v=>{const d=String(v||'').replace(/\D/g,'').replace(/^55/,'');return d.length>=10?'('+d.slice(0,2)+') '+d.slice(2,-4)+'-'+d.slice(-4):(v||'');};
 const outcomeName={sale:'Venda',pending:'Venda a confirmar',no_sale:'Não venda',open:'Em atendimento'};
 const saleStatus={pendente:'Pendente',em_analise:'Em análise',aguardando_hp:'Aguardando HP',pendente_aceite:'Pendente de aceite',pendente_instalacao:'Pendente de instalação',conectado:'Conectado',aprovada:'Aprovada',reprovada:'Reprovada',agendada:'Agendada',instalada:'Instalada',cancelada:'Cancelada'};
 const category={service:'Serviço',utility:'Utilidade',marketing:'Marketing',authentication:'Autenticação',authentication_international:'Autenticação internacional'};
 const ptype={free_customer_service:'Grátis · resposta em até 24h',free_entry_point:'Grátis · veio de anúncio (72h)',regular:'Cobrada'};
 let busy=false,report=null;
 function startDay(){const s=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());const part=t=>s.find(x=>x.type===t).value;const today=part('year')+'-'+part('month')+'-'+part('day');const p=$('period').value;if(p==='month')return today.slice(0,8)+'01';if(p==='today')return today;const d=new Date(today+'T12:00:00Z');d.setUTCDate(d.getUTCDate()-Number(p)+1);return d.toISOString().slice(0,10);}
 function empty(body,cols,text){const tr=elem('tr'),td=elem('td',text,'credit-empty');td.colSpan=cols;tr.append(td);body.append(tr);}
 function tab(name){for(const t of ['leads','costs']){const on=t===name;$('tab-'+t).setAttribute('aria-selected',String(on));$('panel-'+t).hidden=!on;}}
 $('tab-leads').onclick=()=>tab('leads');$('tab-costs').onclick=()=>tab('costs');
 function renderLeads(){
  const t=report.totals;$('m-leads').textContent=number(t.leads);$('m-leads-sub').textContent=number(t.from_ads)+' vieram de anúncio';
  $('m-sale').textContent=number(t.sale);const decided=t.sale+t.no_sale;$('m-sale-sub').textContent='Conversão: '+pct(t.sale,decided)+' dos finalizados'+(t.pending?' · '+number(t.pending)+' a confirmar':'');
  $('m-nosale').textContent=number(t.no_sale);$('m-open').textContent=number(t.open);$('m-handoff').textContent=number(t.handoff)+' passaram da IA para a equipe';
  const ads=$('ads-rows');ads.replaceChildren();
  for(const a of report.ads){const tr=elem('tr');tr.append(elem('td',a.title));for(const v of [a.leads,a.sale,a.no_sale,a.open,a.handoff])tr.append(elem('td',number(v)));tr.append(elem('td',pct(a.sale,a.sale+a.no_sale)));ads.append(tr);}
  if(!report.ads.length)empty(ads,7,'Nenhum lead no período.');
  const reasons=$('reasons');reasons.replaceChildren();const max=Math.max(1,...report.reasons.map(r=>r.total));
  for(const r of report.reasons){const row=elem('div',null,'credit-day ads-reason');const track=elem('div',null,'credit-track');const bar=elem('i');bar.style.width=Math.max(2,r.total/max*100)+'%';track.append(bar);row.append(elem('span',r.reason),track,elem('strong',number(r.total)+' ('+pct(r.total,t.no_sale)+')'));reasons.append(row);}
  if(!report.reasons.length)reasons.append(elem('p','Nenhum lead sem venda no período.'));
  renderLeadRows();
 }
 let leadPage=0;const LEADS_PER_PAGE=10;
 function renderLeadRows(){
  const body=$('lead-rows');body.replaceChildren();const filter=$('outcome').value;
  const all=report.leads.filter(l=>!filter||l.outcome===filter).sort((a,b)=>Date.parse(b.opened_at)-Date.parse(a.opened_at));
  const pages=Math.max(1,Math.ceil(all.length/LEADS_PER_PAGE));leadPage=Math.min(Math.max(leadPage,0),pages-1);
  const rows=all.slice(leadPage*LEADS_PER_PAGE,(leadPage+1)*LEADS_PER_PAGE);
  $('lead-page-info').textContent=all.length?'Página '+(leadPage+1)+' de '+pages+' · '+number(all.length)+' leads':'Nenhum lead';
  $('lead-prev').disabled=leadPage===0;$('lead-next').disabled=leadPage>=pages-1;
  for(const l of rows){
   const tr=elem('tr');tr.append(elem('td',when(l.opened_at)));
   const who=elem('td');who.append(elem('strong',l.name||'Sem nome'),elem('small',phone(l.phone)));tr.append(who);
   const src=elem('td');src.append(elem('span',l.channel),elem('small',l.ad||'Sem anúncio'));tr.append(src);
   const res=elem('td');res.append(elem('span',outcomeName[l.outcome]||l.outcome,'ads-pill ads-'+l.outcome));tr.append(res);
   let detail;
   if(l.sale_protocol)detail='Venda #'+l.sale_protocol+' · '+(saleStatus[l.sale_status]||l.sale_status);
   else if(l.outcome==='pending')detail=l.reason_name==='Venda'?'Finalizado como Venda, mas sem venda cadastrada com este telefone':'Etiqueta Venda, mas sem venda cadastrada com este telefone';
   else if(l.outcome==='open')detail=l.handler==='ai'?'Com a IA':'Com a equipe';
   else detail=l.reason;
   const det=elem('td');det.append(elem('span',detail));if(l.sale_protocol&&l.outcome==='no_sale'&&l.reason_name)det.append(elem('small','Motivo da finalização: '+l.reason_name));tr.append(det);
   const team=elem('td');team.append(elem('span',l.handoff_at?'Sim':'Não'));if(l.attendant)team.append(elem('small',l.attendant));tr.append(team);
   tr.append(elem('td',number(l.msgs_in)+' rec. · '+number(l.msgs_out)+' env.'));
   tr.append(elem('td',l.billable?number(l.billable):'0'));
   body.append(tr);
  }
  if(!rows.length)empty(body,8,'Nenhum lead para este filtro.');
 }
 function renderCosts(){
  const c=report.costs,rows=c.by_type||[];let total=0,free=0,bill=0,cost=0,unpriced=0;
  for(const r of rows){total+=r.messages;if(r.billable){bill+=r.messages;if(r.price_brl==null)unpriced+=r.messages;else cost+=Number(r.cost||0);}else free+=r.messages;}
  $('c-total').textContent=number(total);$('c-free').textContent=number(free);$('c-billable').textContent=number(bill);
  $('c-cost').textContent=bill?(unpriced===bill?'Preço pendente':brl(cost)):brl(0);
  $('c-cost-sub').textContent=unpriced?number(unpriced)+' cobradas sem preço cadastrado':'Mensagens cobradas × preço informado';
  const leads=report.totals.leads;$('c-avg').textContent=leads?'Custo médio por lead: '+(unpriced&&unpriced===bill?'—':brl(cost/leads)):'Sem leads no período';
  const body=$('cost-rows');body.replaceChildren();
  for(const r of rows){const tr=elem('tr');tr.append(elem('td',category[r.category]||r.category),elem('td',ptype[r.ptype]||(r.billable?'Cobrada':'Grátis')),elem('td',number(r.messages)),elem('td',r.billable?(r.price_brl==null?'Não informado':brl(r.price_brl)):'—'),elem('td',r.billable?(r.price_brl==null?'Preço pendente':brl(r.cost)):brl(0)));body.append(tr);}
  if(!rows.length)empty(body,5,'Nenhuma mensagem enviada no período.');
  const form=$('rates');if(!form.dataset.dirty){form.replaceChildren();for(const k of ['marketing','utility','authentication','authentication_international','service']){const label=elem('label',category[k]);const input=elem('input');input.type='number';input.min='0';input.step='0.0001';input.inputMode='decimal';input.name=k;input.placeholder='R$ por mensagem';const v=c.rates?.[k];if(v!=null)input.value=v;input.oninput=()=>form.dataset.dirty='1';label.append(input);form.append(label);}}
 }
 $('rates').onsubmit=async e=>{e.preventDefault();const payload={};for(const input of $('rates').querySelectorAll('input')){const v=input.value.trim();payload[input.name]=v===''?null:Number(v.replace(',','.'));}
  $('save-rates').disabled=true;$('rates-status').textContent='Salvando…';
  const {error}=await db.rpc('meta_price_rates_save',{p_rates:payload});$('save-rates').disabled=false;
  if(error){$('rates-status').textContent='Não foi possível salvar.';return;}
  delete $('rates').dataset.dirty;$('rates-status').textContent='Preços salvos.';await load();};
 $('meta-costs').onclick=async()=>{const out=$('meta-costs-result'),btn=$('meta-costs');btn.disabled=true;out.replaceChildren(elem('p','Consultando a Meta…'));
  try{const {data:{session}}=await db.auth.getSession();if(!session?.access_token)throw Error('Entre novamente no CONTACT.');
   const r=await fetch('/api/evolution/health',{method:'POST',headers:{Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},body:JSON.stringify({action:'meta_costs'})});
   const data=await r.json().catch(()=>({}));if(!r.ok||!data.ok)throw Error(data.error||'Não foi possível fazer o teste.');
   out.replaceChildren();if(!data.results.length)out.append(elem('p','Nenhum número oficial cadastrado.'));
   for(const t of data.results){const box=elem('div',null,'ads-test-row '+(t.ok?'ok':'fail'));box.append(elem('strong',t.channel+' · '+t.attempt),elem('span',t.ok?('Funcionou: '+t.points+' registros de custo.'):('Não funcionou (HTTP '+t.status+')'+(t.error?': '+t.error:''))));
    for(const p of t.sample||[])box.append(elem('small',[p.start?new Date(p.start*1000).toLocaleDateString('pt-BR'):'',category[String(p.category||'').toLowerCase()]||p.category||'',p.type||'',number(p.volume)+' msgs','custo '+p.cost].filter(Boolean).join(' · ')));
    if(t.ok&&!t.points&&t.keys?.length)box.append(elem('small','Campos retornados: '+t.keys.join(', ')));out.append(box);}
  }catch(e){out.replaceChildren(elem('p',e.message||'Falha no teste.'));}finally{btn.disabled=false;}};
 async function load(){if(busy)return;busy=true;leadPage=0;$('refresh').disabled=true;$('credit-message').textContent='';
  try{
   const {data,error}=await db.rpc('ads_performance_report_hostinger',{p_from:startDay(),p_instance:$('channel').value||null});if(error)throw error;
   report=data;const sel=$('channel').value;$('channel').replaceChildren(new Option('Todos os números',''));for(const c of data.channels||[])$('channel').add(new Option(c.name,c.id));$('channel').value=sel;
   renderLeads();renderCosts();
   $('updated').textContent='Atualizado às '+new Date().toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit',timeZone:'America/Sao_Paulo'});
  }catch{$('credit-message').textContent='Não foi possível carregar os dados. Tente atualizar novamente.';$('updated').textContent='Falha na atualização';}
  finally{busy=false;$('refresh').disabled=false;}}
 $('refresh').onclick=load;$('period').onchange=load;$('channel').onchange=load;$('outcome').onchange=()=>{leadPage=0;report&&renderLeadRows();};$('lead-prev').onclick=()=>{leadPage--;renderLeadRows();};$('lead-next').onclick=()=>{leadPage++;renderLeadRows();};
 await load();
})();
