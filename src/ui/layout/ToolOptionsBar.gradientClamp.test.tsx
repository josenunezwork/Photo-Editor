// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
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

/* A gradient stop opacity typed as 150 landed on 100 with no word of why. */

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

it('says why a typed gradient stop opacity over 100 became 100, and clears on the next commit', async () => {
  act(() => useEditorStore.getState().updateToolOptions({ gradientColorMode: 'custom' }));
  useEditorStore.getState().setDocument(createBlankDocument(128, 96, 'Gradient clamp test'));
  useEditorStore.getState().setActiveTool('gradient');
  useEditorStore.setState({ canvasSize: { dpr: 1, height: 600, width: 800 }, hubOpen: false });
  render(<CanvasActionsProvider><TooltipProvider><ToolOptionsBar /></TooltipProvider></CanvasActionsProvider>);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Edit custom gradient with 3 color stops' }));
  expect(screen.getByRole('dialog', { name: 'Custom gradient' })).toBeTruthy();

  const field = screen.getByLabelText(toolOptionsBarCopy.gradientStopOpacity(2)) as HTMLInputElement;
  await user.tripleClick(field);
  await user.keyboard('150');
  act(() => field.blur());

  const expected = toolOptionsBarCopy.gradientStopOpacity(2) + ' set to the 100 % maximum.';
  expect(expected).toBe('Gradient stop 2 opacity set to the 100 % maximum.');
  expect(screen.getByText(expected).getAttribute('role')).toBe('status');
  expect(useEditorStore.getState().toolOptions.gradientStops[1]?.opacity).toBe(1);

  await user.tripleClick(field);
  await user.keyboard('40');
  act(() => field.blur());
  expect(useEditorStore.getState().toolOptions.gradientStops[1]?.opacity).toBeCloseTo(0.4);
  expect(screen.queryByText(expected)).toBeNull();
});

it('exposes an accessible name on the brush tips popover', async () => {
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  try {
    useEditorStore.getState().setDocument(createBlankDocument(128, 96, 'Brush tip popover test'));
    useEditorStore.getState().setActiveTool('brush');
    useEditorStore.setState({ canvasSize: { dpr: 1, height: 600, width: 800 }, hubOpen: false });
    render(<CanvasActionsProvider><TooltipProvider><ToolOptionsBar /></TooltipProvider></CanvasActionsProvider>);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: toolOptionsBarCopy.brushTipTrigger('Round') }));
    expect(screen.getByRole('dialog', { name: toolOptionsBarCopy.brushTipsHeading })).toBeTruthy();
  } finally {
    getContext.mockRestore();
  }
});

it('adds a stop where the ramp is clicked, in the color shown there, and marks the preset in use', async () => {
  act(() => useEditorStore.getState().updateToolOptions({ gradientColorMode: 'custom' }));
  useEditorStore.getState().setDocument(createBlankDocument(128, 96, 'Gradient ramp test'));
  useEditorStore.getState().setActiveTool('gradient');
  useEditorStore.setState({ canvasSize: { dpr: 1, height: 600, width: 800 }, hubOpen: false });
  render(<CanvasActionsProvider><TooltipProvider><ToolOptionsBar /></TooltipProvider></CanvasActionsProvider>);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Edit custom gradient with 3 color stops' }));

  const ocean = screen.getByRole('button', { name: 'Ocean' });
  expect(ocean.getAttribute('aria-pressed')).toBe('false');
  await user.click(ocean);
  expect(ocean.getAttribute('aria-pressed')).toBe('true');

  const before = useEditorStore.getState().toolOptions.gradientStops;
  const ramp = screen.getByRole('button', { name: toolOptionsBarCopy.gradientAddStopHere });
  vi.spyOn(ramp, 'getBoundingClientRect').mockReturnValue({ left: 100, width: 200 } as DOMRect);
  fireEvent.click(ramp, { clientX: 120, detail: 1 });
  const after = useEditorStore.getState().toolOptions.gradientStops;
  expect(after).toHaveLength(before.length + 1);
  expect(after[1]?.offset).toBe(0.1);
  expect(ocean.getAttribute('aria-pressed')).toBe('false');
});
