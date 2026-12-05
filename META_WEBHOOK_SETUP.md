# Canal oficial do WhatsApp (Meta Cloud API) - Fase 1: recebimento

Esta entrega adiciona o recebimento de mensagens pela API oficial da Meta.
Nao altera a Evolution, a tela de atendimentos nem o envio atual.

## O que entra

| Arquivo | O que faz |
|---|---|
| `supabase/migrations/20261205184809_meta_attendance_foundation.sql` | Schema `meta_attendance` (canais, caixa de entrada bruta, contatos, conversas, mensagens, status) e as funcoes `meta_attendance_ingest`, `_reprocess` e `_health` |
| `worker/meta-webhook.js` | Webhook `GET/POST /api/meta/webhook`: verificacao, assinatura HMAC, gravacao |
| `worker/cloudflare.js` e `wrangler.jsonc` | Registram a rota nova |
| `tests/meta-webhook.test.js` | 8 testes do webhook |
| `tests/sql/meta-attendance-rollback.sql` | Desfaz a migration (apaga os dados do canal Meta) |

## Como o recebimento nao perde mensagem

1. O Worker valida a assinatura `X-Hub-Signature-256` com o App Secret.
2. O evento bruto e gravado em `meta_attendance.webhook_events` **antes** de qualquer processamento.
3. Se o banco estiver fora do ar, o Worker responde 503 e a Meta reenvia o evento.
4. Se o processamento falhar, o evento fica gravado com o erro e pode ser reprocessado (`meta_attendance_reprocess`).
5. Cada mensagem tem chave unica (`wamid`), entao reenvios nao duplicam.

## Passo a passo para publicar (nesta ordem)

1. **Revise** a migration e aplique primeiro em uma branch do banco do Supabase, nao direto na producao.
2. **Cadastre os segredos** no Cloudflare (Workers > contact-vendas-online > Settings > Variables and Secrets, tipo *Secret*):
   - `META_APP_SECRET`: Meta for Developers > seu app > Configuracoes > Basico > Chave secreta do app.
   - `META_VERIFY_TOKEN`: uma palavra que voce inventa (gere uma NOVA, nao reuse a que apareceu em print).
   - `SUPABASE_SECRET_KEY`: chave *secret* do Supabase (se ainda nao existir como segredo).
3. **Aplique a migration** e faca o merge da branch `feat/meta-api-webhook` (a `main` publica em producao).
4. **Cadastre o webhook na Meta** (Etapa 2 > Configurar webhooks):
   - URL de callback: `https://contact-vendas-online.raianesilvaazevedo.workers.dev/api/meta/webhook`
   - Verificar token: o valor de `META_VERIFY_TOKEN`.
   - Clique em *Verificar e salvar* e marque o campo `messages`.
5. **Teste**: mande uma mensagem ao numero de teste e confira:
   ```sql
   select * from public.meta_attendance_health();
   select direction, body, status, message_at from meta_attendance.messages order by message_at desc limit 5;
   ```

## Observacoes

- Enquanto o app da Meta estiver "nao publicado", so chegam eventos de teste e de administradores/testadores. Mensagens de clientes reais exigem publicar o app.
- O numero de teste da Meta (+1 555 194 5234) ja vem cadastrado em `meta_attendance.channels`. O numero brasileiro real entra como outra linha nessa tabela, sem mudar o codigo.
- O envio pela API (fase 2) ainda nao existe. Um envio feito por fora ja grava o status (inclusive falhas) em `status_events`.
