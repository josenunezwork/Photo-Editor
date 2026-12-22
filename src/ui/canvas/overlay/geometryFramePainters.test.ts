import { describe, expect, it, vi } from 'vitest';

import { cropHandlePoint } from '@/ui/canvas/geometry/rectTransform';

import { cropGripPaths, drawCropFrame, drawCropGrid } from './geometryFramePainters';

const box = { x: 10, y: 20, w: 300, h: 200 };

function recordingContext() {
  const strokes: { ink: unknown; width: number }[] = [];
  const context = {
    strokeStyle: '', lineWidth: 0, lineCap: '', lineJoin: '',
    save: vi.fn(), restore: vi.fn(), setLineDash: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(),
    stroke() { strokes.push({ ink: this.strokeStyle, width: this.lineWidth }); },
    strokeRect() { strokes.push({ ink: this.strokeStyle, width: this.lineWidth }); },
  };
  return { context: context as unknown as CanvasRenderingContext2D, strokes };
}

describe('crop frame', () => {
  it('draws a grip through every point the pointer can grab', () => {
    const paths = cropGripPaths(box);
    expect(paths).toHaveLength(8);
    for (const { grip, points } of paths) {
      const handle = cropHandlePoint(box, grip);
      const xs = points.map((point) => point.x);
      const ys = points.map((point) => point.y);
      expect(handle.x).toBeGreaterThanOrEqual(Math.min(...xs));
      expect(handle.x).toBeLessThanOrEqual(Math.max(...xs));
      expect(handle.y).toBeGreaterThanOrEqual(Math.min(...ys));
      expect(handle.y).toBeLessThanOrEqual(Math.max(...ys));
    }
  });

  it('keeps only corner grips, which never overlap, on a small box', () => {
    const paths = cropGripPaths({ x: 0, y: 0, w: 30, h: 30 });
    expect(paths.map((path) => path.grip)).toEqual(['nw', 'ne', 'se', 'sw']);
    expect(paths[0]!.points[2]!.x).toBeLessThan(paths[1]!.points[0]!.x);
  });

  it('puts a wider dark casing under every white line, and thickens only the held grip', () => {
    const { context, strokes } = recordingContext();
    drawCropFrame(context, box, 'e');
    for (let index = 0; index < strokes.length; index += 2) {
      expect(strokes[index]!.ink).not.toBe('#ffffff');
      expect(strokes[index + 1]!.ink).toBe('#ffffff');
      expect(strokes[index]!.width).toBeGreaterThan(strokes[index + 1]!.width);
    }
    expect(strokes.filter((stroke) => stroke.ink === '#ffffff' && stroke.width === 5)).toHaveLength(1);

    const over = recordingContext();
    drawCropFrame(over.context, box, null, 'nw');
    expect(over.strokes.filter((stroke) => stroke.ink === '#ffffff' && stroke.width === 4)).toHaveLength(1);
  });
});

it('draws the chosen overlay, and the levelling grid while the photo turns whatever was chosen', () => {
  for (const [overlay, lines] of [['thirds', 4], ['grid', 10], ['golden', 4], ['diagonal', 4], ['none', 0]] as const) {
    const still = recordingContext();
    drawCropGrid(still.context, box, 'rest', overlay);
    expect(still.context.moveTo, overlay).toHaveBeenCalledTimes(lines);
    const turning = recordingContext();
    drawCropGrid(turning.context, box, 'turning', overlay);
    expect(turning.context.moveTo, overlay).toHaveBeenCalledTimes(16);
  }
  const { context } = recordingContext();
  drawCropGrid(context, { h: 100, w: 300, x: 0, y: 0 }, 'rest', 'diagonal');
  expect(vi.mocked(context.lineTo).mock.calls).toEqual([[100, 100], [100, 0], [200, 100], [200, 0]]);
});

it('draws thirds, and a finer grid while the photo turns', () => {
  for (const [mode, lines] of [['rest', 4], ['dragging', 4], ['turning', 16]] as const) {
    const { context } = recordingContext();
    drawCropGrid(context, box, mode);
    expect(context.moveTo).toHaveBeenCalledTimes(lines);
  }
});
