// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });

import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';
import { LayerOpacityControl } from './LayerOpacityControl';

function Host() {
  const layer = useEditorStore((state) => state.document!.layers[0]!);
  return <TooltipProvider><LayerOpacityControl label="Opacity" layerId={layer.id} mixed={false} tooltip="Opacity" value={layer.opacity * 100} /></TooltipProvider>;
}
const opacity = () => useEditorStore.getState().document!.layers[0]!.opacity;
const steps = () => useEditorStore.getState().history.undoStack.length;
const readout = () => document.querySelector<HTMLElement>('[data-scrub-readout]')!;
const field = () => screen.queryByRole<HTMLInputElement>('spinbutton', { name: 'Opacity' });

beforeEach(() => {
  useEditorStore.getState().newDocument(8, 8, 'transparent');
  render(<Host />);
});
afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
});

it('a click on the figure types it, in one History step', async () => {
  const before = steps();
  fireEvent.click(readout());
  expect(document.activeElement).toBe(field());
  fireEvent.change(field()!, { target: { value: '42' } });
  expect(opacity()).toBe(1);
  await act(async () => { fireEvent.keyDown(field()!, { key: 'Enter' }); });
  expect(opacity()).toBeCloseTo(0.42);
  expect(steps()).toBe(before + 1);
  expect(field()).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('slider'));
});

it('Escape leaves the figure as it was, and a number past the end stops there', async () => {
  const before = steps();
  fireEvent.click(readout());
  fireEvent.change(field()!, { target: { value: '30' } });
  await act(async () => { fireEvent.keyDown(field()!, { key: 'Escape' }); });
  expect(field()).toBeNull();
  expect([opacity(), steps()]).toEqual([1, before]);
  fireEvent.click(readout());
  fireEvent.change(field()!, { target: { value: '-500' } });
  await act(async () => { fireEvent.blur(field()!); });
  expect(opacity()).toBe(0);
});

it('a digit on the slider opens the field for it; a double-click still resets', async () => {
  const slider = screen.getByRole('slider');
  slider.focus();
  fireEvent.keyDown(slider, { key: '4' });
  expect(document.activeElement).toBe(field());
  fireEvent.change(field()!, { target: { value: '40' } });
  await act(async () => { fireEvent.keyDown(field()!, { key: 'Enter' }); });
  expect(opacity()).toBeCloseTo(0.4);
  fireEvent.click(readout());
  fireEvent.doubleClick(field()!);
  expect(field()).toBeNull();
  expect(opacity()).toBe(1);
});

it('pointer release on the slider returns keyboard focus to the canvas', async () => {
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    readonly pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; }
  });
  Object.defineProperties(Element.prototype, {
    setPointerCapture: { configurable: true, value: () => undefined },
    hasPointerCapture: { configurable: true, value: () => false },
    releasePointerCapture: { configurable: true, value: () => undefined },
  });
  const workspace = document.createElement('div');
  workspace.id = 'canvas-workspace';
  workspace.tabIndex = -1;
  document.body.append(workspace);
  const focusSpy = vi.spyOn(workspace, 'focus');
  try {
    const slider = screen.getByRole('slider');
    slider.focus();
    fireEvent.pointerDown(slider, { button: 0, pointerId: 1 });
    fireEvent.pointerUp(slider, { button: 0, pointerId: 1 });
    await act(async () => { await Promise.resolve(); });
    expect(document.activeElement).toBe(workspace);
    expect(focusSpy).toHaveBeenCalledTimes(1);
  } finally {
    workspace.remove();
    for (const key of ['setPointerCapture', 'hasPointerCapture', 'releasePointerCapture']) {
      Reflect.deleteProperty(Element.prototype, key);
    }
    vi.unstubAllGlobals();
    vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });
  }
});
