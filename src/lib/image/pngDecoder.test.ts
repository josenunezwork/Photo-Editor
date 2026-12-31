import { zlibSync } from 'fflate';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';

import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { canDecodePngWithoutColorConversion, decodePngPixels, decodeRgba8Png, canDecodePng16WithoutColorConversion, decodePngPixels16 } from './pngDecoder';
import { PngDecodeError } from './pngPixels';

function chunk(type: string, payload: Uint8Array): Uint8Array {
  const result = new Uint8Array(payload.length + 12);
  const view = new DataView(result.buffer);
  view.setUint32(0, payload.length);
  result.set(Array.from(type, (character) => character.charCodeAt(0)), 4);
  result.set(payload, 8);
  let crc = 0xffffffff;
  for (const byte of result.subarray(4, -4)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  view.setUint32(result.length - 4, (crc ^ 0xffffffff) >>> 0);
  return result;
}

const pixels = { width: 2, height: 1, data: Uint8Array.from([200, 100, 37, 0, 17, 233, 91, 1]) };
const encoded = encodeRgba8Png(pixels);
const header = encoded.slice(16, 29);
const signature = encoded.slice(0, 8);
const end = chunk('IEND', new Uint8Array());
const imageData = chunk('IDAT', zlibSync(Uint8Array.from([0, ...pixels.data])));
function png(...chunks: Uint8Array[]): Uint8Array {
  return Uint8Array.from([...signature, ...chunks.flatMap((part) => [...part])]);
}
function normal(...middle: Uint8Array[]): Uint8Array {
  return png(chunk('IHDR', header), ...middle, end);
}

describe('exact native RGBA8 PNG decoding', () => {
  it.each([0, 1, 2, 3, 4])('reverses independently encoded filter %i, including hidden RGB', async (filterType) => {
    const data = Buffer.from(Array.from({ length: 7 * 5 * 4 }, (_, index) => (index * 73 + Math.floor(index / 17) * 41) % 256));
    const source = new PNG({ width: 7, height: 5 });
    source.data = data;
    const bytes = PNG.sync.write(source, { filterType });
    const result = await decodeRgba8Png(bytes);
    expect(result).toEqual({ width: 7, height: 5, data: new Uint8Array(data) });
  });

  it('accepts consecutive split IDAT data and a Uint8Array view', async () => {
    const compressed = zlibSync(Uint8Array.from([0, ...pixels.data]));
    const bytes = normal(chunk('IDAT', compressed.subarray(0, 3)), chunk('IDAT', compressed.subarray(3)));
    const padded = Uint8Array.from([99, ...bytes, 99]);
    expect(await decodeRgba8Png(padded.subarray(1, -1))).toEqual(pixels);
  });

  it.each([[8, 16], [10, 1], [11, 1], [12, 1]])('rejects unsupported header field %i', async (offset, value) => {
    const changed = header.slice();
    changed[offset] = value;
    await expect(decodeRgba8Png(png(chunk('IHDR', changed), imageData, end))).rejects.toThrow('Expected a non-interlaced');
  });
  it('rejects an invalid PNG signature', async () => {
    const changed = encoded.slice();
    changed[0] = 0;
    await expect(decodeRgba8Png(changed)).rejects.toThrow('Expected a non-interlaced');
  });

  const malformed: [string, () => Uint8Array, string][] = [
    ['format', () => { const rgb = header.slice(); rgb[9] = 2; return png(chunk('IHDR', rgb), imageData, end); }, 'Expected a non-interlaced'],
    ['chunk header truncation', () => png(chunk('IHDR', header), Uint8Array.of(1)), 'Truncated PNG chunk'],
    ['header ordering', () => png(chunk('JHDR', header), imageData, end), 'header must be first'],
    ['chunk payload truncation', () => png(chunk('IHDR', header), imageData.slice(0, -1)), 'Truncated PNG chunk'],
    ['checksum', () => { const bytes = encoded.slice(); bytes[29] ^= 1; return bytes; }, 'checksum'],
    ['duplicate header', () => png(chunk('IHDR', header), chunk('IHDR', header), imageData, end), 'Invalid PNG header'],
    ['header length', () => png(chunk('IHDR', Uint8Array.from([...header, 0])), imageData, end), 'Invalid PNG header'],
    ['nonconsecutive data', () => normal(imageData, chunk('tEXt', Uint8Array.of(0)), imageData), 'consecutive'],
    ['end payload', () => png(chunk('IHDR', header), imageData, chunk('IEND', Uint8Array.of(0))), 'Invalid PNG end'],
    ['trailing chunk', () => png(chunk('IHDR', header), imageData, end, end), 'Invalid PNG end'],
    ['critical chunk', () => normal(chunk('NOPE', new Uint8Array()), imageData), 'critical PNG chunk'],
    ['missing end', () => png(chunk('IHDR', header), imageData), 'incomplete'],
    ['missing data', () => normal(), 'incomplete'],
    ['inflated overflow', () => normal(chunk('IDAT', zlibSync(new Uint8Array(10)))), 'exceeds its dimensions'],
    ['inflated underflow', () => normal(chunk('IDAT', zlibSync(new Uint8Array(8)))), 'does not match its dimensions'],
    ['filter', () => normal(chunk('IDAT', zlibSync(Uint8Array.from([5, ...pixels.data])))), 'scanline filter'],
    ['dimensions', () => { const huge = header.slice(); new DataView(huge.buffer).setUint32(0, 0x7fffffff); return png(chunk('IHDR', huge), imageData, end); }, 'dimensions exceed'],
  ];
  it.each(malformed)('rejects invalid %s', async (_name, make, message) => {
    await expect(decodeRgba8Png(make())).rejects.toThrow(message);
  });

  it.each(['checksum', 'trailing', 'truncated'])('rejects invalid zlib %s even with a valid PNG CRC', async (fault) => {
    const data = zlibSync(Uint8Array.from([0, ...pixels.data]));
    const changed = fault === 'trailing' ? Uint8Array.from([...data, 1]) : fault === 'truncated' ? data.slice(0, -1) : data.slice();
    if (fault === 'checksum') changed[changed.length - 1] ^= 1;
    await expect(decodeRgba8Png(normal(chunk('IDAT', changed)))).rejects.toThrow();
  });

  it('opens a photo with bytes left behind its end, which the archive reader still refuses', async () => {
    const cropped = Uint8Array.from([...encoded, ...chunk('iCCP', Uint8Array.of(0)), 1, 2, 3]);
    expect(canDecodePngWithoutColorConversion(cropped)).toBe(true);
    expect(await decodePngPixels(cropped)).toEqual(pixels);
    await expect(decodeRgba8Png(cropped)).rejects.toThrow('Invalid PNG end');
  });

  it('only bypasses browser color and orientation conversion for compatible PNGs', () => {
    expect(canDecodePngWithoutColorConversion(encoded)).toBe(true);
    for (const type of ['iCCP', 'gAMA', 'cHRM', 'cICP', 'eXIf', 'acTL']) {
      expect(canDecodePngWithoutColorConversion(normal(chunk(type, Uint8Array.of(0)), imageData)), type).toBe(false);
    }
    expect(canDecodePngWithoutColorConversion(new Uint8Array())).toBe(false);
  });

  it('refuses a few bytes of image data under a huge declared size before allocating its buffers', async () => {
    const huge = header.slice();
    new DataView(huge.buffer).setUint32(0, 8192);
    new DataView(huge.buffer).setUint32(4, 8192);
    const bytes = png(chunk('IHDR', huge), imageData, end);
    const allocated: number[] = [];
    const Original = globalThis.Uint8Array;
    globalThis.Uint8Array = new Proxy(Original, {
      construct(target, args: unknown[], newTarget) {
        if (typeof args[0] === 'number') allocated.push(args[0]);
        return Reflect.construct(target, args, newTarget) as object;
      },
    });
    try {
      await expect(decodePngPixels(bytes)).rejects.toThrow('PNG image data is too short for its dimensions.');
    } finally {
      globalThis.Uint8Array = Original;
    }
    expect(Math.max(0, ...allocated)).toBeLessThan(1024 * 1024);
  });
});

describe('pngDecoder.deep', () => {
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
});
