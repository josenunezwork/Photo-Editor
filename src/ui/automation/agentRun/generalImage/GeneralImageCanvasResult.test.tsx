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
import { GeneralImageCanvasProgress, GeneralImageCanvasResult, generalImageCanvasResultFrame, generalImageRegionFrame, type GeneralImageCanvasReview, type GeneralImageCanvasResultProps } from './GeneralImageCanvasResult';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as COPY, GENERAL_IMAGE_TRY_AGAIN_REASONS } from './generalImageCanvasResultCopy';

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
  const props: GeneralImageCanvasResultProps = { candidateId: 'candidate-1', pixels, documentId: doc.id, keepLabel: 'Keep This Result', busy: false,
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
      expect(screen.getByRole('button', { name: props.keepLabel! })).toHaveProperty('disabled', true);
      expect(decode).toHaveBeenCalledOnce();
      await act(async () => finishDecode());
      expect(screen.getByAltText(COPY.resultAlt)).toHaveProperty('src', 'blob:next');
      expect(workspace.querySelector('[data-general-image-reveal="settled"]')).not.toBeNull();
      expect(screen.getByRole('button', { name: props.keepLabel! })).toHaveProperty('disabled', false);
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
    expect(screen.queryByRole('slider', { name: COPY.slider })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.compare }));
    const slider = screen.getByRole('slider', { name: COPY.slider });
    expect(slider.getAttribute('aria-valuenow')).toBe('0');
    fireEvent.keyDown(slider, { key: 'PageUp' });
    fireEvent.keyDown(slider, { key: 'PageUp' });
    expect(slider.getAttribute('aria-valuenow')).toBe('20');
    expect(image.style.clipPath).toBe('inset(0 0 0 20%)');
  });

  it('holds Before with pointer or keyboard and never Keeps while Before is held', () => {
    const { props, view } = show();
    const before = screen.getByRole('button', { name: COPY.holdBefore });
    const image = screen.getByAltText(COPY.resultAlt);
    const keep = screen.getByRole('button', { name: 'Keep This Result' });
    expect(canvasDraftPresent()).toBe(true);
    for (const key of [' ', 'Enter']) {
      fireEvent.keyDown(before, { key });
      expect(image.style.clipPath).toBe('inset(0 0 0 100%)');
      expect(keep).toHaveProperty('disabled', true);
      fireEvent.click(keep);
      expect(props.onKeep).not.toHaveBeenCalled();
      fireEvent.keyUp(before, { key });
      expect(image.style.clipPath).toBe('inset(0 0 0 0%)');
    }
    fireEvent(before, new MouseEvent('pointerdown', { button: 2, bubbles: true }));
    expect(image.style.clipPath).toBe('inset(0 0 0 0%)');
    fireEvent(before, new MouseEvent('pointerdown', { button: 0, bubbles: true }));
    expect(image.style.clipPath).toBe('inset(0 0 0 100%)');
    fireEvent.blur(before);
    expect(keep).toHaveProperty('disabled', false);
    view.unmount();
    expect(canvasDraftPresent()).toBe(false);
  });

  it('offers Keep, Try Again with one-tap reasons, and Discard', () => {
    const { props } = show();
    fireEvent.click(screen.getByRole('button', { name: 'Keep This Result' }));
    expect(props.onKeep).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('group', { name: COPY.reasons })).toBeNull();
    const retry = screen.getByRole('button', { name: COPY.fixSomething });
    fireEvent.click(retry);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('group', { name: COPY.reasons })).toBeNull();
    expect(document.activeElement).toBe(retry);
    expect(props.onDiscard).not.toHaveBeenCalled();
    fireEvent.click(retry);
    const reasons = screen.getByRole('group', { name: COPY.reasons });
    expect(within(reasons).getAllByRole('button').map(button => button.textContent)).toEqual([...GENERAL_IMAGE_TRY_AGAIN_REASONS.map(reason => reason.label), COPY.sendCorrection]);
    fireEvent.click(within(reasons).getByRole('button', { name: GENERAL_IMAGE_TRY_AGAIN_REASONS[0]!.label }));
    expect(props.onTryAgain).toHaveBeenCalledExactlyOnceWith(GENERAL_IMAGE_TRY_AGAIN_REASONS[0]!.text);
    expect(screen.queryByRole('group', { name: COPY.reasons })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.discard }));
    expect(props.onDiscard).toHaveBeenCalledTimes(1);
  });

  it('exposes the visible Before hold and names the review shortcuts on the photo controls', async () => {
    const reviewRef = createRef<GeneralImageCanvasReview | null>();
    const { props, view } = show({ reviewRef });
    const layer = screen.getByRole('region', { name: COPY.region });
    expect(reviewRef.current?.element).toBe(layer);
    const controls = [
      [COPY.holdBefore, COPY.holdBefore, ASK_ARIA_KEYS.before, ASK_ARIA_KEYS.before],
      [props.keepLabel!, COPY.keep, ASK_ARIA_KEYS.keep, ASK_ARIA_KEYS.keep],
    ] as const;
    for (const [name, label, ariaKey, hint] of controls) {
      const button = within(layer).getByRole('button', { name });
      expect(button.getAttribute('title')).toBeNull();
      expect(await tipOf(button, 'focus')).toBe(askKeyTitle(label, hint));
      expect(button.getAttribute('aria-keyshortcuts')).toBe(ariaKey);
    }
    // Discard has no tooltip (one would spend the first Esc on closing itself): its key is shown beside the button, and
    // the button's text and name stay exactly its label.
    const discard = within(layer).getByRole('button', { name: COPY.discard });
    expect(discard.getAttribute('title')).toBeNull();
    expect(discard.getAttribute('aria-keyshortcuts')).toBe(ASK_ARIA_KEYS.discard);
    expect(discard.textContent).toBe(COPY.discard);
    expect(discard.querySelector('kbd')).toBeNull();
    expect(discard.parentElement!.querySelector('kbd[aria-hidden="true"]')?.textContent).toBe('Esc');
    fireEvent.pointerMove(discard, { pointerType: 'mouse' });
    act(() => discard.focus());
    await act(() => new Promise(resolve => setTimeout(resolve, 400)));
    expect(screen.queryByRole('tooltip')).toBeNull();
    act(() => discard.blur());
    const before = within(layer).getByRole('button', { name: COPY.holdBefore });
    const hold = reviewRef.current!.holdBefore;
    act(() => hold(true));
    fireEvent.blur(before);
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
    expect(screen.queryByRole('button', { name: 'Keep This Result' })).toBeNull();
    expect(screen.getByRole('button', { name: COPY.fixSomething })).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: COPY.discard })).toHaveProperty('disabled', true);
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
  let listener: (() => void) | undefined;
  const media = { matches: true, addEventListener: (_: string, callback: () => void) => { listener = callback; }, removeEventListener: vi.fn() };
  vi.stubGlobal('matchMedia', vi.fn(() => media));
  const onPresentedChange = vi.fn();
  show({ onPresentedChange });
  expect(onPresentedChange).toHaveBeenLastCalledWith('candidate-1');
  expect(screen.getByRole('button', { name: 'Keep This Result' })).toBeTruthy();
  act(() => { media.matches = false; listener?.(); });
  expect(onPresentedChange).toHaveBeenLastCalledWith(null);
  expect(screen.queryByRole('button', { name: 'Keep This Result' })).toBeNull();
  expect(screen.getByAltText(COPY.resultAlt)).toBeTruthy();
  act(() => { media.matches = true; listener?.(); });
  expect(onPresentedChange).toHaveBeenLastCalledWith('candidate-1');
  expect(screen.getByRole('button', { name: 'Keep This Result' })).toBeTruthy();
});


it('contains comparison keys while leaving editor shortcuts available', () => {
  const { props, view } = show();
  const onKeyDown = vi.fn();
  view.rerender(<div onKeyDown={onKeyDown}><GeneralImageCanvasResult {...props} /></div>);
  const before = screen.getByRole('button', { name: COPY.holdBefore });
  fireEvent.keyDown(before, { key: 'z', ctrlKey: true });
  fireEvent.keyDown(before, { key: 'z', metaKey: true });
  expect(onKeyDown).toHaveBeenCalledTimes(2);
  fireEvent.keyDown(before, { key: ' ', ctrlKey: true });
  expect(screen.getByAltText(COPY.resultAlt).style.clipPath).toBe('inset(0 0 0 0%)');
  expect(onKeyDown).toHaveBeenCalledTimes(3);
  fireEvent.keyDown(before, { key: ' ' });
  fireEvent.keyDown(before, { key: 'ArrowRight' });
  expect(onKeyDown).toHaveBeenCalledTimes(3);
  expect(screen.getByAltText(COPY.resultAlt).style.clipPath).toBe('inset(0 0 0 100%)');
});

it('keeps through one action while review advice changes, with a visible publication state', () => {
  const { props, view } = show({ advice: COPY.draftChecking(1), keepPrimary: false });
  const keep = screen.getByRole('button', { name: props.keepLabel! });
  expect(keep).toHaveProperty('disabled', false);
  expect(keep.dataset.keepEmphasis).toBe('plain');
  expect(screen.getByRole('status').textContent).toBe(COPY.draftChecking(1));
  view.rerender(<GeneralImageCanvasResult {...props} advice={COPY.checked('The hair edge looks rough.')} />);
  expect(screen.getByRole('status').textContent).toBe(COPY.checked('The hair edge looks rough.'));
  fireEvent.click(keep);
  expect(props.onKeep).toHaveBeenCalledTimes(1);
  view.rerender(<GeneralImageCanvasResult {...props} busy />);
  expect(screen.getByRole('button', { name: COPY.keeping })).toHaveProperty('disabled', true);
});

it('blocks Keep with the browser integrity reason', () => {
  const { props } = show({ keepBlockedReason: COPY.checkFailed });
  expect(screen.getByRole('status').textContent).toBe(COPY.checkFailed);
  fireEvent.click(screen.getByRole('button', { name: props.keepLabel! }));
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
    expect(workspace.querySelector('[data-general-image-photo-sheen]')).toBeNull();
    const edge = workspace.querySelector<HTMLElement>('[data-general-image-photo-energy="photo"] [data-energy-live]')!;
    expect(edge.dataset.energy).toBe('working');
    expect(edge.dataset.energyProgress).toBe('unknown');
    expect(edge.dataset.energyOn).toBe('photo');
    expect(workspace.querySelector('[data-general-image-photo-pill-dot="static"]')).not.toBeNull();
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
    view.rerender(<GeneralImageCanvasProgress step="editing" photoStep={null} latest={null} documentId={doc.id} />);
    expect(workspace.querySelector('[data-general-image-photo-pill]')).toBeNull();
    expect(workspace.querySelector('[data-general-image-photo-energy] [data-energy-live]')).toBeNull();
    expect(workspace.querySelector('[data-general-image-photo-energy] [data-energy-leaving]')).not.toBeNull();
    act(() => { vi.advanceTimersByTime(ENERGY_LEAVE_MS - 1); });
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
    expect(workspace.querySelector('[data-general-image-photo-pill-dot="static"]')).not.toBeNull();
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
  const preview = vi.spyOn(generalImageCanvasHost, 'renderGeneralImageScaledPreviewPngAsync').mockResolvedValue(new Uint8Array([1]));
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
  const getSpy = vi.spyOn(generalImageCanvasHost, 'getGeneralImageKeepProgress').mockImplementation(() => currentFraction);
  const subSpy = vi.spyOn(generalImageCanvasHost, 'subscribeGeneralImageKeepProgress').mockImplementation((listener) => {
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

it('shows critic dissatisfaction warning beside Keep without disabling Keep', () => {
  const warning = 'The engine is not satisfied with this result: The locker tops still had a hard cut-out edge.';
  show({ criticWarning: warning });
  const bar = workspace.querySelector('[data-general-image-canvas-result-bar="true"]')!;
  const keep = within(bar as HTMLElement).getByRole('button', { name: 'Keep This Result' });
  expect(keep).toHaveProperty('disabled', false);
  const notice = bar.querySelector('[data-general-image-critic-warning="true"]');
  expect(notice?.textContent).toBe(warning);
  expect(notice?.getAttribute('role')).toBe('status');
});

it('opens Try Again only once the selected alternate has decoded', async () => {
  const { props, view } = show();
  let finishDecode!: () => void;
  const decode = vi.fn(() => new Promise<void>(resolve => { finishDecode = resolve; }));
  Object.defineProperty(HTMLImageElement.prototype, 'decode', { configurable: true, value: decode });
  vi.mocked(URL.createObjectURL).mockReturnValueOnce('blob:alternate');
  try {
    view.rerender(<GeneralImageCanvasResult {...props} candidateId="candidate-2" pixels={{ ...pixels }} />);
    const retry = screen.getByRole<HTMLButtonElement>('button', { name: COPY.fixSomething });
    fireEvent.click(retry);
    const correction = screen.queryByRole('textbox', { name: COPY.correction });
    if (correction) fireEvent.change(correction, { target: { value: 'Retain the original texture.' } });
    expect(decode).toHaveBeenCalledOnce();
    await act(async () => finishDecode());
    expect(correction).toBeNull();
    fireEvent.click(retry);
    const settledCorrection = screen.getByRole('textbox', { name: COPY.correction });
    fireEvent.change(settledCorrection, { target: { value: 'Retain the original texture.' } });
    expect(settledCorrection).toHaveProperty('value', 'Retain the original texture.');
  } finally {
    Reflect.deleteProperty(HTMLImageElement.prototype, 'decode');
  }
});

it('renders the Local/Enhanced pill, settled spend counter, post-verifier zero-outside badge, and keyboard-accessible 1:1 native loupe', async () => {
  const onSelect = vi.fn();
  const onKeepInteractionChange = vi.fn();
  const src = { width: 2, height: 1, rgbaBase64: 'AQID/wECAw8=' };
  const localPx = { width: 2, height: 1, rgbaBase64: 'Cg4S/woOEh8=' };
  const enhancedPx = { width: 2, height: 1, rgbaBase64: 'AAAA/wAAAP8=' };
  const { props, view } = show({
    pixels: enhancedPx,
    loupeSource: src,
    loupeLocalPixels: localPx,
    loupeEnhancedPixels: enhancedPx,
    settledSpendLabel: COPY.settledSpendOfCap('$0.04', '$0.50'),
    outsidePreservedVerified: true,
    onKeepInteractionChange,
    draftComparison: {
      active: 'enhanced',
      localLabel: COPY.localDraftToggle,
      enhancedLabel: COPY.enhancedDraftToggle('$0.04'),
      onSelect,
    },
  });

  // Pill renders outside bar flow (position absolute) with Local ($0) | Enhanced ($0.04), "$0.04 of $0.50", and verified badge.
  const meta = workspace.querySelector('[data-general-image-draft-meta="true"]')!;
  expect(meta).not.toBeNull();
  expect(meta.className).toContain('absolute');
  const toggleGroup = within(meta as HTMLElement).getByRole('group', { name: COPY.draftVersionGroup });
  const localBtn = within(toggleGroup).getByRole('button', { name: COPY.localDraftToggle });
  const enhancedBtn = within(toggleGroup).getByRole('button', { name: COPY.enhancedDraftToggle('$0.04') });
  expect(localBtn.getAttribute('aria-pressed')).toBe('false');
  expect(enhancedBtn.getAttribute('aria-pressed')).toBe('true');
  expect(meta.querySelector('[data-general-image-settled-spend="true"]')?.textContent).toBe('$0.04 of $0.50');
  expect(meta.querySelector('[data-general-image-zero-outside-badge="true"]')?.textContent).toBe(COPY.zeroOutsideBadge);
  expect(await tipOf(meta.querySelector('[data-general-image-zero-outside-badge="true"]')!)).toBe(PIXEL_LOCK_COPY.zeroOutsideSentence);

  // Keyboard ArrowLeft switches between Enhanced and Local cleanly.
  fireEvent.keyDown(toggleGroup, { key: 'ArrowLeft' });
  expect(onSelect).toHaveBeenCalledExactlyOnceWith('local');
  fireEvent.click(localBtn);
  expect(onSelect).toHaveBeenCalledTimes(2);

  // 1:1 native Before/After/Local/Enhanced loupe opens on demand, switches views via keyboard, and closes on Escape.
  const loupeBtn = screen.getByRole('button', { name: COPY.loupeOpen });
  expect(loupeBtn.getAttribute('aria-pressed')).toBe('false');
  expect(workspace.querySelector('[data-general-image-loupe="true"]')).toBeNull();
  fireEvent.click(loupeBtn);
  expect(loupeBtn.getAttribute('aria-pressed')).toBe('true');
  const loupe = workspace.querySelector<HTMLElement>('[data-general-image-loupe="true"]')!;
  expect(loupe).not.toBeNull();
  expect(within(loupe).getByRole('img', { name: COPY.loupeEnhancedAlt })).toBeTruthy();
  fireEvent.click(within(loupe).getByRole('button', { name: COPY.loupeBefore }));
  expect(within(loupe).getByRole('img', { name: COPY.loupeBeforeAlt })).toBeTruthy();
  fireEvent.keyDown(loupe, { key: 'ArrowRight' });
  expect(within(loupe).getByRole('img', { name: COPY.loupeLocalAlt })).toBeTruthy();
  fireEvent.keyDown(loupe, { key: 'Escape' });
  expect(workspace.querySelector('[data-general-image-loupe="true"]')).toBeNull();
  expect(document.activeElement).toBe(loupeBtn);

  // Keep hover/focus reports interaction state so background upgrades stay non-disruptive.
  const keepBtn = screen.getByRole('button', { name: props.keepLabel! });
  fireEvent.pointerEnter(keepBtn);
  expect(onKeepInteractionChange).toHaveBeenLastCalledWith(true);
  fireEvent.pointerLeave(keepBtn);
  expect(onKeepInteractionChange).toHaveBeenLastCalledWith(false);

  // Adversarial check: unverified draft must NOT render the zero-outside badge.
  // A pointer run's verified line names the engine's own edit, not the person's mark.
  // Unmount the badge first so the next hover is a fresh one (Radix opens a trigger once per pointer visit).
  view.rerender(<GeneralImageCanvasResult {...props} outsidePreservedVerified={false} />);
  view.rerender(<GeneralImageCanvasResult {...props} outsidePreservedTitle="Removed the cable. 0 pixels changed outside that edit." />);
  expect(await tipOf(workspace.querySelector('[data-general-image-zero-outside-badge="true"]')!)).toBe('Removed the cable. 0 pixels changed outside that edit.');
  view.rerender(<GeneralImageCanvasResult {...props} outsidePreservedVerified={false} />);
  expect(workspace.querySelector('[data-general-image-zero-outside-badge="true"]')).toBeNull();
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
    const props: GeneralImageCanvasResultProps = { candidateId: 'candidate-1', pixels, documentId: doc.id, keepLabel: 'Keep This Result', busy: false,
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
    expect(bar().querySelector('[data-general-image-result-part="actions"]')!.className).toContain('order-3');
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
    const pageKey = target >= current ? 'PageUp' : 'PageDown';
    const stepKey = target >= current ? 'ArrowRight' : 'ArrowLeft';
    while (remaining >= 10) { fireEvent.keyDown(slider, { key: pageKey }); remaining -= 10; }
    while (remaining > 0) { fireEvent.keyDown(slider, { key: stepKey }); remaining -= 1; }
  };

  it('starts from a seeded view for its own draft: Compare on at the split, loupe open on Before, no wipe', () => {
    const onViewChange = vi.fn();
    show({ loupeSource, onViewChange, initialView: { candidateId: 'candidate-1', comparing: true, split: 40, loupeOpen: true, loupeMode: 'before' } });
    expect(screen.getByRole('button', { name: COPY.compare }).getAttribute('aria-pressed')).toBe('true');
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
    expect(screen.getByRole('button', { name: COPY.compare }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByRole('slider', { name: COPY.slider })).toBeNull();
    expect(workspace.querySelector('[data-general-image-loupe="true"]')).toBeNull();
    expect(workspace.querySelector('[data-general-image-reveal="wiping"]')).not.toBeNull();
  });

  it('reports Compare, split and loupe changes', () => {
    const onViewChange = vi.fn();
    show({ loupeSource, onViewChange });
    expect(onViewChange).toHaveBeenLastCalledWith({ candidateId: 'candidate-1', comparing: false, split: 0, loupeOpen: false, loupeMode: 'after' });
    fireEvent.click(screen.getByRole('button', { name: COPY.compare }));
    expect(onViewChange).toHaveBeenLastCalledWith(expect.objectContaining({ comparing: true, split: 0 }));
    setSplit(35);
    expect(onViewChange).toHaveBeenLastCalledWith(expect.objectContaining({ comparing: true, split: 35 }));
    fireEvent.click(screen.getByRole('button', { name: COPY.loupeOpen }));
    const loupe = workspace.querySelector<HTMLElement>('[data-general-image-loupe="true"]')!;
    fireEvent.click(within(loupe).getByRole('button', { name: COPY.loupeBefore }));
    expect(onViewChange).toHaveBeenLastCalledWith({ candidateId: 'candidate-1', comparing: true, split: 35, loupeOpen: true, loupeMode: 'before' });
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
      expect(screen.queryByRole('button', { name: COPY.compare })).toBeNull();
      expect(onViewChange).toHaveBeenLastCalledWith(expect.objectContaining({ comparing: true, split: 40, loupeOpen: true }));
      await act(async () => finishDecode());
      expect(screen.getByRole('button', { name: COPY.compare }).getAttribute('aria-pressed')).toBe('true');
      expect(screen.getByRole('slider', { name: COPY.slider }).getAttribute('aria-valuenow')).toBe('40');
      expect(workspace.querySelector('[data-general-image-loupe="true"]')).not.toBeNull();
      // A later draft still starts with Compare off, as today.
      view.rerender(<GeneralImageCanvasResult {...props} candidateId="candidate-2" pixels={{ ...pixels }} />);
      await act(async () => finishDecode());
      expect(screen.getByRole('button', { name: COPY.compare }).getAttribute('aria-pressed')).toBe('false');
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
      expect(screen.getByRole('button', { name: COPY.compare }).getAttribute('aria-pressed')).toBe('false');
      expect(workspace.querySelector('[data-general-image-loupe="true"]')).toBeNull();
      expect(onViewChange).toHaveBeenLastCalledWith({ candidateId: 'candidate-2', comparing: false, split: 0, loupeOpen: false, loupeMode: 'after' });
    } finally {
      Reflect.deleteProperty(HTMLImageElement.prototype, 'decode');
    }
  });

  it('while a swap decodes, reports the view under the draft it belongs to', async () => {
    const onViewChange = vi.fn();
    const { props, view } = show({ loupeSource, onViewChange });
    fireEvent.click(screen.getByRole('button', { name: COPY.compare }));
    setSplit(35);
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
      screen.getByRole('button', { name: COPY.compare }).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      expect(onViewChange).toHaveBeenLastCalledWith(expect.objectContaining({ comparing: true, split: 0 }));
    });
  });
});

describe('GeneralImageCanvasResult disabled actions (ui contract rule 12)', () => {
  it('a held Keep names its reason in its description, and Keep and Discard stay the same elements as they grey out', () => {
    const reason = 'This draft did not pass its check.';
    const { props, view } = show();
    const keep = screen.getByRole('button', { name: props.keepLabel! });
    const discard = screen.getByRole('button', { name: COPY.discard });
    expect(keep).toHaveProperty('disabled', false);
    view.rerender(<GeneralImageCanvasResult {...props} keepBlockedReason={reason} busy />);
    const heldKeep = screen.getByRole('button', { name: COPY.keeping });
    expect(heldKeep).toBe(keep);
    expect(screen.getByRole('button', { name: COPY.discard })).toBe(discard);
    expect(heldKeep).toHaveProperty('disabled', true);
    expect(discard).toHaveProperty('disabled', true);
    const described = (heldKeep.getAttribute('aria-describedby') ?? '').split(' ').map(id => document.getElementById(id)?.textContent ?? '').join(' ');
    expect(described).toContain(reason);
    // The tooltip trigger is a wrapper that still takes pointer events, never the disabled button itself. Discard has
    // no tooltip, so nothing needs a wrapper there.
    expect(heldKeep.parentElement?.tagName).toBe('SPAN');
    expect(heldKeep.getAttribute('aria-keyshortcuts')).toBe(ASK_ARIA_KEYS.keep);
  });

  it('gives each tooltip trigger a real box, so the tooltip sits over its button (never display: contents)', async () => {
    const { props } = show();
    const keep = screen.getByRole('button', { name: props.keepLabel! });
    const classes = (keep.parentElement?.className ?? '').split(/\s+/);
    expect(classes).not.toContain('contents');
    expect(classes).toContain('inline-flex');
    expect(await tipOf(keep)).toBe(askKeyTitle(COPY.keep, ASK_ARIA_KEYS.keep));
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
    expect(screen.getByRole('button', { name: COPY.compare })).toBeTruthy();
    expect(loupeRegion()).toBeNull();
  });

  it('the focused Discard button is itself described by its shortcut hint', () => {
    show();
    const discard = screen.getByRole('button', { name: COPY.discard });
    const ids = (discard.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);
    expect(ids.length).toBeGreaterThan(0);
    const described = ids.map(id => document.getElementById(id)?.textContent ?? '').join(' ');
    expect(described).toContain(askKeyTitle(COPY.discard, 'Esc'));
    const hint = document.getElementById(ids[0]!)!;
    expect(hint.className).toContain('sr-only');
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

  it('lights the person’s mark from the first step, and keeps a low light and a draft pill once a draft is on the photo', () => {
    const doc = createBlankDocument(200, 100, 'Product');
    act(() => useEditorStore.setState({ document: doc, viewport: { zoom: 1, panX: 0, panY: 0 } }));
    const view = render(<GeneralImageCanvasProgress step="planning" photoStep="reading" timingLabel="0:02" latest={null} documentId={doc.id} sourceCapture={capture(doc.id)} />);
    const energy = workspace.querySelector<HTMLElement>('[data-general-image-photo-energy]')!;
    expect(energy.dataset.generalImagePhotoEnergy).toBe('mark');
    expect(energy.querySelector<HTMLElement>('[data-energy-live]')!.dataset.energyShape).toBe('outline');
    expect(workspace.querySelector('[data-general-image-photo-pill]')!.textContent).toContain(COPY.photoStep.reading);
    // A draft is shown: the light stays on the mark, held low, and the pill names the draft with the clock alone.
    view.rerender(<GeneralImageCanvasProgress step="editing" photoStep="painting" timingLabel="0:42 · usually about a minute" suppressWaitTreatment draftNumber={1}
      latest={null} documentId={doc.id} sourceCapture={capture(doc.id)} />);
    const behind = workspace.querySelector<HTMLElement>('[data-general-image-photo-energy-behind="draft"]')!;
    expect(behind.dataset.generalImagePhotoEnergy).toBe('mark');
    expect(behind.querySelector<HTMLElement>('[data-energy-live]')!.style.getPropertyValue('--energy-level')).toBe('0.25');
    const pill = workspace.querySelector<HTMLElement>('[data-general-image-photo-pill-behind="draft"]')!;
    expect(pill.textContent).toBe(`${COPY.attemptLabel(1)}0:42`);
    expect(pill.className).toContain('floating-material');
    // The run settles: the pill goes and the light fades out (it is no longer live, nor held behind the draft).
    view.rerender(<GeneralImageCanvasProgress step="editing" photoStep={null} suppressWaitTreatment draftNumber={1} latest={null} documentId={doc.id} sourceCapture={capture(doc.id)} />);
    expect(workspace.querySelector('[data-general-image-photo-pill]')).toBeNull();
    expect(workspace.querySelector('[data-general-image-photo-energy] [data-energy-live]')).toBeNull();
    expect(workspace.querySelector('[data-general-image-photo-energy-behind]')).toBeNull();
    expect(workspace.querySelector('[data-general-image-photo-energy] [data-energy-leaving]')).not.toBeNull();
  });

  it('shows the clock alone without a timing history, and the shared stage words', () => {
    expect(COPY.pillTiming(42_000, COPY.expectedFirstRun)).toBe('0:42');
    expect(COPY.pillTiming(42_000, 'usually about a minute')).toBe('0:42 · usually about a minute');
    expect(Object.values(COPY.photoStep)).toEqual(['Reading', 'Planning', 'Drafting', 'Checking']);
    expect(COPY.photoStepRefining).toBe('Refining');
  });

  it('continues from a partial that was on the photo instead of opening the iris, and names Keep while the run goes on', () => {
    const doc = createBlankDocument(200, 100, 'Product');
    act(() => useEditorStore.setState({ document: doc, viewport: { zoom: 1, panX: 0, panY: 0 } }));
    const progress = render(<GeneralImageCanvasProgress step="editing" photoStep="painting" latest={{ id: 'attempt-1', number: 1, pixels }} documentId={doc.id} />);
    expect(screen.getByAltText(COPY.attemptAlt(1))).toBeTruthy();
    const props: GeneralImageCanvasResultProps = { candidateId: 'candidate-1', pixels, documentId: doc.id, keepLabel: 'Keep This Result', keepPrimary: false, draftNumber: 1, busy: false,
      onKeep: vi.fn(), onTryAgain: vi.fn(), onDiscard: vi.fn() };
    render(<GeneralImageCanvasResult {...props} />);
    const reveal = workspace.querySelector<HTMLElement>('[data-general-image-reveal]')!;
    expect(reveal.dataset.generalImageRevealFrom).toBe('live');
    expect(reveal.dataset.generalImageReveal).toBe('settled');
    const keep = workspace.querySelector<HTMLElement>('[data-keep-emphasis]')!;
    expect(keep.textContent).toBe(COPY.keepDraftNow(1));
    expect(keep.dataset.keepEmphasis).toBe('plain');
    progress.unmount();
    expect(workspace.querySelector<HTMLElement>('[data-keep-emphasis]')!.textContent).toBe('Keep This Result');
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
        const result = render(<GeneralImageCanvasResult candidateId="candidate-1" pixels={pixels} documentId={doc.id} keepLabel="Keep This Result" keepPrimary readyCue={readyCue} draftNumber={1} busy={false}
          onKeep={vi.fn()} onTryAgain={vi.fn()} onDiscard={vi.fn()} />);
        animate.mockClear();
        progress.unmount();
        const keep = workspace.querySelector<HTMLElement>('[data-keep-emphasis]')!;
        expect(animate.mock.contexts.filter(context => context === keep)).toHaveLength(readyCue ? 1 : 0);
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
