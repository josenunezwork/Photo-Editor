// @vitest-environment jsdom
// The mark's menu on the photo: where it sits, when it shows, what it offers, and the hover link with the composer chip.
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { beforeAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { publishCanvasDraftPresence } from '@/lib/shell/canvasDraftPresence';
import { useEditorStore } from '@/state/editorStore';
import { askAreaTagAnchor, askAreaTagPlacement } from './askAreaAnchor';
import { ASK_AREA_COPY } from './askAreaCopy';
import { preloadAskMarkMenu } from '@/ui/automation/agentRun/creative/partner/area/AskAreaComposerBar';

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
beforeAll(() => Promise.all([preloadAskMarkMenu()]));

vi.mock('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient', () => ({
  runPointObjectWorker: vi.fn(), preparePointObjectWorker: vi.fn(() => true), warmPointObjectWorker: vi.fn(async () => undefined),
}));
vi.mock('@/ui/canvas/segmentation-lazy/askObjectSelector', () => ({
  selectAskObject: vi.fn(), warmAskObjectSelector: vi.fn(async () => false), declineAskObjectSelector: vi.fn(),
  askObjectSelectorDeclined: () => false,
}));
vi.mock('@/ui/canvas/segmentation-lazy/promptSegmentationClient', () => ({
  promptSegmentationClient: () => ({ prepare: vi.fn(async () => ({ ok: false, reason: 'cpu-only' })) }),
}));

const { AskAreaCanvasOverlay } = await import('./AskAreaCanvasOverlay');
const { AskAreaComposerBar } = await import('./AskAreaComposerBar');
const { setAskAreaLinked } = await import('./askAreaLink');
const { getAskAreaRawState, resetAskAreaState, resetMarkedAskAreaMemory, setAskAreaToolMode, setAskMarkedArea } = await import('./askAreaState');
const { ASK_AREA_CONTEXT_EVENT, getAskAreaBrushSign, provideAskAreaMenuHandlers, resetAskAreaMenuForTests } = await import('./askAreaMenu');

const W = 100, H = 50;

/** A filled box of weight 1 in an otherwise empty mask. */
function boxMask(width: number, height: number, x0: number, y0: number, x1: number, y1: number): Float32Array {
  const mask = new Float32Array(width * height);
  for (let y = y0; y <= y1; y += 1) mask.fill(1, y * width + x0, y * width + x1 + 1);
  return mask;
}

describe('askAreaTagAnchor', () => {
  it('seats the tag on the top row of a blob, at the middle of that row', () => {
    expect(askAreaTagAnchor(boxMask(W, H, 20, 10, 59, 30), W, H)).toEqual({ x: 40, y: 10 });
  });

  it('follows the top band, not the whole mark: a narrow peak on a wide base seats on the peak', () => {
    const mask = boxMask(200, 200, 10, 100, 189, 199);
    for (let y = 20; y < 100; y += 1) mask.fill(1, y * 200 + 150, y * 200 + 161);
    expect(askAreaTagAnchor(mask, 200, 200)).toEqual({ x: 155.5, y: 20 });
  });

  it('two peaks of one height seat on a peak, never on the gap between them', () => {
    const mask = boxMask(W, H, 10, 10, 19, 40);
    for (let y = 10; y <= 40; y += 1) mask.fill(1, y * W + 70, y * W + 80);
    const anchor = askAreaTagAnchor(mask, W, H)!;
    expect(mask[10 * W + Math.floor(anchor.x)]).toBe(1);
  });

  it('samples a large mask on a grid and stays within one step of the true edge', () => {
    const anchor = askAreaTagAnchor(boxMask(2048, 1024, 400, 300, 1199, 800), 2048, 1024)!;
    expect(Math.abs(anchor.y - 300)).toBeLessThanOrEqual(4);
    expect(Math.abs(anchor.x - 800)).toBeLessThanOrEqual(4);
  });

  it('answers null for an empty mask and for one of the wrong size', () => {
    expect(askAreaTagAnchor(new Float32Array(W * H), W, H)).toBeNull();
    expect(askAreaTagAnchor(new Float32Array(10), W, H)).toBeNull();
  });
});

describe('askAreaTagPlacement', () => {
  const workspace = { width: 800, height: 600 };

  it('flips below the edge when the mark touches the top of the workspace', () => {
    expect(askAreaTagPlacement({ x: 40, y: 0 }, { zoom: 2, panX: 100, panY: 0 }, workspace, 90))
      .toEqual({ left: 135, top: 10, below: true, stemX: 45 });
  });
});

describe('AskAreaPhotoTag', () => {
  let workspace: HTMLElement;

  beforeEach(() => {
    resetAskAreaState();
    resetMarkedAskAreaMemory();
    workspace = document.createElement('div');
    workspace.id = 'canvas-workspace';
    document.body.append(workspace);
    act(() => useEditorStore.setState({ viewport: { ...useEditorStore.getState().viewport, zoom: 2, panX: 30, panY: 100 } }));
    vi.stubGlobal('Worker', class {});
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  });

  afterEach(() => {
    cleanup();
    workspace.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    act(() => publishCanvasDraftPresence(false));
    setAskAreaLinked(null);
    resetAskAreaState();
    act(() => resetAskAreaMenuForTests());
    act(() => useEditorStore.getState().setDocument(null));
  });

  /** Ask open on a photo with a box marked on it: the overlay on the photo and the composer's area bar. */
  function renderMarked(options: { readonly overlay?: boolean } = {}) {
    const doc = createBlankDocument(W, H, 'Photo');
    act(() => useEditorStore.getState().setDocument(doc));
    act(() => setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: W, height: H }, boxMask(W, H, 20, 10, 59, 30)));
    render(<>
      <textarea data-ask-composer="true" aria-label="Ask composer" />
      <AskAreaComposerBar />
      {options.overlay === false ? null : <AskAreaCanvasOverlay active />}
    </>);
    return doc;
  }
  const tag = () => workspace.querySelector<HTMLElement>('[data-ask-area-tag]');
  const pill = () => workspace.querySelector<HTMLElement>('[data-ask-area-tag-pill]')!;
  const chip = () => document.querySelector<HTMLElement>('[data-ask-area-chip]')!;
  const section = () => workspace.querySelector<HTMLElement>('[data-ask-area-overlay]')!;

  const row = (name: string) => pill().querySelector<HTMLElement>(`[data-ask-area-tag-row="${name}"]`);
  const brush = (sign: string) => pill().querySelector<HTMLElement>(`[data-ask-area-tag-brush="${sign}"]`)!;

  it('a mark covering most of the photo leads with "Mark less", which arms the brush to take away', () => {
    const doc = renderMarked();
    act(() => setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: W, height: H }, boxMask(W, H, 0, 5, 99, 44)));
    const first = pill().querySelector<HTMLElement>('[data-ask-area-tag-row]')!;
    expect(first.textContent).toBe(ASK_AREA_COPY.menuMarkLess);
    fireEvent.click(first);
    expect(getAskAreaRawState().toolMode).toBe('brush');
    expect(getAskAreaBrushSign()).toBe('take-away');
  });

  it('+ and − arm the brush to add and to take away, and the tag then shows the one-line brush hint', () => {
    renderMarked();
    act(() => { provideAskAreaMenuHandlers({ onJob: vi.fn(), onMore: vi.fn() }); });
    expect(pill().querySelector('[data-ask-area-tag-hint]')).toBeNull();
    fireEvent.click(brush('add'));
    expect(getAskAreaRawState().toolMode).toBe('brush');
    expect(getAskAreaBrushSign()).toBe('add');
    expect(brush('add').getAttribute('aria-pressed')).toBe('true');
    expect(pill().querySelector('[data-ask-area-tag-hint]')!.textContent).toBe('[ ] size · Esc finishes');
    expect(pill().querySelectorAll('[data-ask-area-tag-row]')).toHaveLength(0);
    fireEvent.click(brush('take-away'));
    expect(getAskAreaRawState().toolMode).toBe('brush');
    expect(getAskAreaBrushSign()).toBe('take-away');
    expect(brush('take-away').getAttribute('aria-pressed')).toBe('true');
    expect(brush('add').getAttribute('aria-pressed')).toBe('false');
    // The armed sign again puts the brush down, and the next brush adds.
    fireEvent.click(brush('take-away'));
    expect(getAskAreaRawState().toolMode).toBe('idle');
    expect(getAskAreaBrushSign()).toBe('add');
    expect(row('remove')).not.toBeNull();
  });

  it('a right-click on the mark is taken by Ask, and "Pick Layer…" is last only with more than one layer there', () => {
    renderMarked();
    const rightClick = (x: number, y: number, layerIds: string[]) => {
      const pickLayer = vi.fn();
      const event = new CustomEvent(ASK_AREA_CONTEXT_EVENT, { cancelable: true, detail: { documentId: useEditorStore.getState().document!.id, x, y, layerIds, pickLayer } });
      let passed = true;
      act(() => { passed = window.dispatchEvent(event); });
      return { taken: !passed, pickLayer };
    };
    expect(rightClick(30, 20, ['a']).taken).toBe(true);
    expect(row('pick-layer')).toBeNull();
    const two = rightClick(30, 20, ['a', 'b']);
    expect(two.taken).toBe(true);
    expect([...pill().querySelectorAll('[data-ask-area-tag-row]')].at(-1)).toBe(row('pick-layer'));
    fireEvent.click(row('pick-layer')!);
    expect(two.pickLayer).toHaveBeenCalledTimes(1);
    expect(row('pick-layer')).toBeNull();
    // Off the mark, the mounted overlay marks the object there (look3 H3), so the canvas's layer picker stays shut.
    expect(rightClick(90, 45, ['a', 'b']).taken).toBe(true);
  });

  it('a disabled tag answers no click', () => {
    const doc = createBlankDocument(W, H, 'Photo');
    act(() => useEditorStore.getState().setDocument(doc));
    act(() => setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: W, height: H }, boxMask(W, H, 20, 10, 59, 30)));
    render(<><AskAreaComposerBar disabled /><AskAreaCanvasOverlay active /></>);
    fireEvent.click(brush('add'));
    expect(getAskAreaRawState().toolMode).toBe('idle');
    fireEvent.click(pill().querySelector('[data-ask-area-tag-remove]')!);
    expect(getAskAreaRawState().entry).not.toBeNull();
    expect(brush('add').getAttribute('aria-disabled')).toBe('true');
  });

  it('sticks to the photo through pan and zoom', () => {
    renderMarked();
    act(() => useEditorStore.setState({ viewport: { ...useEditorStore.getState().viewport, zoom: 4, panX: 0, panY: 200 } }));
    expect(tag()!.style.transform).toBe('translate(40px, 208px)');
  });

  it('is not shown while Point is on, while a draft shows, or when the photo is not drawing the mark', () => {
    renderMarked();
    act(() => setAskAreaToolMode('point'));
    expect(tag()).toBeNull();
    act(() => setAskAreaToolMode('idle'));
    expect(tag()).not.toBeNull();
    act(() => publishCanvasDraftPresence(true));
    expect(tag()).toBeNull();
    act(() => publishCanvasDraftPresence(false));
    expect(tag()).not.toBeNull();
    cleanup();
    resetAskAreaState();
    renderMarked({ overlay: false });
    expect(chip()).not.toBeNull();
    expect(tag()).toBeNull();
  });

  it('× on the tag clears the mark and hands focus to the composer', () => {
    renderMarked();
    const composer = document.querySelector<HTMLTextAreaElement>('textarea[data-ask-composer="true"]')!;
    fireEvent.click(pill().querySelector('[data-ask-area-tag-remove]')!);
    expect(getAskAreaRawState().entry).toBeNull();
    expect(tag()).toBeNull();
    expect(document.querySelector('[data-ask-area-chip]')).toBeNull();
    expect(document.activeElement).toBe(composer);
  });

  it('the overlay section registers itself through its ref: the tag shows only because of it', async () => {
    renderMarked();
    expect(tag()).not.toBeNull();
    const { useAskAreaLinkSection } = await import('./askAreaLink');
    let registered: HTMLElement | null = null;
    function Probe() { registered = useAskAreaLinkSection(); return null; }
    render(<Probe />);
    expect(registered).toBe(section());
    // The overlay is the only place that binds the section: its source must keep the ref on the <section>.
    const source = readFileSync('src/ui/automation/agentRun/creative/partner/area/AskAreaCanvasOverlay.tsx', 'utf8');
    expect(source).toMatch(/<section[^>]*\bref=\{bindAskAreaLinkSection\}/s);
  });

  it('a chip cleared under the pointer does not leave the link on for the next mark', () => {
    const doc = renderMarked();
    fireEvent.pointerEnter(chip());
    fireEvent.click(chip().querySelector('button')!);
    expect(getAskAreaRawState().entry).toBeNull();
    act(() => setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: W, height: H }, boxMask(W, H, 20, 10, 59, 30)));
    expect(section().hasAttribute('data-ask-area-linked')).toBe(false);
    expect(pill().dataset.askAreaTagLinked).toBeUndefined();
  });
});
