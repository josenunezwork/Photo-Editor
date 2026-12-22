// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { DEFAULT_INSPECTOR_DISCLOSURE_PREFS, persistInspectorDisclosurePrefs } from '@/lib/shell/panelDockView';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider, useCanvasActionsRegistry, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { PropertiesPanel } from './PropertiesPanel';

// Two finds from a real-browser check of the Pro dock at 1280x720 and 1440x900.
let frames: FrameRequestCallback[] = [];
beforeEach(() => {
  frames = [];
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
  vi.stubGlobal('cancelAnimationFrame', () => {});
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  persistInspectorDisclosurePrefs(DEFAULT_INSPECTOR_DISCLOSURE_PREFS);
  useEditorStore.getState().setDocument(null);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useEditorStore.getState().setDocument(null);
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

function Publisher({ actions }: { actions: CanvasActions }) {
  const registry = useCanvasActionsRegistry();
  useLayoutEffect(() => registry.setActions(actions), [actions, registry]);
  return null;
}

it('keeps a layer style number field to its value, its label printed once in the row above', () => {
  useEditorStore.getState().newDocument(160, 90, 'transparent');
  useEditorStore.getState().addLayerStyle('stroke');
  render(<CanvasActionsProvider><TooltipProvider><PropertiesPanel /></TooltipProvider></CanvasActionsProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Layer styles 1 style' }));
  const fields = screen.getAllByRole('spinbutton', { name: /^Stroke (Opacity|Width)$/ });
  expect(fields).toHaveLength(2);
  // A visible "Stroke Opacity" beside the field overflowed its 68 px cell and scrolled the Inspector sideways.
  for (const field of fields) {
    expect(field.closest('label')?.textContent ?? '').toBe('');
    expect(field.closest('[data-layer-style-param]')?.textContent).toMatch(/^(Opacity%|Widthpx)$/);
  }
});

it('ends a hover preview once the layout moves its chip out from under a still pointer', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  // jsdom has no PointerEvent; the chip only previews for a mouse or pen.
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    pointerType: string;
    constructor(type: string, init: MouseEventInit & { pointerType?: string } = {}) { super(type, init); this.pointerType = init.pointerType ?? ''; }
  });
  useEditorStore.getState().newDocument(40, 30, 'transparent');
  const preview = vi.fn(() => true);
  const actions = { previewEffectSolo: vi.fn(() => true), previewLookPreset: preview } as unknown as CanvasActions;
  render(<CanvasActionsProvider><Publisher actions={actions} /><TooltipProvider><PropertiesPanel /></TooltipProvider></CanvasActionsProvider>);
  const chip = document.querySelector<HTMLButtonElement>('button[data-look-preset-id]')!;
  let top = 0;
  chip.getBoundingClientRect = () => ({ left: 0, right: 80, top, bottom: top + 24, x: 0, y: top, width: 80, height: 24, toJSON: () => ({}) });
  fireEvent.pointerEnter(chip, { pointerType: 'mouse', buttons: 0, clientX: 20, clientY: 10 });
  act(() => { vi.advanceTimersByTime(200); });
  expect(preview).toHaveBeenCalledWith(expect.objectContaining({ kind: 'show' }));
  const runFrames = () => act(() => { const due = frames; frames = []; due.forEach(frame => frame(0)); });
  runFrames();
  expect(chip.getAttribute('data-look-previewing')).toBe('true');
  // The Inspector grew above the Looks; no pointer event arrives.
  top = 120;
  runFrames();
  expect(preview).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'hide' }));
  expect(chip.getAttribute('data-look-previewing')).toBe('false');
  expect(frames).toHaveLength(0);
});
