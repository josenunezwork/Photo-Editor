/** Bounded PSDv1 envelope proof for original embedded-source byte spans. */
export interface PhotoshopEmbeddedSourceProof { id: string; offset: number; length: number }
const MAX_LAYERS = 4096;
const MAX_BLOCKS = 16384;
const MAX_LINKED_RECORDS = 256;
const MAX_TEXT_UNITS = 1024;
const MAX_DESCRIPTOR_BYTES = 4096;

class Cursor {
  position: number;
  constructor(readonly bytes: Uint8Array, readonly end: number, start = 0) { this.position = start; }
  take(length: number): number {
    if (!Number.isSafeInteger(length) || length < 0 || length > this.end - this.position) throw new Error('Invalid PSD envelope.');
    const start = this.position; this.position += length; return start;
  }
  u8(): number { return this.bytes[this.take(1)]!; }
  u16(): number { const i = this.take(2); return this.bytes[i]! * 256 + this.bytes[i + 1]!; }
  u32(): number { const i = this.take(4); return new DataView(this.bytes.buffer, this.bytes.byteOffset + i, 4).getUint32(0); }
  u64(): number { if (this.u32() !== 0) throw new Error('Unsupported PSD length.'); return this.u32(); }
  ascii(length: number): string { const i = this.take(length); return String.fromCharCode(...this.bytes.subarray(i, i + length)); }
  sub(length: number): Cursor { const i = this.take(length); return new Cursor(this.bytes, i + length, i); }
  unicode(): string {
    const count = this.u32(); if (count > MAX_TEXT_UNITS) throw new Error('PSD string exceeds limit.');
    let text = ''; for (let i = 0; i < count; i++) text += String.fromCharCode(this.u16());
    return text.endsWith('\0') ? text.slice(0, -1) : text;
  }
  id(): string { const length = this.u32(); if (length > 128) throw new Error('PSD identifier exceeds limit.'); return this.ascii(length || 4); }
  done(): boolean { return this.position === this.end; }
}
function descriptor(cursor: Cursor): void {
  if (cursor.u32() !== 16 || cursor.unicode() !== '' || cursor.id() !== 'null' || cursor.u32() !== 1 || cursor.id() !== 'compInfo' || cursor.ascii(4) !== 'Objc') throw new Error('Unsupported source descriptor.');
  if (cursor.unicode() !== '') throw new Error('Unsupported source descriptor.');
  const nestedClass = cursor.id();
  if (!['null', 'compInfo'].includes(nestedClass) || cursor.u32() !== 2) throw new Error('Unsupported source descriptor.');
  const seen = new Set<string>();
  for (let i = 0; i < 2; i++) { const key = cursor.id(); if (!['compID', 'originalCompID'].includes(key) || seen.has(key) || cursor.ascii(4) !== 'long') throw new Error('Unsupported source descriptor.'); seen.add(key); cursor.u32(); }
}
function records(cursor: Cursor, key: string, proofs: Map<string, PhotoshopEmbeddedSourceProof | null>, count: { records: number; blocks: number }): void {
  while (!cursor.done()) {
    if (++count.records > MAX_LINKED_RECORDS) throw new Error('Too many PSD records.');
    const size = cursor.u64(); const body = cursor.sub(size); const padding = (4 - size % 4) % 4; cursor.take(padding);
    const type = body.ascii(4); const version = body.u32(); const id = body.ascii(body.u8());
    if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) throw new Error('Invalid linked source ID.');
    if (proofs.has(id)) { proofs.set(id, null); continue; }
    proofs.set(id, null);
    if (key === 'lnkE' || type !== 'liFD' || version < 2 || version > 7) continue;
    try {
      body.unicode(); body.take(8); const length = body.u64(); const flag = body.u8();
      if (flag === 1) { const start = body.position; descriptor(body); if (body.position - start > MAX_DESCRIPTOR_BYTES) continue; } else if (flag !== 0) continue;
      const offset = body.take(length);
      if (version >= 5) body.unicode();
      if (version >= 6) body.take(8);
      if (version >= 7) body.take(1);
      if (body.done()) proofs.set(id, { id, offset, length });
    } catch { /* This record is bounded but its payload is not proven. */ }
  }
}
function blocks(cursor: Cursor, proofs: Map<string, PhotoshopEmbeddedSourceProof | null>, count: { records: number; blocks: number }): void {
  while (!cursor.done()) {
    if (++count.blocks > MAX_BLOCKS) throw new Error('Too many PSD metadata blocks.');
    const signature = cursor.ascii(4); if (signature !== '8BIM' && signature !== '8B64') throw new Error('Unsupported PSD additional info.');
    const key = cursor.ascii(4); const length = signature === '8B64' ? cursor.u64() : cursor.u32();
    const data = cursor.sub(length); if (length % 2) cursor.take(1);
    if (key === 'Lr16' || key === 'Lr32') throw new Error('Unsupported nested layer info.');
    if (['lnk2', 'lnkD', 'lnk3', 'lnkE'].includes(key)) records(data, key, proofs, count);
  }
}
function layerInfo(cursor: Cursor, proofs: Map<string, PhotoshopEmbeddedSourceProof | null>, count: { records: number; blocks: number }): void {
  if (cursor.done()) return;
  let layers = cursor.u16(); if (layers & 0x8000) layers = 0x10000 - layers;
  if (layers > MAX_LAYERS) throw new Error('Too many PSD layers.');
  let channelBytes = 0;
  for (let i = 0; i < layers; i++) {
    cursor.take(16); const channels = cursor.u16(); if (channels > 64) throw new Error('Too many PSD channels.');
    for (let channel = 0; channel < channels; channel++) { cursor.take(2); channelBytes += cursor.u32(); if (!Number.isSafeInteger(channelBytes)) throw new Error('Invalid PSD channel lengths.'); }
    cursor.take(12); const extra = cursor.sub(cursor.u32());
    extra.take(extra.u32()); extra.take(extra.u32());
    const nameLength = extra.u8(); extra.take(nameLength); extra.take((4 - ((nameLength + 1) % 4)) % 4);
    blocks(extra, proofs, count);
  }
  cursor.take(channelBytes);
  if (cursor.end - cursor.position > 3) throw new Error('Invalid PSD layer-info length.');
  while (!cursor.done()) if (cursor.u8() !== 0) throw new Error('Invalid PSD layer-info padding.');
}

/** Returns only records whose framing, type, ID and payload bounds were proven. */
export function photoshopEmbeddedSourceProofs(bytes: Uint8Array): Map<string, PhotoshopEmbeddedSourceProof | null> {
  const cursor = new Cursor(bytes, bytes.length); const proofs = new Map<string, PhotoshopEmbeddedSourceProof | null>(); const count = { records: 0, blocks: 0 };
  if (cursor.ascii(4) !== '8BPS' || cursor.u16() !== 1) throw new Error('Unsupported PSD header.');
  cursor.take(6); cursor.u16(); cursor.u32(); cursor.u32();
  if (cursor.u16() !== 8 || cursor.u16() !== 3) throw new Error('Unsupported PSD source precision or color mode.');
  cursor.take(cursor.u32()); cursor.take(cursor.u32());
  const section = cursor.sub(cursor.u32()); if (section.done()) return proofs;
  const layerLength = section.u32(); const layer = section.sub(layerLength); layerInfo(layer, proofs, count); if (layerLength % 2) section.take(1);
  section.take(section.u32()); blocks(section, proofs, count);
  return proofs;
}
