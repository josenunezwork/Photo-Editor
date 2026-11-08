import { describe, expect, it } from 'vitest';
import { readPsd, writePsdUint8Array } from 'ag-psd';
import { photoshopEmbeddedSourceProofs } from './photoshopEmbeddedSourceEnvelope';

const id = '20953ddb-9391-11ec-b4f1-c15674f50bc4';
function fixture() { return new Uint8Array(writePsdUint8Array({ width: 1, height: 1, linkedFiles: [{ id, name: 'source.psb', data: new Uint8Array([9, 8, 7]) }] }, { noBackground: true })); }
describe('PSD embedded source envelope', () => {
  it('proves the embedded record and exact payload span', () => {
    const bytes = fixture(); const proof = photoshopEmbeddedSourceProofs(bytes).get(id);
    expect(proof).toBeTruthy();
    expect([...bytes.subarray(proof!.offset, proof!.offset + proof!.length)]).toEqual([9, 8, 7]);
  });
  it('treats actual external records as ineligible and inert signatures as data', () => {
    const external = fixture();
    const typeOffset = Buffer.from(external).indexOf('liFD');
    expect(typeOffset).toBeGreaterThan(0);
    external[typeOffset + 3] = 'E'.charCodeAt(0);
    expect(photoshopEmbeddedSourceProofs(external).get(id)).toBeNull();
    external[typeOffset + 3] = 'A'.charCodeAt(0);
    expect(photoshopEmbeddedSourceProofs(external).get(id)).toBeNull();
    const bytes = new Uint8Array(writePsdUint8Array({ width: 1, height: 1, linkedFiles: [{ id, name: 'liFE 8BIM.psb', data: new TextEncoder().encode('liFE lnk2 8BIM Objc') }] }, { noBackground: true }));
    expect(photoshopEmbeddedSourceProofs(bytes).get(id)?.length).toBe(19);
  });
  it('rejects an embedded record carried in an external block', () => {
    const bytes = fixture();
    const key = Buffer.from(bytes).indexOf('lnk2');
    expect(key).toBeGreaterThan(0);
    bytes[key + 3] = 'E'.charCodeAt(0);
    expect(photoshopEmbeddedSourceProofs(bytes).get(id)).toBeNull();
  });
  it('refuses padding overrun, unsupported flags, and duplicate IDs', () => {
    const bytes = fixture(); const proof = photoshopEmbeddedSourceProofs(bytes).get(id)!;
    const padding = bytes.slice(); new DataView(padding.buffer).setUint32(proof.offset - 5, 4, false);
    expect(photoshopEmbeddedSourceProofs(padding).get(id)).toBeNull();
    const flag = bytes.slice(); flag[proof.offset - 1] = 2;
    expect(photoshopEmbeddedSourceProofs(flag).get(id)).toBeNull();
    const duplicated = new Uint8Array(writePsdUint8Array({ width: 1, height: 1, linkedFiles: [{ id, name: 'a', data: new Uint8Array([1]) }, { id, name: 'b', data: new Uint8Array([2]) }] }, { noBackground: true }));
    expect(photoshopEmbeddedSourceProofs(duplicated).get(id)).toBeNull();
  });
  it('rejects oversized or truncated envelope lengths without resynchronizing', () => {
    const bytes = fixture();
    const invalid = bytes.slice(); new DataView(invalid.buffer).setUint32(26, 0xffffffff, false);
    expect(() => photoshopEmbeddedSourceProofs(invalid)).toThrow();
    expect(() => photoshopEmbeddedSourceProofs(bytes.subarray(0, 30))).toThrow();
  });
  it.each([5, 6, 7])('refuses a truncated version %i suffix', (version) => {
    const record = { id, name: 'a', data: new Uint8Array([1, 2]), childDocumentID: 'child', ...(version >= 6 ? { assetModTime: 1 } : {}), ...(version >= 7 ? { assetLockedState: 1 } : {}) };
    const bytes = new Uint8Array(writePsdUint8Array({ width: 1, height: 1, linkedFiles: [record] }, { noBackground: true }));
    const body = Buffer.from(bytes).indexOf('liFD');
    const view = new DataView(bytes.buffer); const length = view.getUint32(body - 4);
    view.setUint32(body - 4, length - 1);
    let proof: ReturnType<typeof photoshopEmbeddedSourceProofs> | undefined;
    try { proof = photoshopEmbeddedSourceProofs(bytes); } catch { /* The damaged parent may also be refused. */ }
    expect(proof?.get(id) ?? null).toBeNull();
  });
  it('enforces the filename string bound', () => {
    const source = (length: number) => new Uint8Array(writePsdUint8Array({ width: 1, height: 1, linkedFiles: [{ id, name: 'x'.repeat(length), data: new Uint8Array([1]) }] }, { noBackground: true }));
    expect(photoshopEmbeddedSourceProofs(source(1023)).get(id)).toBeTruthy();
    expect(photoshopEmbeddedSourceProofs(source(1024)).get(id)).toBeNull();
  });
  it('proves the bounded file-open compInfo descriptor', () => {
    const bytes = new Uint8Array(writePsdUint8Array({ width: 1, height: 1, linkedFiles: [{ id, name: 'a', data: new Uint8Array([1, 2]), descriptor: { compInfo: { compID: -1, originalCompID: -1 } } }] }, { noBackground: true }));
    expect(photoshopEmbeddedSourceProofs(bytes).get(id)?.length).toBe(2);
    const key = Buffer.from(bytes).indexOf('originalCompID');
    expect(key).toBeGreaterThan(0);
    bytes[key] = 'x'.charCodeAt(0);
    expect(photoshopEmbeddedSourceProofs(bytes).get(id)).toBeNull();
  });
  it('does not certify a data length extending past the record', () => {
    const bytes = fixture(); const before = photoshopEmbeddedSourceProofs(bytes).get(id)!;
    new DataView(bytes.buffer).setUint32(before.offset - 5, 10, false);
    const parsed = readPsd(bytes, { strict: true, skipLayerImageData: true, skipCompositeImageData: true, skipThumbnail: true });
    expect(parsed.linkedFiles?.[0]?.data?.length).toBe(10);
    expect(photoshopEmbeddedSourceProofs(bytes).get(id)).toBeNull();
  });
});

describe('PSD source block scope and bounds', () => {
  const be16 = (value: number) => new Uint8Array([value >>> 8, value & 255]);
  const be32 = (value: number) => new Uint8Array([value >>> 24, value >>> 16 & 255, value >>> 8 & 255, value & 255]);
  const join = (...parts: Uint8Array[]) => { const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0)); let at = 0; for (const part of parts) { bytes.set(part, at); at += part.length; } return bytes; };
  const text = (value: string) => new TextEncoder().encode(value);
  function sourcePayload(): Uint8Array {
    const bytes = fixture(); const offset = Buffer.from(bytes).indexOf('lnk2');
    const length = new DataView(bytes.buffer).getUint32(offset + 4);
    return bytes.slice(offset + 8, offset + 8 + length);
  }
  function block(payload: Uint8Array, large = false): Uint8Array {
    return join(text(large ? '8B64lnk2' : '8BIMlnk2'), ...(large ? [be32(0)] : []), be32(payload.length), payload, new Uint8Array(payload.length % 2));
  }
  function framed(layerBlocks: Uint8Array, globalBlocks: Uint8Array): Uint8Array {
    const header = join(text('8BPS'), be16(1), new Uint8Array(6), be16(3), be32(1), be32(1), be16(8), be16(3));
    const extra = join(be32(0), be32(0), new Uint8Array(4), layerBlocks);
    const layer = join(new Uint8Array(16), be16(0), text('8BIMnorm'), new Uint8Array(4), be32(extra.length), extra);
    const layerInfo = join(be16(1), layer);
    const section = join(be32(layerInfo.length), layerInfo, new Uint8Array(layerInfo.length % 2), be32(0), globalBlocks);
    return join(header, be32(0), be32(0), be32(section.length), section);
  }
  it('indexes layer-local and 8B64 blocks without searching payloads', () => {
    const bytes = framed(block(sourcePayload(), true), new Uint8Array());
    expect(photoshopEmbeddedSourceProofs(bytes).get(id)?.length).toBe(3);
  });
  it('poisons duplicated IDs across layer and global blocks', () => {
    const source = block(sourcePayload());
    expect(photoshopEmbeddedSourceProofs(framed(source, source)).get(id)).toBeNull();
  });
  it('enforces the metadata block counter', () => {
    const empty = join(text('8BIMzzzz'), be32(0));
    const within = join(...Array.from({ length: 16384 }, () => empty));
    expect(photoshopEmbeddedSourceProofs(framed(new Uint8Array(), within)).size).toBe(0);
    expect(() => photoshopEmbeddedSourceProofs(framed(new Uint8Array(), join(within, empty)))).toThrow(/too many/i);
  });
  it('refuses the linked-record counter beyond its cap', () => {
    const payload = sourcePayload();
    const within = join(...Array.from({ length: 256 }, () => payload));
    expect(photoshopEmbeddedSourceProofs(framed(new Uint8Array(), block(within))).get(id)).toBeNull();
    const records = join(within, payload);
    expect(() => photoshopEmbeddedSourceProofs(framed(new Uint8Array(), block(records)))).toThrow(/too many/i);
  });
});
