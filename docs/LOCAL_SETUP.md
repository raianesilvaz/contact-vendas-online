# Ambiente local e credenciais

Como preparar um computador para trabalhar no CONTACT sem expor segredos e sem tocar nos dados de produção.

## 1. O que roda sem credenciais (seguro, recomendado no dia a dia)
Não exige `.dev.vars` e não acessa produção:

```
npm ci
npm run build
npm run validate
node --test tests/ scripts/tests/
npx --no-install wrangler deploy --dry-run --outdir dist   # não publica
```

Requisitos: Git, Node (versão atual LTS ou superior), npm. GitHub CLI (`gh`) para PRs.

## 2. Credenciais em cada computador
- Modelo: `.dev.vars.example` (raiz) e `services/*/.env.example`. Só nomes, sem valores.
- Copie para `.dev.vars` / `.env` e preencha localmente. Esses arquivos estão no `.gitignore` (inclusive variantes `.env.*`, `.dev.vars.*`, `*.pem`, `*.key`).
- Origem dos valores: painel de cada serviço (Supabase, Cloudflare → Worker → Settings → Variables, OpenAI, Datafy, Meta, Render/VPS). Nunca por chat, e-mail, commit, issue ou documento.
- Prefira chaves próprias de desenvolvimento (ex.: chave OpenAI separada com limite de gasto) em vez de reutilizar as de produção.
- Deixe vazias as variáveis de integrações que você não está testando: as rotas respondem "não configurado" em vez de enviar mensagens reais.
- Antes de cada commit: `git status` não pode listar `.dev.vars` nem `.env`.
- Se um segredo vazar (commit, print, chat): revogue/rotacione no painel do serviço primeiro; apagar o commit não basta (repositório público).

## 3. Atenção: o código aponta para produção
O projeto ainda não separa ambientes. Hoje:
- `public/supabase-config.js` e vários módulos de `worker/` têm a URL do Supabase de produção fixa no código. **Preencher `.dev.vars` com outro Supabase não isola o frontend nem esses módulos.**
- O frontend chama o Render de produção (`contact-whatsapp.onrender.com`) e o Worker chama a Evolution de produção e a Datafy.
- `npx wrangler dev` **não** executa o cron (`* * * * *`) a menos que se use `--test-scheduled`; não use essa opção com credenciais de produção.

Consequência: `npx wrangler dev` + login no navegador = você está lendo e gravando **dados reais**.

## 4. Trabalhar localmente sem alterar produção
Até existir um ambiente isolado (seção 5):
1. Desenvolva e valide com o fluxo da seção 1 (testes usam mocks/fixtures).
2. Para ver telas, use os arquivos de `preview/` e os testes de interface; não faça login em produção pelo `wrangler dev` para testar fluxos que gravam.
3. Se precisar inspecionar produção, faça só leitura (consultas `select`), nunca `insert/update/delete`, envio de mensagens, disparo de campanhas/cobranças ou migrações.
4. Migrações novas: escreva o SQL, revise no PR; aplicar em produção só com autorização (regra do `CLAUDE.md`).

## 5. Estratégia de ambiente de testes isolado (sem custo)
Recomendação, em ordem:

**A. Supabase local (Docker) — custo zero, isolamento total. Recomendado.**
- Instalar Docker Desktop (gratuito para uso pessoal/pequenas empresas) e usar `npx supabase` (CLI via npm, sem instalação global).
- `npx supabase init` (cria `supabase/config.toml`, ainda inexistente no repositório), `npx supabase start`, `npx supabase db reset` aplica `supabase/migrations/` num banco vazio.
- Pendente verificar se todas as migrações aplicam do zero (algumas podem depender de dados/extensões de produção) e criar `supabase/seed.sql` só com dados fictícios.

**B. Segundo projeto Supabase no plano Free — custo zero, compartilhado entre computadores.**
- O plano Free permite 2 projetos ativos; pausa após ~1 semana sem uso. Aplicar as migrações com `npx supabase db push` apontando para ele.
- Não usar o recurso de Branching do Supabase (pago).

**Para ambos**, o código precisa de uma mudança antes de ficar realmente isolado: ler `SUPABASE_URL`/chave de configuração (`env` no Worker e um `supabase-config.js` gerado por ambiente no frontend) em vez de URLs fixas, e desativar Evolution/Datafy/Render quando não configurados. É uma tarefa própria (ver `docs/STATUS.md`).

Cloudflare: `wrangler dev` roda localmente sem custo. Não criar um segundo Worker publicado para testes sem decisão explícita (crons e rotas consomem cota e podem disparar integrações).
