// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { hasPreparedLook } from '@/lib/selection/preparedSubjectLook';
import { subjectPhotoContentKey } from '@/lib/selection/subjectPhotoKey';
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

it('prepares each state of a photo once in a quiet moment, unseen, and the press then reads nothing more of it', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  Object.defineProperty(navigator, 'deviceMemory', { value: 8, configurable: true });
  useEditorStore.getState().newDocument(300, 200, 'white');
  useEditorStore.getState().clearHistory();
  const before = useEditorStore.getState().document, markDirty = vi.fn(), notify = vi.fn();
  const captureCompositeSampleAsync = vi.fn(async () => ({ width: 300, height: 200, data: new Uint8Array(240_000).fill(255) }));
  const renderer = {
    getSourceRevision: () => 1,
    resources: { getTexture: () => true, getMaskGeneration: () => 0 },
    captureCompositeSample: () => ({ width: 300, height: 200, data: new Uint8Array(240_000).fill(255) }),
    captureCompositeSampleAsync,
    captureCompositeReadbackWitness: () => null,
    warmSubjectCutoutGpuRefiner: vi.fn(),
  } as unknown as Compositor;
  const controller = createCanvasSubjectSelectionController(() => renderer, () => ({ editIsActive: () => false, canWarm: () => true, notify, markDirty }));
  try {
    await vi.advanceTimersByTimeAsync(1000);
    window.dispatchEvent(new Event('pointerdown')); window.dispatchEvent(new Event('pointerup'));
    await vi.advanceTimersByTimeAsync(1200);
    expect(captureCompositeSampleAsync).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    await vi.waitFor(async () => { await vi.advanceTimersByTimeAsync(250); expect(hasPreparedLook(renderer, subjectPhotoContentKey(before!, renderer))).toBe(true); }, { timeout: 20_000 });
    await vi.advanceTimersByTimeAsync(5000);
    const reads = captureCompositeSampleAsync.mock.calls.length;
    expect(markDirty).not.toHaveBeenCalled(); expect(notify).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    await expect(controller.select('subject', 'replace', new AbortController().signal)).resolves.toEqual({ status: 'applied' });
    await vi.advanceTimersByTimeAsync(5000);
    expect(captureCompositeSampleAsync).toHaveBeenCalledTimes(reads);
  } finally {
    controller.dispose();
    vi.useRealTimers();
  }
});

it('waits for a photo whose pixels are still on their way back from the store, and prepares it once they are here', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  Object.defineProperty(navigator, 'deviceMemory', { value: 8, configurable: true });
  useEditorStore.getState().newDocument(300, 200, 'white');
  const front = useEditorStore.getState().document!;
  let isPaged = true;
  const renderer = {
    getSourceRevision: () => 1,
    resources: {
      getTexture: () => { if (isPaged) throw new Error('Load the local photo page before reading its pixels.'); return true; },
      getMaskGeneration: () => 0, isLayerResourcePaged: () => isPaged,
    },
    captureCompositeSample: () => ({ width: 300, height: 200, data: new Uint8Array(240_000).fill(255) }),
    captureCompositeSampleAsync: async () => ({ width: 300, height: 200, data: new Uint8Array(240_000).fill(255) }),
    captureCompositeReadbackWitness: () => null,
    warmSubjectCutoutGpuRefiner: vi.fn(),
  } as unknown as Compositor;
  const controller = createCanvasSubjectSelectionController(() => renderer, () => ({ editIsActive: () => false, canWarm: () => true, notify: vi.fn(), markDirty: vi.fn() }));
  try {
    await vi.advanceTimersByTimeAsync(5000);
    await expect(controller.select('subject', 'replace', new AbortController().signal)).resolves.toMatchObject({ status: 'no-op' });
    expect(useEditorStore.getState().document).toBe(front);
    isPaged = false;
    await vi.waitFor(async () => { await vi.advanceTimersByTimeAsync(250); expect(hasPreparedLook(renderer, subjectPhotoContentKey(front, renderer))).toBe(true); }, { timeout: 20_000 });
  } finally {
    controller.dispose();
    vi.useRealTimers();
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

  await vi.waitFor(() => expect(refineSubjectCutoutGpu).toHaveBeenCalledTimes(1), { timeout: 20_000 });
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
