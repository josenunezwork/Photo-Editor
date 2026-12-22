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
