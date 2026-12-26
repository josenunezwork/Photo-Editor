// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import type { LayerPhotographicMergeRequest } from '@/lib/layer/layerPhotographicMergeContract';
import { fuseExposures } from '@/lib/pixelOps/exposureFusion';
import { focusStack } from '@/lib/pixelOps/focusStack';
import { createDocument, type Document as EditorDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { MultiLayerMergeWorkerHost } from '@/ui/canvas/pixelOps/multiLayerMergeWorkerHost';
import type {
  MultiLayerMergeWorkerRequest,
  MultiLayerMergeWorkerResponse,
} from '@/ui/canvas/pixelOps/multiLayerMergeWorkerProtocol';

import { useLayerMergeActions, type LayerMergeActionsPorts } from './useLayerMergeActions';

const HOOK_SOURCE = readFileSync(resolve(import.meta.dirname, './useLayerMergeActions.ts'), 'utf8');
const RUN_SOURCE = readFileSync(resolve(import.meta.dirname, './layerMergeRun.ts'), 'utf8');
const HOST_SOURCE = readFileSync(
  resolve(import.meta.dirname, '../pixelOps/multiLayerMergeWorkerHost.ts'),
  'utf8',
);
const FACTORY_SOURCE = readFileSync(
  resolve(import.meta.dirname, '../pixelOps/multiLayerMergeWorkerFactory.ts'),
  'utf8',
);
const WORKER_SOURCE = readFileSync(
  resolve(import.meta.dirname, '../pixelOps/multiLayerMerge.worker.ts'),
  'utf8',
);

class ControlledMergeWorker {
  readonly posted: { readonly message: MultiLayerMergeWorkerRequest; readonly transfer: readonly Transferable[] }[] = [];

  terminated = false;

  #listeners = new Map<string, Set<(event: unknown) => void>>();

  #onPost: ((worker: ControlledMergeWorker, request: MultiLayerMergeWorkerRequest) => void) | null;

  constructor(onPost: ((worker: ControlledMergeWorker, request: MultiLayerMergeWorkerRequest) => void) | null = null) {
    this.#onPost = onPost;
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    let set = this.#listeners.get(type);
    if (!set) {
      set = new Set();
      this.#listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: (event: unknown) => void): void {
    this.#listeners.get(type)?.delete(listener);
  }

  postMessage(message: unknown, transfer: readonly Transferable[] = []): void {
    const request = message as MultiLayerMergeWorkerRequest;
    this.posted.push({ message: request, transfer });
    this.#onPost?.(this, request);
  }

  terminate(): void {
    this.terminated = true;
  }

  reply(response: MultiLayerMergeWorkerResponse): void {
    for (const listener of [...(this.#listeners.get('message') ?? [])]) {
      listener({ data: response });
    }
  }

  completeWithRealKernel(request = this.posted.at(-1)?.message): void {
    if (!request || this.terminated) return;
    const images = request.inputs.map((buf) => ({
      width: request.width,
      height: request.height,
      data: new Uint8ClampedArray(buf),
    }));
    const out = request.kind === 'exposure-fusion' ? fuseExposures(images) : focusStack(images);
    this.reply({
      kind: 'ok',
      identity: request.identity,
      width: out.width,
      height: out.height,
      pixels: out.data.slice().buffer,
    });
  }
}

function makeBridge(): LayerResourceBridge {
  return {
    applyCoverage: vi.fn(), applyCoverageRegion: vi.fn(), applyDisplacementWarp: vi.fn(), applyImage: vi.fn(), applyMask: vi.fn(),
    captureCompositeSample: () => null, captureHistogram: () => null, clearLayer: vi.fn(), copyLayer: vi.fn(), copyMask: vi.fn(),
    createLayer: vi.fn(), createMask: vi.fn(), deleteMask: vi.fn(), disposeBackup: vi.fn(), disposeLayer: vi.fn(), duplicateLayer: vi.fn(),
    flipLayer: vi.fn(), getPerfStats: () => null, invalidateEffectCache: vi.fn(), invalidateEffectCaches: vi.fn(), replaceLayer: vi.fn(),
    replaceMask: vi.fn(), resampleDrawable: vi.fn(), restoreLayer: vi.fn(), restoreMask: vi.fn(), rotateLayer: vi.fn(),
    runBenchmark: () => null, uploadMask: vi.fn(),
  };
}

function makeDoc(width = 8, height = 6, count = 2): EditorDocument {
  return createDocument({
    name: 'Worker merge doc',
    width,
    height,
    layers: Array.from({ length: count }, (_, index) =>
      createRasterLayer({ id: `layer-${index}`, name: `Layer ${index}`, width, height })),
    activeLayerId: 'layer-0',
  });
}

function makeCompositor(width: number, height: number): Compositor {
  return {
    invalidate: vi.fn(),
    isContextLost: vi.fn(() => false),
    disposeLayerResource: vi.fn(),
    uploadPixelsToLayer: vi.fn(),
    readCompositePixelsSrgb: vi.fn((target: EditorDocument) => {
      const layerId = target.layers[0]?.id ?? 'layer-0';
      const index = Number(layerId.split('-')[1] ?? 0);
      const data = new Uint8Array(width * height * 4);
      for (let i = 0; i < width * height; i += 1) {
        data[i * 4] = (40 + index * 90 + (i % 37)) & 255;
        data[i * 4 + 1] = (100 + index * 40 + ((i * 3) % 53)) & 255;
        data[i * 4 + 2] = (180 - index * 50 + ((i * 5) % 41)) & 255;
        data[i * 4 + 3] = 255;
      }
      return { width, height, data };
    }),
  } as unknown as Compositor;
}

function mountWithWorker(
  doc = makeDoc(),
  onPost: ((worker: ControlledMergeWorker, request: MultiLayerMergeWorkerRequest) => void) | null = null,
) {
  const workers: ControlledMergeWorker[] = [];
  const host = new MultiLayerMergeWorkerHost(() => {
    const worker = new ControlledMergeWorker(onPost);
    workers.push(worker);
    return worker as unknown as Worker;
  });
  useEditorStore.getState().setDocument(doc);
  useEditorStore.getState().setLayerSelection(doc.layers.map((layer) => layer.id), doc.layers[0]!.id);
  useEditorStore.getState().setResourceBridge(makeBridge());

  const compositor = makeCompositor(doc.width, doc.height);
  const showToast = vi.fn();
  const commitCompletedDocumentResourceCommand = vi.fn<LayerMergeActionsPorts['commitCompletedDocumentResourceCommand']>(
    (...args) => useEditorStore.getState().commitCompletedDocumentResourceCommand(...args),
  );
  const deferHeavyWork = vi.fn<LayerMergeActionsPorts['deferHeavyWork']>(async (_label, work) => {
    await work();
  });
  const setBusyLabel = vi.fn();
  let currentCancellable: { cancel: () => void; label: string; owner: object } | null = null;
  const setCancellableBusyWork = vi.fn<NonNullable<LayerMergeActionsPorts['setCancellableBusyWork']>>((next) => {
    currentCancellable = typeof next === 'function' ? next(currentCancellable) : next;
  });
  const reviewedWorkIsAvailable = vi.fn(() => true);

  const rendered = renderHook(() => useLayerMergeActions({
    compositorRef: { current: compositor },
    commitCropRef: { current: null },
    commitCompletedDocumentResourceCommand,
    deferHeavyWork,
    multiLayerMergeWorkerHost: host,
    reviewedWorkIsAvailable,
    setBusyLabel,
    setCancellableBusyWork,
    showToast,
  }));

  const captureReviewed = (kind: 'exposure-fusion' | 'focus-stack'): LayerPhotographicMergeRequest => {
    const binding = rendered.result.current.captureLayerPhotographicMerge();
    if (!binding) throw new Error('Expected photographic merge binding');
    return {
      binding,
      kind,
      isCurrent: vi.fn(() => true),
      onExecuting: vi.fn(() => true),
      onPublishing: vi.fn(() => true),
      onProgress: vi.fn(),
      onCancelReady: vi.fn(),
    };
  };

  return {
    actions: rendered.result.current,
    unmount: rendered.unmount,
    host,
    workers,
    compositor,
    showToast,
    commitCompletedDocumentResourceCommand,
    deferHeavyWork,
    setBusyLabel,
    setCancellableBusyWork,
    getCancellable: () => currentCancellable,
    reviewedWorkIsAvailable,
    captureReviewed,
  };
}

beforeEach(() => {
  useEditorStore.getState().setResourceBridge(null);
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({
    hubOpen: false,
    zenMode: false,
    showPanels: true,
    quickMaskActive: false,
    activeTool: 'move',
    effectDraft: null,
    opacityDraft: null,
    effectSoloTarget: null,
    compareEffectsEnabled: false,
    compareEffectsPeek: false,
    automationDocumentIsolationActive: false,
    automationIsolationQuarantine: null,
    studioPublicationTransitionQuarantine: null,
  });
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setResourceBridge(null);
  useEditorStore.getState().setDocument(null);
  vi.restoreAllMocks();
});

describe('useLayerMergeActions worker execution, fences, cancel and supersede', () => {
  it.each(['exposure-fusion', 'focus-stack'] as const)(
    'runs immediate %s in the worker with bit-identical output and one-step Undo/Redo',
    async (kind) => {
      const fixture = mountWithWorker(makeDoc(8, 6, 3), (worker, request) => {
        queueMicrotask(() => { worker.completeWithRealKernel(request); });
      });

      await fixture.actions.runMultiLayerMerge(kind);

      expect(fixture.workers).toHaveLength(1);
      expect(fixture.workers[0]!.posted).toHaveLength(1);
      expect(fixture.workers[0]!.posted[0]!.transfer).toHaveLength(3);
      expect(fixture.commitCompletedDocumentResourceCommand).toHaveBeenCalledOnce();
      expect(useEditorStore.getState().document?.layers).toHaveLength(4);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);

      const uploaded = vi.mocked(fixture.compositor.uploadPixelsToLayer).mock.calls[0]![3];
      const readbacks = vi.mocked(fixture.compositor.readCompositePixelsSrgb).mock.results.map((r) => ({
        width: r.value.width as number,
        height: r.value.height as number,
        data: new Uint8ClampedArray(r.value.data as Uint8Array),
      }));
      const expected = kind === 'exposure-fusion' ? fuseExposures(readbacks) : focusStack(readbacks);
      expect(new Uint8ClampedArray(uploaded)).toEqual(expected.data);

      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document?.layers).toHaveLength(3);
      useEditorStore.getState().redo();
      expect(useEditorStore.getState().document?.layers).toHaveLength(4);
    },
  );

  it.each(['exposure-fusion', 'focus-stack'] as const)(
    'runs reviewed %s in the worker and confirms the native witness',
    async (kind) => {
      const fixture = mountWithWorker(makeDoc(8, 6, 2), (worker, request) => {
        queueMicrotask(() => { worker.completeWithRealKernel(request); });
      });
      const request = fixture.captureReviewed(kind);

      const outcome = await fixture.actions.runReviewedMultiLayerMerge(request);

      expect(outcome.kind).toBe('confirmed');
      expect(fixture.workers).toHaveLength(1);
      expect(fixture.workers[0]!.posted[0]!.message.kind).toBe(kind);
      expect(fixture.commitCompletedDocumentResourceCommand).toHaveBeenCalledOnce();
      expect(useEditorStore.getState().document?.layers).toHaveLength(3);
    },
  );

  it('terminates the worker immediately when the document changes during an immediate merge', async () => {
    const doc = makeDoc();
    let resolvePosted!: () => void;
    const postedReady = new Promise<void>((resolve) => { resolvePosted = resolve; });
    const fixture = mountWithWorker(doc, () => { resolvePosted(); });

    const pending = fixture.actions.runMultiLayerMerge('exposure-fusion');
    await postedReady;
    expect(fixture.workers).toHaveLength(1);
    expect(fixture.workers[0]!.terminated).toBe(false);

    // Mutate/replace the document while the worker is busy.
    useEditorStore.getState().setDocument(makeDoc());
    await pending;

    expect(fixture.workers[0]!.terminated).toBe(true);
    expect(fixture.compositor.uploadPixelsToLayer).not.toHaveBeenCalled();
    expect(fixture.commitCompletedDocumentResourceCommand).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('refuses to commit when compositor context is lost while the worker runs', async () => {
    let resolvePosted!: () => void;
    const postedReady = new Promise<void>((resolve) => { resolvePosted = resolve; });
    const fixture = mountWithWorker(makeDoc(), () => { resolvePosted(); });

    const pending = fixture.actions.runMultiLayerMerge('focus-stack');
    await postedReady;
    vi.mocked(fixture.compositor.isContextLost).mockReturnValue(true);
    fixture.workers[0]!.completeWithRealKernel();
    await pending;

    expect(fixture.compositor.uploadPixelsToLayer).not.toHaveBeenCalled();
    expect(fixture.commitCompletedDocumentResourceCommand).not.toHaveBeenCalled();
  });

  it.each(['document', 'selection', 'revision', 'isCurrent', 'workAvailable', 'contextLost'] as const)(
    'fences reviewed merge when %s changes while the worker is in flight',
    async (drift) => {
      const doc = makeDoc();
      let resolvePosted!: () => void;
      const postedReady = new Promise<void>((resolve) => { resolvePosted = resolve; });
      const fixture = mountWithWorker(doc, () => { resolvePosted(); });
      const request = fixture.captureReviewed('focus-stack');

      const pending = fixture.actions.runReviewedMultiLayerMerge(request);
      await postedReady;
      expect(fixture.workers).toHaveLength(1);

      if (drift === 'document') {
        useEditorStore.getState().setDocument(makeDoc());
      } else if (drift === 'selection') {
        useEditorStore.getState().setLayerSelection(['layer-0'], 'layer-0');
      } else if (drift === 'revision') {
        useEditorStore.setState({ document: { ...doc, revision: doc.revision + 1 } });
      } else if (drift === 'isCurrent') {
        vi.mocked(request.isCurrent).mockReturnValue(false);
        fixture.workers[0]!.completeWithRealKernel();
      } else if (drift === 'workAvailable') {
        vi.mocked(fixture.reviewedWorkIsAvailable).mockReturnValue(false);
        fixture.workers[0]!.completeWithRealKernel();
      } else if (drift === 'contextLost') {
        vi.mocked(fixture.compositor.isContextLost).mockReturnValue(true);
        fixture.workers[0]!.completeWithRealKernel();
      }

      const outcome = await pending;
      expect(outcome).toEqual({ kind: 'unconfirmed' });
      if (drift === 'document' || drift === 'selection' || drift === 'revision') {
        expect(fixture.workers[0]!.terminated).toBe(true);
      }
      expect(fixture.compositor.uploadPixelsToLayer).not.toHaveBeenCalled();
      expect(fixture.commitCompletedDocumentResourceCommand).not.toHaveBeenCalled();
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    },
  );

  it('supersedes an in-flight merge by terminating the old worker and committing only the newer merge', async () => {
    let firstPosted!: () => void;
    const firstReady = new Promise<void>((resolve) => { firstPosted = resolve; });
    let callIndex = 0;
    const fixture = mountWithWorker(makeDoc(), (worker, request) => {
      callIndex += 1;
      if (callIndex === 1) {
        firstPosted();
      } else {
        queueMicrotask(() => { worker.completeWithRealKernel(request); });
      }
    });

    const first = fixture.actions.runMultiLayerMerge('exposure-fusion');
    await firstReady;
    expect(fixture.workers).toHaveLength(1);
    expect(fixture.workers[0]!.terminated).toBe(false);

    const second = fixture.actions.runMultiLayerMerge('focus-stack');
    await Promise.all([first, second]);

    expect(fixture.workers).toHaveLength(2);
    expect(fixture.workers[0]!.terminated).toBe(true);
    expect(fixture.commitCompletedDocumentResourceCommand).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().history.undoStack.map((c) => c.label)).toEqual(['Focus stack merge']);
    // Superseded merge must not raise an error toast.
    expect(fixture.showToast.mock.calls.some(([, level]) => level === 'error')).toBe(false);
  });

  it('terminates the worker on unmount and never publishes after close', async () => {
    let resolvePosted!: () => void;
    const postedReady = new Promise<void>((resolve) => { resolvePosted = resolve; });
    const fixture = mountWithWorker(makeDoc(), () => { resolvePosted(); });

    const pending = fixture.actions.runMultiLayerMerge('exposure-fusion');
    await postedReady;
    fixture.unmount();
    await pending;

    expect(fixture.workers[0]!.terminated).toBe(true);
    expect(fixture.commitCompletedDocumentResourceCommand).not.toHaveBeenCalled();
    expect(fixture.showToast).not.toHaveBeenCalled();
  });

  it('wires worker progress and Cancel to setBusyLabel/setCancellableBusyWork and reviewed callbacks', async () => {
    let postedRequest: MultiLayerMergeWorkerRequest | null = null;
    let resolvePosted!: () => void;
    const postedReady = new Promise<void>((resolve) => { resolvePosted = resolve; });
    const fixture = mountWithWorker(makeDoc(8, 6, 3), (_worker, request) => {
      postedRequest = request;
      resolvePosted();
    });

    const pending = fixture.actions.runMultiLayerMerge('exposure-fusion');
    await postedReady;
    expect(fixture.getCancellable()).not.toBeNull();

    fixture.workers[0]!.reply({
      kind: 'progress',
      identity: postedRequest!.identity,
      fraction: 0.42,
      step: 'Lining up shot 2 of 3…',
    });
    expect(fixture.setBusyLabel).toHaveBeenCalledWith('Lining up shot 2 of 3… (42%)');
    expect(fixture.getCancellable()?.label).toBe('Lining up shot 2 of 3… (42%)');

    fixture.getCancellable()!.cancel();
    await pending;

    expect(fixture.workers[0]!.terminated).toBe(true);
    expect(fixture.getCancellable()).toBeNull();
    expect(fixture.commitCompletedDocumentResourceCommand).not.toHaveBeenCalled();
    expect(fixture.showToast.mock.calls.some(([, level]) => level === 'error')).toBe(false);
  });
});

describe('multi-layer merge worker boundary contracts', () => {
  it('keeps merge kernels and the worker host out of the eager entry graph', () => {
    // No static value imports of pyramid/merge kernels or the worker host/worker from useLayerMergeActions.
    expect(HOOK_SOURCE).not.toMatch(/^import\s+(?!type\b).*from\s+['"]@\/lib\/pixelOps\/(?:exposureFusion|focusStack|imagePyramid|filters2Wasm)['"]/m);
    expect(HOOK_SOURCE).not.toMatch(/^import\s+(?!type\b).*from\s+['"][^'"]*multiLayerMergeWorkerHost['"]/m);
    expect(HOOK_SOURCE).not.toMatch(/multiLayerMerge\.worker/);
    expect(HOOK_SOURCE).toMatch(/import type \{ MultiLayerMergeWorkerHost \} from '@\/ui\/canvas\/pixelOps\/multiLayerMergeWorkerHost'/);
    expect(HOOK_SOURCE).toContain("await import('./layerMergeRun')");
    expect(RUN_SOURCE).toContain("await import('@/ui/canvas/pixelOps/multiLayerMergeWorkerHost')");
  });

  it('loads the worker constructor through a factory file, so the shipped chunk has a source to audit', () => {
    // Vite's `?worker` wrapper has no source. Imported with `import()` it ships alone, with an empty sourcemap.
    expect(HOST_SOURCE).not.toMatch(/import\(\s*['"][^'"]*\?worker['"]/);
    expect(HOST_SOURCE).toContain("await import('./multiLayerMergeWorkerFactory')");
    expect(FACTORY_SOURCE).toMatch(/^import MultiLayerMergeWorker from '\.\/multiLayerMerge\.worker\?worker';/m);
  });

  it('leaves wholeLayerFilter worker files untouched and unimported by the dedicated merge worker', () => {
    expect(HOST_SOURCE).not.toMatch(/from\s+['"][^'"]*wholeLayerFilter/);
    expect(WORKER_SOURCE).not.toMatch(/from\s+['"][^'"]*wholeLayerFilter/);
  });

  it('admits zero yields between the post-compute publication fence and History commit', () => {
    const reviewedFence = RUN_SOURCE.indexOf('// Post-compute publication fence: zero awaits from here through commitCompletedDocumentResourceCommand.');
    const reviewedCommit = RUN_SOURCE.indexOf('const witness = commitCompletedDocumentResourceCommand(summary.historyLabel, source, after,', reviewedFence);
    expect(reviewedFence).toBeGreaterThan(-1);
    expect(reviewedCommit).toBeGreaterThan(reviewedFence);
    expect(RUN_SOURCE.slice(reviewedFence, reviewedCommit)).not.toMatch(/\bawait\b/);

    const immediateFence = RUN_SOURCE.indexOf('// Post-compute publication fence: zero yields from here through History commit.');
    const immediateCommit = RUN_SOURCE.indexOf('const witness = commitCompletedDocumentResourceCommand(', immediateFence);
    expect(immediateFence).toBeGreaterThan(-1);
    expect(immediateCommit).toBeGreaterThan(immediateFence);
    expect(RUN_SOURCE.slice(immediateFence, immediateCommit)).not.toMatch(/\bawait\b/);
  });
});
