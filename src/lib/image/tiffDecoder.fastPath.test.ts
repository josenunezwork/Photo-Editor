import { describe, expect, it, vi } from 'vitest';

import { decodePackBits, decodeTiff, decodeTiffReference, tiffFastPathStats } from './tiffDecoder';
import { buildTestIccProfile, curvGamma } from './tiffIcc.testing';

interface Spec {
  readonly width: number;
  readonly height: number;
  readonly bits: 8 | 16;
  readonly photometric: 1 | 2;
  readonly samples: number;
  readonly big?: boolean;
  readonly packBits?: boolean;
  readonly predictor?: boolean;
  readonly rowsPerStrip?: number;
  readonly tile?: number;
  readonly icc?: Uint8Array;
  readonly extra?: number;
  /** Byte padding in front of the file so the strip data lands at an odd absolute offset. */
  readonly oddPad?: boolean;
}

function lcg(seed: number) {
  let state = seed >>> 0;
  return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state >>> 8; };
}

function packBits(raw: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (let index = 0; index < raw.length;) {
    let run = 1;
    while (index + run < raw.length && run < 128 && raw[index + run] === raw[index]) run += 1;
    if (run >= 3) { out.push(257 - run, raw[index]!); index += run; continue; }
    const start = index;
    while (index < raw.length && index - start < 100 && !(raw[index] === raw[index + 1] && raw[index] === raw[index + 2])) index += 1;
    if (index === start) index += 1;
    out.push(index - start - 1, ...raw.subarray(start, index));
  }
  return Uint8Array.from(out);
}

function build(spec: Spec, seed: number): Uint8Array {
  const rand = lcg(seed);
  const { width, height, bits, samples } = spec;
  const bytesPer = bits / 8;
  const little = !spec.big;
  const chunkW = spec.tile ?? width;
  const chunkH = spec.tile ?? (spec.rowsPerStrip ?? height);
  const chunks: Uint8Array[] = [];
  for (let y0 = 0; y0 < height; y0 += chunkH) {
    for (let x0 = 0; x0 < width; x0 += chunkW) {
      const rows = spec.tile ? chunkH : Math.min(chunkH, height - y0);
      const raw = new Uint8Array(rows * chunkW * samples * bytesPer);
      const view = new DataView(raw.buffer);
      for (let y = 0; y < rows; y += 1) {
        const values: number[] = [];
        for (let index = 0; index < chunkW * samples; index += 1) {
          // Mix flat runs (to exercise PackBits runs) with noise, over the full sample range.
          const value = (rand() % 5 === 0 ? (rand() & 0xff) : 17 + (index >> 4)) * (bits === 16 ? 257 : 1) + (bits === 16 ? rand() % 3 : 0);
          values.push(value & (bits === 16 ? 0xffff : 0xff));
        }
        if (spec.predictor) {
          const mod = bits === 16 ? 0x10000 : 0x100;
          for (let index = values.length - 1; index >= samples; index -= 1) values[index] = (values[index]! - values[index - samples]! + mod) % mod;
        }
        values.forEach((value, index) => {
          if (bits === 8) raw[(y * chunkW * samples) + index] = value;
          else view.setUint16(((y * chunkW * samples) + index) * 2, value, little);
        });
      }
      chunks.push(spec.packBits ? packBits(raw) : raw);
    }
  }
  const tags: [number, number, number[]][] = [
    [256, 4, [width]], [257, 4, [height]], [258, 3, new Array<number>(samples).fill(bits)],
    [259, 3, [spec.packBits ? 32773 : 1]], [262, 3, [spec.photometric]], [277, 3, [samples]], [284, 3, [1]],
  ];
  if (spec.predictor) tags.push([317, 3, [2]]);
  if (spec.extra !== undefined) tags.push([338, 3, [spec.extra]]);
  if (spec.icc) tags.push([34675, 7, [...spec.icc]]);
  if (spec.tile) tags.push([322, 4, [spec.tile]], [323, 4, [spec.tile]]);
  else tags.push([278, 4, [chunkH]]);
  tags.push([spec.tile ? 324 : 273, 4, chunks.map(() => 0)], [spec.tile ? 325 : 279, 4, chunks.map((chunk) => chunk.length)]);
  tags.sort((a, b) => a[0] - b[0]);
  const pad = spec.oddPad ? 1 : 0;
  let cursor = 8 + 2 + tags.length * 12 + 4;
  const external = new Map<number, number>();
  for (const [tag, type, values] of tags) {
    const size = (type === 7 ? 1 : type === 3 ? 2 : 4) * values.length;
    if (size > 4) { external.set(tag, cursor); cursor += size; }
  }
  cursor += pad;
  const offsets: number[] = [];
  for (const chunk of chunks) { offsets.push(cursor); cursor += chunk.length; }
  tags.find((entry) => entry[0] === (spec.tile ? 324 : 273))![2] = offsets;
  const out = new Uint8Array(cursor);
  const view = new DataView(out.buffer);
  out.set(little ? [0x49, 0x49, 42, 0] : [0x4d, 0x4d, 0, 42]);
  view.setUint32(4, 8, little);
  view.setUint16(8, tags.length, little);
  tags.forEach(([tag, type, values], index) => {
    const at = 10 + index * 12;
    view.setUint16(at, tag, little); view.setUint16(at + 2, type, little); view.setUint32(at + 4, values.length, little);
    const target = external.get(tag) ?? at + 8;
    if (external.has(tag)) view.setUint32(at + 8, target, little);
    values.forEach((value, valueIndex) => {
      if (type === 7) out[target + valueIndex] = value;
      else if (type === 3) view.setUint16(target + valueIndex * 2, value, little);
      else view.setUint32(target + valueIndex * 4, value, little);
    });
  });
  chunks.forEach((chunk, index) => out.set(chunk, offsets[index]!));
  return out;
}

const P3ish = buildTestIccProfile({
  space: 'RGB ', curve: curvGamma(2.2),
  colorants: [[0.5151, 0.2412, -0.0011], [0.292, 0.692, 0.0419], [0.1571, 0.0666, 0.7841]],
});
const GREY_ICC = buildTestIccProfile({ space: 'GRAY', curve: curvGamma(1.8) });

const cases: [string, Spec][] = [
  ['rgb8 raw', { width: 37, height: 23, bits: 8, photometric: 2, samples: 3 }],
  ['rgba8 packbits strips', { width: 41, height: 29, bits: 8, photometric: 2, samples: 4, packBits: true, rowsPerStrip: 5 }],
  ['rgba8 unassociated extra', { width: 20, height: 9, bits: 8, photometric: 2, samples: 4, extra: 2 }],
  ['rgb8 predictor tiles', { width: 50, height: 35, bits: 8, photometric: 2, samples: 3, predictor: true, tile: 16 }],
  ['grey8 packbits', { width: 33, height: 21, bits: 8, photometric: 1, samples: 1, packBits: true }],
  ['grey+alpha8', { width: 17, height: 11, bits: 8, photometric: 1, samples: 2 }],
  ['rgb8 + P3 icc', { width: 45, height: 19, bits: 8, photometric: 2, samples: 3, icc: P3ish, packBits: true }],
  ['rgba8 + P3 icc', { width: 45, height: 19, bits: 8, photometric: 2, samples: 4, icc: P3ish }],
  ['grey8 + grey icc', { width: 45, height: 19, bits: 8, photometric: 1, samples: 1, icc: GREY_ICC }],
  ['rgb16 LE aligned', { width: 37, height: 23, bits: 16, photometric: 2, samples: 3 }],
  ['rgb16 LE odd offset', { width: 37, height: 23, bits: 16, photometric: 2, samples: 3, oddPad: true }],
  ['rgba16 BE packbits', { width: 41, height: 29, bits: 16, photometric: 2, samples: 4, big: true, packBits: true, rowsPerStrip: 7 }],
  ['rgb16 LE predictor', { width: 30, height: 13, bits: 16, photometric: 2, samples: 3, predictor: true }],
  ['rgb16 BE predictor tiles', { width: 50, height: 35, bits: 16, photometric: 2, samples: 3, big: true, predictor: true, tile: 16 }],
  ['grey16 BE', { width: 33, height: 21, bits: 16, photometric: 1, samples: 1, big: true }],
  ['rgb16 + P3 icc', { width: 45, height: 19, bits: 16, photometric: 2, samples: 3, icc: P3ish, packBits: true }],
  ['rgba16 + P3 icc', { width: 45, height: 19, bits: 16, photometric: 2, samples: 4, icc: P3ish, big: true }],
];

describe('decodeTiff fast path parity with the general path', () => {
  it.each(cases)('%s is byte-identical', (_name, spec) => {
    const file = build(spec, 7 + spec.width);
    const before = tiffFastPathStats.chunks;
    const fast = decodeTiff(file);
    expect(tiffFastPathStats.chunks, 'the fast path ran').toBeGreaterThan(before);
    const reference = decodeTiffReference(file);
    expect(fast.width).toBe(reference.width);
    expect(fast.height).toBe(reference.height);
    expect(fast.colourProfile).toBe(reference.colourProfile);
    expect(fast.sourceBitsPerSample).toBe(reference.sourceBitsPerSample);
    let worst = 0;
    for (let index = 0; index < fast.data.length; index += 1) worst = Math.max(worst, Math.abs(fast.data[index]! - reference.data[index]!));
    expect(worst).toBe(0);
  });

  it('leaves associated alpha to the general path', () => {
    const before = tiffFastPathStats.chunks;
    decodeTiff(build({ width: 8, height: 4, bits: 16, photometric: 2, samples: 4, extra: 1 }, 3));
    expect(tiffFastPathStats.chunks).toBe(before);
  });
});

describe('decodePackBits', () => {
  it('allocates no per-packet views', () => {
    const raw = new Uint8Array(4096).map((_, index) => (index % 7 === 0 ? 5 : index & 0xff));
    const encoded = packBits(raw);
    const spy = vi.spyOn(Uint8Array.prototype, 'subarray');
    try {
      const decoded = decodePackBits(encoded, raw.length);
      expect(Array.from(decoded)).toEqual(Array.from(raw));
      expect(spy.mock.calls.length).toBe(0);
    } finally {
      spy.mockRestore();
    }
  });
});
