import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { paidPatchPrompt } from '@/lib/automation/generalImage/paidPatchPrompt';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageServiceRequest, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { writePngRgba } from '../engine-eval/imageIo';
import { outsideWrites } from '../engine-eval/removalMaskAtlas';
import { ImageServiceFailure } from '../generalImageWorker/imageServiceFailure';
import {
  groundCatalogueRemoval,
  runCatalogueRemoval,
  type CataloguePaidCleanPlateReceipt,
} from './cohortMaskEngine';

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
