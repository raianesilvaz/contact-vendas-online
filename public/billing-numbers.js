(function(){
 const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n};
 async function load(state){
  if(!state.promise)state.promise=window.supabaseClient.rpc('contact_billing_agent_settings',{p_operation:'numbers',p_agent:state.agentId}).then(({data,error})=>{
   if(error)throw Error(error.message);if(!data?.ok)throw Error('Não foi possível carregar os números.');
   state.rows=data.numbers;state.selected=new Set(data.numbers.filter(n=>n.enabled).map(n=>n.id));return state.rows;
  }).catch(error=>{state.promise=null;throw error});
  return state.promise;
 }
 window.contactBillingNumbers={mount(root,state,onChange){
  const section=el('section',undefined,'billing-number-selector');section.append(el('h3','WhatsApps que farão as cobranças'),el('p','Selecione os números deste agente e clique em Salvar. Os números desmarcados continuam disponíveis para atendimento, sem iniciar cobranças automáticas.'));
  const rows=el('div',undefined,'billing-selector-rows'),status=el('p','Carregando números vinculados…');status.setAttribute('role','status');section.append(rows,status);root.append(section);
  function render(){rows.replaceChildren();status.textContent=state.rows.length?'A seleção será aplicada junto com as configurações do agente. Habilitar ou desabilitar o agente e salvar controla os disparos, respeitando dias e horários.':'Este agente ainda não tem números vinculados. Vincule o agente ao conectar ou editar um WhatsApp na tela Números.';
   for(const item of state.rows){const label=el('label',undefined,'billing-selector-item'),input=el('input'),text=el('span'),name=el('strong',item.display_name),detail=el('small',item.state==='open'?'Conectado':'Desconectado · participa quando reconectar');input.type='checkbox';input.checked=state.selected.has(item.id);input.setAttribute('aria-label','Usar '+item.display_name+' na cobrança automática');input.onchange=()=>{if(input.checked)state.selected.add(item.id);else state.selected.delete(item.id);onChange()};text.append(name,detail);label.append(input,text);rows.append(label)}
  }
  if(state.rows)render();else load(state).then(render).catch(error=>{status.textContent=error.message;const retry=el('button','Tentar novamente');retry.type='button';retry.onclick=()=>{retry.disabled=true;load(state).then(render).catch(e=>{status.textContent=e.message}).finally(()=>{retry.disabled=false})};rows.append(retry)});
 }};
})();
