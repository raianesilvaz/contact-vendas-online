(function(){
  async function check(){
    try{
      const c=window.supabaseClient; if(!c)return;
      const {data,error}=await c.rpc('contact_connection_alerts');
      let bar=document.getElementById('connection-alert');
      if(error||!Array.isArray(data)||!data.length){if(bar)bar.hidden=true;return;}
      if(!bar){
        bar=document.createElement('div');bar.id='connection-alert';bar.setAttribute('role','alert');
        bar.style.cssText='position:sticky;top:0;z-index:50;background:#b42318;color:#fff;padding:8px 14px;font:600 13px system-ui,sans-serif;text-align:center';
        document.body.prepend(bar);
      }
      bar.hidden=false;
      bar.textContent='⚠ WhatsApp desconectado: '+data.map(x=>x.label).join(', ')+'. Mensagens novas não estão chegando. Avise o administrador.';
    }catch(e){}
  }
  setTimeout(check,2500);setInterval(check,60000);
})();
