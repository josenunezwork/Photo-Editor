// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { HistoryPanel } from './HistoryPanel';

// The Pro dock reserves History three rows plus its counters line (`proPanelDockHistoryHeight`).
// Following the newest step brings that line into view too, so the view ends on it and the rows
// above stay whole instead of an earlier row being cut at the top edge.
let reveals: { target: Element; options: unknown }[] = [];

beforeEach(() => {
  reveals = [];
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value(this: Element, options: unknown) { reveals.push({ target: this, options }); },
  });
  useEditorStore.setState({ hubOpen: false, zenMode: false, showPanels: true, experienceMode: 'pro', collapsedPanels: { ...useEditorStore.getState().collapsedPanels, history: false } });
  useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Dock footer'));
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  vi.restoreAllMocks();
});

function addSteps(count: number) {
  act(() => {
    for (let index = 0; index < count; index += 1) {
      useEditorStore.getState().commitCompletedResourceCommand('Paint ' + index.toString(), () => undefined, () => undefined);
    }
  });
}

describe('History counters line in the dock', () => {
  it('follows the newest step down to the counters line, then keeps the step itself in view', () => {
    render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);
    reveals = [];
    addSteps(3);
    const stats = screen.getByRole('group', { name: 'History statistics' });
    const current = screen.getByRole('option', { name: /^Current state/ });
    const order = reveals.map(reveal => reveal.target);
    expect(order).toContain(stats);
    expect(order.lastIndexOf(stats)).toBeLessThan(order.lastIndexOf(current));
    expect(reveals.find(reveal => reveal.target === stats)?.options).toEqual({ block: 'nearest', inline: 'nearest' });
    // 8 px below the line keeps the bookmarks block's edge out of the view.
    expect(stats.className).toContain('scroll-mb-2');
  });

  it('leaves the counters line alone while an earlier step is current', () => {
    render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);
    addSteps(3);
    reveals = [];
    act(() => { useEditorStore.getState().undo(); });
    const stats = screen.getByRole('group', { name: 'History statistics' });
    expect(reveals.some(reveal => reveal.target === stats)).toBe(false);
    expect(reveals.some(reveal => reveal.target === screen.getByRole('option', { name: /^Current state/ }))).toBe(true);
  });
});
