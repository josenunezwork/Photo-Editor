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

function renderArmed(tool: ToolId) {
  useEditorStore.getState().setDocument(createBlankDocument(128, 96, 'Clone source escape'));
  useEditorStore.getState().setActiveTool(tool);
  useEditorStore.setState({ canvasSize: { dpr: 1, height: 600, width: 800 }, hubOpen: false });
  act(() => useEditorStore.getState().updateToolOptions({
    cloneSourceArmed: true,
    ...(tool === 'heal' ? { healAutomatic: false } : {}),
  }));
  render(<CanvasActionsProvider><TooltipProvider><ToolOptionsBar /></TooltipProvider></CanvasActionsProvider>);
  // The listener is only useful if the toggle is actually on screen and armed.
  expect(screen.getByRole('button', { name: /Set source/i }).getAttribute('aria-pressed')).toBe('true');
}

function pressEscape(init: { preventFirst?: boolean; target?: EventTarget } = {}) {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' });
  if (init.preventFirst) {
    event.preventDefault();
  }
  act(() => { (init.target ?? window).dispatchEvent(event); });
  return event;
}

const armed = () => useEditorStore.getState().toolOptions.cloneSourceArmed;

beforeEach(() => { useEditorStore.setState({ document: null }); });
afterEach(() => {
  cleanup();
  act(() => useEditorStore.getState().updateToolOptions({ cloneSourceArmed: false, healAutomatic: true }));
  useEditorStore.setState({ document: null, activeTool: 'move' });
});

it('Escape disarms Set source for Clone and claims the key', () => {
  renderArmed('clone');
  const event = pressEscape({ target: document.body });
  expect(armed()).toBe(false);
  expect(event.defaultPrevented).toBe(true);
});

it('Escape disarms Set source for Heal too', () => {
  renderArmed('heal');
  pressEscape({ target: document.body });
  expect(armed()).toBe(false);
});

// A canvas gesture that already handled Escape keeps it: the toggle stays armed.
it('an Escape something else already handled leaves it armed', () => {
  renderArmed('clone');
  pressEscape({ preventFirst: true, target: document.body });
  expect(armed()).toBe(true);
});

it('an Escape typed in a text field leaves it armed', () => {
  renderArmed('clone');
  const input = document.createElement('input');
  document.body.appendChild(input);
  pressEscape({ target: input });
  expect(armed()).toBe(true);
  input.remove();
});

it('other keys leave it armed', () => {
  renderArmed('clone');
  act(() => { document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' })); });
  expect(armed()).toBe(true);
});
