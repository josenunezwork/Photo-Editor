import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';
import { decodeSource, inspectSource } from './decode';

const native = (): Buffer => Buffer.from(jpeg.encode({ width: 8, height: 8, data: Buffer.from(Array.from({ length: 64 }, () => [10, 80, 170, 255]).flat()) }, 90).data);

type Segment = { marker: number; start: number; end: number };
function segments(bytes: Buffer): Segment[] {
  const result: Segment[] = [];
  for (let offset = 2; offset < bytes.length;) {
    const marker = bytes[offset + 1]!;
    if (marker === 0xda || marker === 0xd9) break;
    const end = offset + 2 + bytes.readUInt16BE(offset + 2);
    result.push({ marker, start: offset, end });
    offset = end;
  }
  return result;
}
function replace(bytes: Buffer, segment: Segment, payload: Buffer): Buffer {
  const head = Buffer.from([255, segment.marker, 0, 0]);
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([bytes.subarray(0, segment.start), head, payload, bytes.subarray(segment.end)]);
}
function combined(): Buffer {
  const bytes = native(), dqt = segments(bytes).filter(s => s.marker === 0xdb);
  if (dqt.length === 1) return bytes;
  if (dqt.length !== 2 || dqt[0]!.end !== dqt[1]!.start) throw new Error('unexpected fixture DQT');
  const first = dqt[0]!, second = dqt[1]!;
  return replace(bytes, { ...first, end: second.end }, Buffer.concat([bytes.subarray(first.start + 4, first.end), bytes.subarray(second.start + 4, second.end)]));
}

describe('baseline JPEG table admission', () => {
  it('decodes a native JPEG and a valid compound multi-table JPEG unchanged', async () => {
    const original = native(), compound = combined();
    expect(segments(compound).filter(s => s.marker === 0xdb)).toHaveLength(1);
    const [a, b] = await Promise.all([decodeSource(original), decodeSource(compound)]);
    expect(a).toMatchObject({ format: 'jpeg', width: 8, height: 8 });
    expect(b.data).toEqual(a.data);
  });
  it('rejects zero in either table and admits restoration', async () => {
    const original = combined(), dqt = segments(original).find(s => s.marker === 0xdb)!;
    for (const index of [dqt.start + 5, dqt.start + 70]) {
      const damaged = Buffer.from(original), old = damaged[index]!;
      damaged[index] = 0;
      expect(() => inspectSource(damaged)).toThrow(/quantization/u);
      damaged[index] = old;
      expect((await decodeSource(damaged)).data).toEqual((await decodeSource(original)).data);
    }
  });
  it.each([0x10, 0x04, 0xff])('rejects unsupported DQT precision or destination %i', spec => {
    const bytes = combined(), dqt = segments(bytes).find(s => s.marker === 0xdb)!;
    bytes[dqt.start + 4] = spec;
    expect(() => inspectSource(bytes)).toThrow(/quantization/u);
  });
  it('rejects truncated and extra compound definitions', () => {
    const bytes = combined(), dqt = segments(bytes).find(s => s.marker === 0xdb)!;
    const payload = bytes.subarray(dqt.start + 4, dqt.end);
    expect(() => inspectSource(replace(bytes, dqt, payload.subarray(0, -1)))).toThrow(/quantization/u);
    expect(() => inspectSource(replace(bytes, dqt, Buffer.concat([payload, Buffer.of(0)])))).toThrow(/quantization/u);
  });
  it('rejects absent quantization references and invalid or absent Huffman references', () => {
    const bytes = native(), parts = segments(bytes), sof = parts.find(s => s.marker === 0xc0)!;
    const missingQuant = Buffer.from(bytes); missingQuant[sof.start + 12] = 3;
    expect(() => inspectSource(missingQuant)).toThrow(/quantization/u);
    const invalidQuant = Buffer.from(bytes); invalidQuant[sof.start + 12] = 4;
    expect(() => inspectSource(invalidQuant)).toThrow(/components/u);
    const sos = bytes.indexOf(Buffer.from([255, 0xda]));
    for (const selector of [0x20, 0x02]) {
      const bad = Buffer.from(bytes); bad[sos + 6] = selector;
      expect(() => inspectSource(bad)).toThrow(/huffman/u);
    }
    const huffman = parts.find(s => s.marker === 0xc4)!;
    expect(() => inspectSource(Buffer.concat([bytes.subarray(0, huffman.start), bytes.subarray(huffman.end)]))).toThrow(/huffman/u);
  });
  it('rejects malformed Huffman definitions and table redefinition after a scan', () => {
    const bytes = native(), dht = segments(bytes).find(s => s.marker === 0xc4)!, dqt = segments(bytes).find(s => s.marker === 0xdb)!;
    const invalid = Buffer.from(bytes); invalid[dht.start + 4] = 0x12;
    expect(() => inspectSource(invalid)).toThrow(/huffman/u);
    const invalidClass = Buffer.from(bytes); invalidClass[dht.start + 4] = 0x20;
    expect(() => inspectSource(invalidClass)).toThrow(/huffman/u);
    const invalidSymbol = Buffer.from(bytes); invalidSymbol[dht.start + 21] = 12;
    expect(() => inspectSource(invalidSymbol)).toThrow(/huffman/u);
    const badCounts = Buffer.from(bytes); badCounts[dht.start + 5] = 255;
    expect(() => inspectSource(badCounts)).toThrow(/huffman/u);
    expect(() => inspectSource(Buffer.concat([bytes.subarray(0, -2), bytes.subarray(dqt.start, dqt.end), bytes.subarray(-2)]))).toThrow(/table-after-scan/u);
  });
  it('rejects an invalid unreferenced Huffman class despite complete valid referenced tables', () => {
    const bytes = native(), sof = segments(bytes).find(s => s.marker === 0xc0)!;
    const definition = Buffer.from([255, 0xc4, 0, 20, 0x20, 1, ...Array<number>(15).fill(0), 0]);
    const malformed = Buffer.concat([bytes.subarray(0, sof.start), definition, bytes.subarray(sof.start)]);
    expect(() => inspectSource(malformed)).toThrow(/huffman/u);
  });
});
