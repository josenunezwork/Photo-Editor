import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { inspectSource as cliInspect, decodeSource as cliDecode } from '@/../scripts/graphicsPack/decode';
import { JpegTables as CliTables } from '@/../scripts/graphicsPack/jpegAdmission';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { inspectSource, decodeSource, decodeCanonical } from './admission';
import { JpegTables } from './jpegTables';
import { processPack } from './process';
import type { Outcome } from './contract';

const native = () => Buffer.from(jpeg.encode({ width: 32, height: 24,
  data: Uint8Array.from({ length: 32 * 24 * 4 }, (_, i) => i % 4 === 3 ? 255 : (i * 37) % 256) }, 90).data);
function workerRealm() {
  class Scope {}
  vi.stubGlobal('WorkerGlobalScope', Scope); vi.stubGlobal('self', new Scope());
}
afterEach(() => vi.unstubAllGlobals());
const status = (fn: () => unknown) => { try { return fn(); } catch (error) { return (error as Error).message; } };
function segment(bytes: Buffer, marker: number) {
  for (let start = 2; start < bytes.length;) {
    if (bytes[start + 1] === marker) return { start, end: start + 2 + bytes.readUInt16BE(start + 2) };
    if (bytes[start + 1] === 0xda) break;
    start += 2 + bytes.readUInt16BE(start + 2);
  }
  throw new Error('fixture segment missing');
}
const insert = (bytes: Buffer, marker: number, body: Buffer) => {
  const header = Buffer.from([255, marker, 0, 0]); header.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([bytes.subarray(0, 2), header, body, bytes.subarray(2)]);
};

describe('frozen CLI baseline JPEG semantic parity', () => {
  it('preserves full admission and exact RGBA without a Buffer global', async () => {
    const bytes = native(), expected = await cliDecode(bytes); workerRealm();
    vi.stubGlobal('Buffer', undefined);
    const actual = await decodeSource(new Uint8Array(bytes));
    expect(actual).toEqual({ width: expected.width, height: expected.height, data: expected.data });
    expect(inspectSource(new Uint8Array(bytes))).toEqual(cliInspect(bytes));
    for (let i = 3; i < actual.data.length; i += 4) expect(actual.data[i]).toBe(255);
  });
  it('rejects JPEG decode outside the worker without changing PNG admission', async () => {
    await expect(decodeSource(native())).rejects.toThrow('jpeg-worker-required');
    const data = new Uint8Array(16).fill(255);
    expect((await decodeSource(encodeRgba8Png({ width: 2, height: 2, data }))).data).toEqual(data);
  });
  it('locks malformed marker, metadata, table, scan, end and conflict classifications', () => {
    const bytes = native(), sof = segment(bytes, 0xc0), dqt = segment(bytes, 0xdb), dht = segment(bytes, 0xc4), sos = segment(bytes, 0xda);
    const fixtures: Buffer[] = [bytes, bytes.subarray(0, -1), Buffer.concat([bytes, Buffer.of(0)]),
      Buffer.concat([bytes, bytes]), bytes.subarray(0, sos.start),
      Buffer.concat([bytes.subarray(0, -2), bytes.subarray(dqt.start, dqt.end), bytes.subarray(-2)]),
      Buffer.concat([bytes.subarray(0, dht.start), bytes.subarray(dht.end)]),
      Buffer.concat([bytes.subarray(0, sof.start), bytes.subarray(sof.start, sof.end), bytes.subarray(sof.start)]),
    ];
    for (const marker of [0xe1, 0xe2, 0xee, 0xe3, 0xef]) fixtures.push(insert(bytes, marker, Buffer.from('Exif\0ICC_PROFILE\0Adobe')));
    const jfif = segment(bytes, 0xe0);
    fixtures.push(Buffer.concat([bytes.subarray(0, jfif.end), bytes.subarray(jfif.start, jfif.end), bytes.subarray(jfif.end)]));
    fixtures.push(Buffer.concat([bytes.subarray(0, jfif.start), bytes.subarray(jfif.end)]));
    for (const [offset, value] of [[sof.start + 1, 0xc2], [sof.start + 4, 16], [sof.start + 12, 4],
      [sof.start + 10, 9], [sof.start + 11, 0], [sos.start + 6, 0x22], [sos.end - 2, 62],
      [dqt.start + 4, 0x10], [dqt.start + 5, 0], [dht.start + 4, 0x20], [dht.start + 5, 255], [dht.start + 21, 12]] as const) {
      const copy = Buffer.from(bytes); copy[offset] = value; fixtures.push(copy);
    }
    for (const fixture of fixtures) expect(status(() => inspectSource(new Uint8Array(fixture)))).toEqual(status(() => cliInspect(fixture)));
    expect(fixtures.slice(1).every(f => typeof status(() => inspectSource(f)) === 'string')).toBe(true);
  });
  it('holds unlabelled grayscale outside the requested JFIF scope', () => {
    let bytes = native();
    const replace = (marker: number, body: Buffer) => {
      const part = segment(bytes, marker), head = Buffer.from([255, marker, 0, 0]);
      head.writeUInt16BE(body.length + 2, 2);
      bytes = Buffer.concat([bytes.subarray(0, part.start), head, body, bytes.subarray(part.end)]);
    };
    const frame = segment(bytes, 0xc0), body = Buffer.from(bytes.subarray(frame.start + 4, frame.start + 13)); body[5] = 1;
    replace(0xc0, body);
    const scan = segment(bytes, 0xda), scanBody = bytes.subarray(scan.start + 4, scan.end);
    replace(0xda, Buffer.concat([Buffer.of(1), scanBody.subarray(1, 3), scanBody.subarray(-3)]));
    expect(inspectSource(bytes)).toEqual(cliInspect(bytes));
    const jfif = segment(bytes, 0xe0); bytes = Buffer.concat([bytes.subarray(0, jfif.start), bytes.subarray(jfif.end)]);
    expect(cliInspect(bytes).format).toBe('jpeg');
    expect(() => inspectSource(bytes)).toThrow('jpeg-jfif-required');
  });
  it('keeps table definitions equivalent for compound, truncated and invalid payloads', () => {
    const bytes = native();
    for (const marker of [0xdb, 0xc4]) {
      const s = segment(bytes, marker), payload = bytes.subarray(s.start + 4, s.end);
      for (const p of [payload, payload.subarray(0, -1), Buffer.concat([payload, payload]), Buffer.of(), Buffer.of(255)]) {
        const a = new JpegTables(), b = new CliTables();
        const method = marker === 0xdb ? 'defineQuantization' : 'defineHuffman';
        expect(status(() => a[method](new Uint8Array(p)))).toEqual(status(() => b[method](p)));
        for (let i = 0; i < 256; i++) {
          expect(status(() => a.requireHuffman(i))).toEqual(status(() => b.requireHuffman(i)));
          expect(status(() => a.requireQuantization(i))).toEqual(status(() => b.requireQuantization(i)));
        }
      }
    }
  });
  it('refuses false dimensions and browser 8 MP bounds before decoder allocation', async () => {
    const bytes = native(), sof = segment(bytes, 0xc0); workerRealm();
    for (const [width, height] of [[8193, 1], [3000, 3000], [0, 1]]) {
      const bad = Buffer.from(bytes); bad.writeUInt16BE(height, sof.start + 5); bad.writeUInt16BE(width, sof.start + 7);
      await expect(decodeSource(bad)).rejects.toThrow('source-dimensions-limit');
    }
    const bad = Buffer.from(bytes); bad.writeUInt16BE(31, sof.start + 7);
    // Header probing cannot prove entropy validity; the strict decoder still owns that check.
    expect(inspectSource(bad).width).toBe(31);
  });
});

describe('RGB PNG admission and deterministic output parity', () => {
  it('decodes RGB as alpha255 and makes exact RGBA-equivalent output at all contain shapes', async () => {
    const data = Uint8Array.from({ length: 32 * 24 * 4 }, (_, i) => i % 4 === 3 ? 255 : i % 251);
    const rgb = PNG.sync.write(Object.assign(new PNG({ width: 32, height: 24 }), { data: Buffer.from(data) }), { colorType: 2 });
    const rgba = encodeRgba8Png({ width: 32, height: 24, data });
    expect(await decodeCanonical(rgb)).toEqual(await decodeCanonical(rgba));
    const rows: Outcome[] = [];
    await processPack({ generation: 'rgb', srgb: true, files: [new File([new Uint8Array(rgb)], 'false.jpg', { type: 'image/jpeg' }),
      new File([new Uint8Array(rgba)], 'rgba.png')], targets: [{ name: 'square', width: 12, height: 12 },
      { name: 'landscape', width: 16, height: 12 }, { name: 'portrait', width: 12, height: 16 }] }, r => { if ('outcome' in r) rows.push(r.outcome); });
    expect(rows.every(r => r.state === 'ready')).toBe(true);
    for (let i = 0; i < 3; i++) expect(rows[i]!.bytes).toEqual(rows[i + 3]!.bytes);
  });
  it('holds palette, grey, tagged, transparent, 16-bit and interlaced PNG', async () => {
    const data = Buffer.alloc(4 * 8 * 8, 255);
    const base = PNG.sync.write(Object.assign(new PNG({ width: 8, height: 8 }), { data }), { colorType: 2 });
    for (const options of [{ colorType: 0 }, { colorType: 4 }, { colorType: 2, bitDepth: 16 }, { colorType: 2, interlace: true }]) {
      const bytes = PNG.sync.write(Object.assign(new PNG({ width: 8, height: 8 }), { data }), options as Parameters<typeof PNG.sync.write>[1]);
      // pngjs does not write interlaced output; make a CRC-valid interlaced header explicitly.
      if ('interlace' in options) { bytes[28] = 1; const { crc32 } = await import('@/../scripts/graphicsPack/decode'); bytes.writeUInt32BE(crc32(bytes.subarray(12, 29)), 29); }
      await expect(decodeSource(bytes)).rejects.toThrow('png-format');
    }
    const alpha = new Uint8Array(data); alpha[3] = 254;
    await expect(decodeSource(encodeRgba8Png({ width: 8, height: 8, data: alpha }))).rejects.toThrow('alpha-unsupported');
    const { crc32 } = await import('@/../scripts/graphicsPack/decode');
    for (const type of ['iCCP', 'eXIf', 'sRGB', 'tRNS', 'PLTE']) {
      const chunk = Buffer.alloc(13); chunk.writeUInt32BE(1, 0); chunk.write(type, 4); chunk.writeUInt32BE(crc32(chunk.subarray(4, 9)), 9);
      await expect(decodeSource(Buffer.concat([base.subarray(0, 33), chunk, base.subarray(33)]))).rejects.toThrow('metadata-unsupported');
    }
  });
});
