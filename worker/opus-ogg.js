// Converte o áudio gravado no navegador (WebM com Opus, padrão do Chrome/Edge) para Ogg/Opus,
// o único formato que o WhatsApp oficial aceita como mensagem de voz. Não recodifica nada:
// só troca a "embalagem" (os pacotes Opus são os mesmos), então é rápido e sem perda.

const MASTERS = new Set([0x18538067, 0x1F43B675, 0x1654AE6B, 0xAE, 0xA0]); // Segment, Cluster, Tracks, TrackEntry, BlockGroup

function vint(buf, pos, keepMarker) {
  const first = buf[pos];
  if (first === undefined) throw Error('webm');
  let len = 1, mask = 0x80;
  while (len <= 8 && !(first & mask)) { mask >>= 1; len++; }
  if (len > 8 || pos + len > buf.length) throw Error('webm');
  let value = keepMarker ? first : first & (mask - 1);
  let allOnes = value === mask - 1;
  for (let i = 1; i < len; i++) { value = value * 256 + buf[pos + i]; if (buf[pos + i] !== 0xFF) allOnes = false; }
  return {value, len, unknown: !keepMarker && allOnes};
}

// Lê o WebM e devolve {head: OpusHead (bytes), packets: [Uint8Array]}.
export function readWebmOpus(bytes) {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const tracks = new Map(); // número da faixa -> {codec, priv}
  let current = null;
  const blocks = [];
  let pos = 0;
  while (pos < buf.length) {
    let id, size;
    try { id = vint(buf, pos, true); size = vint(buf, pos + id.len, false); } catch { break; } // fim truncado
    const start = pos + id.len + size.len;
    if (MASTERS.has(id.value)) {
      if (id.value === 0xAE) { current = {}; tracks.set(current, current); }
      pos = start; // entra no elemento (aceita tamanho desconhecido, comum em gravação ao vivo)
      continue;
    }
    if (size.unknown) throw Error('webm');
    const end = start + size.value;
    if (end > buf.length) break; // último bloco cortado: ignora
    const data = buf.subarray(start, end);
    if (id.value === 0x86 && current) current.codec = new TextDecoder().decode(data);
    else if (id.value === 0x63A2 && current) current.priv = data;
    else if (id.value === 0xD7 && current) current.number = data.reduce((n, b) => n * 256 + b, 0);
    else if (id.value === 0xA3 || id.value === 0xA1) blocks.push(data);
    pos = end;
  }
  const opus = [...tracks.values()].find(t => t.codec === 'A_OPUS');
  if (!opus || !opus.priv || opus.priv.length < 19 || new TextDecoder().decode(opus.priv.subarray(0, 8)) !== 'OpusHead') throw Error('webm');
  const packets = [];
  for (const block of blocks) {
    const track = vint(block, 0, false);
    if (opus.number !== undefined && track.value !== opus.number) continue;
    const flags = block[track.len + 2];
    if ((flags >> 1) & 3) throw Error('webm'); // lacing não é usado pelos navegadores
    const packet = block.subarray(track.len + 3);
    if (packet.length) packets.push(packet);
  }
  if (!packets.length) throw Error('webm');
  return {head: opus.priv, packets};
}

// Quantas amostras (a 48 kHz) um pacote Opus representa (RFC 6716, seção 3.1).
export function opusSamples(packet) {
  const toc = packet[0];
  const config = toc >> 3;
  const frame = config < 12 ? [480, 960, 1920, 2880][config % 4]
    : config < 16 ? [480, 960][config % 2] : [120, 240, 480, 960][config % 4];
  const code = toc & 3;
  const count = code === 0 ? 1 : code < 3 ? 2 : (packet[1] & 0x3F);
  return frame * count;
}

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let j = 0; j < 8; j++) r = r & 0x80000000 ? (r << 1) ^ 0x04C11DB7 : r << 1;
    t[i] = r >>> 0;
  }
  return t;
})();

function page(packets, granule, seq, serial, flags) {
  const lacing = [];
  for (const p of packets) {
    let n = p.length;
    while (n >= 255) { lacing.push(255); n -= 255; }
    lacing.push(n);
  }
  const bodyLen = packets.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(27 + lacing.length + bodyLen);
  const view = new DataView(out.buffer);
  out.set([0x4F, 0x67, 0x67, 0x53, 0, flags]);
  view.setUint32(6, granule % 0x100000000, true);
  view.setUint32(10, Math.floor(granule / 0x100000000), true);
  view.setUint32(14, serial, true);
  view.setUint32(18, seq, true);
  out[26] = lacing.length;
  out.set(lacing, 27);
  let at = 27 + lacing.length;
  for (const p of packets) { out.set(p, at); at += p.length; }
  let crc = 0;
  for (const b of out) crc = ((crc << 8) ^ CRC[((crc >>> 24) ^ b) & 0xFF]) >>> 0;
  view.setUint32(22, crc, true);
  return out;
}

function lacingSize(p) { return Math.floor(p.length / 255) + 1; }

export function writeOggOpus({head, packets}) {
  const serial = 0x43564F31; // fixo: arquivo de um só fluxo
  const vendor = new TextEncoder().encode('contact-vendas');
  const tags = new Uint8Array(8 + 4 + vendor.length + 4);
  tags.set(new TextEncoder().encode('OpusTags'));
  new DataView(tags.buffer).setUint32(8, vendor.length, true);
  tags.set(vendor, 12);
  const pages = [page([head], 0, 0, serial, 0x02), page([tags], 0, 1, serial, 0)];
  let seq = 2, granule = 0, group = [], segs = 0;
  for (let i = 0; i < packets.length; i++) {
    const p = packets[i];
    if (lacingSize(p) > 255) throw Error('webm');
    if (segs + lacingSize(p) > 255 || group.length >= 50) {
      pages.push(page(group, granule, seq++, serial, 0));
      group = []; segs = 0;
    }
    group.push(p); segs += lacingSize(p); granule += opusSamples(p);
  }
  pages.push(page(group, granule, seq, serial, 0x04));
  const total = pages.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of pages) { out.set(p, at); at += p.length; }
  return out;
}

// Canais declarados no cabeçalho Opus (1 = mono). A Meta exige mono para voz.
export const opusChannels = head => head[9];

export function webmToOgg(bytes) {
  const parsed = readWebmOpus(bytes);
  return {ogg: writeOggOpus(parsed), channels: opusChannels(parsed.head)};
}

// Lê o OpusHead de um arquivo Ogg (gravação do Firefox) para conferir os canais.
export function oggChannels(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length < 47 || b[0] !== 0x4F || b[1] !== 0x67 || b[2] !== 0x67 || b[3] !== 0x53) return 0;
  const start = 27 + b[26];
  if (new TextDecoder().decode(b.subarray(start, start + 8)) !== 'OpusHead') return 0;
  return b[start + 9];
}
