# Resultado da publicação — Guardião de Atendimentos

Publicação autorizada em 04/12/2026 (Brasília), exclusivamente em monitoramento.

## Versão publicada

- PR #109 integrado; commit fe2d6059fbfd87bc157ae1a15b9cbc5435abd3b3.
- Render dep-dc9mh26k1f9s73fctir0, live em 05/12/2026 01:29:44 UTC / 04/12/2026 22:29:44 BRT.
- Runtime confirmou Evolution 2.3.8 e Baileys 7.0.0-rc.9 nas quatro instâncias conectadas.
- Apenas flags novos CONTACT_INBOUND_DIAGNOSTICS e CONTACT_GUARDIAN_MONITOR, mesclados com a configuração existente. O conector de variáveis iniciou o deploy automaticamente; não foi disparado deploy duplicado.

## Verificação anterior

41 testes Node aprovados; fixtures novamente aprovadas dentro da imagem sem rede e com checkout somente leitura. Build Docker e leitura das versões aprovados. SQL de detecção, resolução, heartbeat e privilégios validado em PostgreSQL isolado. Build/validação CONTACT e dry-run Wrangler aprovados. CI: Evolution diagnostic image checks 47461171878 e Validate CONTACT 47461171871.

## Operação observada

- Quatro números conectados antes e depois: Cobranca 1, Cobranca 2, Patrocinado Jhon e raiane. Cobranca 3 já estava close antes e permaneceu assim; não houve tentativa de pareamento.
- Primeira mensagem privada real após a publicação observada às 22:29:59 BRT, persistida e vinculada. Até 22:33 foram nove mensagens privadas reais novas, todas vinculadas; três jobs de IA enviados. Não houve envios artificiais a clientes.
- Zero duplicidades de key.id por instância na janela consultada após a publicação. Zero persistence_error, original_check_error e diagnostic_capacity no diagnóstico até a conferência de 22:34.
- Os quatro sensores enviaram heartbeat; coletor gravou somente metadados no esquema privado.
- Teste sintético de ausência registrado apenas em contact_guardian, instância guardian-self-test: detectado como pending na execução automática de 22:30 e resolvido automaticamente às 22:33 após um evento sintético persisted. Não houve mensagem WhatsApp, fila ou IA nesse teste.
- Cron confirmado */3 * * * *, ativo, sem janela de horário. Execuções 22:30:00 e 22:33:00 com sucesso; duração aproximada de 39 e 42 ms. Às 22:30 ainda não havia heartbeat gravado da inicialização e o estado foi corretamente monitoring_unavailable. Às 22:33: sensores ausentes zero, recuperação desativada, estado ok.

## Erros e limites

Foram observadas falhas criptográficas session_missing, session_mismatch e invalid_prekey durante a retomada das conexões, incluindo grupos e mensagens privadas. Algumas ocorrências foram persistidas posteriormente. O deploy não muda criptografia, retries nem sessões. A atribuição dos erros restantes a mensagens antigas ou novas exige investigação; não declarar todas como clientes perdidos nem assumir que todas foram causadas pela publicação.

O monitor não recupera mensagens e não resolve a causa raiz da recepção. Ausência de evento em todos os sensores não é detectável nesta primeira versão. Correlações HMAC sem chave persistente mudam após reinício. Agendamento no banco continua mesmo com a Evolution indisponível e aponta falta de heartbeat, mas não remove as limitações do plano gratuito do Render. Visualização na tela Saúde do sistema permanece uma etapa separada; os registros desta entrega são de backend privado.

Nenhum critério de impacto comercial para rollback foi identificado nas verificações concluídas: conexões esperadas abertas, recepção/persistência/vínculo/IA observados, crons comerciais sem erro. O procedimento de rollback permanece em guardian-production-rollout.md. Sessões, configurações anteriores, filas, agentes e regras foram preservados. Recuperação automática permanece desativada e o sandbox de recuperação não integra a imagem de produção.

## Conferência de 22:36 BRT

A terceira execução automática ocorreu às 22:36:00, com sensores ausentes zero e recovery_enabled=false. O estado passou corretamente para attention: 30 correlações privadas permaneceram pendentes, todas associadas a decrypt_error. Distribuição observada: Patrocinado Jhon 16, Cobranca 2 nove, raiane quatro e Cobranca 1 uma. São sinais de protocolo/criptografia, não 30 clientes ou atendimentos perdidos confirmados. A origem temporal dos envelopes deve ser investigada antes de atribuir perda ou causalidade ao deploy.

O sinal sintético permanece resolvido. Nove mensagens privadas reais pós-publicação continuavam com nove vínculos; duplicidades zero. Nenhum erro de gravação de diagnóstico ou persistência comercial foi observado pela instrumentação. O estado de conectividade continuou igual à linha de base. Não houve evidência de regressão comercial que justificasse rollback na janela observada. Não foi executada recuperação, atualização de versão, reconexão manual ou alteração de regras.

