(function(){
 const days={Sun:'Dom',Mon:'Seg',Tue:'Ter',Wed:'Qua',Thu:'Qui',Fri:'Sex',Sat:'Sáb'};
 const formatter=new Intl.DateTimeFormat('en-GB',{timeZone:'America/Sao_Paulo',weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 const time=/^([01][0-9]|2[0-3]):[0-5][0-9]$/;
 function local(at){const parts=Object.fromEntries(formatter.formatToParts(at).map(x=>[x.type,x.value]));return {day:days[parts.weekday],time:parts.hour+':'+parts.minute}}
 function allowed(n,t){return n.billingDays.includes(t.day)&&(n.start===n.end||(n.start<n.end?t.time>=n.start&&t.time<n.end:t.time>=n.start||t.time<n.end))}
 function estimate(data,now=Date.parse(data.server_time)||Date.now()){
  if(!data.running)return [];
  const numbers=(data.numbers||[]).filter(n=>n.enabled&&n.agent_enabled&&n.state==='open'&&time.test(n.start)&&time.test(n.end)).map(n=>({...n,billingDays:Array.isArray(n.billingDays)?n.billingDays:[]})).filter(n=>n.billingDays.some(d=>Object.values(days).includes(d))).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
  if(!numbers.length)return [];
  const slots=[];let cursor=Math.ceil(Math.max(now,Date.parse(data.next_at)||now)/60000)*60000,last=data.last_instance||'',batch=Number(data.batch_count)||0;
  const gap=Math.max(1,Number(data.interval_minutes)||20)*60000;
  for(let i=0;i<(data.preview||[]).length;i++){
   const deadline=cursor+8*86400000;let chosen;
   while(cursor<=deadline){const point=local(cursor),available=numbers.filter(n=>allowed(n,point));
    if(available.length){chosen=batch<3?available.find(n=>n.id===last):null;chosen=chosen||available.find(n=>n.id>last)||available[0];break}cursor+=60000;
   }
   if(!chosen)break;
   slots.push({at:new Date(cursor).toISOString(),instance:chosen.display_name||chosen.name,instanceId:chosen.id});
   batch=chosen.id===last&&batch<3?batch+1:1;last=chosen.id;cursor+=gap;
  }
  return slots;
 }
 globalThis.contactBillingSchedule={estimate};
})();
