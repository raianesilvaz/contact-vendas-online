import { attendanceAi } from './attendance-ai.js';
import { billingDispatch } from './billing-dispatch.js';
import { postSaleDispatch } from './post-sale-dispatch.js';
import { agentTools } from './agent-tools.js';
import { openaiHealth } from './openai-health.js';
import { evolutionHealth } from './evolution-health.js';
import { contactAiHelp } from './contact-ai-help.js';
import attendanceMarkup from './attendance-preview.html';
import { attendancePreview } from './attendance-preview.js';
import { metaWebhook } from './meta-webhook.js';
import { runMetaCron } from './meta-ai.js';
import { keepRenderAwake } from './render-keepalive.js';

export default {
  async fetch(request, env, ctx) {
    const path = new URL(request.url).pathname;
    if (path === '/api/agents/billing/dispatch') return billingDispatch(request, env);
    if (path === '/api/agents/post-sale/dispatch') return postSaleDispatch(request, env);
    if (path === '/api/agents/attendance/reply') return attendanceAi(request, env);
    if (path === '/api/agents/tools/test') return agentTools(request, env);
    if (path === '/api/openai/health') return openaiHealth(request, env);
    if (path === '/api/evolution/health') return evolutionHealth(request, env);
    if (path === '/api/meta/webhook') return metaWebhook(request, env, fetch, ctx);
    if (path === '/api/contact-ai/help') return contactAiHelp(request, env);
    if (path === '/api/atendimentos-teste') {
      return attendancePreview(request, attendanceMarkup, {
        url: env.SUPABASE_URL,
        publishableKey: env.SUPABASE_PUBLISHABLE_KEY,
      });
    }
    return env.ASSETS.fetch(request);
  },
  // A cada minuto: IA do canal oficial responde o que ficou pendente e faz as retomadas configuradas no agente.
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(runMetaCron(env).catch(error => console.error('meta cron failed', String(error?.message || error).slice(0, 120))));
    // Mantém a Evolution do Render acordada no horário de cobrança.
    ctx.waitUntil(keepRenderAwake(controller.scheduledTime).catch(error => console.error('render keepalive failed', String(error?.name === 'AbortError' ? 'timeout' : error?.message || error).slice(0, 120))));
  },
};
