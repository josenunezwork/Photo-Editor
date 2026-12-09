import { describe, expect, it } from 'vitest';
import type { Layer, Raster, ResolvedMatte, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import type { RegionalRepairTraceEvent } from '@/lib/automation/generalImage/types';
import { projectWriteScope } from '@/lib/automation/generalImage/matteExpr';
import { SourceUnavailableError } from '@/lib/automation/generalImage/sources/types';
import {
  ABSOLUTE_CHROMA_SEAM_REASON,
  measureRemovalDraftDefects,
  shouldEscalateRemoval,
  WITNESS_ABSOLUTE_CHROMA_SEAM,
} from '@/lib/automation/generalImage/sources/removalFloorTrigger';
import { runLayerProgramFlow, type LayerProgramFlowInput } from './layerProgramFlow';
import { createFixture, rect, size } from './layerProgramFlow.unionPaid.fixture';

describe('q5-escalwire review reproductions', () => {
  it('1: paid comparison keeps the clean paid patch that fixed chroma-seam-absolute instead of dropping it on empty kinds and firing a second paid call', async () => {
    const f = createFixture('single');
    const mask = rect(14, 14, 68, 68);
    f.masks.s1 = mask;
    const width = size.width;
    const height = size.height;

    const surfaceRgb = (x: number, y: number): readonly [number, number, number] => {
      const tone = 132 + (((x * 7 + y * 11) % 9) - 4);
      const ca = ((x * 13 + y * 5) % 5) - 2;
      return [tone + ca, tone - ca, tone - 14];
    };
    const stickerRgb = [40, 65, 195] as const;
    // Isoluminant donor hue shift (+5 R, -2 G, -2 B => chromaSeamStep 4.104 >= 2.91, floor 1.98, all existing kinds clean).
    const localFillRgb = (x: number, y: number): readonly [number, number, number] => {
      const [r, g, b] = surfaceRgb(x, y);
      return [r + 5, g - 2, b - 2];
    };
    // Clean paid patch removes the coloured seam (chromaSeamStep 2.5165 < 2.91) with a +6 uniform brightness relight so the
    // ring/grain quality score ties within GENERATED_SELECTION_MIN_IMPROVEMENT (no-measurable-improvement), where localWitnessDefects decides.
    const paidFillRgb = (x: number, y: number): readonly [number, number, number] => {
      const [r, g, b] = surfaceRgb(x, y);
      return [r + 6, g + 6, b + 6];
    };

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const [r, g, b] = mask[i] ? stickerRgb : surfaceRgb(x, y);
        f.source.data.set([r, g, b, 255], i * 4);
      }
    }

    const localFull: Raster = { width, height, data: f.source.data.slice() };
    const cleanFull: Raster = { width, height, data: f.source.data.slice() };
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        if (!mask[i]) continue;
        const [lr, lg, lb] = localFillRgb(x, y);
        localFull.data.set([lr, lg, lb, 255], i * 4);
        const [cr, cg, cb] = paidFillRgb(x, y);
        cleanFull.data.set([cr, cg, cb, 255], i * 4);
      }
    }
    const fullMatte: ResolvedMatte = { roi: { x: 0, y: 0, width, height }, alpha: mask, band: new Uint8Array(width * height), reliable: true };
    const localCheck = measureRemovalDraftDefects({ before: f.source, draft: localFull, matte: fullMatte, core: mask });
    const paidCheck = measureRemovalDraftDefects({ before: f.source, draft: cleanFull, matte: fullMatte, core: mask });

    expect(localCheck.scores.chromaSeamStep).toBeGreaterThanOrEqual(WITNESS_ABSOLUTE_CHROMA_SEAM);
    expect(shouldEscalateRemoval(localCheck)).toMatchObject({
      escalate: true,
      reason: expect.stringContaining(ABSOLUTE_CHROMA_SEAM_REASON),
    });
    expect(shouldEscalateRemoval(paidCheck)).toEqual({ escalate: false, reason: 'clean-local-draft' });

    const removal: Extract<Layer, { kind: 'patch' }> = {
      id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'donor' },
    };
    const plan = {
      kind: 'layer-program-plan' as const, reframe: null, post: [], pre: [removal],
      queries: [{ id: 's1', query: { kind: 'find' as const, noun: 'blue sticker', count: 'one' as const } }],
      intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the sticker.' }], summary: 'Remove the sticker.',
    };
    const cores: Record<string, Uint8Array | null> = { s1: mask };
    const paidCalls: Source[] = [];
    const trace: RegionalRepairTraceEvent[] = [];

    const input: LayerProgramFlowInput = {
      ...f.flowInput,
      goal: 'Remove the blue sticker.',
      atlas: {
        ...f.flowInput.atlas,
        getMarkCore: (ref, _grid, roi) => {
          const core = 'part' in ref ? cores[ref.part] : undefined;
          return core ? (roi ? projectWriteScope(core, size, size, roi) : core) : null;
        },
      },
      scene: {
        ...f.flowInput.scene,
        markRemoval: true,
        parts: [{ id: 's1', kind: 'object', label: 'sticker', reliable: true, box: { left: 1458, top: 1458, right: 8542, bottom: 8542 } }],
      },
      competitionConfig: { enabledKinds: { removal: true } },
      groundQuery: (query) => {
        cores.s1 = mask;
        return { kind: 'resolved', id: query.id, reliable: true, unconfirmed: true as const, box: { left: 0, top: 0, right: 10000, bottom: 10000 } };
      },
      hasImageServiceCapacity: () => true,
      hasPaidComparisonCapacity: () => true,
      maySendAnotherPaidCall: () => true,
      onRegionalRepairTrace: event => { trace.push(event); },
      propose: async context => context.mode === 'plan'
        ? plan
        : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain result.', deliverBestDraft: true, summary: 'Retain result.' },
      review: async () => ({ state: 'clean', doubts: [] }),
      runSource: (operation, crop) => {
        const isPaid = 'generative' in operation;
        if (isPaid) paidCalls.push(operation);
        else if (!('inpaint' in operation)) throw new SourceUnavailableError('remove-mark', 'Unavailable');
        const data = crop.data.slice();
        for (let y = 0; y < crop.height; y++) {
          for (let x = 0; x < crop.width; x++) {
            const gx = x + crop.roi.x;
            const gy = y + crop.roi.y;
            if (!mask[gy * width + gx]) continue;
            const [r, g, b] = isPaid ? paidFillRgb(gx, gy) : localFillRgb(gx, gy);
            data.set([r, g, b, 255], (y * crop.width + x) * 4);
          }
        }
        return { ...crop, data };
      },
    };

    const outcome = await runLayerProgramFlow(input);
    expect(paidCalls).toHaveLength(1);
    const comparisons = trace.filter(e => e.stage === 'comparison');
    expect(comparisons).toHaveLength(1);
    expect(comparisons[0]).toMatchObject({
      admitted: true,
      reason: expect.stringContaining('local-witness-defect'),
    });
    expect('execution' in outcome && outcome.execution).toBeTruthy();
  });

  it('2: truth-identical clean margin removal with < WITNESS_SEAM_MIN_PAIRS surround crossings does not false-escalate on +-2 RGB sensor grain', () => {
    // Narrow top-margin ROI (width 9, height 60): a 32-pixel corner mark (x in 0..7, y in 0..3) touches top/left frame edge
    // and sits 1 px from the right edge (x + 2 = 9 >= width), so only its 8 bottom crossings (y = 3 -> 4 -> 5) enter
    // measureBoundarySeam (pairs = 8 < WITNESS_SEAM_MIN_PAIRS = 16), while y = 4..59 provides > 400 clean surround pixels.
    const W = 9, H = 60;
    const make = (px: (x: number, y: number) => readonly [number, number, number]): Raster => {
      const data = new Uint8Array(W * H * 4);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const [r, g, b] = px(x, y);
        data.set([r, g, b, 255], (y * W + x) * 4);
      }
      return { width: W, height: H, data };
    };
    const inMark = (x: number, y: number) => x < 8 && y < 4;
    const truthPixel = (x: number, y: number): readonly [number, number, number] => {
      const g = ((x * 5 + y * 3) % 3) - 1;
      const c = y >= 3 && y <= 5 ? (y % 2 === 0 ? -2 : 2) : 0;
      return [180 + g + c, 176 + g - c, 170 + g];
    };
    const truth = make(truthPixel);
    const before = make((x, y) => (inMark(x, y) ? [210, 32, 36] : truthPixel(x, y)));
    const alpha = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (inMark(x, y)) alpha[y * W + x] = 255;
    const matte: ResolvedMatte = { roi: { x: 0, y: 0, width: W, height: H }, alpha, band: new Uint8Array(W * H), reliable: true };

    const witness = measureRemovalDraftDefects({ before, draft: truth, matte, core: alpha });
    expect(shouldEscalateRemoval(witness).escalate).toBe(false);
  });

  it('3: truth-identical clean removal on a colour-grained surface (chromaSeamFloor >= 2.91) does not false-escalate', () => {
    const W = 120, H = 100;
    let seed = 19;
    const next = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 0x100000000; };
    const field = Array.from({ length: W * H }, () => [
      Math.round(148 + (next() - 0.5) * 8),
      Math.round(140 + (next() - 0.5) * 8),
      Math.round(126 + (next() - 0.5) * 8),
    ] as const);
    const make = (px: (x: number, y: number) => readonly [number, number, number]): Raster => {
      const data = new Uint8Array(W * H * 4);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const [r, g, b] = px(x, y);
        data.set([r, g, b, 255], (y * W + x) * 4);
      }
      return { width: W, height: H, data };
    };
    const inMark = (x: number, y: number) => Math.hypot(x - 60, y - 50) <= 16;
    const truth = make((x, y) => field[y * W + x]!);
    const before = make((x, y) => (inMark(x, y) ? [210, 34, 38] : field[y * W + x]!));
    const alpha = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (inMark(x, y)) alpha[y * W + x] = 255;
    const matte: ResolvedMatte = { roi: { x: 0, y: 0, width: W, height: H }, alpha, band: new Uint8Array(W * H), reliable: true };

    const witness = measureRemovalDraftDefects({ before, draft: truth, matte, core: alpha });
    expect(shouldEscalateRemoval(witness).escalate).toBe(false);
  });
});
