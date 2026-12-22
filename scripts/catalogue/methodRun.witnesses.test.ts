import { mkdtemp, mkdir, readFile, rm, writeFile, realpath, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, expect, it, describe } from 'vitest';
import { localMethodFixture } from '@/test/localMethodFixture';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { executeMethodWork } from './methodWorker';
import { runMethodFiles } from './methodRun';
import { outlineRenderHolds, softPatchShare, speckSetsFraming } from './renderHolds';
import { decodeSource } from '../graphicsPack/decode';
import { JPEG_WASM_ENCODER_NAME } from '../marketplaceBatch/jpegWasmEncoder';
import { encodeFinal, sizeOutputs } from './stages';
import { parseSpec } from './spec';
import { manifestCsv, type ImageRow } from './report';
import { assetPath, atomic, candidate, directory, environmentError } from './storage';
import { estimateStudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import {
  applyToneChannelLutsInPlace,
  buildToneChannelLuts,
  measureProductToneSample,
  planSetToneMatch,
} from './toneMatch';
import { measureCatalogueSetRow, type CatalogueSetRowMetrics } from '@/lib/automation/generalImage/catalogueSetSummary';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { deriveSetTarget } from './deriveSetTarget';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeSyntheticDng } from '@/lib/image/rawDng.testFixture';
import { type DecodedSource, decodeSource as decodeSource2 } from '../marketplaceBatch/decode';
import { deriveHeroSpec, measureHeroSpec, mergeHeroSpec, readHeroSpec } from './heroSpec';
import { parseArgs } from './args';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

/** One synthetic product on white with the same bottom-right shop badge on every photo. */
function badgePhoto(x: number, rgb: readonly [number, number, number]) {
  const w = 600, h = 600, rgba = new Uint8Array(w * h * 4).fill(255);
  for (let y = 60; y < 500; y++) for (let px = x; px < x + 260; px++) rgba.set([...rgb, 255], (y * w + px) * 4);
  for (let y = h - 54; y < h - 14; y++) for (let px = w - 138; px < w - 14; px++) {
    const rx = px - (w - 138), ry = y - (h - 54);
    const border = rx < 3 || rx >= 121 || ry < 3 || ry >= 37;
    const letter = ry >= 10 && ry < 30 && ((rx >= 14 && rx < 34) || (rx >= 46 && rx < 68) || (rx >= 80 && rx < 106));
    if (border || letter) rgba.set([36, 72, 132, 255], (y * w + px) * 4);
  }
  return encodeRgba8Png({ width: w, height: h, data: rgba });
}

async function folder() {
  const root = await mkdtemp(join(tmpdir(), 'local-method-witnesses-')); roots.push(root);
  const input = join(root, 'in'); await mkdir(input);
  await writeFile(join(input, 'a.png'), badgePhoto(150, [64, 82, 108]));
  await writeFile(join(input, 'b.png'), badgePhoto(120, [128, 76, 62]));
  await writeFile(join(input, 'c.png'), badgePhoto(180, [54, 114, 78]));
  return { root, input, method: await localMethodFixture() };
}

it('learns set marks from the witness sources while running only the named sources', async () => {
  const { root, input, method } = await folder();
  const base = { method, input, jobs: 1, execute: executeMethodWork, sources: ['c.png'] };
  const starved = await runMethodFiles({ ...base, out: join(root, 'held-only') });
  expect(starved.brandMarks).toMatchObject({ mode: 'auto', photos: 1, templates: 0, notCheckedReason: 'too-few-photos' });

  const options = { ...base, out: join(root, 'witnessed'), witnessSources: ['a.png', 'b.png', 'c.png'] };
  const witnessed = await runMethodFiles(options);
  expect(witnessed).toMatchObject({ count: 1, brandMarks: { mode: 'auto', photos: 3, templates: 1 } });
  expect(witnessed.rows.map(row => row.source)).toEqual(['c.png']);
  expect(JSON.parse(await readFile(join(options.out, 'run.json'), 'utf8')).witnessSources).toEqual(['a.png', 'b.png', 'c.png']);
  expect(await runMethodFiles({ ...options, resume: true })).toEqual(witnessed);
  const { witnessSources: _witnesses, ...unwitnessed } = options;
  await expect(runMethodFiles({ ...unwitnessed, resume: true })).rejects.toThrow('The look, settings or prepared inputs changed');
});

it('refuses witness sources that leave out a photo the run processes', async () => {
  const { root, input, method } = await folder();
  await expect(runMethodFiles({ method, input, out: join(root, 'out'), jobs: 1, execute: executeMethodWork,
    sources: ['c.png'], witnessSources: ['a.png', 'b.png'] })).rejects.toThrow('witness sources must include every source');
});

describe('renderHolds', () => {
  // Reconstructions of two released defects, with no photo: an outline framed against a speck left where a corner
  // mark was erased, and a strap the outline only half believed in.
  const W = 200, H = 200, size = { width: W, height: H };
  const body = (x: number, y: number) => x >= 40 && x < 100 && y >= 60 && y < 140;

  describe('release-time outline checks', () => {
    it('holds an outline whose bounds are set by a detached speck', () => {
      const alpha = new Uint8Array(W * H);
      for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) if (body(x, y)) alpha[y * W + x] = 255;
      expect(speckSetsFraming(alpha, size)).toBe(false);
      for (let y = 180; y < 184; y += 1) for (let x = 185; x < 189; x += 1) alpha[y * W + x] = 255;
      expect(speckSetsFraming(alpha, size)).toBe(true);
    });

    it('does not hold a second piece of real size, or a speck beside the product', () => {
      const alpha = new Uint8Array(W * H);
      for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) if (body(x, y) || body(x - 80, y)) alpha[y * W + x] = 255;
      expect(speckSetsFraming(alpha, size)).toBe(false);
      const near = new Uint8Array(W * H);
      for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) if (body(x, y)) near[y * W + x] = 255;
      near[100 * W + 103] = 255;
      expect(speckSetsFraming(near, size)).toBe(false);
    });

    it('holds a half-covered patch and passes a soft edge', () => {
      const edge = new Float32Array(W * H), patch = new Float32Array(W * H);
      for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
        // A three-pixel ramp at the right edge is an ordinary soft edge.
        edge[y * W + x] = body(x, y) ? 1 : body(x - 3, y) ? 0.5 : 0;
        // A strap-sized block at half coverage is not.
        patch[y * W + x] = body(x, y) ? 1 : x >= 100 && x < 115 && y >= 70 && y < 120 ? 0.5 : 0;
      }
      expect(softPatchShare(edge, size)).toBe(0);
      expect(softPatchShare(patch, size)).toBeGreaterThan(0.004);
      const base = { cutoutMethod: 'plain-background', framedBySourceBounds: true, speck: () => false, output: size };
      expect(outlineRenderHolds({ ...base, outputAlpha: patch })[0]).toMatch(/^outline-soft-patch/u);
      expect(outlineRenderHolds({ ...base, outputAlpha: edge })).toEqual([]);
    });

    it('checks only an outline of ours, and asks about the speck only when the source bounds set the frame', () => {
      const clean = new Float32Array(W * H), patch = new Float32Array(W * H);
      for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
        clean[y * W + x] = body(x, y) ? 1 : 0;
        patch[y * W + x] = body(x, y) ? 1 : x >= 100 && x < 115 && y >= 70 && y < 120 ? 0.5 : 0;
      }
      let asked = 0;
      const speck = () => { asked += 1; return true; };
      const base = { cutoutMethod: 'plain-background', framedBySourceBounds: true, speck, output: size, outputAlpha: clean };
      expect(outlineRenderHolds(base)).toEqual(['outline-speck-sets-framing']);
      // A linked crop places the frame from a fixed transform: the speck did not set it.
      expect(outlineRenderHolds({ ...base, framedBySourceBounds: false })).toEqual([]);
      expect(asked).toBe(1);
      for (const cutoutMethod of ['none', 'alpha-input']) expect(outlineRenderHolds({ ...base, cutoutMethod, outputAlpha: patch })).toEqual([]);
      expect(asked).toBe(1);
    });
  });
});

describe('stages', () => {
  it('uses the shipped JPEG encoder at explicit quality and preserves dimensions', async () => {
    const input = resolve('scripts/catalogue/fixtures/inputs/SKU-005__01.png');
    const spec = parseSpec(JSON.parse(await readFile('scripts/catalogue/fixtures/shop-presentation.json', 'utf8')));
    const output = await encodeFinal(input, { ...spec, format: 'jpeg', quality: 82 });
    const source = await decodeSource(await readFile(input)), decoded = await decodeSource(output.bytes);
    expect(output.encoder).toEqual({ name: JPEG_WASM_ENCODER_NAME, quality: 82, subsampling: '4:4:4' });
    expect([decoded.width, decoded.height]).toEqual([source.width, source.height]);
    expect(output.bytes[0]).toBe(255); expect(output.bytes[1]).toBe(216);
  });

  it('escapes formula-leading scraped fields for spreadsheet review without changing JSON facts', () => {
    const row = { listingId: '=1+1', imageId: 'im-safe', imageOrder: 1, sourceImage: '@image', originalFilename: '+name', url: '-url', status: 'error', outputs: [] } as unknown as ImageRow;
    const csv = manifestCsv([row]);
    expect(csv).toContain('"\'=1+1"'); expect(csv).toContain('"\'@image"');
    expect(row.listingId).toBe('=1+1');
  });

  it('retains a held size and continues through the shipped pack for a later eligible size', async () => {
    const directory = await realpath(await mkdtemp(join(tmpdir(), 'catalogue-sizes-'))), source = resolve('scripts/catalogue/fixtures/inputs/SKU-005__01.png');
    await mkdir(join(directory, 'graphics-prepare-conflict'));
    const spec = parseSpec(JSON.parse(await readFile('scripts/catalogue/fixtures/shop-presentation.json', 'utf8')));
    const outputs = await sizeOutputs(source, { directory, source, markFile: null, spec: { ...spec, sizes: [
      { name: 'tooBig', width: 1600, height: 1600 }, { name: 'conflict', width: 80, height: 80 }, { name: 'small', width: 80, height: 80 },
    ] } });
    expect(outputs[0]!.source).toBe('');
    expect(outputs[0]!.evidence).toMatchObject({ status: 'withheld', reason: 'upscale-required' });
    expect(outputs[1]!.source).toBe('');
    expect(outputs[1]!.evidence).toMatchObject({ reason: 'output-exists-or-case-collides' });
    expect(outputs[2]!.source).toBeTruthy();
    expect(await decodeSource(await readFile(outputs[2]!.source))).toMatchObject({ width: 80, height: 80 });
  });
});

describe('storage', () => {
  it('refuses asset symlinks outside the selected root and never overwrites a different candidate', async () => {
    const root = await mkdtemp(join(tmpdir(), 'catalogue-storage-'));
    await directory(join(root, 'assets'));
    await writeFile(join(root, 'private.png'), 'private');
    await symlink(join(root, 'private.png'), join(root, 'assets', 'escape.png'));
    await expect(assetPath(join(root, 'assets'), 'escape.png')).rejects.toThrow('asset-outside-root');
    const target = join(root, 'candidate.png');
    await candidate(root, target, Buffer.from('original'));
    await candidate(root, target, Buffer.from('original'));
    await expect(candidate(root, target, Buffer.from('different'))).rejects.toThrow('Existing candidate differs');
    expect(await readFile(target, 'utf8')).toBe('original');
  });

  it('atomically checkpoints and rejects symlinked output directories and files', async () => {
    const root = await mkdtemp(join(tmpdir(), 'catalogue-state-'));
    await atomic(root, 'manifest.json', { rows: [] });
    await symlink(join(root, 'manifest.json'), join(root, 'unsafe.json'));
    await expect(atomic(root, 'unsafe.json', {})).rejects.toThrow('Unsafe output file');
    await symlink(root, join(root, 'unsafe-dir'));
    await expect(directory(join(root, 'unsafe-dir'))).rejects.toThrow('Unsafe output directory');
    expect(environmentError(Object.assign(new Error('disk full'), { code: 'ENOSPC' }))).toBe(true);
    expect(environmentError(new Error('bad pixels'))).toBe(false);
  });
});

describe('toneMatch', () => {
  function makeSyntheticProductScene(options: {
    readonly id: string;
    readonly width?: number;
    readonly height?: number;
    readonly bgRgb: readonly [number, number, number];
    readonly productRgb: readonly [number, number, number];
    readonly highlightRgb?: readonly [number, number, number];
  }) {
    const width = options.width ?? 200;
    const height = options.height ?? 200;
    const rgba = new Uint8Array(width * height * 4);
    const subjectAlpha = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = y * width + x, p = i * 4;
        const inBox = x >= 50 && x < 150 && y >= 40 && y < 160;
        if (inBox) {
          subjectAlpha[i] = 255;
          const isHighlight = options.highlightRgb !== undefined && x >= 90 && x < 110 && y >= 55 && y < 75;
          const src = isHighlight ? options.highlightRgb! : options.productRgb;
          rgba[p] = src[0]; rgba[p + 1] = src[1]; rgba[p + 2] = src[2]; rgba[p + 3] = 255;
        } else {
          rgba[p] = options.bgRgb[0]; rgba[p + 1] = options.bgRgb[1]; rgba[p + 2] = options.bgRgb[2]; rgba[p + 3] = 255;
        }
      }
    }
    const sweep = estimateStudioSweepField({ width, height, data: rgba });
    return { id: options.id, width, height, rgba, subjectAlpha, sweep };
  }

  describe('catalogue tone: match', () => {
    it('brings underexposed and warm-cast products toward the set median without clipping highlights', () => {
      const refA = makeSyntheticProductScene({
        id: 'ref-a', bgRgb: [232, 232, 232], productRgb: [148, 148, 148], highlightRgb: [252, 253, 254],
      });
      const refB = makeSyntheticProductScene({
        id: 'ref-b', bgRgb: [234, 234, 234], productRgb: [152, 152, 152], highlightRgb: [250, 251, 254],
      });
      const darkWarm = makeSyntheticProductScene({
        id: 'dark-warm', bgRgb: [236, 228, 214], productRgb: [122, 117, 108], highlightRgb: [252, 253, 254],
      });
      const clutteredReject = {
        ...makeSyntheticProductScene({ id: 'reject', bgRgb: [240, 240, 240], productRgb: [30, 30, 30] }),
        includeInSetMedian: false,
      };

      const samples = [refA, refB, darkWarm, clutteredReject].map(measureProductToneSample);
      const plan = planSetToneMatch(samples, { scope: 'whole-set' });
      expect(plan.referenceCount).toBe(3);

      const adj = plan.adjustments.get('dark-warm')!;
      expect(adj.exposureEv).toBeGreaterThan(0.15);
      expect(adj.wbGains[2]).toBeGreaterThan(adj.wbGains[0]);

      const luts = buildToneChannelLuts(adj);
      for (const lut of luts) {
        expect(lut[254]).toBeLessThanOrEqual(254);
        expect(lut[255]).toBe(255);
        for (let code = 1; code < 256; code += 1) {
          expect(lut[code]!).toBeGreaterThanOrEqual(lut[code - 1]!);
        }
      }

      const toned = darkWarm.rgba.slice();
      applyToneChannelLutsInPlace(toned, luts);
      const afterSample = measureProductToneSample({ ...darkWarm, rgba: toned });
      expect(Math.abs(afterSample.subjectLuminance! - plan.targetLuminance!)).toBeLessThan(
        Math.abs(samples[2]!.subjectLuminance! - plan.targetLuminance!),
      );

      // Unclipped highlight patch (`252..254`) must never clip to `255`.
      const hiIdx = (60 * darkWarm.width + 100) * 4;
      expect(toned[hiIdx]).toBeLessThanOrEqual(254);
      expect(toned[hiIdx + 1]).toBeLessThanOrEqual(254);
      expect(toned[hiIdx + 2]).toBeLessThanOrEqual(254);
    });

    it('bounds extreme outliers so black or white products retain their true material tone', () => {
      const mid1 = measureProductToneSample(makeSyntheticProductScene({
        id: 'mid-1', bgRgb: [235, 235, 235], productRgb: [150, 150, 150],
      }));
      const mid2 = measureProductToneSample(makeSyntheticProductScene({
        id: 'mid-2', bgRgb: [235, 235, 235], productRgb: [154, 154, 154],
      }));
      const jetBlack = measureProductToneSample(makeSyntheticProductScene({
        id: 'black', bgRgb: [235, 235, 235], productRgb: [38, 38, 38],
      }));

      const plan = planSetToneMatch([mid1, mid2, jetBlack], { scope: 'whole-set', maxExposureEv: 0.45, maxWbGainDelta: 0.1 });
      expect(plan.adjustments.get('black')!.exposureEv).toBe(0.45);
    });
  });
});

describe('deriveSetTarget', () => {
type Rgb3 = readonly [number, number, number];
const EDGE = 250;

/** Synthetic sample measured on a 250 px downscale; `source` is the full-size header dimension it stands for. */
function sample(id: string, options: {
  readonly bg: Rgb3;
  readonly fg?: Rgb3;
  readonly margin?: number;
  readonly productWidth?: number;
  readonly shadow?: 'contact' | 'right' | null;
  readonly source?: { readonly width: number; readonly height: number };
}): CatalogueSetRowMetrics {
  const { bg } = options;
  const fg = options.fg ?? [40, 90, 160];
  const top = Math.round((options.margin ?? 0.08) * EDGE);
  const h = EDGE - 2 * top;
  const w = options.productWidth ?? 120;
  const x0 = Math.round((EDGE - w) / 2);
  const base = top + h;
  const ellipse = options.shadow === 'contact' ? { x: EDGE / 2, y: base, rx: w * 0.62, ry: 6 }
    : options.shadow === 'right' ? { x: x0 + w * 1.5, y: base - h * 0.25, rx: w * 0.55, ry: h * 0.3 } : null;
  const data = new Uint8Array(EDGE * EDGE * 4);
  for (let y = 0; y < EDGE; y++) {
    for (let x = 0; x < EDGE; x++) {
      const p = (y * EDGE + x) * 4;
      const inside = x >= x0 && x < x0 + w && y >= top && y < base;
      let c: Rgb3 = inside ? fg : bg;
      if (!inside && ellipse) {
        const d = ((x - ellipse.x) / ellipse.rx) ** 2 + ((y - ellipse.y) / ellipse.ry) ** 2;
        if (d < 1) c = [0, 1, 2].map(i => encodeLinear(SRGB8_TO_LINEAR[bg[i]!]! * (1 - 0.4 * (1 - d)))) as unknown as Rgb3;
      }
      data[p] = c[0]; data[p + 1] = c[1]; data[p + 2] = c[2]; data[p + 3] = 255;
    }
  }
  const row = measureCatalogueSetRow({ photoId: id, raster: { width: EDGE, height: EDGE, data } });
  return { ...row, width: options.source?.width ?? 1000, height: options.source?.height ?? 1000 };
}

const WARM: Rgb3 = [0xf4, 0xf2, 0xee];
const FG: readonly Rgb3[] = [[40, 90, 160], [180, 60, 50], [60, 140, 70], [200, 150, 30], [120, 50, 140]];
const fiveWarm = (source?: { width: number; height: number }) =>
  FG.map((fg, i) => sample(`s${i}`, { bg: WARM, fg, productWidth: 100 + i * 8, shadow: 'contact', source }));

describe('deriveSetTarget', () => {
  it('fits a 1000 px cohort: 1000 x 1000, warm backdrop, 8% margin, contact shadow kept, small sources keep size', () => {
    const t = deriveSetTarget(fiveWarm(), { folderLongEdges: [1000, 1000, 1000, 1000, 1000, 320, 320] });
    expect(t.schema).toBe('catalogue-set-target-v1');
    expect(t.target.width).toBe(1000);
    expect(t.target.height).toBe(1000);
    expect(t.target.background).toBe('#f4f2ee');
    expect(Math.abs(t.target.margin - 0.08)).toBeLessThanOrEqual(0.005);
    expect(t.target.shadow).toBe('keep');
    expect(t.target.maxEnlargement).toBe(1.25);
    expect(t.target.whenTooSmall).toBe('keep-size');
    expect(t.target.baselineFraction).toBeCloseTo(0.92, 2);
    expect(t.cohortFit).toEqual({ longEdgeCount: 7, qualifyingCount: 5, qualifyingP25LongEdge: 1000, smallSourceCount: 2 });
    expect(t.sampleAgreement.shadowConsensus).toBe('contact (5/5)');
    expect(t.sampleAgreement.incompatibleSampleIds).toEqual([]);
    expect(t.warnings.join(' ')).toContain('2 source(s)');
  });

  it('snaps the canvas to the standard ladder from the qualifying cohort and keeps needs-check when nothing is small', () => {
    expect(deriveSetTarget(fiveWarm({ width: 1600, height: 1600 })).target).toMatchObject({ width: 1600, height: 1600, whenTooSmall: 'needs-check' });
    expect(deriveSetTarget(fiveWarm({ width: 2400, height: 2400 })).target).toMatchObject({ width: 2000, height: 2000 });
    expect(deriveSetTarget(fiveWarm({ width: 1400, height: 1400 })).target).toMatchObject({ width: 1200, height: 1200 });
    // Thumbnails alone: smallest canvas, every source keeps its size.
    const thumbs = deriveSetTarget(fiveWarm({ width: 320, height: 320 }));
    expect(thumbs.target).toMatchObject({ width: 1000, height: 1000, whenTooSmall: 'keep-size' });
    expect(thumbs.cohortFit.smallSourceCount).toBe(5);
    // Portrait samples get a 4:5 canvas.
    expect(deriveSetTarget(fiveWarm({ width: 1600, height: 2000 })).target).toMatchObject({ width: 1600, height: 2000 });
  });

  it('leaves out a disagreeing sample, snaps near-white to #ffffff and derives shadow consensus', () => {
    const odd = [...fiveWarm().slice(0, 4), sample('grey', { bg: [200, 200, 200], shadow: 'contact' })];
    const t = deriveSetTarget(odd);
    expect(t.sampleAgreement.incompatibleSampleIds).toEqual(['grey']);
    expect(t.target.background).toBe('#f4f2ee');
    expect(t.sampleAgreement.backgroundDe00Max).toBeGreaterThan(8);

    const white = deriveSetTarget(FG.slice(0, 3).map((fg, i) => sample(`w${i}`, { bg: [254, 254, 254], fg, shadow: null })));
    expect(white.target.background).toBe('#ffffff');
    expect(white.target.shadow).toBe('remove');
    expect(white.sampleAgreement.shadowConsensus).toBe('none (3/3)');

    const mixed = deriveSetTarget([
      sample('a', { bg: WARM, shadow: 'contact' }), sample('b', { bg: WARM, fg: FG[1], shadow: 'contact' }),
      sample('c', { bg: WARM, fg: FG[2], productWidth: 80, shadow: 'right' }), sample('d', { bg: WARM, fg: FG[3], productWidth: 80, shadow: 'right' }),
    ]);
    expect(mixed.sampleAgreement.shadowStyle).toBe('mixed');
    expect(mixed.target.shadow).toBe('keep');
  });

  it('refuses fewer than 3 or more than 12 samples', () => {
    const rows = fiveWarm();
    expect(() => deriveSetTarget(rows.slice(0, 2))).toThrow(RangeError);
    expect(() => deriveSetTarget([...rows, ...rows, ...rows])).toThrow(RangeError);
  });
});
});

describe('heroSpec', () => {
  const decodeSource = decodeSource2;
  function hero(options: { shadowY?: number; vignette?: boolean; lowContrast?: boolean; noContact?: boolean } = {}): DecodedSource {
    const width = 120, height = 100;
    const rgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const edge = Math.min(x, y, width - 1 - x, height - 1 - y);
      const subject = x >= 24 && x < 96 && y >= 12 && y < 86 &&
        (!options.noContact || y < 30 + Math.min(x - 24, 95 - x) * 1.6);
      const shadow = options.shadowY !== undefined && y >= options.shadowY && y < options.shadowY + 3 && x >= 25 && x < 95;
      const value = subject ? (options.lowContrast ? 235 : 70) : shadow ? 227 : options.vignette ? Math.min(255, 242 + edge) : 251;
      rgba.set([value, value, value, 255], (y * width + x) * 4);
    }
    return { width, height, rgba, orientation: 1, format: 'png', alphaInput: false };
  }

  describe('hero presentation', () => {
    it('derives exact size, white, fill and groundline from the existing cutout', () => {
      const result = measureHeroSpec(hero());
      expect(result.spec).toMatchObject({
        sizes: [{ name: 'hero', width: 120, height: 100 }], background: '#ffffff',
        framing: { rule: 'centre', margin: 0.13, baseline: { fraction: 0.86, role: 'product', view: 'front' } },
        shadow: 'none', mark: null,
      });
      expect(result.warnings).toContain('No contact shadow detected in the hero. Shadow is set to none.');
    });

    it('fits the existing output budgets while retaining the hero aspect', () => {
      const { spec } = deriveHeroSpec({ width: 4800, height: 2400, borderRgb: [242, 243, 244], fill: 0.8,
        contactY: null, subjectConfidence: 0, attachedShadow: false });
      expect(spec.sizes).toEqual([{ name: 'hero', width: 4000, height: 2000 }]);
      expect(spec.background).toBe('#f2f3f4');
    });

    it('omits the baseline below 0.95 confidence even when contact is reported', () => {
      const facts = { width: 120, height: 100, borderRgb: [255, 255, 255] as const, fill: 0.74,
        contactY: 86, subjectConfidence: 0.949, attachedShadow: false };
      expect(deriveHeroSpec(facts).spec.framing.baseline).toBeUndefined();
      expect(deriveHeroSpec({ ...facts, subjectConfidence: 0.95 }).spec.framing.baseline?.fraction).toBe(0.86);
      expect(measureHeroSpec(hero({ lowContrast: true })).spec.framing.baseline).toBeUndefined();
    });

    it('omits the baseline for a vignette and a subject with no supported contact', () => {
      const vignette = measureHeroSpec(hero({ vignette: true }));
      expect(vignette.spec.background).toBe('#f2f2f2');
      expect(vignette.spec.framing.baseline).toBeUndefined();
      expect(measureHeroSpec(hero({ noContact: true })).spec.framing.baseline).toBeUndefined();
    });

    it('rebuilds only a shadow touching the measured subject', () => {
      expect(measureHeroSpec(hero({ shadowY: 86 })).spec.shadow).toBe('rebuild');
      const detached = measureHeroSpec(hero({ shadowY: 89 }));
      expect(detached.spec.shadow).toBe('none');
      expect(measureHeroSpec(hero({ shadowY: 87 })).spec.shadow).toBe('none');
      expect(detached.warnings).toContain('No contact shadow detected in the hero. Shadow is set to none.');
    });

    it('measures past detached corner ink without extracting or modifying the artwork', () => {
      const photo = hero();
      for (let y = 93; y < 98; y++) for (let x = 103; x < 117; x++) {
        photo.rgba.set([70, 70, 70, 255], (y * photo.width + x) * 4);
      }
      const original = photo.rgba.slice();
      const result = measureHeroSpec(photo);
      expect(result.spec.framing.margin).toBe(0.13);
      expect(result.spec.framing.baseline?.fraction).toBe(0.86);
      expect(result.spec.mark).toBeNull();
      expect(photo.rgba).toEqual(original);
    });

    it('fills omitted fields and honours explicit fields, including a mark omission', () => {
      const measured = measureHeroSpec(hero());
      const explicit = { background: '#ceaabb', sizes: [{ name: 'small', width: 200, height: 144 }],
        framing: { margin: 0.2, baseline: { fraction: 0.8, role: 'alternate', view: 'side' } }, shadow: 'none', mark: null };
      expect(mergeHeroSpec(measured.spec, explicit)).toMatchObject(explicit);
      expect(mergeHeroSpec(measured.spec, { framing: { margin: 0.2 } }).framing).toMatchObject({
        margin: 0.2, baseline: measured.spec.framing.baseline,
      });
      expect(measured.warnings).toContain('Supply separate artwork in spec.mark.file to place a mark.');
      expect(() => mergeHeroSpec(measured.spec, { mark: {} })).toThrow('spec.mark.file');
      expect(mergeHeroSpec(measured.spec, { stages: { separation: 'marketplace-cpu' } }).framing.baseline).toBeUndefined();
      expect(mergeHeroSpec(measured.spec, { framing: { baseline: { fraction: 0.9 } } }).framing.baseline)
        .toEqual({ fraction: 0.9, role: 'product', view: 'front' });
    });

    it('allows a hero in place of a spec and accepts both for explicit overrides', () => {
      const argv = ['--assets', 'assets', '--listings', 'listings.json', '--out', 'out', '--local-only', '--on-error', 'fail'];
      expect(parseArgs([...argv, '--hero', 'reference.jpg']).hero).toMatch(/reference\.jpg$/u);
      expect(parseArgs([...argv, '--hero', 'reference.jpg', '--spec', 'spec.json']).spec).toMatch(/spec\.json$/u);
      expect(() => parseArgs(argv)).toThrow(/--spec|--hero/u);
    });
  });

  const runCli = promisify(execFile);
  const executeCli = (script: string, args: string[]) => runCli(process.execPath,
    ['node_modules/vite-node/vite-node.mjs', 'scripts/catalogue/' + script, ...args], { timeout: 25_000 });

  it('refuses a held-out hero name and a symlink resolving to it', async () => {
    const root = await mkdtemp(join(tmpdir(), 'hero-path-'));
    try {
      const reserved = join(root, 'holdout.jpg'), alias = join(root, 'approved.jpg');
      await writeFile(reserved, 'must not decode');
      await symlink(reserved, alias);
      await expect(readHeroSpec(reserved)).rejects.toThrow('Batch processing refuses held-out paths');
      await expect(readHeroSpec(alias)).rejects.toThrow('Batch processing refuses held-out paths');
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it('derives a reusable consistency spec, applies it in fix and lets explicit dimensions and margin win', async () => {
    const root = await mkdtemp(join(tmpdir(), 'hero-consistency-'));
    try {
      const input = join(root, 'assets'), heroPath = join(root, 'hero.png'), out = join(root, 'review');
      await mkdir(input);
      const packshot = hero();
      const inputPng = encodeRgba8Png({ ...packshot, data: packshot.rgba });
      await writeFile(join(input, 'sku.png'), inputPng);
      for (let p = 0; p < packshot.rgba.length; p += 4) {
        if (packshot.rgba[p] === 251) packshot.rgba.set([242, 243, 244], p);
      }
      await writeFile(heroPath, encodeRgba8Png({ ...packshot, data: packshot.rgba }));
      await executeCli('consistencyCli.ts', ['--input', input, '--out', out, '--hero', heroPath,
        '--width', '100', '--margin', '0.15']);
      const reportPath = join(out, 'report.json');
      const report = JSON.parse(await readFile(reportPath, 'utf8'));
      expect(report).toMatchObject({
        policy: { width: 100, height: 100, margin: 0.15 },
        spec: { background: '#f2f3f4', shadow: 'none', framing: { margin: 0.15, baseline: { fraction: 0.86 } } },
        hero: { derivedSpec: { sizes: [{ width: 120, height: 100 }], framing: { margin: 0.13 } },
          warnings: expect.arrayContaining(['Supply separate artwork in spec.mark.file to place a mark.']) },
      });
      expect(report.rows[0].measurement.subject.groundline).toBe(0.86);
      expect(report.rows[0].flags).toContainEqual(expect.objectContaining({ metric: 'background-colour', target: [242, 243, 244] }));
      const fixed = join(root, 'fixed');
      await executeCli('consistencyCli.ts', ['--report', reportPath, '--out', fixed, '--on-error', 'report-and-continue']);
      const manifest = JSON.parse(await readFile(join(fixed, 'manifest.json'), 'utf8'));
      expect(manifest.rows[0].operations).toMatchObject({ background: '#f2f3f4', shadow: 'none', baseline: { requested: 0.86 } });
      const decoded = decodeSource(await readFile(join(fixed, manifest.rows[0].output)));
      expect(decoded.ok && [...decoded.source.rgba.subarray(0, 4)]).toEqual([242, 243, 244, 255]);
      expect(await readFile(join(input, 'sku.png'))).toEqual(Buffer.from(inputPng));
    } finally { await rm(root, { recursive: true, force: true }); }
  }, 60_000);

  it('reads WebP, DNG, and profiled CMYK hero photos without crashing on decodeSource refusals', async () => {
    const root = await mkdtemp(join(tmpdir(), 'hero-decode-parity-'));
    const webpBytes = await readFile(resolve('native/colour-wasm/testdata/webp-lossy.webp'));
    const dngBytes = writeSyntheticDng({
      patches: [[245, 245, 245], [70, 70, 70], [70, 70, 70], [245, 245, 245]],
      columns: 2,
      patchSize: 16,
    }).bytes;
    const cmykBytes = Buffer.from([
      '/9j/7gAOQWRvYmUAZAAAAAAA/+EAIkV4aWYAAE1NACoAAAAIAAEBEgADAAAAAQAGAAAAAAAA/+IBUElDQ19QUk9GSUxFAAEBAAAB',
      'QAAAAAACEAAAcHJ0ckNNWUtMYWIgB+oAAQABAAAAAAAAYWNzcAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPbWAAEAAAAA',
      '0y0AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQTJCMAAAAJAAAACwbWZ0MgAAAAAE',
      'AwIAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAQAAAAIAAgAA//8AAP//AAD//wAA////AIAAgADMOIAAgAD/AIAA',
      'cGDMOIAAcGD/AGx4gADMOGx4gAD/AGx4cGDMOGx4cGChQKE0nUxueKE0nUyhQKE0jaxueKE0jayhQI2snUxueI2snUyhQI2sjaxu',
      'eI2sjawAAP//AAD//wAA////2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEB',
      'AQEBAQEBAQEBAQH/wAAUCAAIABAEQxEATREAWREASxEA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgED',
      'AwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdI',
      'SUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW',
      '19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oADgRDAE0AWQBLAAA/AP7+K/v4r+/iv7+K/wAAeiiiv//Z',
    ].join(''), 'base64');
    try {
      const webpPath = join(root, 'hero.webp');
      const dngPath = join(root, 'hero.dng');
      const cmykPath = join(root, 'hero-cmyk.jpg');
      await writeFile(webpPath, webpBytes);
      await writeFile(dngPath, dngBytes);
      await writeFile(cmykPath, cmykBytes);

      const webpHero = await readHeroSpec(webpPath);
      expect(webpHero.facts).toMatchObject({ width: 96, height: 64 });
      expect(webpHero.spec.sizes).toEqual([{ name: 'hero', width: 96, height: 64 }]);

      const dngHero = await readHeroSpec(dngPath);
      expect(dngHero.facts).toMatchObject({ width: 32, height: 32 });
      expect(dngHero.spec.sizes).toEqual([{ name: 'hero', width: 32, height: 32 }]);

      const cmykHero = await readHeroSpec(cmykPath);
      expect(cmykHero.facts).toMatchObject({ width: 8, height: 16 });
      expect(cmykHero.spec.sizes).toEqual([{ name: 'hero', width: 8, height: 16 }]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
