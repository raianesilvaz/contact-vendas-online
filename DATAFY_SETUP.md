# Canal oficial do WhatsApp via Datafy (receber e enviar)

A Datafy é um proxy da Meta Cloud API: mesmos endpoints e mesmo formato de webhook.
Nada aqui altera a Evolution (QR Code) nem as Cobranças.

## O que o código faz
| Parte | Arquivo |
|---|---|
| Aceita webhooks assinados pela Datafy (`x-datafy-signature-256` + `x-datafy-timestamp`, até 5 min) além dos da Meta | `worker/meta-webhook.js` |
| Envio de texto pelo atendente: reserva no banco → `POST cloud.datafyapi.com.br/v1/{phone_number_id}/messages` → grava o `wamid` | `worker/meta-send.js` |
| Reserva/registro idempotente do envio (`request_id` único, só dono da conversa, só com janela de 24 h aberta) | `supabase/migrations/20261206180000_meta_attendance_send.sql` |
| Tela de atendimento: libera envio de texto nas conversas oficiais | `public/atendimentos-teste.js` |

## Passo a passo (nesta ordem)
1. **Datafy**: criar o canal e conectar o número (Embedded Signup). Anotar o `phone_number_id` (aparece no painel ou em `GET https://cloud.datafyapi.com.br/me`).
2. **Cloudflare** (Workers > contact-vendas-online > Settings > Variables and Secrets, tipo *Secret*):
   - `DATAFY_TOKEN`: token do canal (`sk_live_...`).
   - `DATAFY_WEBHOOK_SECRET`: secret da aba **Webhooks** do número (`whsec_...`).
3. **Banco**: aplicar a migration e cadastrar o número em `meta_attendance.channels` (`name`, `phone_number_id`, `waba_id`, `display_phone_number`).
4. **Datafy > aba Webhooks do número**: URL `https://contact-vendas-online.raianesilvaazevedo.workers.dev/api/meta/webhook`, eventos `messages` (mensagens recebidas e status).
5. **Teste**: mandar "Oi" do celular para o número → aparece em Atendimentos → assumir → responder.

## Limites desta fase
- Só texto (imagem/áudio depois).
- Só dentro da janela de 24 h após a última mensagem do cliente; fora dela a Meta exige template aprovado.

Rollback do banco: `tests/sql/meta-attendance-send-rollback.sql`.
