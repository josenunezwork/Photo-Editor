// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { SUBJECT_SELECTION_COPY } from '@/lib/selection/subjectSelectionCopy';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createSelectionFromNormalizedMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { beginBrushStroke } from '@/tools/paint/brush';
import { createCanvasSubjectSelection, createCanvasSubjectSelectionController, type SubjectReview } from './subjectSelectionCanvas';

vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async () => {
    const alpha = new Uint8Array(60_000); alpha.fill(255, 10_000, 30_000);
    return { alpha, method: 'portrait' as const };
  },
}));

const setSelectionDirect = useEditorStore.getState().setSelectionDirect;
afterEach(() => {
  useEditorStore.setState({ setSelectionDirect });
  useEditorStore.getState().setDocument(null);
  useEditorStore.getState().clearHistory();
});

function fixture(data = new Uint8Array(240_000).fill(255)) {
  useEditorStore.getState().newDocument(300, 200, 'white');
  useEditorStore.getState().clearHistory();
  const renderer = {
    getSourceRevision: () => 1,
    resources: { getTexture: () => true, getMaskGeneration: () => 0 },
    captureCompositeSample: () => ({ width: 300, height: 200, data }),
  } as unknown as Compositor;
  return createCanvasSubjectSelection(() => renderer, () => false, vi.fn(), vi.fn());
}

const housing = 60 * 300 + 100;
const logo = 175 * 300 + 260;
const fringe = 49 * 300 + 79;

function detachedPartsFixture() {
  const rgba = new Uint8Array(240_000);
  for (let y = 50; y < 100; y++) {
    for (let x = 80; x < 140; x++) rgba[(y * 300 + x) * 4 + 3] = 255;
  }
  for (let y = 170; y < 180; y++) {
    for (let x = 250; x < 270; x++) rgba[(y * 300 + x) * 4 + 3] = 255;
  }
  rgba[fringe * 4 + 3] = 64;
  return fixture(rgba);
}

/** A click on the housing, which keeps it alone. */
const clickHousing = (review: SubjectReview) => review.mend.click(100, 60);

it.each([
  ['replace', [0, 1, 0]],
  ['add', [1, 1, 0]],
  ['subtract', [1, 0, 1]],
  ['intersect', [0, 1, 0]],
] as const)('keeps the clicked part with %s intent, and restores the exact preceding selection in one Undo', async (mode, coverage) => {
  const service = detachedPartsFixture();
  const preceding = new Float32Array(60_000);
  preceding[0] = 1;
  if (mode !== 'add') preceding[housing] = preceding[logo] = 1;
  useEditorStore.getState().setSelectionDirect(createSelectionFromNormalizedMask(300, 200, preceding));
  const before = useEditorStore.getState().document;
  const reviewPort = vi.fn<(review: SubjectReview) => void>();

  await expect(service.select('subject', mode, undefined, reviewPort)).resolves.toEqual({ status: 'review' });
  const [review] = reviewPort.mock.calls[0]!;
  expect(review.doubt).toEqual({ kind: 'parts', count: 2 });
  expect(review.mend.data[logo]).toBe(1);
  expect(clickHousing(review)).toBe(true);
  expect(useEditorStore.getState().document).toBe(before);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  expect(review.keep()).toBe('kept');
  const kept = useEditorStore.getState().document!.selection!;
  expect([kept.data[0], kept.data[housing], kept.data[logo]]).toEqual(coverage);
  if (mode === 'replace') {
    expect(kept.bounds).toEqual({ x: 79, y: 49, w: 61, h: 51 });
    expect(kept.data[fringe]).toBeCloseTo(64 / 255);
  }
  expect(useEditorStore.getState().history.undoStack).toHaveLength(2);
  useEditorStore.getState().undo();
  expect(useEditorStore.getState().document).toBe(before);
  expect(review.keep()).toBe('changed');
  service.dispose();
});

it('refuses to keep a mended cut-out whose photo has another selection by then, and goes on beside other edits', async () => {
  const service = detachedPartsFixture();
  const reviewPort = vi.fn<(review: SubjectReview) => void>();
  await service.select('subject', 'replace', undefined, reviewPort);
  const [review] = reviewPort.mock.calls[0]!;
  clickHousing(review);
  useEditorStore.setState((state) => ({ document: { ...state.document!, revision: state.document!.revision + 1 } }));
  expect(review.fits()).toBe(true);
  useEditorStore.getState().selectAll();
  const newer = useEditorStore.getState().document;
  expect(review.keep()).toBe('changed');
  expect(useEditorStore.getState().document).toBe(newer);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  service.dispose();
});

it('takes a mend back one stroke at a time, to exactly the cut-out that was found', async () => {
  const service = detachedPartsFixture();
  const reviewPort = vi.fn<(review: SubjectReview) => void>();
  await service.select('subject', 'replace', undefined, reviewPort);
  const { mend } = reviewPort.mock.calls[0]![0];
  const found = mend.data.slice();
  const dab = (x: number, y: number, keeps: boolean) => {
    mend.paint(beginBrushStroke(300, 200, { x: 0, y: 0 }, { x, y, pressure: 1 }, { size: 20, hardness: 100, opacity: 100, flow: 100, spacing: 10, kind: 'brush' }, null, 0), keeps);
    mend.commit();
  };
  dab(250, 40, true);
  const added = mend.data.slice();
  dab(100, 60, false);
  expect([added[40 * 300 + 250], mend.data[housing]]).toEqual([1, 0]);
  mend.undo();
  expect(mend.data).toEqual(added);
  mend.undo();
  expect(mend.data).toEqual(found);
  mend.redo();
  expect(mend.data).toEqual(added);
  service.dispose();
});

it('applies all the parts in one command when no review surface is requested', async () => {
  const service = detachedPartsFixture();
  await expect(service.select('subject', 'replace')).resolves.toEqual({ status: 'applied' });
  expect(useEditorStore.getState().document?.selection?.data[logo]).toBe(1);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  service.dispose();
});

it('hands the chosen subject outline to background review without publishing a selection', async () => {
  const service = detachedPartsFixture();
  const before = useEditorStore.getState();
  const reviewPort = vi.fn<(review: SubjectReview) => void>();
  const accept = vi.fn(() => true);
  await expect(service.select('subject', 'replace', undefined, reviewPort, { accept, action: 'Choose Backdrop', backdrop: null })).resolves.toEqual({ status: 'review' });
  const [review] = reviewPort.mock.calls[0]!;
  clickHousing(review);
  expect(accept).not.toHaveBeenCalled();
  expect(review.keep()).toBe('kept');
  expect(accept).toHaveBeenCalledWith(before.document, expect.objectContaining({ bounds: { x: 79, y: 49, w: 61, h: 51 } }), null, review.mend);
  expect(useEditorStore.getState().document).toBe(before.document);
  expect(useEditorStore.getState().history).toBe(before.history);
  service.dispose();
});

it('publishes through ordinary selection History and restores the exact document on Undo', async () => {
  const service = fixture(), before = useEditorStore.getState().document;
  await expect(service.select('subject', 'replace')).resolves.toEqual({ status: 'applied' });
  expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  // Well inside the band: its first pixel lies on the edge, which is softened.
  expect(useEditorStore.getState().document?.selection?.data[20_000]).toBe(1);
  useEditorStore.getState().undo();
  expect(useEditorStore.getState().document).toBe(before);
  service.dispose();
});

it('never reports successful publication when the document disappears during the write', async () => {
  const service = fixture();
  useEditorStore.setState({ setSelectionDirect: () => useEditorStore.getState().setDocument(null) });
  await expect(service.select('subject', 'replace')).resolves.toMatchObject({ status: 'no-op' });
  expect(useEditorStore.getState().document).toBeNull();
  service.dispose();
});

it('prepares only a working mask during idle, leaving synchronous full-size shader compilation for invocation', async () => {
  useEditorStore.getState().newDocument(2001, 1500, 'white');
  useEditorStore.getState().clearHistory();
  const before = useEditorStore.getState().document;
  const warmSubjectCutoutGpuRefiner = vi.fn();
  const renderer = {
    getSourceRevision: () => 1,
    resources: { getTexture: () => true, getMaskGeneration: () => 0 },
    captureCompositeSample: () => ({ width: 300, height: 200, data: new Uint8Array(240_000).fill(255) }),
    warmSubjectCutoutGpuRefiner,
  } as unknown as Compositor;
  const service = createCanvasSubjectSelection(() => renderer, () => false, vi.fn(), vi.fn());
  await service.warmPhoto(new AbortController().signal);
  expect(warmSubjectCutoutGpuRefiner).not.toHaveBeenCalled();
  expect(useEditorStore.getState().document).toBe(before);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  service.dispose();
});

it('completes idle photo warming once without marking the canvas dirty or self-cancelling on the watch frame', async () => {
  vi.useFakeTimers();
  let nextIdle = 0;
  const idleCallbacks = new Map<number, IdleRequestCallback>();
  const rafCallbacks: FrameRequestCallback[] = [];
  vi.stubGlobal('requestIdleCallback', vi.fn((cb: IdleRequestCallback) => { idleCallbacks.set(++nextIdle, cb); return nextIdle; }));
  vi.stubGlobal('cancelIdleCallback', vi.fn((id: number) => idleCallbacks.delete(id)));
  vi.stubGlobal('requestAnimationFrame', vi.fn((cb: FrameRequestCallback) => { rafCallbacks.push(cb); return rafCallbacks.length; }));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  Object.defineProperty(navigator, 'deviceMemory', { value: 8, configurable: true });

  useEditorStore.getState().newDocument(2400, 1600, 'white');
  useEditorStore.getState().clearHistory();
  let dirty = false;
  const captureCompositeSampleAsync = vi.fn(async () => ({ width: 300, height: 200, data: new Uint8Array(240_000).fill(255) }));
  const renderer = {
    getSourceRevision: () => 1,
    resources: { getTexture: () => true, getMaskGeneration: () => 0 },
    captureCompositeSample: () => ({ width: 300, height: 200, data: new Uint8Array(240_000).fill(255) }),
    captureCompositeSampleAsync,
    warmSubjectCutoutGpuRefiner: vi.fn(),
  } as unknown as Compositor;

  const controller = createCanvasSubjectSelectionController(() => renderer, () => ({
    editIsActive: () => false,
    canWarm: () => !dirty,
    notify: vi.fn(),
    markDirty: () => { dirty = true; },
  }));

  try {
    const runIdlePass = async () => {
      await vi.advanceTimersByTimeAsync(600);
      const pending = [...idleCallbacks.values()];
      idleCallbacks.clear();
      for (const cb of pending) cb({ didTimeout: false, timeRemaining: () => 30 });
      await Promise.resolve();
      await Promise.resolve();
      const frames = rafCallbacks.splice(0, rafCallbacks.length);
      for (const frame of frames) frame(16);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    };

    // Pass 1 warms the model; pass 2 warms the photo; pass 3 must do zero additional captures.
    await runIdlePass();
    await runIdlePass();
    await runIdlePass();
    await runIdlePass();

    expect(dirty).toBe(false);
    expect(captureCompositeSampleAsync).toHaveBeenCalledTimes(1);
  } finally {
    controller.dispose();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it('warms a small photo once through the async full-size read without a synchronous capture or marking the canvas dirty', async () => {
  vi.useFakeTimers();
  let nextIdle = 0;
  const idleCallbacks = new Map<number, IdleRequestCallback>();
  const rafCallbacks: FrameRequestCallback[] = [];
  vi.stubGlobal('requestIdleCallback', vi.fn((cb: IdleRequestCallback) => { idleCallbacks.set(++nextIdle, cb); return nextIdle; }));
  vi.stubGlobal('cancelIdleCallback', vi.fn((id: number) => idleCallbacks.delete(id)));
  vi.stubGlobal('requestAnimationFrame', vi.fn((cb: FrameRequestCallback) => { rafCallbacks.push(cb); return rafCallbacks.length; }));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  Object.defineProperty(navigator, 'deviceMemory', { value: 8, configurable: true });

  useEditorStore.getState().newDocument(300, 200, 'white');
  useEditorStore.getState().clearHistory();
  let dirty = false;
  const captureCompositeSample = vi.fn(() => ({ width: 300, height: 200, data: new Uint8Array(240_000).fill(255) }));
  const captureCompositeSampleAsync = vi.fn(async (_document: unknown, maxEdge: number) => (
    { width: Math.min(300, maxEdge), height: Math.min(200, maxEdge), data: new Uint8Array(240_000).fill(255) }));
  const renderer = {
    getSourceRevision: () => 1,
    resources: { getTexture: () => true, getMaskGeneration: () => 0 },
    captureCompositeSample,
    captureCompositeSampleAsync,
    warmSubjectCutoutGpuRefiner: vi.fn(),
  } as unknown as Compositor;

  const controller = createCanvasSubjectSelectionController(() => renderer, () => ({
    editIsActive: () => false,
    canWarm: () => !dirty,
    notify: vi.fn(),
    markDirty: () => { dirty = true; },
  }));

  try {
    const runIdlePass = async () => {
      await vi.advanceTimersByTimeAsync(600);
      const pending = [...idleCallbacks.values()];
      idleCallbacks.clear();
      for (const cb of pending) cb({ didTimeout: false, timeRemaining: () => 30 });
      await Promise.resolve();
      await Promise.resolve();
      const frames = rafCallbacks.splice(0, rafCallbacks.length);
      for (const frame of frames) frame(16);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    };

    await runIdlePass();
    await runIdlePass();
    await runIdlePass();
    await runIdlePass();

    expect(captureCompositeSample).not.toHaveBeenCalled();
    expect(captureCompositeSampleAsync).toHaveBeenCalledTimes(1);
    // Full source size: the small-photo cutout is prepared from exactly the pixels the sync read returned.
    expect(captureCompositeSampleAsync.mock.calls[0]![1]).toBe(300);
    expect(dirty).toBe(false);
  } finally {
    controller.dispose();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it('forwards the AbortSignal to refineSubjectCutoutGpu and skips markDirty when cancelled during refinement', async () => {
  useEditorStore.getState().newDocument(2001, 1500, 'white');
  useEditorStore.getState().clearHistory();
  const before = useEditorStore.getState().document;
  const markDirty = vi.fn();
  let finishRefine!: (alpha: Uint8Array | null) => void;
  let receivedSignal = null as AbortSignal | null;
  const refineSubjectCutoutGpu = vi.fn(
    (_document: unknown, _seed: Uint8Array, _grid: { width: number; height: number }, signal?: AbortSignal) => {
      receivedSignal = signal ?? null;
      return new Promise<Uint8Array | null>((resolve) => {
        finishRefine = resolve;
      });
    },
  );
  const renderer = {
    getSourceRevision: () => 1,
    resources: { getTexture: () => true, getMaskGeneration: () => 0 },
    captureCompositeSample: () => ({ width: 300, height: 200, data: new Uint8Array(240_000).fill(255) }),
    warmSubjectCutoutGpuRefiner: vi.fn(),
    refineSubjectCutoutGpu,
  } as unknown as Compositor;

  const service = createCanvasSubjectSelection(() => renderer, () => false, vi.fn(), markDirty);
  const controller = new AbortController();
  const pending = service.select('subject', 'replace', controller.signal);

  await vi.waitFor(() => expect(refineSubjectCutoutGpu).toHaveBeenCalledTimes(1));
  expect(receivedSignal).toBeInstanceOf(AbortSignal);
  expect(receivedSignal?.aborted).toBe(false);

  const dirtyBeforeRefine = markDirty.mock.calls.length;
  controller.abort();
  expect(receivedSignal?.aborted).toBe(true);

  finishRefine(new Uint8Array(2001 * 1500).fill(255));
  await expect(pending).resolves.toEqual({ status: 'no-op', reason: SUBJECT_SELECTION_COPY.cancelled });
  expect(markDirty).toHaveBeenCalledTimes(dirtyBeforeRefine);
  expect(useEditorStore.getState().document).toBe(before);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  service.dispose();
});

it('reads a placed photo alone, at its own size, and selects where it lies; a plain layer still reads the picture', async () => {
  const document = createDocument({ name: 'room', width: 600, height: 400, layers: [
    createRasterLayer({ id: 'room', name: 'room', width: 600, height: 400 }),
    { ...createRasterLayer({ id: 'placed', name: 'placed', width: 300, height: 200 }), offset: { x: 200, y: 100 } },
  ] });
  const read: number[][] = [];
  let photo = true;
  const renderer = {
    getSourceRevision: () => photo ? 1 : 2,
    resources: { getTexture: () => true, getMaskGeneration: () => 0 },
    readLayerSampleSrgb: () => ({ pixels: { data: Uint8Array.from({ length: 64 }, (_, i) => i % 4 === 3 ? 255 : photo ? i * 3 : 9) } }),
    captureCompositeSample: ({ height, layers, width }: { height: number; layers: unknown[]; width: number }) => { read.push([width, height, layers.length]); return { width, height, data: new Uint8Array(width * height * 4).fill(255) }; },
  } as unknown as Compositor;
  const service = createCanvasSubjectSelection(() => renderer, () => false, vi.fn(), vi.fn());
  useEditorStore.getState().setDocument({ ...document, activeLayerId: 'placed' });
  await service.select('subject', 'replace');
  expect(new Set(read.map(String))).toEqual(new Set(['300,200,1']));
  // The finder's answer is rows 33 to 99 of the photo's own 200.
  const { bounds } = useEditorStore.getState().document!.selection!;
  expect([bounds!.x, bounds!.w]).toEqual([200, 300]);
  expect(Math.abs(bounds!.y - 133)).toBeLessThan(4);

  photo = false; read.length = 0;
  useEditorStore.getState().setDocument({ ...document, id: 'again', activeLayerId: 'placed' });
  await service.select('subject', 'replace').catch(() => undefined);
  expect(new Set(read.map(String))).toEqual(new Set(['600,400,2']));
});
