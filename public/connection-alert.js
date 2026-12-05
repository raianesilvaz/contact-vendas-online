(function(){
  async function check(){
    try{
      const c=window.supabaseClient; if(!c)return;
      const {data,error}=await c.rpc('contact_connection_alerts');
      let bar=document.getElementById('connection-alert');
      if(error||!Array.isArray(data)||!data.length){if(bar)bar.hidden=true;return;}
      if(!bar){
        bar=document.createElement('div');bar.id='connection-alert';bar.setAttribute('role','alert');
        bar.style.cssText='position:sticky;top:0;z-index:50;background:#b42318;color:#fff;padding:8px 14px;font:600 13px system-ui,sans-serif;text-align:center;padding-right:40px';
        document.body.prepend(bar);
      }
      const key=data.map(x=>x.label).join(',');
      let closed='';try{closed=sessionStorage.getItem('conn-alert-closed')||'';}catch(e){}
      if(closed===key){bar.hidden=true;return;}
      bar.hidden=false;
      bar.textContent='⚠ WhatsApp desconectado: '+key.replace(/,/g,', ')+'. Mensagens novas não estão chegando. Avise o administrador.';
      const x=document.createElement('button');x.type='button';x.textContent='✕';x.setAttribute('aria-label','Fechar aviso');
      x.style.cssText='position:absolute;right:10px;top:50%;transform:translateY(-50%);background:none;border:0;color:#fff;font-size:16px;cursor:pointer';
      x.onclick=()=>{try{sessionStorage.setItem('conn-alert-closed',key);}catch(e){}bar.hidden=true;};
      bar.appendChild(x);
    }catch(e){}
  }
  setTimeout(check,2500);setInterval(check,60000);
})();
