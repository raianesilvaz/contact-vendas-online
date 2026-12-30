# CONTACT — Vendas Online

Sistema interno da CONTACT para vendas de internet: do atendimento no WhatsApp ao cadastro da venda, instalação, pós-venda e cobrança.

**[Acessar o sistema](https://contact-vendas-online.raianesilvaazevedo.workers.dev/)** (uso exclusivo da equipe, com login)

## Como funciona

1. O cliente chama no WhatsApp e é atendido pela IA ou por uma pessoa da equipe.
2. O vendedor ou parceiro cadastra a venda.
3. A venda entra na **Fila BKO**, onde é analisada e tem o status atualizado.
4. O responsável recebe o retorno no sistema, em tempo real.
5. O cliente recebe as mensagens de pós-venda e, quando necessário, as de cobrança.

## O que o sistema faz

| Área | Funções |
|---|---|
| **Comercial** | Cadastro e acompanhamento de vendas, indicações e consulta de cobertura por operadora |
| **Atendimento** | Conversas do WhatsApp, transferência entre atendentes e contatos |
| **Desempenho** | Painel de produtividade, inteligência comercial, ranking, bônus e comissão |
| **Operação** | Fila BKO, tarefas e calendário, gestão de chips e de instalações |
| **Financeiro** | Acompanhamento de faturas, FPD e envio de cobranças |
| **Automação** | Agentes de IA (vendas, cobrança e pós-venda), desempenho dos anúncios, créditos de IA, respostas e etiquetas |
| **Administração** | Visão geral das vendas, números de WhatsApp, usuários, configurações e saúde do sistema |

## Perfis de acesso

| Perfil | Acesso |
|---|---|
| **Administrador** | Todas as telas e funções |
| **Vendedor** | Cadastra vendas e acompanha as próprias vendas e retornos |
| **Parceiro** | Cadastra indicações, somente da operadora Claro, e acompanha as próprias |
| **Financeiro** | Consulta vendas e contatos, Financeiro e as próprias tarefas |

O Atendimento é liberado para administradores e para as pessoas habilitadas no cadastro de usuários. As permissões são aplicadas no banco de dados, não só no menu.

## Tecnologias

| Parte | Tecnologia | Pasta |
|---|---|---|
| Telas | HTML, CSS e JavaScript, sem framework | `public/` |
| API, webhooks e rotinas | Cloudflare Workers | `worker/` |
| Banco, login e tempo real | Supabase | `supabase/` |
| WhatsApp por QR Code | Evolution API | `services/evolution/` |
| WhatsApp oficial | API da Meta, via Datafy | `worker/meta-*.js` |
| Inteligência artificial | OpenAI | `worker/` |

## Desenvolvimento

Requisitos: Git, Node.js 24 (versão usada no CI) e npm.

```sh
npm ci
npm run build
npm run validate
npx --no-install wrangler deploy --dry-run --outdir dist
```

Esses comandos não publicam nada nem precisam de credenciais. Os testes são executados por área com `node --test <arquivos>`; veja a lista em [ARCHITECTURE.md](docs/ARCHITECTURE.md).

> **Atenção:** ainda não existe ambiente de testes separado. Entrar no sistema rodando localmente dá acesso aos **dados reais**. Leia [LOCAL_SETUP.md](docs/LOCAL_SETUP.md) antes.

## Publicação

- Cada tarefa usa uma branch própria e um Pull Request.
- O merge na `main` **publica automaticamente em produção** pelo Cloudflare.
- As migrações do Supabase são aplicadas separadamente, com autorização.

Verificação e como voltar atrás: [OPERATIONS.md](docs/OPERATIONS.md).

## Documentação

| Assunto | Arquivo |
|---|---|
| Regras do produto, perfis e status | [CONTEXT.md](docs/CONTEXT.md) |
| Arquitetura e mapa do código | [ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| Pendências e trabalho em andamento | [STATUS.md](docs/STATUS.md) |
| Publicação, verificação e rollback | [OPERATIONS.md](docs/OPERATIONS.md) |
| Fluxo de Git | [WORKFLOW.md](docs/WORKFLOW.md) |
| Ambiente local e credenciais | [LOCAL_SETUP.md](docs/LOCAL_SETUP.md) |
| Campanhas de cobrança | [CAMPAIGN_MONITORING.md](docs/CAMPAIGN_MONITORING.md) |
| FPD | [FPD.md](docs/FPD.md) |
| Tarefas e calendário | [employee-tasks.md](docs/employee-tasks.md) e [tasks-calendar.md](docs/tasks-calendar.md) |
| Integrações de WhatsApp | [docs/integrations/](docs/integrations/) |
| Instruções para o Claude Code | [CLAUDE.md](CLAUDE.md) |

## Segurança

Este repositório é **público**. Nunca inclua senhas, chaves, tokens, endereços privados ou dados de clientes, nem em imagens. Os dados de vendas e usuários ficam somente no Supabase.
