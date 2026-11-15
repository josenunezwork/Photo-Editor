import { describe, expect, it } from 'vitest';
import { clampRefinementPanel, placeRefinementPanel } from './selectionRefinementPlacement';

describe('refinement panel placement', () => {
  it('opens on the opposite side of a right-hand selection', () => {
    expect(placeRefinementPanel({ width: 900, height: 600 }, { width: 288, height: 400 }, { x: 550, y: 0, w: 350, h: 600 }, { panX: 0, panY: 0, zoom: 1 }).x).toBe(8);
  });
  it('keeps a remembered or dragged position inside a smaller viewport', () => {
    expect(clampRefinementPanel({ x: 1000, y: -80 }, { width: 800, height: 550 }, { width: 288, height: 400 })).toEqual({ x: 504, y: 8 });
  });
});
