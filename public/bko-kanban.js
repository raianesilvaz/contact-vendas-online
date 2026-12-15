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
  const since = s => new Date(s.status_updated_at || s.updated_at || s.created_at).getTime();
  const ageLabel = ms => { const d = Math.floor(ms / DAY); if (d >= 1) return d + (d === 1 ? ' dia' : ' dias'); const h = Math.floor(ms / 3600000); return h >= 1 ? h + 'h' : 'agora'; };
  const staleClass = (s) => { if (['conectado', 'reprovada', 'cancelada'].includes(s.status)) return ''; const d = (Date.now() - since(s)) / DAY; return d >= 5 ? 'stale-high' : d >= 2 ? 'stale-mid' : ''; };

  function columnQuery(status) {
    let q = window.listQuery().eq('status', status);
    let c = window.countQuery().eq('status', status);
    if (status === 'conectado') {
      const from = new Date(Date.now() - 7 * DAY).toISOString();
      q = q.gte('status_updated_at', from).order('status_updated_at', { ascending: false });
      c = c.gte('status_updated_at', from);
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
    renderBoard();
  }

  function card(s) {
    const isPending = pending && pending.id === s.id;
    const contract = s.contract_number ? `<span class="kb-contract">Contrato ${esc(s.contract_number)}</span>` : '';
    const partner = s.origin === 'parceiro' ? '<span class="partner-origin-badge">Parceiro</span>' : '';
    const accept = s.acceptance_completed ? '<span class="kb-accept">✓ Aceite</span>' : '';
    const schedule = s.scheduled_installation_date ? `<span class="kb-schedule">Instalação ${esc(new Date(s.scheduled_installation_date + 'T12:00:00').toLocaleDateString('pt-BR'))} ${esc(String(s.scheduled_installation_start || '').slice(0, 5))}</span>` : '';
    return `<button type="button" class="kb-card ${staleClass(s)} ${isPending ? 'kb-pending' : ''} ${selectedId === s.id ? 'selected' : ''}" data-id="${s.id}" ${isAdmin() && !isPending ? 'draggable="true"' : ''}>
      <span class="kb-top"><span class="kb-operator">${esc(s.operators?.name || 'Operadora')}</span><span class="kb-age" title="Tempo neste status">${ageLabel(Date.now() - since(s))}</span></span>
      <strong class="kb-name">${esc(s.customer_name)}${partner}</strong>
      <span class="kb-meta">${esc(s.seller?.full_name || 'Vendedor')} · ${esc(s.plan_name || '')}</span>
      ${contract}${schedule}${accept}
      ${isPending ? '<span class="kb-pending-note">Aguardando salvar…</span>' : ''}
    </button>`;
  }

  function column([status, label], closed = false) {
    let items = (board[status] || []).filter(s => !(pending && pending.id === s.id));
    if (pending && pending.to === status) { const s = sales.find(x => x.id === pending.id); if (s) items = [s, ...items]; }
    const total = counts[status] ?? items.length;
    const more = total > (board[status] || []).length ? `<p class="kb-more">Mostrando ${(board[status] || []).length} de ${total}. Use a busca ou os filtros para ver as demais.</p>` : '';
    const hint = status === 'conectado' ? '<small>últimos 7 dias</small>' : closed ? '<small>últimos 30 dias</small>' : '';
    return `<div class="kb-column" data-status="${status}" data-css="${cssStatus[status] || ''}"><header><span class="status-badge ${cssStatus[status] || 'analise'}"><i></i>${label}</span><b>${total}</b>${hint}</header><div class="kb-list">${items.map(card).join('') || '<p class="kb-empty">Nenhuma venda</p>'}${more}</div></div>`;
  }

  function renderBoard() {
    host.innerHTML = `<div class="kb-board">${COLUMNS.map(c => column(c)).join('')}</div>
      <div class="kb-closed ${closedOpen ? 'open' : ''}"><button type="button" class="kb-closed-toggle" aria-expanded="${closedOpen}">${closedOpen ? '▾' : '▸'} Reprovados (${counts.reprovada ?? 0}) e Cancelados (${counts.cancelada ?? 0})</button>${closedOpen ? `<div class="kb-board kb-board-closed">${CLOSED.map(c => column(c, true)).join('')}</div>` : ''}</div>`;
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
    const c = e.target.closest('.kb-card');
    if (c) window.openSale(c.dataset.id);
  });

  let dragId = null, dragFrom = null;
  host.addEventListener('dragstart', e => {
    const c = e.target.closest('.kb-card');
    if (!c || !isAdmin()) { e.preventDefault(); return; }
    dragId = c.dataset.id; dragFrom = c.closest('.kb-column')?.dataset.status;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragId);
    c.classList.add('kb-dragging');
  });
  host.addEventListener('dragend', e => { e.target.closest?.('.kb-card')?.classList.remove('kb-dragging'); host.querySelectorAll('.kb-drop').forEach(x => x.classList.remove('kb-drop')); });
  host.addEventListener('dragover', e => {
    const col = e.target.closest('.kb-column');
    if (!col || !dragId || col.dataset.status === dragFrom) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'move';
    host.querySelectorAll('.kb-drop').forEach(x => x !== col && x.classList.remove('kb-drop'));
    col.classList.add('kb-drop');
  });
  host.addEventListener('dragleave', e => { const col = e.target.closest('.kb-column'); if (col && !col.contains(e.relatedTarget)) col.classList.remove('kb-drop'); });
  host.addEventListener('drop', e => {
    const col = e.target.closest('.kb-column');
    const id = dragId, from = dragFrom; dragId = null; dragFrom = null;
    if (!col || !id || col.dataset.status === from || !isAdmin()) return;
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
