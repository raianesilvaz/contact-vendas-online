# Guardião — publicação em modo de monitoramento

## Escopo autorizado

Instrumentação e monitoramento a cada três minutos, 24h/dia. Recuperação automática não existe no módulo publicado; o sandbox continua fora do Dockerfile. Não alterar filas, agentes, prompts, regras nem versões (Evolution 2.3.8 / Baileys 7.0.0-rc.9).

## Estado anterior e impacto

- Render contact-evolution, srv-dc866l8m7kps73d8gjv0, auto deploy desligado, uma instância free.
- Versão anterior: dep-dc8j2putlv9c73d3kmj0, commit 5ab2a02a98633b885327bb685d4f9445e494dc51.
- Conectados antes: Cobranca 1, Cobranca 2, Patrocinado Jhon e raiane. Cobranca 3 já estava close.
- Sem duplicidades de key.id por instância nos 30 minutos anteriores à preparação.
- Render substitui o processo durante o deploy. A conexão WhatsApp pode sofrer uma breve reconexão; as credenciais permanecem na base existente. Não apagar auth/session nem solicitar QR.

## Implementação

- Coletor assíncrono, fila limitada a 2.000 metadados e lotes de 200 a cada 30 segundos; banco indisponível não bloqueia o handler comercial. IDs de evento estáveis deduplicam repetição do lote.
- Updates de status consultam somente existência da mensagem, sem conteúdo, com teto de dez consultas simultâneas por instância. Falha na consulta é diagnóstico, não prova de ausência.
- Esquema privado contact_guardian, RLS, sem acesso anon/authenticated. Papel contact_evolution recebe somente INSERT em events; não pode consultar os diagnósticos nem executar o monitor.
- pg_cron contact-guardian-monitor executa */3 * * * *, sem dependência do processo Render. A função só lê a Evolution e só grava no esquema de diagnóstico. Lock transacional evita execução concorrente; timeout de 10s.
- Sensor ausente é monitoring_unavailable. Pendência de conteúdo é um sinal de investigação, não confirmação de cliente perdido. A função não classifica ausência de tráfego como falha.
- Retenção: eventos e pendências 7 dias, execuções 30 dias. Correlações HMAC usam chave por processo na ausência de chave configurada; não há continuidade garantida entre reinícios.

## Ordem de publicação

1. CI completo e build da imagem fixa; testar SQL, permissões e cenários de ausência/resolução em PostgreSQL isolado.
2. Confirmar diff do PR, mergeabilidade e que contact-history.cjs/patch-source.py não mudaram.
3. Aplicar migração aditiva privada; não alterar tabelas comerciais.
4. Ativar CONTACT_INBOUND_DIAGNOSTICS=1 e CONTACT_GUARDIAN_MONITOR=1, mesclando variáveis existentes, sem substituir secrets.
5. Integrar PR #109 e disparar um deploy manual do main aprovado. Acompanhar deploy até live.
6. Conferir quatro reconexões esperadas, versões, heartbeat, gravação real, vínculos/IA, duplicidades e duas execuções agendadas separadas por três minutos.

## Rollback

Se o monitor causar impacto comercial, desligar os dois flags e suspender apenas contact-guardian-monitor. Reutilizar no Render o artefato anterior dep-dc8j2putlv9c73d3kmj0; manter auto-deploy off. Se rollback de artefato não estiver disponível, restaurar os arquivos services/evolution do commit anterior e fazer deploy manual. Não reverter migrações de atendimento, não apagar mensagens e não tocar nas sessões. As tabelas privadas de diagnóstico são aditivas e compatíveis com a imagem antiga, podendo ficar para auditoria.

Comando SQL de desativação exclusivamente do monitor:

```sql
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname='contact-guardian-monitor';
```

Falha em build/CI deve interromper a publicação; não expor produção para testar build. Um número previamente desconectado não é regressão de deploy. Não prometer recuperação de mensagens antigas sem evento de transporte/original; mensagem nunca observada por nenhum sensor não pode ser descoberta por esta primeira versão.
