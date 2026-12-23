import { deflateSync } from 'node:zlib';
import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';
import { SPACES, buildIccProfile } from '../bench/compat/colour';
import { iccSegment, insertJpegSegments, writePng } from '../bench/compat/writers';
import { crc32 } from '../graphicsPack/decode';
import { decodeSource } from './decode';
import { readPng } from './sourceGuard';

const chunk = (type: string, body: Uint8Array): Buffer => {
  const out = Buffer.alloc(12 + body.length);
  out.writeUInt32BE(body.length); out.write(type, 4, 'latin1'); out.set(body, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
  return out;
};
const header = (side: number, interlace: number): Buffer => {
  const body = Buffer.alloc(13);
  body.writeUInt32BE(side); body.writeUInt32BE(side, 4); body.set([8, 2, 0, 0, interlace], 8);
  return chunk('IHDR', body);
};
const png = (raw: Uint8Array, ...headers: Buffer[]): Buffer => Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), ...headers, chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array(0)),
]);
const side = 13;
const colour = (x: number, y: number): number[] => [x * 19, y * 19, (x * y) % 256];
const reason = (bytes: Uint8Array): string => { const result = decodeSource(bytes); return result.ok ? 'decoded' : result.reason; };
const pixels = (bytes: Uint8Array): Uint8Array => { const result = decodeSource(bytes); if (!result.ok) throw new Error(result.reason); return result.source.rgba; };

describe('files that ask the decoders for too much', () => {
  it('refuses PNGs whose second header or interlaced data exceeds the first header, for photos and masks alike', () => {
    for (const bytes of [png(new Uint8Array(64 * 193), header(8, 0), header(64, 0)), png(new Uint8Array(1 << 20), header(8, 1))]) {
      expect(reason(bytes)).toContain('photo-unsafe');
      expect(() => readPng(bytes)).toThrow('photo-unsafe');
    }
    expect(() => readPng(png(new Uint8Array(9), header(60_000, 0)))).toThrow('too-large');
  });

  it('refuses a PNG whose colour profile unpacks past the 16 MiB a profile may take', () => {
    const profile = chunk('iCCP', Buffer.concat([Buffer.from('x\0\0', 'latin1'), deflateSync(Buffer.alloc((16 << 20) + 1))]));
    expect(reason(png(new Uint8Array(8 * 25), header(8, 0), profile))).toContain('photo-unsafe');
  });

  it('refuses a PNG that lacks some of its rows instead of filling them from memory', () => {
    expect(reason(png(new Uint8Array(1500 * 9001), header(3000, 0)))).toContain('photo-unsafe');
  });

  it('still decodes an ordinary interlaced PNG exactly', () => {
    const raw: number[] = [];
    for (const [x0, y0, dx, dy] of [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] as const) {
      for (let y = y0; y < side; y += dy) { raw.push(0); for (let x = x0; x < side; x += dx) raw.push(...colour(x, y)); }
    }
    const rgba = pixels(png(Uint8Array.from(raw), header(side, 1)));
    for (let i = 0; i < side * side; i++) expect([...rgba.subarray(i * 4, i * 4 + 4)]).toEqual([...colour(i % side, Math.floor(i / side)), 255]);
  });

  it('refuses a JPEG with thousands of scans and takes one with thirty', () => {
    const segment = (marker: number, body: number[]) => [0xff, marker, 0, body.length + 2, ...body];
    const oneCode = [1, ...Array<number>(15).fill(0)];
    // One grey block: a DC scan, then AC scans that each say "nothing to add".
    const withScans = (count: number) => Uint8Array.from([0xff, 0xd8, ...segment(0xdb, [0, ...Array<number>(64).fill(8)]), ...segment(0xc2, [8, 0, 8, 0, 8, 1, 1, 0x11, 0]),
      ...segment(0xc4, [0, ...oneCode, 0]), ...segment(0xc4, [0x10, ...oneCode, 0]), ...segment(0xda, [1, 1, 0, 0, 0, 0]), 0x7f,
      ...Array.from({ length: count }, () => [...segment(0xda, [1, 1, 0, 1, 63, 0]), 0x7f]).flat(), 0xff, 0xd9]);
    expect(reason(withScans(30))).toBe('decoded');
    expect(reason(withScans(3000))).toContain('photo-unsafe');
  });
});

describe('colour named without a profile', () => {
  const size = 16, samples = new Uint8Array(size * size * 4).map((_, i) => [40, 160, 70, 255][i % 4]!);
  const spec = { width: size, height: size, bitDepth: 8 as const, colorType: 6 as const, samples };
  const plain = new Uint8Array(jpeg.encode({ data: Buffer.from(samples), width: size, height: size }, 95).data);
  /** Every pixel within one level: two routes to the same profile round differently. */
  const near = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]!) <= 1);

  it('converts a PNG that gives only its primaries as the same photo with a profile', () => {
    const chrm = (values: number[]): Uint8Array => { const body = Buffer.alloc(32); values.forEach((v, i) => body.writeUInt32BE(v, i * 4)); const file = writePng(spec); return Buffer.concat([file.subarray(0, 33), chunk('cHRM', body), file.subarray(33)]); };
    const tagged = pixels(writePng({ ...spec, iccProfile: { name: 'P3', bytes: buildIccProfile(SPACES['display-p3']) } }));
    expect(near(pixels(chrm([31270, 32900, 68000, 32000, 26500, 69000, 15000, 6000])), tagged)).toBe(true);
    expect(near(tagged, samples)).toBe(false);
    expect(pixels(chrm([31270, 32900, 64000, 33000, 30000, 60000, 15000, 6000]))).toEqual(samples);
  });

  it('converts a JPEG that says Adobe RGB only in EXIF, and leaves "uncalibrated" alone', () => {
    const exif = (space: number, index: string): Uint8Array => {
      const tiff = Buffer.alloc(72); tiff.write('MM\0*', 0, 'latin1');
      const entry = (at: number, tag: number, type: number, value: number) => { tiff.writeUInt16BE(tag, at); tiff.writeUInt16BE(type, at + 2); tiff.writeUInt32BE(1, at + 4); if (type === 3) tiff.writeUInt16BE(value, at + 8); else tiff.writeUInt32BE(value, at + 8); };
      tiff.writeUInt32BE(8, 4); tiff.writeUInt16BE(1, 8); entry(10, 0x8769, 4, 26);
      tiff.writeUInt16BE(2, 26); entry(28, 0xa001, 3, space); entry(40, 0xa005, 4, 56);
      tiff.writeUInt16BE(1, 56); entry(58, 1, 2, 0); tiff.write(index, 66, 'latin1');
      return Buffer.concat([Buffer.from([0xff, 0xe1, 0, 80]), Buffer.from('Exif\0\0', 'latin1'), tiff]);
    };
    const tagged = pixels(insertJpegSegments(plain, [iccSegment(buildIccProfile(SPACES['adobe-rgb-1998']))]));
    expect(near(tagged, pixels(plain))).toBe(false);
    for (const segment of [exif(2, 'R98'), exif(0xffff, 'R03')]) expect(near(pixels(insertJpegSegments(plain, [segment])), tagged)).toBe(true);
    for (const segment of [exif(0xffff, 'R98'), exif(1, 'R98')]) expect(pixels(insertJpegSegments(plain, [segment]))).toEqual(pixels(plain));
  });

  it('holds colour it cannot convert instead of reading it as sRGB', () => {
    expect(reason(writePng({ ...spec, cicp: [9, 16, 0, 1] }))).toContain('colour-space-unsupported');
    const profile = (space: 'display-p3' | 'adobe-rgb-1998') => iccSegment(buildIccProfile(SPACES[space]));
    expect(reason(insertJpegSegments(plain, [profile('display-p3'), profile('adobe-rgb-1998')]))).toContain('colour-profile-conflicting');
  });
});
