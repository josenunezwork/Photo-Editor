/**
 * Regenerates the synthetic format corpus in `tests/fixtures/formats/`.
 *
 *   npx vite-node scripts/formats/makeCorpus.ts
 *
 * macOS only: HEIC, TIFF, AVIF, CMYK and profiled JPEGs come from `sips`, lossless
 * WebP from `cwebp`. Every file encodes the generated quadrant pattern in
 * `pattern.ts`; nothing here reads a photograph.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { zlibSync } from 'fflate';
import { crc32 } from 'node:zlib';
import { writePsd } from 'ag-psd';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { PATTERN_HEIGHT, PATTERN_WIDTH, patternRgba } from './pattern';

const OUT = resolve(import.meta.dirname, '../../tests/fixtures/formats');
const PROFILES = '/System/Library/ColorSync/Profiles';

function sips(args: string[]): void {
  execFileSync('sips', args, { stdio: 'ignore' });
}

function pngChunk(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + body.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, body.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(body, 8);
  view.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)) >>> 0);
  return out;
}

/** RGBA 16-bit PNG; each 8-bit value v is widened to v * 257 so it decodes back exactly. */
function png16(width: number, height: number, rgba8: Uint8Array): Uint8Array {
  const ihdr = new Uint8Array(13);
  const header = new DataView(ihdr.buffer);
  header.setUint32(0, width); header.setUint32(4, height);
  ihdr[8] = 16; ihdr[9] = 6;
  const raw = new Uint8Array(height * (1 + width * 8));
  for (let y = 0; y < height; y += 1) {
    const row = y * (1 + width * 8);
    for (let i = 0; i < width * 4; i += 1) {
      const v = rgba8[y * width * 4 + i] * 257;
      raw[row + 1 + i * 2] = v >> 8;
      raw[row + 2 + i * 2] = v & 255;
    }
  }
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', ihdr), pngChunk('IDAT', zlibSync(raw)), pngChunk('IEND', new Uint8Array())];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

/** Inserts a minimal little-endian EXIF APP1 carrying only Orientation right after the JPEG SOI. */
function withExifOrientation(jpeg: Uint8Array, orientation: number): Uint8Array {
  const tiff = [0x49, 0x49, 0x2a, 0x00, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0, 0, 0, 0, 0];
  const payload = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  const length = payload.length + 2;
  const app1 = new Uint8Array([0xff, 0xe1, length >> 8, length & 255, ...payload]);
  const out = new Uint8Array(jpeg.length + app1.length);
  out.set(jpeg.subarray(0, 2));
  out.set(app1, 2);
  out.set(jpeg.subarray(2), 2 + app1.length);
  return out;
}

function main(): void {
  if (process.platform !== 'darwin') throw new Error('The format corpus is generated with macOS sips.');
  mkdirSync(OUT, { recursive: true });
  const work = mkdtempSync(join(tmpdir(), 'formats-corpus-'));
  try {
    const width = PATTERN_WIDTH;
    const height = PATTERN_HEIGHT;
    const rgba = patternRgba();
    const basePng = join(work, 'base.png');
    writeFileSync(basePng, encodeRgba8Png({ width, height, data: rgba }, { level: 9 }));
    const out = (name: string) => join(OUT, name);

    writeFileSync(out('png-8bit.png'), readFileSync(basePng));
    writeFileSync(out('png-16bit.png'), png16(width, height, rgba));
    sips(['-m', `${PROFILES}/Display P3.icc`, basePng, '--out', out('png-display-p3.png')]);
    sips(['-s', 'format', 'jpeg', '-s', 'formatOptions', '90', basePng, '--out', out('jpeg-srgb.jpg')]);
    sips(['-s', 'format', 'jpeg', '-s', 'formatOptions', '90', '-m', `${PROFILES}/AdobeRGB1998.icc`, basePng, '--out', out('jpeg-adobergb.jpg')]);
    // sips refuses a CMYK match straight from RGBA PNG; go through an opaque RGB JPEG and TIFF first.
    const rgbJpeg = join(work, 'rgb.jpg');
    const rgbTiff = join(work, 'rgb.tif');
    sips(['-s', 'format', 'jpeg', '-s', 'formatOptions', '95', basePng, '--out', rgbJpeg]);
    sips(['-s', 'format', 'tiff', rgbJpeg, '--out', rgbTiff]);
    sips(['-m', `${PROFILES}/Generic CMYK Profile.icc`, rgbJpeg, '--out', out('jpeg-cmyk.jpg')]);
    sips(['-m', `${PROFILES}/Generic CMYK Profile.icc`, rgbTiff, '--out', out('tiff-cmyk.tif')]);
    // Stored rotated 90° counter-clockwise; orientation 6 tells a reader to turn it back clockwise.
    const portrait = join(work, 'portrait.jpg');
    sips(['-s', 'format', 'jpeg', '-s', 'formatOptions', '90', '-r', '270', basePng, '--out', portrait]);
    writeFileSync(out('jpeg-exif-rotate90.jpg'), withExifOrientation(readFileSync(portrait), 6));
    execFileSync('cwebp', ['-quiet', '-lossless', basePng, '-o', out('webp-lossless.webp')]);
    sips(['-s', 'format', 'avif', basePng, '--out', out('avif.avif')]);
    sips(['-s', 'format', 'heic', basePng, '--out', out('heic.heic')]);
    sips(['-s', 'format', 'tiff', basePng, '--out', out('tiff-rgb.tif')]);
    sips(['-s', 'format', 'tiff', '-s', 'formatOptions', 'lzw', basePng, '--out', out('tiff-lzw.tif')]);

    // Two layers: the full pattern, and a copy of its top-right quadrant on top, so the composite is the pattern.
    const qw = width / 2;
    const qh = height / 2;
    const quadrant = new Uint8ClampedArray(qw * qh * 4);
    for (let y = 0; y < qh; y += 1) quadrant.set(rgba.subarray((y * width + qw) * 4, (y * width + width) * 4), y * qw * 4);
    const psd = writePsd({
      width, height,
      imageData: { width, height, data: new Uint8ClampedArray(rgba) },
      children: [
        { name: 'Pattern', top: 0, left: 0, imageData: { width, height, data: new Uint8ClampedArray(rgba) } },
        { name: 'Corner', top: 0, left: qw, imageData: { width: qw, height: qh, data: quadrant } },
      ],
    }, { generateThumbnail: false });
    writeFileSync(out('psd-layered.psd'), new Uint8Array(psd));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

main();
