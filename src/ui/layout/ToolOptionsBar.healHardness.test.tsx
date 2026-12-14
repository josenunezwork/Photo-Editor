// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { ToolId } from '@/model/toolRegistry';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { ToolOptionsBar } from './ToolOptionsBar';

vi.stubGlobal('ResizeObserver', class {
  observe() {}
  unobserve() {}
  disconnect() {}
});
Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
Object.defineProperty(Element.prototype, 'hasPointerCapture', { configurable: true, value: () => false });
Object.defineProperty(Element.prototype, 'releasePointerCapture', { configurable: true, value: () => {} });

function renderFor(tool: ToolId, options: Parameters<ReturnType<typeof useEditorStore.getState>['updateToolOptions']>[0]) {
  useEditorStore.getState().setDocument(createBlankDocument(128, 96, 'Heal hardness'));
  useEditorStore.getState().setActiveTool(tool);
  useEditorStore.setState({ canvasSize: { dpr: 1, height: 600, width: 800 }, hubOpen: false });
  act(() => useEditorStore.getState().updateToolOptions(options));
  render(<CanvasActionsProvider><TooltipProvider><ToolOptionsBar /></TooltipProvider></CanvasActionsProvider>);
  return screen.getByRole('slider', { name: 'Brush hardness' });
}

beforeEach(() => { useEditorStore.setState({ document: null }); });
afterEach(() => { cleanup(); useEditorStore.setState({ document: null, activeTool: 'move' }); });

it('heal in automatic mode shows the 80 the dab uses, within 80-95', () => {
  const slider = renderFor('heal', { brushHardness: 20, healAutomatic: true });
  expect(slider.getAttribute('aria-valuenow')).toBe('80');
  expect(slider.getAttribute('aria-valuemin')).toBe('80');
  expect(slider.getAttribute('aria-valuemax')).toBe('95');
});

it('heal with a sampled source shows 0-95 and caps 100 at 95', () => {
  const slider = renderFor('heal', { brushHardness: 100, healAutomatic: false });
  expect(slider.getAttribute('aria-valuenow')).toBe('95');
  expect(slider.getAttribute('aria-valuemin')).toBe('0');
  expect(slider.getAttribute('aria-valuemax')).toBe('95');
});

it('brush still shows its raw hardness over 0-100', () => {
  const slider = renderFor('brush', { brushHardness: 20, healAutomatic: true });
  expect(slider.getAttribute('aria-valuenow')).toBe('20');
  expect(slider.getAttribute('aria-valuemax')).toBe('100');
});
