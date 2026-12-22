// @vitest-environment jsdom
/**
 * The Inspector's adjustment header at its minimum width read "Adjustments 1 adjust…", and the selected
 * adjustment read "Exposure / Adjustment 1 of 1 / Exposure". The header is a title plus a count chip that never
 * truncates; the selected adjustment names itself once, "Exposure" (with a "1 of 2" pill only when there are several), and keeps the full position for
 * screen readers. The stack count shows only while searching, the order help is one short line.
 */
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { PropertiesPanel } from './PropertiesPanel';

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  useEditorStore.getState().setDocument(null);
});
afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  vi.unstubAllGlobals();
});

function renderInspector() {
  render(<CanvasActionsProvider><TooltipProvider><PropertiesPanel /></TooltipProvider></CanvasActionsProvider>);
}

function header(): HTMLElement {
  const node = document.querySelector('[data-inspector-effects-header]');
  if (!(node instanceof HTMLElement)) throw new Error('Expected the effect section header');
  return node;
}

/** What a sighted person reads: text outside sr-only and aria-hidden-free visible nodes. */
function visibleText(root: Element): string {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let text = '';
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest('.sr-only')) continue;
    text += node.textContent ?? '';
  }
  return text;
}

describe('Inspector adjustment header', () => {

  it('keeps "None yet" with no adjustments', () => {
    act(() => { useEditorStore.getState().newDocument(40, 30, 'transparent'); });
    renderInspector();
    expect(visibleText(header())).toContain('None yet');
    expect(header().querySelector('[data-effect-count-chip]')).toBeNull();
  });
});
