// @vitest-environment jsdom
// Review round 1 probes (agy-neon), kept as guards: thin parts on large photos, a bridge the photo check clears,
// live composer hints over the covers-most line, and the nearest part to a click beside the mask.
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

const runPointObjectWorker = vi.fn();
vi.mock('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient', () => ({
  runPointObjectWorker, preparePointObjectWorker: vi.fn(() => true), warmPointObjectWorker: vi.fn(async () => undefined),
}));
const selectAskObject = vi.fn();
vi.mock('@/ui/canvas/segmentation-lazy/askObjectSelector', () => ({
  selectAskObject, warmAskObjectSelector: vi.fn(async () => false), declineAskObjectSelector: vi.fn(), askObjectSelectorDeclined: () => false,
}));
vi.mock('@/ui/canvas/segmentation-lazy/promptSegmentationClient', () => ({
  promptSegmentationClient: () => ({ prepare: vi.fn(async () => ({ ok: false, reason: 'cpu-only' })) }),
}));

const { keepClickedAskAreaPart } = await import('./askAreaClickedPart');
const { pickObjectAtPoint, resetAskAreaSelectorPrefetchForTests, setAskAreaPickWarning } = await import('./askAreaSegmentation');
const { AskAreaComposerBar } = await import('./AskAreaComposerBar');
const { ASK_AREA_COPY } = await import('./askAreaCopy');
const { endAskAreaSelectorDownload, noteAskAreaSelectorProgress } = await import('./askAreaSelectorDownload');
const {
  beginAskAreaPendingRequest,
  resetAskAreaState,
  resetMarkedAskAreaMemory,
  setAskAreaSurfaceFocused,
  setAskAreaToolMode,
  setAskMarkedArea,
} = await import('./askAreaState');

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

describe('review round 1 (clicked part, covers-most line)', () => {
  beforeEach(() => {
    resetAskAreaState();
    resetMarkedAskAreaMemory();
    resetAskAreaSelectorPrefetchForTests();
    setAskAreaPickWarning(null);
    vi.stubGlobal('Worker', class {});
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { gpu: {} }));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    selectAskObject.mockReset();
    runPointObjectWorker.mockReset();
    resetAskAreaState();
    setAskAreaPickWarning(null);
    act(() => useEditorStore.getState().setDocument(null));
  });

  it('A1: single 4-connected object with a 6 px stem on a 12 MP photo must stay whole', () => {
    const W = 4000, H = 3000;
    const mask = new Float32Array(W * H);
    for (let y = 1450; y < 1550; y++) mask.fill(1, y * W + 1000, y * W + 1200);
    for (let y = 1489; y < 1495; y++) mask.fill(1, y * W + 1200, y * W + 1600);
    for (let y = 1450; y < 1550; y++) mask.fill(1, y * W + 1600, y * W + 1800);

    const out = keepClickedAskAreaPart(mask, W, H, { x: 1100, y: 1500 });
    expect(out.dropped).toBe(0);
    expect(out.mask[1500 * W + 1700]).toBe(1);
  });

  it('A2: clicking directly on a 6 px spoon handle on a 12 MP photo beside a mug must keep the spoon, not the mug', () => {
    const W = 4000, H = 3000;
    const mask = new Float32Array(W * H);
    for (let y = 1350; y < 1450; y++) mask.fill(1, y * W + 1200, y * W + 1450);
    for (let y = 1489; y < 1495; y++) mask.fill(1, y * W + 1200, y * W + 1500);
    for (let y = 1450; y < 1550; y++) mask.fill(1, y * W + 1500, y * W + 1700);

    expect(mask[1491 * W + 1300]).toBe(1);
    const out = keepClickedAskAreaPart(mask, W, H, { x: 1300, y: 1491 });
    expect({ spoonBowl: out.mask[1500 * W + 1600], mug: out.mask[1400 * W + 1350] }).toEqual({ spoonBowl: 1, mug: 0 });
  });

  it('B: mug and spoon bridged by tabletop linen cleared by checkWithPhoto must still keep only the spoon', async () => {
    const W = 240, H = 160;
    const rnd = noise(19);
    const pixels = {
      width: W,
      height: H,
      data: photo(W, H, (x, y) => {
        if (x >= 30 && x < 90 && y >= 50 && y < 110) return [235, 230, 225];
        if (x >= 150 && x < 210 && y >= 50 && y < 110) return [18, 18, 22];
        const t = 14 * rnd() + 6 * Math.sin(x / 3) * Math.cos(y / 4);
        return [30 + t, 62 + t, 72 + t];
      }),
    };
    const hull = new Float32Array(W * H);
    for (let y = 50; y < 110; y++) hull.fill(1, y * W + 30, y * W + 210);
    selectAskObject.mockResolvedValueOnce({ ok: true, mask: hull });

    const onPickWarning = vi.fn();
    const mask = await pickObjectAtPoint({
      sample: () => pixels,
      sampleKey: 'table:1:1024',
      docWidth: W,
      docHeight: H,
      docX: 180,
      docY: 80,
      documentId: 'table',
      signal: new AbortController().signal,
      selector: { mode: 'click', points: [{ x: 180, y: 80 }] },
      onPickWarning,
    });
    expect(mask).not.toBeNull();
    expect(mask![80 * W + 180]).toBe(1);
    expect(mask![80 * W + 120]).toBe(0);
    expect(mask![80 * W + 60]).toBe(0);
  });

  it('C1: active selector download is shown (not hidden behind coversMost with an orphaned Cancel button)', () => {
    const doc = createBlankDocument(40, 20, 'Photo');
    act(() => useEditorStore.getState().setDocument(doc));
    const bigMask = new Float32Array(40 * 20).fill(1, 0, Math.round(40 * 20 * 0.8));
    act(() => {
      setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: 40, height: 20 }, bigMask);
      setAskAreaToolMode('point');
    });
    const token = {};
    act(() => noteAskAreaSelectorProgress(token, { loaded: 37, total: 100 }, () => undefined));
    try {
      render(<AskAreaComposerBar />);
      expect(document.querySelector('[data-ask-area-selector-cancel]')).not.toBeNull();
      expect(document.querySelector('[data-ask-area-hint]')?.textContent).toBe(ASK_AREA_COPY.selectorDownload(37));
    } finally {
      act(() => endAskAreaSelectorDownload(token));
    }
  });

  it('C2: pending request prompt is shown (not hidden behind coversMost with an orphaned Cancel button)', () => {
    const doc = createBlankDocument(40, 20, 'Photo');
    act(() => useEditorStore.getState().setDocument(doc));
    const bigMask = new Float32Array(40 * 20).fill(1, 0, Math.round(40 * 20 * 0.8));
    act(() => {
      setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: 40, height: 20 }, bigMask);
      beginAskAreaPendingRequest({ key: 'req-1', text: 'sharpen the eyes', prompt: 'Drag over the eyes' });
    });
    render(<AskAreaComposerBar />);
    expect(document.querySelector('[data-ask-area-cancel]')).not.toBeNull();
    expect(document.querySelector('[data-ask-area-hint]')?.textContent).toBe(ASK_AREA_COPY.pendingDragHint('Drag over the eyes'));
  });

  it('C3: keyboard marking instructions are shown when surface is focused even if existing mark covers most of photo', () => {
    const doc = createBlankDocument(40, 20, 'Photo');
    act(() => useEditorStore.getState().setDocument(doc));
    const bigMask = new Float32Array(40 * 20).fill(1, 0, Math.round(40 * 20 * 0.8));
    act(() => {
      setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: 40, height: 20 }, bigMask);
      setAskAreaToolMode('point');
      setAskAreaSurfaceFocused(true);
    });
    render(<AskAreaComposerBar />);
    expect(document.querySelector('[data-ask-area-hint]')?.textContent).toBe(ASK_AREA_COPY.keyboardPoint);
  });

  it('D: nearestMarked picks the closer part by Euclidean distance, not a farther diagonal on an earlier Chebyshev ring', () => {
    const W = 400, H = 260;
    const mask = new Float32Array(W * H);
    for (let y = 125; y <= 135; y++) mask.fill(1, y * W + 206, y * W + 230);
    for (let y = 80; y <= 125; y++) mask.fill(1, y * W + 150, y * W + 196);

    const out = keepClickedAskAreaPart(mask, W, H, { x: 200, y: 130 });
    expect(out.mask[130 * W + 215]).toBe(1);
    expect(out.mask[100 * W + 170]).toBe(0);
  });
});
