// @vitest-environment jsdom
// Review round 1 probes (agy-neon) are kept here as guards, beside the composer warning tests.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';

const feather = vi.hoisted(() => ({ calls: [] as Array<{ width: number; height: number }> }));
vi.mock('@/lib/automation/generalImage/areaEdit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/areaEdit')>();
  return {
    ...actual,
    ensureFeatheredAreaMask: (...args: Parameters<typeof actual.ensureFeatheredAreaMask>) => {
      feather.calls.push({ width: args[1], height: args[2] });
      return actual.ensureFeatheredAreaMask(...args);
    },
  };
});

const runPointObjectWorker = vi.fn();
const preparePointObjectWorker = vi.fn(() => true);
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
const prepare = vi.fn(async () => ({ ok: false as boolean, reason: 'cpu-only' }));
vi.mock('@/ui/canvas/segmentation-lazy/promptSegmentationClient', () => ({ promptSegmentationClient: () => ({ prepare }) }));

const { ensureFeatheredAreaMask } = await import('@/lib/automation/generalImage/areaEdit');
const { AskAreaComposerBar } = await import('./AskAreaComposerBar');
const { AskAreaCanvasOverlay } = await import('./AskAreaCanvasOverlay');
const { ASK_AREA_COPY } = await import('./askAreaCopy');
const { checkAskAreaPointMask, resetAskAreaSelectorPrefetchForTests, setAskAreaPickWarning } = await import('./askAreaSegmentation');
const { clearAskMarkedArea, getAskAreaRawState, rebindAskMarkedAreaAfterKeep, resetAskAreaState, resetMarkedAskAreaMemory, setAskAreaToolMode, setAskMarkedArea } = await import('./askAreaState');

function noise(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 31 - 1; };
}

function photo(w: number, h: number, paint: (x: number, y: number) => [number, number, number]): Uint8Array {
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [r, g, b] = paint(x, y);
    const p = (y * w + x) * 4;
    rgba[p] = r; rgba[p + 1] = g; rgba[p + 2] = b; rgba[p + 3] = 255;
  }
  return rgba;
}

beforeEach(() => {
  feather.calls.length = 0;
  resetAskAreaState();
  resetMarkedAskAreaMemory();
  resetAskAreaSelectorPrefetchForTests();
  setAskAreaPickWarning(null);
  act(() => useEditorStore.setState({ viewport: { ...useEditorStore.getState().viewport, zoom: 1, panX: 0, panY: 0 } }));
  vi.stubGlobal('Worker', class {});
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { gpu: {} }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  runPointObjectWorker.mockReset();
  selectAskObject.mockReset();
  prepare.mockClear();
  resetAskAreaState();
  setAskAreaPickWarning(null);
  act(() => useEditorStore.getState().setDocument(null));
});

describe('review round 1 (pick warnings, feather halo, lazy selection mask)', () => {
  it('review 1: the composer never feathers a full-size editor selection to check a warning', () => {
    const W = 2000, H = 1500;
    const mask = new Float32Array(W * H);
    for (let y = 600; y < 1100; y++) for (let x = 750; x < 1500; x++) mask[y * W + x] = 1;
    const doc = { ...createBlankDocument(W, H, 'Product'), selection: createSelectionFromMask(W, H, mask) };
    act(() => useEditorStore.getState().setDocument(doc));
    render(<AskAreaComposerBar />);
    const fullSizeFeathers = feather.calls.filter(c => c.width === W && c.height === H).length;
    expect(fullSizeFeathers).toBe(0);
  });
  it('review 2a: an unclear pick says so even while an earlier mark is the area', async () => {
    const W = 120, H = 90;
    const doc = createBlankDocument(W, H, 'Photo');
    act(() => useEditorStore.getState().setDocument(doc));
    const existing = new Float32Array(W * H).fill(1, 0, 200);
    act(() => setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: W, height: H }, existing));

    const rnd = noise(11);
    const linenPixels = { width: W, height: H, data: photo(W, H, () => { const t = 14 * rnd(); return [30 + t, 62 + t, 72 + t]; }) };
    const blob = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if ((x - 60) ** 2 + (y - 45) ** 2 <= 20 ** 2) blob[y * W + x] = 1;
    selectAskObject.mockResolvedValueOnce({ ok: true, mask: blob });
    runPointObjectWorker.mockResolvedValueOnce({ mask: existing, fellBack: false });

    const workspace = document.createElement('div');
    workspace.id = 'canvas-workspace';
    document.body.append(workspace);
    try {
      render(<><AskAreaComposerBar /><AskAreaCanvasOverlay active sampleMergedPixels={() => linenPixels} /></>);
      act(() => setAskAreaToolMode('point'));
      await waitFor(() => expect(prepare).toHaveBeenCalled());
      const surface = document.querySelector('[data-ask-area-surface]')!;
      fireEvent(surface, new MouseEvent('pointerdown', { button: 0, clientX: 60, clientY: 45, bubbles: true }));
      await waitFor(() => expect(getAskAreaRawState().finding).toBe(false));
      expect(selectAskObject).toHaveBeenCalledOnce();
      expect(screen.queryByText(ASK_AREA_COPY.pickUnclear)).not.toBeNull();
    } finally {
      workspace.remove();
    }
  });
  it('review 2b: Clear area does not bring back a stale unclear warning', () => {
    const doc = createBlankDocument(16, 8, 'Product');
    act(() => useEditorStore.getState().setDocument(doc));
    const existing = new Float32Array(16 * 8).fill(1, 0, 64);
    act(() => setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: 16, height: 8 }, existing));
    act(() => setAskAreaPickWarning('unclear', existing, doc.id));
    render(<AskAreaComposerBar />);
    act(() => clearAskMarkedArea(doc));
    expect(screen.queryByText(ASK_AREA_COPY.pickUnclear)).toBeNull();
  });
  it('review 2c: a warning stays with its photo', () => {
    const docA = createBlankDocument(16, 8, 'PhotoA');
    const docB = createBlankDocument(16, 8, 'PhotoB');
    act(() => useEditorStore.getState().setDocument(docA));
    act(() => setAskAreaPickWarning('unclear', null, docA.id));
    render(<AskAreaComposerBar />);
    expect(screen.queryByText(ASK_AREA_COPY.pickUnclear)).not.toBeNull();
    act(() => useEditorStore.getState().setDocument(docB));
    expect(screen.queryByText(ASK_AREA_COPY.pickUnclear)).toBeNull();
  });
  it('review 4: no feathered halo is left outside a cleared background rim', async () => {
    const w = 200, h = 150, cx = 100, cy = 75;
    const rnd = noise(7);
    const linen = photo(w, h, (x, y) => {
      const d = Math.hypot(x - cx, y - cy);
      if (d >= 30 && d <= 40) return [14, 14, 16];
      const t = 14 * rnd() + 6 * Math.sin(x / 3) * Math.cos(y / 4);
      return [30 + t, 62 + t, 72 + t];
    });
    const binary = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= 50 ** 2) binary[y * w + x] = 1;
    const feathered = ensureFeatheredAreaMask(binary, w, h, { featherRadiusPx: 6 });
    const out = await checkAskAreaPointMask(feathered, w, h, { width: w, height: h, data: linen }, { x: cx, y: cy - 35 });
    expect(out.mask).not.toBeNull();
    expect(out.mask![cy * w + cx + 46]).toBe(0);
    expect(out.mask![cy * w + cx + 52]).toBe(0);
  });
  it('review 7: a refused click whose quick pick is a clean object gives no background warning', async () => {
    const W = 200, H = 150;
    const doc = createBlankDocument(W, H, 'Photo');
    act(() => useEditorStore.getState().setDocument(doc));
    const cleanObject = new Float32Array(W * H);
    for (let y = 50; y < 100; y++) cleanObject.fill(1, y * W + 75, y * W + 125);
    selectAskObject.mockResolvedValueOnce({ ok: false, reason: 'no-object' });
    runPointObjectWorker.mockResolvedValueOnce({ mask: cleanObject, fellBack: false });

    const workspace = document.createElement('div');
    workspace.id = 'canvas-workspace';
    document.body.append(workspace);
    try {
      render(<><AskAreaComposerBar /><AskAreaCanvasOverlay active sampleMergedPixels={() => ({ width: W, height: H, data: new Uint8Array(W * H * 4) })} /></>);
      act(() => setAskAreaToolMode('point'));
      await waitFor(() => expect(prepare).toHaveBeenCalled());
      const surface = document.querySelector('[data-ask-area-surface]')!;
      fireEvent(surface, new MouseEvent('pointerdown', { button: 0, clientX: 100, clientY: 75, bubbles: true }));
      await waitFor(() => expect(getAskAreaRawState().entry?.featheredMask).toBe(cleanObject));
      expect(screen.queryByText(ASK_AREA_COPY.pickBackground)).toBeNull();
    } finally {
      workspace.remove();
    }
  });
});

describe('Point pick warnings on the composer, before Send', () => {
  it('says the pick took the background while that mark is the area, and goes quiet once it is cleared', () => {
    const doc = createBlankDocument(16, 8, 'Product');
    act(() => useEditorStore.getState().setDocument(doc));
    const mask = new Float32Array(16 * 8).fill(1, 0, 64);
    act(() => setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: 16, height: 8 }, mask));
    act(() => setAskAreaPickWarning('background', mask, doc.id));
    render(<AskAreaComposerBar />);
    expect(screen.getByText(ASK_AREA_COPY.pickBackground).getAttribute('role')).toBe('status');
    expect(ASK_AREA_COPY.pickBackground).toBe('That picked up the background. Click the object again or use Brush.');
    act(() => clearAskMarkedArea(doc));
    expect(screen.queryByText(ASK_AREA_COPY.pickBackground)).toBeNull();
  });

  it('says no clear subject was found when nothing was marked', () => {
    const doc = createBlankDocument(16, 8, 'Product');
    act(() => useEditorStore.getState().setDocument(doc));
    act(() => setAskAreaPickWarning('unclear', null, doc.id));
    render(<AskAreaComposerBar />);
    expect(screen.getByText(ASK_AREA_COPY.pickUnclear)).toBeTruthy();
    expect(ASK_AREA_COPY.pickUnclear).toBe('I couldn’t find a clear subject. Click it again or use Brush.');
    expect(document.querySelector('[data-ask-area-chip]')).toBeNull();
    act(() => setAskAreaPickWarning(null));
    expect(screen.queryByText(ASK_AREA_COPY.pickUnclear)).toBeNull();
  });
});

describe('checkAskAreaPointMask', () => {
  it('returns no mark for a mask that is a piece of a textured background', async () => {
    const w = 120, h = 90;
    let s = 11;
    const data = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      s = (s * 1664525 + 1013904223) >>> 0;
      const t = (s / 2 ** 32) * 28 - 14;
      data[i * 4] = 30 + t; data[i * 4 + 1] = 62 + t; data[i * 4 + 2] = 72 + t; data[i * 4 + 3] = 255;
    }
    // The document is twice the pixels' size; the mask is a disc of linen around the click.
    const docW = 240, docH = 180;
    const mask = new Float32Array(docW * docH);
    for (let y = 0; y < docH; y++) for (let x = 0; x < docW; x++) if ((x - 120) ** 2 + (y - 90) ** 2 <= 40 ** 2) mask[y * docW + x] = 1;
    const out = await checkAskAreaPointMask(mask, docW, docH, { width: w, height: h, data }, { x: 120, y: 90 });
    expect(out.mask).toBeNull();
  });
});

describe('review round 2 (warning scope, empty marks)', () => {
  it('review r2 1A: a size-changing Keep silences the warning and says the mark was cleared', () => {
    const doc = createBlankDocument(100, 100, 'Product');
    act(() => useEditorStore.getState().setDocument(doc));
    const mask = new Float32Array(100 * 100).fill(1, 0, 5000);
    act(() => setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: 100, height: 100 }, mask));
    act(() => setAskAreaPickWarning('background', mask, doc.id));

    const resizedDoc = { ...doc, width: 80, height: 80, revision: doc.revision + 1 };
    act(() => {
      rebindAskMarkedAreaAfterKeep(doc, resizedDoc);
      useEditorStore.getState().setDocument(resizedDoc);
    });

    render(<AskAreaComposerBar />);
    expect(document.querySelector('[data-ask-area-chip]')).toBeNull();
    expect(screen.queryByText(ASK_AREA_COPY.pickBackground)).toBeNull();
    expect(screen.queryByText(ASK_AREA_COPY.clearedBySize)).not.toBeNull();
  });
  it('review r2 1B-i: Clear on an editor selection silences an unclear warning', async () => {
    const W = 120, H = 90;
    const selMask = new Float32Array(W * H).fill(1, 0, 200);
    const doc = { ...createBlankDocument(W, H, 'Photo'), selection: createSelectionFromMask(W, H, selMask) };
    act(() => useEditorStore.getState().setDocument(doc));

    const rnd = noise(11);
    const linenPixels = { width: W, height: H, data: photo(W, H, () => { const t = 14 * rnd(); return [30 + t, 62 + t, 72 + t]; }) };
    const blob = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if ((x - 60) ** 2 + (y - 45) ** 2 <= 20 ** 2) blob[y * W + x] = 1;
    selectAskObject.mockResolvedValueOnce({ ok: true, mask: blob });
    runPointObjectWorker.mockResolvedValueOnce({ mask: selMask, fellBack: false });

    const workspace = document.createElement('div');
    workspace.id = 'canvas-workspace';
    document.body.append(workspace);
    try {
      render(<><AskAreaComposerBar /><AskAreaCanvasOverlay active sampleMergedPixels={() => linenPixels} /></>);
      act(() => setAskAreaToolMode('point'));
      await waitFor(() => expect(prepare).toHaveBeenCalled());
      const surface = document.querySelector('[data-ask-area-surface]')!;
      fireEvent(surface, new MouseEvent('pointerdown', { button: 0, clientX: 60, clientY: 45, bubbles: true }));
      await waitFor(() => expect(getAskAreaRawState().finding).toBe(false));
      expect(screen.queryByText(ASK_AREA_COPY.pickUnclear)).not.toBeNull();

      const removeBtn = screen.getByRole('button', { name: ASK_AREA_COPY.removeArea });
      fireEvent.click(removeBtn);
      expect(screen.queryByText(ASK_AREA_COPY.pickUnclear)).toBeNull();
    } finally {
      workspace.remove();
    }
  });
  it('review r2 1B-ii: a new editor selection silences an earlier unclear warning', () => {
    const W = 64, H = 64;
    const doc = createBlankDocument(W, H, 'Photo');
    act(() => useEditorStore.getState().setDocument(doc));
    act(() => setAskAreaPickWarning('unclear', null, doc.id));
    render(<AskAreaComposerBar />);
    expect(screen.queryByText(ASK_AREA_COPY.pickUnclear)).not.toBeNull();

    const selMask = new Float32Array(W * H).fill(1, 0, 500);
    const docWithSel = { ...doc, revision: doc.revision + 1, selection: createSelectionFromMask(W, H, selMask) };
    act(() => useEditorStore.getState().setDocument(docWithSel));
    expect(document.querySelector('[data-ask-area-chip]')).not.toBeNull();
    expect(screen.queryByText(ASK_AREA_COPY.pickUnclear)).toBeNull();
  });
  it('review r2 3: a blob of background with specks and a crease by the click is no mark, never an empty one', async () => {
    const w = 600, h = 450, cx = 300, cy = 225;
    const rnd = noise(7);
    const linen = photo(w, h, (x, y) => {
      const d = Math.hypot(x - cx, y - cy);
      if (x >= cx + 2 && x <= cx + 4 && y >= cy - 1 && y <= cy + 1) return [255, 255, 255];
      if (d < 170 && x % 14 === 0 && y % 14 === 0 && d > 10) return [255, 255, 255];
      const t = 14 * rnd() + 6 * Math.sin(x / 3) * Math.cos(y / 4);
      return [30 + t, 62 + t, 72 + t];
    });
    const mask = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= 180 ** 2) mask[y * w + x] = 1;
    const out = await checkAskAreaPointMask(mask, w, h, { width: w, height: h, data: linen }, { x: cx, y: cy });
    const remaining = out.mask ? out.mask.reduce((sum, v) => sum + (v > 0 ? 1 : 0), 0) : -1;
    expect({ isNull: out.mask === null, remaining }).toEqual({ isNull: true, remaining: -1 });
  });
});

describe('review round 2b (late picks, selection feather)', () => {
  it('review r2b: a warning over an editor selection never feathers it', () => {
    const W = 2000, H = 1500;
    const mask = new Float32Array(W * H);
    for (let y = 600; y < 1100; y++) for (let x = 750; x < 1500; x++) mask[y * W + x] = 1;
    const sel = createSelectionFromMask(W, H, mask);
    const doc = { ...createBlankDocument(W, H, 'Product'), selection: sel };
    act(() => useEditorStore.getState().setDocument(doc));
    act(() => setAskAreaPickWarning('unclear', sel, doc.id));
    render(<AskAreaComposerBar />);
    expect(screen.queryByText(ASK_AREA_COPY.pickUnclear)).not.toBeNull();
    expect(feather.calls.filter(c => c.width === W && c.height === H).length).toBe(0);
  });
  it('review r2b F3A: an unclear pick that lands after a new selection says nothing', async () => {
    const W = 120, H = 90;
    const doc = createBlankDocument(W, H, 'Photo');
    act(() => useEditorStore.getState().setDocument(doc));

    const rnd = noise(11);
    const linenPixels = { width: W, height: H, data: photo(W, H, () => { const t = 14 * rnd(); return [30 + t, 62 + t, 72 + t]; }) };
    const blob = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if ((x - 60) ** 2 + (y - 45) ** 2 <= 20 ** 2) blob[y * W + x] = 1;

    let resolveSelect!: (v: { ok: true; mask: Float32Array }) => void;
    selectAskObject.mockImplementationOnce(() => new Promise((r) => { resolveSelect = r; }));
    runPointObjectWorker.mockResolvedValueOnce({ mask: blob, fellBack: false });

    const workspace = document.createElement('div');
    workspace.id = 'canvas-workspace';
    document.body.append(workspace);
    try {
      render(<><AskAreaComposerBar /><AskAreaCanvasOverlay active sampleMergedPixels={() => linenPixels} /></>);
      act(() => setAskAreaToolMode('point'));
      await waitFor(() => expect(prepare).toHaveBeenCalled());
      const surface = document.querySelector('[data-ask-area-surface]')!;
      fireEvent(surface, new MouseEvent('pointerdown', { button: 0, clientX: 60, clientY: 45, bubbles: true }));
      await waitFor(() => expect(selectAskObject).toHaveBeenCalledOnce());

      const selMask = new Float32Array(W * H).fill(1, 0, 500);
      const docWithSel = { ...doc, revision: doc.revision + 1, selection: createSelectionFromMask(W, H, selMask) };
      act(() => useEditorStore.getState().setDocument(docWithSel));

      await act(async () => { resolveSelect({ ok: true, mask: blob }); });
      await waitFor(() => expect(getAskAreaRawState().finding).toBe(false));

      expect(screen.queryByText(ASK_AREA_COPY.pickUnclear)).toBeNull();
    } finally {
      workspace.remove();
    }
  });
  it('review r2b F3B: an unclear pick that lands after a photo switch never resurfaces', async () => {
    const W = 120, H = 90;
    const docA = createBlankDocument(W, H, 'PhotoA');
    const docB = createBlankDocument(W, H, 'PhotoB');
    act(() => useEditorStore.getState().setDocument(docA));
    const markA = new Float32Array(W * H).fill(1, 0, 300);
    act(() => setAskMarkedArea({ documentId: docA.id, revision: docA.revision, width: W, height: H }, markA));

    const rnd = noise(11);
    const linenPixels = { width: W, height: H, data: photo(W, H, () => { const t = 14 * rnd(); return [30 + t, 62 + t, 72 + t]; }) };
    const blob = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if ((x - 60) ** 2 + (y - 45) ** 2 <= 20 ** 2) blob[y * W + x] = 1;

    let resolveSelect!: (v: { ok: true; mask: Float32Array }) => void;
    selectAskObject.mockImplementationOnce(() => new Promise((r) => { resolveSelect = r; }));
    runPointObjectWorker.mockResolvedValueOnce({ mask: blob, fellBack: false });

    const workspace = document.createElement('div');
    workspace.id = 'canvas-workspace';
    document.body.append(workspace);
    try {
      render(<><AskAreaComposerBar /><AskAreaCanvasOverlay active sampleMergedPixels={() => linenPixels} /></>);
      act(() => setAskAreaToolMode('point'));
      await waitFor(() => expect(prepare).toHaveBeenCalled());
      const surface = document.querySelector('[data-ask-area-surface]')!;
      fireEvent(surface, new MouseEvent('pointerdown', { button: 0, clientX: 60, clientY: 45, bubbles: true }));
      await waitFor(() => expect(selectAskObject).toHaveBeenCalledOnce());

      act(() => useEditorStore.getState().setDocument(docB));
      await act(async () => { resolveSelect({ ok: true, mask: blob }); });
      await waitFor(() => expect(getAskAreaRawState().finding).toBe(false));

      act(() => useEditorStore.getState().setDocument(docA));
      act(() => clearAskMarkedArea(docA));
      expect(screen.queryByText(ASK_AREA_COPY.pickUnclear)).toBeNull();
    } finally {
      workspace.remove();
    }
  });
});
