// @vitest-environment jsdom
// How a Point click's mask is cut to the object under the click, and the "covers most of the photo" line before Send.
// Synthetic masks only: a mug (a box with an attached handle ring) and a thin diagonal spoon lying beside it, the
// shape the object finder answered with on a generated mug-and-spoon photo (2026-12-14).
import { act, cleanup, render, screen } from '@testing-library/react';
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
vi.mock('@/ui/canvas/segmentation-lazy/promptSegmentationClient', () => ({ promptSegmentationClient: () => ({ prepare: vi.fn(async () => ({ ok: false, reason: 'cpu-only' })) }) }));

const { keepClickedAskAreaPart, askAreaMarkCoverage, askAreaMarkCoversMostOfPhoto } = await import('./askAreaClickedPart');
const { pickObjectAtPoint, resetAskAreaSelectorPrefetchForTests } = await import('./askAreaSegmentation');
const { AskAreaComposerBar } = await import('./AskAreaComposerBar');
const { ASK_AREA_COPY } = await import('./askAreaCopy');
const { resetAskAreaState, resetMarkedAskAreaMemory, setAskAreaToolMode, setAskMarkedArea } = await import('./askAreaState');

const W = 400, H = 260;

function paint(mask: Float32Array, inside: (x: number, y: number) => boolean, value = 1): Float32Array {
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (inside(x, y)) mask[y * W + x] = Math.max(mask[y * W + x]!, value);
  return mask;
}
/** Mug body 90..190 x 60..200, handle: a ring to its right touching the body. */
const inMug = (x: number, y: number) => (x >= 90 && x < 190 && y >= 60 && y < 200)
  || (((x - 195) ** 2 + (y - 120) ** 2) <= 32 ** 2 && ((x - 195) ** 2 + (y - 120) ** 2) >= 20 ** 2 && x >= 185);
/** Spoon: a 6 px thick diagonal handle from (230, 240) to (330, 170), and an oval bowl at its upper end. */
const inSpoon = (x: number, y: number) => {
  const t = Math.max(0, Math.min(1, ((x - 230) * 100 + (y - 240) * -70) / (100 ** 2 + 70 ** 2)));
  const px = 230 + 100 * t, py = 240 - 70 * t;
  return (x - px) ** 2 + (y - py) ** 2 <= 9 || ((x - 345) / 22) ** 2 + ((y - 160) / 14) ** 2 <= 1;
};
const mugAndSpoon = () => {
  const m = paint(new Float32Array(W * H), inMug);
  paint(m, inSpoon);
  // A feather ramp round both, as the selector returns it.
  return paint(m, (x, y) => !inMug(x, y) && !inSpoon(x, y) && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => inMug(x + dx!, y + dy!) || inSpoon(x + dx!, y + dy!)), 0.3);
};
const count = (mask: Float32Array, inside: (x: number, y: number) => boolean) => {
  let n = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (inside(x, y) && mask[y * W + x]! > 0) n++;
  return n;
};

describe('keepClickedAskAreaPart: one click keeps the object under it', () => {
  it('a click on the spoon keeps the spoon and clears the mug beside it, ramp and all', () => {
    const mask = mugAndSpoon();
    const out = keepClickedAskAreaPart(mask, W, H, { x: 345, y: 160 });
    expect(out.dropped).toBeGreaterThan(0);
    expect(count(out.mask, inSpoon)).toBe(count(mask, inSpoon));
    expect(count(out.mask, inMug)).toBe(0);
    // No faint halo left where the mug's feather ramp was.
    expect(count(out.mask, (x, y) => x >= 80 && x < 230 && y >= 50 && y < 210)).toBe(0);
  });
  it('a click on the thin spoon handle keeps the whole spoon, bowl included', () => {
    const mask = mugAndSpoon();
    const out = keepClickedAskAreaPart(mask, W, H, { x: 280, y: 205 });
    expect(count(out.mask, inSpoon)).toBe(count(mask, inSpoon));
    expect(count(out.mask, inMug)).toBe(0);
  });
  it('a click on the mug keeps the mug with its attached handle and clears the spoon', () => {
    const mask = mugAndSpoon();
    const out = keepClickedAskAreaPart(mask, W, H, { x: 140, y: 130 });
    expect(count(out.mask, inMug)).toBe(count(mask, inMug));
    expect(count(out.mask, inSpoon)).toBe(0);
  });
  it('a click just beside the spoon (on its rim) still keeps the spoon', () => {
    const out = keepClickedAskAreaPart(mugAndSpoon(), W, H, { x: 345, y: 177 });
    expect(count(out.mask, inSpoon)).toBeGreaterThan(0);
    expect(count(out.mask, inMug)).toBe(0);
  });
  it('a one-part mark, or a click far from every part, comes back as the same array', () => {
    const mug = paint(new Float32Array(W * H), inMug);
    expect(keepClickedAskAreaPart(mug, W, H, { x: 140, y: 130 }).mask).toBe(mug);
    const both = mugAndSpoon();
    expect(keepClickedAskAreaPart(both, W, H, { x: 20, y: 20 }).mask).toBe(both);
  });
  it('works on a document larger than its grid (cut at grid cells, the click mapped through)', () => {
    const BW = 2000, BH = 1300, s = 5;
    const big = new Float32Array(BW * BH);
    for (let y = 0; y < BH; y++) for (let x = 0; x < BW; x++) if (inMug(Math.floor(x / s), Math.floor(y / s)) || inSpoon(Math.floor(x / s), Math.floor(y / s))) big[y * BW + x] = 1;
    const out = keepClickedAskAreaPart(big, BW, BH, { x: 345 * s, y: 160 * s });
    expect(out.mask[160 * s * BW + 345 * s]).toBe(1);
    expect(out.mask[130 * s * BW + 140 * s]).toBe(0);
  });
});

describe('pickObjectAtPoint: the object finder answered with the mug and the spoon for a click on the spoon', () => {
  beforeEach(() => {
    vi.stubGlobal('Worker', class {});
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { gpu: {} }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    selectAskObject.mockReset();
    runPointObjectWorker.mockReset();
    resetAskAreaSelectorPrefetchForTests();
  });
  it('marks only the spoon', async () => {
    selectAskObject.mockResolvedValueOnce({ ok: true, mask: mugAndSpoon() });
    const mask = await pickObjectAtPoint({
      sample: () => ({ width: W, height: H, data: new Uint8Array(W * H * 4) }), sampleKey: 'mug:1:1024',
      docWidth: W, docHeight: H, docX: 345, docY: 160, documentId: 'mug', signal: new AbortController().signal,
      selector: { mode: 'click', points: [{ x: 345, y: 160 }] },
    });
    expect(selectAskObject).toHaveBeenCalledOnce();
    expect(runPointObjectWorker).not.toHaveBeenCalled();
    expect(count(mask!, inSpoon)).toBeGreaterThan(0);
    expect(count(mask!, inMug)).toBe(0);
  });
  it('a Brush stroke keeps every part it touched', async () => {
    const both = mugAndSpoon();
    selectAskObject.mockResolvedValueOnce({ ok: true, mask: both });
    const mask = await pickObjectAtPoint({
      sample: () => ({ width: W, height: H, data: new Uint8Array(W * H * 4) }), sampleKey: 'mug:1:1024',
      docWidth: W, docHeight: H, docX: 345, docY: 160, documentId: 'mug', signal: new AbortController().signal,
      selector: { mode: 'stroke', points: [{ x: 140, y: 130 }, { x: 345, y: 160 }] },
    });
    expect(count(mask!, inMug)).toBe(count(both, inMug));
    expect(count(mask!, inSpoon)).toBe(count(both, inSpoon));
  });
});

describe('the composer says before Send when a mark covers most of the photo', () => {
  beforeEach(() => { resetAskAreaState(); resetMarkedAskAreaMemory(); });
  afterEach(() => { cleanup(); resetAskAreaState(); act(() => useEditorStore.getState().setDocument(null)); });

  it('measures coverage at one half per pixel', () => {
    const m = new Float32Array(100).fill(0.4);
    m.fill(1, 0, 51);
    expect(askAreaMarkCoverage(m)).toBeCloseTo(0.51);
    expect(askAreaMarkCoversMostOfPhoto(m)).toBe(true);
    expect(askAreaMarkCoversMostOfPhoto(new Float32Array(100).fill(1, 0, 50))).toBe(false);
    expect(askAreaMarkCoversMostOfPhoto(null)).toBe(false);
  });
  it.each([
    ['most of the photo', 0.8, true],
    ['an object', 0.2, false],
  ])('a mark over %s', (_name, share, said) => {
    const doc = createBlankDocument(40, 20, 'Photo');
    act(() => useEditorStore.getState().setDocument(doc));
    const mask = new Float32Array(40 * 20).fill(1, 0, Math.round(40 * 20 * share));
    act(() => setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: 40, height: 20 }, mask));
    render(<AskAreaComposerBar />);
    expect(screen.queryByText(ASK_AREA_COPY.markCoversMostOfPhoto) !== null).toBe(said);
  });
  it('covers the standing Point hint while Point stays armed after the click', () => {
    const doc = createBlankDocument(40, 20, 'Photo');
    act(() => useEditorStore.getState().setDocument(doc));
    act(() => {
      setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: 40, height: 20 }, new Float32Array(40 * 20).fill(1));
      setAskAreaToolMode('point');
    });
    render(<AskAreaComposerBar />);
    expect(document.querySelector('[data-ask-area-hint]')?.textContent).toBe(ASK_AREA_COPY.markCoversMostNoTag);
    // The line names only what the tag on the photo shows: its brush signs while Brush is on, Mark less at rest.
    act(() => setAskAreaToolMode('brush'));
    expect(document.querySelector('[data-ask-area-hint]')?.textContent).toBe(ASK_AREA_COPY.markCoversMostWhileBrushing);
    act(() => setAskAreaToolMode('idle'));
    expect(document.querySelector('[data-ask-area-hint]')?.textContent).toBe(ASK_AREA_COPY.markCoversMostOfPhoto);
  });
});
