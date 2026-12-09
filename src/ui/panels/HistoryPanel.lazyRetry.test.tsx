// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { LAZY_SURFACE_COPY as copy } from '@/ui/layout/lazySurfaceCopy';
import { HistoryPanel } from './HistoryPanel';

vi.mock('@/ui/dialogs/ClearHistoryDialog', () => ({
  ClearHistoryDialog: () => { throw new TypeError('Failed to fetch dynamically imported module: history'); },
}));
beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  useEditorStore.getState().setDocument(createBlankDocument(4, 4));
  useEditorStore.setState({ hubOpen: false });
  useEditorStore.getState().commitCompletedResourceCommand('Edit', () => undefined, () => undefined);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('keeps Retry inside the clear review visit and never clears history', async () => {
  const user = userEvent.setup();
  render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);
  await user.click(screen.getByRole('button', { name: 'More history actions' }));
  await user.click(await screen.findByRole('menuitem', { name: /^Clear .+ from history$/ }));
  const history = useEditorStore.getState().history;
  await user.click(await screen.findByRole('button', { name: copy.retry }));
  expect(await screen.findByRole('button', { name: copy.unsafeReload })).toBeTruthy();
  expect(useEditorStore.getState().history).toBe(history);
  await user.click(screen.getByRole('button', { name: copy.close }));
  expect(screen.queryByRole('region', { name: 'Clear History' })).toBeNull();
  expect(useEditorStore.getState().history).toBe(history);
});

it('still retires a pending failed review when a pointer leaves it', async () => {
  const user = userEvent.setup();
  render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);
  await user.click(screen.getByRole('button', { name: 'More history actions' }));
  await user.click(await screen.findByRole('menuitem', { name: /^Clear .+ from history$/ }));
  await screen.findByRole('button', { name: copy.retry });
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole('region', { name: 'Clear History' })).toBeNull();
  expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
});
