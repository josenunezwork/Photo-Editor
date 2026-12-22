// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.stubGlobal('ResizeObserver', class {
  disconnect() {}
  observe() {}
  unobserve() {}
});
Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
Object.defineProperty(Element.prototype, 'hasPointerCapture', { configurable: true, value: () => false });
Object.defineProperty(Element.prototype, 'releasePointerCapture', { configurable: true, value: () => {} });

import type { ToolId } from '@/model/toolRegistry';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { ToolOptionsBar } from './ToolOptionsBar';
import { toolOptionsBarCopy } from './toolOptionsBarCopy';

/*
 * Two quiet failures on the paint options bar:
 * 1. Brush spacing typed 999 landed on 200 with no word of why.
 * 2. Deleting a custom brush tip removed the row that opened the confirmation,
 *    so focus fell through to the canvas (or the page) instead of staying in
 *    the brush-tip control the operator was using.
 */

const baseline = useEditorStore.getState();
const baselineToolOptions = { ...baseline.toolOptions };

function renderBar(tool: ToolId) {
  useEditorStore.getState().setDocument(createBlankDocument(128, 96, 'Spacing test'));
  useEditorStore.getState().setActiveTool(tool);
  useEditorStore.setState({ canvasSize: { dpr: 1, height: 600, width: 800 }, hubOpen: false });
  render(<CanvasActionsProvider><TooltipProvider><ToolOptionsBar /></TooltipProvider></CanvasActionsProvider>);
}

beforeEach(() => {
  useEditorStore.setState({ customBrushTips: [], decodedBrushTips: {}, toolOptions: { ...baselineToolOptions } });
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ activeTool: 'move', customBrushTips: [], decodedBrushTips: {}, toolOptions: { ...baselineToolOptions } });
});

it('says why a typed brush spacing over the maximum became 200 %', async () => {
  act(() => useEditorStore.getState().updateToolOptions({ brushSpacing: 50 }));
  renderBar('brush');
  const spacingCommits: number[] = [];
  const unsubscribe = useEditorStore.subscribe((state, previous) => {
    if (state.toolOptions.brushSpacing !== previous.toolOptions.brushSpacing) spacingCommits.push(state.toolOptions.brushSpacing);
  });
  const user = userEvent.setup();
  const field = screen.getByRole('spinbutton', { name: 'Brush spacing' }) as HTMLInputElement;

  try {
    await user.tripleClick(field);
    await user.keyboard('999{Enter}');
  } finally {
    unsubscribe();
  }

  expect(useEditorStore.getState().toolOptions.brushSpacing).toBe(200);
  expect(spacingCommits).toEqual([200]);
  expect(screen.getByText('Spacing set to the 200 % maximum.').getAttribute('role')).toBe('status');

  // The next edit clears the reason.
  await user.tripleClick(field);
  await user.keyboard('4');
  expect(screen.queryByText('Spacing set to the 200 % maximum.')).toBeNull();
});

it('says why a typed value under the minimum became the minimum, even when nothing changes', async () => {
  act(() => useEditorStore.getState().updateToolOptions({ brushSpacing: 1 }));
  renderBar('brush');
  const user = userEvent.setup();
  const field = screen.getByRole('spinbutton', { name: 'Brush spacing' }) as HTMLInputElement;

  await user.tripleClick(field);
  await user.keyboard('0{Enter}');

  expect(useEditorStore.getState().toolOptions.brushSpacing).toBe(1);
  expect(screen.getByText('Spacing set to the 1 % minimum.').getAttribute('role')).toBe('status');

  // A change from elsewhere (scrub, shortcut, preset) retires the stale reason.
  act(() => useEditorStore.getState().updateToolOptions({ brushSpacing: 30 }));
  expect(screen.queryByText('Spacing set to the 1 % minimum.')).toBeNull();
});

it('returns focus to the brush-tip control after a custom tip is deleted', async () => {
  const stored = { id: 'custom:gone', name: 'Gone tip', width: 1, height: 1, dataUrl: 'data:image/png;base64,AA==' };
  useEditorStore.setState({ customBrushTips: [stored], decodedBrushTips: {} });
  renderBar('brush');
  const user = userEvent.setup();
  const trigger = screen.getByRole('button', { name: toolOptionsBarCopy.brushTipTrigger('Round') });

  await user.click(trigger);
  expect(screen.getByText('1 of 24 imported')).not.toBeNull();
  await user.click(screen.getByRole('button', { name: 'Delete brush tip “Gone tip”' }));
  await user.click(screen.getByRole('button', { name: 'Delete Tip' }));

  expect(useEditorStore.getState().customBrushTips).toEqual([]);
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  await waitFor(() => {
    const active = document.activeElement;
    const round = screen.queryByRole('button', { name: /Round \(default\)/ });
    expect(active === trigger || (round !== null && active === round)).toBe(true);
  });
  expect(document.activeElement).not.toBe(document.body);
});
