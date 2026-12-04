(function(){
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const date=v=>v?String(v).slice(0,10).split('-').reverse().join('/'):'—';
  const money=v=>Number(v).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
  async function call(operation='snapshot',data={}){const r=await window.supabaseClient.rpc('contact_billing_admin',{p_operation:operation,p_data:data});if(r.error)throw Error(r.error.message);return r.data;}
  window.contactBillingPanel={mount(root,settings={}){
    const box=document.createElement('section');box.className='billing-automation-panel';
    box.innerHTML='<div class="billing-panel-head"><div><h3>Fila única de cobrança</h3><p>Confira clientes, números e histórico antes de iniciar.</p></div><button type="button" data-preview>Conferir fila</button></div><p role="status" aria-live="polite">Os disparos permanecem pausados até a ativação da fila central.</p><div data-content></div>';
    root.append(box);const status=box.querySelector('[role=status]'),content=box.querySelector('[data-content]'),preview=box.querySelector('[data-preview]');
    async function load(){preview.disabled=true;status.textContent='Conferindo financeiro e números…';try{render(await call())}catch(e){status.textContent=e.message}finally{preview.disabled=false}}
    function render(d){
      status.textContent=d.running?'Automação em execução. Respeitando horários, intervalos e clientes em atendimento.':'Automação pausada. Esta prévia não envia mensagens.';
      const ready=d.numbers.filter(n=>n.enabled&&n.agent_enabled&&n.state==='open'&&n.in_hours);
      const states={sent:'Enviado',queued:'Na fila',processing:'Preparando',sending:'Enviando',uncertain:'Conferir envio',failed:'Falha antes do envio',cancelled:'Cancelado'};
      content.innerHTML=`<div class="billing-summary"><article><span>Clientes elegíveis</span><strong>${d.total_eligible}</strong></article><article><span>Números disponíveis agora</span><strong>${ready.length}</strong></article><article><span>Intervalo global</span><strong>${d.interval_minutes} min</strong></article></div>
      <p>Rodízio de <strong>3 clientes por número</strong>, com intervalo de ${d.interval_minutes} minutos entre cada contato e ${d.cooldown_days} dias por cliente, compartilhados entre todos os números. Quando os agentes têm intervalos diferentes, vale o maior.</p>
      <h4>Números de cobrança</h4>${d.numbers.length?`<ul class="billing-number-list">${d.numbers.map(n=>`<li><strong>${esc(n.display_name)}</strong><span>${n.enabled?'Participa da fila':'Fora da fila'} · ${n.state==='open'?'Conectado':'Desconectado'} · ${n.agent_enabled?'Agente habilitado':'Automação do agente desativada'}${n.in_hours?'':' · Fora do horário'}</span></li>`).join('')}</ul>`:'<p>Vincule um agente de cobrança aos números na tela Números.</p>'}
      <div class="billing-panel-actions"><button type="button" data-toggle ${!d.running&&(!ready.length||settings.isDirty?.())?'disabled':''}>${d.running?'Pausar cobranças':'Iniciar cobranças automáticas'}</button><small>Salvar as configurações do agente não inicia a fila central.</small></div>
      <h4>Próximos clientes · até 100 de ${d.total_eligible}</h4><div class="billing-table"><table><thead><tr><th>Cliente</th><th>Contrato</th><th>Fatura</th><th>Vencimento</th><th>Valor</th><th>Abordagem</th></tr></thead><tbody>${d.preview.map(r=>`<tr><td>${esc(r.customer_name)}</td><td>${esc(r.contract_number)}</td><td>${r.invoice_no}ª</td><td>${date(r.due_date)}</td><td>${money(r.amount)}</td><td>${r.kind==='reminder'?'Lembrete de pagamento':'Cobrança em atraso'}</td></tr>`).join('')||'<tr><td colspan="6">Nenhum cliente elegível neste momento.</td></tr>'}</tbody></table></div>
      <h4>Últimas tentativas</h4><div class="billing-table"><table><thead><tr><th>Cliente</th><th>Número</th><th>Data</th><th>Situação</th></tr></thead><tbody>${d.history.map(r=>`<tr><td>${esc(r.customer_name)}</td><td>${esc(r.instance_name)}</td><td>${esc(new Date(r.created_at).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}))}</td><td>${esc(states[r.state]||r.state)}${r.error_code?`<br><small>${esc(r.error_code)}</small>`:''}</td></tr>`).join('')||'<tr><td colspan="4">Nenhuma cobrança automática iniciada.</td></tr>'}</tbody></table></div>`;
      content.querySelector('[data-toggle]').onclick=async e=>{
        if(!d.running&&settings.isDirty?.()){status.textContent='Salve as alterações do agente e dos números antes de iniciar.';return;}
        if(!d.running&&!confirm('Iniciar os envios reais da fila de cobrança? Todos os números habilitados participarão, respeitando horários, intervalos e rodízio de três contatos.'))return;
        e.target.disabled=true;try{render(await call('running',{enabled:!d.running}))}catch(error){status.textContent=error.message;e.target.disabled=false}
      };
    }
    preview.onclick=load;
  }};
})();
