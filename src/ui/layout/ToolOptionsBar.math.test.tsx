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
 * The compact number fields on the options bar take simple arithmetic ("100+20", "*2", "/2") on commit and
 * print their unit as a quiet suffix that is never part of the value.
 */

function renderBar(tool: ToolId) {
  useEditorStore.getState().setDocument(createBlankDocument(128, 96, 'Math test'));
  useEditorStore.getState().setActiveTool(tool);
  useEditorStore.setState({ canvasSize: { dpr: 1, height: 600, width: 800 }, hubOpen: false });
  render(<CanvasActionsProvider><TooltipProvider><ToolOptionsBar /></TooltipProvider></CanvasActionsProvider>);
}

const options = () => useEditorStore.getState().toolOptions;

afterEach(() => {
  cleanup();
  useEditorStore.setState({ document: null, activeTool: 'move' });
});

it('Text font size accepts 100+20 and commits 120', async () => {
  act(() => useEditorStore.getState().updateToolOptions({ textFontSize: 24 }));
  renderBar('text');
  const user = userEvent.setup();
  const field = screen.getByRole('spinbutton', { name: 'Text font size' }) as HTMLInputElement;

  await user.tripleClick(field);
  await user.keyboard('100+20{Enter}');

  expect(options().textFontSize).toBe(120);
  expect(field.value).toBe('120');
});

it('a leading * doubles the current value, and the result still clamps to the field maximum', async () => {
  act(() => useEditorStore.getState().updateToolOptions({ textFontSize: 300 }));
  renderBar('text');
  const user = userEvent.setup();
  const field = screen.getByRole('spinbutton', { name: 'Text font size' }) as HTMLInputElement;

  await user.tripleClick(field);
  await user.keyboard('*2{Enter}');

  expect(options().textFontSize).toBe(400);
});

it('Fixed size marquee width takes arithmetic', async () => {
  act(() => useEditorStore.getState().updateToolOptions({ marqueeStyle: 'fixed-size', marqueeFixedWidth: 200 }));
  renderBar('marquee');
  const user = userEvent.setup();
  const field = await screen.findByRole('spinbutton', { name: 'Fixed size marquee width' }) as HTMLInputElement;

  await user.tripleClick(field);
  await user.keyboard('/2{Enter}');

  expect(options().marqueeFixedWidth).toBe(100);
});

it('Brush spacing prints a % suffix that is not part of the value', async () => {
  act(() => useEditorStore.getState().updateToolOptions({ brushSpacing: 25 }));
  renderBar('brush');
  const user = userEvent.setup();
  const field = screen.getByRole('spinbutton', { name: 'Brush spacing' }) as HTMLInputElement;
  const unit = field.parentElement?.querySelector('[data-number-unit]');

  expect(unit?.textContent).toBe('%');
  expect(field.value).toBe('25');
  await user.tripleClick(field);
  await user.keyboard('50+25{Enter}');
  expect(options().brushSpacing).toBe(75);
  expect(field.value).toBe('75');
});

it('A compact field still rejects text that is not arithmetic', async () => {
  act(() => useEditorStore.getState().updateToolOptions({ textFontSize: 24 }));
  renderBar('text');
  const user = userEvent.setup();
  const field = screen.getByRole('spinbutton', { name: 'Text font size' }) as HTMLInputElement;

  await user.tripleClick(field);
  await user.keyboard('abc{Enter}');

  expect(options().textFontSize).toBe(24);
});
