'use strict';
// Conversas por LID (@lid) que chegaram ao banco sem o telefone (key.remoteJidAlt).
// O Contact lê o telefone do atendimento direto de evolution."Message".key.remoteJidAlt, então basta
// completar essa chave nas mensagens já gravadas sempre que o WhatsApp nos disser qual é o número:
//  - no histórico (contatos com pnJid e a lista phoneNumberToLidMappings, que o Baileys rc.9 ignorava);
//  - no mapa LID→telefone que o próprio Baileys guarda (getPNForLID).
// Nada é enviado ao WhatsApp e nada é apagado: só acrescenta remoteJidAlt onde ele falta.
const LID = /^(\d{1,20})(:\d+)?@lid$/;
const PN = /^(\d{7,15})(:\d+)?@s\.whatsapp\.net$/;
const DAY = 24 * 60 * 60;

function lidJid(value) {
  const m = String(value || '').match(LID);
  return m ? `${m[1]}@lid` : null;
}
function pnJid(value) {
  const m = String(value || '').match(PN);
  return m ? `${m[1]}@s.whatsapp.net` : null;
}

// contacts: [{id, lid, phoneNumber}] as Baileys gives them in messaging-history.set.
function collectPairs(contacts = []) {
  const pairs = new Map();
  for (const c of Array.isArray(contacts) ? contacts : []) {
    const lid = lidJid(c?.lid) || lidJid(c?.id);
    const pn = pnJid(c?.phoneNumber) || pnJid(c?.id);
    if (lid && pn) pairs.set(lid, pn);
  }
  return pairs;
}

const MISSING_SQL = `select distinct m.key->>'remoteJid' as jid from evolution."Message" m
 where m."instanceId"=$1 and m.key->>'remoteJid' like '%@lid' and m."messageTimestamp">=$2
 and not exists (select 1 from evolution."Message" x where x."instanceId"=m."instanceId"
  and x.key->>'remoteJid'=m.key->>'remoteJid' and x.key->>'remoteJidAlt' is not null)
 limit 1000`;
const FILL_SQL = `update evolution."Message" m set key=m.key||jsonb_build_object('remoteJidAlt',p.value#>>'{}')
 from jsonb_each($2::jsonb) p
 where m."instanceId"=$1 and m.key->>'remoteJid'=p.key and m.key->>'remoteJidAlt' is null`;

class LidPhone {
  constructor({ instanceId, select, execute, resolve = async () => null, store = async () => {}, log = () => {}, now = Date.now, days = 30 } = {}) {
    if (!instanceId || typeof select !== 'function' || typeof execute !== 'function') throw Error('lid_phone_config');
    Object.assign(this, { instanceId, select, execute, resolve, store, log, now, days });
    this.lastScan = 0;
    this.live = new Set();
  }

  // A live message brought the phone of a LID: fix that conversation's older rows once per process.
  async applyLive(lid, pn) {
    const l = lidJid(lid), p = pnJid(pn);
    if (!l || !p || this.live.has(l)) return 0;
    this.live.add(l);
    if (this.live.size > 5000) this.live.delete(this.live.values().next().value);
    return this.apply(new Map([[l, p]]));
  }

  // Writes the phone into every stored message of each LID that still lacks it. Returns rows updated.
  async apply(pairs) {
    const clean = {};
    for (const [lid, pn] of pairs instanceof Map ? pairs : new Map(Object.entries(pairs || {}))) {
      const l = lidJid(lid), p = pnJid(pn);
      if (l && p) clean[l] = p;
    }
    const lids = Object.keys(clean);
    if (!lids.length) return 0;
    try { await this.store(lids.map(lid => ({ lid, pn: clean[lid] }))); } catch {}
    const updated = Number(await this.execute(FILL_SQL, this.instanceId, JSON.stringify(clean))) || 0;
    if (updated) this.log(`CONTACT lid phone filled ${updated} messages in ${lids.length} conversations`);
    return updated;
  }

  // Baileys emits 'lid-mapping.update' when WhatsApp tells it a LID's phone after the message was stored.
  async applyMappingUpdate(update) {
    const list = Array.isArray(update) ? update : update?.mappings || [update];
    const pairs = new Map();
    for (const u of list) {
      const l = lidJid(u?.lid), p = pnJid(u?.pn || u?.phoneNumber);
      if (l && p) pairs.set(l, p);
    }
    return this.apply(pairs);
  }

  // Looks up, in Baileys' own LID map, the conversations still shown without phone. At most once a minute.
  async scan({ force = false } = {}) {
    const now = this.now();
    if (!force && now - this.lastScan < 60000) return 0;
    this.lastScan = now;
    const rows = await this.select(MISSING_SQL, this.instanceId, Math.floor(now / 1000) - this.days * DAY);
    const pairs = new Map();
    for (const row of rows || []) {
      const lid = lidJid(row?.jid);
      if (!lid) continue;
      let pn = null;
      try { pn = pnJid(await this.resolve(lid)); } catch {}
      if (pn) pairs.set(lid, pn);
    }
    this.log(`CONTACT lid phone scan: ${(rows || []).length} without phone, ${pairs.size} found`);
    return this.apply(pairs);
  }
}

module.exports = { LidPhone, collectPairs, lidJid, pnJid, MISSING_SQL, FILL_SQL };
