import { describe, expect, it, vi } from 'vitest';
import { HANDLE_FILL, DEFAULT_CANVAS_INK, type CanvasInk } from './canvasInk';
import {
  drawLassoDragOverlay,
  drawMagneticLassoDragOverlay,
  drawMarqueeDragOverlay,
  drawSelectionCarryReadout,
  pointerSizeReadoutPlacement,
  snapScreenCoordToDeviceHalfPixel,
} from './selectionDragOverlay';

function createMockContext() {
  const calls: Array<readonly [string, ...unknown[]]> = [];
  const context = {
    font: '',
    textBaseline: 'alphabetic',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineJoin: 'miter',
    lineCap: 'butt',
    save: vi.fn(),
    restore: vi.fn(),
    setLineDash: vi.fn(),
    beginPath: vi.fn(() => calls.push(['beginPath'])),
    rect: vi.fn((x: number, y: number, w: number, h: number) => calls.push(['rect', x, y, w, h])),
    clip: vi.fn(() => calls.push(['clip'])),
    moveTo: vi.fn((x: number, y: number) => calls.push(['moveTo', x, y])),
    lineTo: vi.fn((x: number, y: number) => calls.push(['lineTo', x, y])),
    ellipse: vi.fn((cx: number, cy: number, rx: number, ry: number) => calls.push(['ellipse', cx, cy, rx, ry])),
    stroke: vi.fn(() => calls.push(['stroke'])),
    strokeRect: vi.fn((x: number, y: number, w: number, h: number) => calls.push(['strokeRect', x, y, w, h])),
    fillRect: vi.fn((x: number, y: number, w: number, h: number) => calls.push(['fillRect', x, y, w, h])),
    fillText: vi.fn((text: string, x: number, y: number) => calls.push(['fillText', text, x, y])),
    roundRect: vi.fn(),
    fill: vi.fn(),
    measureText: vi.fn((text: string) => ({ width: text.length * 6 })),
  } as unknown as CanvasRenderingContext2D;
  return { calls, context };
}

describe('selectionDragOverlay', () => {
  it('snaps straight marquee edges to device half-pixel centers at fractional zoom and Retina DPR', () => {
    expect(snapScreenCoordToDeviceHalfPixel(100.12, 1)).toBe(100.5);
    expect(snapScreenCoordToDeviceHalfPixel(100.12, 2)).toBe(100.25);
    expect(snapScreenCoordToDeviceHalfPixel(100.62, 2)).toBe(100.75);
  });

  it('keeps the size readout beside the pointer even when dragging up-left, and flips away from edges', () => {
    const upLeftDrag = pointerSizeReadoutPlacement(
      { x: 220, y: 180 },
      { width: 84, height: 20 },
      { width: 1120, height: 800 },
    );
    expect(upLeftDrag).toEqual({ x: 234, y: 194 });

    const nearRightBottom = pointerSizeReadoutPlacement(
      { x: 1105, y: 788 },
      { width: 84, height: 20 },
      { width: 1120, height: 800 },
    );
    expect(nearRightBottom.x).toBeLessThan(1105);
    expect(nearRightBottom.y).toBeLessThan(788);
  });

  it('draws an ellipse path for Ellipse Marquee and places the readout beside the live pointer', () => {
    const { calls, context } = createMockContext();
    drawMarqueeDragOverlay(context, {
      rect: { x: 100, y: 80, w: 300, h: 200 },
      currentDocPoint: { x: 100, y: 80 },
      shape: 'ellipse',
      documentBounds: { width: 1000, height: 800 },
      toScreen: (p) => ({ x: p.x * 0.5 + 20, y: p.y * 0.5 + 10 }),
      dpr: 2,
      canvasSize: { width: 800, height: 600 },
      cursorScreen: { x: 70, y: 50 },
      ink: DEFAULT_CANVAS_INK,
    });

    const ellipseCalls = calls.filter(([name]) => name === 'ellipse');
    expect(ellipseCalls.length).toBe(2);
    expect(ellipseCalls[0]).toEqual(['ellipse', 145, 100, 75, 50]);

    const textCall = calls.find(([name]) => name === 'fillText');
    expect(textCall?.[1]).toBe('300 × 200 px');
    // Readout is placed right beside cursorScreen (70, 50), not at bottom-right (220, 150).
    expect(Number(textCall?.[2])).toBeLessThan(120);
    expect(Number(textCall?.[3])).toBeLessThan(100);
  });

  it('names where a carried selection would land', () => {
    const { calls, context } = createMockContext();
    drawSelectionCarryReadout(context, { x: 140, y: 0 }, { x: 70, y: 50 }, { width: 800, height: 600 });
    expect(calls.find(([name]) => name === 'fillText')?.[1]).toBe('x 140, y 0');
  });

  it('clips an off-edge Ellipse Marquee to document bounds instead of squashing its radii', () => {
    const { calls, context } = createMockContext();
    drawMarqueeDragOverlay(context, {
      rect: { x: -50, y: 50, w: 100, h: 100 },
      currentDocPoint: { x: 50, y: 150 },
      shape: 'ellipse',
      documentBounds: { width: 200, height: 200 },
      toScreen: (p) => ({ x: p.x + 10, y: p.y + 20 }),
      dpr: 1,
      canvasSize: { width: 400, height: 400 },
      cursorScreen: { x: 60, y: 170 },
      ink: DEFAULT_CANVAS_INK,
    });

    const rectIndex = calls.findIndex(([name]) => name === 'rect');
    const clipIndex = calls.findIndex(([name]) => name === 'clip');
    const firstEllipseIndex = calls.findIndex(([name]) => name === 'ellipse');
    expect(rectIndex).toBeGreaterThan(-1);
    expect(calls[rectIndex]).toEqual(['rect', 10, 20, 200, 200]);
    expect(clipIndex).toBeGreaterThan(rectIndex);
    expect(firstEllipseIndex).toBeGreaterThan(clipIndex);

    // Unclamped center (0 + 10 = 10, 100 + 20 = 120) and true circular radii (50, 50), not squashed (25, 50).
    expect(calls[firstEllipseIndex]).toEqual(['ellipse', 10, 120, 50, 50]);

    // Size readout still reports the clipped visible extent inside the document.
    const textCall = calls.find(([name]) => name === 'fillText');
    expect(textCall?.[1]).toBe('50 × 100 px');
  });

  it('draws live size readouts for freehand and polygon lasso but never for Circle It ring-assist', () => {
    const freehand = createMockContext();
    drawLassoDragOverlay(freehand.context, {
      mode: 'freehand',
      points: [{ x: 20, y: 30 }, { x: 140, y: 110 }, { x: 90, y: 150 }],
      toScreen: (p) => p,
      canvasSize: { width: 800, height: 600 },
      cursorScreen: { x: 90, y: 150 }, ink: DEFAULT_CANVAS_INK,
    });
    expect(freehand.calls.find(([name]) => name === 'fillText')?.[1]).toBe('120 × 120 px');

    const ringAssist = createMockContext();
    drawLassoDragOverlay(ringAssist.context, {
      mode: 'ring-assist',
      points: [{ x: 20, y: 30 }, { x: 140, y: 110 }, { x: 90, y: 150 }],
      toScreen: (p) => p,
      canvasSize: { width: 800, height: 600 },
      cursorScreen: { x: 90, y: 150 }, ink: DEFAULT_CANVAS_INK,
    });
    expect(ringAssist.calls.find(([name]) => name === 'fillText')).toBeUndefined();
  });

  it('highlights the first lasso vertex within 8 screen px at 25 % zoom, in both lasso modes', () => {
    const toScreen = (p: { x: number; y: number }) => ({ x: p.x * 0.25, y: p.y * 0.25 });
    const points = [{ x: 40, y: 40 }, { x: 200, y: 40 }, { x: 200, y: 200 }];
    const firstFill = (draw: (context: CanvasRenderingContext2D) => void) => {
      const { context } = createMockContext();
      const fills: unknown[] = [];
      const fillRect = context.fillRect.bind(context);
      context.fillRect = (x: number, y: number, w: number, h: number) => { fills.push(context.fillStyle); fillRect(x, y, w, h); };
      draw(context);
      return fills[0];
    };
    const polygon = (preview: { x: number; y: number }) => firstFill((context) => drawLassoDragOverlay(context, {
      mode: 'polygon', points, preview, toScreen, canvasSize: { width: 800, height: 600 }, cursorScreen: null, ink: DEFAULT_CANVAS_INK,
    }));
    const magnetic = (cursor: { x: number; y: number }) => firstFill((context) => drawMagneticLassoDragOverlay(context, {
      type: 'magneticLasso', anchors: points, cursor, segments: [], livePath: [], livePathFallback: false,
    }, { toScreen, canvasSize: { width: 800, height: 600 }, cursorScreen: null, ink: DEFAULT_CANVAS_INK }));

    // 24 document px = 6 screen px: on target. 40 document px = 10 screen px: off.
    expect(polygon({ x: 64, y: 40 })).toBe(DEFAULT_CANVAS_INK.ink);
    expect(polygon({ x: 80, y: 40 })).toBe(HANDLE_FILL);
    expect(magnetic({ x: 64, y: 40 })).toBe(DEFAULT_CANVAS_INK.ink);
    expect(magnetic({ x: 80, y: 40 })).toBe(HANDLE_FILL);
    // Two polygon points cannot close.
    expect(firstFill((context) => drawLassoDragOverlay(context, {
      mode: 'polygon', points: points.slice(0, 2), preview: { x: 41, y: 40 }, toScreen,
      canvasSize: { width: 800, height: 600 }, cursorScreen: null, ink: DEFAULT_CANVAS_INK,
    }))).toBe(HANDLE_FILL);
  });

  it('cases the live Magnetic Lasso path in both states, so it reads on a photo of its own colour', () => {
    for (const livePathFallback of [false, true]) {
      const { context } = createMockContext();
      const strokes: string[] = [];
      (context.stroke as ReturnType<typeof vi.fn>).mockImplementation(() => { strokes.push(String(context.strokeStyle)); });
      drawMagneticLassoDragOverlay(context, {
        type: 'magneticLasso', anchors: [{ x: 10, y: 10 }], cursor: { x: 60, y: 40 }, segments: [],
        livePath: [{ x: 10, y: 10 }, { x: 60, y: 40 }], livePathFallback,
      }, { toScreen: (p) => p, canvasSize: { width: 800, height: 600 }, cursorScreen: null, ink: DEFAULT_CANVAS_INK });
      // The live path's casing, its line, then the anchor's own handle.
      expect(strokes).toHaveLength(3);
      expect(strokes[0]).toBe('rgba(14,14,16,0.8)');
      expect(strokes[1]).not.toBe(strokes[0]);
    }
  });

  it('draws every selection drag in one ink per appearance', () => {
    const shared = { toScreen: (p: { x: number; y: number }) => p, canvasSize: { width: 800, height: 600 }, cursorScreen: null };
    const points = [{ x: 40, y: 40 }, { x: 200, y: 40 }, { x: 200, y: 200 }];
    const inks = (ink: CanvasInk) => {
      const strokes: unknown[][] = [];
      const record = (draw: (context: CanvasRenderingContext2D) => void) => {
        const { context } = createMockContext();
        const seen: unknown[] = [];
        const stroke = () => { seen.push(context.strokeStyle); };
        context.stroke = stroke as CanvasRenderingContext2D['stroke'];
        context.strokeRect = stroke as CanvasRenderingContext2D['strokeRect'];
        draw(context);
        strokes.push([...new Set(seen.slice(0, 2))]);
      };
      record((context) => drawMarqueeDragOverlay(context, {
        ...shared, rect: { x: 40, y: 40, w: 160, h: 160 }, currentDocPoint: { x: 200, y: 200 }, shape: 'ellipse', documentBounds: null, dpr: 1, ink,
      }));
      record((context) => drawLassoDragOverlay(context, { ...shared, mode: 'freehand', points, ink }));
      record((context) => drawMagneticLassoDragOverlay(context, {
        type: 'magneticLasso', anchors: points, cursor: null, segments: [points], livePath: [], livePathFallback: false,
      }, { ...shared, ink }));
      record((context) => drawMagneticLassoDragOverlay(context, {
        type: 'magneticLasso', anchors: points, cursor: null, segments: [], livePath: points, livePathFallback: false,
      }, { ...shared, ink }));
      return strokes;
    };
    const dark = ['rgba(14,14,16,0.8)', DEFAULT_CANVAS_INK.ink];
    const light = ['rgba(255,255,255,0.8)', '#1d4ed8'];
    expect(inks(DEFAULT_CANVAS_INK)).toEqual([dark, dark, dark, dark]);
    expect(inks({ ink: '#1d4ed8', light: true })).toEqual([light, light, light, light]);
  });
});
