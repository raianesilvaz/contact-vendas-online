import {validCpf} from './agent-tools.js';
import {customerDetailsWithEvidence} from './customer-evidence.js';
import {missingFieldsMessage} from './missing-fields.js';
const normalize=text=>String(text||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
const labels={name:/^(?:nome completo|nome)\s*[:=-]\s*(.+)$/i,birth:/^(?:data de nascimento|nascimento)\s*[:=-]\s*(.+)$/i,cpf:/^cpf\s*[:=-]\s*(.+)$/i,mother:/^nome da m[aã]e\s*[:=-]\s*(.+)$/i,email:/^(?:e-?mail)\s*[:=-]\s*(.+)$/i,phone2:/^(?:segundo (?:n[uú]mero(?: de contato)?|telefone)|telefone 2|contato 2)\s*[:=-]\s*(.+)$/i};
export function explicitException(body){const t=normalize(body);
 return /\b(?:quero|preciso|prefiro|posso|gostaria|pode|vou querer)\b.{0,45}\b(?:falar|conversar|atendido|atendida|atendente|pessoa|humano|equipe|vendedor)\b|\b(?:falar|conversar)\b.{0,25}\b(?:pessoa|humano|atendente)\b|\bme (?:transfira|transfere|encaminha)\b/.test(t)
 || /\bja sou cliente\b|\bja tenho (?:um )?(?:contrato|pedido|internet instalada|servico)\b|\b(?:meu contrato|minha fatura|meu pedido)\b.{0,35}\b(?:existente|atual|atrasad[a-z]*|errad[a-z]*|pagar|cancelar|problema)\b|\binternet.{0,20}(?:caiu|nao funciona)|(?:cancelar|cancelamento).{0,20}(?:contrato|servico)|\bsegunda via\b|\bvisita tecnica\b/.test(t)
 || /(?:nao (?:tenho|possuo)|sem).{0,25}(?:e-?mail|segundo (?:numero|telefone)|outro (?:numero|telefone))/.test(t)
 || /(?:nao (?:quero|vou)|desisti de|desisto de).{0,20}(?:contratar|continuar|comprar)/.test(t)
 || /\b(?:moro|endereco|instalar|minha casa|fica|residencia)\b.{0,35}\b(?:sitio|chacara|fazenda|zona rural|area rural|estrada vicinal)\b|^(?:area|zona) rural$/.test(t)
 || (/(?:fidelidade|multa|portabilidade|prazo)/.test(t)&&/(?:antes de (?:decidir|contratar|fechar)|so (?:contrato|fecho|continuo) se|indispensavel)/.test(t));
}
export function registrationStart(messages){return messages.findIndex(m=>m.direction==='out'&&(/an[aá]lise de cr[eé]dito.{0,60}(?:dados|precisar)/is.test(m.body||'')||[/nome completo\s*:/i,/data de nascimento\s*:/i,/nome da m[aã]e\s*:/i,/segundo (?:n[uú]mero|telefone).{0,15}:/i].filter(r=>r.test(m.body||'')).length>=2))}
function recover(messages,start,modelDetails){
 const found={};let expected='name';
 for(const m of messages.slice(start+1)){
  if(m.direction==='out'){
   const text=normalize(m.body);if(!/nome completo\s*:/.test(text)){
    if(/nome da mae/.test(text))expected='mother';else if(/nascimento/.test(text))expected='birth';else if(/cpf/.test(text))expected='cpf';else if(/segundo|outro (?:numero|telefone)/.test(text))expected='phone2';else if(/e-?mail/.test(text))expected='email';
   }continue;
  }
  if(m.direction!=='in')continue;
  for(const raw of String(m.body||'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean)){
   let labelled=false;for(const [key,re] of Object.entries(labels)){const match=raw.match(re);if(match){found[key]=match[1].trim();labelled=true;break}}if(labelled)continue;
   if(/^\d{2}[/-]\d{2}[/-]\d{4}$/.test(raw)){found.birth=raw;continue}
   if(/^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(raw)){found.email=raw;continue}
   const digits=raw.replace(/\D/g,'');if(/^[\d .()+/-]+$/.test(raw)&&/^\d{10,13}$/.test(digits)){
    if(expected==='phone2'||found.cpf||digits.length!==11)found.phone2=raw;else found.cpf=raw;continue;
   }
   if(!explicitException(raw)&&/^[\p{L}][\p{L} .'-]{3,100}$/u.test(raw)&&raw.trim().split(/\s+/).length>=2&&!/\b(?:nao|quero|preciso|porque|como|tenho|posso|dados|obrigad|cadastro)\b/.test(normalize(raw))){
    if(expected==='mother'||(found.name&&found.birth&&found.cpf&&String(m.body).includes('\n')&&!found.mother))found.mother=raw;else if(!found.name||expected==='name')found.name=raw;
   }
  }
 }
 const evidenced=customerDetailsWithEvidence(modelDetails||{},messages);
 return customerDetailsWithEvidence({...found,...Object.fromEntries(Object.entries(evidenced).filter(([,v])=>typeof v==='string'&&v.trim()))},messages);
}
export function guardRegistrationHandoff(result,config,messages){
 const start=registrationStart(messages);if(start<0)return null;
 const latest=messages.filter(m=>m.direction==='in').at(-1)?.body||'';if(explicitException(latest))return {...result,reason:'atendimento_humano',details:undefined};
 // Non-empty structured details already go through the original complete-order guard.
 if(Object.values(result.details||{}).some(v=>typeof v==='string'&&v.trim()))return null;
 const details=recover(messages,start,result.details);
 const missing=[['name','nome completo'],['birth','data de nascimento'],['mother','nome da mãe'],['email','e-mail'],['phone2','segundo telefone']].filter(([k])=>!details[k]).map(([,label])=>label);
 if(!validCpf(String(details.cpf||'').replace(/\D/g,'')))missing.push('CPF válido');
 if(!missing.length)return null;
 return {action:'reply',message:missingFieldsMessage(missing,config,messages,details),summary:''};
}
