(async function(){
  const user=await window.authReady;
  if(!user||!['admin','financeiro'].includes(user.profile?.role))return;
  const heading=document.querySelector('.page-heading');if(!heading)return;
  const actions=document.createElement('div');actions.className='finance-heading-actions';
  const row=document.createElement('div');row.className='finance-entry-row';actions.append(row);const collections=document.querySelector('#collectionsEntry');if(collections)row.append(collections);const desktopEntry=document.querySelector('#desktopEntry');if(desktopEntry)row.append(desktopEntry);
  // The existing collections button may be added after authReady resolves.
  const observer=new MutationObserver(()=>{const c=heading.querySelector(':scope > #collectionsEntry');if(c)row.prepend(c)});
  observer.observe(heading,{childList:true});
  const entry=document.createElement('button');entry.type='button';entry.className='finance-fpd-entry';entry.id='financeImportFpd';entry.textContent='↑ Importar FPD';if(new URLSearchParams(location.search).get('op')==='desktop')entry.hidden=true;actions.append(entry);heading.append(actions);
  const dialog=document.createElement('dialog');dialog.className='finance-fpd-dialog';dialog.setAttribute('aria-labelledby','financeFpdTitle');
  dialog.innerHTML=`<header><div class="finance-fpd-heading"><span class="finance-fpd-icon" aria-hidden="true">↥</span><div><span class="finance-fpd-eyebrow">ATUALIZAÇÃO FINANCEIRA</span><h2 id="financeFpdTitle">Importar FPD</h2><p>Confira os pagamentos antes de atualizar seus boletos.</p></div></div><button type="button" data-close aria-label="Fechar importação">×</button></header>
  <div class="finance-fpd-body"><label class="finance-fpd-upload"><span class="finance-fpd-upload-icon" aria-hidden="true">↥</span><span class="finance-fpd-upload-copy"><strong id="financeFpdFileName">Selecione a planilha da Claro</strong><span>Arquivos .xlsb ou .xlsx · até 20 MB</span></span><span class="finance-fpd-file-button">Escolher arquivo</span><input id="financeFpdFile" aria-label="Selecionar planilha FPD" type="file" accept=".xlsb,.xlsx"></label>
  <div class="finance-fpd-assurance"><span aria-hidden="true">✓</span><p><strong>Você confere. Depois confirma.</strong> Apenas os pagamentos selecionados serão atualizados. Valores, vencimentos e acordos são preservados.</p></div>
  <div class="finance-fpd-metrics" hidden></div>
  <details class="finance-fpd-history-panel"><summary>Últimas importações</summary><div class="finance-fpd-history">Nenhuma consulta realizada.</div></details>
  <div class="finance-fpd-status" role="status" aria-live="polite"></div><div class="finance-fpd-results"></div></div>
  <footer><span class="finance-fpd-footer-note">Nenhuma alteração sem sua confirmação</span><button type="button" data-close>Cancelar</button><button type="button" class="fpd-apply" disabled>Aplicar pagamentos selecionados</button></footer>`;
  document.body.append(dialog);
  const fileInput=dialog.querySelector('input'),status=dialog.querySelector('[role=status]'),results=dialog.querySelector('.finance-fpd-results'),apply=dialog.querySelector('.fpd-apply');
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const br=v=>v?v.split('-').reverse().join('/'):'—';
  let records=[],preview=null,fileName='',busy=false,requestId=null,pendingPayload=null,finished=false;
  function message(text,error=false){status.textContent=text;status.classList.toggle('error',error)}
  function setBusy(value){busy=value;fileInput.disabled=value;dialog.querySelectorAll('[data-close]').forEach(b=>b.disabled=value);apply.disabled=value||!results.querySelector('input:checked');results.querySelectorAll('input').forEach(e=>e.disabled=value)}
  dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault()});
  async function history(){
    const el=dialog.querySelector('.finance-fpd-history');
    const {data,error}=await window.supabaseClient.from('finance_fpd_imports').select('file_name,imported_at,result').order('imported_at',{ascending:false}).limit(5);
    el.replaceChildren();
    if(error){el.textContent='Não foi possível consultar o histórico.';return}
    if(!data?.length){el.textContent='Nenhuma importação aplicada.';return}
    for(const item of data){const p=document.createElement('p');p.textContent=`${new Date(item.imported_at).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})} · ${item.file_name} · ${item.result?.counts?.updated||0} pagamentos atualizados`;el.append(p)}
  }
  dialog.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>{if(!busy)dialog.close()});entry.onclick=()=>{dialog.showModal();history().catch(()=>{dialog.querySelector('.finance-fpd-history').textContent='Não foi possível consultar o histórico.'})};
  function cpf(v){const d=String(v).replace(/\D/g,'');return d.length===11?d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/,'$1.$2.$3-$4'):String(v);}
  async function rpc(rows,commit){const {data,error}=await window.supabaseClient.rpc('finance_import_fpd_payments',{p_file_name:fileName,p_records:rows,p_apply:commit,p_request_id:commit?requestId:null});if(error)throw Error(error.message);return data;}
  function render(data,done=false){
    preview=data;finished=done;const closeButton=dialog.querySelector('footer [data-close]');closeButton.textContent=done?'Concluir':'Cancelar';closeButton.classList.toggle('fpd-apply',done);apply.hidden=done;const counts=data.counts||{};
    const metrics=dialog.querySelector('.finance-fpd-metrics');metrics.hidden=false;
    metrics.innerHTML=`<article><span>${done?'Atualizados':'Pagamentos encontrados'}</span><strong>${done?(counts.updated||0):(counts.ready||0)}</strong><small>${done?'Baixas registradas':'Disponíveis para conferência'}</small></article><article class="finance-fpd-metric-selected"><span>Selecionados</span><strong data-selected-count>0</strong><small>Você escolhe o que atualizar</small></article><article><span>Conferência de vencimento</span><strong>${data.rows.filter(r=>r.action==='ready'&&r.due_mismatch).length}</strong><small>Exigem sua atenção</small></article>`;
    message(done?`${counts.updated||0} pagamentos atualizados. Histórico registrado.${counts.changed?` ${counts.changed} registros mudaram durante a conferência e não foram alterados.`:''}`
      :`${counts.ready||0} pagamentos encontrados para atualizar. Confira abaixo e confirme somente os que deseja alterar.`);
    const visible=data.rows.map((r,i)=>({r,i})).filter(({r})=>done?['updated','changed'].includes(r.action):r.action==='ready');
    const statusLabels={pendente:'Pendente',futuro:'Futuro',pago:'Pago'};
    results.innerHTML=`<div class="finance-fpd-section-heading"><h3>${done?'Resultado da atualização':'Pagamentos para atualizar'}</h3><span>${visible.length} ${visible.length===1?'fatura':'faturas'}</span></div>${visible.length?`${!done?'<label class="finance-fpd-select-all"><input type="checkbox" id="financeFpdSelectAll"> Selecionar todos com vencimento coincidente</label>':''}<div class="finance-fpd-table"><table><thead><tr><th>Aplicar</th><th>Cliente</th><th>Contrato</th><th>Fatura</th><th>Pagamento na Claro</th><th>Status atual</th><th>Novo status</th></tr></thead><tbody>${visible.map(({r,i})=>`<tr class="${r.due_mismatch?'fpd-needs-review':''}"><td>${!done?`<input type="checkbox" data-row="${i}" aria-label="Atualizar contrato ${esc(r.contract_number)}, fatura ${r.invoice_no}" ${!r.due_mismatch?'checked':''}>`:'—'}</td><td>${esc(r.customer_name||'—')}${r.customer_cpf?`<br><span class="finance-fpd-cpf">CPF ${esc(cpf(r.customer_cpf))}</span>`:''}${r.due_mismatch?`<br><span class="finance-fpd-due-warning">⚠ Vencimentos diferentes: Claro ${br(r.due_date)} · CONTACT ${br(r.current_due_date)}</span>`:''}</td><td>${esc(r.contract_number)}</td><td><span class="finance-fpd-invoice">${r.invoice_no}ª</span></td><td>${br(r.payment_date)}</td><td><span class="finance-fpd-pill finance-fpd-pill-neutral">${esc(statusLabels[r.current_status]||r.current_status||'—')}</span></td><td><span class="finance-fpd-pill ${r.action==='changed'?'finance-fpd-pill-neutral':'finance-fpd-pill-paid'}">${r.action==='changed'?'Não alterado':'✓ Pago'}</span></td></tr>`).join('')}</tbody></table></div>`:'<p>Nenhum pagamento para atualizar. Nenhuma alteração necessária.</p>'}`;
    const all=results.querySelector('#financeFpdSelectAll');if(all)all.onchange=()=>{results.querySelectorAll('[data-row]').forEach(c=>c.checked=all.checked&&!data.rows[+c.dataset.row].due_mismatch);refresh()};
    results.onchange=refresh;refresh();
  }
  function refresh(){const n=results.querySelectorAll('[data-row]:checked').length;const counter=dialog.querySelector('[data-selected-count]');if(counter)counter.textContent=n;dialog.querySelector('.finance-fpd-footer-note').textContent=finished?'Atualização concluída. Pode fechar.':n?`${n} pagamento${n===1?' selecionado':'s selecionados'}`:'Nenhuma alteração sem sua confirmação';apply.disabled=busy||!n;apply.textContent=n?`Aplicar ${n} pagamento${n===1?'':'s'}`:'Aplicar pagamentos selecionados';}
  fileInput.onchange=async()=>{
    records=[];preview=null;finished=false;apply.hidden=false;{const c=dialog.querySelector('footer [data-close]');c.textContent='Cancelar';c.classList.remove('fpd-apply');}requestId=null;pendingPayload=null;results.replaceChildren();apply.disabled=true;
    dialog.querySelector('.finance-fpd-metrics').hidden=true;const file=fileInput.files[0];dialog.querySelector('#financeFpdFileName').textContent=file?.name||'Selecione a planilha da Claro';if(!file)return;
    if(!/\.(xlsb|xlsx)$/i.test(file.name)){message('Selecione uma planilha .xlsb ou .xlsx.',true);return}
    if(file.size>20*1024*1024){message('O arquivo deve ter no máximo 20 MB.',true);return}
    fileName=file.name;setBusy(true);message('Lendo a planilha e conferindo pagamentos no financeiro…');
    try{
      const workbook=window.XLSX.read(await file.arrayBuffer(),{type:'array',cellDates:false});
      const candidates=workbook.SheetNames.map(name=>window.XLSX.utils.sheet_to_json(workbook.Sheets[name],{header:1,defval:'',raw:true})).filter(grid=>grid.some(row=>row.some(v=>window.contactFpdData.normalize(v)==='NUMCONTRATO')));
      if(candidates.length!==1)throw Error('A planilha deve ter exatamente uma aba com NUM_CONTRATO.');
      records=window.contactFinanceFpd.parse(candidates[0]);render(await rpc(records,false));
    }catch(e){message(e.message||'Não foi possível analisar a planilha.',true)}finally{setBusy(false)}
  };
  apply.onclick=async()=>{
    if(busy||!preview)return;
    const selected=[...results.querySelectorAll('[data-row]:checked')].map(c=>preview.rows[+c.dataset.row]);if(!selected.length)return;
    const mismatches=selected.filter(r=>r.due_mismatch).length;
    if(!window.confirm(`Confirmar a baixa de ${selected.length} pagamento(s)?${mismatches?` ${mismatches} têm vencimento divergente e foram selecionados por você.`:''} Valores e vencimentos serão preservados.`))return;
    const keys=new Set(selected.map(r=>`${r.contract_number}:${r.invoice_no}`));
    const rows=records.filter(r=>keys.has(`${r.contract_number}:${r.invoice_no}`)).map(r=>({...r,expected_updated_at:selected.find(x=>x.contract_number===r.contract_number&&x.invoice_no===r.invoice_no).updated_at}));
    const serialized=JSON.stringify(rows);if(pendingPayload!==serialized){pendingPayload=serialized;requestId=crypto.randomUUID()}
    setBusy(true);message('Aplicando pagamentos selecionados…');
    try{const data=await rpc(rows,true);render(data,true);await history();if(typeof closeDrawer==='function')closeDrawer();if(typeof reload==='function')await reload();}
    catch(e){message(`${e.message||'Não foi possível confirmar a atualização.'} Você pode tentar novamente; a mesma solicitação não será aplicada duas vezes.`,true)}
    finally{setBusy(false)}
  };
})();
