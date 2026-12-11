(async () => {
  const status = document.getElementById('status');
  const login = document.getElementById('login');
  const notice = document.getElementById('notice');
  const preview = document.getElementById('preview');
  let signedOut = false;
  const showLogin = () => {
    cancelRecording();
    signedOut = true;
    preview.hidden = true;
    preview.removeAttribute('srcdoc');
    notice.hidden = false;
    status.textContent = 'Entre no CONTACT e depois reabra este link para testar a tela.';
    login.hidden = false;
  };
  
  const methods = {status:'GET',claim:'POST',returnAi:'POST',transfer:'POST',transferTargets:'GET',finish:'POST',send:'POST',history:'POST',reasons:'GET',newSale:'POST',details:'POST',saveDetails:'POST',labels:'POST',image:'POST',recordStart:'POST',recordStop:'POST',recordCancel:'POST',note:'POST',quickReplies:'GET',quickReplySave:'POST',quickReplyDelete:'POST',context:'POST'};
  let recording=null;const metaCycles=new Set();
  // Números da VPS (servidor próprio) são de vendas/leads: entram na fila de IA, como os da Datafy.
  let vpsNumbers={names:new Set(),at:0};
  async function salesNumbers(token){
    if(Date.now()-vpsNumbers.at<60000)return vpsNumbers.names;
    try{const r=await fetch('/api/evolution/health?server=vps',{headers:{Authorization:'Bearer '+token},cache:'no-store'});const d=await r.json().catch(()=>({}));
      if(r.ok&&d.ok)vpsNumbers={names:new Set((d.numbers||[]).map(n=>n.name).filter(Boolean)),at:Date.now()};
      else if(d.notConfigured)vpsNumbers={names:new Set(),at:Date.now()};
    }catch{}
    return vpsNumbers.names;
  }
const META_BLOCK='Disponível por enquanto apenas para conversas do WhatsApp pela Evolution.';
  function cancelRecording(){const rec=recording;recording=null;if(rec){clearTimeout(rec.timer);rec.stream?.getTracks().forEach(t=>t.stop());if(rec.recorder?.state==='recording')rec.recorder.stop();}}
  window.addEventListener('pagehide',cancelRecording);
  const session = () => window.supabaseClient.auth.getSession();

  try {
    if (!await window.authReady) return showLogin();
    window.supabaseClient.auth.onAuthStateChange(event => {
      if (event === 'SIGNED_OUT') showLogin();
    });
    window.addEventListener('pageshow', event => {
      if (event.persisted) session().then(({ data }) => {
        if (!data.session?.access_token) showLogin();
      }).catch(showLogin);
    });
    const { data, error } = await session();
    if (error || !data.session?.access_token) return showLogin();
    const response = await fetch('/api/atendimentos-teste', {
      headers: { Authorization: `Bearer ${data.session.access_token}` },
      cache: 'no-store',
    });
    if (response.status === 401) return showLogin();
    if (response.status === 403) {
      status.textContent = 'Esta prévia está disponível para administração, vendas e financeiro.';
      return;
    }
    if (!response.ok) throw new Error('Preview unavailable');
    window.addEventListener('message', async event => {
      const {id,action,payload} = event.data || {};
      if (signedOut || event.source!==preview.contentWindow || event.origin!=='null' || event.data?.source!=='contact-personal-whatsapp' || !Number.isSafeInteger(id) || !Object.hasOwn(methods,action)) return;
      const reply = result => event.source.postMessage({source:'contact-personal-whatsapp-response',id,...result},'*');
      try {
        const {data} = await session();
        const accessToken = data.session?.access_token;
        if (!accessToken) return showLogin();
        if (signedOut) return;
        if(action==='reasons'){
 const {data,error}=await window.supabaseClient.from('attendance_resolution_reasons').select('id,name').order('name');
 if(error)throw Error('Não foi possível carregar os motivos. Tente novamente.');
 reply({value:data||[]});return;
}
        if(action==='transferTargets'){
          const {data,error}=await window.supabaseClient.rpc('contact_attendance_transfer_targets');
          if(error)throw Error('Não foi possível carregar a equipe.');
          reply({value:(data||[]).map(p=>({id:p.id,name:p.name,role:p.role}))});return;
        }
        if(action==='transfer'){
          const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
          if(!uuid.test(String(payload?.cycleId||''))||!uuid.test(String(payload?.toUserId||'')))throw Error('Transferência inválida.');
          const {data:moved,error}=await window.supabaseClient.rpc(metaCycles.has(payload.cycleId)?'meta_attendance_transfer':'contact_attendance_transfer',{p_id:payload.cycleId,p_to:payload.toUserId});
          if(error||moved!==true)throw Error('Não foi possível transferir. Atualize a conversa e tente novamente.');
          reply({value:true});return;
        }
        if(action==='claim'||action==='returnAi'||action==='finish'){
          if(typeof payload?.cycleId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payload.cycleId))throw Error('Atendimento inválido.');
          const isMeta=metaCycles.has(payload.cycleId);const {data:claimed,error}=await window.supabaseClient.rpc(isMeta?(action==='finish'?'meta_attendance_finish_with_reason':action==='returnAi'?'meta_attendance_return_ai':'meta_attendance_claim'):(action==='finish'?'contact_attendance_finish_with_reason':action==='returnAi'?'contact_attendance_return_ai':'contact_attendance_claim'),{p_id:payload.cycleId,...(action==='finish'?{p_reason:payload.reasonId||null}:{})});
          if(error)throw Error(action==='finish'?'Não foi possível finalizar. Confira o motivo e tente novamente.':'Não foi possível alterar o atendimento.');
          if(!claimed)throw Error('Atendimento indisponível ou sem autorização.');
          if(!signedOut)reply({value:{ok:true}});
          return;
        }
        if(action==='context'){
          if(typeof payload?.cycleId!=='string'||!/^[0-9a-f-]{36}$/i.test(payload.cycleId))throw Error('Atendimento inválido.');
          const {data:value,error}=await window.supabaseClient.rpc('contact_attendance_context',{p_cycle:payload.cycleId});
          if(error)throw Error('Não foi possível carregar os dados da venda.');
          if(!signedOut)reply({value:value||{}});return;
        }
        if(action==='history'){
          if(typeof payload?.cycleId!=='string'||!/^[0-9a-f-]{36}$/i.test(payload.cycleId))throw Error('Atendimento inválido.');
          if(metaCycles.has(payload.cycleId)){if(!signedOut)reply({value:[]});return;}
          const {data:value,error}=await window.supabaseClient.rpc('contact_attendance_history',{p_id:payload.cycleId});
          if(error)throw Error('Não foi possível consultar o histórico ou acesso não autorizado.');
          if(!signedOut)reply({value});
          return;
        }
        if(action==='newSale'){
          const {data:value,error}=await window.supabaseClient.rpc('contact_attendance_details',{p_id:payload.cycleId,p_data:null});
          if(error||!value?.editable)throw Error('Assuma o atendimento para cadastrar uma venda.');
          const fields=['name','cpf','mother','birth','phone','phone2','email','cep','address','number','district','city','state'];
          const data=Object.fromEntries(fields.map(k=>[k,String(value.data?.[k]||'').slice(0,200)]));
          if(!data.phone&&typeof payload.phone==='string')data.phone=payload.phone.slice(0,25);
          sessionStorage.setItem('contact-sale-prefill-once',JSON.stringify({at:Date.now(),data}));
          window.location.assign('index.html');
          return;
        }
        if(action==='labels'){
          if(typeof payload?.cycleId!=='string'||!/^[0-9a-f-]{36}$/i.test(payload.cycleId))throw Error('Atendimento inválido.');
          if(payload.labelId!==undefined&&(!/^[0-9a-f-]{36}$/i.test(payload.labelId)||typeof payload.apply!=='boolean'))throw Error('Etiqueta inválida.');
          const {data:value,error}=await window.supabaseClient.rpc('contact_attendance_labels',{p_cycle:payload.cycleId,p_label:payload.labelId||null,p_apply:payload.labelId?payload.apply:null});
          if(error)throw Error('Não foi possível alterar as etiquetas. Assuma o atendimento ou consulte o administrador.');
          if(!signedOut)reply({value});return;
        }
        if(action==='details'||action==='saveDetails'){
          if(typeof payload?.cycleId!=='string'||!/^[0-9a-f-]{36}$/i.test(payload.cycleId))throw Error('Atendimento inválido.');
          const {data:value,error}=await window.supabaseClient.rpc('contact_attendance_details',{p_id:payload.cycleId,p_data:action==='saveDetails'?payload.data:null});
          if(error)throw Error('Não foi possível acessar ou salvar a ficha.');
          if(!signedOut)reply({value});
          return;
        }
        if(action==='recordStart'){
          if(recording)throw Error('Já existe uma gravação.');
          const rec={cycleId:payload?.cycleId};recording=rec;
          try{
            const {data:q,error}=await window.supabaseClient.rpc('contact_attendance_queue_v4');
            if(error||!q?.some(c=>c.cycle_id===rec.cycleId&&c.mine&&c.status==='human'))throw Error('Assuma o atendimento.');
            const stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1}});
            if(recording!==rec){stream.getTracks().forEach(t=>t.stop());throw Error('Gravação cancelada.');}
            rec.stream=stream;
            const mime=['audio/ogg;codecs=opus','audio/webm;codecs=opus','audio/mp4'].find(x=>MediaRecorder.isTypeSupported(x));
            if(!mime)throw Error('Navegador incompatível.');
            const recorder=new MediaRecorder(stream,{mimeType:mime,audioBitsPerSecond:32000});rec.recorder=recorder;
            const chunks=[];rec.done=new Promise(resolve=>{recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};recorder.onstop=()=>{stream.getTracks().forEach(t=>t.stop());resolve(new Blob(chunks,{type:mime.split(';')[0]}));};});
            recorder.start();rec.timer=setTimeout(()=>{if(recorder.state==='recording')recorder.stop();},300000);
            reply({value:{ok:true}});return;
          }catch(e){if(recording===rec)cancelRecording();throw e;}
        }
        if(action==='recordCancel'){cancelRecording();reply({value:{ok:true}});return;}
        if(action==='recordStop'){
          const rec=recording;if(!rec||rec.cycleId!==payload?.cycleId||!rec.recorder)throw Error('Gravação indisponível.');
          clearTimeout(rec.timer);if(rec.recorder.state==='recording')rec.recorder.stop();
          const blob=await rec.done;recording=null;if(!blob.size||blob.size>2097152)throw Error('Áudio vazio ou maior que 2 MB.');
          const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(blob);});
          reply({value:{data}});return;
        }
        const rpcValue=async(fn,args)=>{const {data:v,error:e}=await window.supabaseClient.rpc(fn,args);if(e)throw Error(e.message||'Falha ao salvar.');return v;};
        if(action==='note'){if(metaCycles.has(payload?.cycleId))throw Error('A nota interna ainda não está disponível no número oficial.');const v=await rpcValue('contact_attendance_add_note',{p_cycle:payload?.cycleId,p_body:String(payload?.body||'')});if(!signedOut)reply({value:v});return;}
        if(action==='quickReplies'){const v=await rpcValue('contact_attendance_quick_replies');if(!signedOut)reply({value:Array.isArray(v)?v:[]});return;}
        if(action==='quickReplySave'){const v=await rpcValue('contact_attendance_quick_reply_save',{p_id:payload?.id||null,p_shortcut:String(payload?.shortcut||''),p_body:String(payload?.body||'')});if(!signedOut)reply({value:v});return;}
        if(action==='quickReplyDelete'){await rpcValue('contact_attendance_quick_reply_delete',{p_id:payload?.id});if(!signedOut)reply({value:{ok:true}});return;}
        const headers={Authorization:'Bearer '+accessToken,'Content-Type':'application/json'};
        const call=async body=>{
          const res=await fetch('/api/evolution/health',{method:body?'POST':'GET',headers,body:body?JSON.stringify(body):undefined,cache:'no-store',redirect:'error'});
          const value=await res.json();
          if(!res.ok)throw Error(value.error||'Falha na Evolution.');
          return value;
        };
        if(action==='image'&&metaCycles.has(payload?.cycleId))throw Error('Imagens do canal oficial ainda não estão disponíveis.');
        if(action==='send'&&metaCycles.has(payload?.cycleId)){const sent=await call({action:'meta_send',cycleId:payload?.cycleId,requestId:payload?.requestId,message:payload?.message,media:payload?.media});if(!signedOut)reply({value:sent});return;}
        if(action==='image'){const value=await call({action:'image',cycleId:payload?.cycleId,id:payload?.id});if(!signedOut)reply({value});return;}
        if(action==='send'){
          const sent=await call({action:'send',cycleId:payload?.cycleId,requestId:payload?.requestId,message:payload?.message,media:payload?.media});
          if(!signedOut)reply({value:sent});
          return;
        }
        // Read durable linked messages through the same authorized active queue.
        // Só a conversa aberta vem com o histórico completo; as outras vêm com a última mensagem (fila leve).
        const openCycle=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payload?.cycleId||'')?payload.cycleId:null;
        const [{data:queue,error:queueError},sales]=await Promise.all([window.supabaseClient.rpc('contact_attendance_queue_snapshot',{p_cycle_id:openCycle}),salesNumbers(accessToken)]);
        if(queueError||!Array.isArray(queue))throw Error('Não foi possível consultar as conversas salvas.');
        const recentByChat=Object.create(null);
        for(const c of queue)recentByChat[c.instance_name+'|'+c.jid]=(c.messages||[]).slice().sort((a,b)=>a.at-b.at);
        const {data:labelRows,error:labelError}=await window.supabaseClient.rpc('contact_attendance_label_snapshot');
        if(labelError)throw Error('Não foi possível carregar as etiquetas.');
        const labelMap=new Map((labelRows||[]).map(r=>[r.cycle_id,r.labels]));
        const {data:viewer}=await window.supabaseClient.from('profiles').select('role,active').eq('id',data.session.user.id).maybeSingle();
        const isAdmin=viewer?.active===true&&viewer?.role==='admin';
        const active=queue.map(c=>{
          const jid=c.instance_name+'|'+c.jid;
          const opened=Date.parse(c.opened_at);
          const recent=recentByChat[jid]||[];
          recentByChat[jid]=recent;
          const previous={name:c.name,phone:c.phone};
          const latest=recent[recent.length-1];
          return {...previous,...latest,jid,phone:previous?.phone||(/^\d+@s\.whatsapp\.net$/.test(c.jid)?'+'+c.jid.split('@')[0]:''),name:previous?.name||'',body:latest?.body||'Novo atendimento',at:latest?.at||opened,openedAt:opened,labels:[...(c.from_ad?[{id:'meta-ad',name:'Anúncio',color:'#1877f2'}]:[]),...(labelMap.get(c.cycle_id)||[])],ad:c.ad&&typeof c.ad==='object'?c.ad:null,instanceLabel:c.instance_label||c.instance_name,sales:sales.has(c.instance_name),cycleId:c.cycle_id,full:c.full===true,unreadCount:Number(c.unread)||0,assignedAt:Date.parse(c.assigned_at)||0,canAdminClaim:isAdmin,cycleStatus:c.status,aiFinished:c.ai_finished===true,mine:c.mine===true,ownerName:c.owner_name||''};
        });
        const readTable=window.supabaseClient.from('contact_attendance_read_receipts');
        const incoming=c=>[...new Set((recentByChat[c.jid]||[]).filter(m=>m.direction==='in'&&m.id).map(m=>String(m.id)))];
        const selectedCycle=active.find(c=>c.jid===payload?.jid&&c.full);
        if(selectedCycle&&payload?.visible===true){
          const rows=incoming(selectedCycle).map(message_id=>({user_id:data.session.user.id,cycle_id:selectedCycle.cycleId,message_id}));
          if(rows.length){const {error}=await readTable.upsert(rows,{onConflict:'user_id,cycle_id,message_id',ignoreDuplicates:true});if(error)throw Error('Não foi possível registrar a leitura.');}
          selectedCycle.unreadCount=0;
        }
        if(payload?.jid){
          const cycle=active.find(c=>c.jid===payload.jid);
          if(cycle?.full){
            const {data:notes,error:notesError}=await window.supabaseClient.rpc('contact_attendance_ai_notes',{p_id:cycle.cycleId});
            if(notesError)throw Error('Não foi possível carregar as notas internas.');
            recentByChat[payload.jid]=[...(recentByChat[payload.jid]||[]),...(Array.isArray(notes)?notes:[]).map(n=>({id:n.id,body:n.body,at:Date.parse(n.at),direction:'internal',author:n.author||null}))].sort((a,b)=>a.at-b.at);
          }
        }
        try{
          const {data:metaRows,error:metaError}=await window.supabaseClient.rpc('meta_attendance_queue_snapshot',{p_cycle_id:openCycle});
          if(!metaError&&Array.isArray(metaRows)){
            metaCycles.clear();
            for(const c of metaRows){
              metaCycles.add(c.cycle_id);
              const jid='Meta: '+c.instance_name+'|'+c.jid;
              const msgs=(c.messages||[]).map(m=>({id:m.id,body:m.body||'',at:Number(m.at),direction:m.direction==='out'?'out':'in',status:m.status||null,error:m.errorTitle||null,author:m.author||null,authorKind:m.authorKind||null}));
              recentByChat[jid]=msgs;
              const latest=msgs[msgs.length-1];
              active.push({...latest,jid,phone:c.phone?'+'+c.phone:'',name:c.name||'',body:latest?.body||'Novo atendimento',at:latest?.at||Date.parse(c.opened_at),openedAt:Date.parse(c.opened_at),labels:[...(c.from_ad?[{id:'meta-ad',name:'Anúncio',color:'#1877f2'}]:[]),...(labelMap.get(c.cycle_id)||[])],instanceLabel:String(c.instance_label||'API oficial').slice(0,40),ad:c.ad&&typeof c.ad==='object'?c.ad:null,windowExpiresAt:Date.parse(c.service_window_expires_at),handoff:c.handoff&&typeof c.handoff==='object'?c.handoff:null,cycleId:c.cycle_id,assignedAt:Date.parse(c.assigned_at)||0,canAdminClaim:isAdmin,channel:'meta',cycleStatus:c.status==='human'&&c.assigned!==false?'human':'ai',aiFinished:c.status==='human'&&c.assigned===false,mine:c.mine===true,ownerName:c.owner_name||'',full:c.full===true,unreadCount:Number(c.unread)||0});
            }
          }
        }catch{}
        if(!signedOut)reply({value:{status:'connected',conversations:active.sort((a,b)=>b.at-a.at),messages:recentByChat[payload?.jid]||[],recentByChat:Object.fromEntries(active.filter(c=>c.full).map(c=>[c.jid,recentByChat[c.jid]]))}});
      } catch (error) {
        reply({error:error.message||'Não foi possível consultar a Evolution.'});
      }
    });
    const markup = await response.text();
    if (signedOut) return;
    preview.srcdoc = markup;
    preview.hidden = false;
    notice.hidden = true;
  } catch {
    status.textContent = 'Não foi possível carregar Atendimentos. Atualize a página para tentar de novo.';
  }
})();
