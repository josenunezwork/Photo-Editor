import { describe, expect, it } from 'vitest';
import {
  clampRefinementPanel,
  placeRefinementPanel,
  REFINEMENT_PANEL_DEFAULT_BOTTOM_INSET,
} from './selectionRefinementPlacement';

describe('refinement panel placement', () => {
  it('opens on the opposite side of a right-hand selection', () => {
    expect(placeRefinementPanel({ width: 900, height: 600 }, { width: 288, height: 400 }, { x: 550, y: 0, w: 350, h: 600 }, { panX: 0, panY: 0, zoom: 1 }).x).toBe(8);
  });
  it('keeps a remembered or dragged position inside a smaller viewport', () => {
    expect(clampRefinementPanel({ x: 1000, y: -80 }, { width: 800, height: 550 }, { width: 288, height: 400 })).toEqual({ x: 504, y: 8 });
  });
  it('anchors top-right and clears the bottom-left selection HUD and bottom bar on a full-canvas selection', () => {
    const host = { width: 976, height: 764 };
    const panel = { width: 320, height: 390 };
    const point = placeRefinementPanel(
      host,
      panel,
      { x: 0, y: 0, w: 1200, h: 900 },
      { panX: 90, panY: 36, zoom: 0.61 },
      {
        top: 36,
        left: 40,
        right: 12,
        bottom: 56,
        obstacles: [
          { x: 12, y: 668, w: 520, h: 38 }, // bottom-left selection HUD
          { x: 490, y: 716, w: 320, h: 36 }, // bottom-right view bar
        ],
      },
    );
    expect(point).toEqual({ x: host.width - panel.width - 12, y: 36 });
    expect(point.y + panel.height).toBeLessThanOrEqual(host.height - REFINEMENT_PANEL_DEFAULT_BOTTOM_INSET);
  });
  it('avoids a top-spanning selection while staying clear of the canvas bottom bar', () => {
    const host = { width: 960, height: 760 };
    const panel = { width: 320, height: 340 };
    const point = placeRefinementPanel(
      host,
      panel,
      { x: 0, y: 0, w: 960, h: 280 },
      { panX: 0, panY: 0, zoom: 1 },
    );
    expect(point.y).toBe(host.height - panel.height - REFINEMENT_PANEL_DEFAULT_BOTTOM_INSET);
    expect(point.y + panel.height).toBeLessThanOrEqual(host.height - REFINEMENT_PANEL_DEFAULT_BOTTOM_INSET);
  });
  it('prefers the unobstructed bottom corner when a bottom-left selection HUD blocks bottom-left', () => {
    const host = { width: 960, height: 760 };
    const panel = { width: 320, height: 320 };
    const point = placeRefinementPanel(
      host,
      panel,
      { x: 0, y: 0, w: 960, h: 280 },
      { panX: 0, panY: 0, zoom: 1 },
      {
        obstacles: [{ x: 12, y: 650, w: 420, h: 40 }],
      },
    );
    expect(point.x).toBe(host.width - panel.width - 8);
    expect(point.y).toBe(host.height - panel.height - REFINEMENT_PANEL_DEFAULT_BOTTOM_INSET);
  });
});
