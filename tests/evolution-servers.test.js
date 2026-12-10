import test from 'node:test';
import assert from 'node:assert/strict';
import {evolutionServer, evolutionServerFor} from '../worker/evolution-servers.js';
import {sendAttendanceMessage} from '../worker/attendance-send.js';

const base={SUPABASE_URL:'https://loemekgsmzijuccekfei.supabase.co',SUPABASE_PUBLISHABLE_KEY:'public-test',EVOLUTION_API_KEY:'render-key'};
const vpsEnv={...base,EVOLUTION_VPS_URL:'https://evo.exemplo.com.br/',EVOLUTION_VPS_API_KEY:' vps-key\n'};

test('sem VPS configurada tudo continua no Render',async()=>{
 assert.equal(evolutionServer(base,'vps'),null);
 const s=await evolutionServerFor(base,'Cobranca 1',async()=>{throw Error('não deveria consultar')});
 assert.deepEqual(s,{id:'render',base:'https://contact-evolution.onrender.com',key:'render-key'});
});

test('VPS só aceita endereço https',()=>{
 assert.equal(evolutionServer({...vpsEnv,EVOLUTION_VPS_URL:'http://1.2.3.4:8080'},'vps'),null);
 assert.deepEqual(evolutionServer(vpsEnv,'vps'),{id:'vps',base:'https://evo.exemplo.com.br',key:'vps-key'});
});

test('número da VPS vai para a VPS; número desconhecido fica no Render',async()=>{
 const fetch=async url=>url.endsWith('instanceName=Teste%20VPS%20A')?Response.json([{name:'Teste VPS A',connectionStatus:'open'}]):url.includes('Cobranca%202%20A')?Response.json([]):new Response('{}',{status:404});
 assert.equal((await evolutionServerFor(vpsEnv,'Teste VPS A',fetch)).id,'vps');
 assert.equal((await evolutionServerFor(vpsEnv,'Cobranca 2 A',fetch)).id,'render');
 assert.equal((await evolutionServerFor(vpsEnv,'Cobranca 9 A',fetch)).id,'render');
});

test('VPS fora do ar não derruba os números do Render',async()=>{
 const s=await evolutionServerFor(vpsEnv,'Cobranca 3 B',async()=>{throw Error('network')});
 assert.equal(s.id,'render');
});

test('envio do atendimento usa a VPS quando o número é dela',async()=>{
 const calls=[];
 const fetch=async(url,options)=>{calls.push({url,options});const body=options?.body?JSON.parse(options.body):null;
  if(url.includes('/instance/fetchInstances?instanceName='))return Response.json([{name:'Teste VPS C',connectionStatus:'open'}]);
  if(url.includes('/rpc/'))return Response.json(body.p_operation==='reserve'?{ok:true,shouldSend:true,instance:'Teste VPS C',jid:'5511000000000@s.whatsapp.net'}:{ok:true,receipt:'WA-1',at:1});
  if(url.includes('/message/sendText/'))return Response.json({key:{id:'WA-1',fromMe:true}});
  throw Error('inesperado '+url)};
 const r=await sendAttendanceMessage({cycleId:'11111111-1111-1111-1111-111111111111',requestId:'22222222-2222-2222-2222-222222222222',message:'Oi'},vpsEnv,{apikey:'public-test'},fetch);
 assert.equal(r.status,200);
 const send=calls.find(c=>c.url.includes('/message/sendText/'));
 assert.equal(send.url,'https://evo.exemplo.com.br/message/sendText/Teste%20VPS%20C');
 assert.equal(send.options.headers.apikey,'vps-key');
});

test('número do Render no banco compartilhado não é confundido com a VPS',async()=>{
 // A VPS responde 200 em connectionState para números do Render; a lista dela vem vazia.
 const fetch=async url=>url.includes('/connectionState/')?Response.json({instance:{state:'open'}}):Response.json([]);
 assert.equal((await evolutionServerFor(vpsEnv,'Cobranca 2 Z',fetch)).id,'render');
});
