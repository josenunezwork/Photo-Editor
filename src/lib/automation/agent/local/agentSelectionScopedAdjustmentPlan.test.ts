import { describe, expect, it } from 'vitest';

import { createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask, type Selection } from '@/model/Selection';
import {
  buildSelectionScopedAdjustmentPlanV1,
  captureReviewedSelectionAlpha8V1,
  isMintedSelectionScopedAdjustmentPlanV1,
  reviewedSelectionAlpha8DigestAsyncV1,
  reviewedSelectionAlpha8DigestV1,
  reviewedSelectionCoverageBpsV1,
  SELECTION_SCOPED_ADJUSTMENT_HISTORY_COST_V1,
  SELECTION_SCOPED_ADJUSTMENT_STEPS_V1,
  type BuildSelectionScopedAdjustmentPlanInputV1,
} from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import type { AgentAddAdjustmentV1 } from '@/lib/automation/agent/agentAdjustment';

const ADJUSTMENT: AgentAddAdjustmentV1 = Object.freeze({
  action: 'add' as const,
  target: 'layer' as const,
  layer: 'layer-1',
  op: 'exposure' as const,
  params: Object.freeze({ exposure: 0.4 }),
});

function input(
  overrides: Partial<BuildSelectionScopedAdjustmentPlanInputV1> = {},
): BuildSelectionScopedAdjustmentPlanInputV1 {
  return {
    documentId: 'doc-1',
    basedOnRevision: 3,
    canvasGeneration: 7,
    activeLayerHandle: 'layer-1',
    selection: { width: 10, height: 10, digest: 'a8:10x10:100:1:2', coverageBps: 2500, provenance: 'lasso' },
    adjustment: ADJUSTMENT,
    ...overrides,
  };
}

describe('buildSelectionScopedAdjustmentPlanV1', () => {
  it('builds the typed three-step plan at history cost three', () => {
    const plan = buildSelectionScopedAdjustmentPlanV1(input())!;
    expect(plan.schema).toBe('gimpshop.selection-scoped-adjustment-plan.v1');
    expect(plan.source).toBe('local-planner');
    expect(plan.steps).toEqual(SELECTION_SCOPED_ADJUSTMENT_STEPS_V1);
    expect(plan.historyCost).toBe(SELECTION_SCOPED_ADJUSTMENT_HISTORY_COST_V1);
    expect(plan.historyCost).toBe(3);
    expect(Object.isFrozen(plan)).toBe(true);
    expect(Object.isFrozen(plan.selection)).toBe(true);
  });

  it('carries correlation facts and a digest, never selection bytes', () => {
    const plan = buildSelectionScopedAdjustmentPlanV1(input())!;
    const serialized = JSON.parse(JSON.stringify(plan)) as Record<string, unknown>;
    expect(Object.keys(serialized).sort()).toEqual([
      'activeLayerHandle', 'adjustment', 'basedOnRevision', 'canvasGeneration',
      'documentId', 'historyCost', 'schema', 'selection', 'source', 'steps',
    ]);
    // No mask, alpha, pixels, bytes or approval anywhere in the wire shape.
    expect(JSON.stringify(plan)).not.toMatch(/alpha|bytes|pixels|approved|capability/iu);
  });

  it('omits presetId unless one was supplied', () => {
    expect('presetId' in buildSelectionScopedAdjustmentPlanV1(input())!).toBe(false);
    expect(buildSelectionScopedAdjustmentPlanV1(input({ presetId: 'warm-vintage' }))!.presetId).toBe('warm-vintage');
    expect(buildSelectionScopedAdjustmentPlanV1(input({ presetId: '' }))).toBeNull();
  });

  it('refuses zero and full coverage: neither end of the range is a region', () => {
    expect(buildSelectionScopedAdjustmentPlanV1(input({ selection: { ...input().selection, coverageBps: 0 } }))).toBeNull();
    expect(buildSelectionScopedAdjustmentPlanV1(input({ selection: { ...input().selection, coverageBps: 10_000 } }))).toBeNull();
    expect(buildSelectionScopedAdjustmentPlanV1(input({ selection: { ...input().selection, coverageBps: 1 } }))).not.toBeNull();
    expect(buildSelectionScopedAdjustmentPlanV1(input({ selection: { ...input().selection, coverageBps: 9_999 } }))).not.toBeNull();
  });

  it('refuses a document-target or group-target adjustment', () => {
    expect(buildSelectionScopedAdjustmentPlanV1(input({
      adjustment: { ...ADJUSTMENT, target: 'document' },
    }))).toBeNull();
  });

  it('refuses malformed correlation facts', () => {
    const cases: readonly Partial<BuildSelectionScopedAdjustmentPlanInputV1>[] = [
      { documentId: '' },
      { basedOnRevision: -1 },
      { basedOnRevision: 1.5 },
      { canvasGeneration: -1 },
      { activeLayerHandle: '' },
      { selection: { ...input().selection, width: 0 } },
      { selection: { ...input().selection, height: 0 } },
      { selection: { ...input().selection, digest: '' } },
      { selection: { ...input().selection, provenance: 'face' as never } },
    ];
    for (const overrides of cases) {
      expect(buildSelectionScopedAdjustmentPlanV1(input(overrides)), JSON.stringify(overrides)).toBeNull();
    }
  });
});

describe('isMintedSelectionScopedAdjustmentPlanV1', () => {
  it('is true only for a plan object this module minted in this process', () => {
    const plan = buildSelectionScopedAdjustmentPlanV1(input())!;
    expect(isMintedSelectionScopedAdjustmentPlanV1(plan)).toBe(true);
    // A JSON round trip, a shallow copy and a hand-written literal are all
    // false: a provider payload can never carry this marker.
    expect(isMintedSelectionScopedAdjustmentPlanV1(JSON.parse(JSON.stringify(plan)))).toBe(false);
    expect(isMintedSelectionScopedAdjustmentPlanV1({ ...plan })).toBe(false);
    expect(isMintedSelectionScopedAdjustmentPlanV1(structuredClone(plan))).toBe(false);
    expect(isMintedSelectionScopedAdjustmentPlanV1(null)).toBe(false);
    expect(isMintedSelectionScopedAdjustmentPlanV1('plan')).toBe(false);
  });
});

describe('reviewedSelectionAlpha8DigestV1', () => {
  it('separates two same-dimension selections whose bytes differ', () => {
    const a = new Uint8Array(100);
    const b = new Uint8Array(100);
    a[7] = 255;
    b[8] = 255;
    const digestA = reviewedSelectionAlpha8DigestV1(10, 10, a);
    const digestB = reviewedSelectionAlpha8DigestV1(10, 10, b);
    expect(digestA).not.toBeNull();
    expect(digestA).not.toBe(digestB);
    // Deterministic: the same bytes always produce the same witness.
    expect(reviewedSelectionAlpha8DigestV1(10, 10, a.slice())).toBe(digestA);
  });

  it('separates the same byte count at different grids', () => {
    const data = new Uint8Array(100);
    data[3] = 128;
    expect(reviewedSelectionAlpha8DigestV1(10, 10, data)).not.toBe(reviewedSelectionAlpha8DigestV1(25, 4, data));
  });

  it('refuses a byte count that disagrees with the grid', () => {
    expect(reviewedSelectionAlpha8DigestV1(10, 10, new Uint8Array(99))).toBeNull();
    expect(reviewedSelectionAlpha8DigestV1(0, 10, new Uint8Array(0))).toBeNull();
    expect(reviewedSelectionAlpha8DigestV1(10, 10, [] as unknown as Uint8Array)).toBeNull();
  });

  it('produces the exact same digest asynchronously across yielded multi-megabyte inputs and honors cancellation', async () => {
    const width = 2048;
    const height = 2200;
    const large = new Uint8Array(width * height);
    for (let i = 0; i < large.length; i += 997) large[i] = (i * 37) & 0xff;
    large[large.length - 1] = 173;
    const syncDigest = reviewedSelectionAlpha8DigestV1(width, height, large);
    expect(syncDigest).not.toBeNull();
    await expect(reviewedSelectionAlpha8DigestAsyncV1(width, height, large)).resolves.toBe(syncDigest);

    const perturbed = large.slice();
    perturbed[width * 1500 + 13] ^= 1;
    await expect(reviewedSelectionAlpha8DigestAsyncV1(width, height, perturbed)).resolves.not.toBe(syncDigest);

    const aborted = new AbortController();
    aborted.abort();
    await expect(reviewedSelectionAlpha8DigestAsyncV1(width, height, large, aborted.signal)).resolves.toBeNull();
    await expect(reviewedSelectionAlpha8DigestAsyncV1(10, 10, new Uint8Array(99))).resolves.toBeNull();
  });
});

describe('reviewedSelectionCoverageBpsV1', () => {
  it('counts every non-zero byte, in basis points', () => {
    const data = new Uint8Array(100);
    for (let index = 0; index < 25; index += 1) data[index] = 255;
    expect(reviewedSelectionCoverageBpsV1(data)).toBe(2500);
    // A feathered edge counts as covered: partial alpha is still inside.
    data[25] = 1;
    expect(reviewedSelectionCoverageBpsV1(data)).toBe(2600);
    expect(reviewedSelectionCoverageBpsV1(new Uint8Array(100))).toBe(0);
    expect(reviewedSelectionCoverageBpsV1(new Uint8Array(0))).toBe(0);
  });
});

describe('captureReviewedSelectionAlpha8V1', () => {
  const layer = createRasterLayer({ id: 'photo-id', name: 'Photo', width: 20, height: 20 });

  function selectionCovering(pixels: number): Selection {
    const data = new Float32Array(400);
    for (let index = 0; index < pixels; index += 1) data[index] = 1;
    return createSelectionFromMask(20, 20, data);
  }

  it('quantizes once, on the target layer’s source grid, with a matching digest', () => {
    const capture = captureReviewedSelectionAlpha8V1(selectionCovering(100), layer);
    expect(capture).not.toBeNull();
    expect(capture!.width).toBe(20);
    expect(capture!.height).toBe(20);
    expect(capture!.alpha8).toHaveLength(400);
    expect(capture!.coverageBps).toBe(2500);
    // The digest is over the alpha8 the mask will actually carry, which is
    // what makes the upload readback a proof rather than a restatement.
    expect(capture!.digest).toBe(reviewedSelectionAlpha8DigestV1(20, 20, capture!.alpha8));
  });

  it('refuses both ends of the range and an absent selection', () => {
    expect(captureReviewedSelectionAlpha8V1(null, layer)).toBeNull();
    expect(captureReviewedSelectionAlpha8V1(undefined, layer)).toBeNull();
    // Nothing selected: no bounds at all.
    expect(captureReviewedSelectionAlpha8V1(selectionCovering(0), layer)).toBeNull();
    // The whole layer is an ordinary adjustment, not a reviewed region.
    expect(captureReviewedSelectionAlpha8V1(selectionCovering(400), layer)).toBeNull();
  });

  it('refuses a positive one-pixel mask whose exact alpha8 coverage rounds to zero', () => {
    const largeLayer = createRasterLayer({ id: 'large-photo', name: 'Large Photo', width: 512, height: 512 });
    const data = new Float32Array(512 * 512);
    data[0] = 1;
    const selection = createSelectionFromMask(512, 512, data);

    expect(selection.bounds).not.toBeNull();
    expect(captureReviewedSelectionAlpha8V1(selection, largeLayer)).toBeNull();
  });

  it('refuses a positive sub-alpha mask that quantizes to zero', () => {
    const data = new Float32Array(400);
    data[0] = 1 / 1024;
    const selection = createSelectionFromMask(20, 20, data);

    expect(selection.bounds).not.toBeNull();
    expect(captureReviewedSelectionAlpha8V1(selection, layer)).toBeNull();
  });

  it('produces a plan-compatible capture end to end', () => {
    const capture = captureReviewedSelectionAlpha8V1(selectionCovering(100), layer)!;
    const plan = buildSelectionScopedAdjustmentPlanV1({
      documentId: 'doc-id',
      basedOnRevision: 2,
      canvasGeneration: 1,
      activeLayerHandle: 'layer-1',
      selection: {
        width: capture.width,
        height: capture.height,
        digest: capture.digest,
        coverageBps: capture.coverageBps,
        provenance: 'current-selection',
      },
      adjustment: { action: 'add', target: 'layer', layer: 'layer-1', op: 'exposure', params: { exposure: 0.4 } },
    });
    expect(plan).not.toBeNull();
    expect(isMintedSelectionScopedAdjustmentPlanV1(plan)).toBe(true);
  });
});
