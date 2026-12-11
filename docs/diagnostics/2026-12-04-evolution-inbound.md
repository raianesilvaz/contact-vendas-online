# Diagnóstico de recepção — 04/12/2026

## Estado e limites

Somente investigação e implementação isolada. Não implantar em main, não acionar deploy/restart, não alterar sessões, banco, filas, agentes ou prompts. A instrumentação fica desativada até CONTACT_INBOUND_DIAGNOSTICS=1. Alterar o container para carregar este código requer implantação e pode reiniciar todas as instâncias hospedadas no mesmo serviço: exige autorização específica.

## Versões e evidências

- Render: contact-evolution, deployment live dep-dc8j2putlv9c73d3kmj0, commit 5ab2a02a98633b885327bb685d4f9445e494dc51.
- Logs ativos reportam Evolution 2.3.8.
- Dockerfile implantado fixa evoapicloud/evolution-api:v2.3.8 por digest sha256:b2712c06caf333c7a7ade3bbbdd25f70c32abb74537ec75f786c24c99675deb3 e fonte 182c255ae351ff31043d7d6b872799b809338c42.
- package.json e package-lock.json dessa fonte fixam baileys 7.0.0-rc.9. A imagem copia node_modules da imagem base; não houve leitura direta de package.json do container em execução. Confirmar no evento runtime_versions após implantação autorizada, sem reconectar sessões.
- A versão 2.3.8 inclui um patch de ACK de status sobre rc.9; não é uma instalação pura do pacote npm. Não substituir dependências isoladamente.
- Sucesso: WhatsApp message key 3A862F4ACA39BA08C1B0, recebido 17:54:07 BRT, resposta 17:54:43, ciclo 8315e5b2-5b29-4c86-85d4-c5cd5a29f8c8. LID com remoteJidAlt em formato telefônico sem o nono dígito. Nenhuma evidência de exclusão por origem do anúncio.
- Falha informada às 18:46: a busca inicial pelo telefone não encontrou a mensagem. Na revisão posterior, uma saída às 21:45:16 BRT revelou o LID do cliente final 7499. A evidência detalhada e os limites da associação estão abaixo; a mensagem recebida continua ausente do banco.
- Cron 17:50–19:00 BRT: 837 execuções de sync e 837 de IA, sem falhas. Consulta a partir de 17:50: 30 mensagens privadas persistidas, todas vinculadas. Isso não mede mensagens que nunca chegaram ao banco.
- Nos logs consultados do dia: 16 erros de descriptografia privada, 14 IDs únicos, quatro LIDs. Dois IDs foram persistidos posteriormente (na instância raiane); doze IDs de dois outros LIDs não foram localizados por key.id. Não confundir erro transitório recuperado com perda definitiva, nem assumir que esses LIDs pertencem ao patrocinado investigado.

## Caminhos identificados no código

1. Baileys rc.9: CB:message/CB:notification, processamento criptográfico, events messages.upsert.
2. Em messages-recv.js, certos CIPHERTEXT com MISSING_KEYS_ERROR_TEXT/NO_MESSAGE_FOUND_ERROR_TEXT recebem ACK e retornam antes da emissão normal. Outros erros tentam sendRetryRequest; PreKey pode provocar upload de chaves conforme a biblioteca. Não modificar esses comportamentos nesta etapa.
3. Evolution messages.upsert: messageStubParameters com No session record, Bad MAC, Invalid PreKey ID, Message absent from node e similares são descartados antes da persistência.
4. Depois vêm filtros notify/append, edição, mensagem vazia, grupos e duplicidade por instância + key.id; persistência Prisma; webhooks/chatbots.
5. A Contact lê evolution.Message por cron; um evento ausente dessa tabela não pode ser reparado apenas alterando a fila.

## Problemas conhecidos (não são prova da causa do caso 1)

- https://github.com/WhiskeySockets/Baileys/issues/1723 — anúncio aparece no aparelho principal sem evento normal no dispositivo vinculado.
- https://github.com/WhiskeySockets/Baileys/issues/2408 — relato em rc.9 de privacy_token sem message/upsert; há relatos de persistência também em rc10. Atualizar não é uma garantia.
- https://github.com/WhiskeySockets/Baileys/releases/tag/v7.0.0-rc10 — changelog documenta recuperação de Meta Ads pelo aparelho principal, mapeamento LID/PN e correções de sessões.
- https://github.com/WhiskeySockets/Baileys/security/advisories/GHSA-qvv5-jq5g-4cgg — validar segurança/autenticidade antes de alterar a recuperação de envelopes PDO. Não decodificar e injetar payloads manualmente como atalho.

## Instrumentação preparada

Arquivos contact-inbound-diagnostics.cjs e patch-inbound-diagnostics.py, aplicados depois do patch existente. Observadores não iniciam socket, não reenviam mensagens e não mexem no estado Signal.

Estágios: transport_received, privacy_bootstrap, upsert_received, handler_entered, decrypt_error, filtered, duplicate, persisted, persistence_error, persistence_disabled e history_received. Heartbeat a cada 30s; alerta após 60s de lacuna; TTL de 15min e teto de 5.000 correlações por mapa/processo. Os limites são diagnósticos, não intervalos de atendimento.

Somente instância, horários, códigos classificados e HMAC de ID/JID entram no novo log. Sem texto, nome, CPF, mídia, URL de anúncio, token, credencial, stack ou material criptográfico. Chave HMAC opcional de pelo menos 32 caracteres em secret de ambiente; sem chave fornecida, usa chave aleatória por processo. Esta última não permite correlação histórica após reinício. Definir rotação/retenção antes de tornar permanente.

Um alerta bootstrap_without_message é um sinal de investigação: privacy_token isolado não prova que existe uma mensagem perdida. history_received indica chegada do lote, não importação confirmada. Persistência só é marcada após retorno bem-sucedido do Prisma. Diagnósticos falham sem interromper o fluxo original.

## Recuperação e reconciliação

| Mecanismo | Disponibilidade | Limite/condição |
| --- | --- | --- |
| Retry criptográfico da biblioteca | Já existe, maxMsgRetryCount=4 na Evolution | Não apagar sessões nem aumentar retries às cegas |
| requestPlaceholderResend(key) | Existe em rc.9, pede ao aparelho principal | Requer ID/key original; resposta não é garantida; não usar texto especial enviado a clientes |
| fetchMessageHistory | Existe e é usado pela extensão Contact | Requer âncora conhecida e timestamp em milissegundos; entrega depende do telefone |
| FULL_HISTORY_SYNC_ON_DEMAND | Extensão Contact existente | Estado requesting/waiting não significa que dados chegaram |
| Comparação Message × message_links | Consulta somente leitura | Detecta falha depois da persistência; não detecta mensagem ausente de ambas |
| Comparação do telefone × Evolution | Teste controlado necessário | Sem acesso ao histórico do telefone não é possível afirmar igualdade completa |

Não executar restoreHistory na produção nesta etapa: embora não desconecte, ele pode importar mensagens, criar atendimentos e acionar a IA. Não executar sendRetryRequest/requestPlaceholderResend contra clientes reais sem identificação do caso e controle do impacto. Uma mensagem recuperada naturalmente pode ser atendida pela IA atual; não alterar seu fluxo para testar.

## Plano de testes reais (pendente de dados e ambiente)

Usar remetente próprio e links dos anúncios fornecidos pela usuária. Separar Facebook, Instagram e contato WhatsApp direto; testar primeira mensagem de contato novo e mensagem seguinte. Registrar horário BRT/UTC e marcador fictício no relatório privado do teste, sem registrá-lo na telemetria. Confirmar no celular receptor, evento de transporte/bootstrap, upsert/descriptografia, gravação e vínculo na fila; medir as latências e confirmar ausência de duplicação. Não enviar a clientes reais nem gerar gastos em anúncios.

Os testes locais simulam eventos e erros; não validam entrega real do WhatsApp nem afirmam que a origem Facebook/Instagram foi reproduzida. O teste real depende de instrumentação ativa, que requer implantação autorizada, ou de ambiente de homologação separado já conectado.

## Proposta permanente para Saúde do sistema

- Painel por instância: conectividade separada da saúde do recebimento; versão observada do processo; último heartbeat, transporte, upsert e gravação; recebidas/gravadas/duplicadas/descartadas; erros recuperados versus pendentes.
- Linha do tempo por ID HMAC: transporte → descriptografia → filtro → persistência → vínculo. Origem Facebook/Instagram só quando houver metadado confiável ou identificação do teste; caso contrário, desconhecida.
- Avisos: bootstrap sem mensagem após 60s; descriptografia privada pendente após 60s; falta de heartbeat após 90s. Erro de gravação: crítico imediato. Falta de tráfego isolada não é prova de queda.
- Estado 'monitoramento indisponível' se o coletor parar, nunca mostrar tudo saudável por ausência de eventos.
- Propor coletor autenticado no servidor com autorização administrativa, eventos idempotentes, retenção inicial de 7 dias para metadados e agregados de 30 dias, expurgo e auditoria. Não permitir acesso público aos logs ou chave HMAC no navegador.
- Implementação futura de armazenamento/coletor/UI é uma etapa própria; nenhum objeto de banco foi criado agora. Recuperação, reconexão e atualização não serão ações automáticas do monitor.

## Validação concluída nesta etapa

- Patch aplicado sobre a revisão exata da Evolution, depois da extensão de histórico existente; âncoras verificadas sem correspondências ambíguas.
- Arquivo TypeScript resultante passou pela transformação sintática do esbuild. Isso não substitui build Docker nem verificação completa dos tipos e dependências da imagem.
- 21 testes locais aprovados: 14 de diagnóstico (incluindo três origens simuladas) e sete de regressão do histórico. São cenários sintéticos; não houve envio, reenvio ou recuperação contra contas reais.
- Build Docker completo aprovado no CI isolado do PR #109 (workflow Evolution diagnostic image checks, execução 47436959206). Não houve publicação de imagem nem execução da aplicação. A etapa adicional de leitura de versões usa container sem rede e entrypoint node, sem conexão com o WhatsApp.
- Os logs novos são minimizados. O serviço upstream ainda contém logs legados verbose de payload; a instrumentação não habilita nível trace/debug e não equivale a uma auditoria completa desses logs legados.

## Complemento da etapa 2 — evidências posteriores

Janela dos avisos consultados: 04/12/2026 00:00 até 22:05 BRT. Nenhuma recuperação ou alteração em produção foi executada.

### Cliente final 7499

- Instância Patrocinado Jhon, b0f8f168-257a-44eb-9869-e89d9b805475.
- LID 181295636320392@lid, associado ao telefone sem nono dígito pela mensagem de saída de 21:45:16 BRT. Uma saída não comprova recuperação nem cria atendimento por si só.
- Às 18:49:02 BRT a Evolution recebeu messages.update, status 4, para a chave AC70DBE0FA3B6A163DA85EC628483E72, fromMe=false, nesse LID.
- Em seguida registrou `Original message not found for update. Skipping.`. Busca exata por key.id em evolution.Message não encontrou o registro.
- Isso comprova referência de protocolo a uma mensagem recebida desse cliente sem original persistido. Sem a chave exibida no telefone não é possível garantir que corresponda exatamente à mensagem relatada às 18:46. Não há payload original para atribuir um erro criptográfico específico.
- Âncora disponível para histórico: saída 2A246BE14B1D446ED1B9 às 21:45:16 BRT. requestPlaceholderResend pode usar a chave recebida acima; fetchMessageHistory pode consultar o histórico anterior à âncora. Ambos dependem da resposta do aparelho e não garantem recuperação.
- Não chamar esses mecanismos nesta etapa: uma recuperação pode persistir a mensagem e acionar o atendimento/IA existentes. Preparar operação administrativa direcionada, idempotente, com limite de uma solicitação e auditoria, para autorização separada. Não enviar comandos especiais como texto ao cliente, apagar sessões ou refazer pareamento.

### Outros sinais de possível perda

A busca completa pelo aviso encontrou 63 linhas. Excluindo saídas e grupos, há 50 IDs privados em sete LIDs. Um ID foi localizado posteriormente no banco; 49 permanecem ausentes em seis LIDs. Isso não equivale a 49 clientes ou atendimentos perdidos.

| Grupo | IDs ausentes | Observação |
| --- | ---: | --- |
| LID 178421732798620 | 25 | Lote às 11:58 BRT; outras mensagens existem na instância raiane, diferente do patrocinado |
| LID 101872362881177 | 20 | Lote às 18:01 BRT; sem outras mensagens localizadas pelo LID |
| Cliente final 7499 | 1 | Referência recebida às 18:49; original ausente |
| Telefone final 4169 | 1 | Referência recebida às 18:49; outra mensagem existe no patrocinado |
| Telefone final 9416 | 1 | Referência às 21:45; existem outras mensagens no patrocinado |
| Telefone final 1350 | 1 | Referência às 21:45; outra mensagem existe no patrocinado |

Lotes podem envolver histórico, mensagens expiradas ou sincronização anterior: conferir com o aparelho antes de classificar perda de atendimento. O sétimo LID, telefone final 6095, teve seu ID localizado posteriormente, mostrando que o aviso isolado pode ser transitório. Não somar estes 49 aos 12 IDs de erros criptográficos sem deduplicação e identificação de instância.

### Ajuste do plano de instrumentação

Além dos estágios já implementados no PR, incluir na próxima revisão observação passiva de messages.update e correlação dos avisos de original ausente. Um update é evidência de status, não comprovação de conteúdo recebido/descriptografado. Comparar o ID com a persistência após janela de tolerância e separar recuperados de pendentes. A observação passiva de messages.update foi implementada e testada na etapa isolada seguinte; a reconciliação automática com o banco permanece proposta.

### Verificação da imagem e testes

A execução CI 47437427110 concluiu o build e a leitura dos pacotes na imagem sem rede, sem iniciar a aplicação: Evolution 2.3.8 e Baileys 7.0.0-rc.9. A evidência confirma os pacotes da imagem fixada, sem executar comandos no container de produção. Os 21 testes e a validação CONTACT passaram. O PR #109 permanece rascunho, sem merge, publicação, restart ou mudança de configuração.

## Etapa 3 — testes isolados e base do Guardião

Autorização: testes isolados do PR #109; preservar versões e não publicar/reiniciar/desconectar produção.

- Instrumentação: 17 testes de recepção, erros de descriptografia classificados, descarte, duplicidade, persistência com sucesso/falha, privacidade, limite de memória, limpeza de listeners e updates de status. O update não cria alarme de conteúdo recebido nem declara persistência.
- Recuperação: novo contact-guardian-sandbox.cjs, deliberadamente fora do Dockerfile e sem conexão com a Evolution. Aceita exclusivamente adaptadores de fixtures criados pelo próprio módulo; recusa socket/adaptador arbitrário. Prepara contratos de placeholder e histórico com âncora em milissegundos. Nenhuma chamada real ao WhatsApp.
- Quarentena: recuperação apenas em memória, aiEligible=false, sem dependências de banco, message_links, webhook, fila ou IA. Idempotência por instância/JID/ID; tentativas concorrentes compartilham uma solicitação; capacidade limitada; rejeição de grupos e saídas. Não existe ação de liberar para atendimento. Não é um bloqueio de IA de produção: ele garante isolamento dos testes deste módulo.
- Guardião: verificação dirigida por tick e relógio injetado, intervalo 180.000 ms, sem sobreposição, falha do coletor reportada como monitoring_unavailable. Não instala cron nem timer, não solicita recuperação automaticamente e não consulta produção. O probe atual é simulado.
- Validação local: 35 testes aprovados (17 instrumentação, 11 recuperação/Guardião, 7 regressão de histórico). Testes não substituem a descriptografia real do Baileys: os erros são simulados. Facebook/Instagram/WhatsApp também usam fixtures, sem anúncios reais.

### Limitações e próximos passos

1. Implementar coletor/armazenamento de metadados e probe real com privilégio somente leitura, cursor por instância, deduplicação e comparação de original ausente versus persistência tardia. O mapa atual de diagnóstico é volátil; reinício perde correlações pendentes.
2. Executar o mesmo conjunto em ambiente sem rede e validar o build da imagem fixa no CI do PR; nenhum segredo de produção é necessário.
3. Para recuperação real sem IA, usar uma Evolution de homologação e banco isolado sem cron/consumidor/webhook/credenciais de IA da Contact. Observar apenas o evento no socket real de produção não impediria o handler original de gravar e acionar atendimento: não conectar este sandbox à produção como atalho.
4. Definir porta de entrada administrativa autenticada, política de TTL da quarentena persistente e autorização explícita de liberação. Não modificar os fluxos de atendimento nesta etapa.
5. Agendador de três minutos fica para implantação autorizada: lock distribuído com lease, cursor persistente, timeout e heartbeat. O tick local valida intervalo e não sobreposição em um processo; não garante exclusão entre réplicas.
6. Integrar Saúde do sistema com estados pendente/recuperado/indisponível e trilha de evidências. Só então validar Facebook, Instagram e WhatsApp em linha de homologação.

Nenhuma mensagem do cliente final 7499 foi recuperada ou enviada à IA nesta etapa. Nenhuma versão, sessão, regra de negócio ou configuração de produção foi alterada.

## 10/12/2026 — lead de anúncio sem conteúdo (número Isabella, VPS)

Lead de anúncio às 21:09:59 BRT: o Guardião registrou transport_received + privacy_bootstrap, nenhum upsert e, 60 s depois, unpersisted_gap e bootstrap_without_message. Causa: no Baileys 7.0.0-rc.9 uma mensagem 1:1 que chega ao aparelho vinculado com `<unavailable>` e sem `<enc>` vira stub "Message absent from node" e recebe só ack, antes de messages.upsert. O rc10+ pede o conteúdo ao celular principal (placeholder resend). `contact-unavailable-resend.cjs` (patch-unavailable-resend.py) faz esse pedido sobre a rc.9: só conversas 1:1 de clientes, uma vez por ID, até 30/min, ignora tipos que o próprio WhatsApp exclui e mensagens com mais de 14 dias. Nada é enviado ao cliente. Desligar com CONTACT_AD_PLACEHOLDER=0. Com o Guardião ligado, o pedido aparece como estágio placeholder_requested (e placeholder_skipped com o tipo, quando o WhatsApp marca a mensagem como não reenviável); se o celular não responder, o unpersisted_gap mostra last_stage=placeholder_requested.
