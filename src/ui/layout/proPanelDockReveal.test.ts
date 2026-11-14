// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

import { revealProPanelDockTarget } from './proPanelDockReveal';

function geometry(top: number, height: number): DOMRect {
  return { top, bottom: top + height, height } as DOMRect;
}
function fixture(top: number, height: number, viewportHeight = 330) {
  const viewport = document.createElement('div');
  const target = document.createElement('div');
  vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue(geometry(100, viewportHeight));
  vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(geometry(top, height));
  viewport.scrollTop = 10;
  return { viewport, target };
}

describe('Pro dock content reveal', () => {
  it('reveals clipped controls inside their own scrollport without moving focus', () => {
    const { viewport, target } = fixture(400, 100);
    const focus = document.activeElement;
    revealProPanelDockTarget(viewport, target);
    expect(viewport.scrollTop).toBe(80);
    expect(document.activeElement).toBe(focus);
  });

  it('leaves fully visible content and unrelated scrollports alone', () => {
    const { viewport, target } = fixture(150, 200);
    revealProPanelDockTarget(viewport, target);
    expect(viewport.scrollTop).toBe(10);
    expect(document.documentElement.scrollTop).toBe(0);
  });

  it('clears the sticky header and starts oversized panels at their first controls', () => {
    for (const [top, height] of [[110, 100], [400, 600]]) {
      const { viewport, target } = fixture(top, height);
      revealProPanelDockTarget(viewport, target);
      expect(viewport.scrollTop).toBe(10 + top - 136);
    }
  });

  it('does not scroll an unmeasurable or header-only viewport', () => {
    for (const height of [0, 36]) {
      const { viewport, target } = fixture(400, 100, height);
      revealProPanelDockTarget(viewport, target);
      expect(viewport.scrollTop).toBe(10);
    }
  });
});
