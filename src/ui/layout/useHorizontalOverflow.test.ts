// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { NO_HORIZONTAL_OVERFLOW, useHorizontalOverflow } from './useHorizontalOverflow';

interface Metrics {
  clientWidth: number;
  scrollLeft: number;
  scrollWidth: number;
}

interface ObservedRow {
  content: HTMLElement;
  metrics: Metrics;
  scrollBy: ReturnType<typeof vi.fn>;
  viewport: HTMLElement;
}

/** Every ResizeObserver instance made while a case runs, with what it watches. */
const observers: Array<{ callback: () => void; disconnected: boolean; targets: Element[] }> = [];

class TestResizeObserver {
  private readonly entry: (typeof observers)[number];

  constructor(callback: () => void) {
    this.entry = { callback, disconnected: false, targets: [] };
    observers.push(this.entry);
  }

  observe(target: Element): void {
    this.entry.targets.push(target);
  }

  disconnect(): void {
    this.entry.disconnected = true;
  }

  unobserve(): void {
    // The hook only ever disconnects.
  }
}

/**
 * jsdom has no layout, so the three numbers the hook reads are installed on the
 * element itself and moved by the cases.
 */
function makeRow(metrics: Metrics): ObservedRow {
  const viewport = document.createElement('div');
  const content = document.createElement('div');
  viewport.appendChild(content);
  document.body.appendChild(viewport);

  Object.defineProperty(viewport, 'clientWidth', { configurable: true, get: () => metrics.clientWidth });
  Object.defineProperty(viewport, 'scrollWidth', { configurable: true, get: () => metrics.scrollWidth });
  Object.defineProperty(viewport, 'scrollLeft', { configurable: true, get: () => metrics.scrollLeft });

  const scrollBy = vi.fn();
  Object.defineProperty(viewport, 'scrollBy', { configurable: true, value: scrollBy });

  return { content, metrics, scrollBy, viewport };
}

function mount(row: ObservedRow) {
  const ref = createRef<HTMLElement>();
  (ref as { current: HTMLElement | null }).current = row.viewport;

  return renderHook(() => useHorizontalOverflow(ref));
}

beforeEach(() => {
  observers.length = 0;
  vi.stubGlobal('ResizeObserver', TestResizeObserver);
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('useHorizontalOverflow', () => {
  it('reports no overflow while the row fits, so neither control can arm', () => {
    const row = makeRow({ clientWidth: 400, scrollLeft: 0, scrollWidth: 400 });

    const { result } = mount(row);

    expect(result.current.overflow).toEqual(NO_HORIZONTAL_OVERFLOW);
  });

  it('reports overflow at the start when the row is wider than its box', () => {
    const row = makeRow({ clientWidth: 190, scrollLeft: 0, scrollWidth: 460 });

    const { result } = mount(row);

    expect(result.current.overflow).toEqual({ atEnd: false, atStart: true, present: true });
  });

  it('flips to the far end once the row has been scrolled there', () => {
    const row = makeRow({ clientWidth: 190, scrollLeft: 0, scrollWidth: 460 });
    const { result } = mount(row);

    act(() => {
      row.metrics.scrollLeft = 120;
      row.viewport.dispatchEvent(new Event('scroll'));
    });
    expect(result.current.overflow).toEqual({ atEnd: false, atStart: false, present: true });

    act(() => {
      row.metrics.scrollLeft = 270;
      row.viewport.dispatchEvent(new Event('scroll'));
    });
    expect(result.current.overflow).toEqual({ atEnd: true, atStart: false, present: true });
  });

  it('observes the viewport and its content so a resize on either side is measured', () => {
    const row = makeRow({ clientWidth: 460, scrollLeft: 0, scrollWidth: 460 });
    const { result } = mount(row);

    expect(observers).toHaveLength(1);
    expect(observers[0].targets).toEqual([row.viewport, row.content]);

    act(() => {
      row.metrics.clientWidth = 190;
      observers[0].callback();
    });

    expect(result.current.overflow).toEqual({ atEnd: false, atStart: true, present: true });
  });

  it('republishes nothing when a measurement repeats, so an observer cannot loop', () => {
    const row = makeRow({ clientWidth: 190, scrollLeft: 0, scrollWidth: 460 });
    const { result } = mount(row);
    const first = result.current.overflow;

    act(() => {
      observers[0].callback();
      observers[0].callback();
    });

    expect(result.current.overflow).toBe(first);
  });

  it('pages by three quarters of the box, never less than a whole control', () => {
    const row = makeRow({ clientWidth: 400, scrollLeft: 0, scrollWidth: 900 });
    const { result } = mount(row);

    act(() => {
      result.current.scrollByPage('next');
    });
    expect(row.scrollBy).toHaveBeenLastCalledWith({ behavior: 'smooth', left: 300 });

    act(() => {
      result.current.scrollByPage('previous');
    });
    expect(row.scrollBy).toHaveBeenLastCalledWith({ behavior: 'smooth', left: -300 });

    row.metrics.clientWidth = 40;
    act(() => {
      result.current.scrollByPage('next');
    });
    expect(row.scrollBy).toHaveBeenLastCalledWith({ behavior: 'smooth', left: 160 });
  });

  it('uses instant paging when the viewer prefers reduced motion', () => {
    const matchMedia = vi.fn().mockReturnValue({ matches: true });
    vi.stubGlobal('matchMedia', matchMedia);
    const row = makeRow({ clientWidth: 400, scrollLeft: 0, scrollWidth: 900 });
    const { result } = mount(row);

    act(() => result.current.scrollByPage('next'));

    expect(matchMedia).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)');
    expect(row.scrollBy).toHaveBeenCalledWith({ behavior: 'auto', left: 300 });
  });

  it('stops listening when the owner unmounts', () => {
    const row = makeRow({ clientWidth: 190, scrollLeft: 0, scrollWidth: 460 });
    const { result, unmount } = mount(row);
    const settled = result.current.overflow;

    unmount();

    act(() => {
      row.metrics.scrollLeft = 270;
      row.viewport.dispatchEvent(new Event('scroll'));
    });

    expect(observers[0].disconnected).toBe(true);
    expect(result.current.overflow).toBe(settled);
  });

  it('measures nothing and pages nothing when the row was never mounted', () => {
    const ref = createRef<HTMLElement>();

    const { result } = renderHook(() => useHorizontalOverflow(ref));

    expect(result.current.overflow).toEqual(NO_HORIZONTAL_OVERFLOW);
    expect(() => result.current.scrollByPage('next')).not.toThrow();
    expect(observers).toHaveLength(0);
  });
});
