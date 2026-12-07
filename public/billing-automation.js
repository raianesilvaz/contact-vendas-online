(function(){
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const date=v=>v?String(v).slice(0,10).split('-').reverse().join('/'):'—';
  const clock=v=>new Date(v).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
  const money=v=>Number(v).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
  async function call(operation='snapshot',data={}){const r=await window.supabaseClient.rpc('contact_billing_admin',{p_operation:operation,p_data:data});if(r.error)throw Error(r.error.message);return r.data;}
  window.contactBillingPanel={mount(root,settings={}){
    const box=document.createElement('section');box.className='billing-automation-panel';
    box.innerHTML='<div class="billing-panel-head"><div><h3>Fila única de cobrança</h3><p>Acompanhe clientes, números e histórico da automação.</p></div><button type="button" data-preview>Conferir fila</button></div><p role="status" aria-live="polite">Habilite ou desabilite a automação no agente e salve. Os envios seguem os dias e horários configurados.</p><div data-content></div>';
    root.append(box);const status=box.querySelector('[role=status]'),content=box.querySelector('[data-content]'),preview=box.querySelector('[data-preview]');
    async function load(){if(preview.disabled)return;preview.disabled=true;status.textContent='Conferindo financeiro e números…';try{render(await call())}catch(e){status.textContent=e.message}finally{preview.disabled=false}}
    function render(d){
      const slots=window.contactBillingSchedule?.estimate(d)||[];
      const ready=d.numbers.filter(n=>n.enabled&&n.agent_enabled&&n.state==='open'&&n.in_hours);
      status.textContent=(d.running?(ready.length?'Automação habilitada. Envios diários conforme horários e intervalos.':'Automação habilitada. Aguardando horário permitido ou conexão dos números.'):'Automação desativada ou sem números participantes. Habilite o agente, selecione os números e salve.')+(settings.isDirty?.()?' Há alterações não salvas; esta prévia mostra as configurações já salvas.':'');
      const states={sent:'Enviado',queued:'Na fila',processing:'Preparando',sending:'Enviando',uncertain:'Conferir envio',failed:'Falha antes do envio',cancelled:'Cancelado'};
      content.innerHTML=`<div class="billing-summary"><article><span>Clientes elegíveis</span><strong>${d.total_eligible}</strong></article><article><span>Números disponíveis agora</span><strong>${ready.length}</strong></article><article><span>Intervalo por número</span><strong>${d.interval_minutes} min</strong></article><article><span>Próxima tentativa · previsão</span><strong class="billing-next-time">${slots[0]?esc(clock(slots[0].at)):!d.running?'Desativada':!d.total_eligible?'Sem clientes':'Sem previsão'}</strong><small>Horário de Brasília</small></article></div>
      <p>Cada número dispara a cada <strong>${d.interval_minutes} minutos</strong>, em rodízio entre os números conectados, e cada cliente recebe no máximo 1 contato a cada ${d.cooldown_days} dias. A fila alterna 1 cobrança urgente e 1 lembrete ou atraso recente. Quando os agentes têm intervalos diferentes, vale o maior.</p>
      <h4>Números de cobrança</h4>${d.numbers.length?`<ul class="billing-number-list">${d.numbers.map(n=>`<li><strong>${esc(n.display_name)}</strong><span>${n.enabled?'Participa da fila':'Fora da fila'} · ${n.state==='open'?'Conectado':'Desconectado'} · ${n.agent_enabled?'Agente habilitado':'Automação do agente desativada'}${n.in_hours?'':' · Fora do horário'}</span></li>`).join('')}</ul>`:'<p>Vincule um agente de cobrança aos números na tela Números.</p>'}
      <h4>Próximos clientes · até 100 de ${d.total_eligible}</h4><p>Horários estimados com as configurações salvas. Pagamentos, respostas, falhas ou mudanças de conexão podem alterar a ordem e a previsão.</p><div class="billing-table"><table><thead><tr><th>Cliente</th><th>Contrato</th><th>Fatura</th><th>Vencimento</th><th>Valor</th><th>Abordagem</th><th>Horário previsto</th></tr></thead><tbody>${d.preview.map((r,index)=>`<tr><td>${esc(r.customer_name)}</td><td>${esc(r.contract_number)}</td><td>${r.invoice_no}ª</td><td>${date(r.due_date)}</td><td>${money(r.amount)}</td><td>${r.kind==='reminder'?'Lembrete de pagamento':r.kind==='overdue'?'Atraso recente':'Cobrança urgente'}</td><td>${slots[index]?esc(clock(slots[index].at))+'<br><small>'+esc(slots[index].instance)+'</small>':'—'}</td></tr>`).join('')||'<tr><td colspan="7">Nenhum cliente elegível neste momento.</td></tr>'}</tbody></table></div>
      <h4>Últimas tentativas</h4><div class="billing-table"><table><thead><tr><th>Cliente</th><th>Número</th><th>Data</th><th>Situação</th></tr></thead><tbody>${d.history.map(r=>`<tr><td>${esc(r.customer_name)}</td><td>${esc(r.instance_name)}</td><td>${esc(new Date(r.created_at).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}))}</td><td>${esc(states[r.state]||r.state)}${r.error_code?`<br><small>${esc(r.error_code)}</small>`:''}</td></tr>`).join('')||'<tr><td colspan="4">Nenhuma cobrança automática iniciada.</td></tr>'}</tbody></table></div>`;

    }
    preview.onclick=load;
    load();
    const refresh=()=>setTimeout(async()=>{if(!box.isConnected)return;if(!document.hidden&&!box.closest('[data-billing-panel]')?.hidden&&!settings.isDirty?.())await load();refresh()},30000);refresh();
  }};
})();
