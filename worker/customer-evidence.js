// Personal data must occur in an incoming message from this attendance.
// Agent instructions, examples, assistant messages and model summaries are not evidence.
const personalFields = ['name', 'birth', 'cpf', 'mother', 'email', 'phone', 'phone2'];
const words = value => String(value || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
const digits = value => String(value || '').replace(/\D/g, '');
const phone = value => { const n = digits(value); return /^55\d{10,11}$/.test(n) ? n.slice(2) : n; };
function numbers(body) {
  // Do not join unrelated fields, lines or separate messages into a new value.
  return String(body).match(/\d(?:[ .()+\/-]*\d)*/g) || [];
}
function supported(field, value, bodies) {
  if (!value.trim()) return false;
  if (field === 'email') return bodies.some(body => (body.match(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi) || []).some(email => email.toLowerCase() === value.trim().toLowerCase()));
  if (['cpf', 'phone', 'phone2', 'birth'].includes(field)) {
    const expected = digits(value);
    if (field === 'birth' && expected.length !== 8) return false;
    if (field === 'cpf' && expected.length !== 11) return false;
    if (['phone', 'phone2'].includes(field) && !/^\d{10,11}$/.test(phone(value))) return false;
    return bodies.some(body => numbers(body).some(part => field === 'phone' || field === 'phone2' ? phone(part) === phone(value) : digits(part) === expected));
  }
  const expected = words(value);
  return Boolean(expected) && bodies.some(body => (' ' + words(body) + ' ').includes(' ' + expected + ' '));
}
export function customerDetailsWithEvidence(details, messages) {
  const safe = {...details};
  const bodies = (messages || []).filter(m => m.direction === 'in' && typeof m.body === 'string').map(m => m.body);
  for (const field of personalFields) {
    const value = typeof safe[field] === 'string' ? safe[field] : '';
    safe[field] = supported(field, value, bodies) ? value.trim() : '';
  }
  return safe;
}
export function orderSummary(details) {
  const labels = {cep:'CEP',number:'Número',city:'Cidade',address:'Endereço',district:'Bairro',state:'Estado',plan:'Plano',due:'Vencimento',autoDebit:'Débito automático',name:'Nome completo',birth:'Data de nascimento',cpf:'CPF',mother:'Nome da mãe',email:'E-mail',phone:'Telefone',phone2:'Segundo número de contato'};
  return Object.entries(labels).filter(([key]) => details[key]).map(([key, label]) => `${label}: ${details[key]}`).join('\n');
}
