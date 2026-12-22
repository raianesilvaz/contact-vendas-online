# CONTACT — Contexto de produto

> Regras de produto, perfis, status e decisões funcionais. Antigo `PROJECT_CONTEXT.md`, conteúdo preservado. Arquitetura técnica: `docs/ARCHITECTURE.md`. Pendências: `docs/STATUS.md`.

## Objetivo

Sistema interno de cadastro, acompanhamento e tratamento de vendas da CONTACT. O fluxo principal é vendedor → cadastro da venda → fila BKO/Admin → atualização de status → retorno ao vendedor.

## Stack / fonte da verdade

- Frontend versionado neste repositório GitHub.
- Supabase para banco de dados, autenticação, RLS e Realtime.
- Produção publicada a partir do projeto versionado.
- Código e schema do banco são a fonte da verdade técnica; este documento registra decisões de produto e contexto operacional.

## Perfis atuais

**Regra de acesso:** o perfil `admin` tem acesso a todas as telas e funcionalidades do CONTACT. Ao criar ou restringir um recurso por perfil, inclua `admin` no menu, no acesso direto e nas permissões do backend aplicáveis.

### Administrador / BKO
- Acesso à fila BKO.
- Pode tratar vendas e alterar classificação/status.
- Pode administrar usuários conforme as ferramentas existentes no sistema.

### Vendedor
- Cadastra vendas internas.
- Visualiza suas próprias vendas e retornos.

### Parceiro
- Perfil implementado e liberado em produção.
- Acesso apenas a **Nova indicação** e **Minhas indicações**.
- Não acessa Fila BKO, Painel ou Usuários.
- Usa o mesmo formulário-base de venda, com nomenclatura adaptada para indicação.
- Operadora permitida: **Claro**.
- Cada indicação é registrada na tabela `sales` com `origin = parceiro` e `seller_id` igual ao usuário Parceiro autenticado.
- O Parceiro visualiza apenas as próprias indicações, seguindo as regras de RLS.

## Fluxo de Parceiros

Implementação concluída em agosto de 2026.

### Estrutura
- `user_role` inclui `parceiro`.
- `sales` possui a coluna `origin` com valores `interna` e `parceiro`.
- Vendas antigas e vendas de vendedores internos permanecem como `interna`.
- Não existe tabela ou fila separada para indicações.

### Cadastro
- Administradores podem criar, convidar, ativar/desativar, definir senha e alterar usuários para o perfil Parceiro pela Gestão de Usuários.
- Parceiros só podem cadastrar vendas próprias.
- Parceiros só podem cadastrar com origem `parceiro`.
- Parceiros só podem usar a operadora Claro.
- Vendedores internos continuam cadastrando vendas com origem `interna`.

### Fila BKO
- Indicações entram na mesma Fila BKO das vendas internas.
- Recebem exatamente o mesmo tratamento operacional, status, contrato e OBS BKO.
- A única diferença visual no card é o selo roxo **PARCEIRO** quando `origin = parceiro`.
- Não há filtro separado por origem nesta versão.

### Validação inicial
- Primeiro usuário Parceiro de teste: John Lima.
- Login, menu restrito, operadora Claro, cadastro de indicação e entrada na Fila BKO foram validados em produção.
- Uma indicação de teste foi confirmada no banco com `origin = parceiro` e apareceu normalmente na fila.

### Futuro possível
- Comissão por indicação.
- Ranking de parceiros.
- Relatórios por parceiro/origem.
- Dashboard de conversão de indicações.

## Status de venda

Status atualmente utilizados incluem:
- Aguardando análise (`pendente`)
- Em análise (`em_analise`)
- Aceite pendente (`pendente_aceite`)
- Pendente de instalação (`pendente_instalacao`) — identidade visual roxa
- Conectado (`conectado`)
- Reprovado (`reprovada`)
- Cancelado (`cancelada`)

Observação: ao adicionar novos status, manter enum/constraint do banco, frontend, filtros, labels e notificações sincronizados.

## Cadastro de venda

Dados da venda incluem operadora, plano, valor, vencimento e demais dados do cliente/instalação.

### Valor promocional
- Campo `Valor promo` foi adicionado ao cadastro.
- É opcional.
- Fica visualmente ao lado do campo Valor, reduzindo a largura do Valor para não aumentar o formulário.
- Deve aparecer nos detalhes da venda para vendedor e BKO/Admin quando aplicável.

## Notificações — V1

Arquitetura aprovada:
- Notificações leves no banco.
- Supabase Realtime.
- Retenção/limpeza de notificações antigas em 90 dias.
- Sino no topo com contador de não lidas.
- Ao clicar no sino, abrir dropdown/balão ancorado abaixo dele, não painel lateral fixo.
- Toast de nova notificação no topo direito, abaixo do sino.
- Notificação clicável deve levar à venda relacionada.
- Possibilidade de marcar todas como lidas.

### Eventos atuais

1. **Nova venda cadastrada**
   - Recebe: Administradores/BKO.
   - O vendedor/parceiro que acabou de cadastrar não precisa receber a própria ação.

2. **Status alterado**
   - Recebe: somente o responsável pela venda/indicação.
   - Admin/BKO não recebe notificação da mudança que realizou.

3. **Venda cancelada**
   - Recebe: somente o responsável.
   - Pode ter tratamento visual de alerta especial.

Eventos deliberadamente removidos da V1 como notificações separadas: venda entrou em análise, venda conectada, venda reprovada, retorno/correção para análise, usuário criado, perfil alterado e conta ativada/desativada.

## Transferência de atendimento

O responsável pela conversa, ou um admin em qualquer conversa aberta, pode transferir para outra pessoa ativa habilitada para atendimento (admin ou `attendance_enabled`). A conversa fica com o novo responsável e, no WhatsApp via Evolution, ganha nota interna "transferido por X para Y". Vale para Evolution e Meta.

## Atendimento: contador, card de venda e telefone

- Contador do menu Atendimentos: número de **conversas** que precisam da pessoa (suas com mensagem do cliente não lida + aguardando atendente), não de mensagens.
- Card "Venda" na conversa: aparece também quando o cliente volta depois de finalizado (venda da cobrança de atendimentos anteriores do mesmo número ou venda com o mesmo telefone).
- Conversa por LID sem telefone: a IA de vendas pede uma vez o "WhatsApp com DDD"; o celular respondido vira o telefone da conversa.

## Desempenho dos anúncios

Mostra só os números da Hostinger, sem atendimentos de cobrança. Lead = cada atendimento. **Venda** só com venda cadastrada para o telefone do contato (qualquer status, menos cancelada/reprovada, até 30 dias); finalizado como "Venda" sem cadastro = **Venda a confirmar**, fora da conversão. Usa o nome editado do número.

## Pós-venda

Agente da categoria **Pós-venda** (antiga Agendamento) envia, pelos números vinculados a ele (recomendado: número dedicado na Hostinger), 3 mensagens por venda de qualquer operadora: (1) quando a venda tem contrato, data e horário de instalação; (2) 2h antes do início da instalação; (3) quando fica Conectado. As mensagens usam o nome completo do assinante (`[NOME]`). Cada mensagem sai uma vez por venda (troca de status não reenvia); mudar data/horário reenvia (1) e (2); cancelada/reprovada sai da fila. Somente vendas cadastradas a partir de 13/12/2026 entram (anteriores nunca, nem com mudança de data). Campo "Telefones de teste" restringe os envios durante testes. Horário de envio padrão 06h–18h (Brasília, todos os dias). O número de pós-venda não abre conversa em Atendimentos e a IA não responde por ele.

## Realtime das vendas

O sistema usa atualização em tempo real para evitar F5 constante. Alterações devem preservar o trabalho em andamento do usuário e não devem provocar refresh completo da página que faça perder um tratamento de venda aberto.

Também existe atualização manual no topo como alternativa operacional quando aplicável.

## Fila BKO

- Continua sendo a fila operacional central para vendas internas e indicações.
- Alterar um status deve refletir para o responsável via Realtime/notificação conforme as regras acima.
- O status Pendente de instalação deve aparecer em roxo.
- Vendas de Parceiro são identificadas somente pelo selo visual **PARCEIRO**, mantendo o restante do card e fluxo iguais ao padrão de produção.

## Operadoras

- Algar está disponível para o fluxo interno.
- Parceiros estão restritos à operadora Claro.

## Identidade / navegação

- Marca CONTACT com o `C` utilizado também como favicon.
- Favicon deve aparecer em todas as páginas/subpáginas do projeto.
- Manter a interface compacta, escura, clara operacionalmente e sem elementos que ocupem espaço sem necessidade.

## Princípios para próximas alterações

1. Evitar duplicar tabelas e fluxos quando uma coluna de classificação/origem resolver.
2. Priorizar RLS e permissões por perfil no banco, não apenas esconder elementos no frontend.
3. Não criar notificações para ações que o próprio usuário acabou de executar quando isso não traz valor.
4. Preservar o estado de trabalho durante atualizações Realtime.
5. Antes de adicionar um novo enum/status, revisar constraints antigas para evitar erro de validação.
6. Campos opcionais devem permanecer realmente opcionais no frontend e no banco.
7. Manter este arquivo atualizado após decisões estruturais importantes.

## Próximas decisões em aberto

- Definir se haverá comissão por indicação.
- Definir métricas e relatórios específicos para Parceiros.
- Avaliar futuramente um dashboard próprio para Parceiros, apenas se houver necessidade operacional.

## Conector WhatsApp — protótipo de teste

- A branch de teste inclui uma interface de conexão por QR Code na tela **Envio de Cobranças**.
- O navegador envia a sessão autenticada do Supabase e o conector aceita apenas perfis ativos `admin` e `financeiro`.
- O serviço Node fica separado do Cloudflare Worker porque precisa manter Chromium e a sessão do WhatsApp Web ativos.
- A primeira versão permite somente conectar, desconectar e enviar uma mensagem manual para um número informado.
- Disparos em lote e automações permanecem fora do escopo até validação do teste.
- A integração usa `whatsapp-web.js`, portanto é não oficial e está sujeita a bloqueios ou mudanças do WhatsApp.


## FPD — versão inicial (05/11/2026)
- Financeiro → Envio de Cobranças → FPD, depois de Histórico.
- Financeiro Desktop: mostra só a 1ª fatura e os últimos 3 meses; o foco é sempre quem instalou no mês anterior (em dezembro, novembro; em janeiro, dezembro).
- Cobrança automática Desktop: **pausada desde 21/12/2026**. Ao retomar: só instalados no mês anterior, só a 1ª fatura e uma única mensagem por cliente (textos próprios no agente de cobrança). Claro: faturas 1 a 4, repetindo após o intervalo configurado.
- Importação Excel com prévia, contrato/fatura únicos; Cliente e Vendedor consultados em sales/profiles apenas para leitura.
- Status e Observação editáveis com salvamento explícito por linha e controle de concorrência.
- Uma única tabela vigente: cada importação substitui todos os registros e tratamentos FPD, sem histórico.
- Acesso inicial de administrador, preservando o acesso existente do FPD.
- Em cada publicação, informar à usuária os estados de Git/PR, commit, banco Supabase e Cloudflare. Distinguir envio ao GitHub de produção confirmada; não anunciar produção sem evidência.

## Data de nascimento no novo cadastro de venda
- Campo digitável com teclado numérico e máscara DD/MM/AAAA: 22091995 → 22/09/1995, sem calendário e sem Tab entre partes.
- Escopo somente index.html/saleForm; outras datas mantêm seus calendários.
- Validar datas reais e converter para YYYY-MM-DD ao montar birth_date; não modificar datas ou vendas existentes.
