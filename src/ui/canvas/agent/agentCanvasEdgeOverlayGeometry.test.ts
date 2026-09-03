import { describe, expect, it } from 'vitest';

import {
  CANVAS_EDGE_OVERLAY_BOTTOM_GAP_PX_V1,
  CANVAS_EDGE_OVERLAY_LANE_WIDTH_PX_V1,
  CANVAS_EDGE_OVERLAY_MIN_RAIL_LENGTH_PX_V1,
  CANVAS_EDGE_OVERLAY_TOP_GAP_PX_V1,
  CANVAS_EDGE_OVERLAY_TRACK_WIDTH_PX_V1,
  canvasEdgeOverlayRailBandV1,
  deriveCanvasEdgeOverlayDocumentRectV1,
  type CanvasEdgeOverlayGeometryV1,
} from './agentCanvasEdgeOverlayGeometry';

const CANVAS = Object.freeze({ width: 1_200, height: 900 });

function geometry(
  overrides: Partial<CanvasEdgeOverlayGeometryV1> = {},
): CanvasEdgeOverlayGeometryV1 {
  return Object.freeze({
    documentRect: Object.freeze({ left: 100, top: 50, right: 900, bottom: 850 }),
    canvasSize: CANVAS,
    zoom: 1,
    bottomInsetPx: 0,
    ...overrides,
  });
}

describe('deriveCanvasEdgeOverlayDocumentRectV1', () => {
  it('is exactly the shipped pan/zoom arithmetic, clamped into the canvas box', () => {
    const rect = deriveCanvasEdgeOverlayDocumentRectV1(
      { panX: 120, panY: 60, zoom: 2 },
      { width: 300, height: 200 },
      CANVAS,
    );
    expect(rect).toEqual({ left: 120, top: 60, right: 720, bottom: 460 });
  });

  it('clamps a document panned past the canvas edges instead of reporting off-screen pixels', () => {
    const rect = deriveCanvasEdgeOverlayDocumentRectV1(
      { panX: -400, panY: -200, zoom: 4 },
      { width: 600, height: 400 },
      CANVAS,
    );
    expect(rect).toEqual({ left: 0, top: 0, right: 1_200, bottom: 900 });
  });

  it('tracks pan and zoom rather than a fixed rectangle', () => {
    const first = deriveCanvasEdgeOverlayDocumentRectV1(
      { panX: 10, panY: 10, zoom: 1 },
      { width: 400, height: 300 },
      CANVAS,
    );
    const zoomed = deriveCanvasEdgeOverlayDocumentRectV1(
      { panX: 10, panY: 10, zoom: 1.5 },
      { width: 400, height: 300 },
      CANVAS,
    );
    const panned = deriveCanvasEdgeOverlayDocumentRectV1(
      { panX: 60, panY: 10, zoom: 1 },
      { width: 400, height: 300 },
      CANVAS,
    );
    expect(first?.right).toBe(410);
    expect(zoomed?.right).toBe(610);
    expect(panned?.right).toBe(460);
  });

  it('refuses an unmeasurable viewport, document, or canvas', () => {
    expect(deriveCanvasEdgeOverlayDocumentRectV1(null, { width: 1, height: 1 }, CANVAS)).toBeNull();
    expect(deriveCanvasEdgeOverlayDocumentRectV1({ panX: 0, panY: 0, zoom: 1 }, null, CANVAS)).toBeNull();
    expect(
      deriveCanvasEdgeOverlayDocumentRectV1({ panX: 0, panY: 0, zoom: 1 }, { width: 1, height: 1 }, null),
    ).toBeNull();
    expect(
      deriveCanvasEdgeOverlayDocumentRectV1(
        { panX: Number.NaN, panY: 0, zoom: 1 },
        { width: 1, height: 1 },
        CANVAS,
      ),
    ).toBeNull();
    expect(
      deriveCanvasEdgeOverlayDocumentRectV1({ panX: 0, panY: 0, zoom: 0 }, { width: 1, height: 1 }, CANVAS),
    ).toBeNull();
  });
});

describe('canvasEdgeOverlayRailBandV1', () => {
  it('sits inside the visible document bounds, not at the viewport edge', () => {
    const band = canvasEdgeOverlayRailBandV1(geometry());
    expect(band.code).toBe('band');
    if (band.code !== 'band') return;
    expect(band.top).toBe(50 + CANVAS_EDGE_OVERLAY_TOP_GAP_PX_V1);
    expect(band.bottom).toBe(850 - CANVAS_EDGE_OVERLAY_BOTTOM_GAP_PX_V1);
    // Centred on the document's right edge (900), never on the canvas edge.
    expect(band.laneLeft).toBe(900 - CANVAS_EDGE_OVERLAY_LANE_WIDTH_PX_V1 / 2);
    expect(band.laneLeft + band.laneWidth).toBeLessThan(CANVAS.width);
  });

  it('keeps a 44 px interactive lane over a 2 px painted line', () => {
    const band = canvasEdgeOverlayRailBandV1(geometry());
    if (band.code !== 'band') throw new Error('expected a band');
    expect(band.laneWidth).toBe(44);
    expect(band.laneWidth).toBeGreaterThanOrEqual(44);
    expect(band.trackWidth).toBe(CANVAS_EDGE_OVERLAY_TRACK_WIDTH_PX_V1);
    expect(band.trackLeft).toBe(band.laneLeft + (band.laneWidth - band.trackWidth) / 2);
  });

  it('tracks the document rect under pan and zoom', () => {
    const panned = canvasEdgeOverlayRailBandV1(
      geometry({ documentRect: { left: 300, top: 120, right: 1_000, bottom: 800 } }),
    );
    if (panned.code !== 'band') throw new Error('expected a band');
    expect(panned.top).toBe(136);
    expect(panned.bottom).toBe(784);
    expect(panned.laneLeft).toBe(978);
  });

  it('pulls the lane back inside the canvas when the document runs to the edge', () => {
    const band = canvasEdgeOverlayRailBandV1(
      geometry({ documentRect: { left: 0, top: 0, right: CANVAS.width, bottom: CANVAS.height } }),
    );
    if (band.code !== 'band') throw new Error('expected a band');
    expect(band.laneLeft).toBe(CANVAS.width - CANVAS_EDGE_OVERLAY_LANE_WIDTH_PX_V1);
    expect(band.laneLeft + band.laneWidth).toBe(CANVAS.width);
  });

  it('respects the measured strip inset and the safe-area inset, whichever is larger', () => {
    const withStrip = canvasEdgeOverlayRailBandV1(geometry({ bottomInsetPx: 120 }));
    if (withStrip.code !== 'band') throw new Error('expected a band');
    expect(withStrip.bottom).toBe(CANVAS.height - 120 - CANVAS_EDGE_OVERLAY_BOTTOM_GAP_PX_V1);

    const withSafeArea = canvasEdgeOverlayRailBandV1(geometry({ bottomInsetPx: 20 }), 200);
    if (withSafeArea.code !== 'band') throw new Error('expected a band');
    expect(withSafeArea.bottom).toBe(CANVAS.height - 200 - CANVAS_EDGE_OVERLAY_BOTTOM_GAP_PX_V1);

    const stripWins = canvasEdgeOverlayRailBandV1(geometry({ bottomInsetPx: 300 }), 200);
    if (stripWins.code !== 'band') throw new Error('expected a band');
    expect(stripWins.bottom).toBe(CANVAS.height - 300 - CANVAS_EDGE_OVERLAY_BOTTOM_GAP_PX_V1);
  });

  it('never lets the band run below the visible document bottom', () => {
    const band = canvasEdgeOverlayRailBandV1(
      geometry({ documentRect: { left: 100, top: 50, right: 900, bottom: 400 } }),
    );
    if (band.code !== 'band') throw new Error('expected a band');
    expect(band.bottom).toBe(400 - CANVAS_EDGE_OVERLAY_BOTTOM_GAP_PX_V1);
  });

  it('refuses below the minimum usable rail length instead of cramping the control', () => {
    const exact = canvasEdgeOverlayRailBandV1(
      geometry({
        documentRect: {
          left: 100,
          top: 50,
          right: 900,
          bottom:
            50
            + CANVAS_EDGE_OVERLAY_TOP_GAP_PX_V1
            + CANVAS_EDGE_OVERLAY_MIN_RAIL_LENGTH_PX_V1
            + CANVAS_EDGE_OVERLAY_BOTTOM_GAP_PX_V1,
        },
      }),
    );
    expect(exact.code).toBe('band');
    if (exact.code === 'band') expect(exact.length).toBe(CANVAS_EDGE_OVERLAY_MIN_RAIL_LENGTH_PX_V1);

    const oneShort = canvasEdgeOverlayRailBandV1(
      geometry({
        documentRect: {
          left: 100,
          top: 50,
          right: 900,
          bottom:
            49
            + CANVAS_EDGE_OVERLAY_TOP_GAP_PX_V1
            + CANVAS_EDGE_OVERLAY_MIN_RAIL_LENGTH_PX_V1
            + CANVAS_EDGE_OVERLAY_BOTTOM_GAP_PX_V1,
        },
      }),
    );
    expect(oneShort.code).toBe('rail-too-short');
  });

  it('refuses a strip inset that swallows the whole rail', () => {
    expect(canvasEdgeOverlayRailBandV1(geometry({ bottomInsetPx: 880 })).code).toBe(
      'geometry-unavailable',
    );
  });

  it('refuses a missing, degenerate, or unmeasurable geometry', () => {
    expect(canvasEdgeOverlayRailBandV1(null).code).toBe('geometry-unavailable');
    expect(canvasEdgeOverlayRailBandV1(undefined).code).toBe('geometry-unavailable');
    expect(
      canvasEdgeOverlayRailBandV1(geometry({ documentRect: { left: 5, top: 5, right: 5, bottom: 900 } })).code,
    ).toBe('geometry-unavailable');
    expect(
      canvasEdgeOverlayRailBandV1(geometry({ documentRect: { left: 0, top: 900, right: 900, bottom: 900 } })).code,
    ).toBe('geometry-unavailable');
    expect(
      canvasEdgeOverlayRailBandV1(
        geometry({ documentRect: { left: 0, top: Number.NaN, right: 900, bottom: 900 } }),
      ).code,
    ).toBe('geometry-unavailable');
  });
});
