// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Compositor } from '@/engine/Compositor';
import { MAX_RGBA8_BUFFER_BYTES } from '@/lib/dimensions';
import type { LayerPhotographicMergeRequest } from '@/lib/layer/layerPhotographicMergeContract';
import { estimateMultiLayerMergeBytes, MULTI_LAYER_MERGE_MAX_WORKING_SET_BYTES, type MultiLayerMergeKind } from '@/lib/multiLayerMerge';
import { createPerfAccumulator } from '@/lib/platform/perfStats';
import { createDocument, type Document as EditorDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';
import { commandPublishedForDocument, registerLiveRasterGesture, useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { useLayerMergeActions, type LayerMergeActionsPorts } from './useLayerMergeActions';

// Only GPU I/O is substituted; native store publication, History and photographic kernels execute.
vi.mock('@/engine/Compositor', () => ({
  Compositor: class {
    invalidate = vi.fn();
    isContextLost = vi.fn(() => false);
    disposeLayerResource = vi.fn();
    uploadPixelsToLayer = vi.fn();
    readCompositePixelsSrgb = vi.fn((source: EditorDocument) => ({
      width: source.width, height: source.height,
      data: new Uint8Array(source.width * source.height * 4).fill(128),
    }));
  },
}));

function bridge(): LayerResourceBridge {
  return {
    applyCoverage: vi.fn(), applyCoverageRegion: vi.fn(), applyDisplacementWarp: vi.fn(), applyImage: vi.fn(), applyMask: vi.fn(),
    captureCompositeSample: () => null, captureHistogram: () => null, clearLayer: vi.fn(), copyLayer: vi.fn(), copyMask: vi.fn(),
    createLayer: vi.fn(), createMask: vi.fn(), deleteMask: vi.fn(), disposeBackup: vi.fn(), disposeLayer: vi.fn(), duplicateLayer: vi.fn(),
    flipLayer: vi.fn(), getPerfStats: () => null, invalidateEffectCache: vi.fn(), invalidateEffectCaches: vi.fn(), replaceLayer: vi.fn(),
    replaceMask: vi.fn(), resampleDrawable: vi.fn(), restoreLayer: vi.fn(), restoreMask: vi.fn(), rotateLayer: vi.fn(),
    runBenchmark: () => null, uploadMask: vi.fn(),
  };
}
function source(width = 2, height = 2, count = 2): EditorDocument {
  return createDocument({ name: 'Photographic inputs', width, height,
    layers: Array.from({ length: count }, (_, index) => createRasterLayer({ id: `input-${index}`, name: `Input ${index}`, width, height })),
    activeLayerId: 'input-0' });
}
function mount(document = source(), ids = document.layers.map(layer => layer.id), overrides: Partial<LayerMergeActionsPorts> = {}) {
  useEditorStore.getState().setDocument(document);
  useEditorStore.getState().setLayerSelection(ids, ids[0]);
  useEditorStore.getState().setResourceBridge(bridge());
  const compositor = overrides.compositorRef?.current ?? new Compositor(globalThis.document.createElement('canvas'));
  const ports = {
    compositorRef: { current: compositor }, commitCropRef: { current: null }, showToast: vi.fn(),
    commitCompletedDocumentResourceCommand: vi.fn<LayerMergeActionsPorts['commitCompletedDocumentResourceCommand']>((...args) =>
      useEditorStore.getState().commitCompletedDocumentResourceCommand(...args)),
    deferHeavyWork: vi.fn<LayerMergeActionsPorts['deferHeavyWork']>(async (_label, work) => { work(); }),
    reviewedWorkIsAvailable: vi.fn(() => true), ...overrides,
  };
  const { result } = renderHook(() => useLayerMergeActions(ports));
  const binding = result.current.captureLayerPhotographicMerge();
  if (!binding) throw new Error('Expected an admitted photographic review fixture.');
  const request: LayerPhotographicMergeRequest = {
    binding, kind: 'exposure-fusion', isCurrent: vi.fn(() => true), onExecuting: vi.fn(() => true), onPublishing: vi.fn(() => true),
  };
  return { actions: result.current, compositor, ports, request, before: useEditorStore.getState() };
}

/** Production readback/traversal with CPU carriers replacing GPU allocation, drawing and encoding. */
async function topologyCompositor(width: number, height: number, renderedPixels: ReadonlyMap<string, Uint8Array>) {
  const { Compositor: NativeCompositor } = await vi.importActual<typeof import('@/engine/Compositor')>('@/engine/Compositor');
  const compositor = Object.create(NativeCompositor.prototype) as Compositor;
  const target = () => ({ bind: vi.fn(), texture: { data: new Uint8Array(width * height * 4) } });
  const a = target(), b = target();
  const drawLayer = vi.fn((_base: ReturnType<typeof target>, output: ReturnType<typeof target>, layer: Layer) => {
    const pixels = renderedPixels.get(layer.id);
    if (!pixels) throw new Error('Unexpected merge input.');
    output.texture.data.set(pixels);
    return true;
  });
  const drawGroup = vi.fn(() => { throw new Error('An isolated input must not render its ancestor.'); });
  const upload = vi.fn<Compositor['uploadPixelsToLayer']>();
  const substitutions = {
    ops: { setDocumentLutAssets: vi.fn() }, syncSelection: vi.fn(), ensureCompositeTargets: vi.fn(),
    accumulatorA: a, accumulatorB: b, perf: createPerfAccumulator(120),
    gl: { COLOR_BUFFER_BIT: 0x4000, clearColor: vi.fn(), clear: () => { a.texture.data.fill(0); } },
    drawLayer, drawGroup, uploadPixelsToLayer: upload, disposeLayerResource: vi.fn(), isContextLost: () => false,
    readback: { readTextureSrgb: (texture: ReturnType<typeof target>['texture']) => ({ width, height, data: texture.data.slice() }) },
  };
  for (const [key, value] of Object.entries(substitutions)) Reflect.set(compositor, key, value);
  const read = vi.spyOn(compositor, 'readCompositePixelsSrgb');
  return { compositor, read, drawLayer, drawGroup, upload };
}

beforeEach(() => {
  useEditorStore.getState().setResourceBridge(null);
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ hubOpen: false, zenMode: false, showPanels: true, quickMaskActive: false, activeTool: 'move',
    effectDraft: null, opacityDraft: null, effectSoloTarget: null, compareEffectsEnabled: false, compareEffectsPeek: false,
    automationDocumentIsolationActive: false, automationIsolationQuarantine: null, studioPublicationTransitionQuarantine: null });
});
afterEach(() => {
  cleanup();
  useEditorStore.getState().setResourceBridge(null);
  useEditorStore.getState().setDocument(null);
  vi.restoreAllMocks();
});

describe('reviewed photographic merge complete selection and resource fences', () => {
  it.each(['hidden', 'group', 'missing', 'duplicate', 'too-many'] as const)('rejects the complete %s selection before pixel work', async (kind) => {
    const document = source(2, 2, kind === 'too-many' ? 9 : 3);
    if (kind === 'hidden') document.layers[2] = { ...document.layers[2]!, visible: false };
    if (kind === 'group') document.layers[2] = createGroupLayer({ id: 'input-2', name: 'Selected group', width: 2, height: 2 });
    const fixture = mount(document);
    // Missing/duplicate IDs cannot be installed by native selection; corrupt them before capture to test fail-closed admission.
    if (kind === 'missing' || kind === 'duplicate') {
      useEditorStore.setState({ selectedLayerIds: ['input-0', 'input-1', kind === 'missing' ? 'missing' : 'input-1'] });
      const binding = fixture.actions.captureLayerPhotographicMerge();
      if (!binding) throw new Error('Expected context capture before selection validation.');
      fixture.request.binding.release();
      fixture.request = { ...fixture.request, binding };
    }
    const before = useEditorStore.getState();
    expect(await fixture.actions.runReviewedMultiLayerMerge(fixture.request)).toEqual({ kind: 'refused', reason: 'selection' });
    expect(fixture.ports.deferHeavyWork).not.toHaveBeenCalled();
    expect(fixture.compositor.readCompositePixelsSrgb).not.toHaveBeenCalled();
    expect(fixture.ports.commitCompletedDocumentResourceCommand).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
  });

  it.each([{ width: 6000, height: 6000, count: 2 }, { width: 8192, height: 8192, count: 8 }])(
    'refuses memory at $width × $height for $count inputs before allocation', async ({ width, height, count }) => {
      const fixture = mount(source(width, height, count));
      expect(estimateMultiLayerMergeBytes(count, width, height)).toBeGreaterThan(MULTI_LAYER_MERGE_MAX_WORKING_SET_BYTES);
      if (count === 2) expect(count * width * height * 4).toBeLessThanOrEqual(MAX_RGBA8_BUFFER_BYTES);
      else expect(count * width * height * 4).toBeGreaterThan(MAX_RGBA8_BUFFER_BYTES);
      expect(await fixture.actions.runReviewedMultiLayerMerge(fixture.request)).toEqual({ kind: 'refused', reason: 'memory' });
      expect(fixture.ports.deferHeavyWork).not.toHaveBeenCalled();
      expect(fixture.compositor.readCompositePixelsSrgb).not.toHaveBeenCalled();
      expect(useEditorStore.getState().history).toBe(fixture.before.history);
    });

  it('consumes the native binding before yielding and refuses replay', async () => {
    const fixture = mount();
    const first = fixture.actions.runReviewedMultiLayerMerge(fixture.request);
    expect(fixture.request.binding.isCurrent()).toBe(false);
    expect(await fixture.actions.runReviewedMultiLayerMerge(fixture.request)).toEqual({ kind: 'retired' });
    expect((await first).kind).toBe('confirmed');
    expect(fixture.ports.commitCompletedDocumentResourceCommand).toHaveBeenCalledOnce();
  });

  it.each(['document', 'selection', 'bridge', 'context-loss', 'work', 'foreground'] as const)(
    'retires a deferred %s departure before readback', async (departure) => {
      let depart = () => {};
      const fixture = mount(source(), undefined, { deferHeavyWork: async (_label, work) => { depart(); work(); } });
      depart = () => {
        if (departure === 'document') useEditorStore.getState().setDocument(source());
        if (departure === 'selection') useEditorStore.getState().setLayerSelection(['input-1'], 'input-1');
        if (departure === 'bridge') useEditorStore.getState().setResourceBridge(bridge());
        if (departure === 'context-loss') vi.mocked(fixture.compositor.isContextLost).mockReturnValue(true);
        if (departure === 'work') vi.mocked(fixture.ports.reviewedWorkIsAvailable).mockReturnValue(false);
        if (departure === 'foreground') vi.mocked(fixture.request.isCurrent).mockReturnValue(false);
      };
      expect(await fixture.actions.runReviewedMultiLayerMerge(fixture.request)).toEqual({ kind: 'retired' });
      expect(fixture.compositor.readCompositePixelsSrgb).not.toHaveBeenCalled();
      expect(fixture.ports.commitCompletedDocumentResourceCommand).not.toHaveBeenCalled();
    });
});

describe('reviewed photographic merge native publication', () => {
  it('reads transparency for an orphaned child despite populated raster bytes, then draws it when rooted', async () => {
    const layer = createRasterLayer({ id: 'child', name: 'Child', width: 2, height: 2, parentId: 'absent-group' });
    const pixels = new Uint8Array([32, 60, 90, 255, 120, 80, 40, 128, 65, 130, 190, 255, 200, 140, 70, 200]);
    const gpu = await topologyCompositor(2, 2, new Map([[layer.id, pixels]]));
    // Synthetic readback documents bypass createDocument's topology normalization.
    const orphan = { ...createDocument({ name: 'Missing parent', width: 2, height: 2 }), layers: [layer], activeLayerId: layer.id };

    expect(gpu.compositor.readCompositePixelsSrgb(orphan).data).toEqual(new Uint8Array(16));
    expect(gpu.drawLayer).not.toHaveBeenCalled();
    expect(gpu.compositor.readCompositePixelsSrgb({ ...orphan, layers: [{ ...layer, parentId: null }], revision: orphan.revision + 1 }).data).toEqual(pixels);
    expect(gpu.drawLayer).toHaveBeenCalledOnce();
  });

  it.each([
    { route: 'reviewed', kind: 'exposure-fusion' }, { route: 'reviewed', kind: 'focus-stack' },
    { route: 'immediate', kind: 'exposure-fusion' }, { route: 'immediate', kind: 'focus-stack' },
  ] as const)('$route $kind reads every grouped input through production traversal and preserves native Undo/Redo', async ({ route, kind }) => {
    const document = source();
    const outer = createGroupLayer({ id: 'outer', name: 'Outer', width: 2, height: 2 });
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 2, height: 2, parentId: outer.id, opacity: 0.2, hasMask: true });
    document.layers = [outer, group, ...document.layers.map((layer, index) => ({ ...layer, parentId: group.id,
      clipToBelow: index === 1, opacity: 0.6, hasMask: true, offset: { x: 1, y: -1 }, rotation: 15 })),
      createRasterLayer({ id: 'unselected', name: 'Unselected', width: 2, height: 2 })];
    const pixels = new Uint8Array([32, 60, 90, 255, 120, 80, 40, 128, 65, 130, 190, 255, 200, 140, 70, 200]);
    const gpu = await topologyCompositor(2, 2, new Map([['input-0', pixels], ['input-1', pixels]]));
    const fixture = mount(document, ['input-1', 'input-0'], { compositorRef: { current: gpu.compositor } });
    if (route === 'reviewed') {
      const outcome = await fixture.actions.runReviewedMultiLayerMerge({ ...fixture.request, kind });
      expect(outcome.kind).toBe('confirmed');
      if (outcome.kind === 'confirmed') expect(outcome.inputCount).toBe(2);
    } else {
      await fixture.actions.runMultiLayerMerge(kind);
    }

    expect(gpu.read.mock.results.map(result => result.value.data)).toEqual([pixels, pixels]);
    expect(gpu.drawLayer.mock.calls.map(([, , layer]) => layer.id)).toEqual(['input-0', 'input-1']);
    expect(gpu.drawGroup).not.toHaveBeenCalled();
    const targets = gpu.read.mock.calls.map(([target]) => target);
    expect(targets.map(target => target.layers.map(layer => layer.id))).toEqual([['input-0'], ['input-1']]);
    expect(targets[0]?.revision).not.toBe(targets[1]?.revision);
    for (const target of targets) {
      const original = fixture.before.document!.layers.find(layer => layer.id === target.activeLayerId)!;
      expect(target.layers[0]).toEqual({ ...original, parentId: null, clipToBelow: false });
      expect(target.selection).toBeNull();
    }
    const published = useEditorStore.getState();
    const output = published.document!.layers[4]!;
    expect(output.parentId).toBe(group.id);
    expect(published.document!.layers.filter(layer => layer.id !== output.id)).toEqual(fixture.before.document!.layers);
    expect(published.selectedLayerIds).toEqual([output.id]);
    expect(published.history.undoStack).toHaveLength(1);
    expect(gpu.upload).toHaveBeenCalledOnce();
    const mergedPixels = gpu.upload.mock.calls[0]![3];
    expect(new Set(mergedPixels).size).toBeGreaterThan(4);
    expect([3, 7, 11, 15].map(index => mergedPixels[index])).toEqual([255, 128, 255, 200]);

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(fixture.before.document);
    expect(useEditorStore.getState().selectedLayerIds).toEqual(fixture.before.selectedLayerIds);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document).toEqual(published.document);
    expect(useEditorStore.getState().selectedLayerIds).toEqual([output.id]);
    expect(gpu.upload.mock.calls[1]![3]).toEqual(mergedPixels);
  });

  it.each<MultiLayerMergeKind>(['exposure-fusion', 'focus-stack'])('confirms %s through a native witness and preserves one-step Undo/Redo', async (kind) => {
    const document = source();
    document.layers[1] = { ...document.layers[1]!, clipToBelow: true, opacity: 0.4, hasMask: true };
    const fixture = mount(document);
    const outcome = await fixture.actions.runReviewedMultiLayerMerge({ ...fixture.request, kind });
    expect(outcome.kind).toBe('confirmed');
    if (outcome.kind !== 'confirmed') throw new Error('Native publication was not confirmed.');
    const published = useEditorStore.getState();
    expect(outcome.inputCount).toBe(2);
    expect(outcome.isCurrent()).toBe(true);
    expect(published.document?.layers.slice(0, 2)).toEqual(fixture.before.document?.layers);
    fixture.before.document?.layers.forEach((layer, index) => expect(published.document?.layers[index]).toBe(layer));
    expect(published.document?.layers.at(-1)?.id).toBe(outcome.resultId);
    expect(published.selectedLayerIds).toEqual([outcome.resultId]);
    expect(published.history.undoStack).toHaveLength(1);
    expect(commandPublishedForDocument(published.document)).toBe(published.history.undoStack[0]);
    const readbacks = vi.mocked(fixture.compositor.readCompositePixelsSrgb).mock.calls.map(([target]) => target);
    expect(readbacks.map(target => target.layers.map(layer => layer.id))).toEqual([['input-0'], ['input-1']]);
    expect(readbacks.every(target => target.selection === null && target.layers[0]?.clipToBelow === false)).toBe(true);
    expect(readbacks[0]?.revision).not.toBe(readbacks[1]?.revision);
    expect(readbacks[1]?.layers[0]).toMatchObject({ opacity: 0.4, hasMask: true });
    expect(fixture.compositor.uploadPixelsToLayer).toHaveBeenCalledOnce();
    expect(fixture.ports.showToast).not.toHaveBeenCalled();

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(fixture.before.document);
    expect(useEditorStore.getState().selectedLayerIds).toEqual(fixture.before.selectedLayerIds);
    expect(outcome.isCurrent()).toBe(false);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document).toEqual(published.document);
    expect(useEditorStore.getState().history.undoStack).toEqual(published.history.undoStack);
    expect(useEditorStore.getState().history.undoStack[0]).toBe(published.history.undoStack[0]);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
    expect(outcome.isCurrent()).toBe(false);
    expect(useEditorStore.getState().selectedLayerIds).toEqual([outcome.resultId]);
    expect(fixture.compositor.uploadPixelsToLayer).toHaveBeenCalledTimes(2);
  });

  it('does not confirm a witness-shaped return without native publication', async () => {
    const fixture = mount(source(), undefined, { commitCompletedDocumentResourceCommand: (_label, before) =>
      ({ documentId: before.id, revision: before.revision + 1 }) });
    expect(await fixture.actions.runReviewedMultiLayerMerge(fixture.request)).toEqual({ kind: 'unconfirmed' });
    expect(useEditorStore.getState().document).toBe(fixture.before.document);
    expect(useEditorStore.getState().history).toBe(fixture.before.history);
    expect(fixture.compositor.disposeLayerResource).not.toHaveBeenCalled();
  });

  it('retires publication reentry after upload and disposes only the unpublished result', async () => {
    const fixture = mount();
    vi.mocked(fixture.request.onPublishing).mockImplementation(() => {
      useEditorStore.getState().setLayerSelection(['input-1'], 'input-1');
      return true;
    });
    expect(await fixture.actions.runReviewedMultiLayerMerge(fixture.request)).toEqual({ kind: 'unconfirmed' });
    expect(fixture.ports.commitCompletedDocumentResourceCommand).not.toHaveBeenCalled();
    expect(fixture.compositor.disposeLayerResource).toHaveBeenCalledWith(vi.mocked(fixture.compositor.uploadPixelsToLayer).mock.calls[0]?.[0]);
    expect(useEditorStore.getState().history).toBe(fixture.before.history);
  });

  it('does not confirm foreign synchronous publication or automatically undo it', async () => {
    const fixture = mount();
    const unsubscribe = useEditorStore.subscribe((next, previous) => {
      if (next.history !== previous.history && next.history.undoStack.length === 1) {
        useEditorStore.setState({ activeTool: 'brush' });
        useEditorStore.setState({ activeTool: 'move' });
      }
    });
    try {
      expect(await fixture.actions.runReviewedMultiLayerMerge(fixture.request)).toEqual({ kind: 'unconfirmed' });
    } finally { unsubscribe(); }
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().document?.layers).toHaveLength(3);
    expect(useEditorStore.getState().activeTool).toBe('move');
    expect(fixture.compositor.disposeLayerResource).not.toHaveBeenCalled();
    expect(fixture.ports.commitCompletedDocumentResourceCommand).toHaveBeenCalledOnce();
  });
});

// A reviewed merge lands on its own schedule, so it is a background command to a stroke in progress.
describe('reviewed photographic merge and a stroke still in progress', () => {
  it('waits for the pointer to lift before it reads its inputs, and rolls nothing back', async () => {
    const fixture = mount();
    const read = vi.mocked(fixture.compositor.readCompositePixelsSrgb);
    let live = true;
    const rollBack = vi.fn();
    const unregister = registerLiveRasterGesture(rollBack, () => live);
    try {
      const running = fixture.actions.runReviewedMultiLayerMerge(fixture.request);
      await new Promise((resolve) => { setTimeout(resolve, 80); });
      expect(read).not.toHaveBeenCalled();

      live = false;
      expect((await running).kind).toBe('confirmed');
    } finally {
      unregister();
    }
    expect(read).toHaveBeenCalled();
    expect(rollBack).not.toHaveBeenCalled();
  });

  it('rolls back a stroke begun after its inputs were read, as an arrival, before it publishes', async () => {
    const fixture = mount();
    const order: string[] = [];
    let unregister: () => void = () => undefined;
    vi.mocked(fixture.compositor.readCompositePixelsSrgb).mockImplementation((source: EditorDocument) => {
      // The stroke begins once the reads are under way: too late to be waited for.
      let live = true;
      unregister();
      unregister = registerLiveRasterGesture((cause) => { live = false; order.push(`roll back ${cause}`); }, () => live);
      return { width: source.width, height: source.height, data: new Uint8Array(source.width * source.height * 4).fill(128) };
    });
    vi.mocked(fixture.ports.commitCompletedDocumentResourceCommand).mockImplementation((...args) => {
      order.push('publish');
      return useEditorStore.getState().commitCompletedDocumentResourceCommand(...args);
    });
    try {
      expect((await fixture.actions.runReviewedMultiLayerMerge(fixture.request)).kind).toBe('confirmed');
    } finally {
      unregister();
    }
    expect(order).toEqual(['roll back arrival', 'publish']);
  });

  it('admits 9- and 12-shot Less Noise through reviewed merge and refuses 13 shots', async () => {
    const fixture9 = mount(source(8, 6, 9));
    const ok9 = await fixture9.actions.runReviewedMultiLayerMerge({ ...fixture9.request, kind: 'less-noise' });
    expect(ok9.kind).toBe('confirmed');
    if (ok9.kind === 'confirmed') expect(ok9.inputCount).toBe(9);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);

    const fixture12 = mount(source(8, 6, 12));
    const ok12 = await fixture12.actions.runReviewedMultiLayerMerge({ ...fixture12.request, kind: 'less-noise' });
    expect(ok12.kind).toBe('confirmed');
    if (ok12.kind === 'confirmed') expect(ok12.inputCount).toBe(12);

    const fixture13 = mount(source(8, 6, 13));
    expect(await fixture13.actions.runReviewedMultiLayerMerge({ ...fixture13.request, kind: 'less-noise' }))
      .toEqual({ kind: 'refused', reason: 'selection' });
    expect(fixture13.compositor.readCompositePixelsSrgb).not.toHaveBeenCalled();
  });

  it('reads large (>= 4 MP) reviewed merges asynchronously with progress and honors Cancel before readback finishes', async () => {
    const doc = source(2000, 2000, 4);
    let cancelFn: (() => void) | null = null;
    const progressSteps: string[] = [];
    const readAsync = vi.fn(async (target: EditorDocument, signal?: AbortSignal) => {
      if (readAsync.mock.calls.length === 2) {
        cancelFn?.();
      }
      if (signal?.aborted) return null;
      return { width: target.width, height: target.height, data: new Uint8Array(16) };
    });
    const fixture = mount(doc);
    Reflect.set(fixture.compositor, 'readCompositePixelsSrgbAsync', readAsync);
    const outcome = await fixture.actions.runReviewedMultiLayerMerge({
      ...fixture.request,
      kind: 'less-noise',
      onCancelReady: (fn) => { cancelFn = fn; },
      onProgress: (_fraction, step) => { progressSteps.push(step); },
    });

    expect(outcome).toEqual({ kind: 'unconfirmed' });
    expect(progressSteps).toEqual(['Reading photo 1 of 4…', 'Reading photo 2 of 4…']);
    expect(readAsync).toHaveBeenCalledTimes(2);
    expect(fixture.compositor.readCompositePixelsSrgb).not.toHaveBeenCalled();
    expect(fixture.ports.commitCompletedDocumentResourceCommand).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history).toBe(fixture.before.history);
  });

  it('refuses publication when Exposure Fusion finds fewer than 2 matching shots and reports kept count when a stray is excluded', async () => {
    const W = 80;
    const H = 64;
    const fillScene = (seed: number, mult = 1): Uint8Array => {
      const data = new Uint8Array(W * H * 4);
      let s = seed >>> 0;
      const rand = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 0x100000000; };
      const blocks = Array.from({ length: 48 }, () => ({
        x: Math.floor(rand() * W), y: Math.floor(rand() * H),
        w: 6 + Math.floor(rand() * 14), h: 6 + Math.floor(rand() * 14),
        v: Math.floor(40 + rand() * 140),
      }));
      for (let i = 0; i < data.length; i += 4) { data[i] = 90; data[i + 1] = 90; data[i + 2] = 90; data[i + 3] = 255; }
      for (const b of blocks) {
        const val = Math.min(255, Math.round(b.v * mult));
        for (let y = b.y; y < Math.min(H, b.y + b.h); y += 1) {
          for (let x = b.x; x < Math.min(W, b.x + b.w); x += 1) {
            const p = (y * W + x) * 4;
            data[p] = val; data[p + 1] = Math.min(255, Math.round(val * 0.95)); data[p + 2] = Math.min(255, Math.round(val * 0.9));
          }
        }
      }
      return data;
    };

    const sceneA = fillScene(11, 1.0);
    const sceneADark = fillScene(11, 0.55);
    const sceneB = fillScene(999, 1.0);

    // 1. Two unrelated scenes: reviewed merge refuses without adding a layer or History step.
    const docUnrel = source(W, H, 2);
    const fixUnrel = mount(docUnrel, ['input-0', 'input-1'], { multiLayerMergeWorkerHost: null });
    vi.mocked(fixUnrel.compositor.readCompositePixelsSrgb).mockImplementation((t: EditorDocument) => ({
      width: W, height: H, data: t.activeLayerId === 'input-0' ? sceneA : sceneB,
    }));
    const unrelOutcome = await fixUnrel.actions.runReviewedMultiLayerMerge({ ...fixUnrel.request, kind: 'exposure-fusion' });
    expect(unrelOutcome).toEqual({
      kind: 'refused',
      reason: 'no-match',
      notice: 'These photos do not show the same scene, so nothing was merged.',
    });
    expect(fixUnrel.ports.commitCompletedDocumentResourceCommand).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document?.layers).toHaveLength(2);

    // Also direct runMultiLayerMerge refuses cleanly without adding a layer.
    await fixUnrel.actions.runMultiLayerMerge('exposure-fusion');
    expect(useEditorStore.getState().document?.layers).toHaveLength(2);
    expect(fixUnrel.ports.showToast).toHaveBeenCalledWith(
      'These photos do not show the same scene, so nothing was merged.',
      'refused',
    );

    // 2. Two matching shots + 1 stray: confirms with inputCount === 2 (not 3) and names the stray.
    const docStray = source(W, H, 3);
    const fixStray = mount(docStray, ['input-0', 'input-1', 'input-2'], { multiLayerMergeWorkerHost: null });
    vi.mocked(fixStray.compositor.readCompositePixelsSrgb).mockImplementation((t: EditorDocument) => ({
      width: W, height: H,
      data: t.activeLayerId === 'input-0' ? sceneADark : t.activeLayerId === 'input-1' ? sceneA : sceneB,
    }));
    const strayOutcome = await fixStray.actions.runReviewedMultiLayerMerge({ ...fixStray.request, kind: 'exposure-fusion' });
    expect(strayOutcome.kind).toBe('confirmed');
    if (strayOutcome.kind === 'confirmed') {
      expect(strayOutcome.inputCount).toBe(2);
      expect(strayOutcome.notice).toContain('Input 2');
    }
  });
});
