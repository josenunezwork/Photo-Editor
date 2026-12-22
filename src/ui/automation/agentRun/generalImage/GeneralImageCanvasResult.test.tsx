// @vitest-environment jsdom
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import type { ReactElement } from 'react';
import { act, cleanup, fireEvent, render as baseRender, screen, within, waitFor } from '@testing-library/react';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ASK_ARIA_KEYS, askKeyTitle } from '@/lib/shell/askKeys';
import { canvasDraftPresent } from '@/lib/shell/canvasDraftPresence';
import { createBlankDocument } from '@/model/Document';
import { ENERGY_LEAVE_MS } from '@/ui/primitives/energyEdge';
import { useEditorStore } from '@/state/editorStore';
import * as generalImageCanvasHost from '@/ui/canvas/agent/generalImage/generalImageCanvasHost';
import * as generalImageLivePreview from '@/ui/canvas/agent/generalImage/generalImageLivePreview';
import { GeneralImageCanvasProgress, GeneralImageCanvasResult, generalImageCanvasResultFrame, generalImageRegionFrame, type GeneralImageCanvasReview, type GeneralImageCanvasResultProps } from './GeneralImageCanvasResult';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as COPY } from './generalImageCanvasResultCopy';
import { ASK_REFINE_ROW_COPY } from '@/ui/automation/agentRun/creative/partner/askRefineRowCopy';
import { ASK_RESULT_BAR_COPY } from '@/ui/automation/agentRun/creative/partner/askResultBarCopy';

// The app root supplies the one tooltip provider; a test mounts the component under one too.

/** The words the tooltip on `element` shows once it takes focus. */
async function tipOf(element: Element, via: 'focus' | 'pointer' = 'focus'): Promise<string> {
  const closeAll = async () => {
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
  };
  await closeAll();
  // A button takes focus; a plain label or dot is reached by the pointer (no pointerLeave: jsdom has no layout, which
  // Radix's exit-side maths needs).
  if (element.tagName === 'BUTTON' && via === 'focus') act(() => { (element as HTMLElement).focus(); }); else fireEvent.pointerMove(element, { pointerType: 'mouse' });
  const text = (await screen.findByRole('tooltip')).textContent ?? '';
  await closeAll();
  if (element.tagName === 'BUTTON') act(() => { (element as HTMLElement).blur(); });
  return text;
}

const render = (ui: ReactElement) => baseRender(ui, { wrapper: TooltipProvider });

const pixels = { width: 2, height: 1, rgbaBase64: 'AAAA/wAAAP8=' };
let workspace: HTMLElement;

function show(overrides: Partial<GeneralImageCanvasResultProps> = {}) {
  const doc = createBlankDocument(200, 100, 'Product');
  act(() => useEditorStore.setState({ document: doc, viewport: { zoom: 2, panX: 30, panY: 40 } }));
  const props: GeneralImageCanvasResultProps = { candidateId: 'candidate-1', pixels, documentId: doc.id, keepLabel: COPY.keep, busy: false,
    onKeep: vi.fn(), onTryAgain: vi.fn(), onDiscard: vi.fn(), ...overrides };
  return { props, doc, view: render(<GeneralImageCanvasResult {...props} />) };
}

beforeEach(() => {
  workspace = document.createElement('div'); workspace.id = 'canvas-workspace'; document.body.append(workspace);
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:result'), revokeObjectURL: vi.fn() }));
});
afterEach(() => { cleanup(); workspace.remove(); vi.unstubAllGlobals(); act(() => useEditorStore.setState({ document: null })); });

describe('GeneralImageCanvasResult (ASK3)', () => {
  it('keeps the current image painted until its replacement decodes, then swaps without a second wipe', async () => {
    const { props, view } = show();
    const previous = screen.getByAltText(COPY.resultAlt);
    let finishDecode!: () => void;
    const decode = vi.fn(() => new Promise<void>(resolve => { finishDecode = resolve; }));
    Object.defineProperty(HTMLImageElement.prototype, 'decode', { configurable: true, value: decode });
    vi.mocked(URL.createObjectURL).mockReturnValueOnce('blob:next');
    try {
      view.rerender(<GeneralImageCanvasResult {...props} candidateId="candidate-2" pixels={{ ...pixels }} />);
      expect(screen.getByAltText(COPY.resultAlt)).toBe(previous);
      expect(screen.getByRole('button', { name: props.keepLabel! }).getAttribute('aria-disabled')).toBe('true');
      expect(decode).toHaveBeenCalledOnce();
      await act(async () => finishDecode());
      expect(screen.getByAltText(COPY.resultAlt)).toHaveProperty('src', 'blob:next');
      expect(workspace.querySelector('[data-general-image-reveal="settled"]')).not.toBeNull();
      expect(screen.getByRole('button', { name: props.keepLabel! }).getAttribute('aria-disabled')).toBeNull();
    } finally {
      Reflect.deleteProperty(HTMLImageElement.prototype, 'decode');
    }
  });

  it('labels drafts at actual size and above without claiming native detail', () => {
    show();
    expect(screen.getByText(COPY.draftResolution)).toBeTruthy();
    act(() => useEditorStore.setState({ viewport: { zoom: 1, panX: 0, panY: 0 } }));
    expect(screen.getByText(COPY.draftResolution)).toBeTruthy();
    act(() => useEditorStore.setState({ viewport: { zoom: 0.5, panX: 0, panY: 0 } }));
    expect(screen.queryByText(COPY.draftResolution)).toBeNull();
  });

  it('does not label full-resolution previews as drafts when zoomed to actual size or above', () => {
    const fullBytes = new Uint8Array(200 * 100 * 4).fill(255);
    let binary = '';
    for (let i = 0; i < fullBytes.length; i += 0x8000) {
      binary += String.fromCharCode(...fullBytes.subarray(i, i + 0x8000));
    }
    show({ pixels: { width: 200, height: 100, rgbaBase64: btoa(binary) } });
    expect(screen.queryByText(COPY.draftResolution)).toBeNull();
    act(() => useEditorStore.setState({ viewport: { zoom: 1, panX: 0, panY: 0 } }));
    expect(screen.queryByText(COPY.draftResolution)).toBeNull();
  });

  it('projects a document rectangle with the editor viewport', () => {
    expect(generalImageCanvasResultFrame({ zoom: 0.5, panX: 12, panY: -8 }, { width: 400, height: 300 })).toEqual({ left: 12, top: -8, width: 200, height: 150 });
  });

  it('draws the result over the photo inside the canvas area and follows pan and zoom', () => {
    show();
    const layer = workspace.querySelector<HTMLElement>('[data-general-image-canvas-result="candidate-1"]')!;
    expect(layer).not.toBeNull();
    // The layer itself never takes the pointer: the canvas underneath keeps working.
    expect(layer.className).toContain('pointer-events-none');
    const frame = layer.querySelector('img')!.parentElement!;
    expect(frame.style.left).toBe('30px'); expect(frame.style.top).toBe('40px');
    expect(frame.style.width).toBe('400px'); expect(frame.style.height).toBe('200px');
    act(() => useEditorStore.setState({ viewport: { zoom: 1, panX: 5, panY: 6 } }));
    expect(frame.style.left).toBe('5px'); expect(frame.style.width).toBe('200px');
  });

  it('shows the full result first and starts comparison at the far edge', () => {
    show();
    const image = screen.getByAltText(COPY.resultAlt);
    expect(image.style.clipPath).toBe('inset(0 0 0 0%)');
    expect(image.className).toContain('checkerboard');
    // One compare: the divider rests on the photo's left edge from the start.
    const slider = screen.getByRole('slider', { name: COPY.slider });
    expect(slider.getAttribute('aria-valuenow')).toBe('0');
    fireEvent.keyDown(slider, { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyDown(slider, { key: 'ArrowRight', shiftKey: true });
    expect(slider.getAttribute('aria-valuenow')).toBe('20');
    expect(image.style.clipPath).toBe('inset(0 0 0 20%)');
  });

  it('shows Before by a click or a key press, and never Keeps while Before is shown', () => {
    const { props, view } = show();
    const before = screen.getByRole('button', { name: COPY.before });
    const image = screen.getByAltText(COPY.resultAlt);
    const keep = screen.getByRole('button', { name: COPY.keep });
    expect(canvasDraftPresent()).toBe(true);
    for (const key of [' ', 'Enter']) {
      // A short press toggles: the photo stays shown until the next press puts the result back.
      fireEvent.keyDown(before, { key });
      fireEvent.keyUp(before, { key });
      expect(image.style.clipPath).toBe('inset(0 0 0 100%)');
      expect(before.getAttribute('aria-pressed')).toBe('true');
      expect(document.querySelector('[data-general-image-reveal] [data-before-pill]')!.textContent).toBe('Before');
      expect(keep.getAttribute('aria-disabled')).toBe('true');
      fireEvent.click(keep);
      expect(props.onKeep).not.toHaveBeenCalled();
      fireEvent.keyDown(before, { key });
      fireEvent.keyUp(before, { key });
      expect(image.style.clipPath).toBe('inset(0 0 0 0%)');
    }
    fireEvent(before, new MouseEvent('pointerdown', { button: 2, bubbles: true }));
    expect(image.style.clipPath).toBe('inset(0 0 0 0%)');
    expect(keep.getAttribute('aria-disabled')).toBeNull();
    view.unmount();
    expect(canvasDraftPresent()).toBe(false);
  });

  it('offers Keep, the refine row (its chips send corrections), and Discard', () => {
    const { props } = show();
    fireEvent.click(screen.getByRole('button', { name: COPY.keep }));
    expect(props.onKeep).toHaveBeenCalledTimes(1);
    const row = screen.getByRole('group', { name: ASK_REFINE_ROW_COPY.group });
    fireEvent.keyDown(within(row).getByRole('button', { name: ASK_REFINE_ROW_COPY.moreMenuName }), { key: 'Enter' });
    fireEvent.click(within(screen.getByRole('menu', { name: ASK_REFINE_ROW_COPY.moreMenuName })).getByRole('menuitem', { name: ASK_REFINE_ROW_COPY.less }));
    expect(props.onTryAgain).toHaveBeenCalledExactlyOnceWith(ASK_REFINE_ROW_COPY.lessText);
    // The old menu (Fix something…, five reasons, a text box) is gone: the request box is where new words go.
    expect(screen.queryByRole('button', { name: COPY.fixSomething })).toBeNull();
    expect(screen.queryByRole('textbox', { name: COPY.correction })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.discard }));
    expect(props.onDiscard).toHaveBeenCalledTimes(1);
  });

  it('exposes the visible Before hold and names the review shortcuts on the photo controls', async () => {
    const reviewRef = createRef<GeneralImageCanvasReview | null>();
    const { view } = show({ reviewRef });
    const layer = screen.getByRole('region', { name: COPY.region });
    expect(reviewRef.current?.element).toBe(layer);
    const before = within(layer).getByRole('button', { name: COPY.before });
    expect(await tipOf(before, 'focus')).toBe(askKeyTitle(ASK_RESULT_BAR_COPY.beforeTip, ASK_ARIA_KEYS.before));
    expect(before.getAttribute('aria-keyshortcuts')).toBe(ASK_ARIA_KEYS.before);
    const keep = within(layer).getByRole('button', { name: COPY.keep });
    expect(await tipOf(keep, 'focus')).toBe(askKeyTitle(COPY.keep, ASK_ARIA_KEYS.keep));
    expect(keep.getAttribute('aria-keyshortcuts')).toBe(ASK_ARIA_KEYS.keep);
    // No "Esc" box beside Discard: its key is in its tooltip and its aria-keyshortcuts.
    const discard = within(layer).getByRole('button', { name: COPY.discard });
    expect(discard.getAttribute('aria-keyshortcuts')).toBe(ASK_ARIA_KEYS.discard);
    expect(layer.querySelector('[data-general-image-discard-key]')).toBeNull();
    const hold = reviewRef.current!.holdBefore;
    act(() => hold(true));
    expect(before.getAttribute('aria-pressed')).toBe('true');
    expect(reviewRef.current?.before).toBe(true);
    expect(screen.getByAltText(COPY.resultAlt).style.clipPath).toBe('inset(0 0 0 100%)');
    act(() => hold(false));
    expect(screen.getByAltText(COPY.resultAlt).style.clipPath).toBe('inset(0 0 0 0%)');
    view.unmount();
    expect(reviewRef.current).toBeNull();
  });

  it('has no Keep when the result may not be kept, and disables every action while busy', () => {
    show({ keepLabel: null, busy: true });
    // Keep keeps its seat, unseen, so the bar does not reflow.
    expect(screen.queryByRole('button', { name: COPY.keep })).toBeNull();
    for (const chip of within(screen.getByRole('group', { name: ASK_REFINE_ROW_COPY.group })).getAllByRole('button')) expect(chip.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('button', { name: COPY.discard }).getAttribute('aria-disabled')).toBe('true');
  });

  it('is absent over a different document, a differently shaped one, or with no canvas area', () => {
    const { doc, view, props } = show();
    act(() => useEditorStore.setState({ document: createBlankDocument(200, 100, 'Other') }));
    expect(workspace.querySelector('[data-general-image-canvas-result]')).toBeNull();
    act(() => useEditorStore.setState({ document: { ...doc, width: 100, height: 100 } }));
    expect(workspace.querySelector('[data-general-image-canvas-result]')).toBeNull();
    act(() => useEditorStore.setState({ document: doc }));
    expect(workspace.querySelector('[data-general-image-canvas-result]')).not.toBeNull();
    view.unmount(); workspace.remove();
    render(<GeneralImageCanvasResult {...props} />);
    expect(document.querySelector('[data-general-image-canvas-result]')).toBeNull();
  });

  it('reports which result it draws over the photo, and null whenever it draws none', () => {
    const onPresentedChange = vi.fn();
    const { doc, view, props } = show({ onPresentedChange });
    expect(onPresentedChange).toHaveBeenLastCalledWith('candidate-1');
    act(() => useEditorStore.setState({ document: createBlankDocument(200, 100, 'Other') }));
    expect(onPresentedChange).toHaveBeenLastCalledWith(null);
    act(() => useEditorStore.setState({ document: doc }));
    expect(onPresentedChange).toHaveBeenLastCalledWith('candidate-1');
    view.rerender(<GeneralImageCanvasResult {...props} onPresentedChange={onPresentedChange} candidateId="candidate-2" />);
    expect(onPresentedChange).toHaveBeenLastCalledWith('candidate-2');
    view.unmount();
    expect(onPresentedChange).toHaveBeenLastCalledWith(null);
    // Without a canvas area there is nothing on the photo, so the panel is never told otherwise.
    workspace.remove();
    const absent = vi.fn();
    render(<GeneralImageCanvasResult {...props} onPresentedChange={absent} />);
    expect(absent).not.toHaveBeenCalledWith(expect.any(String));
  });

  describe('while the task is working (ASK4)', () => {
    it('names the step in plain words with the time left and a Stop, and draws the newest attempt over the photo', () => {
      const doc = createBlankDocument(200, 100, 'Product');
      act(() => useEditorStore.setState({ document: doc, viewport: { zoom: 1, panX: 10, panY: 20 } }));
      const view = render(<GeneralImageCanvasProgress step="editing" latest={null} documentId={doc.id} />);
      const layer = workspace.querySelector<HTMLElement>('[data-general-image-canvas-progress="editing"]')!;
      expect(layer.className).toContain('pointer-events-none');
      expect(within(layer).queryByRole('button')).toBeNull();
      expect(layer.querySelector('img')).toBeNull();
      view.rerender(<GeneralImageCanvasProgress step="checking" latest={{ id: 'candidate-2', number: 2, pixels }} documentId={doc.id} />);
      const attempt = screen.getByAltText(COPY.attemptAlt(2));
      expect(attempt.closest<HTMLElement>('[data-general-image-latest-slot]')!.style.left).toBe('10px');
      expect(screen.getByText(COPY.step.checking)).toBeTruthy();
      expect(within(layer).queryByRole('button')).toBeNull();
    });

    it('reports whether it is mounted over the photo', () => {
      const doc = createBlankDocument(200, 100, 'Product');
      act(() => useEditorStore.setState({ document: doc }));
      const onPresentedChange = vi.fn();
      const view = render(<GeneralImageCanvasProgress step="planning" latest={null} documentId={doc.id} onPresentedChange={onPresentedChange} />);
      expect(onPresentedChange).toHaveBeenLastCalledWith(true);
      view.rerender(<GeneralImageCanvasProgress step="planning" latest={null} documentId="elsewhere" onPresentedChange={onPresentedChange} />);
      expect(onPresentedChange).toHaveBeenLastCalledWith(false);
      view.rerender(<GeneralImageCanvasProgress step="planning" latest={null} documentId={doc.id} onPresentedChange={onPresentedChange} />);
      expect(onPresentedChange).toHaveBeenLastCalledWith(true);
      view.unmount();
      expect(onPresentedChange).toHaveBeenLastCalledWith(false);
    });

    // MAGIC1 E2: only what the worker reported, placed in the photo's own frame so it follows zoom and pan.
    it('outlines each reported region where it is on the photo, with the worker’s step and the elapsed time', () => {
      const doc = createBlankDocument(200, 100, 'Product');
      act(() => useEditorStore.setState({ document: doc, viewport: { zoom: 2, panX: 30, panY: 40 } }));
      const regions = [{ id: 'bag', bounds: { x: 100, y: 50, width: 200, height: 100 } }, { id: 'label', bounds: { x: 0, y: 0, width: 400, height: 200 } }];
      const view = render(<GeneralImageCanvasProgress step="editing" latest={null} documentId={doc.id}
        regions={regions} sourceSize={{ width: 400, height: 200 }} />);
      const group = workspace.querySelector<HTMLElement>('[data-general-image-canvas-regions]')!;
      expect(group.dataset.generalImageCanvasRegions).toBe('2');
      // The group is the photo's frame (pan + document × zoom); each outline is a share of the source it was found in.
      expect([group.style.left, group.style.top, group.style.width, group.style.height]).toEqual(['30px', '40px', '400px', '200px']);
      const bag = workspace.querySelector<HTMLElement>('[data-general-image-canvas-region="bag"]')!;
      expect([bag.style.left, bag.style.top, bag.style.width, bag.style.height]).toEqual(['25%', '25%', '50%', '50%']);
      // Each outline draws itself on (an SVG stroke) rather than the whole box fading in.
      expect(bag.querySelectorAll('svg rect')).toHaveLength(2);
      // A source of another shape cannot be placed on this photo, so nothing is drawn rather than something wrong.
      view.rerender(<GeneralImageCanvasProgress step="editing" latest={null} documentId={doc.id} regions={regions} sourceSize={{ width: 400, height: 400 }} />);
      expect(workspace.querySelector('[data-general-image-canvas-regions]')).toBeNull();
      // No regions reported, none drawn.
      view.rerender(<GeneralImageCanvasProgress step="editing" latest={null} documentId={doc.id} regions={[]} sourceSize={{ width: 400, height: 200 }} />);
      expect(workspace.querySelector('[data-general-image-canvas-region]')).toBeNull();
    });

    it('places a region by share of its source and refuses one it cannot place', () => {
      expect(generalImageRegionFrame({ x: 10, y: 20, width: 30, height: 40 }, { width: 100, height: 200 })).toEqual({ left: '10%', top: '10%', width: '30%', height: '20%' });
      // Clamped to the photo.
      expect(generalImageRegionFrame({ x: 90, y: -10, width: 30, height: 20 }, { width: 100, height: 100 })).toEqual({ left: '90%', top: '0%', width: '10%', height: '10%' });
      expect(generalImageRegionFrame({ x: 0, y: 0, width: 0, height: 10 }, { width: 100, height: 100 })).toBeNull();
      expect(generalImageRegionFrame({ x: 200, y: 0, width: 10, height: 10 }, { width: 100, height: 100 })).toBeNull();
      expect(generalImageRegionFrame({ x: 0, y: 0, width: 10, height: 10 }, { width: 0, height: 100 })).toBeNull();
    });

    it('is absent over a different document', () => {
      act(() => useEditorStore.setState({ document: createBlankDocument(200, 100, 'Other') }));
      render(<GeneralImageCanvasProgress step="planning" latest={null} documentId="elsewhere" />);
      expect(workspace.querySelector('[data-general-image-canvas-progress]')).toBeNull();
    });
  });
});


it('hands controls back to the panel when a narrow sheet covers the photo', () => {
  // Every query shares this answer; each listener hears the change (the bar's own parts listen too).
  const listeners = new Set<() => void>();
  const listener = () => listeners.forEach(callback => callback());
  const media = { matches: true, addEventListener: (_: string, callback: () => void) => { listeners.add(callback); }, removeEventListener: (_: string, callback: () => void) => { listeners.delete(callback); } };
  vi.stubGlobal('matchMedia', vi.fn(() => media));
  const onPresentedChange = vi.fn();
  show({ onPresentedChange });
  expect(onPresentedChange).toHaveBeenLastCalledWith('candidate-1');
  expect(screen.getByRole('button', { name: COPY.keep })).toBeTruthy();
  act(() => { media.matches = false; listener?.(); });
  expect(onPresentedChange).toHaveBeenLastCalledWith(null);
  expect(screen.queryByRole('button', { name: COPY.keep })).toBeNull();
  expect(screen.getByAltText(COPY.resultAlt)).toBeTruthy();
  act(() => { media.matches = true; listener?.(); });
  expect(onPresentedChange).toHaveBeenLastCalledWith('candidate-1');
  expect(screen.getByRole('button', { name: COPY.keep })).toBeTruthy();
});


it('contains comparison keys while leaving editor shortcuts available', () => {
  const { props, view } = show();
  const onKeyDown = vi.fn();
  view.rerender(<div onKeyDown={onKeyDown}><GeneralImageCanvasResult {...props} /></div>);
  const before = screen.getByRole('button', { name: COPY.before });
  fireEvent.keyDown(before, { key: 'z', ctrlKey: true });
  fireEvent.keyDown(before, { key: 'z', metaKey: true });
  expect(onKeyDown).toHaveBeenCalledTimes(2);
  fireEvent.keyDown(before, { key: ' ' });
  fireEvent.keyDown(before, { key: 'ArrowRight' });
  expect(onKeyDown).toHaveBeenCalledTimes(2);
  expect(screen.getByAltText(COPY.resultAlt).style.clipPath).toBe('inset(0 0 0 100%)');
});

it('keeps through one action while review advice changes, with a visible publication state', () => {
  const { props, view } = show({ advice: COPY.draftChecking(1) });
  const keep = screen.getByRole('button', { name: COPY.keep });
  expect(keep.getAttribute('aria-disabled')).toBeNull();
  const line = () => workspace.querySelector('[data-ask-result-check-text="true"]')?.textContent;
  expect(line()).toBe(COPY.draftChecking(1));
  view.rerender(<GeneralImageCanvasResult {...props} advice={COPY.checked('The hair edge looks rough.')} />);
  expect(line()).toBe('The hair edge looks rough.');
  fireEvent.click(keep);
  expect(props.onKeep).toHaveBeenCalledTimes(1);
  view.rerender(<GeneralImageCanvasResult {...props} busy />);
  // Keep keeps its name; the words beside the result's name say it is keeping.
  expect(screen.getByRole('button', { name: COPY.keep })).toBe(keep);
  expect(keep.getAttribute('aria-disabled')).toBe('true');
  expect(workspace.querySelector('[data-ask-draft-status="keeping"]')?.textContent).toContain(COPY.keeping);
});

it('blocks Keep with the browser integrity reason', () => {
  const { props } = show({ keepBlockedReason: COPY.checkFailed });
  expect(workspace.querySelector('[data-ask-result-check-text="true"]')?.textContent).toBe(COPY.checkFailed);
  const keep = screen.getByRole('button', { name: COPY.keep });
  expect(keep.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(keep);
  expect(props.onKeep).not.toHaveBeenCalled();
});

describe('on-photo energy, emerging partial preview, reduced motion, and the draft reveal', () => {
  it('lights the edge of the photo for the reported step, lays no colour over it, sharpens partials, and offers no Keep on partials', () => {
    const doc = createBlankDocument(200, 100, 'Portrait');
    act(() => useEditorStore.setState({ document: doc, viewport: { zoom: 1, panX: 10, panY: 20 } }));
    const maskPixels = { width: 2, height: 1, rgbaBase64: btoa(String.fromCharCode(0, 0, 0, 255, 0, 0, 0, 0)) };
    const view = render(
      <GeneralImageCanvasProgress
        step="editing"
        photoStep="painting"
        timingLabel="0:12 · usually about a minute"
        partialPreview={{ index: 0, total: 2, pixels }}
        latest={null}
        documentId={doc.id}
      />,
    );
    const pill = workspace.querySelector<HTMLElement>('[data-general-image-photo-pill="painting"]')!;
    expect(pill).not.toBeNull();
    expect(pill.textContent).toContain('Drafting');
    expect(pill.textContent).toContain('0:12 · usually about a minute');
    // A floor width with the clock pinned to the right end: a new label or a wider clock does not move both ends,
    // and a new place glides instead of jumping.
    expect(pill.className).toContain('min-w-[168px]');
    const clock = pill.lastElementChild as HTMLElement;
    expect(clock.textContent).toBe('0:12 · usually about a minute');
    expect(clock.className).toContain('ml-auto');
    expect(clock.className).toContain('tabular-nums');
    expect(pill.style.transition).toContain('left var(--mo-swap) var(--ease-out)');
    expect(pill.style.transition).toContain('top var(--mo-swap) var(--ease-out)');
    expect(pill.style.transition).toContain('opacity var(--mo-exit)');
    expect(workspace.querySelector('[data-general-image-photo-sheen]')).toBeNull();
    const edge = workspace.querySelector<HTMLElement>('[data-general-image-photo-energy="photo"] [data-energy-live]')!;
    expect(edge.dataset.energy).toBe('working');
    expect(edge.dataset.energyProgress).toBe('unknown');
    expect(edge.dataset.energyOn).toBe('photo');
    // The pill names the step by its own glyph, still.
    expect(workspace.querySelector('[data-general-image-photo-pill] [data-general-image-rail-glyph="painting"]')!.querySelector('animate, animateTransform')).toBeNull();
    expect(workspace.querySelector('.animate-pulse')).toBeNull();
    const partial0 = screen.getByAltText(COPY.partialAlt);
    expect(partial0.style.filter).toBe('blur(8px)');
    expect(partial0.style.transform).toBe('');
    expect(workspace.querySelectorAll('button')).toHaveLength(0);

    view.rerender(
      <GeneralImageCanvasProgress
        step="editing"
        photoStep="painting"
        timingLabel="0:24 · usually about a minute"
        partialPreview={{ index: 1, total: 2, pixels }}
        editableMask={maskPixels}
        latest={null}
        documentId={doc.id}
      />,
    );
    // The softer partial stays on top until the sharper one has loaded, then fades: no frame shows the photo between them.
    // The same element moves into the outgoing layer (keyed, not remounted), so it never reloads a released URL.
    expect(partial0.isConnected).toBe(true);
    expect(partial0.closest('[data-general-image-crossfade-out]')).not.toBeNull();
    const partial1 = screen.getAllByAltText(COPY.partialAlt).find(image => image !== partial0)!;
    expect(partial1.style.filter).toBe('blur(4px)');
    const maskedSheen = workspace.querySelector<HTMLElement>('[data-general-image-photo-sheen="masked"]')!;
    expect(maskedSheen).toBeNull();
    expect(workspace.querySelector('[data-general-image-partial-support]')).not.toBeNull();
  });

  it('fades the photo light out when work ends instead of dropping it with its frame', () => {
    vi.useFakeTimers();
    const doc = createBlankDocument(200, 100, 'Portrait');
    act(() => useEditorStore.setState({ document: doc, viewport: { zoom: 1, panX: 10, panY: 20 } }));
    const view = render(<GeneralImageCanvasProgress step="editing" photoStep="painting" latest={null} documentId={doc.id} />);
    expect(workspace.querySelector('[data-general-image-photo-energy] [data-energy-live]')).not.toBeNull();
    const pill = workspace.querySelector<HTMLElement>('[data-general-image-photo-pill]')!;
    expect(pill.className).toContain('animate-fade-in');
    expect(pill.className).toContain('motion-reduce:animate-none');
    view.rerender(<GeneralImageCanvasProgress step="editing" photoStep={null} latest={null} documentId={doc.id} />);
    // The pill stays one exit beat, with its last words, fading to nothing; then it goes.
    const leaving = workspace.querySelector<HTMLElement>('[data-general-image-photo-pill]')!;
    expect(leaving).toBe(pill);
    expect(leaving.className).toContain('opacity-0');
    expect(leaving.textContent).toContain(COPY.photoStep.painting);
    act(() => { vi.advanceTimersByTime(120); });
    expect(workspace.querySelector('[data-general-image-photo-pill]')).toBeNull();
    expect(workspace.querySelector('[data-general-image-photo-energy] [data-energy-live]')).toBeNull();
    expect(workspace.querySelector('[data-general-image-photo-energy] [data-energy-leaving]')).not.toBeNull();
    act(() => { vi.advanceTimersByTime(ENERGY_LEAVE_MS - 121); });
    expect(workspace.querySelector('[data-general-image-photo-energy] [data-energy-leaving]')).not.toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    expect(workspace.querySelector('[data-general-image-photo-energy] .energy-edge')).toBeNull();
    vi.useRealTimers();
  });

  it('respects prefers-reduced-motion with a static pill, a still lit edge, and an instant result reveal', () => {
    vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)' || query === '(min-width: 1024px)',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })));
    const doc = createBlankDocument(200, 100, 'Portrait');
    act(() => useEditorStore.setState({ document: doc, viewport: { zoom: 1, panX: 0, panY: 0 } }));
    const progress = render(
      <GeneralImageCanvasProgress
        step="planning"
        photoStep="reading"
        timingLabel="0:03 · usually about a minute"
        latest={null}
        documentId={doc.id}
      />,
    );
    // The state stays visible; `src/theme/energy.css` stops its travel under the same media query.
    expect(workspace.querySelector<HTMLElement>('[data-energy-live]')!.dataset.energy).toBe('reading');
    expect(workspace.querySelector('[data-general-image-photo-pill="reading"]')).not.toBeNull();
    // The pill names the step by its own glyph, still.
    expect(workspace.querySelector('[data-general-image-photo-pill] [data-general-image-rail-glyph="reading"]')!.querySelector('animate, animateTransform')).toBeNull();
    progress.unmount();

    show();
    const revealFrame = workspace.querySelector<HTMLElement>('[data-general-image-reveal]')!;
    expect(revealFrame.dataset.generalImageReveal).toBe('settled');
    expect(revealFrame.className).not.toContain('energy-reveal');
  });

  it('opens the arrived result from its centre once, and holds the reveal while away until the person returns', () => {
    vi.useFakeTimers();
    try {
      const { props, view } = show({ holdReveal: true });
      const revealFrame = workspace.querySelector<HTMLElement>('[data-general-image-reveal]')!;
      expect(revealFrame.dataset.generalImageReveal).toBe('waiting-return');
      expect(revealFrame.style.clipPath).toBe('inset(0 100% 0 0)');

      view.rerender(<GeneralImageCanvasResult {...props} holdReveal={false} />);
      expect(revealFrame.dataset.generalImageReveal).toBe('wiping');
      expect(revealFrame.className).toContain('energy-reveal');
      expect(revealFrame.style.getPropertyValue('--energy-origin')).toBe('50% 50%');

      act(() => { vi.advanceTimersByTime(500); });
      expect(revealFrame.dataset.generalImageReveal).toBe('settled');
    } finally {
      vi.useRealTimers();
    }
  });
});

it('matches a scaled whole-photo result to its full-size document when request dimensions were rounded', async () => {
  const preview = vi.spyOn(generalImageLivePreview, 'renderGeneralImageScaledPreviewPngAsync').mockResolvedValue(new Uint8Array([1]));
  const native = vi.spyOn(generalImageCanvasHost, 'renderGeneralImageNativePreviewPngAsync').mockResolvedValue(new Uint8Array([2]));
  Object.defineProperties(workspace, { clientWidth: { configurable: true, value: 200 }, clientHeight: { configurable: true, value: 100 } });
  const doc = createBlankDocument(300, 101, 'Panorama');
  act(() => useEditorStore.setState({ document: doc, viewport: { zoom: 1, panX: 0, panY: 0 } }));
  const fourByOnePixels = { width: 4, height: 1, rgbaBase64: btoa(String.fromCharCode(...new Uint8Array(4 * 1 * 4).fill(255))) };
  render(
    <GeneralImageCanvasResult
      candidateId="candidate-scaled"
      pixels={fourByOnePixels}
      documentId={doc.id}
      sourceCapture={{
        binding: { documentId: doc.id, revision: 0, generation: 1 },
        asset: { id: 'source-1', name: doc.name, role: 'source', ...fourByOnePixels },
        sourceKey: 'scaled-source',
        scaledPhoto: {
          documentWidth: 300,
          documentHeight: 101,
          requestWidth: 4,
          requestHeight: 1,
          scaleX: 75,
          scaleY: 101,
          linearScale: 1 / 75,
          pixelRetention: 4 / (300 * 101),
          downscaled: true,
        },
      }}
      keepLabel="Keep This Result"
      busy={false}
      onKeep={vi.fn()}
      onTryAgain={vi.fn()}
      onDiscard={vi.fn()}
    />,
  );
  await waitFor(() => expect(workspace.querySelector('[data-general-image-canvas-result="candidate-scaled"]')).not.toBeNull());
  expect(screen.getByAltText(COPY.resultAlt).className).not.toContain('checkerboard');
  await waitFor(() => expect(workspace.querySelector('[data-general-image-native-detail]')).not.toBeNull());
  expect(native).toHaveBeenCalledWith(expect.anything(), fourByOnePixels, { x: 0, y: 0, width: 200, height: 100 });
  native.mockRestore();
  preview.mockRestore();
});

it('shows Keep progress on the photo only after 300 ms, updates percentage, and clears immediately when Keep completes', () => {
  vi.useFakeTimers();
  let currentFraction: number | null = 0.12;
  const listeners = new Set<(fraction: number | null) => void>();
  const getSpy = vi.spyOn(generalImageLivePreview, 'getGeneralImageKeepProgress').mockImplementation(() => currentFraction);
  const subSpy = vi.spyOn(generalImageLivePreview, 'subscribeGeneralImageKeepProgress').mockImplementation((listener) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  });
  try {
    const { props, view } = show({ busy: true, keeping: true });
    expect(workspace.querySelector('[data-general-image-keep-progress]')).toBeNull();
    expect(workspace.querySelector('[data-energy-live]')).toBeNull();

    act(() => { vi.advanceTimersByTime(299); });
    expect(workspace.querySelector('[data-general-image-keep-progress]')).toBeNull();

    act(() => { vi.advanceTimersByTime(1); });
    const pill = workspace.querySelector<HTMLElement>('[data-general-image-keep-progress="true"]')!;
    expect(pill).not.toBeNull();
    expect(pill.textContent).toContain(COPY.keepingOnPhoto);
    expect(pill.textContent).toContain(COPY.keepingPercent(12));
    // Like the working pill: a floor width with the figure pinned right, so its ends hold still while the figure grows.
    expect(pill.className).toContain('min-w-[168px]');
    expect(pill.querySelector('.numeric')!.className).toContain('ml-auto');
    // Keep reports a measured fraction, so its light is the known kind: filled to that fraction, not travelling.
    const keepEdge = workspace.querySelector<HTMLElement>('[data-energy="keeping"]')!;
    expect(keepEdge.dataset.energyProgress).toBe('known');
    expect(keepEdge.style.getPropertyValue('--energy-arc')).toBe('0.12');

    act(() => {
      currentFraction = 0.68;
      for (const listener of listeners) listener(currentFraction);
    });
    expect(pill.textContent).toContain(COPY.keepingPercent(68));
    expect(keepEdge.style.getPropertyValue('--energy-arc')).toBe('0.68');

    view.rerender(<GeneralImageCanvasResult {...props} busy={false} keeping={false} />);
    expect(workspace.querySelector('[data-general-image-keep-progress]')).toBeNull();
    expect(workspace.querySelector('[data-energy-live]')).toBeNull();
  } finally {
    getSpy.mockRestore();
    subSpy.mockRestore();
    vi.useRealTimers();
  }
});

it('scans the doubt box for as long as the engine works on it, and only twice when a person points at it', () => {
  const animate = vi.fn((_frames: Keyframe[], _options: KeyframeAnimationOptions) => ({ cancel: vi.fn(), pause: vi.fn(), play: vi.fn() }));
  Object.defineProperty(HTMLElement.prototype, 'animate', { value: animate, configurable: true, writable: true });
  const passes = () => animate.mock.calls.filter(([frames]) => (frames[0] as Keyframe | undefined)?.transform === 'translateY(-100%)').map(([, options]) => options.iterations);
  try {
    const focusedDoubt = { box: { left: 1_000, top: 1_000, right: 4_000, bottom: 4_000 }, note: 'The edge is soft' };
    const { props, view } = show({ focusedDoubt, resultLineInput: { source: 'engine' } });
    expect(passes()).toEqual([2]);
    view.rerender(<GeneralImageCanvasResult {...props} resultLineInput={{ source: 'engine', stillImproving: true }} />);
    expect(passes()).toEqual([2, Infinity]);
    expect(workspace.querySelector<HTMLElement>('[data-general-image-doubt-scan]')!.style.transform).toBe('translateY(-100%)');
  } finally { delete (HTMLElement.prototype as { animate?: unknown }).animate; }
});

it('says the engine’s doubt on the one line over the bar, without disabling Keep', () => {
  show({ criticWarning: 'The locker tops still had a hard cut-out edge.' });
  const bar = workspace.querySelector<HTMLElement>('[data-general-image-canvas-result-bar="true"]')!;
  expect(within(bar).getByRole('button', { name: COPY.keep }).getAttribute('aria-disabled')).toBeNull();
  expect(bar.querySelectorAll('[data-ask-result-check-text="true"]')).toHaveLength(1);
  expect(bar.querySelector('[data-ask-result-check-text="true"]')?.textContent).toContain('hard cut-out edge');
});

it('holds the refine row while the selected alternate decodes', async () => {
  const { props, view } = show();
  let finishDecode!: () => void;
  const decode = vi.fn(() => new Promise<void>(resolve => { finishDecode = resolve; }));
  Object.defineProperty(HTMLImageElement.prototype, 'decode', { configurable: true, value: decode });
  vi.mocked(URL.createObjectURL).mockReturnValueOnce('blob:alternate');
  const less = () => within(screen.getByRole('group', { name: ASK_REFINE_ROW_COPY.group })).getByRole('button', { name: ASK_REFINE_ROW_COPY.tryAgain });
  const more = () => within(screen.getByRole('group', { name: ASK_REFINE_ROW_COPY.group })).getByRole('button', { name: ASK_REFINE_ROW_COPY.moreMenuName });
  try {
    view.rerender(<GeneralImageCanvasResult {...props} candidateId="candidate-2" pixels={{ ...pixels }} />);
    expect(less().getAttribute('aria-disabled')).toBe('true');
    expect(more().getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(less());
    expect(props.onTryAgain).not.toHaveBeenCalled();
    await act(async () => finishDecode());
    expect(less().getAttribute('aria-disabled')).toBeNull();
    expect(more().getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(less());
    expect(props.onTryAgain).toHaveBeenCalledOnce();
  } finally {
    Reflect.deleteProperty(HTMLImageElement.prototype, 'decode');
  }
});

it('puts spend and the zero-outside proof at the line’s right end, and keeps a keyboard 1:1 loupe joined to Before', async () => {
  const onKeepInteractionChange = vi.fn();
  const src = { width: 2, height: 1, rgbaBase64: 'AQID/wECAw8=' };
  const localPx = { width: 2, height: 1, rgbaBase64: 'Cg4S/woOEh8=' };
  const enhancedPx = { width: 2, height: 1, rgbaBase64: 'AAAA/wAAAP8=' };
  const { props, view } = show({
    pixels: enhancedPx,
    loupeSource: src,
    loupeLocalPixels: localPx,
    loupeEnhancedPixels: enhancedPx,
    settledSpendLabel: COPY.lineSpend('$0.13', 1),
    outsidePreservedVerified: true,
    onKeepInteractionChange,
  });
  const end = workspace.querySelector<HTMLElement>('[data-ask-result-check-end="true"]')!;
  expect(end.querySelector('[data-general-image-settled-spend="true"]')?.textContent).toBe('$0.13 · 1 try');
  expect(end.querySelector('[data-general-image-zero-outside-badge="true"]')?.textContent).toBe(COPY.zeroOutsideBadge);
  expect(await tipOf(end.querySelector('[data-general-image-zero-outside-badge="true"]')!)).toBe(PIXEL_LOCK_COPY.zeroOutsideSentence);
  // No Local/Enhanced pills: the drafts are versions tiles.
  expect(workspace.querySelector('[data-general-image-draft-toggle]')).toBeNull();

  const loupeBtn = screen.getByRole('button', { name: COPY.loupeOpen });
  expect(loupeBtn.closest('[data-ask-result-part="before"]')).not.toBeNull();
  fireEvent.click(loupeBtn);
  const loupe = workspace.querySelector<HTMLElement>('[data-general-image-loupe="true"]')!;
  expect(within(loupe).getByRole('img', { name: COPY.loupeEnhancedAlt })).toBeTruthy();
  fireEvent.click(within(loupe).getByRole('button', { name: COPY.loupeBefore }));
  expect(within(loupe).getByRole('img', { name: COPY.loupeBeforeAlt })).toBeTruthy();
  fireEvent.keyDown(loupe, { key: 'ArrowRight' });
  expect(within(loupe).getByRole('img', { name: COPY.loupeLocalAlt })).toBeTruthy();
  fireEvent.keyDown(loupe, { key: 'Escape' });
  expect(workspace.querySelector('[data-general-image-loupe="true"]')).toBeNull();
  expect(document.activeElement).toBe(loupeBtn);

  const keepBtn = screen.getByRole('button', { name: COPY.keep });
  fireEvent.pointerEnter(keepBtn);
  expect(onKeepInteractionChange).toHaveBeenLastCalledWith(true);
  fireEvent.pointerLeave(keepBtn);
  expect(onKeepInteractionChange).toHaveBeenLastCalledWith(false);

  view.rerender(<GeneralImageCanvasResult {...props} outsidePreservedVerified={false} />);
  expect(workspace.querySelector('[data-general-image-zero-outside-badge="true"]')).toBeNull();
});

it('offers the 1:1 loupe only where edited meets untouched pixels at full size', () => {
  const full = { width: 200, height: 100, rgbaBase64: btoa(String.fromCharCode(...new Uint8Array(200 * 100 * 4))) };
  show({ pixels: full, loupeSource: full });
  expect(screen.queryByRole('button', { name: COPY.loupeOpen })).toBeNull();
});

it('keeps the result bar in one place while status lines under its buttons come and go', () => {
  Object.defineProperty(workspace, 'clientWidth', { configurable: true, value: 900 });
  Object.defineProperty(workspace, 'clientHeight', { configurable: true, value: 700 });
  // jsdom has no layout: the button row is 32 px and each status line under it adds 20 px to the whole bar.
  const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.matches('[data-general-image-canvas-result-bar]') ? 32 + this.querySelectorAll(':scope > p').length * 20 : 32;
  });
  try {
    // The photo starts 50 px down: room above it for the 32 px row, not for the row with a status line under it.
    const doc = createBlankDocument(200, 100, 'Product');
    act(() => useEditorStore.setState({ document: doc, viewport: { zoom: 2, panX: 30, panY: 50 } }));
    const props: GeneralImageCanvasResultProps = { candidateId: 'candidate-1', pixels, documentId: doc.id, keepLabel: COPY.keep, busy: false,
      keepBlockedReason: 'Checking whether this draft can be kept…', onKeep: vi.fn(), onTryAgain: vi.fn(), onDiscard: vi.fn() };
    const view = render(<GeneralImageCanvasResult {...props} />);
    const bar = () => workspace.querySelector<HTMLElement>('[data-general-image-canvas-result-bar="true"]')!;
    const seat = () => [bar().style.top, bar().style.bottom, bar().dataset.generalImageResultGrow];
    expect(seat()).toEqual(['12px', '', 'down']);
    view.rerender(<GeneralImageCanvasResult {...props} keepBlockedReason={undefined} />);
    expect(seat()).toEqual(['12px', '', 'down']);
    // At the bottom the bar is anchored by its lower edge and its lines stack upward, so the row stays put there too.
    act(() => useEditorStore.setState({ viewport: { zoom: 2, panX: 30, panY: 0 } }));
    view.rerender(<GeneralImageCanvasResult {...props} />);
    expect(seat()).toEqual(['', `${700 - 206 - 32}px`, 'up']);
  } finally {
    height.mockRestore();
    Reflect.deleteProperty(workspace, 'clientWidth');
    Reflect.deleteProperty(workspace, 'clientHeight');
  }
});

it('lets the review keys close the open 1:1 loupe without discarding the result', () => {
  const reviewRef = createRef<GeneralImageCanvasReview | null>();
  const onDiscard = vi.fn();
  show({ reviewRef, onDiscard, loupeSource: { width: 2, height: 1, rgbaBase64: 'AQID/wECAw8=' } });
  const loupeBtn = screen.getByRole('button', { name: COPY.loupeOpen });
  expect(reviewRef.current?.closeLoupe?.()).toBe(false);
  fireEvent.click(loupeBtn);
  expect(workspace.querySelector('[data-general-image-loupe="true"]')).not.toBeNull();
  act(() => { expect(reviewRef.current?.closeLoupe?.()).toBe(true); });
  expect(workspace.querySelector('[data-general-image-loupe="true"]')).toBeNull();
  // Escape on the 1:1 button itself, where a click leaves focus, closes the loupe and never reaches Discard.
  fireEvent.click(loupeBtn);
  expect(fireEvent.keyDown(loupeBtn, { key: 'Escape' })).toBe(false);
  expect(workspace.querySelector('[data-general-image-loupe="true"]')).toBeNull();
  expect(onDiscard).not.toHaveBeenCalled();
});

describe('GeneralImageCanvasResult view restore (u-undoview)', () => {
  const loupeSource = { width: 2, height: 1, rgbaBase64: 'AQID/wECAw8=' };
  const setSplit = (target: number) => {
    const slider = screen.getByRole('slider', { name: COPY.slider });
    const current = Number(slider.getAttribute('aria-valuenow') ?? '0');
    let remaining = Math.abs(target - current);
    const stepKey = target >= current ? 'ArrowRight' : 'ArrowLeft';
    // The divider steps 10% with Shift and 2% without.
    while (remaining >= 10) { fireEvent.keyDown(slider, { key: stepKey, shiftKey: true }); remaining -= 10; }
    while (remaining > 0) { fireEvent.keyDown(slider, { key: stepKey }); remaining -= 2; }
  };

  it('starts from a seeded view for its own draft: Compare on at the split, loupe open on Before, no wipe', () => {
    const onViewChange = vi.fn();
    show({ loupeSource, onViewChange, initialView: { candidateId: 'candidate-1', comparing: true, split: 40, loupeOpen: true, loupeMode: 'before' } });
    expect(screen.getByRole('slider', { name: COPY.slider }).getAttribute('aria-valuenow')).toBe('40');
    const loupe = workspace.querySelector<HTMLElement>('[data-general-image-loupe="true"]');
    expect(loupe).not.toBeNull();
    expect(screen.getByRole('button', { name: COPY.loupeOpen }).getAttribute('aria-pressed')).toBe('true');
    expect(within(loupe!).getByRole('img', { name: COPY.loupeBeforeAlt })).toBeTruthy();
    expect(workspace.querySelector('[data-general-image-reveal="settled"]')).not.toBeNull();
    expect(workspace.querySelector('[data-general-image-reveal="wiping"]')).toBeNull();
    expect(onViewChange).toHaveBeenLastCalledWith({ candidateId: 'candidate-1', comparing: true, split: 40, loupeOpen: true, loupeMode: 'before' });
  });

  it('ignores a seeded view for another draft', () => {
    show({ loupeSource, initialView: { candidateId: 'candidate-other', comparing: true, split: 40, loupeOpen: true, loupeMode: 'before' } });
    expect(screen.getByRole('slider', { name: COPY.slider }).getAttribute('aria-valuenow')).toBe('0');
    expect(workspace.querySelector('[data-general-image-loupe="true"]')).toBeNull();
    expect(workspace.querySelector('[data-general-image-reveal="wiping"]')).not.toBeNull();
  });

  it('reports Compare, split and loupe changes', () => {
    const onViewChange = vi.fn();
    show({ loupeSource, onViewChange });
    expect(onViewChange).toHaveBeenLastCalledWith({ candidateId: 'candidate-1', comparing: false, split: 0, loupeOpen: false, loupeMode: 'after' });
    setSplit(30);
    expect(onViewChange).toHaveBeenLastCalledWith(expect.objectContaining({ comparing: true, split: 30 }));
    fireEvent.click(screen.getByRole('button', { name: COPY.loupeOpen }));
    const loupe = workspace.querySelector<HTMLElement>('[data-general-image-loupe="true"]')!;
    fireEvent.click(within(loupe).getByRole('button', { name: COPY.loupeBefore }));
    expect(onViewChange).toHaveBeenLastCalledWith({ candidateId: 'candidate-1', comparing: true, split: 30, loupeOpen: true, loupeMode: 'before' });
  });

  it('keeps the seed while the seeded draft is still decoding, then resets on a later draft as before', async () => {
    let finishDecode!: () => void;
    const decode = vi.fn(() => new Promise<void>(resolve => { finishDecode = resolve; }));
    Object.defineProperty(HTMLImageElement.prototype, 'decode', { configurable: true, value: decode });
    const onViewChange = vi.fn();
    try {
      const { props, view } = show({ loupeSource, onViewChange, initialView: { candidateId: 'candidate-1', comparing: true, split: 40, loupeOpen: true, loupeMode: 'before' } });
      // In flight: nothing is shown yet, and the host already hears the seeded view (a second Discard keeps it).
      expect(decode).toHaveBeenCalledOnce();
      expect(screen.queryByRole('slider', { name: COPY.slider })).toBeNull();
      expect(onViewChange).toHaveBeenLastCalledWith(expect.objectContaining({ comparing: true, split: 40, loupeOpen: true }));
      await act(async () => finishDecode());
      expect(screen.getByRole('slider', { name: COPY.slider }).getAttribute('aria-valuenow')).toBe('40');
      expect(workspace.querySelector('[data-general-image-loupe="true"]')).not.toBeNull();
      // A later draft still starts with Compare off, as today.
      view.rerender(<GeneralImageCanvasResult {...props} candidateId="candidate-2" pixels={{ ...pixels }} />);
      await act(async () => finishDecode());
      expect(screen.getByRole('slider', { name: COPY.slider }).getAttribute('aria-valuenow')).toBe('0');
      expect(onViewChange).toHaveBeenLastCalledWith(expect.objectContaining({ candidateId: 'candidate-2', comparing: false, split: 0 }));
    } finally {
      Reflect.deleteProperty(HTMLImageElement.prototype, 'decode');
    }
  });

  it('drops a seeded loupe when another draft replaces the seeded one before its first decode', async () => {
    const finishers: (() => void)[] = [];
    Object.defineProperty(HTMLImageElement.prototype, 'decode', { configurable: true, value: vi.fn(() => new Promise<void>(resolve => { finishers.push(resolve); })) });
    const onViewChange = vi.fn();
    try {
      const { props, view } = show({ loupeSource, onViewChange, initialView: { candidateId: 'candidate-1', comparing: true, split: 40, loupeOpen: true, loupeMode: 'before' } });
      await waitFor(() => expect(finishers.length).toBe(1));
      view.rerender(<GeneralImageCanvasResult {...props} candidateId="candidate-2" pixels={{ ...pixels }} />);
      await waitFor(() => expect(finishers.length).toBe(2));
      // Still decoding: the seeded view belongs to candidate-1, so the host never hears it as candidate-2's.
      expect(onViewChange).not.toHaveBeenCalledWith(expect.objectContaining({ candidateId: 'candidate-2', comparing: true }));
      await act(async () => { finishers[1]!(); });
      expect(screen.getByRole('slider', { name: COPY.slider }).getAttribute('aria-valuenow')).toBe('0');
      expect(workspace.querySelector('[data-general-image-loupe="true"]')).toBeNull();
      expect(onViewChange).toHaveBeenLastCalledWith({ candidateId: 'candidate-2', comparing: false, split: 0, loupeOpen: false, loupeMode: 'after' });
    } finally {
      Reflect.deleteProperty(HTMLImageElement.prototype, 'decode');
    }
  });

  it('while a swap decodes, reports the view under the draft it belongs to', async () => {
    const onViewChange = vi.fn();
    const { props, view } = show({ loupeSource, onViewChange });
    setSplit(30);
    let finishDecode!: () => void;
    Object.defineProperty(HTMLImageElement.prototype, 'decode', { configurable: true, value: vi.fn(() => new Promise<void>(resolve => { finishDecode = resolve; })) });
    try {
      view.rerender(<GeneralImageCanvasResult {...props} candidateId="candidate-2" pixels={{ ...pixels }} />);
      expect(onViewChange).not.toHaveBeenCalledWith(expect.objectContaining({ candidateId: 'candidate-2', comparing: true }));
      // What is on the photo meanwhile: the split is hidden, so Compare reads off, under the draft an Undo would remount.
      expect(onViewChange).toHaveBeenLastCalledWith(expect.objectContaining({ candidateId: 'candidate-2', comparing: false, split: 0 }));
      await act(async () => finishDecode());
      expect(onViewChange).toHaveBeenLastCalledWith(expect.objectContaining({ candidateId: 'candidate-2', comparing: false, split: 0 }));
    } finally {
      Reflect.deleteProperty(HTMLImageElement.prototype, 'decode');
    }
  });

  it('tells the host the loupe closed as soon as Escape closes it, before effects run', () => {
    const onViewChange = vi.fn();
    const reviewRef = createRef<GeneralImageCanvasReview>();
    show({ loupeSource, onViewChange, reviewRef });
    fireEvent.click(screen.getByRole('button', { name: COPY.loupeOpen }));
    expect(onViewChange).toHaveBeenLastCalledWith(expect.objectContaining({ loupeOpen: true }));
    let closed = false;
    act(() => {
      closed = reviewRef.current!.closeLoupe?.() ?? false;
      // Same tick as the close: no render or effect has run yet.
      expect(onViewChange).toHaveBeenLastCalledWith(expect.objectContaining({ loupeOpen: false }));
    });
    expect(closed).toBe(true);
    expect(workspace.querySelector('[data-general-image-loupe="true"]')).toBeNull();
  });
});

describe('GeneralImageCanvasResult view snapshot is synchronous (u-undoview round 3)', () => {
  const loupeSource = { width: 2, height: 1, rgbaBase64: 'AQID/wECAw8=' };
  afterEach(() => { vi.unstubAllGlobals(); });

  it('drops a seeded loupe that never mounted (narrow window) when another draft paints', () => {
    vi.stubGlobal('matchMedia', vi.fn((media: string) => ({ matches: false, media, onchange: null, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn() })));
    const onViewChange = vi.fn();
    const { props, view } = show({ loupeSource, onViewChange, initialView: { candidateId: 'candidate-1', comparing: true, split: 40, loupeOpen: true, loupeMode: 'before' } });
    view.rerender(<GeneralImageCanvasResult {...props} candidateId="candidate-2" pixels={{ ...pixels }} />);
    expect(onViewChange).toHaveBeenLastCalledWith({ candidateId: 'candidate-2', comparing: false, split: 0, loupeOpen: false, loupeMode: 'after' });
  });

  it('reports each loupe change inside the event that makes it, before any effect runs', () => {
    const onViewChange = vi.fn();
    show({ loupeSource, onViewChange });
    const toggle = screen.getByRole('button', { name: COPY.loupeOpen });
    act(() => {
      toggle.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      expect(onViewChange).toHaveBeenLastCalledWith(expect.objectContaining({ loupeOpen: true, loupeMode: 'after' }));
    });
    const popover = workspace.querySelector<HTMLElement>('[data-general-image-loupe="true"]')!;
    act(() => {
      within(popover).getByRole('button', { name: COPY.loupeBefore }).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      expect(onViewChange).toHaveBeenLastCalledWith(expect.objectContaining({ loupeOpen: true, loupeMode: 'before' }));
    });
    act(() => {
      popover.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      expect(onViewChange).toHaveBeenLastCalledWith(expect.objectContaining({ loupeOpen: false, loupeMode: 'before' }));
    });
    act(() => {
      toggle.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      expect(onViewChange).toHaveBeenLastCalledWith(expect.objectContaining({ loupeOpen: true }));
    });
    act(() => {
      toggle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      expect(onViewChange).toHaveBeenLastCalledWith(expect.objectContaining({ loupeOpen: false }));
    });
    act(() => {
      toggle.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    act(() => {
      within(workspace.querySelector<HTMLElement>('[data-general-image-loupe="true"]')!).getByRole('button', { name: COPY.loupeClose })
        .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      expect(onViewChange).toHaveBeenLastCalledWith(expect.objectContaining({ loupeOpen: false }));
    });
    act(() => {
      screen.getByRole('slider', { name: COPY.slider }).dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
      expect(onViewChange).toHaveBeenLastCalledWith(expect.objectContaining({ comparing: true, split: 100 }));
    });
  });
});

describe('GeneralImageCanvasResult disabled actions (ui contract rule 12)', () => {
  it('Keep and Discard stay the same elements as they grey out, with aria-disabled, never native disabled', () => {
    const { props, view } = show();
    const keep = screen.getByRole('button', { name: COPY.keep });
    const discard = screen.getByRole('button', { name: COPY.discard });
    expect(keep.getAttribute('aria-disabled')).toBeNull();
    view.rerender(<GeneralImageCanvasResult {...props} keepBlockedReason="This draft did not pass its check." busy />);
    expect(screen.getByRole('button', { name: COPY.keep })).toBe(keep);
    expect(screen.getByRole('button', { name: COPY.discard })).toBe(discard);
    expect(keep.getAttribute('aria-disabled')).toBe('true');
    expect(discard.getAttribute('aria-disabled')).toBe('true');
    expect(keep.hasAttribute('disabled')).toBe(false);
    expect(keep.getAttribute('aria-keyshortcuts')).toBe(ASK_ARIA_KEYS.keep);
  });
});

describe('GeneralImageCanvasResult round 4 (orchestrator review)', () => {
  const loupeSource = { width: 2, height: 1, rgbaBase64: 'AQID/wECAw8=' };
  const localPx = { width: 2, height: 1, rgbaBase64: 'Cg4S/woOEh8=' };
  const enhancedPx = { width: 2, height: 1, rgbaBase64: 'AAAA/wAAAP8=' };
  const loupeRegion = () => workspace.querySelector<HTMLElement>('[data-general-image-loupe="true"]');
  afterEach(() => { vi.unstubAllGlobals(); });

  it('keeps a live 1:1 loupe open through the local-to-enhanced upgrade, which adds the Local/Enhanced modes (as on main)', async () => {
    const onViewChange = vi.fn();
    const { props, view } = show({ candidateId: 'local-1', pixels: localPx, loupeSource, loupeLocalPixels: localPx, onViewChange });
    fireEvent.click(screen.getByRole('button', { name: COPY.loupeOpen }));
    expect(loupeRegion()).not.toBeNull();
    view.rerender(<GeneralImageCanvasResult {...props} candidateId="enhanced-1" pixels={enhancedPx} loupeEnhancedPixels={enhancedPx} />);
    await waitFor(() => expect(workspace.querySelector('[data-general-image-canvas-result="enhanced-1"]')).not.toBeNull());
    expect(loupeRegion()).not.toBeNull();
    expect(within(loupeRegion()!).getByRole('button', { name: COPY.loupeEnhanced })).toBeTruthy();
    expect(onViewChange).toHaveBeenLastCalledWith(expect.objectContaining({ candidateId: 'enhanced-1', loupeOpen: true }));
  });

  it('keeps a live loupe open through a filmstrip switch, but a restored seed never carries onto another draft', async () => {
    const { props, view } = show({ loupeSource });
    fireEvent.click(screen.getByRole('button', { name: COPY.loupeOpen }));
    view.rerender(<GeneralImageCanvasResult {...props} candidateId="candidate-2" pixels={{ ...pixels }} />);
    await waitFor(() => expect(workspace.querySelector('[data-general-image-canvas-result="candidate-2"]')).not.toBeNull());
    expect(loupeRegion()).not.toBeNull();
    cleanup();
    workspace.remove();
    workspace = document.createElement('div'); workspace.id = 'canvas-workspace'; document.body.append(workspace);
    const finishers: (() => void)[] = [];
    Object.defineProperty(HTMLImageElement.prototype, 'decode', { configurable: true, value: vi.fn(() => new Promise<void>(resolve => { finishers.push(resolve); })) });
    const onViewChange = vi.fn();
    try {
      const seeded = show({ loupeSource, onViewChange, initialView: { candidateId: 'candidate-1', comparing: true, split: 40, loupeOpen: true, loupeMode: 'before' } });
      await waitFor(() => expect(finishers.length).toBe(1));
      seeded.view.rerender(<GeneralImageCanvasResult {...seeded.props} candidateId="candidate-2" pixels={{ ...pixels }} />);
      await waitFor(() => expect(finishers.length).toBe(2));
      await act(async () => { finishers[1]!(); });
      expect(workspace.querySelector('[data-general-image-canvas-result="candidate-2"]')).not.toBeNull();
      expect(loupeRegion()).toBeNull();
      expect(onViewChange).toHaveBeenLastCalledWith({ candidateId: 'candidate-2', comparing: false, split: 0, loupeOpen: false, loupeMode: 'after' });
    } finally {
      Reflect.deleteProperty(HTMLImageElement.prototype, 'decode');
    }
  });

  it('a seeded loupe first shown on a narrow window is forgotten: it stays closed when the window widens', () => {
    let wide = false;
    const listeners = new Set<() => void>();
    vi.stubGlobal('matchMedia', vi.fn((media: string) => ({
      get matches() { return media === '(min-width: 1024px)' ? wide : false; },
      media, onchange: null,
      addEventListener: (_: string, listener: () => void) => { listeners.add(listener); },
      removeEventListener: (_: string, listener: () => void) => { listeners.delete(listener); },
      addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
    })));
    const onViewChange = vi.fn();
    show({ loupeSource, onViewChange, initialView: { candidateId: 'candidate-1', comparing: false, split: 0, loupeOpen: true, loupeMode: 'before' } });
    expect(loupeRegion()).toBeNull();
    expect(onViewChange).toHaveBeenLastCalledWith(expect.objectContaining({ loupeOpen: false }));
    act(() => { wide = true; listeners.forEach(listener => listener()); });
    expect(screen.getByRole('button', { name: COPY.keep })).toBeTruthy();
    expect(loupeRegion()).toBeNull();
  });

});

describe('the photo shows the work from Send until the run settles (canvas-live-work)', () => {
  // A 20 × 10 mark on the left half: the person's own selection, captured at Send.
  const markRgba = new Uint8Array(20 * 10 * 4);
  for (let y = 2; y < 8; y++) for (let x = 2; x < 8; x++) markRgba[(y * 20 + x) * 4 + 3] = 255;
  const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
  const capture = (documentId: string) => ({
    binding: { documentId, revision: 0, generation: 1 },
    asset: { id: 'source', name: 'source', role: 'source' as const, width: 20, height: 10, rgbaBase64: toBase64(new Uint8Array(20 * 10 * 4)) },
    selectionMask: { id: 'mask', name: 'mask', role: 'mask' as const, width: 20, height: 10, rgbaBase64: toBase64(markRgba) },
    sourceKey: null,
  });
  beforeEach(() => {
    // jsdom has no 2D canvas; the outline only needs one to hand back a picture.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ({ createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData: () => undefined })) as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AA==');
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('lights a Point mark from its removal seed, since a pointed capture carries no selection', () => {
    const doc = createBlankDocument(200, 100, 'Product');
    act(() => useEditorStore.setState({ document: doc, viewport: { zoom: 1, panX: 0, panY: 0 } }));
    const { selectionMask: _selection, ...pointed } = capture(doc.id);
    const alpha = new Uint8Array(20 * 10);
    for (let y = 2; y < 8; y++) for (let x = 2; x < 8; x++) alpha[y * 20 + x] = 255;
    render(<GeneralImageCanvasProgress step="planning" photoStep="reading" timingLabel="0:01" latest={null} documentId={doc.id} sourceCapture={pointed} markSeed={{ width: 20, height: 10, alpha }} />);
    const energy = workspace.querySelector<HTMLElement>('[data-general-image-photo-energy]')!;
    expect(energy.dataset.generalImagePhotoEnergy).toBe('mark');
    expect(energy.querySelector<HTMLElement>('[data-energy-live]')!.dataset.energyShape).toBe('outline');
  });

  it('lights the person’s mark from the first step, and keeps a low light and a draft pill once a draft is on the photo', async () => {
    const doc = createBlankDocument(200, 100, 'Product');
    act(() => useEditorStore.setState({ document: doc, viewport: { zoom: 1, panX: 0, panY: 0 } }));
    const view = render(<GeneralImageCanvasProgress step="planning" photoStep="reading" timingLabel="0:02" latest={null} documentId={doc.id} sourceCapture={capture(doc.id)} />);
    const energy = workspace.querySelector<HTMLElement>('[data-general-image-photo-energy]')!;
    expect(energy.dataset.generalImagePhotoEnergy).toBe('mark');
    expect(energy.querySelector<HTMLElement>('[data-energy-live]')!.dataset.energyShape).toBe('outline');
    expect(workspace.querySelector('[data-general-image-photo-pill]')!.textContent).toContain(COPY.photoStep.reading);
    // A draft is shown: the light stays on the mark, held low, and the pill names the draft with the clock alone.
    view.rerender(<GeneralImageCanvasProgress step="editing" photoStep="painting" timingLabel={COPY.pillTiming(42_000, COPY.expectedMinutes(2))} suppressWaitTreatment draftNumber={1}
      latest={null} documentId={doc.id} sourceCapture={capture(doc.id)} />);
    const behind = workspace.querySelector<HTMLElement>('[data-general-image-photo-energy-behind="draft"]')!;
    expect(behind.dataset.generalImagePhotoEnergy).toBe('mark');
    expect(behind.querySelector<HTMLElement>('[data-energy-live]')!.style.getPropertyValue('--energy-level')).toBe('0.25');
    const pill = workspace.querySelector<HTMLElement>('[data-general-image-photo-pill-behind="draft"]')!;
    expect(pill.textContent).toBe(`${COPY.attemptLabel(1)}0:42`);
    expect(pill.className).toContain('floating-material');
    // The run settles: the pill goes and the light fades out (it is no longer live, nor held behind the draft).
    view.rerender(<GeneralImageCanvasProgress step="editing" photoStep={null} suppressWaitTreatment draftNumber={1} latest={null} documentId={doc.id} sourceCapture={capture(doc.id)} />);
    expect(workspace.querySelector('[data-general-image-photo-pill]')!.className).toContain('opacity-0');
    await waitFor(() => expect(workspace.querySelector('[data-general-image-photo-pill]')).toBeNull());
    expect(workspace.querySelector('[data-general-image-photo-energy] [data-energy-live]')).toBeNull();
    expect(workspace.querySelector('[data-general-image-photo-energy-behind]')).toBeNull();
    expect(workspace.querySelector('[data-general-image-photo-energy] [data-energy-leaving]')).not.toBeNull();
  });

  it('shows the clock alone without a timing history, and the shared stage words', () => {
    expect(COPY.pillTiming(42_000, COPY.expectedFirstRun)).toBe('0:42');
    expect(COPY.pillTiming(42_000, COPY.expectedMinutes(2)).replaceAll('\u00a0', ' ')).toBe('0:42 of about 2 min');
    expect(COPY.pillTiming(34_000, COPY.expectedSeconds(40)).replaceAll('\u00a0', ' ')).toBe('0:34 of about 40 s');
    expect(COPY.pillTiming(42_000, 'usually a few minutes')).toBe('0:42 · usually a few minutes');
    expect(COPY.stageTiming({ preparation: 34_000, checking: 65_000, waiting: 0 })).toBe('Planning + editing 34 s · Checking 1 min 5 s');
    expect(Object.values(COPY.photoStep)).toEqual(['Reading', 'Planning', 'Drafting', 'Checking']);
    expect(COPY.photoStepRefining).toBe('Refining');
  });

  it('continues from a partial that was on the photo instead of opening the iris, and names Keep while the run goes on', () => {
    const doc = createBlankDocument(200, 100, 'Product');
    act(() => useEditorStore.setState({ document: doc, viewport: { zoom: 1, panX: 0, panY: 0 } }));
    const progress = render(<GeneralImageCanvasProgress step="editing" photoStep="painting" latest={{ id: 'attempt-1', number: 1, pixels }} documentId={doc.id} />);
    expect(screen.getByAltText(COPY.attemptAlt(1))).toBeTruthy();
    const props: GeneralImageCanvasResultProps = { candidateId: 'candidate-1', pixels, documentId: doc.id, keepLabel: COPY.keep, busy: false,
      onKeep: vi.fn(), onTryAgain: vi.fn(), onDiscard: vi.fn() };
    render(<GeneralImageCanvasResult {...props} />);
    const reveal = workspace.querySelector<HTMLElement>('[data-general-image-reveal]')!;
    expect(reveal.dataset.generalImageRevealFrom).toBe('live');
    expect(reveal.dataset.generalImageReveal).toBe('settled');
    // Keep is always "Keep", while the run goes on and after it.
    const keep = workspace.querySelector<HTMLElement>('[data-ask-keep="bar"]')!;
    expect(keep.textContent).toBe(COPY.keep);
    progress.unmount();
    expect(workspace.querySelector<HTMLElement>('[data-ask-keep="bar"]')!.textContent).toBe(COPY.keep);
  });

  it('cues Keep once when the run settles, but not when it was stopped', () => {
    const doc = createBlankDocument(200, 100, 'Product');
    act(() => useEditorStore.setState({ document: doc, viewport: { zoom: 1, panX: 0, panY: 0 } }));
    const animate = vi.fn(() => ({ cancel: vi.fn() }));
    vi.stubGlobal('matchMedia', vi.fn((query: string) => ({ matches: query === '(min-width: 1024px)', addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, writable: true, value: animate });
    try {
      for (const readyCue of [false, true]) {
        animate.mockClear();
        const progress = render(<GeneralImageCanvasProgress step="editing" photoStep="painting" latest={null} documentId={doc.id} />);
        const result = render(<GeneralImageCanvasResult candidateId="candidate-1" pixels={pixels} documentId={doc.id} keepLabel={COPY.keep} readyCue={readyCue} busy={false}
          onKeep={vi.fn()} onTryAgain={vi.fn()} onDiscard={vi.fn()} />);
        animate.mockClear();
        progress.unmount();
        const keep = workspace.querySelector<HTMLElement>('[data-ask-keep="bar"]')!;
        expect(keep.dataset.askKeepReadyBeat).toBe(readyCue ? '1' : undefined);
        result.unmount();
      }
    } finally {
      delete (HTMLElement.prototype as { animate?: unknown }).animate;
    }
  });

  it('shows a verified zero outside as a neutral chip with a check', () => {
    show({ outsidePreservedVerified: true });
    const chip = workspace.querySelector<HTMLElement>('[data-general-image-zero-outside-badge="true"]')!;
    expect(chip.textContent).toBe(COPY.zeroOutsideBadge);
    expect(chip.className).not.toMatch(/warn|danger|border-ask/);
    expect(chip.querySelector('[data-general-image-zero-outside-check]')).not.toBeNull();
  });
});
