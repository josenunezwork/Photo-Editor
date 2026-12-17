// pf-mozjpeg fix round 1: one test per review finding. Synthetic pixels only.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { encodePixelsToBlob } from './encoding';
import { exportEncodeOptions } from './exportEncodeOptions';
import { encodeMozjpeg, mozjpegEncodeCalls, setMozjpegFactoryForTests, setMozjpegSourceForTests } from './mozjpegEncode';
import { sharedLazyWasmFileName } from '../../../vite.config';
import { encodeOutput } from '@/../scripts/marketplaceBatch/exportImage';
import { inspectSource } from '@/../scripts/graphicsPack/decode';

const WASM_PATH = new URL('../../../node_modules/@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm', import.meta.url);

afterEach(() => {
  setMozjpegSourceForTests(null);
  setMozjpegFactoryForTests(null);
  vi.restoreAllMocks();
});

function gradient(width: number, height: number): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const o = (y * width + x) * 4;
      data[o] = (x * 255 / width) | 0; data[o + 1] = (y * 255 / height) | 0; data[o + 2] = ((x ^ y) * 7) & 255; data[o + 3] = 255;
    }
  }
  return data;
}

/** A progressive JPEG cut into: everything before the first SOS (`head`), then segments, where each SOS carries its entropy data. */
interface Piece { bytes: Buffer; sos?: { ss: number; ids: number[] } }
function pieces(bytes: Uint8Array): { head: Buffer; body: Piece[] } {
  const b = Buffer.from(bytes);
  let offset = 2;
  const body: Piece[] = [];
  let headEnd = -1;
  while (offset < b.length) {
    const marker = b[offset + 1]!;
    if (marker === 0xd9) break;
    const length = b.readUInt16BE(offset + 2);
    if (marker === 0xda) {
      const ns = b[offset + 4]!;
      const ids = Array.from({ length: ns }, (_, i) => b[offset + 5 + i * 2]!);
      const ss = b[offset + 2 + length - 3]!;
      let end = offset + 2 + length;
      while (!(b[end] === 255 && b[end + 1] !== 0 && !(b[end + 1]! >= 0xd0 && b[end + 1]! <= 0xd7))) end += 1;
      body.push({ bytes: b.subarray(offset, end), sos: { ss, ids } });
      offset = end;
      continue;
    }
    if (headEnd < 0 && body.length === 0) {
      // Tables before the first scan belong to the head; tables between scans (DHT) travel as their own pieces.
      offset += 2 + length;
      continue;
    }
    body.push({ bytes: b.subarray(offset, offset + 2 + length) });
    offset += 2 + length;
  }
  const firstSos = b.indexOf(Buffer.from([0xff, 0xda]), 2);
  void headEnd;
  return { head: b.subarray(0, firstSos), body };
}
const EOI = Buffer.from([0xff, 0xd9]);
const join = (head: Buffer, list: Piece[]): Buffer => Buffer.concat([head, ...list.map((p) => p.bytes), EOI]);

async function progressive(quality = 85): Promise<Buffer> {
  return Buffer.from(encodeOutput(gradient(64, 64), 64, 64, 'jpeg', quality, undefined, { mozjpeg: 'progressive' }).bytes);
}
const opts = { allowProgressive: true } as const;

describe('finding 1: progressive admission needs every band delivered, DC first', () => {
  it('admits the untouched encoder output', async () => {
    const { head, body } = pieces(await progressive());
    expect(() => inspectSource(join(head, body), opts)).not.toThrow();
  });
  it('rejects a DC-only file (all AC scans absent)', async () => {
    const { head, body } = pieces(await progressive());
    const dcOnly = body.filter((p) => !p.sos || p.sos.ss === 0);
    expect(() => inspectSource(join(head, dcOnly), opts)).toThrow(/scan/u);
  });
  it('rejects a file where one component has no AC scans', async () => {
    const { head, body } = pieces(await progressive());
    const noCr = body.filter((p) => !(p.sos && p.sos.ss >= 1 && p.sos.ids[0] === 3));
    expect(() => inspectSource(join(head, noCr), opts)).toThrow(/scan/u);
  });
  it('rejects an AC scan that precedes its component DC scan', async () => {
    const { head, body } = pieces(await progressive());
    const firstAcAt = body.findIndex((p) => p.sos && p.sos.ss >= 1);
    const moved = [body[firstAcAt]!, ...body.slice(0, firstAcAt), ...body.slice(firstAcAt + 1)];
    expect(() => inspectSource(join(head, moved), opts)).toThrow();
  });
});

describe('finding 3: progressive output stays inside T.81 table precision', () => {
  it('low-quality progressive output is admitted (8-bit DQT with 8-bit SOF2)', async () => {
    const out = Buffer.from(encodeOutput(gradient(64, 64), 64, 64, 'jpeg', 10, undefined, { mozjpeg: 'progressive' }).bytes);
    expect(() => inspectSource(out, opts)).not.toThrow();
  });
});

describe('finding 4: exportEncodeOptions keeps the JPEG compression mode', () => {
  it('passes jpegCompression through to the encoder options', () => {
    expect(exportEncodeOptions({ format: 'jpeg', quality: 0.92, jpegCompression: 'mozjpeg' }, undefined).jpegCompression).toBe('mozjpeg');
    expect(exportEncodeOptions({ format: 'jpeg', quality: 0.92 }, undefined).jpegCompression).toBeUndefined();
  });
});

describe('finding 5: a throw inside receiveInstance latches instead of hanging', () => {
  it('settles null and never emits an unhandled rejection', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      setMozjpegSourceForTests(async () => new Uint8Array(readFileSync(WASM_PATH)));
      vi.spyOn(WebAssembly, 'instantiate').mockResolvedValue({ exports: {} } as unknown as WebAssembly.Instance);
      const factory = async (arg: { instantiateWasm?: (i: WebAssembly.Imports, r: (x: WebAssembly.Instance) => void) => unknown }) => {
        arg.instantiateWasm?.({}, () => { throw new WebAssembly.RuntimeError('ctor trap'); });
        return new Promise<never>(() => undefined);
      };
      setMozjpegFactoryForTests(factory as never);
      expect(await encodeMozjpeg(gradient(8, 8), 8, 8, 85)).toBeNull();
      expect(await encodeMozjpeg(gradient(8, 8), 8, 8, 85)).toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  }, 4000);
});

describe('finding 2: MozJPEG is opt-in, not dragged into every bundle that reaches encoding.ts', () => {
  it('encoding.ts does not import the encoder', () => {
    const source = readFileSync(new URL('./encoding.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/import\(\s*['"]\.\/mozjpegEncode['"]\s*\)/u);
    expect(source).not.toMatch(/from\s+['"]\.\/mozjpegEncode['"]/u);
  });
  it('without registration a mozjpeg request uses the standard encoders and never touches the WASM', async () => {
    const before = mozjpegEncodeCalls();
    const blob = await encodePixelsToBlob({ width: 8, height: 8, data: gradient(8, 8) }, { format: 'jpeg', quality: 0.92, jpegCompression: 'mozjpeg' });
    expect(blob.type).toBe('image/jpeg');
    expect(mozjpegEncodeCalls()).toBe(before);
  });
  it('the WASM ships in the on-demand root, not the install-precached assets root', () => {
    expect(sharedLazyWasmFileName('node_modules/@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm')).toMatch(/^heic-lazy\//u);
  });
  it('registering opts in', async () => {
    await import('./mozjpegRegister');
    const before = mozjpegEncodeCalls();
    await encodePixelsToBlob({ width: 8, height: 8, data: gradient(8, 8) }, { format: 'jpeg', quality: 0.92, jpegCompression: 'mozjpeg' });
    expect(mozjpegEncodeCalls()).toBeGreaterThan(before);
  });
});
