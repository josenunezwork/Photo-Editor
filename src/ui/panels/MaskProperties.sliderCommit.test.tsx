// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { createBlankDocument } from '@/model/Document';
import { hasActiveMaskPropertiesDraft, useEditorStore } from '@/state/editorStore';
import { MaskProperties } from './MaskProperties';
import { MASK_PROPERTIES_COPY as COPY } from './maskPropertiesCopy';

vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });
afterEach(cleanup);

function setupMask() {
  const doc = createBlankDocument(2, 2, 'white');
  doc.layers[0]!.hasMask = true;
  useEditorStore.getState().setDocument(doc);
  const view = render(<MaskProperties layer={doc.layers[0]!} documentId={doc.id} maskActive />);
  fireEvent.click(screen.getByRole('button', { name: new RegExp('^' + COPY.properties) }));
  const rerender = () => {
    const latest = useEditorStore.getState().document!.layers[0]!;
    view.rerender(<MaskProperties layer={latest} documentId={doc.id} maskActive />);
  };
  return { doc, rerender };
}
/** The glyph scrubs by distance from its centre, slower near 0; pointer events are sent to the slider with a fixed 32 px box. */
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
const density = () => useEditorStore.getState().document!.layers[0]!.maskProperties?.density ?? 1;

function fillBarDrag(slider: HTMLElement) {
  vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue({
    left: 0, right: 100, width: 100, top: 0, bottom: 32, height: 32, x: 0, y: 0, toJSON: () => ({}),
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
    expect(spin.value).toBe('13');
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
    fireEvent.click(screen.getByRole('button', { name: new RegExp('^' + COPY.properties) }));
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

  it('a feather drag previews live and writes one History entry on release', () => {
    const { doc } = setupMask();
    const slider = screen.getByRole('slider', { name: COPY.feather });
    const pointer = glyph(slider);
    pointer.send('pointerdown', 16);
    pointer.send('pointermove', 28);
    expect(feather()).toBeGreaterThan(0);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    pointer.send('pointermove', 40);
    expect(feather()).toBe(13);
    expect(isTransientRenderRevision(useEditorStore.getState().document!.revision)).toBe(true);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    pointer.send('pointerup', 40);
    expect(feather()).toBe(13);
    expect(isTransientRenderRevision(useEditorStore.getState().document!.revision)).toBe(false);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().history.undoStack[0]!.label).toBe('Feather layer mask');
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(doc);
  });

  it('a density drag previews live and writes one History entry immediately on release', () => {
    const { doc } = setupMask();
    const bar = screen.getByRole('slider', { name: COPY.density });
    const pointer = fillBarDrag(bar);
    pointer.send('pointerdown', 80);
    pointer.send('pointermove', 60);
    expect(density()).toBeCloseTo(0.8);
    expect(isTransientRenderRevision(useEditorStore.getState().document!.revision)).toBe(true);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    pointer.send('pointermove', 50);
    expect(density()).toBeCloseTo(0.7);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    pointer.send('pointerup', 50);
    expect(density()).toBeCloseTo(0.7);
    expect(isTransientRenderRevision(useEditorStore.getState().document!.revision)).toBe(false);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().history.undoStack[0]!.label).toBe('Layer mask density');
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(doc);
  });

  it('Escape during a feather drag restores the starting value with zero History entries', () => {
    const doc = createBlankDocument(2, 2, 'white');
    doc.layers[0]!.hasMask = true;
    doc.layers[0]!.maskProperties = { feather: 12 };
    useEditorStore.getState().setDocument(doc);
    function Host() {
      const live = useEditorStore((s) => s.document);
      return live ? <MaskProperties layer={live.layers[0]!} documentId={live.id} maskActive /> : null;
    }
    render(<Host />);
    fireEvent.click(screen.getByRole('button', { name: new RegExp('^' + COPY.properties) }));
    const slider = screen.getByRole('slider', { name: COPY.feather });
    const spin = screen.getByRole('spinbutton', { name: COPY.feather }) as HTMLInputElement;
    const pointer = glyph(slider);
    pointer.send('pointerdown', 16);
    pointer.send('pointermove', 40);
    expect(feather()).toBe(49);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    fireEvent.keyDown(window, { key: 'Escape' });
    pointer.send('pointerup', 40);
    expect(useEditorStore.getState().document).toBe(doc);
    expect(feather()).toBe(12);
    expect(slider.getAttribute('aria-valuenow')).toBe('12');
    expect(spin.value).toBe('12');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('Escape during a density drag restores the starting value with zero History entries', () => {
    const doc = createBlankDocument(2, 2, 'white');
    doc.layers[0]!.hasMask = true;
    doc.layers[0]!.maskProperties = { density: 0.8 };
    useEditorStore.getState().setDocument(doc);
    function Host() {
      const live = useEditorStore((s) => s.document);
      return live ? <MaskProperties layer={live.layers[0]!} documentId={live.id} maskActive /> : null;
    }
    render(<Host />);
    fireEvent.click(screen.getByRole('button', { name: new RegExp('^' + COPY.properties) }));
    const bar = screen.getByRole('slider', { name: COPY.density });
    const spin = screen.getByRole('spinbutton', { name: COPY.density }) as HTMLInputElement;
    const pointer = fillBarDrag(bar);
    pointer.send('pointerdown', 80);
    pointer.send('pointermove', 50);
    expect(density()).toBeCloseTo(0.5);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    fireEvent.keyDown(window, { key: 'Escape' });
    pointer.send('pointerup', 50);
    expect(useEditorStore.getState().document).toBe(doc);
    expect(density()).toBeCloseTo(0.8);
    expect(bar.getAttribute('aria-valuenow')).toBe('80');
    expect(spin.value).toBe('80');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('a connected feather drag keeps the glyph range stable while live preview updates the layer', () => {
    const doc = createBlankDocument(2, 2, 'white');
    doc.layers[0]!.hasMask = true;
    doc.layers[0]!.maskProperties = { feather: 40 };
    useEditorStore.getState().setDocument(doc);
    function Host() {
      const live = useEditorStore((s) => s.document);
      return live ? <MaskProperties layer={live.layers[0]!} documentId={live.id} maskActive /> : null;
    }
    render(<Host />);
    fireEvent.click(screen.getByRole('button', { name: new RegExp('^' + COPY.properties) }));
    const slider = screen.getByRole('slider', { name: COPY.feather });
    expect(slider.getAttribute('aria-valuemax')).toBe('60');
    const pointer = glyph(slider);
    pointer.send('pointerdown', 16);
    pointer.send('pointermove', 32);
    expect(feather()).toBeGreaterThan(40);
    expect(slider.getAttribute('aria-valuemax')).toBe('60');
    pointer.send('pointerup', 32);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it('density is a fill bar: a burst of arrow presses previews live and joins into one History entry', () => {
    vi.useFakeTimers();
    try {
      setupMask();
      const bar = screen.getByRole('slider', { name: COPY.density });
      expect(bar.closest('[data-fill-bar]')).not.toBeNull();
      expect(bar.getAttribute('aria-valuenow')).toBe('100');
      bar.focus();
      for (let i = 0; i < 4; i++) fireEvent.keyDown(bar, { key: 'ArrowLeft', repeat: i > 0 });
      expect(density()).toBeCloseTo(0.96);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      expect(bar.getAttribute('aria-valuenow')).toBe('96');
      act(() => { vi.advanceTimersByTime(500); });
      expect(useEditorStore.getState().document!.layers[0]!.maskProperties?.density).toBeCloseTo(0.96);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    } finally { vi.useRealTimers(); }
  });

  it('a shortcut key during a density arrow burst writes the burst before the shortcut runs', () => {
    vi.useFakeTimers();
    try {
      setupMask();
      const bar = screen.getByRole('slider', { name: COPY.density });
      bar.focus();
      fireEvent.keyDown(bar, { key: 'ArrowLeft' });
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      fireEvent.keyDown(bar, { key: 'j', metaKey: true });
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
      expect(density()).toBeCloseTo(0.99);
      expect(isTransientRenderRevision(useEditorStore.getState().document!.revision)).toBe(false);
    } finally { vi.useRealTimers(); }
  });

  it('reports the live drag to autosave until release', () => {
    setupMask();
    const pointer = glyph(screen.getByRole('slider', { name: COPY.feather }));
    expect(hasActiveMaskPropertiesDraft()).toBe(false);
    pointer.send('pointerdown', 16);
    pointer.send('pointermove', 40);
    expect(hasActiveMaskPropertiesDraft()).toBe(true);
    pointer.send('pointerup', 40);
    expect(hasActiveMaskPropertiesDraft()).toBe(false);
  });

  it('Escape during a density arrow burst cancels and restores the starting value', () => {
    vi.useFakeTimers();
    try {
      const { doc } = setupMask();
      const bar = screen.getByRole('slider', { name: COPY.density });
      bar.focus();
      fireEvent.keyDown(bar, { key: 'ArrowLeft' });
      fireEvent.keyDown(bar, { key: 'ArrowLeft', repeat: true });
      expect(density()).toBeCloseTo(0.98);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      fireEvent.keyDown(bar, { key: 'Escape' });
      act(() => { vi.advanceTimersByTime(500); });
      expect(useEditorStore.getState().document).toBe(doc);
      expect(density()).toBe(1);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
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
  fireEvent.click(screen.getByRole('button', { name: new RegExp('^' + COPY.properties) }));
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
    fireEvent.click(screen.getByRole('button', { name: new RegExp('^' + COPY.properties) }));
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
    fireEvent.click(screen.getByRole('button', { name: new RegExp('^' + COPY.properties) }));
    expect(screen.getByRole('slider', { name: COPY.feather }).getAttribute('aria-valuenow')).toBe('0');
  });

  it('Escape discards an inline FillBar edit without closing Mask Properties', () => {
    setupConnected();
    const slider = screen.getByRole('slider', { name: COPY.density });
    slider.focus();
    fireEvent.keyDown(slider, { key: 'Enter' });
    const inline = screen.getByRole('textbox', { name: COPY.density + ' value' }) as HTMLInputElement;
    fireEvent.keyDown(inline, { key: 'ArrowDown', shiftKey: true });
    expect(inline.value).toBe('90');
    fireEvent.keyDown(inline, { key: 'Escape' });
    expect(screen.getByRole('slider', { name: COPY.density })).toBe(document.activeElement);
    expect(screen.getByRole('slider', { name: COPY.density }).getAttribute('aria-valuenow')).toBe('100');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
});
