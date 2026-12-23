/* Shared CONTACT date controls, including forms inserted after page load. */
(()=>{const base=new URL('.',document.currentScript.src),version='20261111-month-calendar';const css=document.createElement('link');css.rel='stylesheet';css.href=new URL('contact-date-picker.css?v='+version,base).href;document.head.append(css);const script=document.createElement('script');script.src=new URL('contact-date-picker.js?v='+version,base).href;document.head.append(script)})();
(() => {
  if (!document.querySelector('link[rel="icon"]')) {
    const favicon = document.createElement('link'); favicon.rel='icon'; favicon.type='image/svg+xml'; favicon.href='favicon.svg'; document.head.appendChild(favicon);
  }
  ['notifications.css?v=20261112-layout-v3','sale-status-extra.css','partner-sales-badge.css','contact-menu-organized.css?v=20261204-stable-svg'].forEach(href=>{if(!document.querySelector(`link[href="${href}"]`)){const s=document.createElement('link');s.rel='stylesheet';s.href=href;document.head.appendChild(s)}});
})();
function addSidebarDisclosure(parentLink, label, submenuId, links) {
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'nav-item nav-disclosure';
  trigger.title = label;
  trigger.setAttribute('aria-label', label);
  trigger.setAttribute('aria-controls', submenuId);
  trigger.setAttribute('aria-expanded', 'false');
  trigger.classList.toggle('active', links.some(link => link.classList.contains('active')));
  const caption = document.createElement('span');
  caption.textContent = label;
  const caret = document.createElement('span');
  caret.className = 'nav-disclosure-caret';
  caret.setAttribute('aria-hidden', 'true');
  trigger.append(parentLink.firstElementChild.cloneNode(true), caption, caret);

  const submenu = document.createElement('div');
  submenu.className = 'nav-submenu';
  submenu.id = submenuId;
  submenu.hidden = true;
  for (const link of links) {
    link.classList.add('nav-subitem');
    const name = link.lastElementChild.textContent;
    link.setAttribute('aria-label', name);
    link.title = name;
    if (link.classList.contains('active')) link.setAttribute('aria-current', 'page');
  }
  parentLink.replaceWith(trigger, submenu);
  submenu.append(...links);

  function setExpanded(expanded) {
    submenu.hidden = !expanded;
    trigger.setAttribute('aria-expanded', String(expanded));
  }
  trigger.addEventListener('click', () => setExpanded(submenu.hidden));
  submenu.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    setExpanded(false);
    trigger.focus();
  });
}

function addPanelSubmenu(currentPath,isAdmin) {
  const onOverview=['painel','painel.html'].includes(currentPath);
  const onIntelligence=['inteligencia-comercial','inteligencia-comercial.html'].includes(currentPath);
  document.querySelectorAll('.sidebar nav').forEach((nav,index)=>{
    const panel=nav.querySelector('a[href="painel.html"]');
    if(!panel||nav.querySelector('#panel-submenu-'+index))return;
    panel.classList.toggle('active',onOverview);
    panel.lastElementChild.textContent='Produtividade da equipe';
    const links=[panel];
    if(isAdmin){
      const intelligence=document.createElement('a');
      intelligence.href='inteligencia-comercial.html';
      intelligence.className='nav-item'+(onIntelligence?' active':'');
      intelligence.innerHTML='<span aria-hidden="true">◫</span><span>Inteligência comercial</span>';
      links.push(intelligence);
    }
    addSidebarDisclosure(panel,'Analítico','panel-submenu-'+index,links);
  });
}

function addRankingSubmenu(currentPath) {
  const onRanking = ['ranking-produtividade', 'ranking-produtividade.html'].includes(currentPath);
  const onBonus = ['bonus', 'bonus.html'].includes(currentPath);
  document.querySelectorAll('.sidebar nav').forEach((nav, index) => {
    const ranking = nav.querySelector('a[href="ranking-produtividade.html"]');
    if (!ranking || nav.querySelector('a[href="bonus.html"]')) return;
    const bonus = document.createElement('a');
    bonus.href = 'bonus.html';
    bonus.className = 'nav-item' + (onBonus ? ' active' : '');
    bonus.innerHTML = '<span aria-hidden="true">◇</span><span>Bônus</span>';
    ranking.classList.toggle('active', onRanking);
    ranking.lastElementChild.textContent = 'Ver ranking';
    addSidebarDisclosure(ranking, 'Ranking de produtividade', 'ranking-submenu-' + index, [ranking, bonus]);
  });
}

function addContactsLink(currentPath) {
  const active = ['contatos', 'contatos.html'].includes(currentPath);
  document.querySelectorAll('.sidebar nav').forEach(nav => {
    const anchor = nav.querySelector('a[href="cobertura.html"]') || nav.querySelector('a[href="vendas.html"]');
    if (!anchor || nav.querySelector('a[href="contatos.html"]')) return;
    const link = document.createElement('a');
    link.href = 'contatos.html';
    link.className = 'nav-item' + (active ? ' active' : '');
    link.title = 'Contatos';
    link.innerHTML = '<span aria-hidden="true">♙</span><span>Contatos</span>';
    if (active) link.setAttribute('aria-current', 'page');
    anchor.insertAdjacentElement('afterend', link);
  });
}

function organizeContactSidebar(role,currentPath,canAttend=false){
 const admin=role==='admin',finance=role==='financeiro',partner=role==='parceiro';
 document.querySelectorAll('.sidebar nav').forEach(nav=>{
  if(nav.dataset.organized==='1')return;
  if(admin&&!nav.querySelector('a[href="numeros.html"]')){const link=document.createElement('a');link.href='numeros.html';link.className='nav-item'+(['numeros','numeros.html'].includes(currentPath)?' active':'');link.setAttribute('data-admin-only','');link.innerHTML='<span aria-hidden="true">▣</span><span>Números</span>';nav.append(link);}
  if(canAttend&&!nav.querySelector('a[href="atendimentos-teste.html"]')){const a=document.createElement('a');a.href='atendimentos-teste.html';a.className='nav-item';a.innerHTML='<span aria-hidden="true">☏</span><span>Atendimentos</span>';nav.append(a);}
  if(nav.querySelector('a[href="vendas.html"]')&&!nav.querySelector('a[href="indicacoes.html"]')){const a=document.createElement('a');a.href='indicacoes.html';a.className='nav-item';a.innerHTML='<span aria-hidden="true">♧</span><span>Indicações</span>';nav.append(a);}
  const links=[...nav.querySelectorAll('a[href]')],used=new Set();
  const byHref=href=>links.find(a=>a.getAttribute('href')===href&&!used.has(a));
  const groups=[];
  function take(href){const el=byHref(href);if(el)used.add(el);return el}
  function section(label,entries){const elements=entries.filter(Boolean);if(!elements.length)return;const heading=document.createElement('span');heading.className='nav-section-title contact-nav-heading';heading.textContent=label;groups.push(heading,...elements)}
  // Preserve the existing expandable Analítico and Ranking menus, including their sublinks.
  function disclosure(href){const a=byHref(href);if(a){const box=a.closest('.nav-submenu');if(box){const trigger=box.previousElementSibling;if(trigger?.classList.contains('nav-disclosure')){used.add(a);[...box.querySelectorAll('a')].forEach(x=>used.add(x));return [trigger,box]}}}return a?[take(href)]:[]}
  const panel=disclosure('painel.html');const ranking=disclosure('ranking-produtividade.html');
  const home=take('inicio.html');let newSale=take('index.html');if(!newSale&&!finance){newSale=document.createElement('a');newSale.href='index.html';newSale.className='nav-item'+(['index.html',''].includes(currentPath)?' active':'');newSale.innerHTML='<span aria-hidden="true">＋</span><span>'+(partner?'Nova indicação':'Nova venda')+'</span>';if(currentPath==='index.html')newSale.setAttribute('aria-current','page')}const mySales=take('vendas.html');
  if(home)groups.push(home);
  section('Comercial',[newSale,mySales,take('indicacoes.html'),take('cobertura.html')]);
  section('Atendimento',[take('atendimentos-teste.html'),take('contatos.html')]);
  section('Desempenho',[...panel,...ranking,take('comissao.html')]);
  section('Operação',[take('tarefas.html'),take('chips.html'),take('instalacoes.html'),take('bko.html')]);
  const financeLink=take('financeiro.html');if(financeLink)groups.push(financeLink);
  if(admin){
   const automationItems=[['bot','Agentes de IA'],['ads','Desempenho dos anúncios'],['coins','Créditos de IA'],['book','Conhecimento e ferramentas'],['bolt','Respostas e etiquetas']];
   const symbols={bot:'♙',ads:'◭',coins:'◉',book:'▤',flow:'⌘',bolt:'ϟ'};
   const entries=automationItems.map(([icon,label])=>{
    const item=document.createElement('a');item.className='nav-item';item.setAttribute('data-admin-only','');item.setAttribute('aria-disabled','true');item.title=label+' — BETA, em desenvolvimento';
    item.style.cursor='default';
    const glyph=document.createElement('span');glyph.setAttribute('aria-hidden','true');glyph.textContent=symbols[icon];
    const name=document.createElement('span');name.textContent=label;name.style.minWidth='0';name.style.overflow='hidden';name.style.textOverflow='ellipsis';name.style.whiteSpace='nowrap';
    const beta=document.createElement('small');beta.textContent='BETA';beta.style.cssText='font-size:9px;font-weight:700;color:#f9d78b;background:#795b263b;border:1px solid #b18b4a66;border-radius:4px;padding:2px 4px;margin-left:auto;flex-shrink:0';
    if(icon==='bot'||icon==='ads'||icon==='coins'||icon==='bolt'){item.href=icon==='bot'?'agentes-ia.html':icon==='ads'?'desempenho-anuncios.html':icon==='coins'?'creditos-ia.html':'respostas-etiquetas.html';item.removeAttribute('aria-disabled');item.style.cursor='';item.title=label;if(currentPath===item.getAttribute('href')||currentPath+'.html'===item.getAttribute('href')){item.classList.add('active');item.setAttribute('aria-current','page');}item.append(glyph,name);}else item.append(glyph,name,beta);return item;
   });
   section('Automação',entries);
  }
  section('Administração',[take('geral.html'),take('numeros.html'),take('usuarios.html'),take('configuracoes.html'),take('saude.html')]);
  // Keep any legacy links visible rather than silently removing a feature.
  const leftovers=links.filter(el=>!used.has(el)&&!el.hidden&&!(el.hasAttribute('data-admin-only')&&!admin));
  if(leftovers.length)section('Outros',leftovers);
  if(!groups.length)return;
  nav.replaceChildren(...groups);
  nav.dataset.organized='1';
  // One top-level category open at a time; nested menus stay inside their category.
  const controllers=[];
  const headings=[...nav.querySelectorAll('.contact-nav-heading')];
  headings.forEach((heading,index)=>{
   const items=[];let node=heading.nextElementSibling;
   while(node&&!node.classList.contains('contact-nav-heading')&&node.getAttribute('href')!=='financeiro.html'){const next=node.nextElementSibling;items.push(node);node=next}
   if(!items.length){heading.remove();return;}
   const label=heading.textContent.trim(),group=document.createElement('div');group.className='contact-nav-group';group.dataset.category=label;
   const toggle=document.createElement('button');toggle.type='button';toggle.className='contact-nav-toggle';toggle.title=label;
   const glyph=document.createElement('span');glyph.className='contact-category-icon';glyph.setAttribute('aria-hidden','true');
   const paths={'Comercial':'M4 8h16l1 13H3L4 8 M8 8V6a4 4 0 0 1 8 0v2','Atendimento':'M21 11a9 9 0 0 1-9 9H3l2-5a9 9 0 1 1 16-4 M8 10h8 M8 14h5','Desempenho':'M3 3v18h18 M7 16v-5 M12 16V6 M17 16v-8','Operação':'M4 4h16v16H4z M8 9l2 2 5-5 M8 16h8','Automação':'M13 2L5 13h7l-1 9 8-12h-7z','Administração':'M12 3l2 3 4 1 1 4 2 2-2 3-1 4-4 1-2 2-3-3-4-1-1-4-2-2 2-3 1-4 4-1z M15 12a3 3 0 1 0-6 0 3 3 0 0 0 6 0','Outros':'M5 12h.01 M12 12h.01 M19 12h.01'};
   glyph.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+paths[label]+'"/></svg>';
   const caption=document.createElement('span');caption.className='contact-category-label';caption.textContent=label;
   const caret=document.createElement('span');caret.className='contact-nav-chevron';caret.textContent='⌄';caret.setAttribute('aria-hidden','true');toggle.append(glyph,caption,caret);
   const content=document.createElement('div');content.className='contact-nav-group-content';content.id='contact-nav-content-'+index;toggle.setAttribute('aria-controls',content.id);
   const hasActive=items.some(el=>el.classList.contains('active')||!!el.querySelector('.active'));toggle.classList.toggle('active',hasActive);
   const setExpanded=value=>{content.hidden=!value;toggle.setAttribute('aria-expanded',String(value));};
   controllers.push({setExpanded,hasActive,toggle});
   toggle.onclick=()=>{if(document.body.classList.contains('sidebar-collapsed'))document.querySelector('#menuButton')?.click();const open=content.hidden;controllers.forEach(c=>c.setExpanded(false));setExpanded(open);};
   content.addEventListener('keydown',e=>{if(e.key==='Escape'){setExpanded(false);toggle.focus();}});
   heading.replaceWith(group);content.append(...items);group.append(toggle,content);setExpanded(false);
  });
  controllers.find(c=>c.hasActive)?.setExpanded(true);
  nav.querySelectorAll('a[href]').forEach(a=>{const path=(a.getAttribute('href')||'').split('?')[0].replace(/\.html$/,'');const active=path===currentPath.replace(/\.html$/,'');a.classList.toggle('active',active);if(active)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');});
  nav.querySelectorAll('a.active').forEach(a=>{const submenu=a.closest('.nav-submenu');if(submenu){submenu.hidden=false;submenu.previousElementSibling?.setAttribute('aria-expanded','true');}});
  controllers.forEach(c=>{const group=c.toggle.parentElement,active=!!group.querySelector('a.active');c.toggle.classList.toggle('active',active);if(active){controllers.forEach(x=>x.setExpanded(false));c.setExpanded(true);}});

 });
}
window.authReady=(async()=>{const{data:{user},error}=await window.supabaseClient.auth.getUser();if(error||!user){location.replace('login.html');return null}const{data:profile}=await window.supabaseClient.from('profiles').select('full_name, role, active, attendance_enabled').eq('id',user.id).single();if(!profile||!profile.active){await window.supabaseClient.auth.signOut();location.replace('login.html');return null}const roleNames={vendedora:'Vendedor',parceiro:'Parceiro',financeiro:'Financeiro',admin:'Administrador'},initials=profile.full_name.split(/\s+/).filter(Boolean).slice(0,2).map(p=>p[0]).join('').toUpperCase();document.querySelectorAll('[data-user-name]').forEach(el=>el.textContent=profile.full_name);document.querySelectorAll('[data-user-role]').forEach(el=>el.textContent=roleNames[profile.role]||'Usuário');document.querySelectorAll('[data-user-initials]').forEach(el=>el.textContent=initials);const isAdmin=profile.role==='admin',isPartner=profile.role==='parceiro',isFinanceiro=profile.role==='financeiro';const canAttend=isAdmin||profile.attendance_enabled===true;const currentPath=location.pathname.split('/').pop()||'index.html';if(['atendimentos-teste','atendimentos-teste.html'].includes(currentPath)&&!canAttend){location.replace('vendas.html');return null}if(['agentes-ia','agentes-ia.html','creditos-ia','creditos-ia.html','desempenho-anuncios','desempenho-anuncios.html'].includes(currentPath)&&!isAdmin){location.replace('vendas.html');return null}const canViewContacts=isAdmin||isFinanceiro||profile.role==='vendedora';if(['contatos','contatos.html'].includes(currentPath)&&!canViewContacts){location.replace('vendas.html');return null}if(isFinanceiro&&!['inicio','inicio.html','vendas','vendas.html','financeiro','financeiro.html','tarefas','tarefas.html','atendimentos-teste','atendimentos-teste.html','contatos','contatos.html'].includes(currentPath)){location.replace('vendas.html');return null}document.querySelectorAll('.sidebar nav').forEach(nav=>{if(!nav.querySelector('a[href="chips.html"]')){const sales=nav.querySelector('a[href="vendas.html"]');if(sales){const a=document.createElement('a');a.className='nav-item';a.href='chips.html';a.innerHTML='<span>▣</span><span>Gestão de chips</span>';sales.insertAdjacentElement('afterend',a)}}});if(isAdmin){document.querySelectorAll('.sidebar nav').forEach(nav=>{if(!nav.querySelector('a[href="instalacoes.html"]')){const bko=nav.querySelector('a[href="bko.html"]');if(bko){const a=document.createElement('a');a.className='nav-item'+(currentPath==='instalacoes.html'?' active':'');a.href='instalacoes.html';a.setAttribute('data-admin-only','');a.innerHTML='<span>▦</span><span>Gestão de instalações</span>';bko.insertAdjacentElement('afterend',a)}}})}if(isAdmin){document.querySelectorAll('.sidebar nav').forEach(nav=>{if(!nav.querySelector('a[href="geral.html"]')){const financeiro=nav.querySelector('a[href="financeiro.html"]');if(financeiro){const a=document.createElement('a');a.className='nav-item'+(currentPath==='geral.html'?' active':'');a.href='geral.html';a.setAttribute('data-admin-only','');a.innerHTML='<span>▦</span><span>GERAL</span>';financeiro.insertAdjacentElement('afterend',a)}}})}document.querySelectorAll('[data-admin-only]').forEach(el=>el.hidden=!isAdmin);document.querySelectorAll('.sidebar nav a').forEach(a=>{const label=a.querySelector('span:last-child')?.textContent?.trim();if(label==='Painel'){a.href='painel.html';a.hidden=false;a.removeAttribute('data-admin-only')}});if(!isFinanceiro){document.querySelectorAll('.sidebar nav').forEach(nav=>{if(!nav.querySelector('a[href="ranking-produtividade.html"]')){const painel=nav.querySelector('a[href="painel.html"]');if(painel){const a=document.createElement('a');a.className='nav-item'+(currentPath==='ranking-produtividade.html'?' active':'');a.href='ranking-produtividade.html';a.innerHTML='<span>🏆</span><span>Ranking de produtividade</span>';painel.insertAdjacentElement('afterend',a)}}});}if(['bonus','bonus.html'].includes(currentPath)&&!['admin','vendedora'].includes(profile.role)){location.replace('painel.html');return null}if(['admin','vendedora'].includes(profile.role))addRankingSubmenu(currentPath);if(currentPath==='inteligencia-comercial.html'&&!isAdmin){location.replace('painel.html');return null;}addPanelSubmenu(currentPath,isAdmin);if(currentPath==='configuracoes.html'&&!isAdmin){location.replace('painel.html');return null;}if(currentPath==='ranking-produtividade.html'&&!['vendedora','parceiro','admin'].includes(profile.role)){location.replace('painel.html');return null;}if(isAdmin){document.querySelectorAll('.sidebar nav').forEach(nav=>{if(!nav.querySelector('a[href="financeiro.html"]')){const painel=nav.querySelector('a[href="painel.html"]');if(painel){const a=document.createElement('a');a.className='nav-item';a.href='financeiro.html';a.setAttribute('data-admin-only','');a.innerHTML='<span>▦</span><span>Financeiro</span>';painel.insertAdjacentElement('afterend',a)}}if(!nav.querySelector('a[href="saude.html"]')){const users=nav.querySelector('a[href="usuarios.html"]');if(users){const a=document.createElement('a');a.className='nav-item';a.href='saude.html';a.setAttribute('data-admin-only','');a.innerHTML='<span>♡</span><span>Saúde do sistema</span>';users.insertAdjacentElement('afterend',a)}}})}if(isAdmin){document.querySelectorAll('.sidebar nav').forEach(nav=>{if(!nav.querySelector('a[href="configuracoes.html"]')){const saude=nav.querySelector('a[href="saude.html"]');if(saude){const a=document.createElement('a');a.className='nav-item'+(currentPath==='configuracoes.html'?' active':'');a.href='configuracoes.html';a.setAttribute('data-admin-only','');a.innerHTML='<span>⚙</span><span>Configurações</span>';saude.insertAdjacentElement('afterend',a)}}})}if(isFinanceiro){const onFinance=['financeiro','financeiro.html'].includes(currentPath);const onContacts=['contatos','contatos.html'].includes(currentPath);document.querySelectorAll('.sidebar nav').forEach(nav=>{nav.innerHTML=`<a class="nav-item ${!onFinance&&!onContacts?'active':''}" href="vendas.html"><span>▤</span><span>Minhas vendas</span></a><a class="nav-item ${onFinance?'active':''}" href="financeiro.html"><span>▦</span><span>Financeiro</span></a>`})}if(['comissao','comissao.html'].includes(currentPath)&&!isAdmin){location.replace('painel.html');return null}if(isAdmin){document.querySelectorAll('.sidebar nav').forEach(nav=>{if(nav.querySelector('a[href="comissao.html"]'))return;const financeiro=nav.querySelector('a[href="financeiro.html"]');if(!financeiro)return;const a=document.createElement('a');a.className='nav-item'+(['comissao','comissao.html'].includes(currentPath)?' active':'');a.href='comissao.html';a.setAttribute('data-admin-only','');a.innerHTML='<span>◈</span><span>Comissão</span>';financeiro.insertAdjacentElement('afterend',a)})}{const coverageAllowed=['admin','vendedora','parceiro'].includes(profile.role),coverageAdminPage=['cobertura-gerenciar','cobertura-gerenciar.html'].includes(currentPath),coveragePage=['cobertura','cobertura.html','cobertura-gerenciar','cobertura-gerenciar.html'].includes(currentPath);if(coverageAdminPage&&!isAdmin){location.replace('cobertura.html');return null}if(coveragePage&&!coverageAllowed){location.replace('painel.html');return null}document.querySelectorAll('.sidebar nav').forEach(nav=>{let link=nav.querySelector('a[href="cobertura.html"]');if(!coverageAllowed){link?.remove();return}if(!link){const sales=nav.querySelector('a[href="vendas.html"]');if(!sales)return;link=document.createElement('a');link.href='cobertura.html';link.innerHTML='<span aria-hidden="true">⌖</span><span>Cobertura</span>';sales.insertAdjacentElement('afterend',link)}link.className='nav-item'+(coveragePage?' active':'');link.title='Cobertura';if(coveragePage)link.setAttribute('aria-current','page')})}document.querySelectorAll('.sidebar nav').forEach(nav=>{if(nav.querySelector('a[href="tarefas.html"]'))return;const anchor=nav.querySelector('a[href="cobertura.html"]')||nav.querySelector('a[href="vendas.html"]');if(!anchor)return;const a=document.createElement('a');a.className='nav-item'+(['tarefas','tarefas.html'].includes(currentPath)?' active':'');a.href='tarefas.html';a.title='Minhas tarefas';a.innerHTML='<span aria-hidden="true">✓</span><span>Minhas tarefas</span>';anchor.insertAdjacentElement('afterend',a)});if(canViewContacts)addContactsLink(currentPath);
// Início é a página principal e deve permanecer no menu de todos os perfis.
document.querySelectorAll('.sidebar nav').forEach(nav=>{
  let home=nav.querySelector('a[href="inicio.html"]');
  if(!home){
    home=document.createElement('a');
    home.href='inicio.html';
    home.innerHTML='<span aria-hidden="true">⌂</span><span>Início</span>';
    nav.prepend(home);
  }
  home.className='nav-item'+(['inicio','inicio.html'].includes(currentPath)?' active':'');
  home.title='Início';
  if(['inicio','inicio.html'].includes(currentPath))home.setAttribute('aria-current','page');
  else home.removeAttribute('aria-current');
  if(nav.firstElementChild!==home)nav.prepend(home);
  if(['inicio','inicio.html'].includes(currentPath)){
    nav.querySelectorAll('a.nav-item').forEach(a=>{if(a!==home){a.classList.remove('active');a.removeAttribute('aria-current')}});
  }
});organizeContactSidebar(profile.role,currentPath,canAttend);window.currentUser={...user,profile};
if(isPartner){document.querySelectorAll('a[href="index.html"] span:last-child').forEach(el=>el.textContent='Nova indicação');document.querySelectorAll('a[href="vendas.html"] span:last-child').forEach(el=>el.textContent='Minhas indicações');const path=location.pathname.split('/').pop()||'index.html';if(path==='index.html'||path===''){document.querySelector('.topbar-title strong')&&(document.querySelector('.topbar-title strong').textContent='Nova indicação');document.querySelector('.page-heading h1')&&(document.querySelector('.page-heading h1').textContent='Cadastrar nova indicação');document.querySelector('.page-heading p')&&(document.querySelector('.page-heading p').textContent='Preencha os dados abaixo para registrar uma nova indicação.');document.querySelector('.seller-label')&&(document.querySelector('.seller-label').textContent='PARCEIRO RESPONSÁVEL');document.querySelector('#submitButton span')&&(document.querySelector('#submitButton span').textContent='Enviar indicação')}if(path==='vendas.html'){document.querySelector('.topbar-title strong')&&(document.querySelector('.topbar-title strong').textContent='Minhas indicações');document.querySelector('.page-heading h1')&&(document.querySelector('.page-heading h1').textContent='Minhas indicações');document.querySelector('.page-heading p')&&(document.querySelector('.page-heading p').textContent='Acompanhe o andamento das indicações enviadas por você.')}}
if(!document.querySelector('script[src^="notifications.js"]')){const script=document.createElement('script');script.src='notifications.js?v=20261112-goal-v2';script.onload=()=>window.initNotifications?.();document.body.appendChild(script)}else window.initNotifications?.();if(!document.querySelector('script[src="sale-status-extra.js"]')){const s=document.createElement('script');s.src='sale-status-extra.js';document.body.appendChild(s)}if((location.pathname.split('/').pop()||'')==='vendas.html'&&!document.querySelector('script[src="partner-sales-badge.js"]')){const s=document.createElement('script');s.src='partner-sales-badge.js';document.body.appendChild(s)}if(['bko.html','vendas.html'].includes(location.pathname.split('/').pop()||'')&&!document.querySelector('script[src="installation-flow.js"]')){const s=document.createElement('script');s.src='installation-flow.js?v=20260824-admin-only';document.body.appendChild(s)}if(['bko.html','vendas.html'].includes(location.pathname.split('/').pop()||'')&&!document.querySelector('script[src="aguardando-hp.js"]')){const s=document.createElement('script');s.src='aguardando-hp.js';document.body.appendChild(s)}return window.currentUser})();
let leavingContact = false;
document.querySelectorAll('[data-logout]').forEach(button => button.addEventListener('click', async () => {
  if (leavingContact) return;
  leavingContact = true;
  button.disabled = true;
  const auth = window.supabaseClient.auth;
  try {
    const { data } = await auth.getSession();
    const accessToken = data.session?.access_token;
    if (accessToken) {
      await fetch('https://contact-whatsapp.onrender.com/api/whatsapp/personal/signout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}` },
        keepalive: true,
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      });
    }
  } catch {
    // The temporary WhatsApp session expires if the connector cannot be reached.
  }
  await auth.signOut();
  location.replace('login.html');
}));
;(()=>{const sidebar=document.querySelector('.sidebar'),button=document.querySelector('#menuButton');if(!sidebar||!button)return;const KEY='contact-sidebar-collapsed',desktop=window.matchMedia('(min-width:901px)');button.classList.add('sidebar-collapse-button');button.setAttribute('aria-controls','sidebar');sidebar.querySelectorAll('.nav-item').forEach(item=>{const label=item.querySelector('span:nth-child(2)')?.textContent?.trim();if(label)item.title=label});function stored(){try{return localStorage.getItem(KEY)==='true'}catch{return false}}function apply(collapsed,persist){const active=desktop.matches&&collapsed;document.body.classList.toggle('sidebar-collapsed',active);document.documentElement.dataset.navCollapsed=String(active);button.textContent=desktop.matches?(active?'›':'‹'):'☰';button.setAttribute('aria-expanded',String(!active));button.setAttribute('aria-label',desktop.matches?(active?'Expandir menu lateral':'Recolher menu lateral'):'Abrir menu');button.title=desktop.matches?(active?'Expandir menu':'Recolher menu'):'Abrir menu';if(persist){try{localStorage.setItem(KEY,String(collapsed))}catch{}}}button.addEventListener('click',event=>{if(!desktop.matches)return;event.preventDefault();event.stopImmediatePropagation();apply(!document.body.classList.contains('sidebar-collapsed'),true)},true);apply(stored(),false);desktop.addEventListener?.('change',()=>apply(stored(),false))})();

;(() => {
  const icons = {"numeros":"<rect x=\"6\" y=\"2.5\" width=\"12\" height=\"19\" rx=\"2.5\"/><path d=\"M10 5h4M11 18.5h2\"/>","inicio":"<path d=\"m3 10 9-7 9 7v10H3V10Z\"/><path d=\"M9 20v-7h6v7\"/>","contatos":"<rect x=\"5\" y=\"3\" width=\"15\" height=\"18\" rx=\"2\"/><path d=\"M3 7h3m-3 5h3m-3 5h3m3 0a4 4 0 0 1 8 0\"/><circle cx=\"13\" cy=\"10\" r=\"2\"/>","tarefas":"<rect x=\"4\" y=\"3\" width=\"16\" height=\"18\" rx=\"2\"/><path d=\"m7 8 1 1 2-2m3 1h4m-10 6 1 1 2-2m3 1h4\"/>","cobertura":"<circle cx=\"12\" cy=\"12\" r=\"7\"/><circle cx=\"12\" cy=\"12\" r=\"2\"/><path d=\"M12 2v3m0 14v3M2 12h3m14 0h3\"/>","bonus":"<rect x=\"3\" y=\"8\" width=\"18\" height=\"13\" rx=\"2\"/><path d=\"M12 8v13M3 12h18\"/><path d=\"M12 8H8a3 3 0 1 1 3-3l1 3Zm0 0h4a3 3 0 1 0-3-3l-1 3Z\"/>","comissao":"<rect x=\"3\" y=\"5\" width=\"18\" height=\"14\" rx=\"2\"/><circle cx=\"12\" cy=\"12\" r=\"3\"/><path d=\"M6 9h.01M18 15h.01\"/>","painel":"<path d=\"M3 3v18h18M7 14v3m5-8v8m5-12v12\"/>","vendas":"<path d=\"M6 7h12l2 14H4L6 7Z\"/><path d=\"M9 7V5a3 3 0 0 1 6 0v2\"/>","index":"<path d=\"M6 7h12l2 14H4L6 7Z\"/><path d=\"M9 7V5a3 3 0 0 1 6 0v2M12 11v6m-3-3h6\"/>","atendimentos":"<path d=\"M21 11a8 8 0 0 1-8 8H7l-4 3v-7a8 8 0 1 1 18-4Z\"/><path d=\"M7 10h10M7 14h6\"/>","chips":"<path d=\"M7 3h7l5 5v13H5V5a2 2 0 0 1 2-2Z\"/><rect x=\"8\" y=\"10\" width=\"8\" height=\"8\" rx=\"1\"/><path d=\"M12 10v8m-4-4h8\"/>","instalacoes":"<rect x=\"3\" y=\"14\" width=\"18\" height=\"7\" rx=\"2\"/><path d=\"M7 18h.01M11 18h.01M6 14V8m12 6V8M8 6a6 6 0 0 1 8 0M10.5 9a2 2 0 0 1 3 0\"/>","bko":"<rect x=\"4\" y=\"3\" width=\"16\" height=\"18\" rx=\"2\"/><path d=\"m7 8 1 1 2-2m3 1h4m-10 6 1 1 2-2m3 1h4\"/>","financeiro":"<path d=\"M20 8V5a2 2 0 0 0-2-2L4 6v13a2 2 0 0 0 2 2h14V8H5a2 2 0 0 1 0-4\"/><path d=\"M20 12h-5v5h5m-3-2.5h.01\"/>","geral":"<rect x=\"3\" y=\"3\" width=\"7\" height=\"7\" rx=\"1\"/><rect x=\"14\" y=\"3\" width=\"7\" height=\"7\" rx=\"1\"/><rect x=\"3\" y=\"14\" width=\"7\" height=\"7\" rx=\"1\"/><rect x=\"14\" y=\"14\" width=\"7\" height=\"7\" rx=\"1\"/>","usuarios":"<circle cx=\"9\" cy=\"7\" r=\"3\"/><path d=\"M3 21v-3a6 6 0 0 1 12 0v3m1-17a3 3 0 0 1 0 6m2 4a5 5 0 0 1 3 4v3\"/>","configuracoes":"<circle cx=\"12\" cy=\"12\" r=\"3\"/><path d=\"M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.86 2.86-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1.3 1.6V21h-4v-.08A1.7 1.7 0 0 0 8.4 19.4a1.7 1.7 0 0 0-1.88.34l-.06.06-2.86-2.86.06-.06A1.7 1.7 0 0 0 4 15a1.7 1.7 0 0 0-1.6-1.3H2v-4h.4A1.7 1.7 0 0 0 4 8.4a1.7 1.7 0 0 0-.34-1.88L3.6 6.46 6.46 3.6l.06.06A1.7 1.7 0 0 0 8.4 4a1.7 1.7 0 0 0 1.3-1.6V2h4v.4A1.7 1.7 0 0 0 15 4a1.7 1.7 0 0 0 1.88-.34l.06-.06 2.86 2.86-.06.06A1.7 1.7 0 0 0 19.4 8.4a1.7 1.7 0 0 0 1.6 1.3h1v4h-1a1.7 1.7 0 0 0-1.6 1.3Z\"/>","saude":"<path d=\"M20 13c4-5-2-12-8-6C6 1 0 8 4 13l8 8 8-8Z\"/><path d=\"M3 12h5l2-4 3 8 2-4h6\"/>","campanhas":"<path d=\"m3 10 17-6v16L3 14v-4Zm4 5 2 6h4l-2-5M20 9l2 1v4l-2 1\"/>","cobrancas":"<rect x=\"3\" y=\"5\" width=\"18\" height=\"14\" rx=\"2\"/><path d=\"M3 10h18m-14 5h4\"/>"};
  const style = document.createElement('style');
  style.textContent = '.sidebar .nav-submenu{margin:0 0 7px 24px;padding-left:9px;border-left:1px solid #36515a}.sidebar .nav-submenu .nav-subitem{padding:9px 10px;font-size:12px;margin:2px 0}.sidebar-collapsed .sidebar .nav-submenu{margin-left:0;padding-left:0;border-left:0}.sidebar .nav-item>span.contact-nav-icon{width:20px;min-width:20px;height:20px;display:inline-flex;align-items:center;justify-content:center;flex:0 0 20px;color:#b4bfce;line-height:1}.sidebar .nav-item>span.contact-nav-icon svg{display:block;width:20px;height:20px}.sidebar .nav-item.active>span.contact-nav-icon{color:#ff6b2c}.sidebar .nav-item:hover>span.contact-nav-icon{color:#ff8a4c}';
  style.textContent += `
    .sidebar .nav-disclosure{width:100%;border:0;background:transparent;font:inherit;font-weight:600;text-align:left;cursor:pointer}
    .sidebar .nav-disclosure:hover{background:#16363c}
    .sidebar .nav-disclosure-caret{width:7px;height:7px;flex:0 0 7px;margin-left:auto;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:rotate(45deg)}
    .sidebar .nav-disclosure[aria-expanded="true"] .nav-disclosure-caret{transform:rotate(225deg)}
    .sidebar .nav-submenu[hidden]{display:none}
    @media(min-width:901px){.sidebar-collapsed .sidebar .nav-disclosure-caret{display:none}}
  `;
  document.head.appendChild(style);
  function applyMenuIcons() {
    document.querySelectorAll('.sidebar nav a.nav-item').forEach(link => {
      const key = (link.getAttribute('href') || '').split('/').pop().split('?')[0].replace(/\.html$/, '');
      const paths = icons[key];
      const slot = link.querySelector('span:first-child');
      if (!paths || !slot) return;
      slot.classList.add('contact-nav-icon');
      slot.setAttribute('aria-hidden', 'true');
      slot.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" focusable="false" aria-hidden="true">' + paths + '</svg>';
    });
  }
  applyMenuIcons();
  window.authReady?.then(user => { if (user) applyMenuIcons(); }).catch(() => {});
})();

;(() => {
  const theme = document.createElement('link');
  theme.rel = 'stylesheet'; theme.href = 'contact-identity.css?v=20261028';
  if(!document.querySelector('link[href="contact-identity.css?v=20261028"]'))document.head.appendChild(theme);
  document.querySelectorAll('.sidebar .brand').forEach(brand => {
    const img = document.createElement('img');
    img.className = 'contact-official-logo'; img.src = 'contact-brand-logo.svg';
    img.alt = 'Contact'; img.width = 154; img.height = 68;
    brand.replaceChildren(img); const homeLink=document.createElement('a');homeLink.href='inicio.html';homeLink.setAttribute('aria-label','Voltar ao início do CONTACT');homeLink.title='Ir para início';homeLink.style.cssText='display:flex;align-items:center;justify-content:center;width:100%;height:100%;text-decoration:none';homeLink.append(img);brand.replaceChildren(homeLink);
  });
})();

;(()=>{if(location.pathname.endsWith('/configuracoes.html'))return;const s=document.createElement('script');s.src='referral-reminder.js?v=20261029-admin-test-2';document.body.appendChild(s)})();


;(()=>{const css=document.createElement('link');css.rel='stylesheet';css.href='team-goal.css?v=8';document.head.appendChild(css);const script=document.createElement('script');script.src='team-goal.js?v=6';document.body.appendChild(script)})();

/* CONTACT Indica: keep the referral entry immediately below Minhas vendas. */
(()=>{
  function placeReferralMenu(){
    const current=location.pathname.split('/').pop();
    document.querySelectorAll('.sidebar nav').forEach(nav=>{
      const sales=nav.querySelector('a[href="vendas.html"]');
      if(!sales)return;
      let link=nav.querySelector('a[href="indicacoes.html"]');
      if(!link){link=document.createElement('a');link.href='indicacoes.html';}
      link.className='nav-item'+(current==='indicacoes.html'?' active':'');
      if(!link.querySelector('.referral-menu-label')){const existingBadge=link.querySelector('.referral-menu-badge');link.innerHTML='<span aria-hidden="true">♧</span><span class="referral-menu-label">Indicações</span>';if(existingBadge)link.appendChild(existingBadge);}
      link.style.display='grid';link.style.gridTemplateColumns='18px minmax(0,1fr) 16px';link.style.alignItems='center';link.style.columnGap='12px';link.style.paddingRight='14px';link.querySelector('.referral-menu-label').style.minWidth='0';sales.insertAdjacentElement('afterend',link);
    });
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',placeReferralMenu,{once:true});else placeReferralMenu();
  window.authReady?.then(placeReferralMenu).catch(()=>{});
  setTimeout(placeReferralMenu,700);
})();

/* CONTACT Indica: unread referral counter in the navigation. */
(()=>{
 async function updateReferralBadge(){
  const client=window.supabaseClient,user=window.currentUser;
  if(!client||!user?.id)return;
  // Count actual new referrals visible under Supabase RLS, not unread bell notifications.
  const {count,error}=await client.from('customer_referrals').select('id',{count:'exact',head:true}).eq('status','nova').is('deleted_at',null);
  if(error){console.warn('Não foi possível atualizar o contador de indicações:',error.message);return;}
  document.querySelectorAll('.sidebar nav a[href="indicacoes.html"]').forEach(link=>{
   let badge=link.querySelector('.referral-menu-badge');
   if(!badge){badge=document.createElement('span');badge.className='referral-menu-badge';badge.style.cssText='grid-column:3;justify-self:center;align-self:center;display:inline-flex;align-items:center;justify-content:center;min-width:16px;width:16px;height:16px;box-sizing:border-box;background:#087e61;color:#fff;border:1px solid rgba(83,211,177,.24);border-radius:999px;padding:0 3px;font-family:inherit;font-size:9px;font-weight:700;line-height:1;flex-shrink:0;vertical-align:middle;';link.appendChild(badge);}
   badge.textContent=count>99?'99+':String(count||0);badge.hidden=!count;badge.style.display=count?'inline-flex':'none';
  });
 }
 window.authReady?.then(()=>{updateReferralBadge();setTimeout(updateReferralBadge,1200);setInterval(()=>{if(!document.hidden)updateReferralBadge()},60000);}).catch(()=>{});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)updateReferralBadge();});
 window.addEventListener('focus',updateReferralBadge);
})();

/* CONTACT IA: shared floating widget on screens loading auth-access-v2.js. */
(()=>{if(document.querySelector('script[data-contact-ai]'))return;const script=document.createElement('script');script.src='contact-ai-widget.js?v=1';script.defer=true;script.dataset.contactAi='true';document.head.appendChild(script);})();

/* Attendance menu follows the authenticated profile permission. */
window.authReady?.then(user=>{if(!user)return;const allowed=user.profile.active&&(user.profile.role==='admin'||user.profile.attendance_enabled===true);const place=()=>{document.querySelectorAll('.sidebar nav').forEach(nav=>{let a=nav.querySelector('a[href="atendimentos-teste.html"]');if(!allowed){a?.remove();return;}const sales=nav.querySelector('a[href="vendas.html"]');if(!sales)return;if(!a){a=document.createElement('a');a.href='atendimentos-teste.html';a.innerHTML='<span class="contact-nav-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M21 11a8 8 0 0 1-8 8H7l-4 3v-7a8 8 0 1 1 18-4Z"/><path d="M7 10h10M7 14h6"/></svg></span><span>Atendimentos</span>';}a.className='nav-item'+(/atendimentos-teste(?:\.html)?$/.test(location.pathname)?' active':'');const target=nav.querySelector('[data-category="Atendimento"] .contact-nav-group-content');if(target)target.prepend(a);else sales.insertAdjacentElement('afterend',a);});};place();setTimeout(place,850);}).catch(()=>{});

/* Global attendance unread badge */
window.authReady?.then(user=>{if(!user?.profile?.active||!(user.profile.role==='admin'||user.profile.attendance_enabled===true))return;let busy=false;async function refreshAttendanceBadge(){if(busy||document.hidden)return;busy=true;try{const {data,error}=await window.supabaseClient.rpc('contact_attendance_unread_total');if(error)return;const n=Number(data)||0;document.querySelectorAll('.sidebar nav a[href="atendimentos-teste.html"]').forEach(a=>{let b=a.querySelector('.attendance-unread-badge');if(!b){b=document.createElement('span');b.className='attendance-unread-badge';b.style.cssText='margin-left:auto;flex:none;min-width:19px;height:19px;padding:0 5px;box-sizing:border-box;border-radius:20px;background:#14b8a6;color:#082f35;font-size:10px;font-weight:700;line-height:19px;text-align:center';a.append(b);}b.textContent=n>99?'99+':String(n);b.style.display=n?'inline-block':'none';b.setAttribute('aria-label',n+' conversas suas com mensagem nova ou aguardando atendente');b.title=b.getAttribute('aria-label');});}finally{busy=false;}}refreshAttendanceBadge();setTimeout(refreshAttendanceBadge,1200);setInterval(refreshAttendanceBadge,30000);document.addEventListener('visibilitychange',refreshAttendanceBadge);window.addEventListener('focus',refreshAttendanceBadge);}).catch(()=>{});

// Reveal the completed navigation after all authenticated menu decorators run.
window.authReady?.then(user=>{if(user)queueMicrotask(()=>document.documentElement.dataset.navReady="true");}).catch(()=>{});
