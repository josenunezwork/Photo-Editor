// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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
    const root = slider.parentElement!.parentElement as HTMLElement;
    vi.spyOn(root, 'getBoundingClientRect').mockReturnValue({
      left: 0, right: 1000, width: 1000, top: 0, bottom: 20, height: 20, x: 0, y: 0, toJSON: () => ({}),
    });
    const track = root.querySelector('[data-slider-track]') as HTMLElement;
    let captured = false;
    track.setPointerCapture = () => { captured = true; };
    track.hasPointerCapture = () => captured;
    track.releasePointerCapture = () => { captured = false; };
    const pointer = (type: string, clientX: number) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      fireEvent(track, event);
    };
    pointer('pointerdown', 50);
    expect(spin.value).toBe('50');
    pointer('pointermove', 0);
    pointer('pointerup', 0);
    useEditorStore.getState().setLayerMaskProperties(useEditorStore.getState().document!.layers[0]!.id, { feather: 25 });
    rerender();
    expect(spin.value).toBe('25');
    expect(slider.getAttribute('aria-valuenow')).toBe('25');
  });
});
