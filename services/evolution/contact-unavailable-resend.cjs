'use strict';
// Leads de anúncio (click-to-WhatsApp) às vezes chegam ao aparelho conectado por QR como
// <message><unavailable/></message>, sem o conteúdo criptografado. O Baileys 7.0.0-rc.9 só confirma
// o recebimento (ack) e descarta: a conversa aparece no celular e nunca chega ao banco.
// O Baileys rc10+ pede o conteúdo ao celular principal (placeholder resend). Este módulo faz o mesmo
// sobre a rc.9, sem mexer em sessões nem enviar nada ao cliente: o pedido vai só ao próprio celular,
// e a resposta entra pelo messages.upsert normal da Evolution.
const EXCLUDED = new Set(['bot_unavailable_fanout', 'hosted_unavailable_fanout', 'view_once_unavailable_fanout', 'view_once']);
const DIRECT = /^\d+(:\d+)?@(lid|s\.whatsapp\.net)$/;
const MAX_AGE_SECONDS = 14 * 24 * 60 * 60;

class UnavailableResend {
  constructor({ request, record = () => {}, now = Date.now, enabled = true, maxPerMinute = 30, maxSeen = 2000 } = {}) {
    if (typeof request !== 'function') throw Error('request_required');
    Object.assign(this, { request, record, now, enabled, maxPerMinute, maxSeen });
    this.seen = new Map();
    this.window = [];
  }

  // Returns the key it asked the phone for, or undefined when the stanza is not a missing direct message.
  handle(node) {
    try {
      if (!this.enabled || node?.tag !== 'message') return;
      const a = node.attrs || {};
      const children = Array.isArray(node.content) ? node.content : [];
      if (children.some(c => c?.tag === 'enc' || c?.tag === 'plaintext')) return;
      const unavailable = children.find(c => c?.tag === 'unavailable');
      if (!unavailable) return;
      const type = String(unavailable.attrs?.type || '');
      // Only 1:1 messages from customers: no groups, status, newsletters or our own other devices.
      if (a.recipient || a.participant || !DIRECT.test(a.from || '')) return;
      const id = a.id;
      if (typeof id !== 'string' || !id || id.length > 200 || this.seen.has(id)) return;
      const outcome = /^[a-z_]{1,40}$/.test(type) ? type : 'unavailable';
      const key = { remoteJid: a.from.replace(/:\d+@/, '@'), fromMe: false, id };
      if (EXCLUDED.has(type)) {
        // Types WhatsApp Web does not resend: keep the type visible in the Guardian to learn from new cases.
        this.seen.set(id, this.now());
        while (this.seen.size > this.maxSeen) this.seen.delete(this.seen.keys().next().value);
        this.record('placeholder_skipped', key, { outcome });
        return;
      }
      const sentAt = Number(a.t);
      if (Number.isFinite(sentAt) && sentAt > 0 && this.now() / 1000 - sentAt > MAX_AGE_SECONDS) return;
      const now = this.now();
      this.window = this.window.filter(t => now - t < 60000);
      if (this.window.length >= this.maxPerMinute) return;
      this.window.push(now);
      this.seen.set(id, now);
      while (this.seen.size > this.maxSeen) this.seen.delete(this.seen.keys().next().value);
      Promise.resolve()
        .then(() => this.request({ ...key }))
        .then(() => this.record('placeholder_requested', key, { outcome }))
        .catch(() => this.record('placeholder_requested', key, { outcome: 'request_failed' }));
      return key;
    } catch {
      return; // Never interrupt the socket's own message handling.
    }
  }

  bind(socket) {
    if (!this.enabled || typeof socket?.requestPlaceholderResend !== 'function' || !socket.ws?.on) return;
    const raw = node => this.handle(node);
    socket.ws.on('CB:message', raw);
    const connection = update => {
      if (update?.connection !== 'close') return;
      socket.ws.off?.('CB:message', raw);
      socket.ev?.off?.('connection.update', connection);
    };
    socket.ev?.on?.('connection.update', connection);
    return raw;
  }
}

function bindUnavailableResend(socket, { record, enabled = process.env.CONTACT_AD_PLACEHOLDER !== '0' } = {}) {
  if (typeof socket?.requestPlaceholderResend !== 'function') return;
  const resend = new UnavailableResend({ enabled, record, request: key => socket.requestPlaceholderResend(key) });
  resend.bind(socket);
  return resend;
}

module.exports = { UnavailableResend, bindUnavailableResend };
