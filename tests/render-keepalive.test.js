import test from 'node:test';
import assert from 'node:assert/strict';
import {keepRenderAwake,shouldKeepRenderAwake} from '../worker/render-keepalive.js';
const at=value=>Date.parse(value+'-03:00');

test('chama a cada 10 min no horário de cobrança, com folga antes e depois',()=>{
  for(const t of ['2026-12-21T08:50:00','2026-12-21T09:00:00','2026-12-26T15:30:00','2026-12-21T21:10:00'])assert.equal(shouldKeepRenderAwake(at(t)),true,t);
  for(const t of ['2026-12-21T08:40:00','2026-12-21T21:20:00','2026-12-21T09:05:00','2026-12-21T02:00:00','2026-12-27T12:00:00'])assert.equal(shouldKeepRenderAwake(at(t)),false,t);
});
test('sábado à noite em UTC ainda é sábado em Brasília',()=>{
  assert.equal(shouldKeepRenderAwake(Date.parse('2026-12-27T00:00:00Z')),true);
});
test('nunca fica 15 min sem chamada e cabe no limite mensal do Render',()=>{
  let last=null,hours=0;
  for(let t=at('2026-12-01T00:00:00');t<at('2027-01-01T00:00:00');t+=60000)if(shouldKeepRenderAwake(t)){
    if(last&&t-last<3600000)assert.ok(t-last<=600000);
    hours+=1/6;last=t;
  }
  assert.ok(hours<400,String(hours));
});
test('só consulta a página inicial, sem chave, e avisa quando falha',async()=>{
  const calls=[],ok=async(url,options)=>{calls.push([url,options]);return new Response('{}')};
  assert.equal(await keepRenderAwake(at('2026-12-21T03:00:00'),ok),false);
  assert.equal(calls.length,0);
  assert.equal(await keepRenderAwake(at('2026-12-21T10:00:00'),ok),true);
  assert.equal(calls[0][0],'https://contact-evolution.onrender.com/');
  assert.equal(calls[0][1].headers,undefined);
  assert.equal(calls[0][1].method,undefined);
  await assert.rejects(keepRenderAwake(at('2026-12-21T10:00:00'),async()=>new Response('',{status:503})),/http_503/);
});
