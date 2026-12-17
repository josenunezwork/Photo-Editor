// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.stubGlobal('ResizeObserver', class {
  disconnect() {}
  observe() {}
  unobserve() {}
});
Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { ToolOptionsBar } from './ToolOptionsBar';
import { toolOptionsBarCopy } from './toolOptionsBarCopy';

/* Typing 57 or 7 into a gradient stop opacity field read back 56.99999999999999 or 7.000000000000001. */

const baseline = useEditorStore.getState();
const freshOptions = () => ({ ...baseline.toolOptions, gradientStops: baseline.toolOptions.gradientStops.map((stop) => ({ ...stop })) });

beforeEach(() => {
  useEditorStore.setState({ toolOptions: freshOptions() });
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ activeTool: 'move', toolOptions: freshOptions() });
});

async function openGradientStop1OpacityField() {
  act(() => useEditorStore.getState().updateToolOptions({ gradientColorMode: 'custom' }));
  useEditorStore.getState().setDocument(createBlankDocument(128, 96, 'Gradient stop opacity round test'));
  useEditorStore.getState().setActiveTool('gradient');
  useEditorStore.setState({ canvasSize: { dpr: 1, height: 600, width: 800 }, hubOpen: false });
  render(<CanvasActionsProvider><TooltipProvider><ToolOptionsBar /></TooltipProvider></CanvasActionsProvider>);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Edit custom gradient with 3 color stops' }));
  const field = screen.getByLabelText(toolOptionsBarCopy.gradientStopOpacity(1)) as HTMLInputElement;
  return { field, user };
}

it('shows 57 after typing 57 and pressing Enter into gradient stop 1 opacity', async () => {
  const { field, user } = await openGradientStop1OpacityField();

  await user.tripleClick(field);
  await user.keyboard('57{Enter}');

  expect(field.value).toBe('57');
  expect(useEditorStore.getState().toolOptions.gradientStops[0]?.opacity).toBe(0.57);
});

it('shows 7 after typing 7 and pressing Enter into gradient stop 1 opacity', async () => {
  const { field, user } = await openGradientStop1OpacityField();

  await user.tripleClick(field);
  await user.keyboard('7{Enter}');

  expect(field.value).toBe('7');
  expect(useEditorStore.getState().toolOptions.gradientStops[0]?.opacity).toBe(0.07);
});

it('keeps one decimal place when typing 57.5 into gradient stop 1 opacity', async () => {
  const { field, user } = await openGradientStop1OpacityField();

  await user.tripleClick(field);
  await user.keyboard('57.5{Enter}');

  expect(field.value).toBe('57.5');
  expect(useEditorStore.getState().toolOptions.gradientStops[0]?.opacity).toBe(0.575);
});
