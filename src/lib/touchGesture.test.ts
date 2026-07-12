import { describe, expect, it } from 'vitest';

import { viewportForPinch } from './touchGesture';

describe('viewportForPinch', () => {
  it('keeps the anchored document point under the moving gesture center', () => {
    const viewport = viewportForPinch(
      { anchor: { x: 100, y: 50 }, startDistance: 100, startZoom: 1 },
      { x: 100, y: 100 },
      { x: 300, y: 100 },
    );

    expect(viewport).toEqual({ zoom: 2, panX: 0, panY: 0 });
  });

  it('clamps extreme zoom without losing the center anchor', () => {
    const viewport = viewportForPinch(
      { anchor: { x: 10, y: 20 }, startDistance: 1, startZoom: 64 },
      { x: 0, y: 0 },
      { x: 1000, y: 0 },
    );

    expect(viewport.zoom).toBe(64);
    expect(viewport.panX + 10 * viewport.zoom).toBe(500);
    expect(viewport.panY + 20 * viewport.zoom).toBe(0);
  });
});
