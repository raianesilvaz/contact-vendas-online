// Saúde do sistema: leitura em get_system_health (números, envios, rotinas e espaço)
// e verificação ao vivo dos servidores, feita só ao abrir a tela ou no botão Atualizar.
(() => {
  // Plano Pro do Supabase: 8 GB de banco incluídos. Se o plano mudar, ajustar aqui.
  const DB_LIMIT = 8 * 1024 ** 3;
  const SIGNAL_LIMIT = 5 * 60000;
  const SERVERS = {vps: 'Hostinger', render: 'Render'};
  const SENDS = {ai: 'Respostas da IA', billing: 'Cobranças', post_sale: 'Pós-venda'};
  const STORAGE = {
    whatsapp: 'Conversas do WhatsApp', logs: 'Registros técnicos e monitoramento',
    coverage: 'Mapa de cobertura', service: 'Atendimento, IA e envios',
    business: 'Vendas, clientes e financeiro', other: 'Estrutura interna do banco'
  };
  const ROUTINES = {
    'purge-sale-attachments-hourly': 'Limpeza de anexos de vendas',
    'installation-reminders-start-period': 'Lembretes de instalação',
    'employee-task-reminders': 'Lembretes de tarefas',
    'contact-team-goal-notifications': 'Avisos da meta da equipe',
    'contact-attendance-sync': 'Chegada das conversas em Atendimentos',
    'contact-attendance-ai': 'Respostas da IA',
    'contact-attendance-followups': 'Reengajamento de clientes',
    'contact_inbound_contact_sync': 'Atualização de contatos',
    'contact-billing-automatic': 'Cobrança automática',
    'contact-guardian-monitor': 'Monitor de mensagens',
    'contact-cron-history-cleanup': 'Limpeza do histórico técnico',
    'contact-post-sale': 'Mensagens de pós-venda'
  };

  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const num = n => new Intl.NumberFormat('pt-BR').format(Number(n) || 0);
  const plural = (n, one, many) => `${num(n)} ${Number(n) === 1 ? one : many}`;
  const size = bytes => {
    const mb = Number(bytes || 0) / 1024 ** 2;
    return mb >= 1024 ? `${(mb / 1024).toFixed(1).replace('.', ',')} GB` : `${Math.round(mb)} MB`;
  };
  function ago(value, now) {
    if (!value) return '';
    const minutes = Math.max(0, Math.floor((now - Date.parse(value)) / 60000));
    if (minutes < 1) return 'agora';
    if (minutes < 60) return `há ${minutes} min`;
    if (minutes < 1440) return `há ${Math.floor(minutes / 60)} h`;
    return `há ${plural(Math.floor(minutes / 1440), 'dia', 'dias')}`;
  }

  // "open" no banco não basta: se o servidor cai, o número continua marcado como conectado.
  function numberStatus(n, now) {
    const silent = !n.last_signal || now - Date.parse(n.last_signal) > SIGNAL_LIMIT;
    if (n.state === 'open' && !silent) return {level: 'ok', text: 'Conectado'};
    if (n.state === 'open') return {level: 'bad', text: 'Sem sinal'};
    if (n.state === 'connecting') return {level: 'bad', text: 'Aguardando QR Code'};
    return {level: 'bad', text: 'Desconectado'};
  }
  function sendStatus(s) {
    const problems = s.failed + s.uncertain, total = problems + s.sent;
    if (!total) return {level: 'idle', text: 'Sem envios'};
    const failingNow = problems > 0 && (!s.last_sent || Date.parse(s.last_failed) > Date.parse(s.last_sent));
    const many = problems >= 3 && problems / total >= .1;
    if (failingNow && many) return {level: 'bad', text: 'Falhando'};
    if (failingNow) return {level: 'warn', text: 'Último envio falhou'};
    if (many) return {level: 'warn', text: 'Teve falhas, já voltou'};
    return {level: 'ok', text: 'Funcionando'};
  }
  function routineStatus(r) {
    if (!r.active) return {level: 'idle', text: 'Desligada'};
    if (r.late) return {level: 'bad', text: 'Parada'};
    if (r.failed_24h > 0) return {level: 'warn', text: plural(r.failed_24h, 'falha em 24h', 'falhas em 24h')};
    return {level: 'ok', text: 'Em dia'};
  }
  const routineName = name => ROUTINES[name] || name;

  // Lista "O que precisa de atenção", do mais grave para o menos grave.
  function findIssues(data, services = {}) {
    const now = Date.parse(data.measured_at), issues = [];
    const numbers = data.numbers || [];
    for (const [server, serverName] of Object.entries(SERVERS)) {
      const silent = numbers.filter(n => n.server === server && numberStatus(n, now).text === 'Sem sinal');
      if (silent.length) issues.push({level: 'bad', title: `${silent.map(n => n.label).join(', ')}: sem sinal do servidor ${serverName}`,
        text: `Último sinal ${ago(silent.map(n => n.last_signal).filter(Boolean).sort().pop(), now) || 'desconhecido'}. As mensagens podem não estar entrando nem saindo. Confira o servidor ${serverName}.`});
    }
    const off = numbers.filter(n => n.state !== 'open');
    if (off.length) issues.push({level: 'bad', title: `${off.map(n => n.label).join(', ')}: WhatsApp desconectado`,
      text: 'Reconecte pelo QR Code na tela Números.', href: 'numeros.html', link: 'Abrir Números'});
    for (const [key, name] of Object.entries(SENDS)) {
      const s = data.sends?.[key];
      if (!s) continue;
      const status = sendStatus(s);
      if (!['bad', 'warn'].includes(status.level)) continue;
      const parts = [s.failed && plural(s.failed, 'falhou', 'falharam'), s.uncertain && plural(s.uncertain, 'sem confirmação', 'sem confirmação')].filter(Boolean).join(' e ');
      issues.push({level: status.level, title: `${name}: ${status.text.toLowerCase()}`,
        text: `Nas últimas 24h, ${plural(s.sent, 'enviada', 'enviadas')}, ${parts}. Última falha ${ago(s.last_failed, now)}.`});
    }
    for (const r of data.routines || []) {
      const status = routineStatus(r);
      if (status.level === 'bad') issues.push({level: 'bad', title: `Rotina parada: ${routineName(r.name)}`, text: r.last_run ? `Última execução ${ago(r.last_run, now)}.` : 'Nenhuma execução recente registrada.'});
      if (status.level === 'warn') issues.push({level: 'warn', title: `Rotina com falhas: ${routineName(r.name)}`, text: `${status.text}.`});
    }
    const used = Number(data.database_bytes || 0) / DB_LIMIT;
    if (used >= .75) issues.push({level: used >= .9 ? 'bad' : 'warn', title: `Banco com ${Math.round(used * 100)}% do espaço usado`, text: 'Planeje uma limpeza ou aumento de espaço.'});
    for (const s of Object.values(services)) if (s.level === 'bad') issues.push({level: 'bad', title: `${s.name} não respondeu`, text: s.text});
    return issues.sort((a, b) => (a.level === 'bad' ? 0 : 1) - (b.level === 'bad' ? 0 : 1));
  }
  globalThis.contactHealth = {numberStatus, sendStatus, routineStatus, findIssues, ago, size};

  if (typeof document === 'undefined' || !document.querySelector('#healthSummary')) return;
  const $ = id => document.getElementById(id);
  const pill = s => `<span class="hs-pill" data-level="${s.level}">${esc(s.text)}</span>`;
  const setHtml = (id, html) => { if ($(id).innerHTML !== html) $(id).innerHTML = html; };
  let data = null, loadFailed = false, loading = false, checking = false;
  const services = {};

  function renderSummary() {
    if (!data) return;
    const issues = findIssues(data, services), bad = issues.some(i => i.level === 'bad');
    $('healthSummary').dataset.level = loadFailed ? 'idle' : bad ? 'bad' : issues.length ? 'warn' : 'ok';
    $('summaryTitle').textContent = loadFailed ? 'Dados desatualizados' : issues.length ? plural(issues.length, 'ponto precisa de atenção', 'pontos precisam de atenção') : 'Tudo funcionando';
    $('summaryText').textContent = loadFailed ? 'Não foi possível atualizar agora. Os dados abaixo são da última leitura.' : issues.length ? 'Veja abaixo o que aconteceu e o que fazer.' : 'Números, envios, rotinas e banco estão normais.';
    setHtml('issues', issues.map(i => `<li data-level="${i.level}"><div><strong>${esc(i.title)}</strong><p>${esc(i.text)}</p></div>${i.href ? `<a href="${i.href}">${esc(i.link)}</a>` : ''}</li>`).join(''));
    $('issues').hidden = !issues.length;
  }

  function render() {
    const now = Date.parse(data.measured_at);
    const empty = text => `<p class="hs-empty">${text}</p>`;
    const numbers = data.numbers || [];
    $('numbersCount').textContent = data.numbers ? `${numbers.filter(n => numberStatus(n, now).level === 'ok').length} de ${numbers.length} conectados` : '';
    setHtml('numbers', numbers.length ? `<table class="hs-table"><thead><tr><th>Número</th><th>Servidor</th><th>Situação</th><th>Último sinal</th><th>Última mensagem recebida</th></tr></thead><tbody>${numbers.map(n => `<tr><td><strong>${esc(n.label)}</strong></td><td>${SERVERS[n.server] || esc(n.server)}</td><td>${pill(numberStatus(n, now))}</td><td data-label="Último sinal">${ago(n.last_signal, now) || '—'}</td><td data-label="Última mensagem">${ago(n.last_message, now) || 'nenhuma em 3 dias'}</td></tr>`).join('')}</tbody></table>` : empty(data.numbers ? 'Nenhum número cadastrado.' : 'Informação indisponível.'));

    setHtml('sends', data.sends ? Object.entries(SENDS).map(([key, name]) => {
      const s = data.sends[key];
      return `<article class="hs-card"><header><h3>${name}</h3>${pill(sendStatus(s))}</header><strong class="hs-big">${num(s.sent)}</strong><span>${Number(s.sent) === 1 ? 'enviada' : 'enviadas'}</span><dl><div><dt>Falharam</dt><dd>${num(s.failed)}</dd></div><div><dt>Sem confirmação</dt><dd>${num(s.uncertain)}</dd></div><div><dt>Último envio</dt><dd>${ago(s.last_sent, now) || '—'}</dd></div></dl></article>`;
    }).join('') : empty('Informação indisponível.'));

    const routines = data.routines || [], fine = routines.filter(r => ['ok', 'idle'].includes(routineStatus(r).level)).length;
    $('routinesCount').textContent = data.routines ? (fine === routines.length ? `${routines.length} rotinas em dia` : `${fine} de ${routines.length} em dia`) : 'Informação indisponível';
    setHtml('routines', routines.map(r => `<li><span>${esc(routineName(r.name))}</span><small>${ago(r.last_run, now) || '—'}</small>${pill(routineStatus(r))}</li>`).join(''));

    const total = Number(data.database_bytes || 0), pct = total / DB_LIMIT * 100;
    $('dbUsage').textContent = `${size(total)} de 8 GB`;
    $('dbPercent').textContent = `${pct.toFixed(1).replace('.', ',')}% usado`;
    $('dbBar').style.width = `${Math.min(100, pct)}%`;
    $('dbBar').dataset.level = pct >= 90 ? 'bad' : pct >= 75 ? 'warn' : 'ok';
    const areas = {...(data.storage || {})}, known = Object.values(areas).reduce((sum, b) => sum + Number(b), 0);
    if (known) areas.other = Math.max(0, total - known);
    setHtml('storage', Object.entries(areas).sort((a, b) => b[1] - a[1]).map(([key, bytes]) => `<li><span>${STORAGE[key] || esc(key)}</span><strong>${size(bytes)}</strong></li>`).join(''));
    $('records').textContent = `${plural(data.sales_count, 'venda', 'vendas')} · ${plural(data.profiles_count, 'usuário', 'usuários')} · ${plural(data.notifications_count, 'notificação', 'notificações')}`;
    $('healthUpdated').textContent = `Atualizado às ${new Date(data.measured_at).toLocaleTimeString('pt-BR', {hour: '2-digit', minute: '2-digit'})}`;
  }

  async function load() {
    if (loading) return;
    loading = true;
    try {
      const started = performance.now(), result = await window.supabaseClient.rpc('get_system_health');
      if (result.error || !result.data) throw result.error || new Error('sem dados');
      data = result.data; loadFailed = false;
      setService('database', 'Banco de dados (Supabase)', 'ok', `Respondeu em ${Math.round(performance.now() - started)} ms`);
      render();
    } catch {
      loadFailed = true;
      setService('database', 'Banco de dados (Supabase)', 'bad', 'Não respondeu à consulta.');
      if (!data) {
        $('healthSummary').dataset.level = 'bad';
        $('summaryTitle').textContent = 'Não foi possível consultar os dados';
        $('summaryText').textContent = 'Tente de novo em Atualizar. Se continuar, confira o painel do Supabase.';
        document.querySelectorAll('.hs-loading').forEach(el => { el.textContent = 'Informação indisponível.'; });
      }
    } finally { loading = false; renderSummary(); }
  }

  function setService(id, name, level, text) {
    services[id] = {name, level, text};
    const labels = {ok: 'Funcionando', bad: 'Com problema', idle: 'Não configurado', wait: 'Verificando'};
    setHtml('services', ['database', 'vps', 'render', 'openai'].filter(k => services[k]).map(k => {
      const s = services[k];
      return `<li><div><strong>${esc(s.name)}</strong><small>${esc(s.text)}</small></div>${pill({level: s.level, text: labels[s.level]})}</li>`;
    }).join(''));
  }
  async function checkService(id, name, url, token) {
    setService(id, name, 'wait', 'Pode levar alguns segundos');
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 45000), started = performance.now();
    try {
      const response = await fetch(url, {headers: {Authorization: `Bearer ${token}`}, cache: 'no-store', signal: controller.signal});
      const body = await response.json().catch(() => ({}));
      if (body.notConfigured) setService(id, name, 'idle', 'Servidor não configurado');
      else if (!response.ok || !body.ok) setService(id, name, 'bad', body.error || `Erro ${response.status}`);
      else setService(id, name, 'ok', `Respondeu em ${((performance.now() - started) / 1000).toFixed(1).replace('.', ',')} s`);
    } catch (error) {
      setService(id, name, 'bad', error?.name === 'AbortError' ? 'Não respondeu em 45 segundos' : 'Falha de comunicação');
    } finally { clearTimeout(timer); renderSummary(); }
  }
  async function checkServices() {
    if (checking) return;
    checking = true;
    try {
      const {data: {session}} = await window.supabaseClient.auth.getSession(), token = session?.access_token;
      if (!token) return;
      await Promise.all([
        checkService('vps', 'WhatsApp — servidor Hostinger', '/api/evolution/health?server=vps', token),
        checkService('render', 'WhatsApp — servidor Render', '/api/evolution/health?server=render', token),
        checkService('openai', 'Inteligência artificial (OpenAI)', '/api/openai/health', token)
      ]);
    } finally { checking = false; }
  }

  $('menuButton').addEventListener('click', () => $('sidebar').classList.toggle('open'));
  $('refresh').addEventListener('click', async () => {
    $('refresh').disabled = true;
    try { await Promise.all([load(), checkServices()]); } finally { $('refresh').disabled = false; }
  });
  (async () => {
    const user = await window.authReady;
    if (!user) return;
    if (user.profile.role !== 'admin') { location.replace('vendas.html'); return; }
    load(); checkServices();
    setInterval(() => { if (!document.hidden) load(); }, 60000);
  })();
})();
