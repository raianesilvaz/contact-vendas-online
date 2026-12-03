const form = document.querySelector('#saleForm');
const toast = document.querySelector('#toast');
const cpf = document.querySelector('#cpf');
const cpfField = cpf.closest('.field');
const cpfError = cpfField.querySelector('.error');
const defaultCpfError = cpfError.textContent;
const valorInternet = document.querySelector('#valorInternet');
const valorMovel = document.querySelector('#valorMovel');
const valorTotal = document.querySelector('#valorTotal');
const valorPromo = document.querySelector('#valorPromo');
const legacyPromoField = document.querySelector('#legacyPromoField');
const hasPromotion = document.querySelector('#hasPromotion');
const promotionToggleField = document.querySelector('#promotionToggleField');
const promotionMonths = document.querySelector('#promotionMonths');
const promotionMonthsField = document.querySelector('#promotionMonthsField');
const postPromoValue = document.querySelector('#postPromoValue');
const postPromoValueField = document.querySelector('#postPromoValueField');
const promotionNote = document.querySelector('#promotionNote');
const promotionSummary = document.querySelector('#promotionSummary');
const isMulti = document.querySelector('#isMulti');
const multiToggleWrap = document.querySelector('#multiToggleWrap');
const internetValueField = document.querySelector('#internetValueField');
const mobileValueField = document.querySelector('#mobileValueField');
const operatorSelect = form.elements.operadora;
let availableOperators = [];
const submitButton = document.querySelector('#submitButton');

function digits(value) { return value.replace(/\D/g, ''); }
function maskCpf(value) { return digits(value).slice(0, 11).replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2'); }
function maskPhone(value) { const d = digits(value).slice(0, 11); return d.length <= 10 ? d.replace(/(\d{2})(\d)/, '($1) $2').replace(/(\d{4})(\d)/, '$1-$2') : d.replace(/(\d{2})(\d)/, '($1) $2').replace(/(\d{5})(\d)/, '$1-$2'); }
function validMobile(value) { const d = digits(value); return /^[1-9][0-9]9[0-9]{8}$/.test(d); }
function validCpf(value) { const d = digits(value); if (d.length !== 11 || /^(\d)\1+$/.test(d)) return false; const calc = (base, factor) => { let sum = 0; for (const n of base) sum += Number(n) * factor--; const r = (sum * 10) % 11; return r === 10 ? 0 : r; }; return calc(d.slice(0, 9), 10) === Number(d[9]) && calc(d.slice(0, 10), 11) === Number(d[10]); }
function parseMoney(value) { return Number(value.replace(/\./g, '').replace(',', '.')); }
function formatMoneyInput(input) { const number = Number(digits(input.value)) / 100; input.value = number ? number.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : ''; }
function showToast(title, message, error = false) { document.querySelector('#toastTitle').textContent = title; document.querySelector('#toastMessage').textContent = message; toast.classList.toggle('toast-error', error); toast.classList.add('show'); setTimeout(() => toast.classList.remove('show'), 5000); }
window.showSaleAttachmentError = message => showToast('Anexo inválido', message, true);
let pendingAttachmentSaleId = null;
async function finishAttachments(saleId, isPartner) {
  submitButton.disabled = true;
  submitButton.querySelector('span').textContent = 'Enviando anexos...';
  let failed;
  try { ({ failed } = await window.saleAttachments.upload(saleId)); }
  catch { failed = window.saleAttachments.count(); }
  submitButton.disabled = false;
  if (failed) {
    pendingAttachmentSaleId = saleId;
    submitButton.querySelector('span').textContent = 'Tentar anexos novamente';
    showToast('Venda salva, anexos pendentes', `${failed} arquivo(s) não foram enviados. Tente novamente antes de sair desta página.`, true);
    return;
  }
  pendingAttachmentSaleId = null;
  submitButton.querySelector('span').textContent = isPartner ? 'Enviar indicação' : 'Salvar venda';
  showToast(isPartner ? 'Indicação enviada!' : 'Venda cadastrada!', 'Os dados e anexos foram enviados com sucesso.');
  form.reset();
  window.saleAttachments.reset();
  syncPricingMode();
  setTimeout(() => { window.location.href = 'vendas.html'; }, 1400);
}
const cpfExistingHint = document.createElement('small');
cpfExistingHint.id = 'cpfExistingHint';
cpfExistingHint.style.cssText = 'color:#8a5a12;margin-top:5px;font-size:12px;line-height:1.4';
cpfExistingHint.hidden = true;
cpfField.append(cpfExistingHint);
let cpfLookupSequence = 0;
function normalizeAddress(value) { return String(value || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR'); }
async function existingSalesForCpf(value) {
  if (!validCpf(value)) return [];
  const { data, error } = await window.supabaseClient.from('sales').select('full_address,address_complement,contract_number').eq('cpf', digits(value)).limit(20);
  if (error) { console.error('Falha ao verificar vendas do CPF:', error); return []; }
  return data || [];
}
async function showExistingCpfHint() {
  const sequence = ++cpfLookupSequence, value = cpf.value;
  cpfExistingHint.hidden = true;
  if (!validCpf(value)) return;
  await window.authReady;
  const sales = await existingSalesForCpf(value);
  if (sequence !== cpfLookupSequence || digits(cpf.value) !== digits(value)) return;
  if (!sales.length) return;
  const addresses = [...new Set(sales.map(sale => sale.full_address).filter(Boolean))];
  cpfExistingHint.textContent = `Este CPF já tem ${sales.length} venda(s) visível(is): ${addresses.slice(0, 3).join(' | ')}${addresses.length > 3 ? '…' : ''}. Você pode cadastrar outro plano em outro endereço.`;
  cpfExistingHint.hidden = false;
}

async function loadOperators() {
  const user = await window.authReady;
  if (!user) return;
  const { data, error } = await window.supabaseClient.from('operators').select('id, name').eq('active', true).order('name');
  if (error) { operatorSelect.innerHTML = '<option value="">Não foi possível carregar</option>'; showToast('Falha na conexão', 'Atualize a página e tente novamente.', true); return; }
  availableOperators = data;
  operatorSelect.innerHTML = '<option value="">Selecione a operadora</option>' + availableOperators.map((item) => `<option value="${item.id}">${item.name}</option>`).join('');
  operatorSelect.disabled = false;
  syncPricingMode();
}

function selectedOperatorIsClaro() {
  const selected = availableOperators.find((item) => item.id === operatorSelect.value);
  return selected?.name.trim().toLowerCase() === 'claro';
}

function moneyValue(input) {
  return input.value.trim() ? parseMoney(input.value) : 0;
}

function recalculateTotal() {
  if (!selectedOperatorIsClaro()) return;
  const total = moneyValue(valorInternet) + (isMulti.checked ? moneyValue(valorMovel) : 0);
  valorTotal.value = total > 0 ? total.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '';
  updateDiscountSummary();
}

function formatCurrency(value) {
  return Number(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function updateDiscountSummary() {
  if (!promotionSummary) return;
  const initialTotal = moneyValue(valorTotal);
  const months = Number(promotionMonths.value || 0);
  const afterValue = moneyValue(postPromoValue);
  promotionSummary.textContent = initialTotal > 0 && months >= 1 && months <= 6 && afterValue > initialTotal
    ? `O cliente pagará ${formatCurrency(initialTotal)} durante ${months} meses. A partir do ${months + 1}º mês, pagará ${formatCurrency(afterValue)}.`
    : 'Preencha a duração e o novo valor para conferir a cobrança.';
}

function syncPromotionMode() {
  const claro = selectedOperatorIsClaro();
  const active = claro && hasPromotion.checked;

  legacyPromoField.hidden = claro;
  promotionToggleField.hidden = !claro;
  promotionMonthsField.hidden = !active;
  postPromoValueField.hidden = !active;
  promotionNote.hidden = !active;
  promotionMonths.required = active;
  postPromoValue.required = active;

  if (claro) {
    valorPromo.value = '';
  } else {
    hasPromotion.checked = false;
    promotionMonths.value = '';
    postPromoValue.value = '';
  }

  if (!active) {
    promotionMonths.value = '';
    postPromoValue.value = '';
  }

  updateDiscountSummary();
}

function syncPricingMode() {
  const claro = selectedOperatorIsClaro();
  multiToggleWrap.hidden = !claro;
  internetValueField.hidden = !claro;
  mobileValueField.hidden = !claro || !isMulti.checked;
  valorInternet.required = claro;
  valorMovel.required = claro && isMulti.checked;
  valorTotal.readOnly = claro;
  valorTotal.required = true;

  if (claro) {
    recalculateTotal();
  } else {
    isMulti.checked = false;
    valorInternet.value = '';
    valorMovel.value = '';
    valorTotal.readOnly = false;
  }

  syncPromotionMode();
}

cpf.addEventListener('input', () => { cpf.value = maskCpf(cpf.value); cpfError.textContent = defaultCpfError; cpfExistingHint.hidden = true; ++cpfLookupSequence; });
cpf.addEventListener('blur', showExistingCpfHint);
document.querySelectorAll('.phone').forEach((input) => { input.addEventListener('input', () => { input.value = maskPhone(input.value); input.setCustomValidity(''); }); input.addEventListener('blur', () => { const ok = (!input.required && !input.value.trim()) || validMobile(input.value); input.setCustomValidity(ok ? '' : 'Informe um celular válido com DDD e 11 dígitos.'); input.closest('.field')?.classList.toggle('invalid', !ok); }); });
[valorInternet, valorMovel, valorTotal, valorPromo, postPromoValue].forEach((input) => input?.addEventListener('input', () => {
  formatMoneyInput(input);
  if (input === valorInternet || input === valorMovel) recalculateTotal();
  if (input === postPromoValue) updateDiscountSummary();
}));
const planoSelect=document.querySelector('#plano');

const planoPickerButton=document.querySelector('#planoPickerButton');
const planoPickerList=document.querySelector('#planoPickerList');
if(planoPickerButton&&planoPickerList){
 const closePicker=()=>{planoPickerList.hidden=true;planoPickerButton.setAttribute('aria-expanded','false');};
 const refreshPicker=()=>{planoPickerButton.firstChild.textContent=planoSelect.selectedOptions[0]?.textContent||'Selecione o plano';planoPickerList.innerHTML='';Array.from(planoSelect.options).forEach(option=>{if(!option.value)return;const item=document.createElement('button');item.type='button';item.className='contact-plan-picker-option';item.textContent=option.textContent;item.setAttribute('role','option');item.setAttribute('aria-selected',String(option.value===planoSelect.value));item.addEventListener('click',()=>{planoSelect.value=option.value;planoSelect.dispatchEvent(new Event('change',{bubbles:true}));closePicker();planoPickerButton.focus();});planoPickerList.appendChild(item);});};
 planoPickerButton.addEventListener('click',()=>{const opening=planoPickerList.hidden;planoPickerList.hidden=!opening;planoPickerButton.setAttribute('aria-expanded',String(opening));if(opening)planoPickerList.querySelector('[aria-selected="true"]')?.scrollIntoView({block:'nearest'});});
 document.addEventListener('click',e=>{if(!e.target.closest('.contact-plan-picker'))closePicker();});
 document.addEventListener('keydown',e=>{if(e.key==='Escape')closePicker();if((e.key==='ArrowDown'||e.key==='Enter'||e.key===' ')&&document.activeElement===planoPickerButton){e.preventDefault();planoPickerButton.click();if(!planoPickerList.hidden)planoPickerList.querySelector('.contact-plan-picker-option')?.focus();}});
 planoSelect.addEventListener('change',refreshPicker);refreshPicker();
}

operatorSelect.addEventListener('change', syncPricingMode);
isMulti.addEventListener('change', () => {
  if (!isMulti.checked) valorMovel.value = '';
  syncPricingMode();
});
hasPromotion.addEventListener('change', syncPromotionMode);
promotionMonths.addEventListener('change', updateDiscountSummary);
form.addEventListener('input', (event) => event.target.closest('.field')?.classList.remove('invalid'));

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (pendingAttachmentSaleId) {
    await finishAttachments(pendingAttachmentSaleId, (await window.authReady)?.profile.role === 'parceiro');
    return;
  }
  cpfError.textContent = defaultCpfError;
  let valid = true;
  form.querySelectorAll('[required]').forEach((input) => { const ok = input.checkValidity() && (input !== cpf || validCpf(input.value)); input.closest('.field').classList.toggle('invalid', !ok); if (!ok) valid = false; });
  // Both fields must be Brazilian mobile numbers (DDD + 9 + 8 digits).
  for (const [name,required] of [['telefone1',true],['telefone2',false]]) {
    const input=form.elements[name];
    const ok=(!input.value.trim()&&!required)||validMobile(input.value);
    input.closest('.field').classList.toggle('invalid',!ok);
    input.setCustomValidity(ok?'':'Informe um celular válido com DDD e 11 dígitos.');
    if(!ok)valid=false;
  }
  if (!valid) { const invalid=form.querySelector('.invalid input, .invalid select'); invalid?.focus(); if(invalid?.classList.contains('phone')) invalid.reportValidity(); return; }

  const user = await window.authReady;
  if (!user) return;
  const existingSales = await existingSalesForCpf(cpf.value);
  const address = normalizeAddress(form.elements.endereco.value);
  const complement = normalizeAddress(form.elements.complemento.value);
  if (existingSales.some(sale => normalizeAddress(sale.full_address) === address && normalizeAddress(sale.address_complement) === complement)) {
    if (!window.confirm('Este CPF já tem uma venda neste endereço. Confirme se este é mesmo um segundo plano antes de continuar.')) return;
  }
  const isPartner = user.profile.role === 'parceiro';
  submitButton.disabled = true;
  submitButton.querySelector('span').textContent = 'Salvando...';

  const data = new FormData(form);
  const claro = selectedOperatorIsClaro();
  const multi = claro && isMulti.checked;
  const internetValue = claro ? moneyValue(valorInternet) : null;
  const mobileValue = multi ? moneyValue(valorMovel) : null;
  const totalValue = claro ? internetValue + (mobileValue || 0) : moneyValue(valorTotal);
  const promoRaw = data.get('valor_promo')?.trim() || '';
  const promoValue = !claro && promoRaw ? parseMoney(promoRaw) : null;
  const promotionActive = claro && hasPromotion.checked;
  const promotionDuration = promotionActive ? Number(promotionMonths.value) : null;
  const afterPromotionValue = promotionActive ? moneyValue(postPromoValue) : null;

  if (promoValue !== null && (promoValue <= 0 || promoValue > totalValue)) {
    valorPromo.closest('.field').classList.add('invalid');
    valorPromo.focus();
    submitButton.disabled = false;
    submitButton.querySelector('span').textContent = isPartner ? 'Enviar indicação' : 'Salvar venda';
    return;
  }

  if (promotionActive && (promotionDuration < 1 || promotionDuration > 6 || afterPromotionValue <= totalValue)) {
    if (promotionDuration < 1 || promotionDuration > 6) promotionMonthsField.classList.add('invalid');
    if (afterPromotionValue <= totalValue) postPromoValueField.classList.add('invalid');
    (promotionDuration < 1 || promotionDuration > 6 ? promotionMonths : postPromoValue).focus();
    submitButton.disabled = false;
    submitButton.querySelector('span').textContent = isPartner ? 'Enviar indicação' : 'Salvar venda';
    return;
  }

  if (!planoSelect.value || !Array.from(planoSelect.options).some(option => option.value === planoSelect.value && option.value !== 'outro')) { showToast('Plano obrigatório', 'Selecione um plano disponível na lista.', true); return; }
  const sale = { seller_id: user.id, origin: isPartner ? 'parceiro' : 'interna', operator_id: data.get('operadora'), plan_name: data.get('plano').trim(), is_multi: multi, internet_value: internetValue, mobile_value: mobileValue, value: totalValue, promo_value: promoValue, has_promotion: promotionActive, promotion_months: promotionDuration, post_promo_value: afterPromotionValue, due_day: Number(digits(data.get('vencimento'))), customer_name: data.get('nome').trim(), mother_name: data.get('mae').trim(), birth_date: window.ContactBirthDate.toISO(data.get('nascimento')), cpf: digits(data.get('cpf')), full_address: data.get('endereco').trim(), address_complement: data.get('complemento').trim() || null, phone_1: digits(data.get('telefone1')), phone_2: digits(data.get('telefone2')) || null, email: data.get('email').trim().toLowerCase() };
  const { data: savedSale, error } = await window.supabaseClient.from('sales').insert(sale).select('id').single();

  submitButton.disabled = false;
  submitButton.querySelector('span').textContent = isPartner ? 'Enviar indicação' : 'Salvar venda';
  if (error) {
    if (error.code === '23505') { showToast('Venda duplicada', 'Um identificador desta venda já está em uso. Confira os dados e tente novamente.', true); return; }
    showToast('Não foi possível salvar', error.code === '42501' ? 'Seu usuário não tem permissão para cadastrar vendas.' : 'Confira os dados e tente novamente.', true);
    return;
  }

  if (window.saleAttachments?.hasFiles()) {
    await finishAttachments(savedSale.id, isPartner);
    return;
  }

  showToast(isPartner ? 'Indicação enviada!' : 'Venda cadastrada!', isPartner ? 'Os dados foram gravados e já estão em Minhas indicações.' : 'Os dados foram gravados e já estão em Minhas vendas.');
  form.reset();
  syncPricingMode();
  setTimeout(() => { window.location.href = 'vendas.html'; }, 1400);
});

document.querySelector('#clearButton').addEventListener('click', () => { if (pendingAttachmentSaleId) { window.location.href = 'vendas.html'; return; } if (confirm('Deseja limpar todos os campos preenchidos?')) { form.reset(); window.saleAttachments?.reset(); syncPricingMode(); cpfError.textContent = defaultCpfError; cpfExistingHint.hidden = true; ++cpfLookupSequence; form.querySelectorAll('.invalid').forEach((element) => element.classList.remove('invalid')); } });
document.querySelector('#menuButton').addEventListener('click', () => document.querySelector('#sidebar').classList.toggle('open'));
loadOperators();

 // One-time customer handoff from attendance; never restore on reload.
 (() => {
   const key='contact-sale-prefill-once';
   let raw;
   try { raw=sessionStorage.getItem(key);sessionStorage.removeItem(key); } catch { return; }
   if(!raw)return;
   try {
     const nav=performance.getEntriesByType('navigation')[0];
     if(nav&&nav.type!=='navigate')return;
     const {at,data}=JSON.parse(raw);
     if(!data||!Number.isFinite(at)||Date.now()-at>60000||Date.now()<at)return;
     const map={name:'nome',cpf:'cpf',mother:'mae',birth:'nascimento',phone:'telefone1',phone2:'telefone2',email:'email',cep:'address_cep',address:'address_street',number:'address_number',district:'address_district',city:'address_city',state:'address_state'};
     for(const [key,name] of Object.entries(map)){
       const el=form.elements[name];if(!el||typeof data[key]!=='string'||!data[key])continue;
       let v=data[key];
       if(key==='cpf')v=maskCpf(v);
       if(key==='phone'||key==='phone2'){let d=digits(v);if(d.length===13&&d.startsWith('55'))d=d.slice(2);v=maskPhone(d);}
       if(key==='birth'&&/^\d{4}-\d{2}-\d{2}$/.test(v))v=v.split('-').reverse().join('/');
       if(key==='cep')v=digits(v).slice(0,8).replace(/^(\d{5})(\d)/,'$1-$2');
       if(key==='state')v=v.trim().toUpperCase();
       el.value=v;
     }
     window.addEventListener('pagehide',()=>{form.reset();},{once:true});
     showToast('Dados importados','Confira os dados do cliente e selecione o plano manualmente.');
   } catch { /* Invalid or expired handoff is discarded. */ }
 })();
