// @vitest-environment jsdom
import { readFileSync } from 'node:fs';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { watchDevicePixelRatio } from './devicePixelRatioWatch';

/** Like a browser: a query's `change` fires only when the ratio leaves or re-enters the value it was made for. */
function installScreen(initial: number) {
  let ratio = initial;
  const queries: string[] = [];
  const live = new Set<{ ratio: number; listener: () => void }>();
  vi.spyOn(window, 'devicePixelRatio', 'get').mockImplementation(() => ratio);
  vi.stubGlobal('matchMedia', (query: string) => {
    queries.push(query);
    const own = Number(/([\d.]+)dppx/u.exec(query)?.[1]);
    return {
      addEventListener: (_type: string, listener: () => void) => { live.add({ ratio: own, listener }); },
      removeEventListener: (_type: string, listener: () => void) => {
        for (const entry of live) if (entry.listener === listener) live.delete(entry);
      },
    };
  });
  const moveTo = (next: number) => {
    const previous = ratio;
    ratio = next;
    for (const entry of [...live]) if ((entry.ratio === previous) !== (entry.ratio === next)) entry.listener();
  };
  return { live, moveTo, queries };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('watchDevicePixelRatio', () => {
  it('reports every move between displays, not only the first, and stops after cleanup', () => {
    const screen = installScreen(1);
    const onChange = vi.fn();
    const stop = watchDevicePixelRatio(onChange);

    screen.moveTo(2);
    screen.moveTo(1);
    screen.moveTo(2);
    expect(onChange).toHaveBeenCalledTimes(3);
    expect(screen.queries).toEqual(['(resolution: 1dppx)', '(resolution: 2dppx)', '(resolution: 1dppx)', '(resolution: 2dppx)']);
    expect(screen.live.size).toBe(1);

    stop();
    expect(screen.live.size).toBe(0);
    screen.moveTo(1);
    expect(onChange).toHaveBeenCalledTimes(3);
  });

  it('does not re-arm when the listener itself stops the watch', () => {
    const screen = installScreen(1);
    const stop = watchDevicePixelRatio(() => stop());
    screen.moveTo(2);
    expect(screen.live.size).toBe(0);
  });

  it('does nothing where the browser has no media queries', () => {
    vi.stubGlobal('matchMedia', undefined);
    expect(() => watchDevicePixelRatio(vi.fn())()).not.toThrow();
    vi.stubGlobal('matchMedia', () => undefined);
    expect(() => watchDevicePixelRatio(vi.fn())()).not.toThrow();
  });

  it('is what resizes the canvas stage, through the presentation hold', () => {
    const canvasView = readFileSync('src/ui/canvas/CanvasView.tsx', 'utf8');
    expect(canvasView).toContain('const stopPixelRatioWatch = watchDevicePixelRatio(syncCanvasStageSize);');
    expect(canvasView).toContain('stopPixelRatioWatch();');
  });
});
