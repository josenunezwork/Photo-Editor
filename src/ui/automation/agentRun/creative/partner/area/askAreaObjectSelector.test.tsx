// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { preloadAskMarkMenu } from '@/ui/automation/agentRun/creative/partner/area/AskAreaComposerBar';

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
beforeAll(() => Promise.all([preloadAskMarkMenu()]));

// The quick pick (today's pick) and the on-device selector's lazy module are both stand-ins: this file covers only
// which one answers a mark, and what the composer shows meanwhile.
const runPointObjectWorker = vi.fn();
// The quick pick's head start: the photo's matte (prepare) or, without readable pixels, the model alone (warm).
const preparePointObjectWorker = vi.fn((_photo: { sampleKey: string; documentId: string }, _read: () => unknown) => true);
const warmPointObjectWorker = vi.fn(async () => undefined);
vi.mock('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient', () => ({
  runPointObjectWorker, preparePointObjectWorker, warmPointObjectWorker,
}));
const selectAskObject = vi.fn();
const refineAskObject = vi.fn(async (_options: { mask: Float32Array; signal: AbortSignal }) => null as Float32Array | null);
const warmAskObjectSelector = vi.fn(async () => false);
const declineAskObjectSelector = vi.fn();
vi.mock('@/ui/canvas/segmentation-lazy/askObjectSelector', () => ({
  selectAskObject, refineAskObject, warmAskObjectSelector, declineAskObjectSelector, askObjectSelectorDeclined: () => false,
}));
// The prefetch's model download (prepare); by default this browser cannot run the selector, as on a CPU-only machine.
const prepare = vi.fn(async (_options: { signal: AbortSignal; onProgress: (p: { loaded: number; total: number }) => void }) =>
  ({ ok: false as boolean, reason: 'cpu-only' }));
vi.mock('@/ui/canvas/segmentation-lazy/promptSegmentationClient', () => ({ promptSegmentationClient: () => ({ prepare }) }));

const { pickObjectAtPoint, resetAskAreaSelectorPrefetchForTests } = await import('./askAreaSegmentation');
const { readAskAreaSelectorDownload } = await import('./askAreaSelectorDownload');
const { resolveAskAreaBrushObject } = await import('./askAreaBrushObject');
const { AskAreaCanvasOverlay } = await import('./AskAreaCanvasOverlay');
const { AskAreaComposerBar, AskAreaComposerTools } = await import('./AskAreaComposerBar');
const { ASK_AREA_COPY } = await import('./askAreaCopy');
const { askAreaRefinementRunning, settleAskAreaRefinement } = await import('./askAreaMarkRefinement');
const { isAskAreaPointPick } = await import('./askAreaHideCover');
const { askAreaMarkRoot, clearAskMarkedArea, getAskAreaRawState, resetAskAreaState, resetMarkedAskAreaMemory, setAskAreaToolMode, setAskMarkedArea } = await import('./askAreaState');

// Large enough that the 22 px Brush ring (at zoom 1) is a stroke, not the whole photo.
const W = 200, H = 150;
const quickMask = new Float32Array(W * H).fill(0.25);
const sample = () => ({ width: W, height: H, data: new Uint8Array(W * H * 4) });
const pick = (extra: Partial<Parameters<typeof pickObjectAtPoint>[0]> = {}) => pickObjectAtPoint({
  sample, sampleKey: 'photo:1:1024', docWidth: W, docHeight: H, docX: 20, docY: 15, documentId: 'photo',
  signal: new AbortController().signal, selector: { mode: 'click', points: [{ x: 20, y: 15 }] }, ...extra,
});
/** The object the selector finds: a box covering x 50..150, y 25..125. */
function objectMask(): Float32Array {
  const mask = new Float32Array(W * H);
  for (let y = 25; y < 125; y++) mask.fill(1, y * W + 50, y * W + 150);
  return mask;
}

/** jsdom has no PointerEvent; the overlay reads pointerId with a default, as the existing Ask tests rely on. */
const pointer = (target: Element, type: string, x: number, y: number) =>
  fireEvent(target, new MouseEvent(type, { button: 0, clientX: x, clientY: y, bubbles: true }));

beforeEach(() => {
  act(() => useEditorStore.setState({ viewport: { ...useEditorStore.getState().viewport, zoom: 1, panX: 0, panY: 0 } }));
  vi.stubGlobal('Worker', class {});
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { gpu: {} }));
  runPointObjectWorker.mockResolvedValue({ mask: quickMask, fellBack: false });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  runPointObjectWorker.mockReset();
  preparePointObjectWorker.mockClear();
  warmPointObjectWorker.mockClear();
  selectAskObject.mockReset();
  refineAskObject.mockReset().mockResolvedValue(null);
  warmAskObjectSelector.mockClear();
  declineAskObjectSelector.mockClear();
  prepare.mockClear();
  resetAskAreaSelectorPrefetchForTests();
  resetAskAreaState();
  act(() => useEditorStore.getState().setDocument(null));
});

describe('Ask Point and Brush marks on the on-device object selector', () => {
  it('uses the selector’s mask for a Point click and never runs the quick pick', async () => {
    const object = objectMask();
    selectAskObject.mockResolvedValue({ ok: true, mask: object });
    await expect(pick()).resolves.toBe(object);
    expect(runPointObjectWorker).not.toHaveBeenCalled();
    expect(selectAskObject).toHaveBeenCalledWith(expect.objectContaining({
      sampleKey: 'photo:1:1024', mode: 'click', points: [{ x: 20, y: 15 }], docWidth: W, docHeight: H,
    }));
  });

  it('falls back silently to the quick pick for every refusal, including a background click and white on white', async () => {
    // `no-object` is what the selector answers for a click on the backdrop and for a white object on a white
    // backdrop whose only candidate is the frame (sam2MaskSelection.ts refuses it rather than picking the wall).
    for (const reason of ['no-object', 'cpu-only', 'offline', 'download-failed', 'cancelled', 'invalid-output', 'failed', 'not-encoded']) {
      selectAskObject.mockResolvedValueOnce({ ok: false, reason });
      await expect(pick()).resolves.toBe(quickMask);
    }
    selectAskObject.mockRejectedValueOnce(new Error('chunk failed to load'));
    await expect(pick()).resolves.toBe(quickMask);
    expect(runPointObjectWorker).toHaveBeenCalledTimes(9);
  });

  it('keeps subject confirmations that exclude people, supplied cutouts and browsers without WebGPU on the quick pick', async () => {
    selectAskObject.mockResolvedValue({ ok: true, mask: objectMask() });
    await expect(pick({ excludePeople: true })).resolves.toBe(quickMask);
    await expect(pickObjectAtPoint({ sample, sampleKey: 'k', docWidth: W, docHeight: H, docX: 1, docY: 1, documentId: 'photo', signal: new AbortController().signal }))
      .resolves.toBe(quickMask);
    vi.stubGlobal('navigator', {});
    await expect(pick()).resolves.toBe(quickMask);
    expect(selectAskObject).not.toHaveBeenCalled();
  });

  it('shows the first-use download with a Cancel that falls straight back to the quick pick', async () => {
    const local = new AbortController();
    selectAskObject.mockImplementation(async ({ onProgress }: { onProgress: (p: { loaded: number; total: number }, cancel: () => void) => void }) => {
      const cancel = () => local.abort();
      onProgress({ loaded: 0, total: 97_250_272 }, cancel);
      onProgress({ loaded: 40_000_000, total: 97_250_272 }, cancel);
      await new Promise(resolve => local.signal.addEventListener('abort', resolve, { once: true }));
      return { ok: false, reason: 'cancelled' };
    });
    act(() => useEditorStore.getState().setDocument(createBlankDocument(W, H, 'Photo')));
    act(() => setAskAreaToolMode('point'));
    render(<AskAreaComposerBar />);
    const pending = pick();
    await waitFor(() => expect(screen.getByText(ASK_AREA_COPY.selectorDownload(41))).toBeTruthy());
    expect(document.querySelector('[data-ask-area-selector-progress]')?.getAttribute('aria-valuenow')).toBe('40000000');
    fireEvent.click(document.querySelector('[data-ask-area-selector-cancel]')!);
    await expect(pending).resolves.toBe(quickMask);
    expect(local.signal.aborted).toBe(true);
    expect(readAskAreaSelectorDownload()).toBeNull();
    await waitFor(() => expect(document.querySelector('[data-ask-area-selector-progress]')).toBeNull());
  });

  it('shows nothing for a model that is already on this device', async () => {
    selectAskObject.mockImplementation(async ({ onProgress }: { onProgress: (p: { loaded: number; total: number }, cancel: () => void) => void }) => {
      onProgress({ loaded: 97_250_272, total: 97_250_272 }, () => undefined);
      expect(readAskAreaSelectorDownload()).toBeNull();
      return { ok: true, mask: objectMask() };
    });
    await pick();
    expect(selectAskObject).toHaveBeenCalledOnce();
  });

  it('a newer click aborts the older one quietly', async () => {
    const abort = new AbortController();
    selectAskObject.mockImplementation(async ({ signal }: { signal: AbortSignal }) => {
      abort.abort();
      return signal.aborted ? { ok: false, reason: 'cancelled' } : { ok: true, mask: objectMask() };
    });
    await expect(pick({ signal: abort.signal })).resolves.toBeNull();
    expect(runPointObjectWorker).not.toHaveBeenCalled();
  });

  it('runs the quick pick beside the selector until the selector has answered once, then skips it', async () => {
    const object = objectMask();
    selectAskObject.mockResolvedValue({ ok: true, mask: object });
    const onQuickPick = vi.fn();
    await expect(pick({ onQuickPick })).resolves.toBe(object);
    expect(runPointObjectWorker).toHaveBeenCalledOnce();
    await expect(pick({ onQuickPick })).resolves.toBe(object);
    expect(runPointObjectWorker).toHaveBeenCalledOnce();
  });

  it('hovering Brush or arming Point starts the open revision’s quick-pick matte; a photo merely shown starts nothing', async () => {
    // The composer's tools read the real navigator (their shortcut labels); the quick pick needs no WebGPU.
    vi.unstubAllGlobals();
    vi.stubGlobal('Worker', class {});
    act(() => useEditorStore.getState().setDocument(createBlankDocument(W, H, 'Photo')));
    const open = useEditorStore.getState().document!;
    const expected = { sampleKey: `${open.id}:${open.revision}:1024`, documentId: open.id };
    render(<><AskAreaComposerTools /><AskAreaCanvasOverlay active sampleMergedPixels={sample} /></>);
    // Give a stray warm-up time to reach the lazy client before asserting there was none.
    await act(async () => { await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient'); await Promise.resolve(); });
    expect(preparePointObjectWorker).not.toHaveBeenCalled();
    expect(warmPointObjectWorker).not.toHaveBeenCalled();

    // Brush is the composer's one area tool now; Point is armed by its chord, not a button.
    fireEvent.pointerEnter(document.querySelector('[data-ask-area-tool="brush"]')!);
    await waitFor(() => expect(preparePointObjectWorker).toHaveBeenCalledOnce());
    const [hovered, read] = preparePointObjectWorker.mock.calls[0]!;
    expect(hovered).toMatchObject(expected);
    expect(read()).toMatchObject({ width: W, height: H });

    preparePointObjectWorker.mockClear();
    act(() => setAskAreaToolMode('point'));
    await waitFor(() => expect(preparePointObjectWorker).toHaveBeenCalledOnce());
    expect(preparePointObjectWorker.mock.calls[0]![0]).toMatchObject(expected);
    expect(warmPointObjectWorker).not.toHaveBeenCalled();
  });

  it('entering Point or Brush prefetches and warms; a click on the photo marks the selector’s object, not the quick pick beside it', async () => {
    const object = objectMask();
    selectAskObject.mockResolvedValue({ ok: true, mask: object });
    act(() => useEditorStore.getState().setDocument(createBlankDocument(W, H, 'Photo')));
    const workspace = document.createElement('div');
    workspace.id = 'canvas-workspace';
    document.body.append(workspace);
    render(<AskAreaCanvasOverlay active sampleMergedPixels={sample} />);
    act(() => setAskAreaToolMode('point'));
    await waitFor(() => expect(warmAskObjectSelector).toHaveBeenCalledOnce());
    expect(selectAskObject).not.toHaveBeenCalled();
    const surface = document.querySelector('[data-ask-area-surface]')!;
    pointer(surface, 'pointerdown', 20, 15);
    await waitFor(() => expect(getAskAreaRawState().entry?.featheredMask).toBe(object));
    expect(prepare).toHaveBeenCalledOnce();
    expect(selectAskObject.mock.calls[0]![0]).toMatchObject({ mode: 'click', points: [{ x: 20, y: 15 }] });
    workspace.remove();
  });

  it('marks at once, then swaps in the better outline; a request sent meanwhile waits for it, and Clear drops it', async () => {
    const object = objectMask(), better = objectMask();
    better.fill(1, 125 * W + 50, 125 * W + 150);
    let finish = (_mask: Float32Array | null) => {};
    refineAskObject.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    selectAskObject.mockResolvedValue({ ok: true, mask: object });
    act(() => useEditorStore.getState().setDocument(createBlankDocument(W, H, 'Photo')));
    const workspace = document.createElement('div');
    workspace.id = 'canvas-workspace';
    document.body.append(workspace);
    render(<AskAreaCanvasOverlay active sampleMergedPixels={sample} />);
    act(() => setAskAreaToolMode('point'));
    await waitFor(() => expect(warmAskObjectSelector).toHaveBeenCalledOnce());
    const live = () => getAskAreaRawState().entry?.featheredMask ?? null;
    pointer(document.querySelector('[data-ask-area-surface]')!, 'pointerdown', 60, 60);
    await waitFor(() => expect(refineAskObject).toHaveBeenCalledOnce());
    const first = live()!;
    expect(first).toBe(object);
    expect(getAskAreaRawState().finding).toBe(false);
    let sent = false;
    const request = settleAskAreaRefinement().then(() => { sent = true; });
    await Promise.resolve();
    expect(sent).toBe(false);
    await act(async () => { finish(better); await request; });
    expect(live()![125 * W + 60]).toBe(1);
    expect(isAskAreaPointPick(live())).toBe(true);
    expect(askAreaMarkRoot(live())).toBe(first);
    expect(askAreaRefinementRunning()).toBe(false);

    selectAskObject.mockResolvedValue({ ok: true, mask: objectMask() });
    act(() => setAskAreaToolMode('point'));
    pointer(document.querySelector('[data-ask-area-surface]')!, 'pointerdown', 60, 60);
    await waitFor(() => expect(refineAskObject).toHaveBeenCalledTimes(2));
    act(() => clearAskMarkedArea());
    expect(refineAskObject.mock.calls[1]![0].signal.aborted).toBe(true);
    await act(async () => { finish(better); await settleAskAreaRefinement(); });
    expect(live()).toBeNull();
    workspace.remove();
  });

  it('a click during the prefetched download shows the quick pick dashed and the real download as an arc; Cancel marks the quick pick', async () => {
    prepare.mockImplementation(async ({ signal, onProgress }) => {
      onProgress({ loaded: 0, total: 100 });
      onProgress({ loaded: 37, total: 100 });
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
      return { ok: false, reason: 'cancelled' };
    });
    // The click's selection waits behind the download, as it does in the worker's queue.
    selectAskObject.mockImplementation(async ({ signal }: { signal: AbortSignal }) => {
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
      return { ok: false, reason: 'cancelled' };
    });
    act(() => useEditorStore.getState().setDocument(createBlankDocument(W, H, 'Photo')));
    const workspace = document.createElement('div');
    workspace.id = 'canvas-workspace';
    document.body.append(workspace);
    render(<><AskAreaComposerBar /><AskAreaCanvasOverlay active sampleMergedPixels={sample} /></>);
    act(() => setAskAreaToolMode('point'));
    await waitFor(() => expect(prepare).toHaveBeenCalledOnce());
    pointer(document.querySelector('[data-ask-area-surface]')!, 'pointerdown', 20, 15);
    await waitFor(() => expect(workspace.querySelector('[data-ask-area-quick]')).not.toBeNull());
    expect(workspace.querySelector('[data-ask-area-download-arc]')?.getAttribute('data-ask-area-download-arc')).toBe('37');
    expect(document.querySelector('[data-ask-area-hint]')?.textContent).toBe(ASK_AREA_COPY.selectorDownload(37));
    fireEvent.click(document.querySelector('[data-ask-area-selector-cancel]')!);
    await waitFor(() => expect(getAskAreaRawState().entry?.featheredMask).toBe(quickMask));
    expect(declineAskObjectSelector).toHaveBeenCalledOnce();
    expect(workspace.querySelector('[data-ask-area-quick]')).toBeNull();
    expect(workspace.querySelector('[data-ask-area-download-arc]')).toBeNull();
    expect(prepare).toHaveBeenCalledOnce();
    workspace.remove();
  });

  it('Enter in Point asks the selector about the keyboard box’s centre, and marks the box when nothing is found there', async () => {
    act(() => useEditorStore.getState().setDocument(createBlankDocument(W, H, 'Photo')));
    const workspace = document.createElement('div');
    workspace.id = 'canvas-workspace';
    document.body.append(workspace);
    render(<><AskAreaComposerBar /><AskAreaCanvasOverlay active sampleMergedPixels={sample} /></>);
    const enterBox = async () => {
      act(() => setAskAreaToolMode('point'));
      // Let the prefetch's first import settle (two first imports of one mocked module at once can miss the mock).
      await waitFor(() => expect(prepare).toHaveBeenCalled());
      const surface = document.querySelector<HTMLElement>('[data-ask-area-surface]')!;
      act(() => surface.focus());
      expect(document.querySelector('[data-ask-area-hint]')?.textContent).toBe(ASK_AREA_COPY.keyboardPoint);
      fireEvent.keyDown(surface, { key: 'ArrowRight' }); // the centred third: 67,50 67×50
      fireEvent.keyDown(surface, { key: 'Enter' });
    };
    const object = objectMask();
    selectAskObject.mockResolvedValueOnce({ ok: true, mask: object });
    await enterBox();
    await waitFor(() => expect(getAskAreaRawState().entry?.featheredMask).toBe(object));
    expect(selectAskObject.mock.calls.at(-1)![0]).toMatchObject({ mode: 'click', points: [{ x: 100.5, y: 75 }] });

    act(() => resetAskAreaState());
    selectAskObject.mockResolvedValueOnce({ ok: false, reason: 'no-object' });
    runPointObjectWorker.mockResolvedValue({ mask: null, fellBack: false });
    await enterBox();
    await waitFor(() => expect(getAskAreaRawState().entry).not.toBeNull());
    const box = getAskAreaRawState().entry!.featheredMask;
    expect(box[75 * W + 100]).toBe(1);
    expect(box[10 * W + 10]).toBe(0);
    workspace.remove();
  });

  it('has no first-use sentence in the bar before the first mark', () => {
    resetMarkedAskAreaMemory();
    const doc = createBlankDocument(W, H, 'Photo');
    act(() => useEditorStore.getState().setDocument(doc));
    render(<AskAreaComposerBar />);
    expect(document.querySelector('[data-ask-area-hint]')).toBeNull();
    act(() => setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: W, height: H }, objectMask()));
    expect(screen.getByRole('button', { name: ASK_AREA_COPY.removeArea }).getAttribute('aria-label')).toBe('Clear area');
    expect(document.querySelector('[data-ask-area-hint]')).toBeNull();
    resetMarkedAskAreaMemory();
  });

  it('resolves a Brush stroke with its sampled path, and keeps the stroke when a point ran off the object', async () => {
    act(() => useEditorStore.getState().setDocument(createBlankDocument(W, H, 'Photo')));
    const workspace = document.createElement('div');
    workspace.id = 'canvas-workspace';
    document.body.append(workspace);
    render(<AskAreaCanvasOverlay active sampleMergedPixels={sample} />);
    act(() => setAskAreaToolMode('brush'));
    await waitFor(() => expect(prepare).toHaveBeenCalled());
    const brush = (points: { x: number; y: number }[]) => {
      act(() => setAskAreaToolMode('brush'));
      const surface = document.querySelector('[data-ask-area-surface]')!;
      pointer(surface, 'pointerdown', points[0]!.x, points[0]!.y);
      for (const p of points.slice(1)) pointer(surface, 'pointermove', p.x, p.y);
      pointer(surface, 'pointerup', points.at(-1)!.x, points.at(-1)!.y);
      return getAskAreaRawState().entry!.featheredMask;
    };

    // A stroke along the object whose last point overruns onto the backdrop: the selector drops that point (rule E)
    // and answers with the object, which holds most of the stroke, so the object is the area.
    const object = objectMask();
    selectAskObject.mockResolvedValueOnce({ ok: true, mask: object });
    const along = brush([{ x: 70, y: 75 }, { x: 100, y: 75 }, { x: 130, y: 75 }, { x: 165, y: 75 }]);
    await expect(resolveAskAreaBrushObject(along, new AbortController().signal)).resolves.toBe(object);
    const call = selectAskObject.mock.calls.at(-1)![0];
    expect(call.mode).toBe('stroke');
    expect(call.points.length).toBeGreaterThanOrEqual(3);

    // A stroke across two objects: the selector answers with one small object that holds little of the stroke, so
    // the gate (askAreaBrushObject.ts) keeps the stroke exactly as brushed.
    const small = new Float32Array(W * H);
    for (let y = 65; y < 85; y++) small.fill(1, y * W + 10, y * W + 40);
    selectAskObject.mockResolvedValueOnce({ ok: true, mask: small });
    act(() => resetAskAreaState());
    const across = brush([{ x: 20, y: 75 }, { x: 70, y: 75 }, { x: 120, y: 75 }, { x: 180, y: 75 }]);
    await expect(resolveAskAreaBrushObject(across, new AbortController().signal)).resolves.toBeNull();
    expect(runPointObjectWorker).not.toHaveBeenCalled();

    // A thin lamp arm: the stroke follows it, but most of the 22 px ring is wall. The model's lamp holds the stroke's
    // centre line, so it is the area; the same mask from the quick pick still keeps the stroke (main's rule).
    const arm = new Float32Array(W * H);
    for (let y = 20; y < 140; y++) arm.fill(1, y * W + 97, y * W + 103);
    const armStroke = [{ x: 100, y: 30 }, { x: 100, y: 70 }, { x: 100, y: 110 }, { x: 100, y: 130 }];
    selectAskObject.mockResolvedValueOnce({ ok: true, mask: arm });
    act(() => resetAskAreaState());
    await expect(resolveAskAreaBrushObject(brush(armStroke), new AbortController().signal)).resolves.toBe(arm);
    selectAskObject.mockResolvedValueOnce({ ok: false, reason: 'cpu-only' });
    runPointObjectWorker.mockResolvedValueOnce({ mask: Float32Array.from(arm), fellBack: false });
    act(() => resetAskAreaState());
    await expect(resolveAskAreaBrushObject(brush(armStroke), new AbortController().signal)).resolves.toBeNull();

    // A mug scribble whose tail runs well onto the table (about a third of its length): the model's mug holds most of
    // the centre line, so the mug is the area, not the stroke.
    const mug = objectMask();
    selectAskObject.mockResolvedValueOnce({ ok: true, mask: mug });
    act(() => resetAskAreaState());
    const tail = brush([{ x: 60, y: 40 }, { x: 100, y: 80 }, { x: 140, y: 110 }, { x: 190, y: 140 }]);
    await expect(resolveAskAreaBrushObject(tail, new AbortController().signal)).resolves.toBe(mug);
    workspace.remove();
  });
});
