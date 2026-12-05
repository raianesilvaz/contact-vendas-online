(() => {
 const el=id=>document.getElementById(id);
 const put=(id,value)=>{el(id).textContent=value??'—';};
 const time=value=>value?new Date(value).toLocaleTimeString('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit'}):'—';
 const labels={ok:'Operacional',attention:'Atenção',monitoring_unavailable:'Indisponível',running:'Executando'};
 const errors={session_mismatch:'Incompatibilidade de sessão',session_missing:'Sessão ausente',invalid_prekey:'Chave inválida'};
 let busy=false;
 function rows(id,items){const root=el(id);root.replaceChildren();for(const item of items){const p=document.createElement('p');p.textContent=item;root.append(p);}if(!items.length){const p=document.createElement('p');p.textContent='Nenhum registro';root.append(p);}}
 function unavailable(){put('guardianStatus','Indisponível');el('guardianStatus').className='service-status critical';for(const id of ['guardianLast','guardianNext','guardianPending','guardianMissing','guardianRecovery'])put(id,'—');for(const id of ['guardianNumbers','guardianErrors','guardianRuns'])el(id).replaceChildren();put('guardianNote','Não foi possível confirmar o monitoramento.');}
 async function refresh(){
  if(busy)return;busy=true;
  try{
   const {data,error}=await window.supabaseClient.rpc('contact_guardian_health_report');
   if(error||!data?.latest){unavailable();return;}
   const last=data.latest,s=last.summary||{},now=Date.parse(data.measured_at),started=Date.parse(last.started_at);
   const stale=!Number.isFinite(now)||!Number.isFinite(started)||now-started>360000;
   const status=stale?'monitoring_unavailable':last.status;
   put('guardianStatus',labels[status]||'Desconhecido');el('guardianStatus').className='service-status '+(status==='ok'?'normal':status==='attention'?'warning':'critical');
   put('guardianLast',time(last.started_at));put('guardianNext',stale?'Próxima: não confirmada':'Próxima prevista: '+time(started+180000));
   put('guardianPending',s.pending_messages);put('guardianMissing',s.sensors_missing);put('guardianRecovery',s.recovery_enabled===false?'Desativada':s.recovery_enabled===true?'Ativada':'—');
   put('guardianNote',stale?'Última execução desatualizada.': 'Atualizado às '+time(data.measured_at)+' (Brasília). Sinais não confirmam perda de atendimento.');
   rows('guardianNumbers',(data.numbers||[]).map(n=>n.name+' — '+(n.state==='open'?'Conectado':'Desconectado')+' · '+n.pending+' pendências · sensor: '+time(n.heartbeat)));
   rows('guardianErrors',(data.errors||[]).map(e=>(errors[e.code]||'Outro erro')+' — '+e.total));
   rows('guardianRuns',(data.runs||[]).map(r=>time(r.started_at)+' — '+(labels[r.status]||'Desconhecido')+' · '+(r.summary?.pending_messages??'—')+' pendências'));
  }catch{unavailable();}finally{busy=false;}
 }
 async function init(){const user=await window.authReady;if(user?.profile?.role!=='admin')return;await refresh();setInterval(refresh,30000);}
 init().catch(unavailable);
})();
