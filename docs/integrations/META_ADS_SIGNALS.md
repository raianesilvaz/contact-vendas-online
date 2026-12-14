# Dados do anúncio no WhatsApp e retorno de vendas à Meta

Levantamento de 2026-12-11. Fontes de terceiros, salvo indicação. Conferir a documentação da Meta antes de implementar.

## O que chega no lead de anúncio

| Canal | Onde vem | Campos |
|---|---|---|
| Número oficial (Cloud API) | `referral` no webhook (`meta_attendance.conversations.referral`) | `headline`, `body`, `source_type`, `source_url`, `source_id`, mídia, `ctwa_clid` (gravado em `conversations` e `closures`) |
| Hostinger (QR/Evolution) | `contextInfo.externalAdReply` da 1ª mensagem (`evolution."Message"`) | `title`, `body`, `sourceType/Id/Url/App`, `thumbnail` (JPEG base64), `thumbnailUrl`, `originalImageUrl`, `mediaType`, `ctwaClid`, `greetingMessageBody`, `automatedGreetingMessageShown`; em `contextInfo`: `conversionSource`, `conversionData`, `entryPoint*`, `ctwaPayload` |

Amostra Hostinger (7 dias até 2026-12-11, 47 mensagens de anúncio): `thumbnail` 47/47, `ctwaClid` 44/47, `conversionData` 26/47, `ref` 0.

## Em uso
- Cartão "Cliente veio de anúncio": título, texto, link e miniatura (`adThumb` em `contact_attendance_context`, #224).
- Relatório Desempenho dos anúncios: `sourceId`.

## Retorno de vendas à Meta (Conversions API)
- **Por clique (`ctwa_clid`)**: evento com `action_source=business_messaging`, `messaging_channel=whatsapp`, `ctwa_clid` e `whatsapp_business_account_id`. Exige conta WhatsApp Business da API oficial. Números por QR não têm. Viável só no número oficial ou após coexistência.
- **Pelo telefone**: evento `Purchase` com telefone/nome em SHA-256, valor e `event_id` da venda. Funciona na Hostinger, atribuição menos precisa. Precisa de ID do conjunto de dados e token (segredo no Cloudflare). Regras: só venda confirmada (sem cancelada/reprovada), sem duplicar, só lead de anúncio. Exige texto na política de privacidade (LGPD/termos da Meta).

## Risco dos números por QR
Conexão não oficial viola os termos do WhatsApp; risco de ban independe do retorno de vendas. Mitigações citadas: sem disparo frio, intervalos aleatórios, mensagens personalizadas, aquecimento de chip, Evolution não exposta e atualizada, IP por número, número reserva, opção de sair. Solução definitiva: API oficial com **coexistência** (app Business ≥ 2.24.17, Embedded Signup via parceiro; sem grupos/chamadas na API; abrir o app a cada ~14 dias; conversas iniciadas pela empresa são cobradas e cobranças exigem modelos aprovados).

Fontes: [Meta CAPI Business Messaging](https://developers.facebook.com/documentation/ads-commerce/conversions-api/business-messaging), [360dialog Coexistence](https://docs.360dialog.com/partner/onboarding/whatsapp-coexistence), [automacaohoje](https://automacaohoje.com/guias/evolution-api-banimento-como-evitar/), [pipes.bot](https://www.pipes.bot/blog/baileys-vs-whatsapp-cloud-api-ban).
