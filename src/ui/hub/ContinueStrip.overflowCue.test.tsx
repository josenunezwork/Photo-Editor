// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DocumentTabSummary } from '@/lib/document/documentTabs';
import { TooltipProvider } from '@/ui/primitives';

import { ContinueStrip } from './ContinueStrip';
import { CONTINUE_STRIP_COPY } from './continueStripCopy';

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
  it('renders an accessible non-tab-stop button with tooltip when the strip overflows to the right', async () => {
    const onContinue = vi.fn();
    const { container } = render(
      <TooltipProvider>
        <ContinueStrip activeTabId="doc-1" onContinue={onContinue} tabs={SIX_TABS} />
      </TooltipProvider>,
    );
    setupScroller(container, { scrollWidth: 1200, clientWidth: 600 });

    const button = screen.getByRole('button', { name: 'Show more open documents' });
    expect(button.getAttribute('type')).toBe('button');
    expect(button.tabIndex).toBe(-1);
    expect(button.className).not.toContain('pointer-events-none');
    expect(button.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');

    const gradient = container.querySelector('.bg-gradient-to-l');
    expect(gradient?.getAttribute('aria-hidden')).toBe('true');
    expect(gradient?.className).toContain('pointer-events-none');

    act(() => {
      button.focus();
    });
    expect((await screen.findByRole('tooltip')).textContent).toContain(CONTINUE_STRIP_COPY.showMore);
  });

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

  it('does not render the overflow button when scrollWidth equals clientWidth', () => {
    const onContinue = vi.fn();
    const { container } = render(
      <TooltipProvider>
        <ContinueStrip activeTabId="doc-1" onContinue={onContinue} tabs={SIX_TABS} />
      </TooltipProvider>,
    );
    setupScroller(container, { scrollWidth: 600, clientWidth: 600 });

    expect(screen.queryByRole('button', { name: 'Show more open documents' })).toBeNull();
    expect(container.querySelector('.bg-gradient-to-l')).toBeNull();
  });
});
