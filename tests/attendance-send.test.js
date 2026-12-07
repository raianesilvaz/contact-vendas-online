import test from 'node:test';
import assert from 'node:assert/strict';
import {sendAttendanceMessage} from '../worker/attendance-send.js';
import {evolutionHealth} from '../worker/evolution-health.js';
const env={SUPABASE_URL:'https://loemekgsmzijuccekfei.supabase.co',SUPABASE_PUBLISHABLE_KEY:'public-test',EVOLUTION_API_KEY:' secret-test\n'};
const headers={Authorization:'Bearer session-test',apikey:'public-test'};
const input={cycleId:'11111111-1111-1111-1111-111111111111',requestId:'22222222-2222-2222-2222-222222222222',message:'Olá! Vou continuar seu atendimento.'};
function fixture({reserve={ok:true,shouldSend:true,instance:'fixture instance',jid:'5511000000000@s.whatsapp.net'},failSend=false}={}){
 const calls=[];
 const fetch=async(url,options)=>{
  const body=options?.body?JSON.parse(options.body):null;calls.push({url,body});
  if(url.includes('/rpc/'))return Response.json(body.p_operation==='reserve'?reserve:{ok:true,receipt:'WA-fixture',at:1796268000000});
  if(url.includes('/message/sendText/')){if(failSend)throw Error('network timeout');return Response.json({key:{id:'WA-fixture',fromMe:true}});}
  throw Error('Unexpected request');
 };
 return {fetch,calls};
}
test('owned conversation sends exact text to server-resolved WhatsApp recipient',async()=>{
 const f=fixture();const r=await sendAttendanceMessage({...input,jid:'attacker',name:'attacker'},env,headers,f.fetch);
 assert.equal(r.status,200);const result=await r.json();assert.equal(result.direction,'out');assert.equal(result.body,input.message);
 const sent=f.calls.find(c=>c.url.includes('/sendText/'));assert.equal(sent.body.number,'5511000000000@s.whatsapp.net');assert.equal(sent.body.text,input.message);
 assert.ok(sent.url.endsWith('/fixture%20instance'));assert.equal(f.calls.at(-1).body.p_receipt,'WA-fixture');
});
test('waiting, AI and someone else ownership are rejected before sending',async()=>{
 const f=fixture({reserve:{ok:false,code:'not_owner'}});assert.equal((await sendAttendanceMessage(input,env,headers,f.fetch)).status,403);
 assert.equal(f.calls.length,1);
});
test('duplicate request returns existing receipt without another WhatsApp message',async()=>{
 const f=fixture({reserve:{ok:true,shouldSend:false,instance:'fixture',jid:'5511000000000@s.whatsapp.net',receipt:'existing',at:123}});
 const r=await sendAttendanceMessage(input,env,headers,f.fetch);assert.equal((await r.json()).id,'existing');assert.equal(f.calls.length,1);
});
test('in-progress duplicate stays blocked',async()=>{
 const f=fixture({reserve:{ok:false,code:'pending'}});assert.equal((await sendAttendanceMessage(input,env,headers,f.fetch)).status,409);assert.equal(f.calls.length,1);
});
test('network failure records uncertainty and never retries the send',async()=>{
 const f=fixture({failSend:true});assert.equal((await sendAttendanceMessage(input,env,headers,f.fetch)).status,503);
 assert.equal(f.calls.filter(c=>c.url.includes('/sendText/')).length,1);assert.equal(f.calls.at(-1).body.p_operation,'uncertain');
});
test('blank or oversized message is rejected before database access',async()=>{
 const f=fixture();for(const message of ['   ','x'.repeat(2001)])assert.equal((await sendAttendanceMessage({...input,message},env,headers,f.fetch)).status,400);
 assert.equal(f.calls.length,0);
});
test('health send entry point requires a session and a matching origin',async()=>{
 assert.equal((await evolutionHealth(new Request('https://contact.test/api/evolution/health',{method:'POST'}),env)).status,401);
 const calls=[];
 const fetch=async url=>{calls.push(url);return Response.json(url.endsWith('/user')?{id:'admin-id'}:[{role:'admin',active:true}]);};
 const req=new Request('https://contact.test/api/evolution/health',{method:'POST',headers:{Authorization:'Bearer test',Origin:'https://different.test'},body:JSON.stringify({...input,action:'send'})});
 assert.equal((await evolutionHealth(req,env,fetch)).status,403);assert.equal(calls.length,2);
});
test('inactive user cannot use the manual send entry point',async()=>{
 const req=new Request('https://contact.test/api/evolution/health',{method:'POST',headers:{Authorization:'Bearer test',Origin:'https://contact.test'},body:JSON.stringify({...input,action:'send'})});
 const fetch=async url=>Response.json(url.endsWith('/user')?{id:'admin-id'}:[{role:'admin',active:false}]);
 assert.equal((await evolutionHealth(req,env,fetch)).status,403);
});
test('documento: envia PDF pelo sendMedia com nome limpo e legenda',async()=>{
 const calls=[];
 const fetch=async(url,options)=>{const body=options?.body?JSON.parse(options.body):null;calls.push({url,body});
  if(url.includes('/rpc/'))return Response.json(body.p_operation==='reserve'?{ok:true,shouldSend:true,instance:'fx',jid:'5511000000000@s.whatsapp.net'}:{ok:true,receipt:'WA-doc',at:1});
  if(url.includes('/message/sendMedia/'))return Response.json({key:{id:'WA-doc',fromMe:true}});throw Error('Unexpected request');};
 const data='data:application/pdf;base64,'+Buffer.from('%PDF-1.4 teste').toString('base64');
 const r=await sendAttendanceMessage({...input,message:'Segue o boleto',media:{type:'document',data,name:'../Boleto: dezembro?.pdf'}},env,headers,fetch);
 assert.equal(r.status,200);const out=await r.json();assert.equal(out.mediaType,'document');assert.match(out.body,/^\[Documento\] .*Boleto dezembro\.pdf\nSegue o boleto$/);
 const sent=calls.find(c=>c.url.includes('/sendMedia/')).body;
 assert.equal(sent.mediatype,'document');assert.equal(sent.mimetype,'application/pdf');assert.equal(sent.caption,'Segue o boleto');
 assert.ok(!/[\\/:?]/.test(sent.fileName));assert.ok(sent.fileName.endsWith('.pdf'));
 assert.match(calls[0].body.p_message,/^\[Documento\] [0-9a-f]{64}$/);
});
test('documento de tipo não permitido ou grande demais é recusado antes do banco',async()=>{
 const calls=[];const fetch=async u=>{calls.push(u);throw Error('x');};
 const exe='data:application/x-msdownload;base64,'+Buffer.from('MZ').toString('base64');
 assert.equal((await sendAttendanceMessage({...input,media:{type:'document',data:exe,name:'virus.exe'}},env,headers,fetch)).status,400);
 const big='data:application/pdf;base64,'+'A'.repeat(14000000);
 assert.equal((await sendAttendanceMessage({...input,media:{type:'document',data:big,name:'a.pdf'}},env,headers,fetch)).status,400);
 assert.equal(calls.length,0);
});
