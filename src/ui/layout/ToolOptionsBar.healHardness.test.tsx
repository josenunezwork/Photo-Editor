// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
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
  const slider = renderFor('heal', { healHardness: 20, healAutomatic: true });
  expect(slider.getAttribute('aria-valuenow')).toBe('80');
  expect(slider.getAttribute('aria-valuemin')).toBe('80');
  expect(slider.getAttribute('aria-valuemax')).toBe('95');
});

it('heal with a sampled source shows 0-95 and caps 100 at 95', () => {
  const slider = renderFor('heal', { healHardness: 100, healAutomatic: false });
  expect(slider.getAttribute('aria-valuenow')).toBe('95');
  expect(slider.getAttribute('aria-valuemin')).toBe('0');
  expect(slider.getAttribute('aria-valuemax')).toBe('95');
});

it('brush still shows its raw hardness over 0-100', () => {
  const slider = renderFor('brush', { brushHardness: 20, healHardness: 90, healAutomatic: true });
  expect(slider.getAttribute('aria-valuenow')).toBe('20');
  expect(slider.getAttribute('aria-valuemax')).toBe('100');
});

function hardnessSlider() {
  return screen.getByRole('slider', { name: 'Brush hardness' });
}

function switchTool(tool: ToolId) {
  act(() => useEditorStore.getState().setActiveTool(tool));
}

it('setting Heal to 0 leaves the Brush hardness at 80', () => {
  const slider = renderFor('heal', { brushHardness: 80, healHardness: 80, healAutomatic: false });
  slider.focus();
  fireEvent.keyDown(slider, { key: 'Home' });
  expect(hardnessSlider().getAttribute('aria-valuenow')).toBe('0');
  expect(useEditorStore.getState().toolOptions.healHardness).toBe(0);
  switchTool('brush');
  expect(hardnessSlider().getAttribute('aria-valuenow')).toBe('80');
  expect(useEditorStore.getState().toolOptions.brushHardness).toBe(80);
});

it('setting Brush to 30 leaves Heal on its own value, floored while automatic', () => {
  const slider = renderFor('brush', { brushHardness: 80, healHardness: 90, healAutomatic: false });
  act(() => useEditorStore.getState().updateToolOptions({ brushHardness: 30 }));
  expect(slider.getAttribute('aria-valuenow')).toBe('30');
  switchTool('heal');
  expect(hardnessSlider().getAttribute('aria-valuenow')).toBe('90');
  act(() => useEditorStore.getState().updateToolOptions({ healHardness: 10, healAutomatic: true }));
  expect(hardnessSlider().getAttribute('aria-valuenow')).toBe('80');
  expect(useEditorStore.getState().toolOptions.brushHardness).toBe(30);
});
