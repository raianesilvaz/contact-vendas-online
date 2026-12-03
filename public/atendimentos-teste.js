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
  
  const methods = {status:'GET',claim:'POST',returnAi:'POST',finish:'POST',send:'POST',history:'POST',newSale:'POST',details:'POST',saveDetails:'POST',labels:'POST',image:'POST',recordStart:'POST',recordStop:'POST',recordCancel:'POST'};
  let recording=null;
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
        if(action==='claim'||action==='returnAi'||action==='finish'){
          if(typeof payload?.cycleId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payload.cycleId))throw Error('Atendimento inválido.');
          const {data:claimed,error}=await window.supabaseClient.rpc(action==='finish'?'contact_attendance_finish':action==='returnAi'?'contact_attendance_return_ai':'contact_attendance_claim',{p_id:payload.cycleId});
          if(error)throw Error('Não foi possível alterar o atendimento.');
          if(!claimed)throw Error('Atendimento indisponível ou sem autorização.');
          if(!signedOut)reply({value:{ok:true}});
          return;
        }
        if(action==='history'){
          if(typeof payload?.cycleId!=='string'||!/^[0-9a-f-]{36}$/i.test(payload.cycleId))throw Error('Atendimento inválido.');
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
            const stream=await navigator.mediaDevices.getUserMedia({audio:true});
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
        const headers={Authorization:'Bearer '+accessToken,'Content-Type':'application/json'};
        const call=async body=>{
          const res=await fetch('/api/evolution/health',{method:body?'POST':'GET',headers,body:body?JSON.stringify(body):undefined,cache:'no-store',redirect:'error'});
          const value=await res.json();
          if(!res.ok)throw Error(value.error||'Falha na Evolution.');
          return value;
        };
        if(action==='image'){const value=await call({action:'image',cycleId:payload?.cycleId,id:payload?.id});if(!signedOut)reply({value});return;}
        if(action==='send'){
          const sent=await call({action:'send',cycleId:payload?.cycleId,requestId:payload?.requestId,message:payload?.message,media:payload?.media});
          if(!signedOut)reply({value:sent});
          return;
        }
        // Stored history must remain readable regardless of WhatsApp connection state.
        const {data:queue,error:queueError}=await window.supabaseClient.rpc('contact_attendance_queue_v4');
        if(queueError||!Array.isArray(queue))throw Error('Não foi possível consultar a fila de atendimentos.');
        const health=await call().catch(()=>({numbers:[]}));
        const numbers=(health.numbers||[]).filter(n=>n.state==='open');
        const historyNumbers=[...new Set(queue.map(c=>c.instance_name).filter(Boolean))].map(name=>({name}));
        const conversations=[],messages=[],recentByChat=Object.create(null);
        for(const n of historyNumbers){
          const history=await call({action:'history',name:n.name});
          const grouped=new Map();
          for(const m of history.messages||[]){
            const key=n.name+'|'+m.jid;
            (recentByChat[key] ||= []).push(m);
            const prev=grouped.get(key);
            if(!prev||m.at>prev.at)grouped.set(key,{...m,jid:key,phone:m.phone||prev?.phone||(m.jid.endsWith('@s.whatsapp.net')?'+'+m.jid.split('@')[0]:''),name:m.name||prev?.name||''});
            else {if(!prev.name&&m.name)prev.name=m.name;if(!prev.phone&&m.phone)prev.phone=m.phone;}
          }
          conversations.push(...grouped.values());
          if(typeof payload?.jid==='string'&&payload.jid.startsWith(n.name+'|')){
            const jid=payload.jid.slice(n.name.length+1);
            if(/^\d+@(s\.whatsapp\.net|lid)$/.test(jid)){
              const recent=(history.messages||[]).filter(m=>m.jid===jid);
              messages.push(...recent.sort((a,b)=>a.at-b.at));
            }
          }
        }
        for(const list of Object.values(recentByChat))list.sort((a,b)=>a.at-b.at);
        const {data:labelRows,error:labelError}=await window.supabaseClient.rpc('contact_attendance_label_snapshot');
        if(labelError)throw Error('Não foi possível carregar as etiquetas.');
        const labelMap=new Map((labelRows||[]).map(r=>[r.cycle_id,r.labels]));
        const active=queue.map(c=>{
          const jid=c.instance_name+'|'+c.jid;
          const opened=Date.parse(c.opened_at);
          const recent=(recentByChat[jid]||[]).filter(m=>m.at>=opened);
          recentByChat[jid]=recent;
          const previous=conversations.find(m=>m.jid===jid);
          const latest=recent[recent.length-1];
          return {...previous,...latest,jid,phone:previous?.phone||(/^\d+@s\.whatsapp\.net$/.test(c.jid)?'+'+c.jid.split('@')[0]:''),name:previous?.name||'',body:latest?.body||'Novo atendimento',at:latest?.at||opened,openedAt:opened,labels:labelMap.get(c.cycle_id)||[],instanceLabel:c.instance_label||c.instance_name,cycleId:c.cycle_id,cycleStatus:c.status,aiFinished:c.ai_finished===true,mine:c.mine===true,ownerName:c.owner_name||''};
        });
        const readTable=window.supabaseClient.from('contact_attendance_read_receipts');
        const incoming=c=>[...new Set((recentByChat[c.jid]||[]).filter(m=>m.direction==='in'&&m.id).map(m=>String(m.id)))];
        const selectedCycle=active.find(c=>c.jid===payload?.jid);
        if(selectedCycle&&payload?.visible===true){
          const rows=incoming(selectedCycle).map(message_id=>({user_id:data.session.user.id,cycle_id:selectedCycle.cycleId,message_id}));
          if(rows.length){const {error}=await readTable.upsert(rows,{onConflict:'user_id,cycle_id,message_id',ignoreDuplicates:true});if(error)throw Error('Não foi possível registrar a leitura.');}
        }
        for(const c of active){
          const ids=incoming(c);let count=0;
          for(let i=0;i<ids.length;i+=100){
            const batch=ids.slice(i,i+100);
            const {data:seen,error}=await window.supabaseClient.from('contact_attendance_read_receipts').select('message_id').eq('user_id',data.session.user.id).eq('cycle_id',c.cycleId).in('message_id',batch);
            if(error)throw Error('Não foi possível consultar as leituras.');
            count+=batch.length-(seen||[]).length;
          }
          c.unreadCount=count;
        }
        if(payload?.jid){
          const cycle=active.find(c=>c.jid===payload.jid);
          if(cycle){
            const {data:notes,error:notesError}=await window.supabaseClient.rpc('contact_attendance_ai_notes',{p_id:cycle.cycleId});
            if(notesError)throw Error('Não foi possível carregar as notas internas.');
            recentByChat[payload.jid]=[...(recentByChat[payload.jid]||[]),...(Array.isArray(notes)?notes:[]).map(n=>({id:n.id,body:n.body,at:Date.parse(n.at),direction:'internal'}))].sort((a,b)=>a.at-b.at);
          }
        }
        if(!signedOut)reply({value:{status:numbers.length?'connected':'disconnected',conversations:active.sort((a,b)=>b.at-a.at),messages:recentByChat[payload?.jid]||[],recentByChat:Object.fromEntries(active.map(c=>[c.jid,recentByChat[c.jid]]))}});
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
