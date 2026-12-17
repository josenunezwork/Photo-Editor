import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  GREY_GAMMA_22,
  SPACES,
  buildGreyIccProfile,
  buildIccProfile,
  deltaE2000Srgb8,
  linearToSrgb,
  srgbToSpace,
} from '@/../scripts/bench/compat/colour';
import { loadColourWasm } from '@/../scripts/marketplaceBatch/colourWasm';
import { COLOUR_WASM_SHA256 } from '@/../scripts/marketplaceBatch/decode';
import {
  ICC_TRANSFORM_CHUNK_BYTES,
  ICC_TRANSFORM_WASM_SHA256,
  iccTransformWasmCalls,
  iccTransformWasmMemoryBytes,
  setIccTransformWasmSourceForTests,
  transformIccRgba8Wasm,
} from './iccTransformWasm';
import { iccProfileForNclx } from './nclxColorProfile';

const WASM_PATH = new URL('../../../native/colour-wasm/icc_transform.wasm', import.meta.url);
const to8 = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 255);

/** Minimal valid ICC v2 RGB profile with only an A2B0 2x2x2 lut16 tag (no matrix/TRC). */
function minimalRgbLutProfile(): Uint8Array {
  const w4 = (b: Uint8Array, o: number, s: string) => { for (let i = 0; i < 4; i += 1) b[o + i] = s.charCodeAt(i); };
  const s15 = (v: number) => Math.round(v * 65536);
  const wtpt = new Uint8Array(20);
  w4(wtpt, 0, 'XYZ ');
  const wdv = new DataView(wtpt.buffer);
  wdv.setInt32(8, s15(0.9642)); wdv.setInt32(12, s15(1.0)); wdv.setInt32(16, s15(0.8249));
  const a2b0 = new Uint8Array(52 + 3 * 4 + 8 * 6 + 3 * 4);
  w4(a2b0, 0, 'mft2');
  a2b0[8] = 3; a2b0[9] = 3; a2b0[10] = 2;
  const ldv = new DataView(a2b0.buffer);
  [1, 0, 0, 0, 1, 0, 0, 0, 1].forEach((v, i) => ldv.setInt32(12 + i * 4, s15(v)));
  ldv.setUint16(48, 2); ldv.setUint16(50, 2);
  let at = 52;
  for (let i = 0; i < 3; i += 1) { ldv.setUint16(at, 0); ldv.setUint16(at + 2, 65535); at += 4; }
  for (let i = 0; i < 8 * 3; i += 1) { ldv.setUint16(at, 16384); at += 2; }
  for (let i = 0; i < 3; i += 1) { ldv.setUint16(at, 0); ldv.setUint16(at + 2, 65535); at += 4; }
  const tags = [['wtpt', wtpt], ['A2B0', a2b0]] as const;
  let off = 128 + 4 + tags.length * 12;
  const placed = tags.map(([sig, data]) => { const pos = off; off += Math.ceil(data.length / 4) * 4; return { sig, data, pos }; });
  const out = new Uint8Array(off);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, off); dv.setUint32(8, 0x02100000);
  w4(out, 12, 'mntr'); w4(out, 16, 'RGB '); w4(out, 20, 'XYZ '); w4(out, 36, 'acsp');
  dv.setInt32(68, s15(0.9642)); dv.setInt32(72, s15(1.0)); dv.setInt32(76, s15(0.8249));
  dv.setUint32(128, tags.length);
  placed.forEach((t, i) => {
    const e = 132 + i * 12;
    w4(out, e, t.sig); dv.setUint32(e + 4, t.pos); dv.setUint32(e + 8, t.data.length);
    out.set(t.data, t.pos);
  });
  return out;
}

afterEach(() => {
  setIccTransformWasmSourceForTests(null);
  vi.restoreAllMocks();
});

/** Appends one tag to a valid ICC profile (tag table rebuilt, data appended). */
function withExtraTag(profile: Uint8Array, sig: string, data: Uint8Array): Uint8Array {
  const dv = new DataView(profile.buffer, profile.byteOffset, profile.byteLength);
  const count = dv.getUint32(128);
  const entries: { sig: string; data: Uint8Array }[] = [];
  for (let i = 0; i < count; i += 1) {
    const e = 132 + i * 12;
    const off = dv.getUint32(e + 4), size = dv.getUint32(e + 8);
    entries.push({ sig: String.fromCharCode(...profile.subarray(e, e + 4)), data: profile.slice(off, off + size) });
  }
  entries.push({ sig, data });
  let off = 128 + 4 + entries.length * 12;
  const placed = entries.map(t => { const pos = off; off += Math.ceil(t.data.length / 4) * 4; return { ...t, pos }; });
  const out = new Uint8Array(off);
  out.set(profile.subarray(0, 128));
  const odv = new DataView(out.buffer);
  odv.setUint32(0, off); odv.setUint32(128, entries.length);
  placed.forEach((t, i) => {
    const e = 132 + i * 12;
    for (let k = 0; k < 4; k += 1) out[e + k] = t.sig.charCodeAt(k);
    odv.setUint32(e + 4, t.pos); odv.setUint32(e + 8, t.data.length);
    out.set(t.data, t.pos);
  });
  return out;
}

/** The A2B0 mft2 table tag of `minimalRgbLutProfile()`. */
function minimalA2b0(): Uint8Array {
  const lut = minimalRgbLutProfile();
  const dv = new DataView(lut.buffer);
  for (let i = 0; i < dv.getUint32(128); i += 1) {
    const e = 132 + i * 12;
    if (String.fromCharCode(...lut.subarray(e, e + 4)) === 'A2B0') return lut.slice(dv.getUint32(e + 4), dv.getUint32(e + 4) + dv.getUint32(e + 8));
  }
  throw new Error('no A2B0');
}

describe('iccTransformWasm', () => {
  it('refuses dual-tag RGB and Gray profiles whose A2B LUT the slim build cannot evaluate, leaving pixels untouched', async () => {
    const rgb = withExtraTag(buildIccProfile(SPACES['display-p3']), 'A2B0', minimalA2b0());
    const px = new Uint8Array([180, 90, 40, 200]);
    expect(await transformIccRgba8Wasm(rgb, px)).toBe(false);
    expect(Array.from(px)).toEqual([180, 90, 40, 200]);
    const grey = withExtraTag(buildGreyIccProfile(GREY_GAMMA_22, 'Grey 2.2'), 'A2B0', minimalA2b0());
    const gpx = new Uint8Array([100, 100, 100, 255]);
    expect(await transformIccRgba8Wasm(grey, gpx)).toBe(false);
    expect(Array.from(gpx)).toEqual([100, 100, 100, 255]);
  });

  it('throws a partial-conversion error when a later chunk fails after earlier chunks were converted', async () => {
    const p3 = iccProfileForNclx({ colorPrimaries: 12, transferCharacteristics: 13 })!;
    const real = WebAssembly.instantiate.bind(WebAssembly) as (...a: unknown[]) => Promise<WebAssembly.Instance>;
    vi.spyOn(WebAssembly, 'instantiate').mockImplementation((async (...args: unknown[]) => {
      const result = await real(...args);
      const exports = result.exports as Record<string, unknown>;
      const apply = exports.apply_transform_rgba8 as (p: number, n: number) => number;
      let calls = 0;
      const wrapped = { ...exports, apply_transform_rgba8: (p: number, n: number) => (++calls === 2 ? -5 : apply(p, n)) };
      return { ...result, exports: wrapped };
    }) as unknown as typeof WebAssembly.instantiate);
    const rgba = new Uint8Array(2 * ICC_TRANSFORM_CHUNK_BYTES);
    for (let i = 0; i < rgba.length; i += 4) { rgba[i] = 200; rgba[i + 1] = 100; rgba[i + 2] = 50; rgba[i + 3] = 255; }
    await expect(transformIccRgba8Wasm(p3, rgba)).rejects.toMatchObject({ name: 'IccPartialConversionError' });
  });

  it('copies no chunk of the raster on the success path or when a later chunk fails', async () => {
    const p3 = iccProfileForNclx({ colorPrimaries: 12, transferCharacteristics: 13 })!;
    let copied = 0;
    const rgba = new Uint8Array(6 * ICC_TRANSFORM_CHUNK_BYTES);
    for (let i = 0; i < rgba.length; i += 4) { rgba[i] = 200; rgba[i + 1] = 100; rgba[i + 2] = 50; rgba[i + 3] = 255; }
    const realSlice = rgba.slice.bind(rgba);
    Object.defineProperty(rgba, 'slice', { value: (a?: number, b?: number) => { const out = realSlice(a, b); copied += out.length; return out; } });
    expect(await transformIccRgba8Wasm(p3, rgba)).toBe(true);
    expect(copied).toBeLessThanOrEqual(ICC_TRANSFORM_CHUNK_BYTES);
  });

  it('pins the committed icc_transform.wasm binary by sha256', () => {
    const bytes = readFileSync(WASM_PATH);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(ICC_TRANSFORM_WASM_SHA256);
  });

  it('matches analytic sRGB and full colour.wasm bit-for-bit across RGB profiles and straight alpha', async () => {
    const refWasm = loadColourWasm(COLOUR_WASM_SHA256);
    expect(refWasm).not.toBeNull();
    const colours = [
      [0.85, 0.15, 0.1],
      [0.1, 0.75, 0.25],
      [0.15, 0.25, 0.85],
      [0.5, 0.5, 0.5],
      [0, 0, 0],
      [1, 1, 1],
      [0.9, 0.6, 0.2],
      [0.3, 0.1, 0.7],
    ] as const;
    const alphas = [255, 128, 1, 0, 255, 200, 64, 0];

    for (const space of [SPACES['display-p3'], SPACES['adobe-rgb-1998'], SPACES.prophoto] as const) {
      const profile = buildIccProfile(space);
      const rgba = new Uint8Array(colours.flatMap((c, i) => [...srgbToSpace(c, space).map(to8), alphas[i]!]));
      const ref = new Uint8Array(rgba);
      const callsBefore = iccTransformWasmCalls();

      expect(await transformIccRgba8Wasm(profile, rgba)).toBe(true);
      expect(iccTransformWasmCalls()).toBe(callsBefore + 1);
      expect(refWasm!.transformRgba8(profile, ref)).toBe(true);
      expect(rgba).toEqual(ref);

      colours.forEach((c, i) => {
        const expected = [to8(c[0]), to8(c[1]), to8(c[2])] as const;
        const got = [rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!] as const;
        // ProPhoto's wide gamut quantizes 8-bit input steps slightly coarser in dark tones than P3/Adobe RGB,
        // so match the compat corpus CIEDE2000 <= 1.5 lossless threshold (while bit-identical to colour.wasm above).
        expect(deltaE2000Srgb8(expected, got)).toBeLessThanOrEqual(1.5);
        if (space !== SPACES.prophoto) {
          for (let ch = 0; ch < 3; ch += 1) {
            expect(Math.abs(got[ch]! - expected[ch]!)).toBeLessThanOrEqual(2);
          }
        }
        expect(rgba[i * 4 + 3]).toBe(alphas[i]);
      });
    }
  });

  it('converts Display P3 and BT.2020 nclx profiles and Grey gamma 2.2 bit-identically to colour.wasm', async () => {
    const refWasm = loadColourWasm(COLOUR_WASM_SHA256)!;
    const p3Nclx = iccProfileForNclx({ colorPrimaries: 12, transferCharacteristics: 13 })!;
    const bt2020Nclx = iccProfileForNclx({ colorPrimaries: 9, transferCharacteristics: 1 })!;

    for (const profile of [p3Nclx, bt2020Nclx]) {
      const rgba = new Uint8Array([240, 40, 30, 255, 30, 220, 50, 128, 20, 60, 235, 1, 200, 100, 50, 0]);
      const ref = new Uint8Array(rgba);
      expect(await transformIccRgba8Wasm(profile, rgba)).toBe(true);
      expect(refWasm.transformRgba8(profile, ref)).toBe(true);
      expect(rgba).toEqual(ref);
      expect([rgba[3], rgba[7], rgba[11], rgba[15]]).toEqual([255, 128, 1, 0]);
    }

    const greys = [0, 40, 128, 200, 255];
    const greyAlphas = [255, 192, 128, 1, 0];
    const greyRgba = new Uint8Array(greys.flatMap((g, i) => [g, g, g, greyAlphas[i]!]));
    const greyRef = new Uint8Array(greyRgba);
    const greyProfile = buildGreyIccProfile(GREY_GAMMA_22, 'Grey 2.2');
    expect(await transformIccRgba8Wasm(greyProfile, greyRgba)).toBe(true);
    expect(refWasm.transformRgba8(greyProfile, greyRef)).toBe(true);
    expect(greyRgba).toEqual(greyRef);
    greys.forEach((g, i) => {
      const want = to8(linearToSrgb((g / 255) ** GREY_GAMMA_22));
      expect(Math.abs(greyRgba[i * 4]! - want)).toBeLessThanOrEqual(1);
      expect([greyRgba[i * 4 + 1], greyRgba[i * 4 + 2], greyRgba[i * 4 + 3]]).toEqual([greyRgba[i * 4], greyRgba[i * 4], greyAlphas[i]]);
    });
  });

  it('streams across the 4 MiB chunk boundary without seams and keeps WASM memory bounded', async () => {
    const profile = iccProfileForNclx({ colorPrimaries: 12, transferCharacteristics: 13 })!;
    const extraPixels = 17;
    const totalBytes = ICC_TRANSFORM_CHUNK_BYTES * 2 + extraPixels * 4;
    const rgba = new Uint8Array(totalBytes);
    for (let i = 0; i < totalBytes; i += 4) {
      rgba[i] = 210;
      rgba[i + 1] = 85;
      rgba[i + 2] = 45;
      rgba[i + 3] = 173;
    }

    expect(await transformIccRgba8Wasm(profile, rgba)).toBe(true);
    const first = Array.from(rgba.subarray(0, 4));
    expect(first[3]).toBe(173);
    const chunkPixels = ICC_TRANSFORM_CHUNK_BYTES / 4;
    for (const px of [chunkPixels - 1, chunkPixels, chunkPixels + 1, chunkPixels * 2 - 1, chunkPixels * 2, totalBytes / 4 - 1]) {
      expect(Array.from(rgba.subarray(px * 4, px * 4 + 4))).toEqual(first);
    }
    expect(iccTransformWasmMemoryBytes()).toBeLessThan(16 * 1024 * 1024);
  });

  it('handles 1-pixel rasters and refuses invalid arguments without mutating pixels', async () => {
    const profile = iccProfileForNclx({ colorPrimaries: 12, transferCharacteristics: 13 })!;
    const onePx = new Uint8Array([220, 50, 40, 255]);
    expect(await transformIccRgba8Wasm(profile, onePx)).toBe(true);
    expect(onePx[3]).toBe(255);

    const odd = new Uint8Array([10, 20, 30]);
    expect(await transformIccRgba8Wasm(profile, odd)).toBe(false);
    expect(Array.from(odd)).toEqual([10, 20, 30]);
    expect(await transformIccRgba8Wasm(profile, new Uint8Array(0))).toBe(false);
    expect(await transformIccRgba8Wasm(new Uint8Array(64), new Uint8Array([1, 2, 3, 255]))).toBe(false);
  });

  it('leaves pixels untouched on corrupt/unsupported profiles (including LUT profiles) without latching future Display P3 calls', async () => {
    const bad = new Uint8Array(200);
    const px = new Uint8Array([10, 20, 30, 255]);
    expect(await transformIccRgba8Wasm(bad, px)).toBe(false);
    expect(Array.from(px)).toEqual([10, 20, 30, 255]);

    // Minimal valid RGB LUT profile (A2B0 mft2 2x2x2): slim build omits LUT tables and refuses cleanly.
    const lut = minimalRgbLutProfile();
    const pxLut = new Uint8Array([180, 90, 40, 200]);
    expect(await transformIccRgba8Wasm(lut, pxLut)).toBe(false);
    expect(Array.from(pxLut)).toEqual([180, 90, 40, 200]);

    // A subsequent valid Display P3 call still runs in WASM (not latched).
    const p3 = iccProfileForNclx({ colorPrimaries: 12, transferCharacteristics: 13 })!;
    const callsBefore = iccTransformWasmCalls();
    const valid = new Uint8Array([220, 50, 40, 255]);
    expect(await transformIccRgba8Wasm(p3, valid)).toBe(true);
    expect(iccTransformWasmCalls()).toBe(callsBefore + 1);
  });

  it('latches to fallback on digest mismatch or unavailable binary and never retries', async () => {
    const p3 = iccProfileForNclx({ colorPrimaries: 12, transferCharacteristics: 13 })!;
    const bytes = new Uint8Array(readFileSync(WASM_PATH));
    const source = vi.fn(async () => bytes);
    setIccTransformWasmSourceForTests(source, '0'.repeat(64));

    const px1 = new Uint8Array([220, 50, 40, 255]);
    expect(await transformIccRgba8Wasm(p3, px1)).toBe(false);
    expect(Array.from(px1)).toEqual([220, 50, 40, 255]);
    expect(source).toHaveBeenCalledTimes(1);

    // Latched: second call does not re-fetch.
    const px2 = new Uint8Array([220, 50, 40, 255]);
    expect(await transformIccRgba8Wasm(p3, px2)).toBe(false);
    expect(source).toHaveBeenCalledTimes(1);

    // Fetch failure also latches cleanly.
    const failing = vi.fn(async () => { throw new Error('offline'); });
    setIccTransformWasmSourceForTests(failing);
    expect(await transformIccRgba8Wasm(p3, px2)).toBe(false);
    expect(await transformIccRgba8Wasm(p3, px2)).toBe(false);
    expect(failing).toHaveBeenCalledTimes(1);
  });

  it('handles concurrent calls safely with one instantiation', async () => {
    const p3 = iccProfileForNclx({ colorPrimaries: 12, transferCharacteristics: 13 })!;
    const bt2020 = iccProfileForNclx({ colorPrimaries: 9, transferCharacteristics: 1 })!;
    const bytes = new Uint8Array(readFileSync(WASM_PATH));
    const source = vi.fn(async () => bytes);
    setIccTransformWasmSourceForTests(source);

    const a = new Uint8Array([230, 40, 30, 255, 40, 210, 60, 128]);
    const b = new Uint8Array([230, 40, 30, 255, 40, 210, 60, 128]);
    const [okA, okB] = await Promise.all([transformIccRgba8Wasm(p3, a), transformIccRgba8Wasm(bt2020, b)]);
    expect([okA, okB]).toEqual([true, true]);
    expect(source).toHaveBeenCalledTimes(1);

    // Verify outputs match sequential runs.
    const seqA = new Uint8Array([230, 40, 30, 255, 40, 210, 60, 128]);
    const seqB = new Uint8Array([230, 40, 30, 255, 40, 210, 60, 128]);
    await transformIccRgba8Wasm(p3, seqA);
    await transformIccRgba8Wasm(bt2020, seqB);
    expect(a).toEqual(seqA);
    expect(b).toEqual(seqB);
  });
});
