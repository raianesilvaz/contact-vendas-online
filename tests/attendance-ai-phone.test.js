import test from 'node:test';
import assert from 'node:assert/strict';
import { customerPhoneReply, PHONE_REQUEST_MARK } from '../worker/attendance-ai.js';

const ask = {direction:'out',body:`Perfeito! Me passa também seu número de ${PHONE_REQUEST_MARK}, por favor?`};

test('número respondido logo depois do pedido vira telefone com 55',()=>{
 assert.equal(customerPhoneReply([ask,{direction:'in',body:'(16) 99730-1646'}]),'5516997301646');
 assert.equal(customerPhoneReply([ask,{direction:'in',body:'é +55 11 9 8888-7777 esse mesmo'}]),'5511988887777');
 assert.equal(customerPhoneReply([ask,{direction:'in',body:'ok'},{direction:'in',body:'16997301646'}]),'5516997301646');});

test('sem pedido, CPF, fixo ou número inválido não viram telefone',()=>{
 assert.equal(customerPhoneReply([{direction:'out',body:'Qual seu CPF?'},{direction:'in',body:'16997301646'}]),'');
 assert.equal(customerPhoneReply([ask,{direction:'in',body:'meu cpf 123.456.789-09'}]),'');
 assert.equal(customerPhoneReply([ask,{direction:'in',body:'16 3333-4444'}]),'');
 assert.equal(customerPhoneReply([ask,{direction:'in',body:'00 99999-9999'}]),'');
 assert.equal(customerPhoneReply([]),'');});
