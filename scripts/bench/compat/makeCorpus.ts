/**
 * Regenerates `tests/fixtures/compat/` from the procedural chart. The committed files are the source
 * of truth; rerun only to change the corpus, then review the manifest diff.
 *
 *   npx vite-node scripts/bench/compat/makeCorpus.ts
 *
 * Needs: cjpeg (libjpeg-turbo), tiffcp (libtiff), heif-enc (libheif), avifenc (libavif),
 * cwebp and img2webp (libwebp), cjxl (libjxl), and Python 3 with Pillow. Tool versions are written
 * into the manifest.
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
import { GREY_GAMMA_22, SPACES, buildGreyIccProfile, buildIccProfile, srgbToLinear, srgbToSpace, type RgbSpace } from './colour';
import { refuseHeldOutPath, validateManifest, type CompatCategory, type CompatEntry, type CompatManifest, type ExpectedSample } from './manifest';
import {
  exifOrientationSegment, iccSegment, insertJpegSegments, photoshopImageSourceData, psdLayerInfo, writeApng, writeBmp, writeFlatPsd, writePng, writePnm,
  writeTiff, xmpOrientationSegment,
} from './writers';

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
    img2webp: firstLine('img2webp', ['-version']),
    cjxl: firstLine('cjxl', ['--version']),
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

interface BuiltBase {
  readonly file: string;
  readonly category: CompatCategory;
  readonly description: string;
  readonly tool: string;
  readonly bytes: Uint8Array;
}

interface BuiltOpen extends BuiltBase {
  readonly outcome?: 'open' | 'open-or-refuse';
  /** What a correct decoder shows, in sRGB, at display orientation. */
  readonly display: FloatImage;
  readonly tol: { maxDeltaE: number; maxAlphaDelta: number };
  readonly minLayers?: number;
  /** The real display size when `display` is only its top-left corner (the very large file). */
  readonly size?: { readonly width: number; readonly height: number };
  /** Explicit samples (tiny images) instead of the chart's patch centres, read with `sampleRadius`. */
  readonly samples?: readonly ExpectedSample[];
  readonly sampleRadius?: number;
}

interface BuiltRefuse extends BuiltBase {
  readonly refuse: string;
}

type Built = BuiltOpen | BuiltRefuse;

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

  // ---------- Round 2: wide-gamut, high-bit-depth and v4-tagged files ----------
  add({ file: 'jpeg-iccv4-p3.jpg', category: 'jpeg', description: 'JPEG tagged with an ICC v4.3 Display P3 profile (parametric curves, mluc text, chad)', tool: 'cjpeg + writers.ts ICC APP2 + colour.ts buildIccProfile v4', bytes: insertJpegSegments(cjpeg(inSpace(opaque, SPACES['display-p3']), 'v4p3', []), [iccSegment(buildIccProfile(SPACES['display-p3'], { version: 4 }))]), display: opaque, tol: TOL.jpeg });
  // cICP primaries 12 (SMPTE EG 432-1, Display P3), transfer 13 (sRGB), matrix 0 (RGB), full range.
  add({ file: 'png-cicp-p3.png', category: 'png', description: '8-bit RGB PNG tagged Display P3 by a cICP chunk only (no iCCP)', tool: 'writers.ts writePng cICP', bytes: writePng({ width: W, height: H, bitDepth: 8, colorType: 2, samples: channelsOf(toRgba8(inSpace(opaque, SPACES['display-p3'])), 3, [0, 1, 2]), cicp: [12, 13, 0, 1] }), display: opaque, tol: TOL.managed });
  const prophoto16 = channelsOf(toRgba16(inSpace(opaque, SPACES.prophoto)), 3, [0, 1, 2]);
  add({ file: 'png-prophoto16.png', category: 'png', description: '16-bit RGB PNG tagged ProPhoto RGB (iCCP)', tool: 'writers.ts writePng + colour.ts buildIccProfile', bytes: writePng({ width: W, height: H, bitDepth: 16, colorType: 2, samples: prophoto16, iccProfile: { name: 'ProPhoto RGB', bytes: buildIccProfile(SPACES.prophoto) } }), display: opaque, tol: TOL.managed });
  add({ file: 'tiff-prophoto16.tif', category: 'tiff', description: '16-bit RGB TIFF with an embedded ProPhoto RGB profile', tool: 'writers.ts writeTiff + colour.ts buildIccProfile', bytes: writeTiff({ width: W, height: H, bitsPerSample: 16, photometric: 2, samplesPerPixel: 3, extraAlpha: 0, samples: prophoto16, compression: 8, iccProfile: buildIccProfile(SPACES.prophoto) }), display: opaque, tol: TOL.managed });
  add({ file: 'tiff-adobergb8.tif', category: 'tiff', description: '8-bit RGB TIFF with an embedded Adobe RGB (1998) compatible profile', tool: 'writers.ts writeTiff + colour.ts buildIccProfile', bytes: writeTiff({ width: W, height: H, bitsPerSample: 8, photometric: 2, samplesPerPixel: 3, extraAlpha: 0, samples: channelsOf(toRgba8(inSpace(opaque, SPACES['adobe-rgb-1998'])), 3, [0, 1, 2]), compression: 8, iccProfile: buildIccProfile(SPACES['adobe-rgb-1998']) }), display: opaque, tol: TOL.managed });
  const linear = inSpace(opaque, SPACES['linear-srgb']);
  const linearPlanes = [0, 1, 2].map((c) => Float32Array.from({ length: W * H }, (_, i) => linear.data[i * 4 + c]!));
  const linearChunky = Float32Array.from({ length: W * H * 3 }, (_, i) => linear.data[Math.floor(i / 3) * 4 + (i % 3)]!);
  add({ file: 'tiff-float32.tif', category: 'tiff', description: '32-bit float RGB TIFF (SampleFormat 3), linear light, with a linear sRGB profile', tool: 'writers.ts writeTiff + colour.ts buildIccProfile', bytes: writeTiff({ width: W, height: H, bitsPerSample: 32, photometric: 2, samplesPerPixel: 3, extraAlpha: 0, samples: linearChunky, compression: 8, iccProfile: buildIccProfile(SPACES['linear-srgb']) }), display: opaque, tol: TOL.managed });
  add({ file: 'psd-rgb32.psd', category: 'psd', description: 'Flat 32-bit float RGB PSD, linear light, with a linear sRGB profile (resource 1039)', tool: 'writers.ts writeFlatPsd', bytes: writeFlatPsd({ width: W, height: H, depth: 32, mode: 3, channels: linearPlanes, iccProfile: buildIccProfile(SPACES['linear-srgb']) }), display: opaque, tol: TOL.managed });
  // Grey stored through a gamma-2.2 curve: a decoder honouring the profile shows Y = v^2.2, i.e. the sRGB grey.
  const greyGamma = mapPixels(grey, (r, g, b, a) => {
    const v = Math.pow(srgbToLinear(r), 1 / GREY_GAMMA_22);
    return [v, v, v, a];
  });
  add({ file: 'jpeg-grey-gamma22.jpg', category: 'jpeg', description: 'Greyscale JPEG with an embedded gamma 2.2 grey profile', tool: 'cjpeg -grayscale + writers.ts ICC APP2 + colour.ts buildGreyIccProfile', bytes: insertJpegSegments(cjpeg(greyGamma, 'greygamma', ['-grayscale'], true), [iccSegment(buildGreyIccProfile(GREY_GAMMA_22, 'Grey gamma 2.2 (corpus)'))]), display: grey, tol: TOL.jpeg });

  // ---------- Round 2: animation, metadata and layers ----------
  run('cjxl', ['--quiet', '-d', '0', '-e', '7', tmp('chart8.png'), tmp('c.jxl')]);
  add({ file: 'jxl-lossless.jxl', category: 'jxl', outcome: 'open-or-refuse', description: 'Lossless JPEG XL with alpha; opening it or refusing it with a reason both pass', tool: 'cjxl -d 0', bytes: new Uint8Array(readFileSync(tmp('c.jxl'))), display: quantize(chart, 8), tol: TOL.lossless });
  writeFileSync(tmp('frame2.png'), writePng({ width: W, height: H, bitDepth: 8, colorType: 2, samples: channelsOf(toRgba8(page2), 3, [0, 1, 2]) }));
  run('img2webp', ['-lossless', '-d', '1000', tmp('opaque8.png'), tmp('frame2.png'), '-o', tmp('anim.webp')]);
  add({ file: 'webp-animated.webp', category: 'webp', description: 'Animated lossless WebP, two frames; the first frame is expected', tool: 'img2webp -lossless', bytes: new Uint8Array(readFileSync(tmp('anim.webp'))), display: quantize(opaque, 8), tol: TOL.lossless });
  add({ file: 'apng-animated.png', category: 'png', description: 'Animated PNG (APNG), two RGBA frames; the first frame is expected', tool: 'writers.ts writeApng', bytes: writeApng({ width: W, height: H, bitDepth: 8, colorType: 6, samples: toRgba8(chart) }, [toRgba8(mapPixels(chart, (r, g, b, a) => [1 - r, 1 - g, 1 - b, a]))]), display: quantize(chart, 8), tol: TOL.lossless });
  const xmpStored = storeForOrientation(opaque, 6);
  add({ file: 'jpeg-xmp-orient6.jpg', category: 'jpeg', description: `JPEG whose only orientation is XMP tiff:Orientation 6, no Exif (stored ${xmpStored.width.toString()}x${xmpStored.height.toString()})`, tool: 'cjpeg + writers.ts XMP APP1', bytes: insertJpegSegments(cjpeg(xmpStored, 'xmporient', []), [xmpOrientationSegment(6)]), display: opaque, tol: TOL.jpeg });

  // Text, smart-object and adjustment layers. The composite is computed here: the smart object
  // replaces the grey ramp with the reversed ramp, the text layer adds black strokes in the (unsampled)
  // edge cells, and an Invert adjustment masked to the mid-tone row inverts those four patches.
  const reversed = mapPixels(chart, (r, g, b, a) => [r, g, b, a]);
  for (let y = 40; y < 80; y += 1) for (let x = 0; x < W; x += 1) {
    const v = [16, 48, 80, 112, 144, 176, 208, 240][7 - Math.floor(x / 30)]! / 255;
    reversed.data.set([v, v, v, 1], (y * W + x) * 4);
  }
  const textPixels = new Uint8ClampedArray(120 * 40 * 4);
  for (let y = 0; y < 40; y += 1) for (let x = 0; x < 120; x += 1) if ((x % 12 < 3 && y % 20 < 16) || (y % 20 >= 14 && y % 20 < 16)) textPixels.set([0, 0, 0, 255], (y * 120 + x) * 4);
  const composite = mapPixels(reversed, (r, g, b, a) => [r, g, b, a]);
  for (let y = 0; y < 40; y += 1) for (let x = 0; x < 120; x += 1) if (textPixels[(y * 120 + x) * 4 + 3]) composite.data.set([0, 0, 0, 1], ((80 + y) * W + 120 + x) * 4);
  for (let y = 120; y < 160; y += 1) for (let x = 0; x < 120; x += 1) {
    const o = (y * W + x) * 4;
    for (let c = 0; c < 3; c += 1) composite.data[o + c] = 1 - composite.data[o + c]!;
  }
  const smartPixels = { width: W, height: 40, data: new Uint8ClampedArray(toRgba8(reversed).subarray(40 * W * 4, 80 * W * 4)) };
  const invertMask = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) { const v = y >= 120 && x < 120 ? 255 : 0; invertMask.set([v, v, v, 255], (y * W + x) * 4); }
  const smartId = '7d3c1f2e-0b5a-4c6d-9e8f-1a2b3c4d5e6f';
  writeFileSync(tmp('smart.png'), writePng({ width: W, height: 40, bitDepth: 8, colorType: 6, samples: new Uint8Array(smartPixels.data) }));
  const richPsd: Psd = {
    width: W,
    height: H,
    imageData: { width: W, height: H, data: new Uint8ClampedArray(toRgba8(composite)) },
    linkedFiles: [{ id: smartId, name: 'grey-ramp.png', data: new Uint8Array(readFileSync(tmp('smart.png'))) }],
    children: [
      { name: 'Chart', top: 0, left: 0, imageData: chart8 },
      { name: 'Reversed ramp (smart object)', top: 40, left: 0, imageData: smartPixels, placedLayer: { id: smartId, placed: smartId, type: 'raster', transform: [0, 40, W, 40, W, 80, 0, 80], width: W, height: 40 } },
      { name: 'Caption', top: 80, left: 120, imageData: { width: 120, height: 40, data: textPixels }, text: { text: 'IIII', transform: [1, 0, 0, 1, 120, 110], style: { font: { name: 'ArialMT' }, fontSize: 24, fillColor: { r: 0, g: 0, b: 0 } } } },
      { name: 'Invert mid-tones', adjustment: { type: 'invert' }, mask: { top: 0, left: 0, bottom: H, right: W, defaultColor: 0, imageData: { width: W, height: H, data: invertMask } } },
    ],
  };
  add({ file: 'psd-text-smart-adjust.psd', category: 'psd', description: 'Layered 8-bit PSD with a smart-object layer, a text layer and a masked Invert adjustment layer', tool: 'ag-psd writePsd', bytes: new Uint8Array(writePsd(richPsd, { generateThumbnail: false })), display: quantize(composite, 8), tol: TOL.lossless, minLayers: 3 });

  // Layered TIFF: the first IFD is the composite; the Photoshop layers ride in ImageSourceData.
  const tiffLayers = psdLayerInfo(new Uint8Array(writePsd({ width: W, height: H, imageData: chart8, children: [
    { name: 'Chart', top: 0, left: 0, imageData: chart8 },
    { name: 'Hidden red', top: 0, left: 0, hidden: true, imageData: solid(W, H, [255, 0, 0, 255]) },
  ] }, { generateThumbnail: false })));
  add({ file: 'tiff-photoshop-layers.tif', category: 'tiff', description: 'Big-endian 8-bit RGBA TIFF with Photoshop layers (ImageSourceData): a chart layer and a hidden layer', tool: 'writers.ts writeTiff + ag-psd layer info', bytes: writeTiff({ width: W, height: H, bitsPerSample: 8, photometric: 2, samplesPerPixel: 4, extraAlpha: 1, samples: toRgba8(chart), compression: 8, bigEndian: true, imageSourceData: photoshopImageSourceData(tiffLayers) }), display: quantize(chart, 8), tol: TOL.lossless, minLayers: 2 });

  // ---------- Round 2: extreme dimensions ----------
  // 12000x8000 greyscale, white except the grey chart in the top-left corner. Every 8x8 block costs at
  // least one DC symbol, so a colour or baseline file cannot stay small; a progressive greyscale file
  // with one full-precision DC scan and one AC scan (empty blocks fold into EOB runs) costs about one
  // bit per block, which keeps the file under the 256 KB the landing allows for an image.
  const hugeW = 12000;
  const hugeH = 8000;
  const grey8 = toRgba8(grey);
  const hugeHeader = Buffer.from(`P5\n${hugeW.toString()} ${hugeH.toString()}\n255\n`, 'latin1');
  const huge = Buffer.alloc(hugeHeader.length + hugeW * hugeH, 255);
  hugeHeader.copy(huge, 0);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) huge[hugeHeader.length + y * hugeW + x] = grey8[(y * W + x) * 4]!;
  writeFileSync(tmp('huge.pgm'), huge);
  writeFileSync(tmp('huge.scans'), '0: 0-0, 0, 0;\n0: 1-63, 0, 0;\n');
  run('cjpeg', ['-quality', '95', '-grayscale', '-optimize', '-scans', tmp('huge.scans'), '-outfile', tmp('huge.jpg'), tmp('huge.pgm')]);
  add({ file: 'huge-12000x8000.jpg', category: 'dimension', description: '12000x8000 (96 MP) progressive greyscale JPEG, flat white with the grey chart in the top-left corner', tool: 'cjpeg -grayscale -scans (one DC, one AC scan)', bytes: new Uint8Array(readFileSync(tmp('huge.jpg'))), display: grey, size: { width: hugeW, height: hugeH }, tol: TOL.jpeg });
  const px = (rgba: readonly number[]) => rgba.map((v) => v / 255);
  const tiny1 = { width: 1, height: 1, data: Float64Array.from(px([230, 120, 40, 255])) };
  add({ file: 'tiny-1x1.png', category: 'dimension', description: '1x1 RGBA PNG (one orange pixel)', tool: 'writers.ts writePng', bytes: writePng({ width: 1, height: 1, bitDepth: 8, colorType: 6, samples: toRgba8(tiny1) }), display: tiny1, samples: [{ id: 'pixel', x: 0, y: 0, rgba: [230, 120, 40, 255] }], sampleRadius: 0, tol: TOL.lossless });
  // Neutral greys: six different chroma values in one 2x2 block could not survive the JPEG export's 4:2:0 subsampling.
  const tinyColours = [[0, 0, 0, 255], [64, 64, 64, 255], [128, 128, 128, 255], [192, 192, 192, 255], [255, 255, 255, 255], [96, 96, 96, 128]] as const;
  const tiny3 = { width: 3, height: 2, data: Float64Array.from(tinyColours.flatMap(px)) };
  add({ file: 'tiny-3x2.png', category: 'dimension', description: '3x2 RGBA PNG, six different grey pixels, one half transparent', tool: 'writers.ts writePng', bytes: writePng({ width: 3, height: 2, bitDepth: 8, colorType: 6, samples: toRgba8(tiny3) }), display: tiny3, samples: tinyColours.map((rgba, i) => ({ id: `p${(i % 3).toString()}${Math.floor(i / 3).toString()}`, x: i % 3, y: Math.floor(i / 3), rgba })), sampleRadius: 0, tol: TOL.lossless });

  // ---------- Round 2: broken files (a clear refusal is the only pass) ----------
  add({ file: 'broken-empty.jpg', category: 'broken', description: 'Zero-byte file named .jpg', tool: 'empty', bytes: new Uint8Array(0), refuse: 'zero bytes' });
  add({ file: 'broken-truncated.jpg', category: 'broken', description: 'jpeg-baseline.jpg cut to its first half (no EOI)', tool: 'cjpeg, truncated', bytes: baseline.slice(0, Math.floor(baseline.length / 2)), refuse: 'truncated: half the entropy-coded data and the EOI marker are missing' });
  add({ file: 'broken-truncated.png', category: 'broken', description: 'png-rgba8.png cut to its first half (IDAT cut short, no IEND)', tool: 'writers.ts writePng, truncated', bytes: pngRgba8.slice(0, Math.floor(pngRgba8.length / 2)), refuse: 'truncated: the IDAT stream is cut short and IEND is missing' });

  // ---------- Name variants ----------
  add({ file: 'name-upper.JPG', category: 'name-variant', description: 'jpeg-baseline.jpg named .JPG', tool: 'copy', bytes: baseline, display: opaque, tol: TOL.jpeg });
  add({ file: 'name-short.jpe', category: 'name-variant', description: 'jpeg-baseline.jpg named .jpe', tool: 'copy', bytes: baseline, display: opaque, tol: TOL.jpeg });
  add({ file: 'name-upper.TIF', category: 'name-variant', description: 'tiff-rgb8.tif named .TIF', tool: 'copy', bytes: tiffRgb8, display: quantize(opaque, 8), tol: TOL.lossless });
  add({ file: 'name-long.tiff', category: 'name-variant', description: 'tiff-rgb8.tif named .tiff', tool: 'copy', bytes: tiffRgb8, display: quantize(opaque, 8), tol: TOL.lossless });
  add({ file: 'name-png-as.jpg', category: 'name-variant', description: 'png-rgba8.png (PNG bytes) named .jpg', tool: 'copy', bytes: pngRgba8, display: quantize(chart, 8), tol: TOL.lossless });
  add({ file: 'name-jpeg-as.png', category: 'name-variant', description: 'jpeg-baseline.jpg (JPEG bytes) named .png', tool: 'copy', bytes: baseline, display: opaque, tol: TOL.jpeg });
  // Names are NFC; git (core.precomposeUnicode) and APFS keep them as written.
  add({ file: 'name-café-ünïcode.jpg', category: 'name-variant', description: 'jpeg-baseline.jpg with accented Latin letters in the name', tool: 'copy', bytes: baseline, display: opaque, tol: TOL.jpeg });
  add({ file: 'name-写真-カメラ.jpg', category: 'name-variant', description: 'jpeg-baseline.jpg with a Japanese name', tool: 'copy', bytes: baseline, display: opaque, tol: TOL.jpeg });
  add({ file: 'name-emoji-📷🌈.png', category: 'name-variant', description: 'png-rgba8.png with emoji (astral-plane code points) in the name', tool: 'copy', bytes: pngRgba8, display: quantize(chart, 8), tol: TOL.lossless });
  return out;
}

function makeCorpus(): CompatManifest {
  refuseHeldOutPath(CORPUS_DIR);
  const built = buildAll();
  rmSync(CORPUS_DIR, { recursive: true, force: true });
  mkdirSync(CORPUS_DIR, { recursive: true });
  const files: CompatEntry[] = built.map((b) => {
    writeFileSync(join(CORPUS_DIR, b.file.normalize('NFC')), b.bytes);
    const head = { file: b.file.normalize('NFC'), category: b.category, description: b.description, tool: b.tool };
    if ('refuse' in b) return { ...head, expected: { outcome: 'refuse', why: b.refuse } };
    const samples = b.samples ?? expectedSamples(b.display);
    return {
      ...head,
      expected: {
        ...(b.outcome ? { outcome: b.outcome } : {}),
        width: b.size?.width ?? b.display.width,
        height: b.size?.height ?? b.display.height,
        samples,
        maxDeltaE: b.tol.maxDeltaE,
        maxAlphaDelta: b.tol.maxAlphaDelta,
        hasAlpha: samples.some((s) => s.rgba[3] < 254.5),
        ...(b.minLayers !== undefined ? { minLayers: b.minLayers } : {}),
        ...(b.sampleRadius !== undefined ? { sampleRadius: b.sampleRadius } : {}),
      },
    };
  });
  const manifest: CompatManifest = {
    version: 2,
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
