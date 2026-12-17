// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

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

/*
 * The compact number fields on the options bar hold what is typed and commit
 * once on blur or Enter. Clamping each keystroke turned "48" into "68" in Text
 * Size (min 6): the "4" snapped to 6 before the "8" arrived.
 */

function renderBar(tool: ToolId) {
  useEditorStore.getState().setDocument(createBlankDocument(128, 96, 'Draft test'));
  useEditorStore.getState().setActiveTool(tool);
  useEditorStore.setState({ canvasSize: { dpr: 1, height: 600, width: 800 }, hubOpen: false });
  render(<CanvasActionsProvider><TooltipProvider><ToolOptionsBar /></TooltipProvider></CanvasActionsProvider>);
}

const options = () => useEditorStore.getState().toolOptions;

afterEach(() => {
  cleanup();
  useEditorStore.setState({ document: null, activeTool: 'move' });
});

it('typing 48 into Text font size commits 48, not 68', async () => {
  act(() => useEditorStore.getState().updateToolOptions({ textFontSize: 24 }));
  renderBar('text');
  const user = userEvent.setup();
  const field = screen.getByRole('spinbutton', { name: 'Text font size' });

  await user.tripleClick(field);
  await user.keyboard('48');
  expect(options().textFontSize).toBe(24);
  await user.keyboard('{Enter}');

  expect(options().textFontSize).toBe(48);
  expect((field as HTMLInputElement).value).toBe('48');
});

it('a value under the minimum commits the minimum on blur', async () => {
  act(() => useEditorStore.getState().updateToolOptions({ textFontSize: 24 }));
  renderBar('text');
  const user = userEvent.setup();
  const field = screen.getByRole('spinbutton', { name: 'Text font size' });

  await user.tripleClick(field);
  await user.keyboard('2');
  expect(options().textFontSize).toBe(24);
  await user.tab();

  expect(options().textFontSize).toBe(6);
});

it('Escape restores the old value', async () => {
  act(() => useEditorStore.getState().updateToolOptions({ textFontSize: 24 }));
  renderBar('text');
  const user = userEvent.setup();
  const field = screen.getByRole('spinbutton', { name: 'Text font size' }) as HTMLInputElement;

  await user.tripleClick(field);
  await user.keyboard('90');
  await user.keyboard('{Escape}');

  expect(options().textFontSize).toBe(24);
  expect(field.value).toBe('24');
});

it('typing 12 into Radial symmetry segments commits 12', async () => {
  act(() => useEditorStore.getState().updateToolOptions({ symmetryMode: 'radial', symmetrySegments: 6 }));
  renderBar('brush');
  const user = userEvent.setup();
  const field = screen.getByRole('spinbutton', { name: 'Radial symmetry segments' });

  await user.tripleClick(field);
  await user.keyboard('12');
  await user.keyboard('{Enter}');

  expect(options().symmetrySegments).toBe(12);
});

it('Brush spacing keeps the typed draft: 05 commits 5, 0 clamps to 1 only on Enter', async () => {
  act(() => useEditorStore.getState().updateToolOptions({ brushSpacing: 10 }));
  renderBar('brush');
  const user = userEvent.setup();
  const field = screen.getByRole('spinbutton', { name: 'Brush spacing' }) as HTMLInputElement;

  await user.tripleClick(field);
  await user.keyboard('0');
  expect(field.value).toBe('0');
  expect(options().brushSpacing).toBe(10);
  await user.keyboard('5');
  await user.keyboard('{Enter}');
  expect(options().brushSpacing).toBe(5);

  await user.tripleClick(field);
  await user.keyboard('0{Enter}');
  expect(options().brushSpacing).toBe(1);
  expect(field.value).toBe('1');
});

it('Brush spacing 999 clamps to the 200 limit on Enter and shows it', async () => {
  act(() => useEditorStore.getState().updateToolOptions({ brushSpacing: 10 }));
  renderBar('brush');
  const user = userEvent.setup();
  const field = screen.getByRole('spinbutton', { name: 'Brush spacing' }) as HTMLInputElement;

  await user.tripleClick(field);
  await user.keyboard('999');
  expect(options().brushSpacing).toBe(10);
  await user.keyboard('{Enter}');
  expect(options().brushSpacing).toBe(200);
  expect(field.value).toBe('200');
});
