/**
 * Regenerates `tests/fixtures/compat/` from the procedural chart. The committed files are the source
 * of truth; rerun only to change the corpus, then review the manifest diff.
 *
 *   npx vite-node scripts/bench/compat/makeCorpus.ts
 *
 * Needs: cjpeg (libjpeg-turbo), tiffcp (libtiff), heif-enc (libheif), avifenc (libavif),
 * cwebp (libwebp), and Python 3 with Pillow. Tool versions are written into the manifest.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { writePsd, type Psd } from 'ag-psd';
import { strToU8, zipSync } from 'fflate';

import {
  CHART_HEIGHT, CHART_WIDTH, SAMPLE_RADIUS, flattenOverWhite, makeChart, mapPixels, quantize, sampleFloat, samplePoints,
  storeForOrientation, toGrey, toRgba16, toRgba8, type FloatImage,
} from './chart';
import { SPACES, buildIccProfile, srgbToLinear, srgbToSpace, type RgbSpace } from './colour';
import { refuseHeldOutPath, validateManifest, type CompatCategory, type CompatEntry, type CompatManifest, type ExpectedSample } from './manifest';
import { exifOrientationSegment, iccSegment, insertJpegSegments, writeBmp, writeFlatPsd, writePng, writePnm, writeTiff } from './writers';

const ROOT = resolve(import.meta.dirname, '../../..');
const CORPUS_DIR = join(ROOT, 'tests/fixtures/compat');
const WORK_DIR = join(ROOT, '.tmp/bench/compat/work');
const PYTHON = process.env.COMPAT_PYTHON ?? '/opt/homebrew/bin/python3.14';

/** Tolerances (CIEDE2000 on RGB; absolute 0..255 on alpha). See docs/agents/compat-corpus.md. */
const TOL = {
  lossless: { maxDeltaE: 1.5, maxAlphaDelta: 3 },
  managed: { maxDeltaE: 2, maxAlphaDelta: 3 },
  jpeg: { maxDeltaE: 3, maxAlphaDelta: 3 },
  lossy: { maxDeltaE: 4, maxAlphaDelta: 8 },
} as const;

function run(cmd: string, args: readonly string[]): string {
  for (const a of args) refuseHeldOutPath(a);
  return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function firstLine(cmd: string, args: readonly string[]): string {
  // Tools print their version on stdout or stderr, and some exit non-zero after printing it.
  const result = spawnSync(cmd, args, { encoding: 'utf8' });
  const text = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  return text.split('\n').map((l) => l.trim()).find((l) => /\d+\.\d+/.test(l)) ?? 'unknown';
}

function toolVersions(): Record<string, string> {
  const require = createRequire(import.meta.url);
  const pkg = (name: string) => (require(`${name}/package.json`) as { version: string }).version;
  return {
    node: process.version,
    'ag-psd': pkg('ag-psd'),
    fflate: pkg('fflate'),
    cjpeg: firstLine('cjpeg', ['-version']),
    tiffcp: firstLine('tiffcp', []).replace(/^.*?(LIBTIFF)/, '$1'),
    'heif-enc': firstLine('heif-enc', ['--version']),
    avifenc: firstLine('avifenc', ['--version']),
    cwebp: firstLine('cwebp', ['-version']),
    pillow: firstLine(PYTHON, [join(import.meta.dirname, 'pilEncode.py'), 'version']),
  };
}

function expectedSamples(display: FloatImage): ExpectedSample[] {
  return samplePoints().map((p) => {
    const v = sampleFloat(display, p);
    return { id: p.id, x: p.x, y: p.y, rgba: [r2(v[0]), r2(v[1]), r2(v[2]), r2(v[3])] as const };
  });
}

const r2 = (v: number) => Math.round(v * 100) / 100;

interface Built {
  readonly file: string;
  readonly category: CompatCategory;
  readonly description: string;
  readonly tool: string;
  readonly bytes: Uint8Array;
  /** What a correct decoder shows, in sRGB, at display orientation. */
  readonly display: FloatImage;
  readonly tol: { maxDeltaE: number; maxAlphaDelta: number };
  readonly minLayers?: number;
}

function inSpace(image: FloatImage, space: RgbSpace): FloatImage {
  return mapPixels(image, (r, g, b, a) => {
    const [x, y, z] = srgbToSpace([r, g, b], space);
    return [x, y, z, a];
  });
}

function channelsOf(rgba: Uint8Array | Uint16Array, count: number, pick: readonly number[]): Uint8Array | Uint16Array {
  const out = rgba instanceof Uint16Array ? new Uint16Array((rgba.length / 4) * count) : new Uint8Array((rgba.length / 4) * count);
  for (let i = 0; i < rgba.length / 4; i += 1) for (let c = 0; c < count; c += 1) out[i * count + c] = rgba[i * 4 + pick[c]!]!;
  return out;
}

function planes(rgba: Uint8Array | Uint16Array, pick: readonly number[]): (Uint8Array | Uint16Array)[] {
  return pick.map((c) => {
    const out = rgba instanceof Uint16Array ? new Uint16Array(rgba.length / 4) : new Uint8Array(rgba.length / 4);
    for (let i = 0; i < out.length; i += 1) out[i] = rgba[i * 4 + c]!;
    return out;
  });
}

/** Naive CMYK (ink amounts 0..1) whose naive decode R = (1-C)(1-K) returns the sRGB value exactly. */
function toCmyk(image: FloatImage): Float64Array {
  const out = new Float64Array(image.data.length);
  for (let i = 0; i < out.length; i += 4) {
    const [r, g, b] = [image.data[i]!, image.data[i + 1]!, image.data[i + 2]!];
    const k = 1 - Math.max(r, g, b);
    const d = 1 - k;
    out[i] = d <= 0 ? 0 : (1 - r - k) / d;
    out[i + 1] = d <= 0 ? 0 : (1 - g - k) / d;
    out[i + 2] = d <= 0 ? 0 : (1 - b - k) / d;
    out[i + 3] = k;
  }
  return out;
}

const bytesOf = (values: Float64Array, max: 255, invert: boolean) => Uint8Array.from(values, (v) => Math.round((invert ? 1 - v : v) * max));

/** Quantizes to a 6x6x6 cube, keeping alpha; returns indices + palette (+ tRNS). */
function paletteOf(image: FloatImage): { display: FloatImage; indices: Uint8Array; palette: Uint8Array; trns: Uint8Array } {
  const q = (v: number) => Math.round(v * 5) * 51;
  const colours = new Map<string, number>();
  const list: [number, number, number, number][] = [];
  const indices = new Uint8Array(image.width * image.height);
  const display = new Float64Array(image.data.length);
  for (let i = 0; i < indices.length; i += 1) {
    const c: [number, number, number, number] = [q(image.data[i * 4]!), q(image.data[i * 4 + 1]!), q(image.data[i * 4 + 2]!), Math.round(image.data[i * 4 + 3]! * 255)];
    const key = c.join(',');
    let index = colours.get(key);
    if (index === undefined) {
      index = list.length;
      colours.set(key, index);
      list.push(c);
    }
    indices[i] = index;
    for (let k = 0; k < 4; k += 1) display[i * 4 + k] = c[k]! / 255;
  }
  if (list.length > 256) throw new Error(`palette needs ${list.length.toString()} colours`);
  // Opaque entries last keeps tRNS short is not required; write a full tRNS for clarity.
  const palette = new Uint8Array(768);
  const trns = new Uint8Array(list.length);
  list.forEach((c, i) => { palette.set(c.slice(0, 3), i * 3); trns[i] = c[3]; });
  return { display: { width: image.width, height: image.height, data: display }, indices, palette: palette.subarray(0, list.length * 3), trns };
}

function buildAll(): Built[] {
  mkdirSync(WORK_DIR, { recursive: true });
  const tmp = (name: string) => join(WORK_DIR, name);
  const chart = makeChart();
  const opaque = flattenOverWhite(chart);
  const grey = toGrey(opaque);
  const W = CHART_WIDTH;
  const H = CHART_HEIGHT;
  const out: Built[] = [];
  const add = (b: Built) => out.push(b);

  // ---------- PNG ----------
  const pngRgba8 = writePng({ width: W, height: H, bitDepth: 8, colorType: 6, samples: toRgba8(chart) });
  add({ file: 'png-rgba8.png', category: 'png', description: '8-bit RGBA PNG (control)', tool: 'writers.ts writePng', bytes: pngRgba8, display: quantize(chart, 8), tol: TOL.lossless });
  add({ file: 'png-rgb16.png', category: 'png', description: '16-bit RGB PNG', tool: 'writers.ts writePng', bytes: writePng({ width: W, height: H, bitDepth: 16, colorType: 2, samples: channelsOf(toRgba16(opaque), 3, [0, 1, 2]) }), display: opaque, tol: TOL.lossless });
  add({ file: 'png-rgba16.png', category: 'png', description: '16-bit RGBA PNG', tool: 'writers.ts writePng', bytes: writePng({ width: W, height: H, bitDepth: 16, colorType: 6, samples: toRgba16(chart) }), display: chart, tol: TOL.lossless });
  const pal = paletteOf(chart);
  add({ file: 'png-palette-trns.png', category: 'png', description: 'Palette PNG with tRNS transparency', tool: 'writers.ts writePng', bytes: writePng({ width: W, height: H, bitDepth: 8, colorType: 3, samples: pal.indices, palette: pal.palette, trns: pal.trns }), display: pal.display, tol: TOL.lossless });
  const greyAlpha = quantize(toGrey(chart), 8);
  add({ file: 'png-grey-alpha.png', category: 'png', description: '8-bit grey + alpha PNG', tool: 'writers.ts writePng', bytes: writePng({ width: W, height: H, bitDepth: 8, colorType: 4, samples: channelsOf(toRgba8(greyAlpha), 2, [0, 3]) }), display: greyAlpha, tol: TOL.lossless });
  add({ file: 'png-iccp-p3.png', category: 'png', description: '8-bit RGB PNG tagged Display P3 (iCCP)', tool: 'writers.ts writePng + colour.ts buildIccProfile', bytes: writePng({ width: W, height: H, bitDepth: 8, colorType: 2, samples: channelsOf(toRgba8(inSpace(opaque, SPACES['display-p3'])), 3, [0, 1, 2]), iccProfile: { name: 'Display P3', bytes: buildIccProfile(SPACES['display-p3']) } }), display: opaque, tol: TOL.managed });
  const gamma18 = mapPixels(opaque, (r, g, b, a) => [Math.pow(srgbToLinear(r), 1 / 1.8), Math.pow(srgbToLinear(g), 1 / 1.8), Math.pow(srgbToLinear(b), 1 / 1.8), a]);
  add({ file: 'png-gama-only.png', category: 'png', description: '8-bit RGB PNG with only gAMA 1/1.8 (no sRGB, no iCCP)', tool: 'writers.ts writePng', bytes: writePng({ width: W, height: H, bitDepth: 8, colorType: 2, samples: channelsOf(toRgba8(gamma18), 3, [0, 1, 2]), gamma: 55556 }), display: opaque, tol: TOL.managed });

  // ---------- JPEG ----------
  const cjpeg = (image: FloatImage, name: string, extra: readonly string[], greyscale = false): Uint8Array => {
    const pnm = tmp(name + (greyscale ? '.pgm' : '.ppm'));
    writeFileSync(pnm, writePnm(image.width, image.height, toRgba8(image), greyscale));
    const jpg = tmp(name + '.jpg');
    run('cjpeg', ['-quality', '95', '-sample', '1x1', ...extra, '-outfile', jpg, pnm]);
    return new Uint8Array(readFileSync(jpg));
  };
  const baseline = cjpeg(opaque, 'baseline', []);
  add({ file: 'jpeg-baseline.jpg', category: 'jpeg', description: 'Baseline JPEG, q95, 4:4:4 (control)', tool: 'cjpeg', bytes: baseline, display: opaque, tol: TOL.jpeg });
  add({ file: 'jpeg-progressive.jpg', category: 'jpeg', description: 'Progressive JPEG', tool: 'cjpeg -progressive', bytes: cjpeg(opaque, 'progressive', ['-progressive']), display: opaque, tol: TOL.jpeg });
  add({ file: 'jpeg-grey.jpg', category: 'jpeg', description: 'Greyscale JPEG', tool: 'cjpeg -grayscale', bytes: cjpeg(grey, 'grey', ['-grayscale'], true), display: grey, tol: TOL.jpeg });
  for (const orientation of [6, 8] as const) {
    const stored = storeForOrientation(opaque, orientation);
    add({ file: `jpeg-orient${orientation.toString()}.jpg`, category: 'jpeg', description: `JPEG with EXIF orientation ${orientation.toString()} (stored ${stored.width.toString()}x${stored.height.toString()})`, tool: 'cjpeg + writers.ts EXIF APP1', bytes: insertJpegSegments(cjpeg(stored, 'orient' + orientation.toString(), []), [exifOrientationSegment(orientation)]), display: opaque, tol: TOL.jpeg });
  }
  for (const [file, space] of [['jpeg-p3.jpg', SPACES['display-p3']], ['jpeg-adobergb.jpg', SPACES['adobe-rgb-1998']], ['jpeg-prophoto.jpg', SPACES.prophoto]] as const) {
    add({ file, category: 'jpeg', description: `JPEG tagged ${space.description}`, tool: 'cjpeg + writers.ts ICC APP2 + colour.ts buildIccProfile', bytes: insertJpegSegments(cjpeg(inSpace(opaque, space), space.id, []), [iccSegment(buildIccProfile(space))]), display: opaque, tol: TOL.jpeg });
  }
  const cmykInk = toCmyk(opaque);
  writeFileSync(tmp('cmyk.raw'), bytesOf(cmykInk, 255, false));
  run(PYTHON, [join(import.meta.dirname, 'pilEncode.py'), 'cmyk-jpeg', W.toString(), H.toString(), tmp('cmyk.raw'), tmp('cmyk.jpg')]);
  add({ file: 'jpeg-cmyk-adobe.jpg', category: 'jpeg', description: 'Untagged CMYK JPEG with Adobe APP14 (inverted samples); naive CMYK->RGB expected', tool: 'Pillow (pilEncode.py)', bytes: new Uint8Array(readFileSync(tmp('cmyk.jpg'))), display: opaque, tol: TOL.jpeg });

  // ---------- TIFF ----------
  const rgb8 = channelsOf(toRgba8(opaque), 3, [0, 1, 2]);
  const rgb16 = channelsOf(toRgba16(opaque), 3, [0, 1, 2]);
  const tiffRgb8 = writeTiff({ width: W, height: H, bitsPerSample: 8, photometric: 2, samplesPerPixel: 3, extraAlpha: 0, samples: rgb8, compression: 1 });
  const lzw = (bytes: Uint8Array, name: string, mode: string): Uint8Array => {
    writeFileSync(tmp(name + '-in.tif'), bytes);
    run('tiffcp', ['-c', mode, tmp(name + '-in.tif'), tmp(name + '.tif')]);
    return new Uint8Array(readFileSync(tmp(name + '.tif')));
  };
  add({ file: 'tiff-rgb8.tif', category: 'tiff', description: '8-bit RGB TIFF, uncompressed', tool: 'writers.ts writeTiff', bytes: tiffRgb8, display: quantize(opaque, 8), tol: TOL.lossless });
  add({ file: 'tiff-rgb8-lzw.tif', category: 'tiff', description: '8-bit RGB TIFF, LZW', tool: 'writeTiff + tiffcp -c lzw', bytes: lzw(tiffRgb8, 'rgb8lzw', 'lzw'), display: quantize(opaque, 8), tol: TOL.lossless });
  add({ file: 'tiff-rgb8-deflate.tif', category: 'tiff', description: '8-bit RGB TIFF, Adobe Deflate', tool: 'writers.ts writeTiff', bytes: writeTiff({ width: W, height: H, bitsPerSample: 8, photometric: 2, samplesPerPixel: 3, extraAlpha: 0, samples: rgb8, compression: 8 }), display: quantize(opaque, 8), tol: TOL.lossless });
  const tiffRgb16 = writeTiff({ width: W, height: H, bitsPerSample: 16, photometric: 2, samplesPerPixel: 3, extraAlpha: 0, samples: rgb16, compression: 1 });
  add({ file: 'tiff-rgb16.tif', category: 'tiff', description: '16-bit RGB TIFF, uncompressed', tool: 'writers.ts writeTiff', bytes: tiffRgb16, display: opaque, tol: TOL.lossless });
  add({ file: 'tiff-rgb16-lzw.tif', category: 'tiff', description: '16-bit RGB TIFF, LZW with horizontal predictor', tool: 'writeTiff + tiffcp -c lzw:2', bytes: lzw(tiffRgb16, 'rgb16lzw', 'lzw:2'), display: opaque, tol: TOL.lossless });
  add({ file: 'tiff-rgb16-deflate.tif', category: 'tiff', description: '16-bit RGB TIFF, Adobe Deflate', tool: 'writers.ts writeTiff', bytes: writeTiff({ width: W, height: H, bitsPerSample: 16, photometric: 2, samplesPerPixel: 3, extraAlpha: 0, samples: rgb16, compression: 8 }), display: opaque, tol: TOL.lossless });
  const tiffRgba = writeTiff({ width: W, height: H, bitsPerSample: 8, photometric: 2, samplesPerPixel: 4, extraAlpha: 1, samples: toRgba8(chart), compression: 1 });
  add({ file: 'tiff-rgba8-lzw.tif', category: 'tiff', description: '8-bit RGBA TIFF (unassociated alpha), LZW', tool: 'writeTiff + tiffcp -c lzw', bytes: lzw(tiffRgba, 'rgba8lzw', 'lzw'), display: quantize(chart, 8), tol: TOL.lossless });
  add({ file: 'tiff-cmyk8.tif', category: 'tiff', description: 'Untagged 8-bit CMYK TIFF (InkSet CMYK); naive CMYK->RGB expected', tool: 'writers.ts writeTiff', bytes: writeTiff({ width: W, height: H, bitsPerSample: 8, photometric: 5, samplesPerPixel: 4, extraAlpha: 0, samples: bytesOf(cmykInk, 255, false), compression: 1 }), display: opaque, tol: TOL.managed });
  const page2 = mapPixels(opaque, (r, g, b, a) => [1 - r, 1 - g, 1 - b, a]);
  writeFileSync(tmp('page1.tif'), tiffRgb8);
  writeFileSync(tmp('page2.tif'), writeTiff({ width: W, height: H, bitsPerSample: 8, photometric: 2, samplesPerPixel: 3, extraAlpha: 0, samples: channelsOf(toRgba8(page2), 3, [0, 1, 2]), compression: 1 }));
  run('tiffcp', [tmp('page1.tif'), tmp('page2.tif'), tmp('multi.tif')]);
  add({ file: 'tiff-multipage.tif', category: 'tiff', description: 'Two-page TIFF; the first page is expected', tool: 'writeTiff + tiffcp', bytes: new Uint8Array(readFileSync(tmp('multi.tif'))), display: quantize(opaque, 8), tol: TOL.lossless });

  // ---------- HEIC / AVIF ----------
  writeFileSync(tmp('opaque8.png'), writePng({ width: W, height: H, bitDepth: 8, colorType: 2, samples: rgb8 }));
  writeFileSync(tmp('opaque16.png'), writePng({ width: W, height: H, bitDepth: 16, colorType: 2, samples: rgb16 }));
  writeFileSync(tmp('chart8.png'), pngRgba8);
  run('heif-enc', ['-q', '95', '-o', tmp('h8.heic'), tmp('opaque8.png')]);
  add({ file: 'heic-8bit.heic', category: 'heic', description: '8-bit HEIC (HEVC), q95', tool: 'heif-enc -q 95', bytes: new Uint8Array(readFileSync(tmp('h8.heic'))), display: opaque, tol: TOL.lossy });
  run('heif-enc', ['-q', '95', '-b', '10', '-o', tmp('h10.heic'), tmp('opaque16.png')]);
  add({ file: 'heic-10bit.heic', category: 'heic', description: '10-bit HEIC (HEVC Main 10), q95', tool: 'heif-enc -q 95 -b 10', bytes: new Uint8Array(readFileSync(tmp('h10.heic'))), display: opaque, tol: TOL.lossy });
  run('avifenc', ['-q', '92', '--qalpha', '100', '-s', '6', tmp('chart8.png'), tmp('a.avif')]);
  add({ file: 'avif-alpha.avif', category: 'avif', description: '8-bit AVIF with alpha, q92', tool: 'avifenc -q 92 --qalpha 100', bytes: new Uint8Array(readFileSync(tmp('a.avif'))), display: quantize(chart, 8), tol: TOL.lossy });

  // ---------- WebP, GIF, BMP ----------
  run('cwebp', ['-quiet', '-q', '92', '-alpha_q', '100', '-exact', tmp('chart8.png'), '-o', tmp('w.webp')]);
  add({ file: 'webp-lossy-alpha.webp', category: 'webp', description: 'Lossy WebP with alpha, q92', tool: 'cwebp -q 92 -alpha_q 100', bytes: new Uint8Array(readFileSync(tmp('w.webp'))), display: quantize(chart, 8), tol: TOL.lossy });
  const gifPal = paletteOf(opaque);
  writeFileSync(tmp('gif.idx'), gifPal.indices);
  const fullPalette = new Uint8Array(768);
  fullPalette.set(gifPal.palette);
  writeFileSync(tmp('gif.pal'), fullPalette);
  run(PYTHON, [join(import.meta.dirname, 'pilEncode.py'), 'gif', W.toString(), H.toString(), tmp('gif.idx'), tmp('gif.pal'), tmp('g.gif')]);
  add({ file: 'gif-palette.gif', category: 'gif', description: 'Palette GIF (6x6x6 cube colours)', tool: 'Pillow (pilEncode.py)', bytes: new Uint8Array(readFileSync(tmp('g.gif'))), display: gifPal.display, tol: TOL.lossless });
  add({ file: 'bmp-rgb24.bmp', category: 'bmp', description: '24-bit bottom-up BMP', tool: 'writers.ts writeBmp', bytes: writeBmp(W, H, toRgba8(opaque)), display: quantize(opaque, 8), tol: TOL.lossless });

  // ---------- PSD / PSB ----------
  const solid = (w: number, h: number, rgba: readonly number[]) => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i += 1) data.set(rgba, i * 4);
    return { width: w, height: h, data };
  };
  const chart8 = { width: W, height: H, data: new Uint8ClampedArray(toRgba8(chart)) };
  const psd: Psd = {
    width: W,
    height: H,
    imageData: chart8,
    children: [
      { name: 'Chart', top: 0, left: 0, imageData: chart8 },
      {
        name: 'Group',
        opened: true,
        children: [
          // Multiplying white over the opaque top row changes nothing in the composite.
          { name: 'Multiply white', top: 0, left: 0, blendMode: 'multiply', imageData: solid(W, 40, [255, 255, 255, 255]) },
          // A fully hiding mask: the layer is present but contributes nothing.
          { name: 'Masked magenta', top: 0, left: 0, imageData: solid(W, H, [255, 0, 255, 255]), mask: { top: 0, left: 0, bottom: H, right: W, defaultColor: 0, imageData: solid(W, H, [0, 0, 0, 255]) } },
        ],
      },
      { name: 'Hidden red', top: 0, left: 0, hidden: true, imageData: solid(W, H, [255, 0, 0, 255]) },
    ],
  };
  add({ file: 'psd-layered-rgb8.psd', category: 'psd', description: 'Layered 8-bit RGB PSD: group, multiply blend, layer mask, hidden layer, transparency', tool: 'ag-psd writePsd', bytes: new Uint8Array(writePsd(psd, { generateThumbnail: false })), display: quantize(chart, 8), tol: TOL.lossless, minLayers: 4 });
  const opaque16 = toRgba16(opaque);
  add({ file: 'psd-rgb16.psd', category: 'psd', description: 'Flat 16-bit RGB PSD (composite only)', tool: 'writers.ts writeFlatPsd', bytes: writeFlatPsd({ width: W, height: H, depth: 16, mode: 3, channels: planes(opaque16, [0, 1, 2]) }), display: opaque, tol: TOL.lossless });
  add({ file: 'psd-grey8.psd', category: 'psd', description: 'Flat 8-bit greyscale PSD', tool: 'writers.ts writeFlatPsd', bytes: writeFlatPsd({ width: W, height: H, depth: 8, mode: 1, channels: planes(toRgba8(grey), [0]) }), display: quantize(grey, 8), tol: TOL.lossless });
  const inkInverted = bytesOf(cmykInk, 255, true);
  add({ file: 'psd-cmyk8.psd', category: 'psd', description: 'Flat untagged 8-bit CMYK PSD; naive CMYK->RGB expected', tool: 'writers.ts writeFlatPsd', bytes: writeFlatPsd({ width: W, height: H, depth: 8, mode: 4, channels: planes(inkInverted, [0, 1, 2, 3]) }), display: opaque, tol: TOL.managed });
  add({ file: 'psb-rgb8.psb', category: 'psd', description: 'Flat 8-bit RGB PSB (large document format, version 2)', tool: 'writers.ts writeFlatPsd', bytes: writeFlatPsd({ width: W, height: H, depth: 8, mode: 3, channels: planes(toRgba8(opaque), [0, 1, 2]), psb: true }), display: quantize(opaque, 8), tol: TOL.lossless });

  // ---------- OpenRaster ----------
  const stack = `<?xml version='1.0' encoding='UTF-8'?>\n<image version="0.0.5" w="${W.toString()}" h="${H.toString()}"><stack>`
    + '<layer name="Hidden red" src="data/layer1.png" x="0" y="0" opacity="1.0" visibility="hidden"/>'
    + '<layer name="Chart" src="data/layer0.png" x="0" y="0" opacity="1.0" visibility="visible"/>'
    + '</stack></image>\n';
  const redPng = writePng({ width: W, height: H, bitDepth: 8, colorType: 6, samples: new Uint8Array(solid(W, H, [255, 0, 0, 255]).data) });
  const ora = zipSync({
    mimetype: [strToU8('image/openraster'), { level: 0 }],
    'stack.xml': strToU8(stack),
    'data/layer0.png': [pngRgba8, { level: 0 }],
    'data/layer1.png': [redPng, { level: 0 }],
    'mergedimage.png': [pngRgba8, { level: 0 }],
    'Thumbnails/thumbnail.png': [pngRgba8, { level: 0 }],
  }, { mtime: new Date('2026-01-01T00:00:00Z') });
  add({ file: 'ora-layered.ora', category: 'ora', description: 'OpenRaster with a visible chart layer and a hidden layer', tool: 'fflate zipSync + writers.ts writePng', bytes: ora, display: quantize(chart, 8), tol: TOL.lossless, minLayers: 2 });

  // ---------- Name variants ----------
  add({ file: 'name-upper.JPG', category: 'name-variant', description: 'jpeg-baseline.jpg named .JPG', tool: 'copy', bytes: baseline, display: opaque, tol: TOL.jpeg });
  add({ file: 'name-short.jpe', category: 'name-variant', description: 'jpeg-baseline.jpg named .jpe', tool: 'copy', bytes: baseline, display: opaque, tol: TOL.jpeg });
  add({ file: 'name-upper.TIF', category: 'name-variant', description: 'tiff-rgb8.tif named .TIF', tool: 'copy', bytes: tiffRgb8, display: quantize(opaque, 8), tol: TOL.lossless });
  add({ file: 'name-long.tiff', category: 'name-variant', description: 'tiff-rgb8.tif named .tiff', tool: 'copy', bytes: tiffRgb8, display: quantize(opaque, 8), tol: TOL.lossless });
  return out;
}

function makeCorpus(): CompatManifest {
  refuseHeldOutPath(CORPUS_DIR);
  const built = buildAll();
  rmSync(CORPUS_DIR, { recursive: true, force: true });
  mkdirSync(CORPUS_DIR, { recursive: true });
  const files: CompatEntry[] = built.map((b) => {
    writeFileSync(join(CORPUS_DIR, b.file), b.bytes);
    const samples = expectedSamples(b.display);
    return {
      file: b.file,
      category: b.category,
      description: b.description,
      tool: b.tool,
      expected: {
        width: b.display.width,
        height: b.display.height,
        samples,
        maxDeltaE: b.tol.maxDeltaE,
        maxAlphaDelta: b.tol.maxAlphaDelta,
        hasAlpha: samples.some((s) => s.rgba[3] < 254.5),
        ...(b.minLayers !== undefined ? { minLayers: b.minLayers } : {}),
      },
    };
  });
  const manifest: CompatManifest = {
    version: 1,
    generator: 'scripts/bench/compat/makeCorpus.ts',
    chart: { width: CHART_WIDTH, height: CHART_HEIGHT, sampleRadius: SAMPLE_RADIUS },
    tolerance: {
      colour: 'CIEDE2000',
      alpha: 'max-channel-delta',
      why: 'CIEDE2000 on the mean of a 5x5 window at each patch centre separates codec noise (lossless <=1.5, JPEG q95 <=3, lossy HEIC/AVIF/WebP <=4) from a missed colour profile or CMYK conversion (typically >5 on saturated patches), where a max channel delta would over-penalise saturated blues and under-penalise greys. Alpha has no perceptual metric, so it uses an absolute 0..255 delta; colour is not compared where expected alpha is below 64.',
    },
    tools: toolVersions(),
    files,
  };
  const problems = validateManifest(manifest);
  if (problems.length > 0) throw new Error('manifest invalid:\n' + problems.join('\n'));
  writeFileSync(join(CORPUS_DIR, 'manifest.json'), JSON.stringify(manifest, null, 1) + '\n');
  rmSync(WORK_DIR, { recursive: true, force: true });
  return manifest;
}

const manifest = makeCorpus();
console.log(`wrote ${manifest.files.length.toString()} files + manifest.json to ${CORPUS_DIR}`);
