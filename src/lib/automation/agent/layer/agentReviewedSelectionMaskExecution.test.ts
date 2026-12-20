import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { reviewedSelectionAlpha8DigestV1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';

import {
  agentReviewedMaskTargetV1,
  executeAgentReviewedSelectionMaskV1,
  maskResourceDigestMatches,
  reviewedMaskReadbackAlpha8V1,
  reviewedMaskUploadDataV1,
} from './agentReviewedSelectionMaskExecution';

const WIDTH = 20;
const HEIGHT = 20;

/** A quarter-coverage reviewed region: the top-left 10 × 10 block. */
function approvedAlpha8(): Uint8Array {
  const data = new Uint8Array(WIDTH * HEIGHT);
  for (let y = 0; y < 10; y += 1) for (let x = 0; x < 10; x += 1) data[y * WIDTH + x] = 255;
  return data;
}

/**
 * A bridge whose mask store is real: `uploadMask` keeps the Float32 data and
 * `readMaskPixels` quantizes it back to alpha8, exactly as the compositor's
 * `readMaskPixelsSrgb` does. `distort` lets a test corrupt what lands.
 */
function bridge(options: { distort?: (data: Float32Array) => Float32Array; readback?: 'none' } = {}) {
  const masks = new Map<string, { width: number; height: number; data: Float32Array }>();
  const calls: string[] = [];
  const stub = {
    createLayer: vi.fn(),
    duplicateLayer: vi.fn(),
    disposeLayer: vi.fn(),
    disposeBackup: vi.fn(),
    flipLayer: vi.fn(),
    rotateLayer: vi.fn(),
    clearLayer: vi.fn(),
    createMask: vi.fn((layer: Layer) => {
      calls.push(`createMask:${layer.id}`);
      masks.set(layer.id, { width: WIDTH, height: HEIGHT, data: new Float32Array(WIDTH * HEIGHT) });
    }),
    deleteMask: vi.fn((layerId: string) => { calls.push(`deleteMask:${layerId}`); masks.delete(layerId); }),
    copyLayer: vi.fn(),
    restoreLayer: vi.fn(),
    replaceLayer: vi.fn(),
    copyMask: vi.fn(),
    restoreMask: vi.fn(),
    replaceMask: vi.fn(),
    uploadMask: vi.fn((layerId: string, width: number, height: number, data: Float32Array) => {
      calls.push(`uploadMask:${layerId}`);
      masks.set(layerId, { width, height, data: options.distort ? options.distort(data) : data });
    }),
    ...(options.readback === 'none' ? {} : {
      readMaskPixels: vi.fn((layer: Layer) => {
        const mask = masks.get(layer.id);
        if (!mask) return null;
        calls.push(`readMaskPixels:${layer.id}`);
        // RGBA8, like the shipped bridge: the compositor renders the mask
        // through its thumbnail program into an RGBA8 target and reads
        // `w × h × 4` bytes back with coverage replicated into R. A fake that
        // returns a packed `w × h` plane cannot fail the way the real one can,
        // and that lie is what let a shape mismatch reach the browser.
        const data = new Uint8Array(mask.data.length * 4);
        for (let row = 0; row < mask.height; row += 1) {
          for (let column = 0; column < mask.width; column += 1) {
            // Row-reversed, like the shipped readback.
            const value = Math.round(mask.data[(mask.height - 1 - row) * mask.width + column]! * 255);
            const offset = (row * mask.width + column) * 4;
            data[offset] = value;
            data[offset + 1] = value;
            data[offset + 2] = value;
            data[offset + 3] = 255;
          }
        }
        return { width: mask.width, height: mask.height, data };
      }),
    }),
    applyMask: vi.fn(),
    applyCoverage: vi.fn(),
    applyCoverageRegion: vi.fn(),
  } as unknown as LayerResourceBridge;
  return { stub, calls, masks };
}

function fixture(overrides: Partial<Parameters<typeof createRasterLayer>[0]> = {}, revision = 5) {
  const original = createRasterLayer({ id: 'original-id', name: 'Photo', width: WIDTH, height: HEIGHT });
  const duplicate = createRasterLayer({ id: 'duplicate-id', name: 'Photo copy', width: WIDTH, height: HEIGHT, ...overrides });
  const document = createDocument({
    id: 'document-id',
    name: 'Doc',
    width: WIDTH,
    height: HEIGHT,
    layers: [original, duplicate],
    activeLayerId: duplicate.id,
  });
  document.revision = revision;
  return document;
}

function input(overrides: Record<string, unknown> = {}) {
  const alpha8 = approvedAlpha8();
  return {
    targetLayerId: 'duplicate-id',
    width: WIDTH,
    height: HEIGHT,
    approvedAlpha8: alpha8,
    approvedDigest: reviewedSelectionAlpha8DigestV1(WIDTH, HEIGHT, alpha8)!,
    ...overrides,
  };
}

function gate() {
  return new AutomationExecutionGate({ fallbackMode: 'test-fifo', lockName: 'agent-reviewed-mask-test' });
}

beforeEach(() => {
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ resourceBridge: null });
});

describe('maskResourceDigestMatches', () => {
  it('requires both digests to exist and be equal', () => {
    expect(maskResourceDigestMatches('a', 'a')).toBe(true);
    expect(maskResourceDigestMatches('a', 'b')).toBe(false);
    expect(maskResourceDigestMatches('a', null)).toBe(false);
    expect(maskResourceDigestMatches('', '')).toBe(false);
  });
});

describe('reviewedMaskUploadDataV1', () => {
  it('maps alpha8 onto 0..1 without changing the grid', () => {
    const data = reviewedMaskUploadDataV1(new Uint8Array([0, 255, 128]));
    expect(data).toBeInstanceOf(Float32Array);
    expect(data.length).toBe(3);
    expect(data[0]).toBe(0);
    expect(data[1]).toBe(1);
    expect(data[2]).toBeCloseTo(128 / 255, 6);
  });
});

describe('agentReviewedMaskTargetV1', () => {
  it('admits an unmasked raster and refuses everything else', () => {
    expect(agentReviewedMaskTargetV1(fixture(), 'duplicate-id')).toMatchObject({ id: 'duplicate-id' });
    expect(agentReviewedMaskTargetV1(fixture({ hasMask: true }), 'duplicate-id')).toBe('mask-already-exists');
    expect(agentReviewedMaskTargetV1(fixture({ locked: true }), 'duplicate-id')).toBe('target-locked');
    expect(agentReviewedMaskTargetV1(fixture(), 'absent')).toBe('target-missing');
  });
});

describe('executeAgentReviewedSelectionMaskV1', () => {
  it('creates, uploads, reads back, and commits one History entry', async () => {
    const document = fixture();
    const { stub, calls, masks } = bridge();
    useEditorStore.getState().setDocument(document);
    useEditorStore.setState({ resourceBridge: stub });

    const outcome = await executeAgentReviewedSelectionMaskV1(input(), { expectedDocument: document, gate: gate() });

    expect(outcome).toMatchObject({
      code: 'committed',
      receipt: { revisionBefore: 5, revisionAfter: 6, maskWidth: WIDTH, maskHeight: HEIGHT },
    });
    // Order is create → upload → prove, on one layer.
    expect(calls).toEqual(['createMask:duplicate-id', 'uploadMask:duplicate-id', 'readMaskPixels:duplicate-id']);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    const after = useEditorStore.getState().document!;
    expect(after.layers[1]).toMatchObject({ hasMask: true, maskEnabled: true, maskLinked: true });
    // The original is untouched.
    expect(after.layers[0]).toMatchObject({ hasMask: false });
    expect(masks.has('duplicate-id')).toBe(true);
  });

  it('leaves the live selection alone: there is no fourth clear-selection command', async () => {
    const document = fixture();
    const { stub } = bridge();
    useEditorStore.getState().setDocument(document);
    useEditorStore.setState({ resourceBridge: stub });
    await executeAgentReviewedSelectionMaskV1(input(), { expectedDocument: document, gate: gate() });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it('persists exactly the approved bytes, provable by readback digest', async () => {
    const document = fixture();
    const { stub, masks } = bridge();
    useEditorStore.getState().setDocument(document);
    useEditorStore.setState({ resourceBridge: stub });
    const request = input();
    await executeAgentReviewedSelectionMaskV1(request, { expectedDocument: document, gate: gate() });

    const stored = masks.get('duplicate-id')!;
    const quantized = new Uint8Array(stored.data.length);
    for (let index = 0; index < quantized.length; index += 1) quantized[index] = Math.round(stored.data[index]! * 255);
    expect(reviewedSelectionAlpha8DigestV1(stored.width, stored.height, quantized)).toBe(request.approvedDigest);
  });

  /**
   * Mutation arm B (spec §11).
   *
   * The two cases differ in exactly one fact: whether the bytes that reached
   * the bridge are the approved bytes. Every model-side binding — target,
   * grid, digest input, document, revision — is identical; only the upload is
   * corrupted, which is precisely the failure a metadata-only mask executor
   * cannot see. Neutralising `maskResourceDigestMatches` is the only way to
   * make the pair agree.
   */
  it('refuses to commit when the uploaded bytes do not read back as the approved region', async () => {
    const good = fixture();
    const clean = bridge();
    useEditorStore.getState().setDocument(good);
    useEditorStore.setState({ resourceBridge: clean.stub });
    await expect(executeAgentReviewedSelectionMaskV1(input(), { expectedDocument: good, gate: gate() }))
      .resolves.toMatchObject({ code: 'committed' });

    const corrupt = fixture();
    // The upload lands, but one texel arrives wrong — a resample, a truncation,
    // or the wrong grid would all look like this from the model side.
    const distorted = bridge({ distort: (data) => { const copy = data.slice(); copy[0] = copy[0] === 1 ? 0 : 1; return copy; } });
    useEditorStore.getState().setDocument(corrupt);
    useEditorStore.setState({ resourceBridge: distorted.stub });
    await expect(executeAgentReviewedSelectionMaskV1(input(), { expectedDocument: corrupt, gate: gate() }))
      .resolves.toEqual({ code: 'mask-readback-mismatch' });
    // Zero mutation, and the unproven mask is freed rather than left invisible.
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().document!.layers[1]).toMatchObject({ hasMask: false });
    expect(distorted.masks.has('duplicate-id')).toBe(false);
  });

  it('refuses when the bridge cannot read a mask back at all', async () => {
    const document = fixture();
    const { stub } = bridge({ readback: 'none' });
    useEditorStore.getState().setDocument(document);
    useEditorStore.setState({ resourceBridge: stub });
    await expect(executeAgentReviewedSelectionMaskV1(input(), { expectedDocument: document, gate: gate() }))
      .resolves.toEqual({ code: 'mask-readback-mismatch' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('undo frees the mask and redo re-proves it', async () => {
    const document = fixture();
    const { stub, calls, masks } = bridge();
    useEditorStore.getState().setDocument(document);
    useEditorStore.setState({ resourceBridge: stub });
    await executeAgentReviewedSelectionMaskV1(input(), { expectedDocument: document, gate: gate() });

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers[1]).toMatchObject({ hasMask: false });
    expect(masks.has('duplicate-id')).toBe(false);

    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document!.layers[1]).toMatchObject({ hasMask: true });
    expect(masks.has('duplicate-id')).toBe(true);
    // Redo repeats the whole install, digest proof included.
    expect(calls.filter((call) => call.startsWith('readMaskPixels'))).toHaveLength(2);
  });

  it('refuses bytes that do not describe the declared grid, before any bridge call', async () => {
    const document = fixture();
    const { stub, calls } = bridge();
    useEditorStore.getState().setDocument(document);
    useEditorStore.setState({ resourceBridge: stub });
    for (const overrides of [
      { approvedAlpha8: new Uint8Array(10) },
      { width: 0 },
      { approvedDigest: 'a8:20x20:400:9:9' },
      { approvedAlpha8: [] as unknown as Uint8Array },
    ]) {
      await expect(executeAgentReviewedSelectionMaskV1(input(overrides), { expectedDocument: document, gate: gate() }), JSON.stringify(Object.keys(overrides)))
        .resolves.toEqual({ code: 'mask-bytes-invalid' });
    }
    expect(calls).toEqual([]);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('refuses a missing target, a masked target, and a missing bridge with zero mutation', async () => {
    useEditorStore.getState().setDocument(fixture());
    await expect(executeAgentReviewedSelectionMaskV1(input(), { gate: gate() }))
      .resolves.toEqual({ code: 'resource-bridge-unavailable' });

    const masked = fixture({ hasMask: true });
    const { stub, calls } = bridge();
    useEditorStore.getState().setDocument(masked);
    useEditorStore.setState({ resourceBridge: stub });
    await expect(executeAgentReviewedSelectionMaskV1(input(), { expectedDocument: masked, gate: gate() }))
      .resolves.toEqual({ code: 'mask-already-exists' });
    await expect(executeAgentReviewedSelectionMaskV1(input({ targetLayerId: 'absent' }), { expectedDocument: masked, gate: gate() }))
      .resolves.toEqual({ code: 'target-missing' });
    expect(calls).toEqual([]);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('clears stale maskProperties on both the installed mask layer and committed document', async () => {
    const staleProps = { inverted: true, feather: 10, density: 0.35, offset: { x: 4, y: -2 } };
    const document = fixture();
    document.layers[1] = { ...document.layers[1]!, hasMask: false, maskProperties: staleProps };
    const { stub } = bridge();
    useEditorStore.getState().setDocument(document);
    useEditorStore.setState({ resourceBridge: stub });

    await expect(executeAgentReviewedSelectionMaskV1(input(), { expectedDocument: document, gate: gate() }))
      .resolves.toMatchObject({ code: 'committed' });

    const createLayerArg = (stub.createMask as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as Layer;
    const readbackLayerArg = (stub.readMaskPixels as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as Layer;
    expect(createLayerArg.maskProperties).toBeUndefined();
    expect(readbackLayerArg.maskProperties).toBeUndefined();

    const committed = useEditorStore.getState().document!.layers[1]!;
    expect(committed.hasMask).toBe(true);
    expect(committed.maskEnabled).toBe(true);
    expect(committed.maskLinked).toBe(true);
    expect(committed.maskProperties).toBeUndefined();

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(document);
  });
});

/**
 * The readback shape, pinned.
 *
 * `LayerResourceBridge.readMaskPixels` is `Compositor.readMaskPixelsSrgb`,
 * which renders through the thumbnail program into an **RGBA8** target and
 * reads `w × h × 4` bytes back. Comparing that against a `w × h` approved
 * plane refuses every time, and no fake returning a packed plane can show it —
 * which is why this arm exists beside the behavioural tests above.
 */
describe('reviewedMaskReadbackAlpha8V1', () => {
  it('takes the coverage value out of R, restores the uploaded row order, and refuses any other shape', () => {
    const data = new Uint8Array(4 * 4);
    for (let index = 0; index < 4; index += 1) {
      data[index * 4] = index * 17;
      data[index * 4 + 3] = 255;
    }
    // Rows come back reversed, so a 2 x 2 readback of [0, 17 | 34, 51] is an
    // upload of [34, 51 | 0, 17]. Measured in Chromium: a direct comparison of
    // a 1600 x 1000 region differed in 113,202 bytes; the row-reversed one in
    // zero.
    expect(Array.from(reviewedMaskReadbackAlpha8V1({ width: 2, height: 2, data })!)).toEqual([34, 51, 0, 17]);
    // A tightly packed plane is not this bridge's contract, and guessing at a
    // layout is how the two shapes silently become one.
    expect(reviewedMaskReadbackAlpha8V1({ width: 2, height: 2, data: new Uint8Array(4) })).toBeNull();
    expect(reviewedMaskReadbackAlpha8V1(null)).toBeNull();
    expect(reviewedMaskReadbackAlpha8V1({ width: 0, height: 0, data: new Uint8Array(0) })).toBeNull();
  });
});
