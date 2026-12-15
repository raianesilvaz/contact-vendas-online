// Fila BKO em Kanban: colunas por status. Arrastar (só admin) abre a tela de tratamento
// com o novo status já escolhido; nada é gravado até "Salvar classificação".
(() => {
  const toolbar = document.querySelector('.queue-toolbar'), layout = document.querySelector('.bko-layout'), detailPanel = document.querySelector('#detailPanel');
  if (!toolbar || !layout || typeof window.openSale !== 'function') return;
  const COLUMNS = [
    ['pendente', 'Aguardando análise'], ['em_analise', 'Em análise'], ['aguardando_hp', 'Aguardando HP'],
    ['pendente_aceite', 'Aceite pendente'], ['pendente_instalacao', 'Pendente de instalação'], ['conectado', 'Conectado']
  ];
  const CLOSED = [['reprovada', 'Reprovado'], ['cancelada', 'Cancelado']];
  const LIMIT = 60, DAY = 86400000;
  const VIEW_KEY = 'contact.bko.view';
  let mode = 'list', board = {}, counts = {}, pending = null, loading = 0, closedOpen = false;

  const switcher = document.createElement('div');
  switcher.className = 'bko-view-switch';
  switcher.setAttribute('role', 'group');
  switcher.setAttribute('aria-label', 'Modo de visualização');
  switcher.innerHTML = '<button type="button" data-view="list" class="active">Lista</button><button type="button" data-view="kanban">Kanban</button>';
  toolbar.prepend(switcher);

  const host = document.createElement('section');
  host.className = 'bko-kanban';
  host.hidden = true;
  host.setAttribute('aria-label', 'Vendas por status');
  layout.before(host);

  const isAdmin = () => window.currentUser?.profile?.role === 'admin';
  const esc = v => escapeHtml(v);
  const since = s => new Date(s.updated_at || s.created_at).getTime();
  const ageLabel = ms => { const d = Math.floor(ms / DAY); if (d >= 1) return d + (d === 1 ? ' dia' : ' dias'); const h = Math.floor(ms / 3600000); return h >= 1 ? h + 'h' : 'agora'; };

  function columnQuery(status) {
    let q = window.listQuery().eq('status', status);
    let c = window.countQuery().eq('status', status);
    if (status === 'conectado') {
      const from = new Date(Date.now() - 7 * DAY).toISOString();
      q = q.gte('updated_at', from).order('updated_at', { ascending: false });
      c = c.gte('updated_at', from);
    } else if (status === 'reprovada' || status === 'cancelada') {
      const from = new Date(Date.now() - 30 * DAY).toISOString();
      q = q.gte('created_at', from).order('created_at', { ascending: false });
      c = c.gte('created_at', from);
    } else {
      q = q.order('created_at', { ascending: true });
    }
    return Promise.all([q.limit(LIMIT), c]);
  }

  async function loadBoard() {
    const ticket = ++loading;
    if (!Object.keys(board).length) host.innerHTML = '<div class="loading-card">Carregando o Kanban...</div>';
    const all = [...COLUMNS, ...CLOSED];
    const results = await Promise.all(all.map(([status]) => columnQuery(status)));
    if (ticket !== loading || mode !== 'kanban') return;
    if (results.some(([rows]) => rows.error)) { host.innerHTML = '<div class="loading-card error-state">Não foi possível carregar o Kanban. Atualize a página.</div>'; return; }
    board = {}; counts = {};
    all.forEach(([status], i) => { board[status] = results[i][0].data || []; counts[status] = results[i][1].count ?? board[status].length; });
    // A tela de tratamento procura a venda em `sales` (bko.js).
    const merged = Object.values(board).flat();
    const open = selectedId && sales.find(s => s.id === selectedId);
    if (open && !merged.some(s => s.id === open.id)) merged.push(open);
    sales = merged;
    await loadAcceptStart(ticket);
    if (ticket !== loading || mode !== 'kanban') return;
    renderBoard();
  }

  // Prazo do aceite: 48h a partir da última entrada em "Aceite pendente" (sale_history).
  const ACCEPT_HOURS = 48;
  let acceptStart = {};
  async function loadAcceptStart(ticket) {
    const ids = (board.pendente_aceite || []).map(s => s.id);
    if (!ids.length) { acceptStart = {}; return; }
    const { data, error } = await window.supabaseClient.from('sale_history').select('sale_id, created_at').in('sale_id', ids).eq('new_status', 'pendente_aceite').order('created_at', { ascending: false });
    if (ticket !== loading || error) return;
    const map = {};
    (data || []).forEach(h => { if (!map[h.sale_id]) map[h.sale_id] = h.created_at; });
    acceptStart = map;
  }
  // Horas restantes do aceite (negativo = vencido). Sem histórico, usa a última alteração da venda.
  const acceptLeft = s => (new Date(acceptStart[s.id] || s.updated_at || s.created_at).getTime() + ACCEPT_HOURS * 3600000 - Date.now()) / 3600000;
  const hm = h => h < 1 ? Math.max(1, Math.floor(h * 60)) + 'min' : Math.floor(h) + 'h';
  function acceptWhen(s) {
    const h = acceptLeft(s), title = `Prazo do aceite: ${ACCEPT_HOURS}h após entrar em Aceite pendente${acceptStart[s.id] ? '' : ' (estimado pela última alteração)'}`;
    if (h <= 0) return { bucket: 'late', cls: 'red', text: `vencido ${hm(-h)}`, title };
    return { bucket: h <= 12 ? 'today' : 'next', cls: 'gray', text: `restam ${hm(h)}`, title };
  }

  const todayStr = (offset = 0) => { const d = new Date(Date.now() + offset * DAY); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
  const ANALYSIS = ['pendente', 'em_analise', 'aguardando_hp'];
  const ANALYSIS_LABELS = { pendente: 'Aguardando', em_analise: 'Em análise', aguardando_hp: 'HP' };
  // Coluna da venda no quadro: os 3 status de análise ficam juntos.
  const groupOf = status => ANALYSIS.includes(status) ? 'em_analise' : status;
  const GROUP_LIMIT = 6;
  const OPERATOR_COLORS = { claro: '#da291c', vero: '#d92b73', alares: '#753bbd', desktop: '#222', vivo: '#660099', tim: '#004691' };
  const AVATAR_COLORS = ['#64748b', '#0e7490', '#b45309', '#7c3aed', '#be185d', '#0f766e', '#4d7c0f', '#1d4ed8'];
  let sellerFilter = '', expanded = new Set(), connectedOpen = false;

  const initials = name => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]).join('').toUpperCase();
  const avatarColor = name => { let h = 0; for (const ch of String(name || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return AVATAR_COLORS[h % AVATAR_COLORS.length]; };
  const shortName = name => { const p = String(name || '').split(/\s+/).filter(Boolean); return p.length > 1 ? `${p[0]} ${p[1][0]}.` : (p[0] || 'Vendedor'); };
  function operatorTag(name) {
    const key = Object.keys(OPERATOR_COLORS).find(k => String(name || '').toLowerCase().includes(k));
    return `<span class="kb-op" style="background:${key ? OPERATOR_COLORS[key] : '#64748b'}">${esc(String(name || 'Operadora').toUpperCase())}</span>`;
  }
  const WEEK = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  // Texto do tempo à direita do cartão, em linguagem simples.
  function whenOf(s) {
    const date = s.scheduled_installation_date, hour = String(s.scheduled_installation_start || '').slice(0, 2);
    const h = hour ? ` ${Number(hour)}h` : '';
    if (s.status === 'pendente_aceite') return acceptWhen(s);
    if (s.status === 'pendente_instalacao' && date) {
      const today = todayStr();
      if (date < today) { const late = Math.round((new Date(today + 'T12:00:00') - new Date(date + 'T12:00:00')) / DAY); return { bucket: 'late', cls: 'red', text: `${late} ${late === 1 ? 'dia' : 'dias'}`, title: `Instalação era ${new Date(date + 'T12:00:00').toLocaleDateString('pt-BR')}` }; }
      if (date === today) return { bucket: 'today', cls: 'blue', text: `hoje${h}` };
      const d = new Date(date + 'T12:00:00');
      const text = date === todayStr(1) ? `amanhã${h}` : `${WEEK[d.getDay()]} ${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}${h}`;
      return { bucket: 'next', cls: 'gray', text };
    }
    const days = Math.floor((Date.now() - since(s)) / DAY);
    if (s.status === 'conectado') return { bucket: 'next', cls: 'gray', text: ageLabel(Date.now() - since(s)) };
    return { bucket: days >= 2 ? 'late' : 'next', cls: days >= 5 ? 'red' : days >= 2 ? 'amber' : 'gray', text: days >= 1 ? `parada ${days}d` : ageLabel(Date.now() - since(s)), title: 'Sem alteração há' };
  }

  function card(s) {
    const isPending = pending && pending.id === s.id;
    const when = whenOf(s);
    const seller = s.seller?.full_name || 'Vendedor';
    const accept = s.acceptance_completed ? ' <span class="kb-ok" title="Aceite realizado">✓</span>' : '';
    const partner = s.origin === 'parceiro' ? ' · Parceiro' : '';
    const sub = ANALYSIS.includes(s.status) ? ` · ${ANALYSIS_LABELS[s.status]}` : '';
    return `<div role="button" tabindex="0" class="kb-card kb-when-${when.cls} ${isPending ? 'kb-pending' : ''} ${selectedId === s.id ? 'selected' : ''}" data-id="${s.id}" ${isAdmin() && !isPending ? 'draggable="true"' : ''} title="${esc(s.customer_name)}${s.contract_number ? ' · Contrato ' + esc(s.contract_number) : ''}">
      <span class="kb-av" style="background:${avatarColor(seller)}" title="${esc(seller)}">${esc(initials(seller))}</span>
      <strong class="kb-name">${esc(s.customer_name)}${accept}</strong>${operatorTag(s.operators?.name)}
      <span class="kb-sub">${esc(s.plan_name || '')} · ${esc(shortName(seller))}${partner}${sub}</span><span class="kb-when kb-${when.cls}" ${when.title ? `title="${esc(when.title)}"` : ''}>${isPending ? 'salvar…' : esc(when.text)}</span>
    </div>`;
  }

  // Vendas de uma coluna, com filtro de vendedor e a venda arrastada (ainda não salva) no destino.
  function itemsOf(group) {
    let items = Object.entries(board).filter(([st]) => groupOf(st) === group).flatMap(([, rows]) => rows);
    if (sellerFilter) items = items.filter(s => (s.seller?.full_name || '') === sellerFilter);
    items = items.filter(s => !(pending && pending.id === s.id));
    if (pending && groupOf(pending.to) === group) { const s = sales.find(x => x.id === pending.id); if (s) items.unshift(s); }
    return items;
  }
  const byDate = (a, b) => String(a.scheduled_installation_date || '9999').localeCompare(String(b.scheduled_installation_date || '9999')) || String(a.scheduled_installation_start || '').localeCompare(String(b.scheduled_installation_start || ''));
  function acceptBuckets(items) {
    const out = { late: [], today: [], next: [] };
    items.forEach(s => out[acceptWhen(s).bucket].push(s));
    Object.values(out).forEach(list => list.sort((a, b) => acceptLeft(a) - acceptLeft(b)));
    return out;
  }
  function bucketed(items) {
    const out = { late: [], today: [], next: [] };
    items.forEach(s => out[whenOf(s).bucket].push(s));
    out.late.sort(byDate); out.today.sort(byDate); out.next.sort(byDate);
    return out;
  }
  function groupBlock(key, title, cls, items, emptyText) {
    const open = expanded.has(key), shown = open ? items : items.slice(0, GROUP_LIMIT), rest = items.length - shown.length;
    return `<div class="kb-group"><div class="kb-group-title ${cls}"><span>${title}</span><span>${items.length}</span></div>
      ${shown.map(card).join('') || (emptyText ? `<p class="kb-empty">${emptyText}</p>` : '')}
      ${rest > 0 ? `<button type="button" class="kb-more-btn" data-expand="${key}">+ ${rest} ${title.toLowerCase().split(' —')[0]}</button>` : open && items.length > GROUP_LIMIT ? `<button type="button" class="kb-more-btn" data-expand="${key}">Mostrar menos</button>` : ''}
    </div>`;
  }
  const limitNote = statuses => { const loaded = statuses.reduce((n, st) => n + (board[st] || []).length, 0), total = statuses.reduce((n, st) => n + (counts[st] || 0), 0); return total > loaded ? `<p class="kb-more">Carregadas ${loaded} de ${total}. Use a busca ou os filtros para ver as demais.</p>` : ''; };
  const colTotal = statuses => sellerFilter ? itemsOf(groupOf(statuses[0])).length : statuses.reduce((n, st) => n + (counts[st] || 0), 0);

  function renderBoard() {
    const analysis = itemsOf('em_analise'), aceite = acceptBuckets(itemsOf('pendente_aceite')), inst = bucketed(itemsOf('pendente_instalacao')), connected = itemsOf('conectado');
    const lateTotal = aceite.late.length + inst.late.length, todayTotal = aceite.today.length + inst.today.length;
    const analysisStale = analysis.filter(s => whenOf(s).bucket === 'late').sort((a, b) => since(a) - since(b)), analysisNew = analysis.filter(s => whenOf(s).bucket !== 'late').sort((a, b) => since(a) - since(b));
    const today = todayStr(), yesterday = todayStr(-1), localDay = s => { const d = new Date(since(s)); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
    const connToday = connected.filter(s => localDay(s) === today).length, connYesterday = connected.filter(s => localDay(s) === yesterday).length;
    const sellers = [...new Set(Object.values(board).flat().map(s => s.seller?.full_name).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const stage = (target, color, n, label, small) => `<button type="button" class="kb-stage" data-goto="${target}"><span class="kb-dot" style="background:${color}"></span><b>${n}</b><span>${label}${small ? `<small>${small}</small>` : ''}</span></button>`;

    host.innerHTML = `
      <div class="kb-funnel">
        ${stage('em_analise', '#e0a106', colTotal(ANALYSIS), 'Em análise', 'análise · HP')}
        ${stage('pendente_aceite', '#2f6fdf', colTotal(['pendente_aceite']), 'Aceite pendente')}
        ${stage('pendente_instalacao', '#7c3aed', colTotal(['pendente_instalacao']), 'Pendente de instalação')}
        ${stage('conectado', '#12965a', colTotal(['conectado']), 'Conectado', 'últimos 7 dias')}
      </div>
      <div class="kb-alertbar">
        ${lateTotal ? `<button type="button" class="kb-chip red" data-goto="pendente_instalacao">⚠ ${lateTotal} ${lateTotal === 1 ? 'instalação atrasada' : 'instalações atrasadas'}</button>` : '<span class="kb-chip green">✓ Nenhuma instalação atrasada</span>'}
        <span class="kb-chip blue">📅 ${todayTotal} ${todayTotal === 1 ? 'instala' : 'instalam'} hoje</span>
        <label class="kb-chip gray kb-seller">Vendedor: <select id="kbSeller" aria-label="Filtrar por vendedor"><option value="">todos</option>${sellers.map(n => `<option ${n === sellerFilter ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
      </div>
      <div class="kb-board">
        <div class="kb-column" data-status="em_analise" data-group="em_analise">
          <header><span class="kb-dot" style="background:#e0a106"></span>Em análise<b>${colTotal(ANALYSIS)}</b></header>
          <div class="kb-substatus">${ANALYSIS.map(st => `<span>${ANALYSIS_LABELS[st]} ${sellerFilter ? analysis.filter(s => s.status === st).length : (counts[st] || 0)}</span>`).join('')}</div>
          <div class="kb-body">${analysis.length ? groupBlock('an-late', 'Paradas há 2+ dias', 'red', analysisStale) + groupBlock('an-new', 'Recentes', '', analysisNew) : '<p class="kb-empty kb-done">Fila em dia ✓</p>'}${limitNote(ANALYSIS)}</div>
        </div>
        <div class="kb-column" data-status="pendente_aceite" data-group="pendente_aceite">
          <header><span class="kb-dot" style="background:#2f6fdf"></span>Aceite pendente<b>${colTotal(['pendente_aceite'])}</b></header>
          <div class="kb-body">${aceite.late.length ? groupBlock('ac-late', 'Prazo vencido', 'red', aceite.late) : ''}${aceite.today.length ? groupBlock('ac-today', 'Vence em até 12h', 'blue', aceite.today) : ''}${groupBlock('ac-next', 'No prazo', '', aceite.next, aceite.late.length || aceite.today.length ? '' : 'Nenhuma venda')}${limitNote(['pendente_aceite'])}</div>
        </div>
        <div class="kb-column kb-wide" data-status="pendente_instalacao" data-group="pendente_instalacao">
          <header><span class="kb-dot" style="background:#7c3aed"></span>Pendente de instalação<b>${colTotal(['pendente_instalacao'])}</b></header>
          <div class="kb-body kb-split">
            <div>${groupBlock('in-late', 'Atrasadas — cobrar operadora', 'red', inst.late, 'Nenhuma atrasada ✓')}</div>
            <div>${groupBlock('in-today', 'Hoje', 'blue', inst.today, 'Nenhuma instalação hoje')}${groupBlock('in-next', 'Próximos dias', '', inst.next, 'Nenhuma agendada')}</div>
          </div>${limitNote(['pendente_instalacao'])}
        </div>
        <div class="kb-column kb-narrow" data-status="conectado" data-group="conectado">
          <header><span class="kb-dot" style="background:#12965a"></span>Conectado<b>${colTotal(['conectado'])}</b></header>
          <div class="kb-body">
            <div class="kb-summary"><small>últimos 7 dias</small><strong>${colTotal(['conectado'])}</strong><small>Hoje: ${connToday} · Ontem: ${connYesterday}</small></div>
            <button type="button" class="kb-more-btn" data-connected>${connectedOpen ? 'Esconder lista ▴' : 'Ver lista ▾'}</button>
            ${connectedOpen ? connected.map(card).join('') : ''}
          </div>
        </div>
      </div>
      <div class="kb-closed"><button type="button" class="kb-closed-toggle" aria-expanded="${closedOpen}">${closedOpen ? '▾' : '▸'} Reprovados (${counts.reprovada ?? 0}) e Cancelados (${counts.cancelada ?? 0}) — últimos 30 dias</button>
        ${closedOpen ? `<div class="kb-board kb-board-closed">${CLOSED.map(([st, label]) => `<div class="kb-column" data-status="${st}" data-group="${st}"><header><span class="kb-dot" style="background:#d92d20"></span>${label}<b>${counts[st] || 0}</b></header><div class="kb-body">${itemsOf(st).map(card).join('') || '<p class="kb-empty">Nenhuma venda</p>'}</div></div>`).join('')}</div>` : ''}
      </div>`;
  }

  function setMode(next) {
    mode = next;
    try { localStorage.setItem(VIEW_KEY, next); } catch (_) {}
    switcher.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.view === next));
    const kanban = next === 'kanban';
    document.body.classList.toggle('bko-kanban-mode', kanban);
    host.hidden = !kanban;
    if (kanban) {
      // Kanban mostra todos os status; a aba de filtro volta para "Todos".
      filter = 'todos';
      document.querySelectorAll('#filterTabs button').forEach(b => b.classList.toggle('active', b.dataset.filter === 'todos'));
      loadBoard();
    } else {
      board = {}; pending = null; currentPage = 1;
      originalLoadPage();
    }
  }

  // Busca, filtros de operadora/empresa e Realtime chamam loadPage: no Kanban, recarrega o quadro sem fechar a tela de tratamento.
  const originalLoadPage = window.loadPage;
  window.loadPage = function (...args) { return mode === 'kanban' ? loadBoard() : originalLoadPage.apply(this, args); };

  switcher.addEventListener('click', e => { const b = e.target.closest('button[data-view]'); if (b && b.dataset.view !== mode) setMode(b.dataset.view); });

  host.addEventListener('click', e => {
    if (e.target.closest('.kb-closed-toggle')) { closedOpen = !closedOpen; renderBoard(); return; }
    const exp = e.target.closest('[data-expand]');
    if (exp) { const k = exp.dataset.expand; expanded.has(k) ? expanded.delete(k) : expanded.add(k); renderBoard(); return; }
    if (e.target.closest('[data-connected]')) { connectedOpen = !connectedOpen; renderBoard(); return; }
    const go = e.target.closest('[data-goto]');
    if (go) {
      const col = host.querySelector(`.kb-column[data-group="${go.dataset.goto}"]`);
      if (col) { col.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' }); col.classList.remove('kb-flash'); void col.offsetWidth; col.classList.add('kb-flash'); }
      return;
    }
    if (e.target.closest('.kb-seller')) return;
    const copy = e.target.closest('[data-copy]');
    if (copy) { e.stopPropagation(); copyText(copy); return; }
    const c = e.target.closest('.kb-card');
    if (c) window.openSale(c.dataset.id);
  });
  host.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const copy = e.target.closest('[data-copy]');
    if (copy) { e.preventDefault(); copyText(copy); return; }
    const c = e.target.closest('.kb-card');
    if (c && e.target === c) { e.preventDefault(); window.openSale(c.dataset.id); }
  });
  function copyText(el) {
    navigator.clipboard?.writeText(el.dataset.copy).then(() => { el.textContent = '✓'; setTimeout(() => { el.textContent = '⧉'; }, 1200); }, () => {});
  }

  host.addEventListener('change', e => { if (e.target.id === 'kbSeller') { sellerFilter = e.target.value; renderBoard(); } });

  let dragId = null, dragFrom = null;
  host.addEventListener('dragstart', e => {
    const c = e.target.closest('.kb-card');
    if (!c || !isAdmin()) { e.preventDefault(); return; }
    dragId = c.dataset.id; dragFrom = sales.find(s => s.id === dragId)?.status || c.closest('.kb-column')?.dataset.status;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragId);
    c.classList.add('kb-dragging');
  });
  host.addEventListener('dragend', e => { e.target.closest?.('.kb-card')?.classList.remove('kb-dragging'); host.querySelectorAll('.kb-drop').forEach(x => x.classList.remove('kb-drop')); });
  host.addEventListener('dragover', e => {
    const col = e.target.closest('.kb-column');
    if (!col || !dragId || col.dataset.group === groupOf(dragFrom)) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'move';
    host.querySelectorAll('.kb-drop').forEach(x => x !== col && x.classList.remove('kb-drop'));
    col.classList.add('kb-drop');
  });
  host.addEventListener('dragleave', e => { const col = e.target.closest('.kb-column'); if (col && !col.contains(e.relatedTarget)) col.classList.remove('kb-drop'); });
  host.addEventListener('drop', e => {
    const col = e.target.closest('.kb-column');
    const id = dragId, from = dragFrom; dragId = null; dragFrom = null;
    if (!col || !id || col.dataset.group === groupOf(from) || !isAdmin()) return;
    e.preventDefault();
    startMove(id, from, col.dataset.status);
  });

  function startMove(id, from, to) {
    pending = { id, from, to };
    window.openSale(id);
    renderBoard();
    const form = detailPanel.querySelector('#bkoForm');
    const select = form?.querySelector('[name="status"]');
    if (!select) { pending = null; renderBoard(); return; }
    select.value = to;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    const lbl = labels;
    const note = document.createElement('div');
    note.className = 'kb-move-note field-full';
    note.setAttribute('role', 'status');
    note.innerHTML = `<b>Mudança pelo Kanban:</b> ${esc(lbl[from] || from)} → ${esc(lbl[to] || to)}. Complete os dados e clique em <b>Salvar classificação</b>. Se fechar sem salvar, a venda volta para a coluna anterior.`;
    form.querySelector('.bko-edit-grid')?.prepend(note);
    select.focus({ preventScroll: true });
  }

  // Ao fechar a tela de tratamento, descarta a mudança pendente e recarrega do banco:
  // se foi salva, a venda fica na nova coluna; se não, volta para a de origem.
  new MutationObserver(() => {
    if (mode !== 'kanban' || detailPanel.classList.contains('open')) return;
    if (pending) { pending = null; }
    loadBoard();
  }).observe(detailPanel, { attributes: true, attributeFilter: ['class'] });

  // Depois de salvar, a venda pendente deixa de ser "pendente" (o Realtime/loadSummary recarrega o quadro).
  const originalSummary = window.loadSummary;
  window.loadSummary = async function (...args) {
    const result = typeof originalSummary === 'function' ? await originalSummary.apply(this, args) : undefined;
    if (mode === 'kanban') {
      if (pending) { const s = sales.find(x => x.id === pending.id); if (s && s.status === pending.to) pending = null; }
      loadBoard();
    }
    return result;
  };

  window.authReady?.then(user => {
    if (!user || user.profile?.role !== 'admin') return;
    let saved = 'list';
    try { saved = localStorage.getItem(VIEW_KEY) || 'list'; } catch (_) {}
    if (saved === 'kanban') setMode('kanban');
  });
})();
