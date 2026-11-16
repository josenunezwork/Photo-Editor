import { describe, expect, it, vi } from 'vitest';
import {
  drawLassoDragOverlay,
  drawMarqueeDragOverlay,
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
    moveTo: vi.fn((x: number, y: number) => calls.push(['moveTo', x, y])),
    lineTo: vi.fn((x: number, y: number) => calls.push(['lineTo', x, y])),
    ellipse: vi.fn((cx: number, cy: number, rx: number, ry: number) => calls.push(['ellipse', cx, cy, rx, ry])),
    stroke: vi.fn(() => calls.push(['stroke'])),
    strokeRect: vi.fn((x: number, y: number, w: number, h: number) => calls.push(['strokeRect', x, y, w, h])),
    fillRect: vi.fn((x: number, y: number, w: number, h: number) => calls.push(['fillRect', x, y, w, h])),
    fillText: vi.fn((text: string, x: number, y: number) => calls.push(['fillText', text, x, y])),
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
      lightInk: null,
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

  it('draws live size readouts for freehand and polygon lasso but never for Circle It ring-assist', () => {
    const freehand = createMockContext();
    drawLassoDragOverlay(freehand.context, {
      mode: 'freehand',
      points: [{ x: 20, y: 30 }, { x: 140, y: 110 }, { x: 90, y: 150 }],
      toScreen: (p) => p,
      canvasSize: { width: 800, height: 600 },
      cursorScreen: { x: 90, y: 150 },
    });
    expect(freehand.calls.find(([name]) => name === 'fillText')?.[1]).toBe('120 × 120 px');

    const ringAssist = createMockContext();
    drawLassoDragOverlay(ringAssist.context, {
      mode: 'ring-assist',
      points: [{ x: 20, y: 30 }, { x: 140, y: 110 }, { x: 90, y: 150 }],
      toScreen: (p) => p,
      canvasSize: { width: 800, height: 600 },
      cursorScreen: { x: 90, y: 150 },
    });
    expect(ringAssist.calls.find(([name]) => name === 'fillText')).toBeUndefined();
  });
});
