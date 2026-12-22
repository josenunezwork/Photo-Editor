// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DocumentTabSummary } from '@/lib/document/documentTabs';
import { TooltipProvider } from '@/ui/primitives';

import { ContinueStrip } from './ContinueStrip';

const SIX_TABS: DocumentTabSummary[] = Array.from({ length: 6 }, (_, index) => ({
  id: `doc-${index + 1}`,
  title: `Photo ${index + 1}`,
  kind: 'document',
  dirty: index % 2 === 1,
  memoryBytes: 0,
}));

class StubResizeObserver {
  static callbacks = new Set<ResizeObserverCallback>();
  private readonly callback: ResizeObserverCallback;

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
  }

  observe() {
    StubResizeObserver.callbacks.add(this.callback);
  }

  unobserve() {}

  disconnect() {
    StubResizeObserver.callbacks.delete(this.callback);
  }

  static trigger() {
    for (const callback of StubResizeObserver.callbacks) {
      callback([], {} as ResizeObserver);
    }
  }
}

function setupScroller(container: HTMLElement, dims: { scrollWidth: number; clientWidth: number; scrollLeft?: number }) {
  const scroller = container.querySelector('[data-hub-continue-scroll]');
  if (!(scroller instanceof HTMLDivElement)) {
    throw new Error('Missing continue strip scroller');
  }
  const scrollBy = vi.fn();
  Object.defineProperties(scroller, {
    scrollWidth: { configurable: true, value: dims.scrollWidth },
    clientWidth: { configurable: true, value: dims.clientWidth },
    scrollLeft: { configurable: true, writable: true, value: dims.scrollLeft ?? 0 },
    scrollBy: { configurable: true, value: scrollBy },
  });
  act(() => {
    StubResizeObserver.trigger();
  });
  return { scroller, scrollBy };
}

beforeEach(() => {
  StubResizeObserver.callbacks.clear();
  vi.stubGlobal('ResizeObserver', StubResizeObserver);
});

afterEach(() => {
  cleanup();
  StubResizeObserver.callbacks.clear();
  vi.unstubAllGlobals();
});

describe('ContinueStrip overflow cue', () => {

  it('scrolls the strip right on click without activating any card underneath', () => {
    const onContinue = vi.fn();
    const { container } = render(
      <TooltipProvider>
        <ContinueStrip activeTabId="doc-1" onContinue={onContinue} tabs={SIX_TABS} />
      </TooltipProvider>,
    );
    const { scrollBy } = setupScroller(container, { scrollWidth: 1200, clientWidth: 600 });

    const button = screen.getByRole('button', { name: 'Show more open documents' });
    fireEvent.click(button);

    expect(scrollBy).toHaveBeenCalledTimes(1);
    expect(scrollBy).toHaveBeenCalledWith({ left: 480, behavior: 'smooth' });
    expect((scrollBy.mock.calls[0]?.[0] as ScrollToOptions).left).toBeGreaterThan(0);
    expect(onContinue).not.toHaveBeenCalled();
  });

  it('uses auto scroll behavior when prefers-reduced-motion matches', () => {
    const matchMedia = vi.fn((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    vi.stubGlobal('matchMedia', matchMedia);

    const onContinue = vi.fn();
    const { container } = render(
      <TooltipProvider>
        <ContinueStrip activeTabId="doc-1" onContinue={onContinue} tabs={SIX_TABS} />
      </TooltipProvider>,
    );
    const { scrollBy } = setupScroller(container, { scrollWidth: 1200, clientWidth: 600 });

    fireEvent.click(screen.getByRole('button', { name: 'Show more open documents' }));

    expect(matchMedia).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)');
    expect(scrollBy).toHaveBeenCalledWith({ left: 480, behavior: 'auto' });
    expect(onContinue).not.toHaveBeenCalled();
  });
});
