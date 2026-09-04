import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { revertAgentMutationCheckpoint } from '@/lib/automation/agent/run/agentMutationCheckpoint';
import {
  buildSelectionScopedAdjustmentPlanV1,
  reviewedSelectionAlpha8DigestV1,
} from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import {
  mintReviewedRegionAdjustmentCapabilityV1,
  revokeAllReviewedRegionAdjustmentCapabilitiesV1,
  type ReviewedRegionCapabilityV1,
} from '@/lib/automation/agent/local/agentReviewedRegionAdjustmentCapability';
import type { AgentAddAdjustmentV1 } from '@/lib/automation/agent/agentAdjustment';

import { createSelectionFromMask, type Selection } from '@/model/Selection';

import {
  executeSelectionScopedAdjustmentV1,
  prepareReviewedRegionCompositeV1,
  reviewedRegionAdjustmentAfterDocumentV1,
  reviewedRegionAdjustmentLabelV1,
  reviewedRegionStageActionDigestV1,
} from './agentSelectionScopedAdjustmentExecution';

const WIDTH = 20;
const HEIGHT = 20;
const ACTION_DIGEST = 'a'.repeat(64);

const ADJUSTMENT: AgentAddAdjustmentV1 = Object.freeze({
  action: 'add' as const,
  target: 'layer' as const,
  layer: 'layer-1',
  op: 'exposure' as const,
  params: Object.freeze({ exposure: 0.4 }),
});

function approvedAlpha8(): Uint8Array {
  const data = new Uint8Array(WIDTH * HEIGHT);
  for (let y = 0; y < 10; y += 1) for (let x = 0; x < 10; x += 1) data[y * WIDTH + x] = 255;
  return data;
}

const APPROVED = approvedAlpha8();
const APPROVED_DIGEST = reviewedSelectionAlpha8DigestV1(WIDTH, HEIGHT, APPROVED)!;

function bridge() {
  const masks = new Map<string, Float32Array>();
  const layers = new Set<string>(['photo-id']);
  const calls: string[] = [];
  const stub = {
    createLayer: vi.fn(),
    duplicateLayer: vi.fn((sourceId: string, target: Layer) => { calls.push(`duplicateLayer:${target.id}`); layers.add(target.id); }),
    disposeLayer: vi.fn((layerId: string) => { calls.push(`disposeLayer:${layerId}`); layers.delete(layerId); }),
    disposeBackup: vi.fn(),
    flipLayer: vi.fn(),
    rotateLayer: vi.fn(),
    clearLayer: vi.fn(),
    createMask: vi.fn((layer: Layer) => { calls.push(`createMask:${layer.id}`); masks.set(layer.id, new Float32Array(WIDTH * HEIGHT)); }),
    deleteMask: vi.fn((layerId: string) => { calls.push(`deleteMask:${layerId}`); masks.delete(layerId); }),
    copyLayer: vi.fn(),
    restoreLayer: vi.fn(),
    replaceLayer: vi.fn(),
    copyMask: vi.fn(),
    restoreMask: vi.fn(),
    replaceMask: vi.fn(),
    uploadMask: vi.fn((layerId: string, _w: number, _h: number, data: Float32Array) => { calls.push(`uploadMask:${layerId}`); masks.set(layerId, data); }),
    readMaskPixels: vi.fn((layer: Layer) => {
      const mask = masks.get(layer.id);
      if (!mask) return null;
      // RGBA8, like the shipped bridge (see the mask executor's readback note).
      const data = new Uint8Array(mask.length * 4);
      for (let row = 0; row < HEIGHT; row += 1) {
        for (let column = 0; column < WIDTH; column += 1) {
          const value = Math.round(mask[(HEIGHT - 1 - row) * WIDTH + column]! * 255);
          const offset = (row * WIDTH + column) * 4;
          data[offset] = value;
          data[offset + 1] = value;
          data[offset + 2] = value;
          data[offset + 3] = 255;
        }
      }
      return { width: WIDTH, height: HEIGHT, data };
    }),
    applyMask: vi.fn(),
    applyCoverage: vi.fn(),
    applyCoverageRegion: vi.fn(),
  } as unknown as LayerResourceBridge;
  return { stub, calls, masks, layers };
}

function fixture(revision = 2) {
  const photo = createRasterLayer({ id: 'photo-id', name: 'Photo', width: WIDTH, height: HEIGHT });
  const document = createDocument({ id: 'doc-id', name: 'Doc', width: WIDTH, height: HEIGHT, layers: [photo], activeLayerId: photo.id });
  document.revision = revision;
  return document;
}

function capabilityFor(document = useEditorStore.getState().document!): ReviewedRegionCapabilityV1 {
  const plan = buildSelectionScopedAdjustmentPlanV1({
    documentId: document.id,
    basedOnRevision: document.revision,
    canvasGeneration: 3,
    activeLayerHandle: 'layer-1',
    selection: { width: WIDTH, height: HEIGHT, digest: APPROVED_DIGEST, coverageBps: 2500, provenance: 'lasso' },
    adjustment: ADJUSTMENT,
  })!;
  const minted = mintReviewedRegionAdjustmentCapabilityV1({
    plan,
    runSource: 'local-planner',
    sourceDocument: document,
    canvasGeneration: 3,
    activeLayerHandle: 'layer-1',
    selectionWidth: WIDTH,
    selectionHeight: HEIGHT,
    selectionDigest: APPROVED_DIGEST,
    adjustment: ADJUSTMENT,
  });
  expect(minted.ok).toBe(true);
  return (minted as Extract<typeof minted, { ok: true }>).capability;
}

function runInput(overrides: Record<string, unknown> = {}) {
  return {
    capability: capabilityFor(),
    runSource: 'local-planner',
    canvasGeneration: 3,
    activeLayerHandle: 'layer-1',
    layerBinding: { documentId: 'doc-id', revision: useEditorStore.getState().document!.revision, handle: 'layer-1' },
    selectionWidth: WIDTH,
    selectionHeight: HEIGHT,
    approvedAlpha8: APPROVED,
    approvedDigest: APPROVED_DIGEST,
    adjustment: ADJUSTMENT,
    actionDigest: ACTION_DIGEST,
    currentSelectionDigest: () => APPROVED_DIGEST,
    gate: new AutomationExecutionGate({ fallbackMode: 'test-fifo', lockName: 'cr7-composite-test' }),
    duplicateLayerId: 'clone-id',
    ...overrides,
  };
}

/**
 * A selection whose bytes move after `stages` stages have consumed their
 * token. The coordinator reads the live digest once per stage, so the
 * (stages + 1)-th read is the one that refuses.
 */
function driftingSelectionDigest(stages: number): () => string {
  let reads = 0;
  return () => {
    reads += 1;
    return reads > stages ? 'a8:20x20:400:9:9' : APPROVED_DIGEST;
  };
}

beforeEach(() => {
  revokeAllReviewedRegionAdjustmentCapabilitiesV1();
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ resourceBridge: null });
});

describe('reviewedRegionStageActionDigestV1', () => {
  it('gives every stage its own conventional 64-hex key', () => {
    const digests = [
      reviewedRegionStageActionDigestV1(ACTION_DIGEST, 'duplicate-active-raster'),
      reviewedRegionStageActionDigestV1(ACTION_DIGEST, 'add-mask-from-reviewed-selection'),
      reviewedRegionStageActionDigestV1(ACTION_DIGEST, 'add-adjustment-to-duplicate'),
    ];
    for (const digest of digests) expect(digest).toMatch(/^[a-f0-9]{64}$/u);
    expect(new Set(digests).size).toBe(3);
    // Deterministic, and derived from the base: a different run keys apart.
    expect(reviewedRegionStageActionDigestV1(ACTION_DIGEST, 'duplicate-active-raster')).toBe(digests[0]);
    expect(reviewedRegionStageActionDigestV1('b'.repeat(64), 'duplicate-active-raster')).not.toBe(digests[0]);
  });
});

describe('reviewedRegionAdjustmentAfterDocumentV1', () => {
  it('appends one node to the masked duplicate only', () => {
    const document = fixture();
    const duplicate = createRasterLayer({ id: 'clone-id', name: 'Photo copy', width: WIDTH, height: HEIGHT, hasMask: true });
    const before = { ...document, layers: [...document.layers, duplicate] };
    const after = reviewedRegionAdjustmentAfterDocumentV1(before, 'clone-id', ADJUSTMENT);
    expect(typeof after).not.toBe('string');
    const result = after as typeof before;
    expect(result.layers[0]!.effects).toHaveLength(0);
    expect(result.layers[1]!.effects).toHaveLength(1);
    expect(result.layers[1]!.effects[0]).toMatchObject({ type: 'exposure', params: { exposure: 0.4 }, opacity: 1 });
  });

  it('refuses a duplicate that lost its mask: an unmasked node is the whole layer', () => {
    const document = fixture();
    const duplicate = createRasterLayer({ id: 'clone-id', name: 'Photo copy', width: WIDTH, height: HEIGHT });
    const before = { ...document, layers: [...document.layers, duplicate] };
    expect(reviewedRegionAdjustmentAfterDocumentV1(before, 'clone-id', ADJUSTMENT)).toBe('target-incompatible');
    expect(reviewedRegionAdjustmentAfterDocumentV1(before, 'absent', ADJUSTMENT)).toBe('target-missing');
  });

  it('refuses a duplicate whose mask is present but disabled', () => {
    const document = fixture();
    const duplicate = createRasterLayer({ id: 'clone-id', name: 'Photo copy', width: WIDTH, height: HEIGHT, hasMask: true, maskEnabled: false });
    const before = { ...document, layers: [...document.layers, duplicate] };
    expect(reviewedRegionAdjustmentAfterDocumentV1(before, 'clone-id', ADJUSTMENT)).toBe('target-incompatible');
  });
});

describe('executeSelectionScopedAdjustmentV1', () => {
  it('produces exactly three History entries, three revisions and three checkpoints', async () => {
    const document = fixture();
    const { stub } = bridge();
    useEditorStore.getState().setDocument(document);
    useEditorStore.setState({ resourceBridge: stub });

    const result = await executeSelectionScopedAdjustmentV1(runInput());

    expect(result.code).toBe('committed');
    expect(result.completedStages).toBe(3);
    expect(result.checkpoints).toHaveLength(3);
    // Three distinct checkpoints, never one object reused.
    expect(new Set(result.checkpoints).size).toBe(3);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(3);
    expect(useEditorStore.getState().document!.revision).toBe(5);
  });

  it('leaves the original byte- and graph-identical, and the adjustment only on the duplicate', async () => {
    const document = fixture();
    const { stub } = bridge();
    useEditorStore.getState().setDocument(document);
    useEditorStore.setState({ resourceBridge: stub });

    await executeSelectionScopedAdjustmentV1(runInput());

    const after = useEditorStore.getState().document!;
    expect(after.layers.map((layer) => layer.id)).toEqual(['photo-id', 'clone-id']);
    expect(after.layers[0]).toMatchObject({ hasMask: false, effects: [] });
    expect(after.layers[1]).toMatchObject({ hasMask: true, maskEnabled: true });
    expect(after.layers[1]!.effects).toHaveLength(1);
    expect(after.layers[1]!.effects[0]).toMatchObject({ type: 'exposure' });
  });

  /**
   * Criterion 4's non-overlap requirement.
   *
   * A checkpoint reverts only while its command is top of the undo stack with
   * an empty redo stack — that is `isCheckpointHistoryCurrent`, and it is the
   * right rule, because a checkpoint is a proof about one transition and not a
   * time machine. So the three ranges are proven the way they actually exist:
   * each stage's checkpoint is exercised at the moment it is the newest
   * command, and the composite as a whole is walked back by three ordinary
   * undos. If any range covered more than its own stage, one of these five
   * assertions would see the wrong document.
   */
  it('gives every stage a revert range covering that stage alone', async () => {
    const gate = () => new AutomationExecutionGate({ fallbackMode: 'test-fifo', lockName: 'cr7-revert-test' });

    // Stage 3's range: the adjustment goes, the masked duplicate stays.
    useEditorStore.getState().setDocument(fixture());
    useEditorStore.setState({ resourceBridge: bridge().stub });
    const full = await executeSelectionScopedAdjustmentV1(runInput());
    expect(full.completedStages).toBe(3);
    expect(await revertAgentMutationCheckpoint(full.checkpoints[2]!, {
      getState: () => useEditorStore.getState(),
      executionGate: gate(),
    })).toMatchObject({ outcome: 'reverted' });
    let live = useEditorStore.getState().document!;
    expect(live.layers[1]!.effects).toHaveLength(0);
    expect(live.layers[1]).toMatchObject({ hasMask: true });

    // Stage 2's range: the mask goes, the duplicate stays. Proven on a run
    // that stopped after stage 2, which is when its checkpoint is newest.
    useEditorStore.getState().setDocument(fixture());
    useEditorStore.setState({ resourceBridge: bridge().stub });
    const twoStages = await executeSelectionScopedAdjustmentV1(runInput({
      currentSelectionDigest: driftingSelectionDigest(2),
    }));
    expect(twoStages).toMatchObject({ code: 'partial', completedStages: 2 });
    expect(await revertAgentMutationCheckpoint(twoStages.checkpoints[1]!, {
      getState: () => useEditorStore.getState(),
      executionGate: gate(),
    })).toMatchObject({ outcome: 'reverted' });
    live = useEditorStore.getState().document!;
    expect(live.layers.map((layer) => layer.id)).toEqual(['photo-id', 'clone-id']);
    expect(live.layers[1]).toMatchObject({ hasMask: false });

    // Stage 1's range: the duplicate goes.
    useEditorStore.getState().setDocument(fixture());
    useEditorStore.setState({ resourceBridge: bridge().stub });
    const oneStage = await executeSelectionScopedAdjustmentV1(runInput({
      currentSelectionDigest: driftingSelectionDigest(1),
    }));
    expect(oneStage).toMatchObject({ code: 'partial', completedStages: 1 });
    expect(await revertAgentMutationCheckpoint(oneStage.checkpoints[0]!, {
      getState: () => useEditorStore.getState(),
      executionGate: gate(),
    })).toMatchObject({ outcome: 'reverted' });
    expect(useEditorStore.getState().document!.layers.map((layer) => layer.id)).toEqual(['photo-id']);
  });

  it('is walked back by exactly three ordinary undos, one stage each', async () => {
    useEditorStore.getState().setDocument(fixture());
    useEditorStore.setState({ resourceBridge: bridge().stub });
    await executeSelectionScopedAdjustmentV1(runInput());

    useEditorStore.getState().undo();
    let live = useEditorStore.getState().document!;
    expect(live.layers[1]!.effects).toHaveLength(0);
    expect(live.layers[1]).toMatchObject({ hasMask: true });

    useEditorStore.getState().undo();
    live = useEditorStore.getState().document!;
    expect(live.layers[1]).toMatchObject({ hasMask: false });
    expect(live.layers).toHaveLength(2);

    useEditorStore.getState().undo();
    live = useEditorStore.getState().document!;
    expect(live.layers.map((layer) => layer.id)).toEqual(['photo-id']);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('refuses before any mutation when the selection moved after approval', async () => {
    const document = fixture();
    const { stub, calls } = bridge();
    useEditorStore.getState().setDocument(document);
    useEditorStore.setState({ resourceBridge: stub });

    const result = await executeSelectionScopedAdjustmentV1(runInput({
      currentSelectionDigest: () => 'a8:20x20:400:9:9',
    }));

    expect(result).toMatchObject({ code: 'refused', completedStages: 0, failure: 'capability-refused', failureDetail: 'selection-changed' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(calls).toEqual([]);
  });

  it('refuses when the live source is not the keyless seat', async () => {
    const document = fixture();
    const { stub } = bridge();
    useEditorStore.getState().setDocument(document);
    useEditorStore.setState({ resourceBridge: stub });
    const result = await executeSelectionScopedAdjustmentV1(runInput({ runSource: 'gemini' }));
    expect(result).toMatchObject({ code: 'refused', completedStages: 0, failureDetail: 'source-not-keyless' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('refuses when the selection can no longer be read at all', async () => {
    const document = fixture();
    const { stub } = bridge();
    useEditorStore.getState().setDocument(document);
    useEditorStore.setState({ resourceBridge: stub });
    const result = await executeSelectionScopedAdjustmentV1(runInput({ currentSelectionDigest: () => null }));
    expect(result).toMatchObject({ code: 'refused', completedStages: 0, failure: 'selection-unreadable' });
  });

  it('reports a truthful partial count and never claims rollback when stage 2 fails', async () => {
    const document = fixture();
    // A bridge whose upload corrupts the mask: stage 1 stands, stage 2 refuses.
    const masks = new Map<string, Float32Array>();
    const stub = {
      ...bridge().stub,
      createMask: vi.fn((layer: Layer) => { masks.set(layer.id, new Float32Array(WIDTH * HEIGHT)); }),
      deleteMask: vi.fn((layerId: string) => { masks.delete(layerId); }),
      uploadMask: vi.fn((layerId: string, _w: number, _h: number, data: Float32Array) => {
        const copy = data.slice();
        copy[0] = copy[0] === 1 ? 0 : 1;
        masks.set(layerId, copy);
      }),
      readMaskPixels: vi.fn((layer: Layer) => {
        const mask = masks.get(layer.id);
        if (!mask) return null;
        const bytes = new Uint8Array(mask.length * 4);
        for (let row = 0; row < HEIGHT; row += 1) {
          for (let column = 0; column < WIDTH; column += 1) {
            const offset = (row * WIDTH + column) * 4;
            bytes[offset] = Math.round(mask[(HEIGHT - 1 - row) * WIDTH + column]! * 255);
            bytes[offset + 3] = 255;
          }
        }
        return { width: WIDTH, height: HEIGHT, data: bytes };
      }),
    } as unknown as LayerResourceBridge;
    useEditorStore.getState().setDocument(document);
    useEditorStore.setState({ resourceBridge: stub });

    const result = await executeSelectionScopedAdjustmentV1(runInput());

    expect(result).toMatchObject({ code: 'partial', completedStages: 1, failure: 'mask-failed', failureDetail: 'mask-readback-mismatch' });
    // Stage 1 stands as an ordinary, undoable History entry — no erasure.
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().document!.layers.map((layer) => layer.id)).toEqual(['photo-id', 'clone-id']);
    expect(useEditorStore.getState().document!.layers[1]).toMatchObject({ hasMask: false });
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers.map((layer) => layer.id)).toEqual(['photo-id']);
  });

  it('cannot be replayed: the stage-1 token is spent', async () => {
    const document = fixture();
    const { stub } = bridge();
    useEditorStore.getState().setDocument(document);
    useEditorStore.setState({ resourceBridge: stub });
    const input = runInput();
    await executeSelectionScopedAdjustmentV1(input);
    const replay = await executeSelectionScopedAdjustmentV1({ ...input, duplicateLayerId: 'clone-2' });
    expect(replay).toMatchObject({ code: 'refused', completedStages: 0, failureDetail: 'already-consumed' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(3);
  });

  it('refuses with zero mutation when the run is already cancelled', async () => {
    const document = fixture();
    const { stub, calls } = bridge();
    useEditorStore.getState().setDocument(document);
    useEditorStore.setState({ resourceBridge: stub });
    const controller = new AbortController();
    controller.abort();
    const result = await executeSelectionScopedAdjustmentV1(runInput({ signal: controller.signal }));
    expect(result).toMatchObject({ code: 'refused', completedStages: 0, failure: 'cancelled' });
    expect(calls).toEqual([]);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
});

/**
 * CR7 Cut 1 reachability — the preparation the run loop hands the review.
 *
 * This is the step that turns "the planner proposed an exposure change and a
 * selection exists" into an exact preview the person can be asked about. Its
 * whole job is to be honest about two things: that the preview is derived from
 * the same after-shape functions the commit uses, and that the preview's
 * duplicate is a DIFFERENT layer id from the one stage 1 will mint — because
 * the transient plane frees every id it installed when the lease clears, and a
 * shared id would free the committed duplicate's texture.
 */
describe('prepareReviewedRegionCompositeV1', () => {
  const ARGS = Object.freeze({
    action: 'add',
    target: 'layer',
    layer: 'layer-1',
    op: 'exposure',
    params: { exposure: 0.4 },
  });

  function selected(pixels: number): Selection {
    const data = new Float32Array(WIDTH * HEIGHT);
    for (let index = 0; index < pixels; index += 1) data[index] = 1;
    return createSelectionFromMask(WIDTH, HEIGHT, data);
  }

  function open(selection: Selection | null): ReturnType<typeof fixture> {
    const document = fixture();
    const withSelection = selection === null ? document : { ...document, selection };
    useEditorStore.getState().setDocument(withSelection);
    useEditorStore.setState({ resourceBridge: bridge().stub });
    return useEditorStore.getState().document!;
  }

  function prepare(document: ReturnType<typeof fixture>, overrides: Record<string, unknown> = {}) {
    return prepareReviewedRegionCompositeV1({
      runSource: 'local-planner',
      tool: 'gimpshop.add_adjustment',
      args: ARGS,
      observedDocument: document,
      activeLayerHandle: 'layer-1',
      reviewToken: 'run-1:action-1',
      ...overrides,
    } as Parameters<typeof prepareReviewedRegionCompositeV1>[0]);
  }

  it('derives an exact preview whose duplicate carries the mask and the effect', () => {
    const document = open(selected(100));
    const result = prepare(document);
    expect(result.ok).toBe(true);
    const preparation = (result as Extract<typeof result, { ok: true }>).preparation;

    // CR1's admission fence compares the two documents field by field; a
    // preview that changed the revision, size or dpi would be refused there.
    expect(preparation.sourceDocument).toBe(document);
    expect(preparation.previewDocument.revision).toBe(document.revision);
    expect(preparation.previewDocument.layers).toHaveLength(2);
    const duplicate = preparation.previewDocument.layers[1]!;
    expect(duplicate.hasMask).toBe(true);
    expect(duplicate.maskEnabled).toBe(true);
    expect(duplicate.effects).toHaveLength(1);
    // The original keeps its graph. The adjustment exists only on the copy.
    expect(preparation.previewDocument.layers[0]!.effects).toHaveLength(0);
    expect(preparation.affectedEffectNodeIds).toEqual([duplicate.effects[0]!.id]);

    // Two resources, in install order, both against the preview-only id.
    expect(preparation.resources.map((resource) => resource.kind)).toEqual(['duplicate-raster', 'mask']);
    for (const resource of preparation.resources) expect(resource.layerId).toBe(duplicate.id);
    // The id the plane will free is NOT a committed id, and not the one the
    // commit will mint either.
    expect(document.layers.some((layer) => layer.id === duplicate.id)).toBe(false);
    expect(duplicate.id).not.toBe(preparation.sourceLayerId);
    expect(preparation.sourceLayerId).toBe('photo-id');
  });

  it('uploads the exact approved region as the preview mask', () => {
    const preparation = (prepare(open(selected(100))) as { ok: true; preparation: ReturnType<typeof Object.freeze> })
      .preparation as unknown as { capture: { alpha8: Uint8Array }; resources: readonly { kind: string; data?: Float32Array }[] };
    const mask = preparation.resources.find((resource) => resource.kind === 'mask')!;
    expect(mask.data).toHaveLength(WIDTH * HEIGHT);
    for (let index = 0; index < preparation.capture.alpha8.length; index += 1) {
      expect(mask.data![index]).toBeCloseTo(preparation.capture.alpha8[index]! / 255, 6);
    }
  });

  it('refuses a provider seat, a stale document, and a missing bridge', () => {
    const document = open(selected(100));
    expect(prepare(document, { runSource: 'gemini' })).toMatchObject({ ok: false, code: 'source-not-keyless' });
    expect(prepare({ ...document } as ReturnType<typeof fixture>)).toMatchObject({ ok: false, code: 'document-unavailable' });
    useEditorStore.setState({ resourceBridge: null });
    expect(prepare(document)).toMatchObject({ ok: false, code: 'document-unavailable' });
  });

  it('refuses no selection, an empty region, and a whole-layer region', () => {
    expect(prepare(open(null))).toMatchObject({ ok: false, code: 'selection-unreviewable' });
    expect(prepare(open(selected(0)))).toMatchObject({ ok: false, code: 'selection-unreviewable' });
    expect(prepare(open(selected(WIDTH * HEIGHT)))).toMatchObject({ ok: false, code: 'selection-unreviewable' });
  });

  it('refuses a target outside the proven Cut 1 envelope', () => {
    const document = fixture();
    const locked = { ...document, layers: [{ ...document.layers[0]!, locked: true }], selection: selected(100) };
    useEditorStore.getState().setDocument(locked);
    useEditorStore.setState({ resourceBridge: bridge().stub });
    expect(prepare(useEditorStore.getState().document!)).toMatchObject({ ok: false, code: 'target-unsupported' });
  });

  it('refuses a call the composite was not designed for', () => {
    const document = open(selected(100));
    expect(prepare(document, { tool: 'gimpshop.manage_effect' })).toMatchObject({ ok: false, code: 'goal-not-reviewed-region' });
    expect(prepare(document, { args: { ...ARGS, action: 'remove' } })).toMatchObject({ ok: false, code: 'goal-not-reviewed-region' });
    expect(prepare(document, { args: { ...ARGS, layer: 'layer-2' } })).toMatchObject({ ok: false, code: 'goal-not-reviewed-region' });
  });

  it('accepts the shipped lexicon’s document-target proposal, rebound to the active raster', () => {
    const document = open(selected(100));
    const result = prepare(document, {
      args: { action: 'add', target: 'document', op: 'exposure', params: { exposure: 0.4 } },
    });
    expect(result.ok).toBe(true);
    const preparation = (result as Extract<typeof result, { ok: true }>).preparation;
    expect(preparation.adjustment.target).toBe('layer');
    expect(preparation.adjustment.layer).toBe('layer-1');
    expect(preparation.previewDocument.layers[1]!.effects).toHaveLength(1);
  });

  it('names the adjustment the way the editor names it', () => {
    expect(reviewedRegionAdjustmentLabelV1(ADJUSTMENT)).toBe('Exposure');
  });
});
