import { zlibSync } from 'fflate';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';

import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { canDecodePngWithoutColorConversion, decodePngPixels, decodeRgba8Png } from './pngDecoder';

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
