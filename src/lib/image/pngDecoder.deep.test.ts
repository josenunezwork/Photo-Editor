import { zlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import {
  PngDecodeError,
  canDecodePng16WithoutColorConversion,
  canDecodePngWithoutColorConversion,
  decodePngPixels,
  decodePngPixels16,
} from './pngDecoder';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]!) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function encodeSyntheticPng16(options: {
  width: number;
  height: number;
  colorType: 0 | 2 | 4 | 6;
  samples: Uint16Array;
  filterType?: 0 | 1 | 2 | 3 | 4;
  interlace?: 0 | 1;
  extraChunks?: Array<{ type: string; data: Uint8Array }>;
}): Uint8Array {
  const { width, height, colorType, samples } = options;
  const channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 4 ? 2 : 4;
  const filter = options.filterType ?? 0;
  const interlace = options.interlace ?? 0;
  const unit = channels * 2;

  const paeth = (a: number, b: number, c: number) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };

  const passes = interlace === 1
    ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]]
    : [[0, 0, 1, 1]];
  const scanlines: number[] = [];
  for (const [x0, y0, xs, ys] of passes) {
    const pw = Math.ceil(Math.max(0, width - x0!) / xs!);
    const ph = Math.ceil(Math.max(0, height - y0!) / ys!);
    if (pw === 0 || ph === 0) continue;
    const rowBytes = pw * unit;
    let prev = new Uint8Array(rowBytes);
    for (let py = 0; py < ph; py += 1) {
      const curr = new Uint8Array(rowBytes);
      const sy = y0! + py * ys!;
      for (let px = 0; px < pw; px += 1) {
        const sx = x0! + px * xs!;
        const srcIdx = (sy * width + sx) * channels;
        for (let c = 0; c < channels; c += 1) {
          const val = samples[srcIdx + c]!;
          curr[px * unit + c * 2] = (val >>> 8) & 0xff;
          curr[px * unit + c * 2 + 1] = val & 0xff;
        }
      }
      scanlines.push(filter);
      for (let i = 0; i < rowBytes; i += 1) {
        const raw = curr[i]!;
        const left = i >= unit ? curr[i - unit]! : 0;
        const up = py > 0 ? prev[i]! : 0;
        const ul = py > 0 && i >= unit ? prev[i - unit]! : 0;
        const f = filter === 0 ? raw
          : filter === 1 ? (raw - left) & 0xff
          : filter === 2 ? (raw - up) & 0xff
          : filter === 3 ? (raw - ((left + up) >>> 1)) & 0xff
          : (raw - paeth(left, up, ul)) & 0xff;
        scanlines.push(f);
      }
      prev = curr;
    }
  }

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width);
  ihdrView.setUint32(4, height);
  ihdr[8] = 16;
  ihdr[9] = colorType;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = interlace;

  const chunks = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    ...(options.extraChunks ?? []).map(ch => pngChunk(ch.type, ch.data)),
    pngChunk('IDAT', zlibSync(new Uint8Array(scanlines))),
    pngChunk('IEND', new Uint8Array(0)),
  ];
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.length; }
  return out;
}

describe('16-bit PNG deep decoder (opt-in)', () => {
  it('keeps default 8-bit gate and decoder refusing 16-bit PNGs unchanged', async () => {
    const png16 = encodeSyntheticPng16({
      width: 4, height: 2, colorType: 6, samples: new Uint16Array(4 * 2 * 4).fill(32_768),
    });
    expect(canDecodePngWithoutColorConversion(png16)).toBe(false);
    expect(canDecodePng16WithoutColorConversion(png16)).toBe(true);
    await expect(decodePngPixels(png16)).rejects.toThrow(PngDecodeError);
  });

  it('rejects colour-tagged 16-bit PNGs in canDecodePng16WithoutColorConversion', () => {
    const tagged = encodeSyntheticPng16({
      width: 2, height: 2, colorType: 2, samples: new Uint16Array(2 * 2 * 3).fill(10_000),
      extraChunks: [{ type: 'gAMA', data: new Uint8Array([0, 0, 0xb1, 0x8f]) }],
    });
    expect(canDecodePng16WithoutColorConversion(tagged)).toBe(false);
  });

  it('round-trips 16-bit RGBA, RGB, greyscale, and greyscale+alpha across all 5 filters and Adam7 interlacing', async () => {
    const width = 17;
    const height = 11;
    const rgbaSamples = new Uint16Array(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
      rgbaSamples[i * 4] = (i * 257 + 13) & 0xffff;
      rgbaSamples[i * 4 + 1] = (i * 193 + 99) & 0xffff;
      rgbaSamples[i * 4 + 2] = (65_535 - i * 111) & 0xffff;
      rgbaSamples[i * 4 + 3] = (i % 5 === 0) ? 12_345 : 65_535;
    }
    for (const filterType of [0, 1, 2, 3, 4] as const) {
      for (const interlace of [0, 1] as const) {
        const bytes = encodeSyntheticPng16({ width, height, colorType: 6, samples: rgbaSamples, filterType, interlace });
        const decoded = await decodePngPixels16(bytes);
        expect(decoded.width).toBe(width);
        expect(decoded.height).toBe(height);
        expect(decoded.data).toEqual(rgbaSamples);
      }
    }

    // RGB16 with tRNS key
    const rgbSamples = new Uint16Array([1000, 2000, 3000, 4000, 5000, 6000]);
    const trns = new Uint8Array([1000 >> 8, 1000 & 0xff, 2000 >> 8, 2000 & 0xff, 3000 >> 8, 3000 & 0xff]);
    const rgbPng = encodeSyntheticPng16({
      width: 2, height: 1, colorType: 2, samples: rgbSamples, extraChunks: [{ type: 'tRNS', data: trns }],
    });
    const rgbOut = await decodePngPixels16(rgbPng);
    expect(Array.from(rgbOut.data)).toEqual([1000, 2000, 3000, 0, 4000, 5000, 6000, 65_535]);

    // Greyscale 16 + GA16
    const greyPng = encodeSyntheticPng16({ width: 2, height: 1, colorType: 0, samples: new Uint16Array([1234, 54321]) });
    expect(Array.from((await decodePngPixels16(greyPng)).data)).toEqual([1234, 1234, 1234, 65_535, 54321, 54321, 54321, 65_535]);
    const gaPng = encodeSyntheticPng16({ width: 2, height: 1, colorType: 4, samples: new Uint16Array([100, 200, 300, 400]) });
    expect(Array.from((await decodePngPixels16(gaPng)).data)).toEqual([100, 100, 100, 200, 300, 300, 300, 400]);
  });

  it('rejects tampered CRC and truncated 16-bit PNGs', async () => {
    const png = encodeSyntheticPng16({ width: 4, height: 4, colorType: 6, samples: new Uint16Array(4 * 4 * 4).fill(777) });
    const badCrc = png.slice();
    badCrc[badCrc.length - 13] ^= 1;
    await expect(decodePngPixels16(badCrc)).rejects.toThrow(PngDecodeError);
    await expect(decodePngPixels16(png.subarray(0, png.length - 8))).rejects.toThrow(PngDecodeError);
  });
});
