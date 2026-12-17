// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { MaskProperties } from './MaskProperties';
import { MASK_PROPERTIES_COPY as COPY } from './maskPropertiesCopy';

vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });
afterEach(cleanup);

function setupMask() {
  const doc = createBlankDocument(2, 2, 'white');
  doc.layers[0]!.hasMask = true;
  useEditorStore.getState().setDocument(doc);
  const view = render(<MaskProperties layer={doc.layers[0]!} documentId={doc.id} maskActive />);
  fireEvent.click(screen.getByText(COPY.properties));
  const rerender = () => {
    const latest = useEditorStore.getState().document!.layers[0]!;
    view.rerender(<MaskProperties layer={latest} documentId={doc.id} maskActive />);
  };
  return { doc, rerender };
}
/** The glyph scrubs by distance from its centre; pointer events are sent to the slider with a fixed 32 px box. */
function glyph(slider: HTMLElement) {
  vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue({
    left: 0, right: 32, width: 32, top: 0, bottom: 32, height: 32, x: 0, y: 0, toJSON: () => ({}),
  });
  let captured = false;
  slider.setPointerCapture = () => { captured = true; };
  slider.hasPointerCapture = () => captured;
  slider.releasePointerCapture = () => { captured = false; };
  const send = (type: string, clientX: number) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX, clientY: 16 });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    fireEvent(slider, event);
  };
  return { send };
}
const feather = () => useEditorStore.getState().document!.layers[0]!.maskProperties?.feather ?? 0;

describe('MaskProperties slider commits', () => {
  it('one ArrowRight writes one History entry and one Undo removes it', () => {
    const { doc, rerender } = setupMask();
    const slider = screen.getByRole('slider', { name: COPY.feather });
    slider.focus();
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    rerender();
    fireEvent.keyUp(slider, { key: 'ArrowRight' });
    rerender();
    expect(feather()).toBe(1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(doc);
  });

  it('double-clicking the thumb at the default writes no History entry', () => {
    setupMask();
    fireEvent.doubleClick(screen.getByRole('slider', { name: COPY.feather }));
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('PageUp then Undo shows 0 again and the next ArrowRight steps to 1', () => {
    const { rerender } = setupMask();
    const slider = screen.getByRole('slider', { name: COPY.feather });
    const spin = screen.getByRole('spinbutton', { name: COPY.feather }) as HTMLInputElement;
    slider.focus();
    fireEvent.keyDown(slider, { key: 'PageUp' });
    fireEvent.keyUp(slider, { key: 'PageUp' });
    rerender();
    expect(feather()).toBe(10);
    useEditorStore.getState().undo();
    rerender();
    expect(slider.getAttribute('aria-valuenow')).toBe('0');
    expect(spin.value).toBe('0');
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    fireEvent.keyUp(slider, { key: 'ArrowRight' });
    expect(feather()).toBe(1);
  });

  it('a drag that returns to its start leaves the field following external edits', () => {
    const { rerender } = setupMask();
    const slider = screen.getByRole('slider', { name: COPY.feather });
    const spin = screen.getByRole('spinbutton', { name: COPY.feather }) as HTMLInputElement;
    const pointer = glyph(slider);
    pointer.send('pointerdown', 16);
    pointer.send('pointermove', 40);
    expect(spin.value).toBe('25');
    pointer.send('pointermove', 16);
    pointer.send('pointerup', 16);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    useEditorStore.getState().setLayerMaskProperties(useEditorStore.getState().document!.layers[0]!.id, { feather: 25 });
    rerender();
    expect(spin.value).toBe('25');
    expect(slider.getAttribute('aria-valuenow')).toBe('25');
  });

  it('a feather above the glyph span reports and steps from its real value', () => {
    const doc = createBlankDocument(2, 2, 'white');
    doc.layers[0]!.hasMask = true;
    doc.layers[0]!.maskProperties = { feather: 200 };
    useEditorStore.getState().setDocument(doc);
    function Host() {
      const live = useEditorStore((state) => state.document);
      return live ? <MaskProperties layer={live.layers[0]!} documentId={live.id} maskActive /> : null;
    }
    render(<Host />);
    fireEvent.click(screen.getByText(COPY.properties));
    const slider = screen.getByRole('slider', { name: COPY.feather });
    expect(slider.getAttribute('aria-valuenow')).toBe('200');
    slider.focus();
    fireEvent.keyDown(slider, { key: 'ArrowUp' });
    fireEvent.keyUp(slider, { key: 'ArrowUp' });
    expect(feather()).toBe(201);
    fireEvent.keyDown(slider, { key: 'ArrowDown' });
    fireEvent.keyUp(slider, { key: 'ArrowDown' });
    expect(feather()).toBe(200);
    fireEvent.keyDown(slider, { key: 'ArrowDown' });
    fireEvent.keyUp(slider, { key: 'ArrowDown' });
    expect(feather()).toBe(199);
  });

  it('a feather drag is one History entry, written on release', () => {
    setupMask();
    const slider = screen.getByRole('slider', { name: COPY.feather });
    const pointer = glyph(slider);
    pointer.send('pointerdown', 16);
    pointer.send('pointermove', 28);
    pointer.send('pointermove', 40);
    expect(feather()).toBe(0);
    pointer.send('pointerup', 40);
    expect(feather()).toBe(25);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it('density is a fill bar: a burst of arrow presses is one History entry', () => {
    vi.useFakeTimers();
    try {
      setupMask();
      const bar = screen.getByRole('slider', { name: COPY.density });
      expect(bar.closest('[data-fill-bar]')).not.toBeNull();
      expect(bar.getAttribute('aria-valuenow')).toBe('100');
      bar.focus();
      for (let i = 0; i < 4; i++) fireEvent.keyDown(bar, { key: 'ArrowLeft', repeat: i > 0 });
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      expect(bar.getAttribute('aria-valuenow')).toBe('96');
      act(() => { vi.advanceTimersByTime(500); });
      expect(useEditorStore.getState().document!.layers[0]!.maskProperties?.density).toBeCloseTo(0.96);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    } finally { vi.useRealTimers(); }
  });
});

function setupConnected() {
  const doc = createBlankDocument(2, 2, 'white');
  doc.layers[0]!.hasMask = true;
  useEditorStore.getState().setDocument(doc);
  function Host() {
    const live = useEditorStore((s) => s.document);
    if (!live) return null;
    return <MaskProperties layer={live.layers[0]!} documentId={live.id} maskActive />;
  }
  render(<Host />);
  fireEvent.click(screen.getByText(COPY.properties));
}

function dragAndCancel(slider: HTMLElement, clientX: number) {
  const pointer = glyph(slider);
  pointer.send('pointerdown', 16);
  pointer.send('pointermove', 16 + clientX);
  pointer.send('pointercancel', 16 + clientX);
  pointer.send('lostpointercapture', 16 + clientX);
}

describe('MaskProperties slider gestures (round 2 findings)', () => {
  it('a cancelled drag restores the stored value in the slider and the field', () => {
    setupConnected();
    const slider = screen.getByRole('slider', { name: COPY.feather });
    const spin = screen.getByRole('spinbutton', { name: COPY.feather }) as HTMLInputElement;
    dragAndCancel(slider, 50);
    expect(feather()).toBe(0);
    expect(slider.getAttribute('aria-valuenow')).toBe('0');
    expect(spin.value).toBe('0');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('after a cancelled drag ArrowRight steps from the stored 0 to 1', () => {
    setupConnected();
    const slider = screen.getByRole('slider', { name: COPY.feather });
    dragAndCancel(slider, 50);
    slider.focus();
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    fireEvent.keyUp(slider, { key: 'ArrowRight' });
    expect(feather()).toBe(1);
  });

  it('after a cancelled drag typing 50 commits 50', () => {
    setupConnected();
    const slider = screen.getByRole('slider', { name: COPY.feather });
    const spin = screen.getByRole('spinbutton', { name: COPY.feather }) as HTMLInputElement;
    dragAndCancel(slider, 50);
    spin.focus();
    fireEvent.change(spin, { target: { value: '50' } });
    fireEvent.keyDown(spin, { key: 'Enter' });
    expect(feather()).toBe(50);
  });

  it('a held ArrowRight writes one History entry, on release', () => {
    setupConnected();
    const slider = screen.getByRole('slider', { name: COPY.feather });
    slider.focus();
    for (let i = 0; i < 5; i++) fireEvent.keyDown(slider, { key: 'ArrowRight', repeat: i > 0 });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    fireEvent.keyUp(slider, { key: 'ArrowRight' });
    expect(feather()).toBe(5);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it('keydown and keyup without a parent rerender write one History entry', () => {
    const doc = createBlankDocument(2, 2, 'white');
    doc.layers[0]!.hasMask = true;
    useEditorStore.getState().setDocument(doc);
    render(<MaskProperties layer={doc.layers[0]!} documentId={doc.id} maskActive />);
    fireEvent.click(screen.getByText(COPY.properties));
    const slider = screen.getByRole('slider', { name: COPY.feather });
    slider.focus();
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    fireEvent.keyUp(slider, { key: 'ArrowRight' });
    expect(feather()).toBe(1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it('a NaN stored feather renders as 0 without looping', () => {
    const doc = createBlankDocument(2, 2, 'white');
    doc.layers[0]!.hasMask = true;
    doc.layers[0]!.maskProperties = { feather: Number.NaN };
    useEditorStore.getState().setDocument(doc);
    render(<MaskProperties layer={doc.layers[0]!} documentId={doc.id} maskActive />);
    fireEvent.click(screen.getByText(COPY.properties));
    expect(screen.getByRole('slider', { name: COPY.feather }).getAttribute('aria-valuenow')).toBe('0');
  });
});
