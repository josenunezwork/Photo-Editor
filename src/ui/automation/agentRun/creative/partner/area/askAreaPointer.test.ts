// @vitest-environment jsdom
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';

const runPointObjectWorker = vi.fn();
const preparePointObjectWorker = vi.fn((_photo: { sampleKey: string; documentId: string }, _read: () => unknown) => true);
const warmPointObjectWorker = vi.fn(async () => undefined);
vi.mock('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient', () => ({
  runPointObjectWorker, preparePointObjectWorker, warmPointObjectWorker,
}));
const selectAskObject = vi.fn();
const warmAskObjectSelector = vi.fn(async () => false);
const declineAskObjectSelector = vi.fn();
vi.mock('@/ui/canvas/segmentation-lazy/askObjectSelector', () => ({
  selectAskObject, warmAskObjectSelector, declineAskObjectSelector, askObjectSelectorDeclined: () => false,
}));
const prepare = vi.fn(async (_options: { signal: AbortSignal; onProgress: (p: { loaded: number; total: number }) => void }) =>
  ({ ok: false as boolean, reason: 'cpu-only' }));
vi.mock('@/ui/canvas/segmentation-lazy/promptSegmentationClient', () => ({ promptSegmentationClient: () => ({ prepare }) }));

const {
  ASK_LIVE_CLICK_MAX_DRAG_PX,
  ASK_LIVE_HOVER_REST_MS,
  askPointedObjectOutlineV1,
  askRemovalSeedV1,
  beginAskLivePointerPress,
  combineAskAreaMasks,
  describeAskPointedRemovalV1,
  finishAskLivePointerPress,
  isAskPointableRemovalV1,
  moveAskLivePointerPress,
  readAskPointedRemovalV1,
  stripAskPointerNoteV1,
} = await import('./askAreaPointer');
const { noteAskAreaPointPick } = await import('./askAreaHideCover');
const { resetAskAreaSelectorPrefetchForTests } = await import('./askAreaSegmentation');
const {
  beginAskAreaPendingRequest,
  getAskAreaRawState,
  resetAskAreaState,
  resolveActiveAskArea,
  resolveAskAreaMode,
  toggleAskAreaLiveHoverOutlines,
} = await import('./askAreaState');
const { AskAreaCanvasOverlay } = await import('./AskAreaCanvasOverlay');
const { AskAreaComposerBar, AskAreaComposerTools } = await import('./AskAreaComposerBar');
const { AskAreaCursor } = await import('./AskAreaCursor');
const { ASK_AREA_LIVE_COPY } = await import('./askAreaLiveCopy');

const W = 300;
const H = 200;

function stroke(from: [number, number], to: [number, number], radius = 4): Float32Array {
  const mask = new Float32Array(W * H);
  const steps = Math.max(Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1]));
  for (let s = 0; s <= steps; s += 1) {
    const cx = from[0] + (to[0] - from[0]) * s / steps, cy = from[1] + (to[1] - from[1]) * s / steps;
    for (let y = Math.floor(cy - radius); y <= cy + radius; y += 1) {
      for (let x = Math.floor(cx - radius); x <= cx + radius; x += 1) {
        if (x >= 0 && y >= 0 && x < W && y < H && (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2) mask[y * W + x] = 1;
      }
    }
  }
  return mask;
}

const brushed = (mask: Float32Array) => ({ source: 'ask' as const, featheredMask: mask });

describe('a rough Ask mark beside a removal request', () => {
  it('points at the object instead of becoming the edit area', () => {
    // The take that failed on camera: a stroke across part of a coiled cable and “remove this”.
    const pointer = readAskPointedRemovalV1('remove this', brushed(stroke([60, 50], [240, 120])), W, H);
    expect(pointer).not.toBeNull();
    expect(pointer!.path.length).toBeGreaterThanOrEqual(3);
    expect(pointer!.path[0]!.x).toBeLessThan(pointer!.path.at(-1)!.x);
    expect(pointer!.path[0]!.y).toBeLessThan(pointer!.path.at(-1)!.y);
    for (const point of pointer!.path) {
      expect(point.x).toBeGreaterThanOrEqual(18);
      expect(point.x).toBeLessThanOrEqual(82);
    }
  });

  it('keeps the noun the person typed', () => {
    const mask = stroke([60, 50], [240, 120]);
    const pointer = readAskPointedRemovalV1('Remove this cable.', brushed(mask), W, H)!;
    const goal = describeAskPointedRemovalV1('Remove this cable.', pointer);
    expect(goal.startsWith('Remove this cable. (Where:')).toBe(true);
    expect(goal).toContain('remove the whole object with its shadow');
    expect(goal).toContain('Do not bound the edit to the mark');
  });

  it('describes a point once and does not stack notes on a retried request', () => {
    const pointer = { path: [{ x: 40, y: 60 }] };
    const once = describeAskPointedRemovalV1('remove it', pointer);
    expect(once).toContain('it is at 40% across 60% down');
    expect(describeAskPointedRemovalV1(once, pointer)).toBe(once);
    expect(stripAskPointerNoteV1(once)).toBe('remove it.');
    expect(isAskPointableRemovalV1(once)).toBe(true);
  });

  it('keeps a small round dab over one small thing as the area', () => {
    // A tight deliberate mark over a speck, with no thing named, still removes just what it covers.
    expect(readAskPointedRemovalV1('remove this', brushed(stroke([150, 100], [152, 101], 5)), W, H)).toBeNull();
    // A named thing is pointed at even with a small dab.
    expect(readAskPointedRemovalV1('remove this spoon', brushed(stroke([150, 100], [152, 101], 5)), W, H)).not.toBeNull();
  });

  it.each([
    'remove this area', 'remove the marked area', 'remove this part', 'remove the dust', 'remove this scratch',
    'remove this logo', 'erase the text here', 'remove these specks',
  ])('keeps the mark as the area for %j', words => {
    expect(readAskPointedRemovalV1(words, brushed(stroke([60, 50], [240, 120])), W, H)).toBeNull();
  });

  it.each([
    'make this red', 'remove this and brighten the photo', 'remove this, keep the shadow', 'blur this',
  ])('leaves other requests alone: %j', words => {
    expect(readAskPointedRemovalV1(words, brushed(stroke([60, 50], [240, 120])), W, H)).toBeNull();
  });

  it('leaves an editor selection and a missing mark as they were', () => {
    const mask = stroke([60, 50], [240, 120]);
    expect(readAskPointedRemovalV1('remove this', { source: 'selection', featheredMask: mask }, W, H)).toBeNull();
    expect(readAskPointedRemovalV1('remove this', { source: 'ask', featheredMask: null }, W, H)).toBeNull();
    expect(readAskPointedRemovalV1('remove this', brushed(new Float32Array(W * H)), W, H)).toBeNull();
    expect(readAskPointedRemovalV1('remove this', brushed(mask), W + 1, H)).toBeNull();
  });
});

describe('the device outline handed to the engine as the removal target', () => {
  it('keeps the outline and drops small stray pieces', () => {
    const cable = stroke([60, 50], [240, 120]);
    // A stray fragment the selector added on a neighbour (a buckle beside a cable): far under a tenth of the cable.
    const stray = stroke([20, 180], [22, 181], 3);
    const outline = cable.map((v, i) => Math.max(v, stray[i]!));
    const seed = askRemovalSeedV1(outline, W, H)!;
    expect(seed).toMatchObject({ width: W, height: H });
    expect(seed.alpha[Math.round(85) * W + 150]).toBe(255);
    expect(seed.alpha[180 * W + 21]).toBe(0);
    let kept = 0, inCable = 0;
    for (let i = 0; i < cable.length; i++) { if (seed.alpha[i]) kept++; if (cable[i]! >= 0.5) inCable++; }
    expect(kept).toBe(inCable);
  });

  it('keeps two large pieces of one object split by a crossing', () => {
    const a = stroke([30, 40], [120, 60]), b = stroke([160, 120], [260, 150]);
    const seed = askRemovalSeedV1(a.map((v, i) => Math.max(v, b[i]!)), W, H)!;
    expect(seed.alpha[50 * W + 75]).toBe(255);
    expect(seed.alpha[135 * W + 210]).toBe(255);
  });

  it('shrinks a large photo to at most 1024 px on its long edge', () => {
    const w = 4000, h = 3000;
    const mask = new Float32Array(w * h);
    for (let y = 1000; y < 2000; y++) mask.fill(1, y * w + 1500, y * w + 2500);
    const seed = askRemovalSeedV1(mask, w, h)!;
    expect(Math.max(seed.width, seed.height)).toBeLessThanOrEqual(1024);
    expect(seed.width / seed.height).toBeCloseTo(w / h, 1);
    expect(seed.alpha[Math.floor(seed.height / 2) * seed.width + Math.floor(seed.width / 2)]).toBe(255);
    expect(seed.alpha[0]).toBe(0);
  });

  it('gives nothing for an empty, mis-sized or near-whole-photo outline', () => {
    expect(askRemovalSeedV1(new Float32Array(W * H), W, H)).toBeNull();
    expect(askRemovalSeedV1(new Float32Array(W * H), W + 1, H)).toBeNull();
    expect(askRemovalSeedV1(new Float32Array(W * H).fill(1), W, H)).toBeNull();
  });

  it('takes a Point pick as the outline, and never a plain stroke', async () => {
    const signal = new AbortController().signal;
    const pick = noteAskAreaPointPick(stroke([60, 50], [240, 120]));
    expect(await askPointedObjectOutlineV1(pick, signal)).toBe(pick);
    // A stroke that the Brush selector never resolved (or a fallback disc) is the person's mark, not the object.
    expect(await askPointedObjectOutlineV1(stroke([60, 50], [240, 120]), signal)).toBeNull();
  });
});

describe('live-photo click-versus-drag and modifier combine', () => {
  const openMove = { askOpen: true, activeTool: 'move' } as const;
  const docBounds = { docWidth: 200, docHeight: 150 };

  it('Ask open + tool move: down+up within 4 px yields mark at that point', () => {
    expect(ASK_LIVE_CLICK_MAX_DRAG_PX).toBe(4);
    const press0 = beginAskLivePointerPress(openMove, { clientX: 60, clientY: 50, docX: 60, docY: 50, ...docBounds });
    expect(finishAskLivePointerPress(openMove, press0, { clientX: 60, clientY: 50 })).toEqual({
      kind: 'mark',
      point: { x: 60, y: 50 },
      combine: 'replace',
    });

    const press4 = beginAskLivePointerPress(openMove, { clientX: 60, clientY: 50, docX: 60, docY: 50, ...docBounds });
    const moved4 = moveAskLivePointerPress(press4, { clientX: 64, clientY: 50 });
    expect(finishAskLivePointerPress(openMove, moved4, { clientX: 64, clientY: 50 })).toEqual({
      kind: 'mark',
      point: { x: 60, y: 50 },
      combine: 'replace',
    });
  });

  it('Ask open + tool move: down, 5 px move, up yields null so Move keeps the drag', () => {
    const press = beginAskLivePointerPress(openMove, { clientX: 60, clientY: 50, docX: 60, docY: 50, ...docBounds });
    const moved5 = moveAskLivePointerPress(press, { clientX: 65, clientY: 50 });
    expect(finishAskLivePointerPress(openMove, moved5, { clientX: 65, clientY: 50 })).toBeNull();
    // Moving out 5 px and returning near the start is still a drag, not a click.
    expect(finishAskLivePointerPress(openMove, moved5, { clientX: 61, clientY: 50 })).toBeNull();
  });

  it('tool brush-paint or Ask closed yields null for every click', () => {
    for (const ctx of [{ askOpen: true, activeTool: 'brush-paint' }, { askOpen: false, activeTool: 'move' }]) {
      const press = beginAskLivePointerPress(ctx, { clientX: 60, clientY: 50, docX: 60, docY: 50, ...docBounds });
      expect(press).toBeNull();
      expect(finishAskLivePointerPress(ctx, press, { clientX: 60, clientY: 50 })).toBeNull();
    }
  });

  it('click on empty canvas outside the photo yields clear; Shift adds and Alt removes', () => {
    const outside = beginAskLivePointerPress(openMove, { clientX: 250, clientY: 50, docX: 250, docY: 50, ...docBounds });
    expect(finishAskLivePointerPress(openMove, outside, { clientX: 250, clientY: 50 })).toEqual({ kind: 'clear' });

    const shiftPress = beginAskLivePointerPress(openMove, { clientX: 60, clientY: 50, docX: 60, docY: 50, shiftKey: true, ...docBounds });
    expect(finishAskLivePointerPress(openMove, shiftPress, { clientX: 60, clientY: 50, shiftKey: true })).toEqual({
      kind: 'mark',
      point: { x: 60, y: 50 },
      combine: 'add',
    });

    const altPress = beginAskLivePointerPress(openMove, { clientX: 60, clientY: 50, docX: 60, docY: 50, altKey: true, ...docBounds });
    expect(finishAskLivePointerPress(openMove, altPress, { clientX: 60, clientY: 50, altKey: true })).toEqual({
      kind: 'mark',
      point: { x: 60, y: 50 },
      combine: 'remove',
    });
  });

  it('combines masks for Shift (add) and Alt (remove), returning null when removal empties the mark', () => {
    const boxA = new Float32Array(20);
    boxA.fill(1, 0, 6);
    const boxB = new Float32Array(20);
    boxB.fill(1, 10, 16);

    const added = combineAskAreaMasks(boxA, boxB, 'add')!;
    expect(added[2]).toBe(1);
    expect(added[12]).toBe(1);
    expect(added[8]).toBe(0);

    const removedB = combineAskAreaMasks(added, boxB, 'remove')!;
    expect(removedB[2]).toBe(1);
    expect(removedB[12]).toBe(0);

    expect(combineAskAreaMasks(boxA, boxA, 'remove')).toBeNull();
  });

  it('resolves live mode beside point/brush and toggles hover outlines', () => {
    resetAskAreaState();
    expect(resolveAskAreaMode('idle', { askOpen: true, activeTool: 'move' })).toBe('live');
    expect(resolveAskAreaMode('idle', { askOpen: true, activeTool: 'brush-paint' })).toBe('idle');
    expect(resolveAskAreaMode('idle', { askOpen: false, activeTool: 'move' })).toBe('idle');
    expect(resolveAskAreaMode('brush', { askOpen: true, activeTool: 'move' })).toBe('brush');
    expect(resolveAskAreaMode('point', { askOpen: true, activeTool: 'move' })).toBe('point');

    expect(getAskAreaRawState().liveHoverOutlines).toBe(true);
    toggleAskAreaLiveHoverOutlines();
    expect(getAskAreaRawState().liveHoverOutlines).toBe(false);
    toggleAskAreaLiveHoverOutlines();
    expect(getAskAreaRawState().liveHoverOutlines).toBe(true);
  });
});

describe('live-photo canvas overlay, composer bar, and cursor tag', () => {
  const DW = 200;
  const DH = 150;
  const sample = () => ({ width: DW, height: DH, data: new Uint8Array(DW * DH * 4) });
  let workspace: HTMLElement;

  const boxMask = (x0: number, x1: number, y0 = 20, y1 = 120): Float32Array => {
    const mask = new Float32Array(DW * DH);
    for (let y = y0; y < y1; y += 1) mask.fill(1, y * DW + x0, y * DW + x1);
    return mask;
  };

  const dispatchPointer = (target: Element, type: string, init: MouseEventInit = {}) =>
    fireEvent(target, new MouseEvent(type, { button: 0, bubbles: true, ...init }));

  beforeEach(() => {
    workspace = document.createElement('div');
    workspace.id = 'canvas-workspace';
    vi.spyOn(workspace, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300, toJSON: () => ({}),
    });
    document.body.append(workspace);
    resetAskAreaState();
    resetAskAreaSelectorPrefetchForTests();
    act(() => {
      useEditorStore.getState().setDocument(createBlankDocument(DW, DH, 'Product'));
      useEditorStore.setState({ activeTool: 'move', viewport: { zoom: 1, panX: 0, panY: 0 } });
    });
    vi.stubGlobal('Worker', class {});
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.stubGlobal('navigator', { gpu: {}, platform: 'MacIntel', userAgent: 'Mac' });
    runPointObjectWorker.mockResolvedValue({ mask: boxMask(20, 80), fellBack: false });
  });

  afterEach(() => {
    cleanup();
    workspace.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    runPointObjectWorker.mockReset();
    preparePointObjectWorker.mockClear();
    warmPointObjectWorker.mockClear();
    selectAskObject.mockReset();
    warmAskObjectSelector.mockClear();
    declineAskObjectSelector.mockClear();
    prepare.mockClear();
    resetAskAreaSelectorPrefetchForTests();
    resetAskAreaState();
    act(() => useEditorStore.getState().setDocument(null));
  });

  it('warms matte on first pointer entry (not on photo open), draws hover outline after 120 ms, and never prefetches selector on hover', async () => {
    render(createElement(AskAreaCanvasOverlay, { active: true, sampleMergedPixels: sample }));
    await act(async () => { await Promise.resolve(); });
    // Photo merely shown: neither matte nor object-finder prefetch runs.
    expect(preparePointObjectWorker).not.toHaveBeenCalled();
    expect(warmPointObjectWorker).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
    expect(selectAskObject).not.toHaveBeenCalled();

    // Pointer enters the canvas and rests 120 ms: matte warms, quick pick draws faint outline, selector never prefetches.
    dispatchPointer(workspace, 'pointerenter', { clientX: 50, clientY: 60 });
    await waitFor(() => expect(preparePointObjectWorker).toHaveBeenCalledOnce());

    dispatchPointer(workspace, 'pointermove', { clientX: 50, clientY: 60, buttons: 0 });
    expect(workspace.querySelector('[data-ask-area-hover]')).toBeNull();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, ASK_LIVE_HOVER_REST_MS + 40));
    });
    await waitFor(() => expect(workspace.querySelector('[data-ask-area-hover="true"]')).not.toBeNull());
    expect(prepare).not.toHaveBeenCalled();
    expect(selectAskObject).not.toHaveBeenCalled();
  });

  it('marks on click, ignores 5 px drag, supports Shift add and Alt remove, and clears on empty canvas or Esc', async () => {
    const leftObj = boxMask(20, 70);
    const rightObj = boxMask(110, 170);
    selectAskObject
      .mockResolvedValueOnce({ ok: true, mask: leftObj })
      .mockResolvedValueOnce({ ok: true, mask: rightObj })
      .mockResolvedValueOnce({ ok: true, mask: rightObj });

    render(createElement(AskAreaCanvasOverlay, { active: true, sampleMergedPixels: sample }));

    // 5 px drag on Move does not mark.
    dispatchPointer(workspace, 'pointerdown', { clientX: 40, clientY: 60 });
    dispatchPointer(workspace, 'pointermove', { clientX: 45, clientY: 60, buttons: 1 });
    dispatchPointer(workspace, 'pointerup', { clientX: 45, clientY: 60 });
    expect(selectAskObject).not.toHaveBeenCalled();
    expect(getAskAreaRawState().entry).toBeNull();

    // Click (<= 4 px) marks leftObj and invokes the selector on the first click.
    dispatchPointer(workspace, 'pointerdown', { clientX: 40, clientY: 60 });
    dispatchPointer(workspace, 'pointerup', { clientX: 42, clientY: 60 });
    await waitFor(() => expect(resolveActiveAskArea(useEditorStore.getState().document).hasArea).toBe(true));
    expect(selectAskObject).toHaveBeenCalledTimes(1);
    expect(resolveActiveAskArea(useEditorStore.getState().document).featheredMask![60 * DW + 40]).toBe(1);
    expect(resolveActiveAskArea(useEditorStore.getState().document).featheredMask![60 * DW + 140]).toBe(0);

    // Shift-click adds rightObj.
    dispatchPointer(workspace, 'pointerdown', { clientX: 140, clientY: 60, shiftKey: true });
    dispatchPointer(workspace, 'pointerup', { clientX: 140, clientY: 60, shiftKey: true });
    await waitFor(() => expect(resolveActiveAskArea(useEditorStore.getState().document).featheredMask![60 * DW + 140]).toBe(1));
    expect(resolveActiveAskArea(useEditorStore.getState().document).featheredMask![60 * DW + 40]).toBe(1);

    // Alt-click removes rightObj while keeping leftObj.
    dispatchPointer(workspace, 'pointerdown', { clientX: 140, clientY: 60, altKey: true });
    dispatchPointer(workspace, 'pointerup', { clientX: 140, clientY: 60, altKey: true });
    await waitFor(() => expect(resolveActiveAskArea(useEditorStore.getState().document).featheredMask![60 * DW + 140]).toBe(0));
    expect(resolveActiveAskArea(useEditorStore.getState().document).featheredMask![60 * DW + 40]).toBe(1);

    // Click on empty canvas outside the photo clears the mark.
    dispatchPointer(workspace, 'pointerdown', { clientX: 260, clientY: 60 });
    dispatchPointer(workspace, 'pointerup', { clientX: 260, clientY: 60 });
    expect(resolveActiveAskArea(useEditorStore.getState().document).hasArea).toBe(false);

    // Re-mark then clear with Escape.
    selectAskObject.mockResolvedValueOnce({ ok: true, mask: leftObj });
    dispatchPointer(workspace, 'pointerdown', { clientX: 40, clientY: 60 });
    dispatchPointer(workspace, 'pointerup', { clientX: 40, clientY: 60 });
    await waitFor(() => expect(resolveActiveAskArea(useEditorStore.getState().document).hasArea).toBe(true));
    act(() => { fireEvent.keyDown(window, { key: 'Escape' }); });
    expect(resolveActiveAskArea(useEditorStore.getState().document).hasArea).toBe(false);
  });

  it('does not mark when tool is not Move or Ask is closed', async () => {
    selectAskObject.mockResolvedValue({ ok: true, mask: boxMask(20, 70) });
    const view = render(createElement(AskAreaCanvasOverlay, { active: true, sampleMergedPixels: sample }));
    act(() => useEditorStore.setState({ activeTool: 'brush' }));
    dispatchPointer(workspace, 'pointerdown', { clientX: 40, clientY: 60 });
    dispatchPointer(workspace, 'pointerup', { clientX: 40, clientY: 60 });
    expect(selectAskObject).not.toHaveBeenCalled();

    act(() => useEditorStore.setState({ activeTool: 'move' }));
    view.rerender(createElement(AskAreaCanvasOverlay, { active: false, sampleMergedPixels: sample }));
    dispatchPointer(workspace, 'pointerdown', { clientX: 40, clientY: 60 });
    dispatchPointer(workspace, 'pointerup', { clientX: 40, clientY: 60 });
    expect(selectAskObject).not.toHaveBeenCalled();
  });

  it('removes Point from AskAreaComposerBar while keeping Brush, and never prefetches selector on Brush hover', () => {
    render(
      createElement(
        TooltipProvider,
        null,
        createElement(AskAreaComposerTools),
        createElement(AskAreaComposerBar, { includeTools: true }),
      ),
    );
    expect(document.querySelector('[data-ask-area-tool="point"]')).toBeNull();
    const brush = document.querySelector('[data-ask-area-tool="brush"]');
    expect(brush).not.toBeNull();
    fireEvent.pointerEnter(brush!);
    expect(prepare).not.toHaveBeenCalled();
  });

  it('starts the one-time selector download only on live click with progress line and Cancel', async () => {
    const local = new AbortController();
    const quick = boxMask(20, 80);
    runPointObjectWorker.mockResolvedValue({ mask: quick, fellBack: false });
    selectAskObject.mockImplementation(async ({ onProgress }: { onProgress: (p: { loaded: number; total: number }, cancel: () => void) => void }) => {
      const cancel = () => local.abort();
      onProgress({ loaded: 0, total: 100 }, cancel);
      onProgress({ loaded: 45, total: 100 }, cancel);
      await new Promise((resolve) => local.signal.addEventListener('abort', resolve, { once: true }));
      return { ok: false, reason: 'cancelled' };
    });

    render(
      createElement(
        TooltipProvider,
        null,
        createElement(AskAreaComposerBar),
        createElement(AskAreaCanvasOverlay, { active: true, sampleMergedPixels: sample }),
      ),
    );

    // Hover warms the matte and starts no download.
    dispatchPointer(workspace, 'pointerenter', { clientX: 50, clientY: 60 });
    await waitFor(() => expect(preparePointObjectWorker).toHaveBeenCalledOnce());
    dispatchPointer(workspace, 'pointermove', { clientX: 50, clientY: 60, buttons: 0 });
    expect(document.querySelector('[data-ask-area-selector-progress]')).toBeNull();

    // First click starts the selector download with its progress line and Cancel; Cancel falls back to quick pick.
    dispatchPointer(workspace, 'pointerdown', { clientX: 50, clientY: 60 });
    dispatchPointer(workspace, 'pointerup', { clientX: 50, clientY: 60 });
    await waitFor(() => expect(document.querySelector('[data-ask-area-selector-progress]')).not.toBeNull());
    expect(document.querySelector('[data-ask-area-hint]')?.textContent).toContain('45%');
    fireEvent.click(document.querySelector('[data-ask-area-selector-cancel]')!);
    expect(local.signal.aborted).toBe(true);
    await waitFor(() => expect(getAskAreaRawState().finding).toBe(false));
    expect(resolveActiveAskArea(useEditorStore.getState().document).hasArea).toBe(true);
    expect(resolveActiveAskArea(useEditorStore.getState().document).featheredMask).toBe(quick);
    expect(document.querySelector('[data-ask-area-selector-progress]')).toBeNull();
  });

  it('shows the plain cursor tag sentence in AskAreaCursor and on pending Point subject prompts', () => {
    const { container } = render(
      createElement(AskAreaCursor, {
        mode: 'point',
        at: { x: 30, y: 20 },
        radiusDocPx: 22,
        erasing: false,
        zoom: 1,
        tag: ASK_AREA_LIVE_COPY.cursorTagKeepProduct,
      }),
    );
    expect(container.querySelector('[data-ask-area-cursor-tag="true"]')?.textContent).toBe('Click the product you want to keep.');

    render(createElement(AskAreaCanvasOverlay, { active: true, sampleMergedPixels: sample }));
    act(() => beginAskAreaPendingRequest({ key: 'keep-1', text: 'white background', prompt: 'Click the product you want to keep.', mode: 'point' }));
    const surface = workspace.querySelector('[data-ask-area-surface="point"]')!;
    dispatchPointer(surface, 'pointermove', { clientX: 40, clientY: 30 });
    expect(screen.getAllByText('Click the product you want to keep.').length).toBeGreaterThanOrEqual(2);
  });
});
