import { describe, expect, it, vi } from 'vitest';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { outsideWrites } from '../engine-eval/removalMaskAtlas';
import {
  estimateDirectionalShadowCover,
  liftCatalogueShadowCloud,
  suppressCatalogueInkGhosts,
  type CohortInk,
} from './cohortGhostSuppression';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { paidPatchPrompt } from '@/lib/automation/generalImage/paidPatchPrompt';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageServiceRequest, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { writePngRgba } from '../engine-eval/imageIo';
import { ImageServiceFailure } from '../generalImageWorker/imageServiceFailure';
import { groundCatalogueRemoval, runCatalogueRemoval, type CataloguePaidCleanPlateReceipt } from './cohortMaskEngine';

const ink = { rgb: [209, 74, 54] as const, opacity: 0.69 };
const grey = [80, 80, 80, 255];
const mix = (rgb: number[], opacity: number) => [
  ...ink.rgb.map((pigment, c) => Math.round(rgb[c]! * (1 - opacity) + pigment * opacity)), 255,
];

function scene(width = 83, height = 71) {
  const data = new Uint8Array(width * height * 4);
  const permission = new Uint8Array(width * height);
  for (let i = 0; i < permission.length; i++) data.set(grey, i * 4);
  const source: Raster = { width, height, data };
  const draft = { ...source, data: data.slice() };
  const offset = (x: number, y: number) => y * width + x;
  for (let y = 26; y < 43; y++) {
    for (let x = 24; x < 44; x++) permission[offset(x, y)] = 255;
  }
  function paint(x: number, y: number, original: number[], fill = original) {
    source.data.set(original, 4 * offset(x, y));
    draft.data.set(fill, 4 * offset(x, y));
  }
  return { source, draft, permission, offset, paint };
}

describe('catalogue ink ghost suppression', () => {
  it.each([[83, 71], [149, 127]])('locks transparency, protection, and mask edge on %i × %i', (width, height) => {
    const { source, draft, permission, paint, offset } = scene(width, height);
    const protectedPixels = new Uint8Array(permission.length);
    protectedPixels[offset(25, 29)] = 255;
    permission[offset(27, 29)] = 254;
    const retained = mix(grey, 0.42);
    for (const x of [23, 24, 25, 27]) paint(x, 29, mix(grey, 0.65), retained);
    paint(26, 29, mix(grey, 0.65), [...retained.slice(0, 3), 254]);
    paint(24, 30, grey, retained);
    const { raster, stats } = suppressCatalogueInkGhosts(source, draft, permission, ink, protectedPixels);
    expect(stats).toMatchObject({ entered: 1, corrected: 1, sourceRejected: 1 });
    expect(stats.examined).toBeGreaterThan(300);
    const only = new Uint8Array(permission.length);
    only[offset(24, 29)] = 255;
    expect(outsideWrites(draft, raster, only)).toBe(0);
    for (let c = 0; c < 3; c++) expect(Math.abs(raster.data[4 * offset(24, 29) + c]! - grey[c]!)).toBeLessThanOrEqual(1);
    expect(draft.data.slice(4 * offset(24, 29), 4 * offset(24, 29) + 4)).toEqual(Uint8Array.from(retained));
  });

  it('requires evidence above the clean ring envelope even when the local fill is redder', () => {
    const { source, draft, permission, paint } = scene();
    const warm = mix(grey, 0.30);
    for (let y = 16; y < 22; y++) for (let x = 25; x < 44; x++) paint(x, y, warm);
    paint(33, 34, warm);
    const { raster, stats } = suppressCatalogueInkGhosts(source, draft, permission, ink);
    expect(stats).toMatchObject({ entered: 1, envelopeRejected: 1, corrected: 0 });
    expect(raster).toBe(draft);
  });

  it('rejects gold and tan with excess opponent chroma', () => {
    const { source, draft, permission, paint } = scene();
    paint(33, 34, [231, 166, 58, 255]);
    paint(34, 34, [119, 106, 89, 255]);
    const { raster, stats } = suppressCatalogueInkGhosts(source, draft, permission, ink);
    expect(stats).toMatchObject({ entered: 1, hueRejected: 2, corrected: 0 });
    expect(raster).toBe(draft);
  });

  it('discriminates either side of the 18-degree cone when the crimson ratio alone accepts both', () => {
    const { source, draft, permission, paint, offset } = scene();
    paint(33, 34, [150, 60, 78, 255]);
    paint(34, 34, [150, 60, 79, 255]);
    const { raster, stats } = suppressCatalogueInkGhosts(source, draft, permission, ink);
    expect(stats).toMatchObject({ entered: 1, hueRejected: 1, corrected: 1 });
    const corrected = new Uint8Array(permission.length);
    corrected[offset(33, 34)] = 255;
    expect(outsideWrites(draft, raster, corrected)).toBe(0);
  });

  it('suppresses red, blue, and amber chroma slivers >= 90% with insideRgbMae <= 4.0 while rejecting > 18-degree hues', () => {
    const inks: readonly CohortInk[] = [
      { rgb: [224, 36, 23], opacity: 0.64 },
      { rgb: [28, 82, 232], opacity: 0.62 },
      { rgb: [250, 151, 16], opacity: 0.66 },
    ];
    let totalResidualBefore = 0, totalResidualAfter = 0, totalHueRejected = 0;
    for (const seedInk of inks) {
      const { source, draft, permission, paint, offset } = scene(96, 84);
      const blend = (rgb: number[], alpha: number) => [
        ...seedInk.rgb.map((p, c) => Math.round(rgb[c]! * (1 - alpha) + p * alpha)), 255,
      ];
      const sliverPixels: number[] = [];
      for (let y = 28; y < 40; y++) {
        for (let x = 28; x < 31; x++) {
          paint(x, y, blend(grey, seedInk.opacity), blend(grey, 0.34));
          sliverPixels.push(offset(x, y));
        }
      }
      // Plant an adversarial colour with positive ink-axis projection but > 25 deg off-hue from each seed ink.
      const adversarial = seedInk.rgb[2] > 180
        ? [165, 52, 215, 255]
        : seedInk.rgb[1] > 120
          ? [232, 48, 42, 255]
          : [231, 166, 58, 255];
      paint(38, 34, adversarial, adversarial);
      const { raster, stats } = suppressCatalogueInkGhosts(source, draft, permission, seedInk);
      expect(stats.entered).toBe(1);
      expect(stats.corrected).toBe(sliverPixels.length);
      expect(stats.hueRejected).toBeGreaterThanOrEqual(1);
      totalResidualBefore += stats.residualBefore;
      totalResidualAfter += stats.residualAfter;
      totalHueRejected += stats.hueRejected;
      expect(outsideWrites(draft, raster, permission)).toBe(0);

      let err = 0;
      for (const p of sliverPixels) {
        for (let c = 0; c < 3; c++) err += Math.abs(raster.data[4 * p + c]! - grey[c]!);
      }
      const mae = err / (sliverPixels.length * 3);
      expect(mae).toBeLessThanOrEqual(4.0);
    }
    const reduction = 1 - totalResidualAfter / totalResidualBefore;
    expect(reduction).toBeGreaterThanOrEqual(0.90);
    expect(totalHueRejected).toBeGreaterThanOrEqual(3);
  });

  it('produces 0/20 false triggers across 20 gold, tan, sandstone, bronze, and red-product control fixtures', () => {
    const controls: readonly (readonly [number, number, number])[] = [
      // Yellow / gold labels & brass plates
      [231, 166, 58], [240, 192, 68], [218, 172, 64], [202, 152, 48], [246, 210, 92],
      // Warm tan / sandstone / cedar cabinets
      [119, 106, 89], [221, 204, 176], [198, 172, 138], [176, 148, 118], [154, 132, 106],
      // Dark bronze & warm copper metal
      [92, 74, 58], [116, 86, 62], [138, 96, 66], [84, 62, 48], [108, 78, 56],
      // Genuine red / terracotta product surfaces (clean exterior ring matches interior)
      [196, 62, 48], [182, 54, 44], [212, 78, 60], [168, 48, 42], [148, 52, 46],
    ];
    expect(controls.length).toBe(20);
    let falseTriggers = 0;
    let adversarialRejected = 0;
    for (const [idx, colour] of controls.entries()) {
      const width = 83, height = 71;
      const data = new Uint8Array(width * height * 4);
      const permission = new Uint8Array(width * height);
      const isUniformRedProduct = idx >= 15;
      for (let i = 0; i < width * height; i++) {
        // Uniform red-product controls fill the whole panel; gold/tan/bronze controls test isolated badges on grey too.
        const base = isUniformRedProduct ? [colour[0], colour[1], colour[2], 255] : grey;
        data.set(base, i * 4);
      }
      for (let y = 26; y < 43; y++) {
        for (let x = 24; x < 44; x++) {
          const p = y * width + x;
          permission[p] = 255;
          if (!isUniformRedProduct && x >= 30 && x < 38 && y >= 31 && y < 37) {
            data.set([colour[0], colour[1], colour[2], 255], p * 4);
          }
        }
      }
      const source: Raster = { width, height, data };
      const draft: Raster = { width, height, data: data.slice() };
      const { raster, stats } = suppressCatalogueInkGhosts(source, draft, permission, ink);
      if (stats.corrected > 0 || raster !== draft) falseTriggers++;
      adversarialRejected += stats.hueRejected + stats.envelopeRejected;
    }
    expect(falseTriggers).toBe(0);
    expect(adversarialRejected).toBeGreaterThan(0);
  });

  it('lifts directional knockout shadow clouds + bright rims while rejecting clean and uncorrelated scenes', () => {
    const width = 128, height = 112;
    const baseTone = [174, 170, 164, 255];
    const cleanData = new Uint8Array(width * height * 4);
    const permission = new Uint8Array(width * height);
    const protectedPixels = new Uint8Array(width * height);
    const inkMask = new Uint8Array(width * height);

    for (let i = 0; i < width * height; i++) cleanData.set(baseTone, i * 4);
    for (let y = 18; y < 96; y++) {
      for (let x = 18; x < 110; x++) permission[y * width + x] = 255;
    }
    // Diagonal glyph stroke inside [34..78, 34..72].
    for (let y = 34; y < 72; y++) {
      for (let x = 34; x < 46; x++) inkMask[y * width + x] = 255;
      for (let x = 58; x < 70; x++) inkMask[y * width + x] = 255;
    }
    // Protect a pixel right inside the shadow path.
    protectedPixels[50 * width + 50] = 255;
    permission[50 * width + 50] = 0;

    const cover = estimateDirectionalShadowCover(inkMask, width, height, [8, 4], 2.0);
    const sourceData = cleanData.slice();
    const draftData = cleanData.slice();
    const strength = 0.45;
    const shadowRgb: readonly [number, number, number] = [11, 11, 11];
    const shadowZone: number[] = [];

    for (let p = 0; p < width * height; p++) {
      const off = p * 4;
      const g = inkMask[p]! ? 1 : 0;
      const c = cover[p]!;
      const aSh = c * strength;
      const aInk = g * 0.64;
      for (let ch = 0; ch < 3; ch++) {
        const shadowed = cleanData[off + ch]! * (1 - aSh) + shadowRgb[ch]! * aSh;
        sourceData[off + ch] = Math.round(shadowed * (1 - aInk) + ink.rgb[ch]! * aInk);
      }
      if (permission[p] === 255 && c > 0.05) {
        shadowZone.push(p);
        for (let ch = 0; ch < 3; ch++) {
          draftData[off + ch] = Math.round(cleanData[off + ch]! * (1 - aSh) + shadowRgb[ch]! * aSh);
        }
      }
    }
    // Plant +18% bright deconvolution rim on left edge of stroke where cover < 0.06.
    for (let y = 36; y < 70; y++) {
      for (let x = 32; x < 34; x++) {
        const p = y * width + x;
        if (permission[p] === 255 && cover[p]! < 0.06 && !inkMask[p]) {
          for (let ch = 0; ch < 3; ch++) {
            draftData[p * 4 + ch] = Math.min(255, Math.round(cleanData[p * 4 + ch]! * 1.18));
          }
        }
      }
    }

    const source: Raster = { width, height, data: sourceData };
    const draft: Raster = { width, height, data: draftData };
    const lifted = liftCatalogueShadowCloud(source, draft, permission, { cover, inkMask, shadowRgb }, protectedPixels);
    expect(lifted.stats.shadowEntered).toBe(1);
    expect(lifted.stats.shadowTriggered).toBe(1);
    expect(lifted.stats.shadowCorrelation).toBeGreaterThanOrEqual(0.9);
    expect(lifted.stats.shadowCorrected).toBeGreaterThan(200);
    expect(lifted.stats.rimOvershootCorrected).toBeGreaterThan(20);
    expect(outsideWrites(draft, lifted.raster, permission)).toBe(0);

    let errBefore = 0, errAfter = 0;
    for (const p of shadowZone) {
      for (let ch = 0; ch < 3; ch++) {
        errBefore += Math.abs(draft.data[p * 4 + ch]! - cleanData[p * 4 + ch]!);
        errAfter += Math.abs(lifted.raster.data[p * 4 + ch]! - cleanData[p * 4 + ch]!);
      }
    }
    const maeBefore = errBefore / (shadowZone.length * 3);
    const maeAfter = errAfter / (shadowZone.length * 3);
    expect(maeAfter).toBeLessThan(maeBefore * 0.25);
    expect(maeAfter).toBeLessThanOrEqual(4.0);

    // Clean sham (draft == clean) must be rejected cleanly with 0 pixels changed.
    const cleanRaster: Raster = { width, height, data: cleanData };
    const cleanCheck = liftCatalogueShadowCloud(source, cleanRaster, permission, { cover, inkMask, shadowRgb }, protectedPixels);
    expect(cleanCheck.stats.shadowTriggered).toBe(0);
    expect(cleanCheck.stats.shadowRejected).toBe(1);
    expect(cleanCheck.raster).toBe(cleanRaster);
  });
});

describe('cohortMaskEngine.paidCleanPlate', () => {
  const GEMINI_SERVICE = {
    provider: 'gemini',
    model: 'gemini-nano-banana-2.1',
    executionRevision: 'gemini-image-jpeg-full-frame-auto-v4',
    maxCostMicrosPerCall: 1_500_000,
  } as const;

  function sha256(bytes: Uint8Array): string {
    return createHash('sha256').update(bytes).digest('hex');
  }

  function makeCatalogueFixture(structured: boolean) {
    const width = 200;
    const height = 180;
    const clean: Raster = { width, height, data: new Uint8Array(width * height * 4) };
    const marked: Raster = { width, height, data: new Uint8Array(width * height * 4) };
    const mask = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = y * width + x;
        const inMark = x >= 68 && x < 124 && y >= 66 && y < 108;
        let tone = 162;
        if (structured) {
          // Horizontal louvers crossed by a recessed vertical bezel and diagonal illumination gradient
          // so local fill collapses while a G06 clean-plate recovers exact structure.
          const louver = y % 10 < 4 ? 54 : 186;
          const grad = Math.round(((x - 100) * 0.18) + ((y - 90) * 0.14));
          const inBezel = x >= 92 && x < 100;
          tone = Math.max(24, Math.min(230, (inBezel ? 36 : louver) + grad));
        }
        clean.data.set([tone, tone, tone, 255], i * 4);
        marked.data.set(inMark ? [222, 34, 42, 255] : [tone, tone, tone, 255], i * 4);
        if (inMark) mask[i] = 255;
      }
    }
    const item = {
      id: structured ? 'v2-catalogue-mask-0101' : 'v2-catalogue-mask-0102',
      group: 'cohort-text',
      seedBox: [68, 66, 124, 108] as const,
      grounding: 'mark-stroke' as const,
      erodedSam: false,
    };
    return { width, height, clean, marked, mask, item };
  }

  function makeLocalWorker(fillTone: number): GeneralImageWorkerPort {
    const unavailable = async (): Promise<never> => {
      throw new Error('Unexpected model call in offline catalogue test.');
    };
    return {
      runLayerSource: async request => {
        if (request.kind !== 'remove-mark') {
          return { kind: 'refused', sourceKind: request.kind, reason: 'Local mock refuses non-remove-mark.' };
        }
        const bytes = decodeGeneralImagePixels(request.crop)!;
        const alpha = Buffer.from(request.alpha8Base64, 'base64');
        for (let i = 0; i < alpha.length; i += 1) {
          if (!alpha[i]) continue;
          bytes[i * 4] = fillTone;
          bytes[i * 4 + 1] = fillTone;
          bytes[i * 4 + 2] = fillTone;
          bytes[i * 4 + 3] = 255;
        }
        return {
          kind: 'pixels',
          pixels: encodeGeneralImagePixels(request.crop.width, request.crop.height, bytes)!,
          summary: 'Local mock fill.',
          measurements: {},
        };
      },
      status: unavailable,
      propose: unavailable,
      experiment: unavailable,
      imageEdit: unavailable,
      cancel: unavailable,
    };
  }

  describe('Catalogue production paid-removal route (runCatalogueRemoval + removalFloorTrigger + clean-plate + selector)', () => {
    it('triggers on structured louver collapse, dispatches one G06 clean-plate draft, and accepts better clean-plate', async () => {
      await mkdir('.tmp', { recursive: true });
      const dir = await mkdtemp(join('.tmp', 'catalogue-paid-rem-'));
      try {
        const { width, height, clean, marked, mask, item } = makeCatalogueFixture(true);
        const sourcePath = join(dir, 'source.png');
        await writePngRgba(sourcePath, marked);
        const ground = await groundCatalogueRemoval(item, dir, sourcePath);
        const worker = makeLocalWorker(124);
        const support = { mask };

        const control = await runCatalogueRemoval(item, dir, worker, ground, support);
        expect(control.result).toBeDefined();
        expect(control.stats.paidCleanPlate).toBeUndefined();

        const requests: GeneralImageServiceRequest[] = [];
        const receipts: CataloguePaidCleanPlateReceipt[] = [];
        const imageEdit = vi.fn<GeneralImageWorkerPort['imageEdit']>(async request => {
          requests.push(request);
          const maskBytes = decodeGeneralImagePixels(request.mask!)!;
          const out = marked.data.slice();
          for (let i = 0; i < width * height; i += 1) {
            if (maskBytes[i * 4 + 3] === 0) continue;
            out[i * 4] = clean.data[i * 4]!;
            out[i * 4 + 1] = clean.data[i * 4 + 1]!;
            out[i * 4 + 2] = clean.data[i * 4 + 2]!;
            out[i * 4 + 3] = 255;
          }
          return {
            pixels: encodeGeneralImagePixels(width, height, out)!,
            summary: 'Clean-plate candidate',
            measurements: { outsideFeatherMaxDelta: 0 },
            chargedMicros: 36_000,
            costStatus: 'actual',
            reservedMicros: request.maxCostMicros,
          };
        });

        const paid = await runCatalogueRemoval(item, dir, worker, ground, support, undefined, {
          paidCleanPlate: {
            enabled: true,
            imageEdit,
            imageService: GEMINI_SERVICE,
            maxCostMicros: 150_000,
            onReceipt: r => receipts.push(r),
          },
        });
        expect(requests).toHaveLength(1);
        expect(requests[0]).toMatchObject({
          cropOnly: true,
          quality: 'low',
          patchKind: 'clean-plate',
          maxCostMicros: 150_000,
          prompt: paidPatchPrompt('', { kind: 'clean-plate', width, height }),
        });
        expect(receipts).toHaveLength(1);
        expect(paid.stats.paidCleanPlate, JSON.stringify({ route: control.stats.route, paidCleanPlate: paid.stats.paidCleanPlate })).toMatchObject({
          triggered: true,
          dispatched: true,
          status: 'paid-accepted',
          winner: 'paid',
          chargedMicros: 36_000,
        });
        expect(paid.stats.route).toBe('source:generative:clean-plate');
        expect(outsideWrites(marked, paid.result!, mask)).toBe(0);
        expect(sha256(paid.result!.data)).toBe(sha256(clean.data));
        expect(sha256(paid.reference!.data)).toBe(sha256(control.result!.data));
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });

    it('keeps local byte-identical when selector rejects a worse clean-plate or cap refuses dispatch', async () => {
      await mkdir('.tmp', { recursive: true });
      const dir = await mkdtemp(join('.tmp', 'catalogue-paid-refuse-'));
      try {
        const { width, height, marked, mask, item } = makeCatalogueFixture(true);
        const sourcePath = join(dir, 'source.png');
        await writePngRgba(sourcePath, marked);
        const ground = await groundCatalogueRemoval(item, dir, sourcePath);
        const worker = makeLocalWorker(124);
        const support = { mask };

        const control = await runCatalogueRemoval(item, dir, worker, ground, support);
        const controlSha = sha256(control.result!.data);

        // 1. Worse clean-plate draft rejected by selector.
        const badImageEdit = vi.fn<GeneralImageWorkerPort['imageEdit']>(async request => {
          const maskBytes = decodeGeneralImagePixels(request.mask!)!;
          const out = marked.data.slice();
          for (let i = 0; i < width * height; i += 1) {
            if (maskBytes[i * 4 + 3] === 0) continue;
            out[i * 4] = 190;
            out[i * 4 + 1] = 88;
            out[i * 4 + 2] = 96;
            out[i * 4 + 3] = 255;
          }
          return {
            pixels: encodeGeneralImagePixels(width, height, out)!,
            summary: 'Degraded plate',
            measurements: { outsideFeatherMaxDelta: 0 },
            chargedMicros: 36_000,
            costStatus: 'actual',
          };
        });
        const rejected = await runCatalogueRemoval(item, dir, worker, ground, support, undefined, {
          paidCleanPlate: {
            enabled: true,
            imageEdit: badImageEdit,
            imageService: GEMINI_SERVICE,
            maxCostMicros: 150_000,
          },
        });
        expect(badImageEdit).toHaveBeenCalledOnce();
        expect(rejected.stats.paidCleanPlate).toMatchObject({
          triggered: true,
          dispatched: true,
          status: 'paid-kept-local',
          winner: 'local',
        });
        expect(sha256(rejected.result!.data)).toBe(controlSha);

        // 2. Zero remaining budget refuses BEFORE dispatching.
        const zeroBudgetEdit = vi.fn<GeneralImageWorkerPort['imageEdit']>();
        const budgetBlocked = await runCatalogueRemoval(item, dir, worker, ground, support, undefined, {
          paidCleanPlate: {
            enabled: true,
            imageEdit: zeroBudgetEdit,
            imageService: GEMINI_SERVICE,
            maxCostMicros: 150_000,
            remainingBudgetMicros: () => 0,
          },
        });
        expect(zeroBudgetEdit).not.toHaveBeenCalled();
        expect(budgetBlocked.stats.paidCleanPlate).toMatchObject({
          triggered: true,
          dispatched: false,
          status: 'refused-budget',
          winner: 'local',
          chargedMicros: 0,
        });
        expect(sha256(budgetBlocked.result!.data)).toBe(controlSha);

        // 3. Adapter-level allowance refusal settles $0 and keeps local byte-identical.
        const adapterRefusedEdit = vi.fn<GeneralImageWorkerPort['imageEdit']>(async () => {
          throw new ImageServiceFailure('billing', 'notSent', 'Allowance insufficient.', undefined, 'allowance-insufficient');
        });
        const adapterRefused = await runCatalogueRemoval(item, dir, worker, ground, support, undefined, {
          paidCleanPlate: {
            enabled: true,
            imageEdit: adapterRefusedEdit,
            imageService: GEMINI_SERVICE,
            maxCostMicros: 150_000,
          },
        });
        expect(adapterRefusedEdit).toHaveBeenCalledOnce();
        expect(adapterRefused.stats.paidCleanPlate).toMatchObject({
          triggered: true,
          dispatched: false,
          status: 'refused-budget',
          winner: 'local',
          chargedMicros: 0,
        });
        expect(sha256(adapterRefused.result!.data)).toBe(controlSha);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });

    it('never triggers on a uniform panel and stays byte-identical when paid is on or off', async () => {
      await mkdir('.tmp', { recursive: true });
      const dir = await mkdtemp(join('.tmp', 'catalogue-paid-uniform-'));
      try {
        const { marked, mask, item } = makeCatalogueFixture(false);
        const sourcePath = join(dir, 'source.png');
        await writePngRgba(sourcePath, marked);
        const ground = await groundCatalogueRemoval(item, dir, sourcePath);
        const worker = makeLocalWorker(162);
        const support = { mask };

        const control = await runCatalogueRemoval(item, dir, worker, ground, support);
        const imageEdit = vi.fn<GeneralImageWorkerPort['imageEdit']>();
        const paidOn = await runCatalogueRemoval(item, dir, worker, ground, support, undefined, {
          paidCleanPlate: {
            enabled: true,
            imageEdit,
            imageService: GEMINI_SERVICE,
            maxCostMicros: 150_000,
          },
        });
        const paidOff = await runCatalogueRemoval(item, dir, worker, ground, support, undefined, {
          paidCleanPlate: {
            enabled: false,
            imageEdit,
            imageService: GEMINI_SERVICE,
            maxCostMicros: 150_000,
          },
        });
        expect(imageEdit).not.toHaveBeenCalled();
        expect(paidOn.stats.paidCleanPlate).toMatchObject({
          triggered: false,
          dispatched: false,
          status: 'not-triggered',
          winner: 'local',
        });
        expect(paidOff.stats.paidCleanPlate).toBeUndefined();
        expect(sha256(paidOn.result!.data)).toBe(sha256(control.result!.data));
        expect(sha256(paidOff.result!.data)).toBe(sha256(control.result!.data));
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });
  });
});
