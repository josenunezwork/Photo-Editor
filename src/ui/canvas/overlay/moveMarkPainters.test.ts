import { describe, expect, it } from 'vitest';

import { moveOutlines } from '@/ui/canvas/hooks/gestureGeometry';
import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';

import { moveDistanceText } from '@/ui/canvas/canvasHudText';
import { drawMoveOutlines, drawSnapLines } from './moveMarkPainters';

const INK = { ink: '#123456', light: false };

function recorder() {
  const calls: unknown[][] = [];
  const strokes: unknown[] = [];
  const context = {
    strokeStyle: '', lineWidth: 0, save() {}, restore() {}, beginPath() {}, closePath() {},
    setLineDash: (dash: number[]) => calls.push(['dash', ...dash]),
    moveTo: (x: number, y: number) => calls.push(['move', x, y]),
    lineTo: (x: number, y: number) => calls.push(['line', x, y]),
    stroke() { strokes.push(this.strokeStyle); },
  };
  return { calls, context: context as unknown as CanvasRenderingContext2D, strokes };
}
const toScreen = ({ x, y }: { x: number; y: number }) => ({ x: x * 2 + 10, y: y * 2 });

describe('Move tool marks', () => {
  it('draws a line through everything it joins, in the canvas ink over a casing', () => {
    const { calls, context, strokes } = recorder();
    drawSnapLines(context, toScreen, [{ axis: 'x', position: 50, from: 10, to: 40 }], INK);

    expect(calls).toEqual([['move', 110.5, 12], ['line', 110.5, 88], ['dash']]);
    expect(strokes).toEqual(['rgba(14,14,16,0.6)', '#123456ff']);
  });

  it('carries the outline with the drag, and dashes the one a press would pick up', () => {
    const { calls, context } = recorder();
    drawMoveOutlines(context, toScreen, [[{ x: 0, y: 0 }, { x: 5, y: 0 }]], INK, { delta: { x: 10, y: 3 }, hover: true });

    expect(calls).toEqual([['move', 30.5, 6.5], ['line', 40.5, 6.5], ['dash', 4, 3], ['dash']]);
  });

  it('outlines a layer or a group by what shows, never a photo that fills the canvas or a hidden layer', () => {
    const raster = (id: string, x: number, size: number, extra = {}) => ({ ...createRasterLayer({ id, name: id, width: size, height: size, offset: { x, y: x } }), ...extra });
    const document = createDocument({ name: 'outline', width: 100, height: 100, layers: [
      raster('photo', 0, 100), createGroupLayer({ id: 'group', name: 'Group', width: 100, height: 100 }),
      raster('a', 10, 10, { parentId: 'group' }), raster('b', 40, 20, { parentId: 'group' }), raster('hidden', 5, 5, { visible: false }),
    ] });

    expect(moveOutlines(document, ['photo', 'hidden'])).toEqual([]);
    expect(moveOutlines(document, ['group'])).toEqual([[{ x: 10, y: 10 }, { x: 60, y: 10 }, { x: 60, y: 60 }, { x: 10, y: 60 }]]);
  });

  it('says how far a layer has gone, one arrow per axis that moved', () => {
    expect(moveDistanceText({ x: 24, y: -10 })).toBe('→ 24 px · ↑ 10 px');
    expect(moveDistanceText({ x: -3, y: 0 })).toBe('← 3 px');
    expect(moveDistanceText({ x: 0, y: 0 })).toBe('0 px');
    expect(moveDistanceText({ x: 0, y: 5 }, true)).toBe('↓ 5 px · Centered');
  });
});
