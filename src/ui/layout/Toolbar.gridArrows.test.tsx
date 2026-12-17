// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/ui/primitives', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives')>()),
  Tooltip: ({ children, content }: { children: ReactNode; content: ReactNode }) => (
    <span>
      {children}
      <span role="tooltip">{content}</span>
    </span>
  ),
}));

import { DEFAULT_BACKGROUND_COLOR, DEFAULT_FOREGROUND_COLOR, useEditorStore } from '@/state/editorStore';
import { TOOL_IDS } from '@/model/toolRegistry';
import { createBlankDocument } from '@/model/Document';
import { TOOLBAR_COPY } from './toolbarCopy';
import { Toolbar } from './Toolbar';

Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: vi.fn() });

const RESET = {
  activeTool: 'move' as const,
  backgroundColor: DEFAULT_BACKGROUND_COLOR,
  document: null,
  experienceMode: 'pro' as const,
  foregroundColor: DEFAULT_FOREGROUND_COLOR,
};

beforeEach(() => useEditorStore.setState(RESET));
afterEach(() => {
  cleanup();
  useEditorStore.setState(RESET);
  vi.clearAllMocks();
});

/** jsdom has no layout: stand in 36px buttons and a rail of the given height (see Toolbar.test.tsx). */
function withRailHeight(railHeight: number, run: () => void) {
  const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
  const clientHeight = Object.getOwnPropertyDescriptor(Element.prototype, 'clientHeight');
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) { return this.tagName === 'BUTTON' ? 36 : 0; },
  });
  Object.defineProperty(Element.prototype, 'clientHeight', {
    configurable: true,
    get(this: Element) { return this.id === 'editor-tool-rail' ? railHeight : 0; },
  });
  try {
    run();
  } finally {
    if (offsetHeight) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeight);
    if (clientHeight) Object.defineProperty(Element.prototype, 'clientHeight', clientHeight);
    globalThis.document.documentElement.style.removeProperty('--toolbar-w');
  }
}

function renderRail() {
  useEditorStore.setState({ document: createBlankDocument(64, 48, 'Rail arrows'), experienceMode: 'pro' });
  render(<Toolbar />);
  const toolbar = screen.getByRole('toolbar', { name: 'Editor tools' });
  const stops = within(toolbar).getAllByRole('button').filter((button) => (
    button.getAttribute('aria-label')?.includes(' tool, shortcut ') ?? false
  ));
  expect(stops).toHaveLength(TOOL_IDS.length);
  return { stops, toolbar };
}

describe('Toolbar two-column arrows', () => {
  it('moves Left and Right across the two columns and stays put at an edge', () => {
    withRailHeight(600, () => {
      const { stops } = renderRail();
      expect(globalThis.document.getElementById('editor-tool-rail')?.getAttribute('data-tool-columns')).toBe('2');
      const rows = Math.ceil(TOOL_IDS.length / 2);

      stops[0].focus();
      fireEvent.keyDown(stops[0], { key: 'ArrowRight' });
      expect(globalThis.document.activeElement).toBe(stops[rows]);

      fireEvent.keyDown(stops[rows], { key: 'ArrowLeft' });
      expect(globalThis.document.activeElement).toBe(stops[0]);

      // Left edge: nothing to the left of the first column.
      fireEvent.keyDown(stops[0], { key: 'ArrowLeft' });
      expect(globalThis.document.activeElement).toBe(stops[0]);

      // Right edge: nothing to the right of the second column.
      stops[rows].focus();
      fireEvent.keyDown(stops[rows], { key: 'ArrowRight' });
      expect(globalThis.document.activeElement).toBe(stops[rows]);

      // A first-column row with no partner (odd count) stays put too.
      const last = rows - 1;
      stops[last].focus();
      fireEvent.keyDown(stops[last], { key: 'ArrowRight' });
      expect(globalThis.document.activeElement).toBe(stops[last + rows] ?? stops[last]);

      expect(globalThis.document.getElementById('editor-tool-keyboard-hint')?.textContent)
        .toBe(TOOLBAR_COPY.keyboardInstructionsGrid);
    });
  });

  it('keeps focus and swallows Left and Right on the one-column rail', () => {
    withRailHeight(1100, () => {
      const canvasKeys = vi.fn();
      globalThis.document.addEventListener('keydown', canvasKeys);
      try {
        const { stops } = renderRail();
        expect(globalThis.document.getElementById('editor-tool-rail')?.getAttribute('data-tool-columns')).toBe('1');

        stops[0].focus();
        fireEvent.keyDown(stops[0], { key: 'ArrowRight' });
        expect(globalThis.document.activeElement).toBe(stops[0]);
        fireEvent.keyDown(stops[0], { key: 'ArrowLeft' });
        expect(globalThis.document.activeElement).toBe(stops[0]);
        expect(canvasKeys).not.toHaveBeenCalled();
        expect(globalThis.document.getElementById('editor-tool-keyboard-hint')?.textContent)
          .toBe(TOOLBAR_COPY.keyboardInstructions);
      } finally {
        globalThis.document.removeEventListener('keydown', canvasKeys);
      }
    });
  });
});
