// @vitest-environment jsdom
import { createRef } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { publishCanvasDraftPresence } from '@/lib/shell/canvasDraftPresence';
import { AskAreaCanvasOverlay, parseCssColorRgb } from './AskAreaCanvasOverlay';
import { noteAskAreaBrushStroke, noteAskAreaBrushUse } from './askAreaBrushObject';
import { AskAreaComposerBar, AskAreaComposerTools } from './AskAreaComposerBar';
import { ASK_AREA_COPY } from './askAreaCopy';
import { pickObjectAtPoint, rasterizeRoughBrushStroke } from './askAreaSegmentation';
import {
  beginAskAreaPendingRequest,
  getAskAreaRawState,
  resetAskAreaState,
  resolveActiveAskArea,
  setAskAreaFinding,
  setAskAreaToolMode,
  setAskMarkedArea,
  subscribeAskAreaPendingRequestComplete,
} from './askAreaState';
import { preloadAskMarkMenu } from '@/ui/automation/agentRun/creative/partner/area/AskAreaComposerBar';

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
beforeAll(() => Promise.all([preloadAskMarkMenu()]));

let workspace: HTMLElement;

beforeEach(() => {
  workspace = document.createElement('div');
  workspace.id = 'canvas-workspace';
  vi.spyOn(workspace, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 400,
    bottom: 300,
    width: 400,
    height: 300,
    toJSON: () => ({}),
  });
  document.body.append(workspace);
  document.documentElement.style.setProperty('--ask', '#ff7a50');
  resetAskAreaState();
  act(() => {
    useEditorStore.getState().setDocument(null);
    useEditorStore.setState({ viewport: { zoom: 1, panX: 0, panY: 0 } });
  });
});

afterEach(() => {
  cleanup();
  workspace.remove();
  resetAskAreaState();
  vi.restoreAllMocks();
  act(() => useEditorStore.getState().setDocument(null));
});

function makePortraitOrProductBuffer(width: number, height: number) {
  const data = new Uint8Array(width * height * 4);
  const subjectAlpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = y * width + x;
      const p = idx * 4;
      // Subject occupies x: 45..115, y: 20..105
      const inSubject = x >= 45 && x < 115 && y >= 20 && y < 105;
      // Distinct emerald hat/object inside subject at x: 55..105, y: 22..44
      const inHat = x >= 55 && x < 105 && y >= 22 && y < 44;
      if (inHat) {
        data[p] = 20;
        data[p + 1] = 165;
        data[p + 2] = 95;
        data[p + 3] = 255;
        subjectAlpha[idx] = 255;
      } else if (inSubject) {
        data[p] = 175;
        data[p + 1] = 120;
        data[p + 2] = 95;
        data[p + 3] = 255;
        subjectAlpha[idx] = 255;
      } else {
        // Warm studio backdrop
        data[p] = 236;
        data[p + 1] = 232;
        data[p + 2] = 225;
        data[p + 3] = 255;
        subjectAlpha[idx] = 0;
      }
    }
  }
  return { width, height, data, subjectAlpha };
}

describe('Ask area segmentation, brush, wash, and This area chip', () => {
  it('parses CSS --ask token colours cleanly', () => {
    expect(parseCssColorRgb('#ff7a50')).toEqual([255, 122, 80]);
    expect(parseCssColorRgb(' #b23c12 ')).toEqual([178, 60, 18]);
    expect(parseCssColorRgb('rgb(12, 34, 56)')).toEqual([12, 34, 56]);
  });

  it('picks background when clicking backdrop, sub-object when clicking distinct garment, and subject otherwise', async () => {
    const w = 160;
    const h = 120;
    const fixture = makePortraitOrProductBuffer(w, h);
    const cutoutRunner = async () => ({ alpha: fixture.subjectAlpha, method: 'portrait' as const });

    // 1. Click backdrop -> marks background, leaves interior of subject strictly 0
    const bgMask = await pickObjectAtPoint({
      sample: { width: w, height: h, data: fixture.data },
      docWidth: w,
      docHeight: h,
      docX: 12,
      docY: 12,
      documentId: 'doc-1',
      signal: new AbortController().signal,
      computeCutout: cutoutRunner,
    });
    expect(bgMask).not.toBeNull();
    expect(bgMask![12 * w + 12]).toBeGreaterThan(0.95);
    expect(bgMask![65 * w + 80]).toBe(0);

    // 2. Click emerald hat inside subject -> isolates just the hat, leaving lower face/body at 0
    const hatMask = await pickObjectAtPoint({
      sample: { width: w, height: h, data: fixture.data },
      docWidth: w,
      docHeight: h,
      docX: 80,
      docY: 32,
      documentId: 'doc-1',
      signal: new AbortController().signal,
      computeCutout: cutoutRunner,
    });
    expect(hatMask).not.toBeNull();
    expect(hatMask![32 * w + 80]).toBeGreaterThan(0.9);
    expect(hatMask![80 * w + 80]).toBe(0);
    expect(hatMask![10 * w + 10]).toBe(0);

    // 3. Matching-colour garments separated by skin (crimson hat y:22..44 + crimson blouse y:65..105, skin y:44..65):
    // local perimeter contrast isolates ONLY the hat rather than falling back to the whole person.
    const matchingGarments = new Uint8Array(fixture.data);
    for (let y = 20; y < 105; y += 1) {
      for (let x = 45; x < 115; x += 1) {
        const p = (y * w + x) * 4;
        const inCap = x >= 55 && x < 105 && y >= 22 && y < 42;
        const inBlouse = y >= 62;
        if (inCap || inBlouse) {
          matchingGarments[p] = 195;
          matchingGarments[p + 1] = 22;
          matchingGarments[p + 2] = 28;
        }
      }
    }
    const capOnlyMask = await pickObjectAtPoint({
      sample: { width: w, height: h, data: matchingGarments },
      docWidth: w,
      docHeight: h,
      docX: 80,
      docY: 30,
      documentId: 'doc-2',
      signal: new AbortController().signal,
      computeCutout: cutoutRunner,
    });
    expect(capOnlyMask).not.toBeNull();
    expect(capOnlyMask![30 * w + 80]).toBeGreaterThan(0.9);
    expect(capOnlyMask![52 * w + 80]).toBe(0);
    expect(capOnlyMask![85 * w + 80]).toBe(0);
  });

  it('rasterizes rough brush strokes with feathered ramp and exact zero beyond compact support', () => {
    const w = 200;
    const h = 150;
    const first = rasterizeRoughBrushStroke(
      [{ x: 40, y: 50 }, { x: 90, y: 50 }],
      10,
      w,
      h,
    );
    expect(first[50 * w + 65]).toBeGreaterThan(0.95);
    // Feathered shoulder should carry partial weight (0 < w < 1)
    let featheredPixels = 0;
    for (let i = 0; i < first.length; i += 1) {
      if (first[i]! > 0.05 && first[i]! < 0.95) featheredPixels += 1;
    }
    expect(featheredPixels).toBeGreaterThan(20);
    // Far corner stays strictly 0
    expect(first[140 * w + 180]).toBe(0);

    const second = rasterizeRoughBrushStroke([{ x: 140, y: 110 }], 10, w, h, first);
    expect(second[50 * w + 65]).toBeGreaterThan(0.95);
    expect(second[110 * w + 140]).toBeGreaterThan(0.9);
    expect(second[10 * w + 180]).toBe(0);
  });

  it('shows This area chip for editor selection or Point/Brush gestures, marks it with light, and writes zero History', async () => {
    const w = 160;
    const h = 120;
    const fixture = makePortraitOrProductBuffer(w, h);
    const rawSel = new Float32Array(w * h);
    for (let y = 20; y < 60; y += 1) {
      for (let x = 20; x < 70; x += 1) rawSel[y * w + x] = 1;
    }
    const selection = createSelectionFromMask(w, h, rawSel);
    const doc = { ...createBlankDocument(w, h, 'Product'), selection };

    const putImageData = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      (() => ({
        createImageData: (cw: number, ch: number) => ({
          width: cw,
          height: ch,
          data: new Uint8ClampedArray(cw * ch * 4),
        }),
        putImageData,
        clearRect: vi.fn(),
      })) as unknown as typeof HTMLCanvasElement.prototype.getContext,
    );

    act(() => {
      useEditorStore.getState().setDocument(doc);
    });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    render(
      <>
        <AskAreaComposerBar includeTools />
        <AskAreaCanvasOverlay
          active
          sampleMergedPixels={() => ({ width: w, height: h, data: fixture.data })}
          computeCutout={async () => ({ alpha: fixture.subjectAlpha, method: 'portrait' })}
        />
      </>,
    );

    // Editor selection surfaces "This area" chip and marks it with light: inside keeps its own colour under a faint
    // lift (no coral paint), outside is dimmed.
    // The photo tag carries the same words and Clear, so these read the composer chip.
    expect(document.querySelector('[data-ask-area-chip]')?.textContent).toBe(ASK_AREA_COPY.thisArea);
    expect(workspace.querySelector('[data-ask-area-wash="true"]')).not.toBeNull();
    expect(putImageData).toHaveBeenCalled();
    const firstPainted = putImageData.mock.calls[0]![0] as { data: Uint8ClampedArray; width: number };
    const paintedInsideIdx = (35 * firstPainted.width + 40) * 4;
    expect([...firstPainted.data.slice(paintedInsideIdx, paintedInsideIdx + 3)]).toEqual([255, 255, 255]);
    expect(firstPainted.data[paintedInsideIdx + 3]).toBeGreaterThan(0);
    expect(firstPainted.data[paintedInsideIdx + 3]).toBeLessThanOrEqual(12); // at most ~5 %
    const paintedOutsideIdx = (100 * firstPainted.width + 140) * 4;
    expect([...firstPainted.data.slice(paintedOutsideIdx, paintedOutsideIdx + 4)]).toEqual([0, 0, 0, 64]); // a 25 % dim

    // Removing the chip detaches the selection from Ask without writing History
    fireEvent.click(document.querySelector('[data-ask-area-chip] button')!);
    expect(screen.queryByText(ASK_AREA_COPY.thisArea)).toBeNull();
    expect(resolveActiveAskArea(useEditorStore.getState().document).ignoredDocumentSelection).toBe(true);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    // Point (armed by its chord; the composer has no Point button any more) marks the hat on one click without
    // writing History
    act(() => setAskAreaToolMode('point'));
    const pointSurface = workspace.querySelector<HTMLElement>('[data-ask-area-surface="point"]')!;
    expect(pointSurface).not.toBeNull();
    fireEvent(pointSurface, new MouseEvent('pointerdown', { button: 0, clientX: 80, clientY: 32, bubbles: true }));

    await waitFor(() => expect(document.querySelector('[data-ask-area-chip]')?.textContent).toBe(ASK_AREA_COPY.thisArea));
    expect(resolveActiveAskArea(useEditorStore.getState().document).source).toBe('ask');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('eases the mark from the brush stroke to the outline of the object it resolved to', async () => {
    const w = 40;
    const h = 30;
    const doc = createBlankDocument(w, h, 'Product');
    const stroke = new Float32Array(w * h);
    for (let y = 12; y < 16; y += 1) for (let x = 14; x < 24; x += 1) stroke[y * w + x] = 1;
    const object = new Float32Array(w * h);
    for (let y = 8; y < 22; y += 1) for (let x = 10; x < 30; x += 1) object[y * w + x] = 1;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      (() => ({
        createImageData: (cw: number, ch: number) => ({ width: cw, height: ch, data: new Uint8ClampedArray(cw * ch * 4) }),
        putImageData: vi.fn(),
        clearRect: vi.fn(),
      })) as unknown as typeof HTMLCanvasElement.prototype.getContext,
    );
    act(() => useEditorStore.getState().setDocument(doc));
    noteAskAreaBrushStroke(stroke, w, h, async () => object);
    act(() => setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: w, height: h }, stroke));
    render(<AskAreaCanvasOverlay active />);
    const objectEdge = await waitFor(() => {
      const element = workspace.querySelector<HTMLCanvasElement>('[data-ask-area-object]');
      expect(element).not.toBeNull();
      return element!;
    });
    await waitFor(() => expect(objectEdge.style.opacity).toBe('1'));
    const strokeEdge = () => workspace.querySelector<HTMLCanvasElement>('[data-ask-area-wash]')!.style.opacity;
    // Before a request: the object's outline, with the stroke itself quieter inside it.
    expect(strokeEdge()).toBe('0.4');
    expect(objectEdge.className).toContain('motion-reduce:transition-none');
    // An exact-area request (blur this, remove dust here) used the stroke: the outline goes back to the stroke.
    act(() => noteAskAreaBrushUse(stroke, 'stroke'));
    expect(strokeEdge()).toBe('1');
    expect(objectEdge.style.opacity).toBe('0');
    // An object-level request (recolour, background, lift) used the object: only the object's outline remains.
    act(() => noteAskAreaBrushUse(stroke, 'object'));
    expect(strokeEdge()).toBe('0');
    expect(objectEdge.style.opacity).toBe('1');
  });

  it('keeps the brush stroke as the mark when the object does not hold it', async () => {
    const w = 40;
    const h = 30;
    const doc = createBlankDocument(w, h, 'Product');
    const stroke = new Float32Array(w * h);
    for (let y = 12; y < 16; y += 1) for (let x = 2; x < 38; x += 1) stroke[y * w + x] = 1;
    const object = new Float32Array(w * h);
    for (let y = 8; y < 22; y += 1) for (let x = 16; x < 22; x += 1) object[y * w + x] = 1;
    const resolve = vi.fn(async () => object);
    act(() => useEditorStore.getState().setDocument(doc));
    noteAskAreaBrushStroke(stroke, w, h, resolve);
    act(() => setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: w, height: h }, stroke));
    render(<AskAreaCanvasOverlay active />);
    await waitFor(() => expect(resolve).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(workspace.querySelector('[data-ask-area-object]')).toBeNull();
    expect(workspace.querySelector<HTMLCanvasElement>('[data-ask-area-wash]')!.style.opacity).toBe('1');
  });

  it('draws no mark over a draft (its edge read as a halo on the result), and the wash returns on Discard', () => {
    const w = 40;
    const h = 30;
    const doc = createBlankDocument(w, h, 'Product');
    const mask = new Float32Array(w * h);
    for (let y = 10; y < 20; y += 1) for (let x = 10; x < 30; x += 1) mask[y * w + x] = 1;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      (() => ({
        createImageData: (cw: number, ch: number) => ({ width: cw, height: ch, data: new Uint8ClampedArray(cw * ch * 4) }),
        putImageData: vi.fn(),
        clearRect: vi.fn(),
      })) as unknown as typeof HTMLCanvasElement.prototype.getContext,
    );
    act(() => useEditorStore.getState().setDocument(doc));
    act(() => setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: w, height: h }, mask));
    try {
      act(() => publishCanvasDraftPresence(true));
      render(<AskAreaCanvasOverlay active />);
      expect(workspace.querySelector('[data-ask-area-wash]')).toBeNull();
      act(() => publishCanvasDraftPresence(false));
      expect(workspace.querySelector('[data-ask-area-wash]')?.getAttribute('data-ask-area-wash')).toBe('true');
    } finally {
      act(() => publishCanvasDraftPresence(false));
    }
  });

  it('keeps a selection as an outline once an edit is kept under it, so the wash never tints the kept result; a new selection washes again', () => {
    const w = 40;
    const h = 30;
    const box = (x0: number) => {
      const raw = new Float32Array(w * h);
      for (let y = 10; y < 20; y += 1) for (let x = x0; x < x0 + 10; x += 1) raw[y * w + x] = 1;
      return createSelectionFromMask(w, h, raw);
    };
    const doc = { ...createBlankDocument(w, h, 'Product'), selection: box(10) };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      (() => ({
        createImageData: (cw: number, ch: number) => ({ width: cw, height: ch, data: new Uint8ClampedArray(cw * ch * 4) }),
        putImageData: vi.fn(),
        clearRect: vi.fn(),
      })) as unknown as typeof HTMLCanvasElement.prototype.getContext,
    );
    act(() => useEditorStore.getState().setDocument(doc));
    render(<AskAreaCanvasOverlay active />);
    const wash = () => workspace.querySelector('[data-ask-area-wash]')?.getAttribute('data-ask-area-wash');
    expect(wash()).toBe('true');
    // A kept “lift this” publishes the next revision with the same selection.
    const kept = { ...doc, revision: doc.revision + 1, layers: [...doc.layers] };
    act(() => useEditorStore.getState().setDocument(kept));
    expect(wash()).toBe('outline');
    act(() => useEditorStore.getState().setDocument({ ...kept, selection: box(22) }));
    expect(wash()).toBe('true');
  });

  it('marks a box from the keyboard: arrows place and move it, Shift+arrows resize it, Enter marks it', () => {
    const w = 100;
    const h = 50;
    const doc = createBlankDocument(w, h, 'Product');
    act(() => useEditorStore.getState().setDocument(doc));
    act(() => setAskAreaToolMode('brush'));
    render(<AskAreaCanvasOverlay active />);
    const surface = workspace.querySelector<HTMLElement>('[data-ask-area-surface="brush"]')!;
    expect(surface.tabIndex).toBe(0);
    expect(surface.getAttribute('aria-label')).toBe(ASK_AREA_COPY.keyboardMark);
    surface.focus();
    fireEvent.keyDown(surface, { key: 'ArrowRight' }); // places the centred box (33,17 33×17)
    fireEvent.keyDown(surface, { key: 'ArrowRight' }); // moves it 2 px right
    fireEvent.keyDown(surface, { key: 'ArrowDown', shiftKey: true }); // 2 px taller
    expect(workspace.querySelector('[data-ask-area-keyboard-rect] rect')?.getAttribute('x')).toBe('35');
    fireEvent.keyDown(surface, { key: 'Enter' });
    const marked = resolveActiveAskArea(useEditorStore.getState().document);
    expect(marked.source).toBe('ask');
    const at = (x: number, y: number) => marked.featheredMask![y * w + x]!;
    expect(at(36, 18)).toBe(1);
    expect(at(67, 35)).toBe(1);
    expect(at(34, 18)).toBe(0);
    expect(at(36, 37)).toBe(0);
    expect(getAskAreaRawState().toolMode).toBe('idle');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('refuses a one-click subject confirmation that finds no clean edge instead of applying the rough disc', async () => {
    const w = 120;
    const h = 90;
    const flat = new Uint8Array(w * h * 4).fill(180);
    for (let i = 3; i < flat.length; i += 4) flat[i] = 255;
    const noCutout = async () => null;
    const refusedCallback = vi.fn();
    const pick = (onFallbackRefused?: () => void) => pickObjectAtPoint({
      sample: { width: w, height: h, data: flat }, docWidth: w, docHeight: h, docX: 60, docY: 45,
      documentId: 'flat', signal: new AbortController().signal, computeCutout: noCutout,
      ...(onFallbackRefused ? { onFallbackRefused } : {}),
    });
    expect(await pick()).not.toBeNull();
    expect(await pick(refusedCallback)).toBeNull();
    expect(refusedCallback).toHaveBeenCalledTimes(1);

    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      (() => ({
        createImageData: (cw: number, ch: number) => ({ width: cw, height: ch, data: new Uint8ClampedArray(cw * ch * 4) }),
        putImageData: vi.fn(),
        clearRect: vi.fn(),
      })) as unknown as typeof HTMLCanvasElement.prototype.getContext,
    );
    act(() => useEditorStore.getState().setDocument(createBlankDocument(w, h, 'Flat')));
    const onCompleted = vi.fn();
    const unsubscribe = subscribeAskAreaPendingRequestComplete(onCompleted);
    render(
      <>
        <AskAreaComposerBar />
        <AskAreaCanvasOverlay active sampleMergedPixels={() => ({ width: w, height: h, data: flat })} computeCutout={noCutout} />
      </>,
    );
    act(() => beginAskAreaPendingRequest({ key: 'bg-1', text: 'replace the background with white', prompt: 'Click the subject', mode: 'point' }));
    const surface = workspace.querySelector<HTMLElement>('[data-ask-area-surface="point"]')!;
    fireEvent(surface, new MouseEvent('pointerdown', { button: 0, clientX: 60, clientY: 45, bubbles: true }));
    await waitFor(() => expect(getAskAreaRawState().toolMode).toBe('brush'));
    expect(onCompleted).not.toHaveBeenCalled();
    expect(getAskAreaRawState().pendingRequest).toMatchObject({ key: 'bg-1', mode: 'brush', prompt: ASK_AREA_COPY.subjectNotSeparated });
    expect(resolveActiveAskArea(useEditorStore.getState().document).source).not.toBe('ask');
    expect(screen.getByText(ASK_AREA_COPY.pendingDragHint(ASK_AREA_COPY.subjectNotSeparated))).toBeTruthy();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    unsubscribe();
  });

  it('points at a local lighting area without asking a subject finder to select it', () => {
    const doc = createBlankDocument(200, 150, 'Room');
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    act(() => useEditorStore.getState().setDocument(doc));
    const sample = vi.fn(() => null);
    const completed = vi.fn();
    const unsubscribe = subscribeAskAreaPendingRequestComplete(completed);
    render(<AskAreaCanvasOverlay active sampleMergedPixels={sample} />);
    act(() => beginAskAreaPendingRequest({ key: 'cast', text: 'fix the colour cast', prompt: '', mode: 'point', pointTarget: 'area' }));
    const surface = workspace.querySelector<HTMLElement>('[data-ask-area-surface="point"]')!;
    fireEvent(surface, new MouseEvent('pointerdown', { button: 0, clientX: 50, clientY: 40, bubbles: true }));
    expect(sample).not.toHaveBeenCalled();
    expect(completed).toHaveBeenCalledOnce();
    const mask = resolveActiveAskArea(doc).featheredMask!;
    expect(mask[40 * doc.width + 50]).toBe(1);
    expect(mask[90 * doc.width + 150]).toBe(0);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    unsubscribe();
  });

  // Point is no longer a composer button (the photo answers clicks without arming it); Brush is the one tool left.
  it.each([ASK_AREA_COPY.brushToolLabel])('Escape from %s cancels manual marking and returns focus to the canvas', (name) => {
    workspace.tabIndex = -1;
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Photo'));
    const composerRef = createRef<HTMLTextAreaElement>();
    render(<>
      <textarea ref={composerRef} aria-label="Ask composer" />
      <AskAreaComposerBar includeTools />
      <AskAreaCanvasOverlay active returnManualMarkingFocusToCanvas composerRef={composerRef} />
    </>);

    const control = screen.getByRole('button', { name });
    control.focus();
    fireEvent.click(control);
    expect(control.getAttribute('aria-pressed')).toBe('true');
    expect(fireEvent.keyDown(control, { key: 'Escape' })).toBe(false);
    expect(control.getAttribute('aria-pressed')).toBe('false');
    expect(document.activeElement).toBe(workspace);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('spells the brush chord in glyphs on a Mac, like the menus and the shortcuts sheet', async () => {
    const platform = vi.spyOn(window.navigator, 'platform', 'get').mockReturnValue('MacIntel');
    try {
      useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Photo'));
      render(<AskAreaComposerBar includeTools />);
      fireEvent.focus(screen.getByRole('button', { name: ASK_AREA_COPY.brushToolLabel }));
      expect((await screen.findByRole('tooltip')).textContent).toMatch(/\(⇧⌘B\)$/);
    } finally {
      platform.mockRestore();
    }
  });

  it.each([
    [ASK_AREA_COPY.brushToolLabel, 'Meta+Shift+B Control+Shift+B'],
  ])('%s names its chord and takes the Ask hue when on', async (name, keys) => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Photo'));
    render(<AskAreaComposerBar includeTools />);
    const control = screen.getByRole('button', { name });
    expect(control.getAttribute('aria-keyshortcuts')).toBe(keys);
    // The chord is named in the tool's own tooltip (no native title as well, which would show a second one).
    expect(control.getAttribute('title')).toBeNull();
    fireEvent.focus(control);
    expect((await screen.findByRole('tooltip')).textContent).toMatch(/\((⌘⇧|Ctrl\+Shift\+)[OB]\)$/);
    fireEvent.blur(control);
    expect(control.className).not.toContain('var(--ask)');
    fireEvent.click(control);
    expect(control.getAttribute('aria-pressed')).toBe('true');
    // On, it is tinted and edged in the Ask hue alone: the composer round it is coral, so the pill never adds the blue accent.
    expect(control.className).toContain('shadow-[inset_0_0_0_1px_var(--ask)]');
    expect(control.className).not.toMatch(/accent/u);
    fireEvent.click(control);
  });

  it.each([ASK_AREA_COPY.brushToolLabel])(
    '%s says why it is unavailable while typing, by tooltip and by name, and does not toggle',
    async (label) => {
      useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Photo'));
      render(<AskAreaComposerTools disabled />);
      const control = screen.getByRole('button', { name: `${label}. ${ASK_AREA_COPY.toolsWaitForTyping}` });
      // Focusable and aria-disabled, not native disabled: a native disabled button never opens its tooltip.
      expect(control.hasAttribute('disabled')).toBe(false);
      expect(control.getAttribute('aria-disabled')).toBe('true');
      fireEvent.focus(control);
      expect((await screen.findByRole('tooltip')).textContent).toContain(ASK_AREA_COPY.toolsWaitForTyping);
      fireEvent.click(control);
      expect(getAskAreaRawState().toolMode).toBe('idle');
    },
  );

  it('names the finder as the reason while an object is being found, over typing, and keeps the on tool\'s tooltip shut', async () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Photo'));
    act(() => { setAskAreaToolMode('point'); setAskAreaFinding(true); });
    render(<AskAreaComposerTools disabled />);
    const brush = screen.getByRole('button', { name: `${ASK_AREA_COPY.brushToolLabel}. ${ASK_AREA_COPY.toolsWaitForFinder}` });
    expect(brush.getAttribute('aria-disabled')).toBe('true');
    fireEvent.focus(brush);
    expect((await screen.findByRole('tooltip')).textContent).toContain(ASK_AREA_COPY.toolsWaitForFinder);
    fireEvent.click(brush);
    expect(getAskAreaRawState().toolMode).toBe('point');
    fireEvent.blur(brush);
    // Brush on: no tooltip layer may open on it, or it would take the Escape that cancels marking.
    act(() => setAskAreaToolMode('brush'));
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
    fireEvent.focus(brush);
    fireEvent.pointerEnter(brush);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('completes a pending part request in one drag gesture and cancels back to Ask on Escape', () => {
    const w = 200;
    const h = 150;
    const doc = createBlankDocument(w, h, 'Portrait');
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      (() => ({
        createImageData: (cw: number, ch: number) => ({
          width: cw,
          height: ch,
          data: new Uint8ClampedArray(cw * ch * 4),
        }),
        putImageData: vi.fn(),
        clearRect: vi.fn(),
      })) as unknown as typeof HTMLCanvasElement.prototype.getContext,
    );
    act(() => {
      useEditorStore.getState().setDocument(doc);
    });
    const composerRef = createRef<HTMLTextAreaElement>();
    const onCompleted = vi.fn();
    const unsubscribe = subscribeAskAreaPendingRequestComplete(onCompleted);

    render(
      <>
        <textarea ref={composerRef} aria-label="Ask composer" />
        <AskAreaComposerBar />
        <AskAreaCanvasOverlay active returnManualMarkingFocusToCanvas composerRef={composerRef} />
      </>,
    );

    act(() => {
      beginAskAreaPendingRequest({
        key: 'req-1',
        text: 'sharpen the eyes',
        prompt: 'Drag over the eyes',
      });
    });

    expect(screen.getByText('Drag over the eyes · Esc to cancel')).toBeTruthy();
    expect(workspace.querySelector('[data-ask-area-surface="brush"]')).not.toBeNull();

    // Escape cancels back to Ask and focuses the composer without completing the request
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(getAskAreaRawState().toolMode).toBe('idle');
    expect(getAskAreaRawState().pendingRequest).toBeNull();
    expect(document.activeElement).toBe(composerRef.current);
    expect(onCompleted).not.toHaveBeenCalled();

    // Re-arm and perform a single drag over the eyes -> completes in one gesture
    act(() => {
      beginAskAreaPendingRequest({
        key: 'req-1',
        text: 'sharpen the eyes',
        prompt: 'Drag over the eyes',
      });
    });
    const surface = workspace.querySelector<HTMLElement>('[data-ask-area-surface="brush"]')!;
    fireEvent(
      surface,
      Object.assign(new MouseEvent('pointerdown', { button: 0, clientX: 60, clientY: 55, bubbles: true }), { pointerId: 1 }),
    );
    fireEvent(
      surface,
      Object.assign(new MouseEvent('pointermove', { button: 0, clientX: 130, clientY: 55, bubbles: true }), { pointerId: 1 }),
    );
    fireEvent(
      surface,
      Object.assign(new MouseEvent('pointerup', { button: 0, clientX: 130, clientY: 55, bubbles: true }), { pointerId: 1 }),
    );

    expect(getAskAreaRawState().toolMode).toBe('idle');
    expect(getAskAreaRawState().pendingRequest).toBeNull();
    expect(onCompleted).toHaveBeenCalledTimes(1);
    expect(onCompleted).toHaveBeenCalledWith({
      key: 'req-1',
      text: 'sharpen the eyes',
      prompt: 'Drag over the eyes',
    });
    const resolved = resolveActiveAskArea(useEditorStore.getState().document);
    expect(resolved.hasArea).toBe(true);
    expect(resolved.source).toBe('ask');
    expect(resolved.featheredMask![55 * w + 95]).toBeGreaterThan(0.95);
    expect(resolved.featheredMask![140 * w + 190]).toBe(0);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    unsubscribe();
  });
});
