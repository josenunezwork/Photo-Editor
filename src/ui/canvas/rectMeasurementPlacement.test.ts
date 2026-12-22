import { describe, expect, it } from 'vitest';

import { rectMeasurementPlacement, transformMeasurementPlacement } from './CanvasView';

/**
 * The size chip's placement, and the one thing this round changed about it.
 *
 * `drawRectMeasurement` paints "1600 x 1000 px" 8px past the rect's
 * bottom-right and flips to the other side of an edge only when it would leave
 * the BITMAP. The floating chrome over that same corner — the Jobs launcher,
 * the notification bell, the view bar — is DOM painted on top of the bitmap and
 * invisible to it, so with Free Transform on a fit-to-window raster the chip
 * landed underneath the launcher.
 *
 * The reserve therefore has to be narrow, or the chip wanders away from the
 * corner it is measuring. `legacyPlacement` below is the arithmetic exactly as
 * it shipped; the table asserts that every position OUTSIDE the bottom-right
 * corner still returns it byte for byte.
 */
const CANVAS = { height: 760, width: 1096 } as const;
const BOX = { height: 20, width: 96 } as const;

function legacyPlacement(
  anchor: { x: number; y: number },
  size: { height: number; width: number },
  box: { height: number; width: number },
  canvasSize: { height: number; width: number },
): { x: number; y: number } {
  let x = anchor.x + size.width + 8;
  let y = anchor.y + size.height + 8;

  if (x + box.width > canvasSize.width - 8 && anchor.x - box.width - 8 >= 8) {
    x = anchor.x - box.width - 8;
  }

  if (y + box.height > canvasSize.height - 8 && anchor.y - box.height - 8 >= 8) {
    y = anchor.y - box.height - 8;
  }

  return {
    x: Math.min(Math.max(8, canvasSize.width - box.width - 8), Math.max(8, x)),
    y: Math.min(Math.max(8, canvasSize.height - box.height - 8), Math.max(8, y)),
  };
}

/** The reserved corner, as the chrome actually occupies it. */
function inReservedCorner(placement: { x: number; y: number }): boolean {
  return placement.x + BOX.width > CANVAS.width - 112
    && placement.y + BOX.height > CANVAS.height - 160;
}

const RECTS: ReadonlyArray<{ anchor: { x: number; y: number }; name: string; size: { height: number; width: number } }> = [
  { anchor: { x: 20, y: 20 }, name: 'top-left, small', size: { height: 60, width: 80 } },
  { anchor: { x: 20, y: 20 }, name: 'top-left, wide', size: { height: 60, width: 600 } },
  { anchor: { x: 200, y: 40 }, name: 'upper-middle', size: { height: 120, width: 200 } },
  { anchor: { x: 500, y: 40 }, name: 'upper-right of centre', size: { height: 120, width: 200 } },
  { anchor: { x: 860, y: 40 }, name: 'top-right, flips left', size: { height: 120, width: 200 } },
  { anchor: { x: 940, y: 30 }, name: 'top-right corner', size: { height: 80, width: 120 } },
  { anchor: { x: 20, y: 300 }, name: 'left-middle', size: { height: 120, width: 160 } },
  { anchor: { x: 400, y: 300 }, name: 'dead centre', size: { height: 160, width: 240 } },
  { anchor: { x: 820, y: 300 }, name: 'right-middle', size: { height: 160, width: 200 } },
  { anchor: { x: 20, y: 560 }, name: 'bottom-left', size: { height: 140, width: 160 } },
  { anchor: { x: 20, y: 640 }, name: 'bottom-left, flips up', size: { height: 100, width: 160 } },
  { anchor: { x: 300, y: 600 }, name: 'bottom-middle', size: { height: 120, width: 200 } },
  { anchor: { x: 300, y: 700 }, name: 'bottom-middle, past the floor', size: { height: 100, width: 200 } },
  { anchor: { x: 600, y: 600 }, name: 'lower-right of centre', size: { height: 100, width: 200 } },
  { anchor: { x: 700, y: 560 }, name: 'the launcher band, left half', size: { height: 120, width: 200 } },
  { anchor: { x: 820, y: 560 }, name: 'the launcher band', size: { height: 120, width: 160 } },
  { anchor: { x: 880, y: 620 }, name: 'under the launcher', size: { height: 80, width: 120 } },
  { anchor: { x: 940, y: 660 }, name: 'the corner itself', size: { height: 60, width: 100 } },
  { anchor: { x: 60, y: 60 }, name: 'fit-to-window raster', size: { height: 640, width: 980 } },
  { anchor: { x: 8, y: 8 }, name: 'whole surface', size: { height: 744, width: 1080 } },
  { anchor: { x: 500, y: 500 }, name: 'degenerate, zero size', size: { height: 0, width: 0 } },
];

describe('rectMeasurementPlacement', () => {
  it('returns the shipped position everywhere the floating chrome is not', () => {
    const changed: string[] = [];

    for (const { anchor, name, size } of RECTS) {
      const legacy = legacyPlacement(anchor, size, BOX, CANVAS);
      const next = rectMeasurementPlacement(anchor, size, BOX, CANVAS);

      if (next.x !== legacy.x || next.y !== legacy.y) {
        changed.push(name);
        continue;
      }

      expect(next, name).toEqual(legacy);
    }

    // Only the rects whose chip landed in the reserved corner moved, and the
    // reserve is two-axis: a rect that is merely low, or merely far right,
    // keeps the position it had. `under the launcher` and `the corner itself`
    // are in the list of rects and NOT in this list on purpose: both are so far
    // right that the shipped edge flip had already taken the chip out of the
    // corner, so the reserve finds nothing to do. `whole surface` is the other
    // bound — no flipped alternative fits at all, and a chip pushed off the
    // canvas would be worse than a covered one.
    expect(changed).toEqual([
      'the launcher band, left half',
      'the launcher band',
      'fit-to-window raster',
    ]);
  });

  it('lifts the chip clear of the corner the floating chrome owns', () => {
    for (const { anchor, name, size } of RECTS) {
      const legacy = legacyPlacement(anchor, size, BOX, CANVAS);

      if (!inReservedCorner(legacy)) {
        continue;
      }

      const next = rectMeasurementPlacement(anchor, size, BOX, CANVAS);

      // It either leaves the corner, or the rect is pressed so hard into it
      // that no flipped alternative fits on the surface at all.
      const flippedFits = anchor.x - BOX.width - 8 >= 8 && anchor.y - BOX.height - 8 >= 8;

      if (flippedFits) {
        expect(inReservedCorner(next), name).toBe(false);
      }
    }
  });

  it('never leaves the surface, whatever it is handed', () => {
    for (const { anchor, name, size } of RECTS) {
      const next = rectMeasurementPlacement(anchor, size, BOX, CANVAS);

      expect(next.x, name).toBeGreaterThanOrEqual(8);
      expect(next.y, name).toBeGreaterThanOrEqual(8);
      expect(next.x + BOX.width, name).toBeLessThanOrEqual(CANVAS.width);
      expect(next.y + BOX.height, name).toBeLessThanOrEqual(CANVAS.height);
    }
  });
});

describe('transformMeasurementPlacement', () => {
  const size = { height: 300, width: 500 };
  const handlesAround = (anchor: { x: number; y: number }) => [
    { x: anchor.x - 20, y: anchor.y - 13 },
    { x: anchor.x + size.width + 20, y: anchor.y - 13 },
    { x: anchor.x + size.width + 20, y: anchor.y + size.height + 13 },
    { x: anchor.x - 20, y: anchor.y + size.height + 13 },
  ];

  it('seats the chip on an edge instead of over a rotate handle', () => {
    const anchor = { x: 200, y: 200 };
    expect(transformMeasurementPlacement(anchor, size, BOX, CANVAS, [])).toEqual(rectMeasurementPlacement(anchor, size, BOX, CANVAS));
    expect(transformMeasurementPlacement(anchor, size, BOX, CANVAS, handlesAround(anchor))).toEqual({ x: 402, y: 512 });
  });

  it('goes above the layer when there is no room below it', () => {
    const anchor = { x: 200, y: 440 };
    expect(transformMeasurementPlacement(anchor, size, BOX, CANVAS, handlesAround(anchor))).toEqual({ x: 402, y: 408 });
  });
});
