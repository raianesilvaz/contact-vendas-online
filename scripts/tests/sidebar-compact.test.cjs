const {JSDOM}=require('jsdom'),fs=require('fs'),assert=require('assert');
const root=process.cwd(),next=fs.readFileSync('public/auth-access-v2.js','utf8'),old=fs.readFileSync('scripts/tests/fixtures/sidebar-before-compact.txt','utf8');
async function run(source,role,attend,page='inicio.html',html){
 const dom=new JSDOM(html||fs.readFileSync('public/inicio.html','utf8'),{url:'https://test.local/'+page,runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window,timers=[];
 Object.defineProperty(w.document,'currentScript',{value:{src:'https://test.local/auth-access-v2.js'}});
 w.matchMedia=()=>({matches:true,addEventListener(){}});w.setInterval=()=>0;w.setTimeout=(fn,ms)=>{if(ms<=1500)timers.push(fn);return 0};w.fetch=async()=>({ok:true,json:async()=>({})});
 const profile={full_name:'Teste QA',role,active:true,attendance_enabled:attend};
 w.supabaseClient={auth:{getUser:async()=>({data:{user:{id:'qa'}}}),getSession:async()=>({data:{session:{}}}),signOut:async()=>{}},rpc:async name=>({data:name.includes('unread')?7:[],error:null}),from(){const q={select(){return q},eq(){return q},is(){return q},in(){return q},order(){return q},single:async()=>({data:profile}),then(resolve){resolve({data:[],count:2,error:null})}};return q}};
 w.eval(source);await w.authReady;await new Promise(r=>setImmediate(r));for(const fn of timers)await fn();await new Promise(r=>setImmediate(r));return dom;
}
(async()=>{let count=0;for(const role of ['admin','vendedora','parceiro','financeiro','bko','supervisora'])for(const attend of [false,true]){
 const before=await run(old,role,attend),after=await run(next,role,attend);const a=before.window.document,b=after.window.document;
 const hrefs=d=>[...d.querySelectorAll('.sidebar nav a[href]')].map(x=>x.getAttribute('href')).sort();assert.deepStrictEqual(hrefs(b),hrefs(a),`${role}/${attend} pages changed`);
 assert.equal(b.querySelector('.contact-official-logo').getAttribute('src'),'contact-brand-logo.svg');
 const toggles=[...b.querySelectorAll('.contact-nav-toggle')];for(const t of toggles){t.click();assert.equal(b.querySelectorAll('.contact-nav-toggle[aria-expanded=true]').length,1);t.click();assert.equal(b.querySelectorAll('.contact-nav-toggle[aria-expanded=true]').length,0)}
 b.querySelector('#menuButton').click();assert(b.body.classList.contains('sidebar-collapsed'));toggles[0].click();assert(!b.body.classList.contains('sidebar-collapsed'));
 if(role==='admin'||attend){assert.equal(b.querySelector('a[href="atendimentos-teste.html"]').closest('[data-category]').dataset.category,'Atendimento');assert.equal(b.querySelector('.attendance-unread-badge').textContent,'7')}
 assert.equal(b.querySelector('a[href="indicacoes.html"]').closest('[data-category]').dataset.category,'Comercial');count++;before.window.close();after.window.close();
 }
 for(const page of ['painel.html','inteligencia-comercial.html','ranking-produtividade.html','bonus.html','comissao.html','financeiro.html','indicacoes.html','atendimentos-teste.html']){const dom=await run(next,'admin',true,page);const d=dom.window.document;assert.equal(d.querySelectorAll('.sidebar nav a[aria-current=page]').length,1,page+' active');assert.equal(d.querySelector('.sidebar nav a[aria-current=page]').getAttribute('href'),page);assert(!d.querySelector('.sidebar nav a[aria-current=page]').closest('[hidden]'),page+' active link hidden');assert(d.querySelectorAll('.contact-nav-toggle[aria-expanded=true]').length<=1);dom.window.close();count++}
 const html=fs.readFileSync('public/inicio.html','utf8').replace('</nav>','<a class="nav-item" href="legacy-existing.html"><span>!</span><span>Legacy</span></a></nav>');const dom=await run(next,'admin',true,'inicio.html',html);assert.equal(dom.window.document.querySelector('a[href="legacy-existing.html"]').closest('[data-category]').dataset.category,'Outros');dom.window.close();
 for(const file of fs.readdirSync('public').filter(f=>f.endsWith('.html')&&fs.readFileSync('public/'+f,'utf8').includes('auth-access-v2.js'))){for(const role of ['admin','vendedora','parceiro','financeiro','bko','supervisora']){const html=fs.readFileSync('public/'+file,'utf8'),a=await run(old,role,false,'inicio.html',html),b=await run(next,role,false,'inicio.html',html);const hrefs=d=>[...d.window.document.querySelectorAll('.sidebar nav a[href]')].map(x=>x.getAttribute('href')).sort();assert.deepStrictEqual(hrefs(b),hrefs(a),file+'/'+role);for(const href of hrefs(b))assert(fs.existsSync('public/'+href),href+' missing');a.window.close();b.window.close();count++;}}
 console.log(`${count+1} menu scenarios passed: roles, attendance permission, routes, active page, accordion, collapse, badges, logo, Outros`);
})().catch(e=>{console.error(e);process.exitCode=1});
