import {test} from 'node:test';
import assert from 'node:assert/strict';
import '../../public/fpd-data.js';
import '../../public/finance-fpd-data.js';
const {parse,isoDate}=globalThis.contactFinanceFpd;
const h=['NUM_FATURA','NUM_CONTRATO','DAT_VENCIMENTO','DIA_VCTO','DAT_PAGAMENTO','DSC_SITUACAO_COBRANCA','DIAS_EM_ABERTO','ACOMPANHAMENTO'];
test('uses complete invoice due date, not day-of-month; preserves paid-and-overdue evidence',()=>{
 const [r]=parse([h,['1°FATURA',233634846,'10/11/2026',10,'26/11/2026','PAGAMENTO COM MULTA',16,'VENCIDO']]);
 assert.equal(r.due_date,'2026-11-10');assert.equal(r.payment_date,'2026-11-26');assert.equal(r.follow_up,'VENCIDO');assert.equal(r.invoice_no,1);
});
test('accepts Excel serial dates and blanks, and rejects impossible dates',()=>{
 assert.equal(isoDate(46336,'test'),'2026-11-10');
 assert.equal(isoDate('','test'),null);
 assert.throws(()=>isoDate('31/02/2026','test'),/inválida/);
 assert.throws(()=>isoDate('10','test'),/completa/);
});
test('requires payment and full due-date columns; rejects normalized duplicate keys and nonnumeric contracts',()=>{
 assert.throws(()=>parse([['NUM_FATURA','NUM_CONTRATO'],['1','12']]),/DAT_VENCIMENTO/);
 assert.throws(()=>parse([h,['1','0012'],['1','12']]),/duplicados/);
 assert.throws(()=>parse([h,['1','ABC']]),/somente números/);
});
test('keeps nonpayment situations available for server-side exclusion',()=>{
 const [r]=parse([h,['4ª FATURA','123','15/12/2026',15,'','NAO EMITIDO',-3,'NO PRAZO']]);
 assert.equal(r.payment_date,null);assert.equal(r.collection_situation,'NAO EMITIDO');assert.equal(r.invoice_no,4);
});
