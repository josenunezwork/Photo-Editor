// pf-mozjpeg: CLI MozJPEG high-compression encoding, web-delivery-v4 (progressive) and
// web-delivery-v4-baseline (single-scan baseline trellis) contract versions, progressive
// inspectSource admission + rejection guards, and Rust/JS fallback proof. Synthetic pixels only.
import { mkdtemp, mkdir, writeFile, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import jpeg from 'jpeg-js';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { MOZJPEG_ENCODER_NAME } from '@/lib/export/mozjpegEncode';
import { inspectSource, decodeSource } from '../graphicsPack/decode';
import {
  POLICY,
  allowsProgressiveJpeg,
  json,
  mozjpegModeFor,
  optimizesHuffman,
  parsePolicy,
  policyFor,
  sha256,
  type Row,
} from '../webDelivery/contract';
import { runRow, sampling444 } from '../webDelivery/row';
import {
  encodeOutput,
  jpegSamplingFactors,
  setMozjpegCliLoaderForTests,
} from './exportImage';
import { decodeJpegRgbaFast } from './jpegWasmDecode';
import { JPEG_WASM_ENCODER_NAME, loadJpegWasmEncoder } from './jpegWasmEncoder';

const roots: string[] = [];

afterEach(async () => {
  setMozjpegCliLoaderForTests(null);
  delete process.env.GIMPSHOP_JPEG_ENCODER;
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true });
  }
});

type SyntheticClass = 'noise' | 'backdrop' | 'gradient';

function syntheticPixels(kind: SyntheticClass, size: number): Uint8Array {
  const data = new Uint8Array(size * size * 4);
  let seed = 42;
  const rand = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 0xffffffff;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const p = (y * size + x) * 4;
      let r = 255, g = 255, b = 255;
      if (kind === 'noise') {
        const n = (rand() - 0.5) * 40;
        const dx = x - size / 2, dy = y - size / 2;
        const inside = dx * dx + dy * dy < (size / 4) ** 2;
        r = (x / size) * 230 + 10 + n;
        g = (y / size) * 230 + 10 + n;
        b = (inside ? 200 : 80) + n;
      } else if (kind === 'backdrop') {
        const inBox = x > size * 0.25 && x < size * 0.75 && y > size * 0.2 && y < size * 0.8;
        const inCircle = (x - size * 0.5) ** 2 + (y - size * 0.5) ** 2 < (size * 0.18) ** 2;
        if (inCircle) { r = 210 - (x % 32); g = 45 + (y % 24); b = 55; }
        else if (inBox) { r = 60 + ((x - size * 0.25) / (size * 0.5)) * 90; g = 110 + ((y - size * 0.2) / (size * 0.6)) * 70; b = 155; }
      } else {
        r = (x / (size - 1)) * 255;
        g = (y / (size - 1)) * 255;
        b = ((x + y) / (2 * size - 2)) * 220 + 20;
      }
      data[p] = Math.max(0, Math.min(255, Math.round(r)));
      data[p + 1] = Math.max(0, Math.min(255, Math.round(g)));
      data[p + 2] = Math.max(0, Math.min(255, Math.round(b)));
      data[p + 3] = 255;
    }
  }
  return data;
}

function scanLayout(bytes: Uint8Array) {
  const buf = Buffer.from(bytes);
  const frames: number[] = [];
  const scans: { offset: number; length: number; ids: number[]; ss: number; se: number; ah: number; al: number }[] = [];
  for (let p = 2; p + 4 <= buf.length;) {
    const marker = buf[p + 1]!, length = buf.readUInt16BE(p + 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) frames.push(marker);
    if (marker === 0xda) {
      const ns = buf[p + 4]!;
      const ids = Array.from({ length: ns }, (_, i) => buf[p + 5 + i * 2]!);
      const ss = buf[p + 5 + ns * 2]!, se = buf[p + 6 + ns * 2]!, approx = buf[p + 7 + ns * 2]!;
      scans.push({ offset: p, length, ids, ss, se, ah: approx >> 4, al: approx & 15 });
      p += length + 2;
      while (p + 1 < buf.length && !(buf[p] === 0xff && buf[p + 1] !== 0 && !(buf[p + 1]! >= 0xd0 && buf[p + 1]! <= 0xd7))) p += 1;
    } else {
      p += length + 2;
    }
  }
  return { frames, scans };
}

async function prepareWithPolicy(policy: ReturnType<typeof policyFor>, pixels: Uint8Array, size: number) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'mozjpeg-wd-'));
  roots.push(root);
  const png = encodeRgba8Png({ width: size, height: size, data: pixels });
  const path = join(root, 'photo.png');
  await writeFile(path, png);
  const folder = join(root, 'out');
  await mkdir(folder);
  const row: Row = { id: 'photo', name: 'photo', path, sha256: sha256(png), colorSpace: 'srgb', role: 'photo', maxBytes: 1000, rois: [] };
  const result = await runRow(row, folder, 'prepare', policy);
  const files = Object.fromEntries(
    await Promise.all(
      result.trials
        .filter((t) => t.quality !== null)
        .map(async (t) => [t.quality!, await readFile(join(folder, t.file))] as const),
    ),
  );
  return { result, files };
}

describe('web-delivery-v4 / v4-baseline contracts and CLI MozJPEG export', () => {
  it('keeps v1, v2, and default v3 unchanged while admitting exact v4-baseline and v4 policies', () => {
    const defaultPolicy = policyFor('first-passing');
    expect(defaultPolicy.version).toBe('web-delivery-v3');
    expect(mozjpegModeFor(defaultPolicy)).toBeUndefined();
    expect(allowsProgressiveJpeg(defaultPolicy)).toBe(false);

    const v2 = policyFor('all', 'web-delivery-v2');
    const v3 = policyFor('all', 'web-delivery-v3');
    const v4Base = policyFor('all', 'web-delivery-v4-baseline');
    const v4Prog = policyFor('all', 'web-delivery-v4');

    expect(v4Base.codec).toBe('@jsquash/jpeg@1.6.0-mozjpeg-baseline-trellis');
    expect(v4Prog.codec).toBe('@jsquash/jpeg@1.6.0-mozjpeg-progressive-trellis');
    expect(optimizesHuffman(v3)).toBe(true);
    expect(optimizesHuffman(v4Base)).toBe(false);
    expect(optimizesHuffman(v4Prog)).toBe(false);
    expect(mozjpegModeFor(v2)).toBeUndefined();
    expect(mozjpegModeFor(v3)).toBeUndefined();
    expect(mozjpegModeFor(v4Base)).toBe('baseline');
    expect(mozjpegModeFor(v4Prog)).toBe('progressive');
    expect(allowsProgressiveJpeg(v4Base)).toBe(false);
    expect(allowsProgressiveJpeg(v4Prog)).toBe(true);

    for (const p of [
      POLICY,
      v2,
      policyFor('first-passing', 'web-delivery-v2'),
      v3,
      defaultPolicy,
      v4Base,
      policyFor('first-passing', 'web-delivery-v4-baseline'),
      v4Prog,
      policyFor('first-passing', 'web-delivery-v4'),
    ]) {
      expect(parsePolicy(JSON.parse(json(p)))).toEqual(p);
    }

    // Mutated / mixed codec+version or weakened floor must still be refused.
    expect(() => parsePolicy({ ...v3, version: 'web-delivery-v4' })).toThrow('unsupported');
    expect(() => parsePolicy({ ...v4Prog, scan: 'baseline' })).toThrow('unsupported');
    expect(() => parsePolicy({ ...v4Base, whole: 37 })).toThrow('unsupported');
    expect(() => parsePolicy({ ...v4Prog, version: 'web-delivery-v5' })).toThrow('unsupported');
  });

  it('runs web-delivery-v4-baseline (SOF0) and web-delivery-v4 (SOF2) end-to-end, beating v3 bytes with independent decoder parity', async () => {
    const size = 256;
    for (const kind of ['noise', 'backdrop', 'gradient'] as const) {
      const pixels = syntheticPixels(kind, size);
      const v3 = await prepareWithPolicy(policyFor('all', 'web-delivery-v3'), pixels, size);
      const v4Base = await prepareWithPolicy(policyFor('all', 'web-delivery-v4-baseline'), pixels, size);
      const v4Prog = await prepareWithPolicy(policyFor('all', 'web-delivery-v4'), pixels, size);

      for (const quality of POLICY.qualities) {
        const b3 = v3.files[quality]!;
        const b4Base = v4Base.files[quality]!;
        const b4Prog = v4Prog.files[quality]!;

        // v4-baseline stays strict-baseline-compatible (SOF0, single interleaved scan, 4:4:4).
        expect(inspectSource(b4Base).format).toBe('jpeg');
        expect(sampling444(b4Base)).toBe('4:4:4');
        expect(jpegSamplingFactors(b4Base)).toEqual([0x11, 0x11, 0x11]);
        expect(scanLayout(b4Base).frames).toEqual([0xc0]);
        expect(scanLayout(b4Base).scans).toHaveLength(1);
        expect(scanLayout(b4Base).scans[0]!.ids).toEqual([1, 2, 3]);

        // v4 progressive writes SOF2 4:4:4, refused by default inspectSource and admitted only with allowProgressive.
        expect(() => inspectSource(b4Prog)).toThrow('jpeg-unsupported-marker');
        expect(inspectSource(b4Prog, { allowProgressive: true })).toEqual({ format: 'jpeg', width: size, height: size });
        expect(sampling444(b4Prog, { allowProgressive: true })).toBe('4:4:4');
        expect(jpegSamplingFactors(b4Prog)).toEqual([0x11, 0x11, 0x11]);
        expect(scanLayout(b4Prog).frames).toEqual([0xc2]);
        expect(scanLayout(b4Prog).scans.length).toBeGreaterThan(1);

        // Byte savings: progressive <= baseline < v3 optimized Huffman (on every class and quality).
        expect(b4Base.length, `${kind} q${quality} v4-base < v3`).toBeLessThan(b3.length);
        expect(b4Prog.length, `${kind} q${quality} v4-prog <= v4-base`).toBeLessThanOrEqual(b4Base.length);

        // Two independent decoders (strict jpeg-js + fast libjpeg WASM/native).
        for (const buf of [b4Base, b4Prog]) {
          const dec1 = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true, tolerantDecoding: false });
          const dec2 = decodeJpegRgbaFast(buf);
          expect([dec1.width, dec1.height]).toEqual([size, size]);
          expect([dec2.width, dec2.height]).toEqual([size, size]);
        }
      }
    }
  });

  it('falls back to Rust jpeg-encoder-wasm and then jpeg-js when CLI MozJPEG fails to load or traps', () => {
    const size = 96;
    const pixels = syntheticPixels('backdrop', size);
    const wasm = loadJpegWasmEncoder();
    expect(wasm).not.toBeNull();

    const normal = encodeOutput(pixels, size, size, 'jpeg', 92, wasm, { mozjpeg: 'progressive' });
    expect(normal.encoder.name).toBe(`${MOZJPEG_ENCODER_NAME}-progressive`);

    const rustRef = encodeOutput(pixels, size, size, 'jpeg', 92, wasm);
    const jsRef = encodeOutput(pixels, size, size, 'jpeg', 92, null);

    // Forced load failure -> Rust WASM fallback.
    setMozjpegCliLoaderForTests(() => null);
    const fallbackRust = encodeOutput(pixels, size, size, 'jpeg', 92, wasm, { mozjpeg: 'progressive' });
    expect(fallbackRust.encoder.name).toBe(JPEG_WASM_ENCODER_NAME);
    expect(Buffer.from(fallbackRust.bytes).equals(Buffer.from(rustRef.bytes))).toBe(true);

    // Forced load failure + no Rust WASM -> jpeg-js fallback.
    const fallbackJs = encodeOutput(pixels, size, size, 'jpeg', 92, null, { mozjpeg: 'progressive' });
    expect(fallbackJs.encoder.name).toBe('jpeg-js');
    expect(Buffer.from(fallbackJs.bytes).equals(Buffer.from(jsRef.bytes))).toBe(true);

    // Forced runtime failure inside MozJPEG -> Rust WASM fallback.
    setMozjpegCliLoaderForTests(() => ({ encodeRgba8: () => null }));
    const fallbackTrap = encodeOutput(pixels, size, size, 'jpeg', 92, wasm, { mozjpeg: 'baseline' });
    expect(fallbackTrap.encoder.name).toBe(JPEG_WASM_ENCODER_NAME);
    expect(Buffer.from(fallbackTrap.bytes).equals(Buffer.from(rustRef.bytes))).toBe(true);

    // GIMPSHOP_JPEG_ENCODER=js forces jpeg-js fallback.
    setMozjpegCliLoaderForTests(null);
    process.env.GIMPSHOP_JPEG_ENCODER = 'js';
    const envJs = encodeOutput(pixels, size, size, 'jpeg', 92, undefined, { mozjpeg: 'progressive' });
    expect(envJs.encoder.name).toBe('jpeg-js');
    expect(Buffer.from(envJs.bytes).equals(Buffer.from(jsRef.bytes))).toBe(true);
  });

  describe('inspectSource progressive admission guards', () => {
    const realProgressive = () => Buffer.from(
      encodeOutput(syntheticPixels('noise', 64), 64, 64, 'jpeg', 92, undefined, { mozjpeg: 'progressive' }).bytes,
    );

    it('accepts valid progressive SOF2 only when allowProgressive is true and decodes cleanly', async () => {
      const bytes = realProgressive();
      expect(() => inspectSource(bytes)).toThrow('jpeg-unsupported-marker');
      expect(inspectSource(bytes, { allowProgressive: true })).toEqual({ format: 'jpeg', width: 64, height: 64 });
      const raster = await decodeSource(bytes, { allowProgressive: true });
      expect([raster.width, raster.height]).toEqual([64, 64]);
    });

    it('refuses a progressive stream with a multi-component AC scan (violates ITU T.81 Table B.3)', () => {
      const bytes = realProgressive();
      const acScan = scanLayout(bytes).scans.find((s) => s.ss >= 1)!;
      expect(acScan).toBeDefined();
      // Rewrite AC scan header from 1 component (length 8) to 2 components (length 10).
      const before = bytes.subarray(0, acScan.offset);
      const after = bytes.subarray(acScan.offset + 2 + acScan.length);
      const badScan = Buffer.from([0xff, 0xda, 0x00, 0x0a, 0x02, 0x01, 0x00, 0x02, 0x00, acScan.ss, acScan.se, (acScan.ah << 4) | acScan.al]);
      expect(() => inspectSource(Buffer.concat([before, badScan, after]), { allowProgressive: true })).toThrow('jpeg-invalid-scan');
    });

    it('refuses invalid spectral range (Ss=0 with Se=63) inside a progressive SOF2 frame', () => {
      const bytes = realProgressive();
      const dcScan = scanLayout(bytes).scans[0]!;
      const mutated = Buffer.from(bytes);
      mutated[dcScan.offset + 5 + dcScan.ids.length * 2 + 1] = 63; // Se=63 with Ss=0 is invalid in progressive
      expect(() => inspectSource(mutated, { allowProgressive: true })).toThrow('jpeg-invalid-scan');
    });

    it('refuses invalid successive approximation jump (Ah=2, Al=0)', () => {
      const bytes = realProgressive();
      const acScan = scanLayout(bytes).scans.find((s) => s.ss >= 1)!;
      const mutated = Buffer.from(bytes);
      mutated[acScan.offset + 5 + acScan.ids.length * 2 + 2] = 0x20; // Ah=2, Al=0 (must be Ah=Al+1)
      expect(() => inspectSource(mutated, { allowProgressive: true })).toThrow('jpeg-invalid-scan');
    });

    it('refuses truncated progressive stream missing final DC/AC refinement down to Al=0', () => {
      const bytes = realProgressive();
      const scans = scanLayout(bytes).scans;
      // Truncate immediately before the first scan and append EOI -> no DC scan covered.
      const noScans = Buffer.concat([bytes.subarray(0, scans[0]!.offset), Buffer.from([0xff, 0xd9])]);
      expect(() => inspectSource(noScans, { allowProgressive: true })).toThrow('jpeg-trailing-or-empty');
      // Mutate DC scan Al from 0 to 1 (unrefined DC at EOI).
      const dcScan = scans[0]!;
      const unrefinedDc = Buffer.from(bytes);
      unrefinedDc[dcScan.offset + 5 + dcScan.ids.length * 2 + 2] = 0x01;
      expect(() => inspectSource(unrefinedDc, { allowProgressive: true })).toThrow('jpeg-invalid-scan-component');
    });

    it('refuses DQT after the first scan even in progressive mode', () => {
      const bytes = realProgressive();
      const dqtAt = bytes.indexOf(Buffer.from([0xff, 0xdb]));
      const dqtLen = bytes.readUInt16BE(dqtAt + 2);
      const dqtSeg = bytes.subarray(dqtAt, dqtAt + 2 + dqtLen);
      const secondScan = scanLayout(bytes).scans[1]!.offset;
      const mutated = Buffer.concat([bytes.subarray(0, secondScan), dqtSeg, bytes.subarray(secondScan)]);
      expect(() => inspectSource(mutated, { allowProgressive: true })).toThrow('jpeg-table-after-scan');
    });

    it('refuses non-JFIF metadata and trailing bytes in progressive mode', () => {
      const bytes = realProgressive();
      const app1 = Buffer.from([0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00]);
      const withExif = Buffer.concat([bytes.subarray(0, 2), app1, bytes.subarray(2)]);
      expect(() => inspectSource(withExif, { allowProgressive: true })).toThrow('jpeg-metadata-unsupported');
      expect(() => inspectSource(Buffer.concat([bytes, Buffer.of(0)]), { allowProgressive: true })).toThrow('jpeg-trailing-or-empty');
    });

    it('refuses non-4:4:4 sampling in sampling444 even with allowProgressive', () => {
      const bytes = realProgressive();
      const sof2 = bytes.indexOf(Buffer.from([0xff, 0xc2]));
      expect(sof2).toBeGreaterThan(0);
      const subsampled = Buffer.from(bytes);
      subsampled[sof2 + 11] = 0x22; // 4:2:0 Y sampling factor
      expect(() => sampling444(subsampled, { allowProgressive: true })).toThrow('jpeg-sampling-not-444');
    });
  });
});
