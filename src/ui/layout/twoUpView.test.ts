import { describe, expect, it } from 'vitest';

import { fitView, viewFromViewport, viewportFromView, zoomViewportAt } from './twoUpView';

const photo = { width: 1600, height: 1000 };
const box = { width: 500, height: 700 };

describe('twoUpView', () => {
  it('fits the photo inside the pane and above its zoom bar', () => {
    const { zoom, panX, panY } = viewportFromView(fitView(photo, box), photo, box);
    expect(panX).toBeGreaterThanOrEqual(24);
    expect(panX + photo.width * zoom).toBeLessThanOrEqual(box.width - 23);
    expect(panY).toBeGreaterThanOrEqual(24);
    expect(panY + photo.height * zoom).toBeLessThanOrEqual(box.height - 59);
  });

  it('keeps the same photo point at the center in a box of another size', () => {
    const view = viewFromViewport({ zoom: 0.5, panX: -30, panY: 40 }, photo, box);
    const other = { width: 900, height: 400 };
    const moved = viewFromViewport(viewportFromView(view, photo, other), photo, other);
    expect(moved.zoom).toBe(0.5);
    expect(moved.x).toBeCloseTo(view.x, 2);
    expect(moved.y).toBeCloseTo(view.y, 2);
  });

  it('zooms around the pointer', () => {
    const before = { zoom: 0.5, panX: 10, panY: 20 };
    const after = zoomViewportAt(before, 2, { x: 110, y: 220 });
    expect(after.zoom).toBe(1);
    expect((110 - after.panX) / after.zoom).toBeCloseTo((110 - before.panX) / before.zoom);
    expect((220 - after.panY) / after.zoom).toBeCloseTo((220 - before.panY) / before.zoom);
  });
});
