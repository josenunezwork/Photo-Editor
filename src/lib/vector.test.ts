import { afterEach, describe, expect, it } from 'vitest';

import { rasterizePolygon } from '@/model/Selection';
import {
  createVectorFill,
  createVectorStroke,
  shapePathFromRect,
  type VectorContent,
  type VectorPath,
} from '@/model/VectorContent';

import { decimatePolyline, flattenVectorPath, renderVectorToPixels } from './vector';

interface Point {
  x: number;
  y: number;
}

function cubicAt(p0: Point, c1: Point, c2: Point, p3: Point, t: number): Point {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;

  return {
    x: a * p0.x + b * c1.x + c * c2.x + d * p3.x,
    y: a * p0.y + b * c1.y + c * c2.y + d * p3.y,
  };
}

function distanceToSegment(point: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;

  if (lengthSquared < 1e-12) {
    return Math.hypot(point.x - a.x, point.y - a.y);
  }

  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared));

  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

function distanceToPolyline(point: Point, polyline: readonly Point[]): number {
  let best = Number.POSITIVE_INFINITY;

  for (let index = 0; index + 1 < polyline.length; index += 1) {
    const a = polyline[index];
    const b = polyline[index + 1];

    if (a && b) {
      best = Math.min(best, distanceToSegment(point, a, b));
    }
  }

  return best;
}

/** Worst deviation of the true bezier geometry from its flattened polyline, in px. */
function flatteningError(path: VectorPath, maxError: number): number {
  const flattened = flattenVectorPath(path, maxError);
  let worst = 0;

  path.subpaths.forEach((subpath, subpathIndex) => {
    const flat = flattened[subpathIndex];

    if (!flat) {
      return;
    }

    const polyline = flat.closed && flat.points[0] ? [...flat.points, flat.points[0]] : [...flat.points];
    const segmentCount = subpath.closed ? subpath.anchors.length : subpath.anchors.length - 1;

    for (let index = 0; index < segmentCount; index += 1) {
      const from = subpath.anchors[index];
      const to = subpath.anchors[(index + 1) % subpath.anchors.length];

      if (!from || !to) {
        continue;
      }

      const p0 = { x: from.x, y: from.y };
      const p3 = { x: to.x, y: to.y };
      const c1 = from.hOut ?? p0;
      const c2 = to.hIn ?? p3;

      for (let step = 0; step <= 400; step += 1) {
        worst = Math.max(worst, distanceToPolyline(cubicAt(p0, c1, c2, p3, step / 400), polyline));
      }
    }
  });

  return worst;
}

describe('flattenVectorPath', () => {
  it('emits straight segments as single edges without subdividing', () => {
    const flattened = flattenVectorPath(shapePathFromRect('rect', { x: 0, y: 0, w: 100, h: 60 }));

    expect(flattened).toHaveLength(1);
    expect(flattened[0]?.closed).toBe(true);
    expect(flattened[0]?.points).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 60 },
      { x: 0, y: 60 },
    ]);
  });

  it('does not repeat the first point of a closed subpath', () => {
    const flattened = flattenVectorPath(shapePathFromRect('ellipse', { x: 0, y: 0, w: 80, h: 80 }));
    const points = flattened[0]?.points ?? [];
    const first = points[0];
    const last = points[points.length - 1];

    expect(points.length).toBeGreaterThan(8);
    expect(first).toBeDefined();
    expect(last).not.toEqual(first);
  });

  it('keeps an open subpath open and preserves both endpoints', () => {
    const flattened = flattenVectorPath(shapePathFromRect('line', { x: 3, y: 4, w: 20, h: -10 }));

    expect(flattened[0]?.closed).toBe(false);
    expect(flattened[0]?.points).toEqual([{ x: 3, y: 4 }, { x: 23, y: -6 }]);
  });

  it.each([0.25, 0.1, 0.02])('stays inside a %s px error bound on a large ellipse', (maxError) => {
    const path = shapePathFromRect('ellipse', { x: 0, y: 0, w: 1200, h: 700 });

    expect(flatteningError(path, maxError)).toBeLessThanOrEqual(maxError);
  });

  it('defaults to a 0.25 px error bound', () => {
    const path = shapePathFromRect('ellipse', { x: 0, y: 0, w: 900, h: 900 });
    const defaulted = flattenVectorPath(path);
    const explicit = flattenVectorPath(path, 0.25);

    expect(defaulted).toEqual(explicit);
    expect(flatteningError(path, 0.25)).toBeLessThanOrEqual(0.25);
  });

  it('honours a stricter tolerance with more points and a looser one with fewer', () => {
    const path = shapePathFromRect('ellipse', { x: 0, y: 0, w: 600, h: 600 });
    const coarse = flattenVectorPath(path, 4)[0]?.points.length ?? 0;
    const fine = flattenVectorPath(path, 0.05)[0]?.points.length ?? 0;

    expect(coarse).toBeGreaterThan(3);
    expect(fine).toBeGreaterThan(coarse * 2);
  });

  it('falls back to the default tolerance for a non-positive or non-finite maxError', () => {
    const path = shapePathFromRect('ellipse', { x: 0, y: 0, w: 300, h: 200 });
    const expected = flattenVectorPath(path, 0.25);

    expect(flattenVectorPath(path, 0)).toEqual(expected);
    expect(flattenVectorPath(path, -1)).toEqual(expected);
    expect(flattenVectorPath(path, Number.NaN)).toEqual(expected);
  });

  it('flattens an asymmetric S-curve within tolerance', () => {
    const path: VectorPath = {
      subpaths: [{
        closed: false,
        anchors: [
          { x: 0, y: 0, hOut: { x: 300, y: 0 } },
          { x: 400, y: 300, hIn: { x: 100, y: 300 }, hOut: { x: 700, y: 300 } },
          { x: 800, y: -200, hIn: { x: 500, y: -600 } },
        ],
      }],
    };

    expect(flatteningError(path, 0.25)).toBeLessThanOrEqual(0.25);
  });

  it('handles one-anchor and empty subpaths without emitting NaN geometry', () => {
    const flattened = flattenVectorPath({
      subpaths: [
        { closed: true, anchors: [] },
        { closed: false, anchors: [{ x: 5, y: 6 }] },
      ],
    });

    expect(flattened).toEqual([{ points: [{ x: 5, y: 6 }], closed: false }]);
  });

  it('flattens a segment with only one handle as a cubic, not a straight edge', () => {
    const flattened = flattenVectorPath({
      subpaths: [{ closed: false, anchors: [{ x: 0, y: 0, hOut: { x: 0, y: 200 } }, { x: 200, y: 200 }] }],
    });

    expect(flattened[0]?.points.length).toBeGreaterThan(2);
  });
});

describe('decimatePolyline', () => {
  it('drops points closer than the minimum spacing to the previous kept point', () => {
    const points = [{ x: 0, y: 0 }, { x: 0.1, y: 0 }, { x: 0.2, y: 0 }, { x: 5, y: 0 }, { x: 5.1, y: 0 }, { x: 10, y: 0 }];

    expect(decimatePolyline(points, 1)).toEqual([{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }]);
  });

  it('bounds a dense polyline while leaving an already-sparse flattened path intact', () => {
    const dense = Array.from({ length: 500 }, (_, index) => ({ x: index * 0.1, y: 0 }));
    const points = flattenVectorPath(shapePathFromRect('ellipse', { x: 0, y: 0, w: 800, h: 800 }))[0]?.points ?? [];

    expect(decimatePolyline(dense).length).toBeLessThan(dense.length / 5);
    // Adaptive flattening already spaces a large ellipse well above the 0.75 px
    // floor, so decimation is a no-op there — it only pays on dense input.
    expect(decimatePolyline(points)).toHaveLength(points.length);
    expect(points.length).toBeGreaterThan(16);
  });

  it('drops a trailing point that coincides with the first', () => {
    const decimated = decimatePolyline([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 0.1, y: 0.1 }], 1);

    expect(decimated).toEqual([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]);
  });

  it('returns a copy and never mutates its input', () => {
    const points = [{ x: 0, y: 0 }, { x: 9, y: 9 }];
    const decimated = decimatePolyline(points, 1);

    expect(decimated).toEqual(points);
    expect(decimated[0]).not.toBe(points[0]);
  });

  it('falls back to the default spacing for a non-positive or non-finite minimum', () => {
    const points = [{ x: 0, y: 0 }, { x: 0.1, y: 0 }, { x: 4, y: 0 }];

    expect(decimatePolyline(points, 0)).toEqual(decimatePolyline(points));
    expect(decimatePolyline(points, Number.NaN)).toEqual(decimatePolyline(points));
  });
});

/**
 * A software stand-in for the browser's canvas2d. It records the `Path2D`
 * commands `renderVectorToPixels` emits and fills them with the project's own
 * scanline rasterizer, so these tests measure the code under test — path
 * construction, the fill/stroke gating, and shape order — not the browser's
 * antialiasing, which cannot run headless. Assertions are therefore coverage
 * bounds and drawing-protocol facts, never exact bytes.
 */
interface PathCommand {
  op: 'moveTo' | 'lineTo' | 'bezierCurveTo' | 'closePath';
  args: number[];
}

interface StrokeCall {
  color: string;
  width: number;
  alpha: number;
  join: string;
  cap: string;
}

interface FillCall {
  color: string;
  alpha: number;
  rule: string;
}

class StubPath2D {
  readonly commands: PathCommand[] = [];

  moveTo(x: number, y: number): void {
    this.commands.push({ op: 'moveTo', args: [x, y] });
  }

  lineTo(x: number, y: number): void {
    this.commands.push({ op: 'lineTo', args: [x, y] });
  }

  bezierCurveTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number): void {
    this.commands.push({ op: 'bezierCurveTo', args: [c1x, c1y, c2x, c2y, x, y] });
  }

  closePath(): void {
    this.commands.push({ op: 'closePath', args: [] });
  }
}

function subpathsFromCommands(commands: readonly PathCommand[]): Array<{ points: Point[]; closed: boolean }> {
  const subpaths: Array<{ points: Point[]; closed: boolean }> = [];
  let current: { points: Point[]; closed: boolean } | null = null;

  for (const command of commands) {
    if (command.op === 'moveTo') {
      current = { points: [{ x: command.args[0] ?? 0, y: command.args[1] ?? 0 }], closed: false };
      subpaths.push(current);
      continue;
    }

    if (!current) {
      continue;
    }

    if (command.op === 'lineTo') {
      current.points.push({ x: command.args[0] ?? 0, y: command.args[1] ?? 0 });
    } else if (command.op === 'bezierCurveTo') {
      const from = current.points[current.points.length - 1] ?? { x: 0, y: 0 };
      const c1 = { x: command.args[0] ?? 0, y: command.args[1] ?? 0 };
      const c2 = { x: command.args[2] ?? 0, y: command.args[3] ?? 0 };
      const to = { x: command.args[4] ?? 0, y: command.args[5] ?? 0 };

      for (let step = 1; step <= 48; step += 1) {
        current.points.push(cubicAt(from, c1, c2, to, step / 48));
      }
    } else {
      current.closed = true;
    }
  }

  return subpaths;
}

interface CanvasStub {
  fills: FillCall[];
  strokes: StrokeCall[];
  paths: StubPath2D[];
  cleared: number;
}

function installCanvasStub(): CanvasStub {
  const stub: CanvasStub = { fills: [], strokes: [], paths: [], cleared: 0 };
  const globals = globalThis as unknown as { document?: unknown; Path2D?: unknown };

  globals.Path2D = StubPath2D;
  globals.document = {
    createElement: () => {
      const canvas = { width: 1, height: 1, getContext: () => context };
      const coverage = { data: new Float32Array(0), rgb: new Uint8Array(0) };
      const context = {
        canvas,
        globalAlpha: 1,
        fillStyle: '#000000',
        strokeStyle: '#000000',
        lineWidth: 1,
        lineJoin: '',
        lineCap: '',
        clearRect: () => {
          stub.cleared += 1;
          coverage.data = new Float32Array(canvas.width * canvas.height);
          coverage.rgb = new Uint8Array(canvas.width * canvas.height * 3);
        },
        fill: (path: StubPath2D, rule: string) => {
          stub.paths.push(path);
          stub.fills.push({ color: String(context.fillStyle), alpha: context.globalAlpha, rule });
          const [r, g, b] = [1, 3, 5].map((offset) => Number.parseInt(String(context.fillStyle).slice(offset, offset + 2), 16) || 0);

          for (const subpath of subpathsFromCommands(path.commands)) {
            if (subpath.points.length < 3) {
              continue;
            }

            const mask = rasterizePolygon(subpath.points, { width: canvas.width, height: canvas.height, antialias: true });

            for (let index = 0; index < coverage.data.length; index += 1) {
              const value = (mask.data[index] ?? 0) * context.globalAlpha;

              if (value > 0) {
                coverage.data[index] = Math.max(coverage.data[index] ?? 0, value);
                coverage.rgb[index * 3] = r ?? 0;
                coverage.rgb[index * 3 + 1] = g ?? 0;
                coverage.rgb[index * 3 + 2] = b ?? 0;
              }
            }
          }
        },
        stroke: (path: StubPath2D) => {
          stub.paths.push(path);
          stub.strokes.push({
            color: String(context.strokeStyle),
            width: context.lineWidth,
            alpha: context.globalAlpha,
            join: context.lineJoin,
            cap: context.lineCap,
          });
        },
        getImageData: (_x: number, _y: number, width: number, height: number) => {
          const data = new Uint8ClampedArray(width * height * 4);

          for (let index = 0; index < coverage.data.length; index += 1) {
            data[index * 4] = coverage.rgb[index * 3] ?? 0;
            data[index * 4 + 1] = coverage.rgb[index * 3 + 1] ?? 0;
            data[index * 4 + 2] = coverage.rgb[index * 3 + 2] ?? 0;
            data[index * 4 + 3] = Math.round((coverage.data[index] ?? 0) * 255);
          }

          return { data };
        },
      };

      return canvas;
    },
  };

  return stub;
}

function removeCanvasStub(): void {
  const globals = globalThis as unknown as { document?: unknown; Path2D?: unknown };
  delete globals.document;
  delete globals.Path2D;
}

function shapeContent(path: VectorPath, overrides: Partial<VectorContent['shapes'][number]> = {}): VectorContent {
  return {
    shapes: [{ id: 'shape', path, fill: createVectorFill(), stroke: createVectorStroke(), ...overrides }],
  };
}

function coveredPixels(pixels: Uint8ClampedArray): number {
  let count = 0;

  for (let index = 3; index < pixels.length; index += 4) {
    if ((pixels[index] ?? 0) > 127) {
      count += 1;
    }
  }

  return count;
}

describe('renderVectorToPixels without a DOM', () => {
  afterEach(removeCanvasStub);

  it('returns a correctly sized transparent buffer instead of throwing', () => {
    const pixels = renderVectorToPixels(shapeContent(shapePathFromRect('rect', { x: 0, y: 0, w: 4, h: 4 })), 8, 6);

    expect(pixels).toBeInstanceOf(Uint8ClampedArray);
    expect(pixels).toHaveLength(8 * 6 * 4);
    expect(pixels.every((value) => value === 0)).toBe(true);
  });

  it('clamps degenerate dimensions to at least one pixel', () => {
    expect(renderVectorToPixels({ shapes: [] }, 0, -5)).toHaveLength(4);
    expect(renderVectorToPixels({ shapes: [] }, Number.NaN, 3)).toHaveLength(3 * 4);
  });
});

describe('renderVectorToPixels coverage bounds', () => {
  afterEach(removeCanvasStub);

  it('fills a rect to within a few percent of its analytic area', () => {
    installCanvasStub();
    const pixels = renderVectorToPixels(shapeContent(shapePathFromRect('rect', { x: 20, y: 20, w: 40, h: 40 })), 80, 80);
    const covered = coveredPixels(pixels);

    expect(covered).toBeGreaterThan(1500);
    expect(covered).toBeLessThan(1700);
  });

  it('fills an ellipse to within a few percent of pi * rx * ry', () => {
    installCanvasStub();
    const pixels = renderVectorToPixels(shapeContent(shapePathFromRect('ellipse', { x: 20, y: 20, w: 40, h: 40 })), 80, 80);
    const covered = coveredPixels(pixels);

    // pi * 20 * 20 = 1256.6
    expect(covered).toBeGreaterThan(1180);
    expect(covered).toBeLessThan(1330);
  });

  it('fills a 4-sided polygon to within a few percent of 2 * r squared', () => {
    installCanvasStub();
    const pixels = renderVectorToPixels(shapeContent(shapePathFromRect('polygon', { x: 20, y: 20, w: 40, h: 40 }, 4)), 80, 80);
    const covered = coveredPixels(pixels);

    // 2 * 20 * 20 = 800
    expect(covered).toBeGreaterThan(740);
    expect(covered).toBeLessThan(860);
  });

  it('paints nothing for an open two-anchor line when only fill is enabled', () => {
    installCanvasStub();
    const pixels = renderVectorToPixels(shapeContent(shapePathFromRect('line', { x: 5, y: 5, w: 60, h: 60 })), 80, 80);

    expect(coveredPixels(pixels)).toBe(0);
  });

  it('scales coverage alpha by the fill alpha', () => {
    installCanvasStub();
    const content = shapeContent(shapePathFromRect('rect', { x: 0, y: 0, w: 40, h: 40 }), {
      fill: createVectorFill({ alpha: 0.5 }),
    });
    const pixels = renderVectorToPixels(content, 40, 40);

    expect(pixels[3]).toBeGreaterThan(120);
    expect(pixels[3]).toBeLessThan(136);
  });

  it('paints nothing when the fill is disabled or fully transparent', () => {
    installCanvasStub();
    const disabled = renderVectorToPixels(
      shapeContent(shapePathFromRect('rect', { x: 0, y: 0, w: 40, h: 40 }), { fill: createVectorFill({ enabled: false }) }),
      40,
      40,
    );
    const transparent = renderVectorToPixels(
      shapeContent(shapePathFromRect('rect', { x: 0, y: 0, w: 40, h: 40 }), { fill: createVectorFill({ alpha: 0 }) }),
      40,
      40,
    );

    expect(coveredPixels(disabled)).toBe(0);
    expect(coveredPixels(transparent)).toBe(0);
  });
});

describe('renderVectorToPixels drawing protocol', () => {
  afterEach(removeCanvasStub);

  it('clears the canvas, uses the nonzero fill rule, and round joins and caps', () => {
    const stub = installCanvasStub();
    renderVectorToPixels(
      shapeContent(shapePathFromRect('rect', { x: 0, y: 0, w: 10, h: 10 }), { stroke: createVectorStroke({ enabled: true, width: 4 }) }),
      20,
      20,
    );

    expect(stub.cleared).toBe(1);
    expect(stub.fills).toEqual([{ color: '#3b82f6', alpha: 1, rule: 'nonzero' }]);
    expect(stub.strokes).toEqual([{ color: '#ececf0', alpha: 1, width: 4, join: 'round', cap: 'round' }]);
  });

  it('skips the stroke when it is disabled, transparent, or zero width', () => {
    const stub = installCanvasStub();
    const path = shapePathFromRect('rect', { x: 0, y: 0, w: 10, h: 10 });

    for (const stroke of [
      createVectorStroke({ enabled: false, width: 4 }),
      createVectorStroke({ enabled: true, width: 4, alpha: 0 }),
      createVectorStroke({ enabled: true, width: 0 }),
    ]) {
      renderVectorToPixels(shapeContent(path, { stroke }), 20, 20);
    }

    expect(stub.strokes).toEqual([]);
  });

  it('paints shapes in array order, so the last shape wins where they overlap', () => {
    installCanvasStub();
    const pixels = renderVectorToPixels({
      shapes: [
        { id: 'under', path: shapePathFromRect('rect', { x: 0, y: 0, w: 40, h: 40 }), fill: createVectorFill({ color: '#ff0000' }), stroke: createVectorStroke() },
        { id: 'over', path: shapePathFromRect('rect', { x: 10, y: 10, w: 20, h: 20 }), fill: createVectorFill({ color: '#00ff00' }), stroke: createVectorStroke() },
      ],
    }, 40, 40);
    const at = (x: number, y: number) => [pixels[(y * 40 + x) * 4], pixels[(y * 40 + x) * 4 + 1]];

    expect(at(20, 20)).toEqual([0, 255]);
    expect(at(4, 4)).toEqual([255, 0]);
  });

  it('emits one bezierCurveTo per ellipse quarter and closes the subpath', () => {
    const stub = installCanvasStub();
    renderVectorToPixels(shapeContent(shapePathFromRect('ellipse', { x: 0, y: 0, w: 20, h: 20 })), 20, 20);
    const commands = stub.paths[0]?.commands.map((command) => command.op) ?? [];

    expect(commands).toEqual(['moveTo', 'bezierCurveTo', 'bezierCurveTo', 'bezierCurveTo', 'bezierCurveTo', 'closePath']);
  });

  it('emits lineTo for corner geometry and leaves an open subpath unclosed', () => {
    const stub = installCanvasStub();
    renderVectorToPixels(shapeContent(shapePathFromRect('line', { x: 1, y: 1, w: 8, h: 8 })), 20, 20);

    expect(stub.paths[0]?.commands).toEqual([
      { op: 'moveTo', args: [1, 1] },
      { op: 'lineTo', args: [9, 9] },
    ]);
  });

  it('skips a subpath with no anchors without disturbing the rest of the path', () => {
    const stub = installCanvasStub();
    renderVectorToPixels(shapeContent({
      subpaths: [
        { closed: true, anchors: [] },
        ...shapePathFromRect('rect', { x: 0, y: 0, w: 10, h: 10 }).subpaths,
      ],
    }), 20, 20);

    expect(stub.paths[0]?.commands[0]).toEqual({ op: 'moveTo', args: [0, 0] });
    expect(stub.paths[0]?.commands.filter((command) => command.op === 'moveTo')).toHaveLength(1);
  });
});
