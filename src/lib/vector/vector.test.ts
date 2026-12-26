import { afterEach, describe, expect, it } from 'vitest';

import { linearToSrgbChannel } from '@/lib/color/color';
import { rasterizePolygon } from '@/model/Selection';
import {
  createVectorFill,
  createVectorStroke,
  shapePathFromRect,
  type VectorContent,
  type VectorGradient,
  type VectorPath,
} from '@/model/VectorContent';

import {
  decimatePolyline,
  flattenVectorPath,
  pathEnclosedArea,
  pathEnclosesArea,
  renderVectorToPixels,
  sampleVectorGradientRamp,
  VECTOR_GRADIENT_RAMP_SAMPLES,
  vectorPathBounds,
} from './vector';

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
  miterLimit?: number;
  dash?: number[];
  dashOffset?: number;
  composite?: string;
  clipped?: boolean;
}

interface FillCall {
  color: string;
  alpha: number;
  rule: string;
  gradient?: GradientStub;
  composite?: string;
}

/**
 * A recording `CanvasGradient`. It keeps its geometry and its emitted stops so
 * a test can both inspect what the renderer asked for and evaluate the ramp at
 * a pixel — the sampling between adjacent emitted stops is done in **sRGB**
 * here on purpose, because that is what the browser does. The whole point of
 * the dense ramp is that this sRGB step is too small to matter.
 */
class GradientStub {
  readonly stops: Array<{ offset: number; color: [number, number, number, number] }> = [];

  constructor(
    readonly kind: 'linear' | 'radial',
    readonly geometry: number[],
  ) {}

  addColorStop(offset: number, color: string): void {
    const match = /rgba\((\d+), (\d+), (\d+), ([\d.]+)\)/.exec(color);

    if (!match) {
      throw new Error('gradient stop is not an rgba() string: ' + color);
    }

    this.stops.push({
      offset,
      color: [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])],
    });
  }

  /** Colour at a point in canvas space, as the browser would resolve it. */
  colorAt(x: number, y: number): [number, number, number, number] {
    const t = this.kind === 'linear' ? this.linearT(x, y) : this.radialT(x, y);
    const first = this.stops[0];
    const last = this.stops[this.stops.length - 1];

    if (!first || !last) {
      return [0, 0, 0, 0];
    }

    let lowIndex = 0;

    for (let index = 1; index < this.stops.length; index += 1) {
      if ((this.stops[index]?.offset ?? 1) > t) {
        break;
      }

      lowIndex = index;
    }

    const low = this.stops[lowIndex] ?? first;
    const high = this.stops[lowIndex + 1] ?? low;
    const span = high.offset - low.offset;
    const local = span > 0 ? Math.max(0, Math.min(1, (t - low.offset) / span)) : 0;

    return [0, 1, 2, 3].map((channel) => {
      const from = low.color[channel] ?? 0;
      const to = high.color[channel] ?? 0;

      return from + (to - from) * local;
    }) as [number, number, number, number];
  }

  private linearT(x: number, y: number): number {
    const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = this.geometry;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const lengthSquared = dx * dx + dy * dy;

    if (lengthSquared <= 0) {
      return 0;
    }

    return Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / lengthSquared));
  }

  private radialT(x: number, y: number): number {
    const [x0 = 0, y0 = 0, , , , r1 = 0] = this.geometry;

    return r1 > 0 ? Math.max(0, Math.min(1, Math.hypot(x - x0, y - y0) / r1)) : 0;
  }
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

interface ClipCall {
  rule: string;
  commands: PathCommand[];
}

interface CanvasStub {
  fills: FillCall[];
  strokes: StrokeCall[];
  paths: StubPath2D[];
  clips: ClipCall[];
  gradients: GradientStub[];
  drawImages: number;
  canvases: number;
  cleared: number;
}

function installCanvasStub(): CanvasStub {
  const stub: CanvasStub = { fills: [], strokes: [], paths: [], clips: [], gradients: [], drawImages: 0, canvases: 0, cleared: 0 };
  const globals = globalThis as unknown as { document?: unknown; Path2D?: unknown };

  globals.Path2D = StubPath2D;
  globals.document = {
    createElement: () => {
      stub.canvases += 1;
      const canvas = { width: 1, height: 1, getContext: () => context };
      const coverage = { data: new Float32Array(0), rgb: new Float32Array(0) };
      const saved: Array<{ alpha: number; fillStyle: unknown; clipped: boolean }> = [];
      let clipped = false;

      const paint = (path: StubPath2D, alpha: number, colorAt: (x: number, y: number) => [number, number, number, number]) => {
        for (const subpath of subpathsFromCommands(path.commands)) {
          if (subpath.points.length < 3) {
            continue;
          }

          const mask = rasterizePolygon(subpath.points, { width: canvas.width, height: canvas.height, antialias: true });

          for (let index = 0; index < coverage.data.length; index += 1) {
            // Pixel centres, so a gradient is sampled where the pixel actually
            // sits rather than at its top-left corner. A stop's own alpha
            // multiplies globalAlpha, which is what canvas does.
            const [r, g, b, a] = colorAt((index % canvas.width) + 0.5, Math.floor(index / canvas.width) + 0.5);
            const value = (mask.data[index] ?? 0) * alpha * a;

            if (value > 0) {
              coverage.data[index] = Math.max(coverage.data[index] ?? 0, value);
              coverage.rgb[index * 3] = r;
              coverage.rgb[index * 3 + 1] = g;
              coverage.rgb[index * 3 + 2] = b;
            }
          }
        }
      };

      const context = {
        canvas,
        globalAlpha: 1,
        globalCompositeOperation: 'source-over',
        fillStyle: '#000000' as unknown,
        strokeStyle: '#000000',
        lineWidth: 1,
        lineJoin: '',
        lineCap: '',
        miterLimit: 10,
        lineDashOffset: 0,
        lineDash: [] as number[],
        clearRect: () => {
          stub.cleared += 1;
          coverage.data = new Float32Array(canvas.width * canvas.height);
          coverage.rgb = new Float32Array(canvas.width * canvas.height * 3);
        },
        save: () => {
          saved.push({ alpha: context.globalAlpha, fillStyle: context.fillStyle, clipped });
        },
        restore: () => {
          const previous = saved.pop();

          if (previous) {
            context.globalAlpha = previous.alpha;
            context.fillStyle = previous.fillStyle;
            clipped = previous.clipped;
          }
        },
        clip: (path: StubPath2D, rule: string) => {
          stub.clips.push({ rule, commands: [...path.commands] });
          clipped = true;
        },
        setLineDash: (pattern: number[]) => {
          context.lineDash = [...pattern];
        },
        createLinearGradient: (x0: number, y0: number, x1: number, y1: number) => {
          const gradient = new GradientStub('linear', [x0, y0, x1, y1]);
          stub.gradients.push(gradient);

          return gradient;
        },
        createRadialGradient: (x0: number, y0: number, r0: number, x1: number, y1: number, r1: number) => {
          const gradient = new GradientStub('radial', [x0, y0, r0, x1, y1, r1]);
          stub.gradients.push(gradient);

          return gradient;
        },
        drawImage: () => {
          stub.drawImages += 1;
        },
        fill: (path: StubPath2D, rule: string) => {
          const gradient = context.fillStyle instanceof GradientStub ? context.fillStyle : null;
          stub.paths.push(path);
          stub.fills.push({
            color: gradient ? '' : String(context.fillStyle),
            alpha: context.globalAlpha,
            rule,
            ...(gradient ? { gradient } : {}),
            ...(context.globalCompositeOperation === 'source-over' ? {} : { composite: context.globalCompositeOperation }),
          });

          if (context.globalCompositeOperation !== 'source-over') {
            return;
          }

          const solid = [1, 3, 5].map((offset) => Number.parseInt(String(context.fillStyle).slice(offset, offset + 2), 16) || 0);
          paint(
            path,
            context.globalAlpha,
            gradient
              ? (x, y) => gradient.colorAt(x, y)
              : () => [solid[0] ?? 0, solid[1] ?? 0, solid[2] ?? 0, 1],
          );
        },
        stroke: (path: StubPath2D) => {
          stub.paths.push(path);
          stub.strokes.push({
            color: String(context.strokeStyle),
            width: context.lineWidth,
            alpha: context.globalAlpha,
            join: context.lineJoin,
            cap: context.lineCap,
            miterLimit: context.miterLimit,
            dash: [...context.lineDash],
            dashOffset: context.lineDashOffset,
            composite: context.globalCompositeOperation,
            clipped,
          });
        },
        getImageData: (_x: number, _y: number, width: number, height: number) => {
          const data = new Uint8ClampedArray(width * height * 4);

          for (let index = 0; index < coverage.data.length; index += 1) {
            data[index * 4] = Math.round(coverage.rgb[index * 3] ?? 0);
            data[index * 4 + 1] = Math.round(coverage.rgb[index * 3 + 1] ?? 0);
            data[index * 4 + 2] = Math.round(coverage.rgb[index * 3 + 2] ?? 0);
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

  it('hands back the canvas read-back itself instead of a second full-size copy', () => {
    installCanvasStub();
    const host = (globalThis as unknown as { document: { createElement: () => { getContext: () => { getImageData: (...args: number[]) => { data: Uint8ClampedArray } } } } }).document;
    const createElement = host.createElement;
    const readBacks: Uint8ClampedArray[] = [];
    host.createElement = () => {
      const canvas = createElement();
      const context = canvas.getContext();
      const getImageData = context.getImageData;
      context.getImageData = (...args) => {
        const image = getImageData(...args);
        readBacks.push(image.data);
        return image;
      };
      return canvas;
    };

    const pixels = renderVectorToPixels(shapeContent(shapePathFromRect('rect', { x: 2, y: 2, w: 4, h: 4 })), 8, 8);

    expect(readBacks).toHaveLength(1);
    expect(pixels).toBe(readBacks[0]);
    expect(coveredPixels(pixels)).toBeGreaterThan(0);
  });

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
    // The whole default stroke state, not just the two fields that predate
    // DT6b: this is the assertion that would fail if a new optional field ever
    // started defaulting to something other than today's shipped behaviour.
    expect(stub.strokes).toEqual([{
      color: '#ececf0',
      alpha: 1,
      width: 4,
      join: 'round',
      cap: 'round',
      miterLimit: 10,
      dash: [],
      dashOffset: 0,
      composite: 'source-over',
      clipped: false,
    }]);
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

function blackToWhite(overrides: Partial<Extract<VectorGradient, { kind: 'linear' }>> = {}): VectorGradient {
  return {
    kind: 'linear',
    angleDeg: 0,
    stops: [{ offset: 0, color: '#000000', alpha: 1 }, { offset: 1, color: '#ffffff', alpha: 1 }],
    ...overrides,
  };
}

describe('sampleVectorGradientRamp', () => {
  it('mixes in linear light, so the midpoint of black to white is 188 and not 128', () => {
    const ramp = sampleVectorGradientRamp(blackToWhite(), 2);

    // linear_to_srgb(0.5) = 0.7354 -> 188. An sRGB mix — which is what canvas
    // does natively, and what this ramp exists to avoid — would return 128.
    // That is what makes this assertion falsifiable rather than a tautology.
    expect(ramp.map((stop) => stop.color)).toEqual(['#000000', '#bcbcbc', '#ffffff']);
    expect(Number.parseInt('bc', 16)).toBe(188);
  });

  it('lands hand-computed bytes on every quarter of the ramp', () => {
    // linear_to_srgb at 0.25 / 0.5 / 0.75 = 0.5371 / 0.7354 / 0.8808, so
    // 137 / 188 / 225. An sRGB mix would give 64 / 128 / 191.
    expect(sampleVectorGradientRamp(blackToWhite(), 4).map((stop) => stop.color)).toEqual([
      '#000000',
      '#898989',
      '#bcbcbc',
      '#e1e1e1',
      '#ffffff',
    ]);
    expect([0x89, 0xbc, 0xe1]).toEqual([137, 188, 225]);
  });

  it('emits samples + 1 uniform offsets and defaults to the shipped sample count', () => {
    expect(sampleVectorGradientRamp(blackToWhite(), 8)).toHaveLength(9);
    expect(sampleVectorGradientRamp(blackToWhite())).toHaveLength(VECTOR_GRADIENT_RAMP_SAMPLES + 1);
    expect(sampleVectorGradientRamp(blackToWhite(), 4).map((stop) => stop.offset)).toEqual([0, 0.25, 0.5, 0.75, 1]);
  });

  /**
   * The justification for `VECTOR_GRADIENT_RAMP_SAMPLES`, measured rather than
   * asserted. Canvas lerps in sRGB between two emitted stops, so what a viewer
   * sees is that lerp — this reconstructs it from the ramp the shipped function
   * actually returns and compares it to the true linear-light ramp. Black to
   * white is the worst case, the transfer curve being steepest next to black.
   */
  function worstRampErrorOf255(samples: number): number {
    const ramp = sampleVectorGradientRamp(blackToWhite(), samples);
    let worst = 0;

    for (let index = 0; index + 1 < ramp.length; index += 1) {
      const low = ramp[index];
      const high = ramp[index + 1];

      if (!low || !high) {
        continue;
      }

      const lowValue = Number.parseInt(low.color.slice(1, 3), 16) / 255;
      const highValue = Number.parseInt(high.color.slice(1, 3), 16) / 255;

      for (let step = 0; step <= 64; step += 1) {
        const local = step / 64;
        const painted = lowValue + (highValue - lowValue) * local;
        const truth = linearToSrgbChannel(low.offset + (high.offset - low.offset) * local);
        worst = Math.max(worst, Math.abs(truth - painted) * 255);
      }
    }

    return worst;
  }

  it('keeps the shipped sample count below one 8-bit level where 64 samples band visibly', () => {
    expect(worstRampErrorOf255(64)).toBeGreaterThan(4);
    expect(worstRampErrorOf255(128)).toBeGreaterThan(1);
    expect(worstRampErrorOf255(VECTOR_GRADIENT_RAMP_SAMPLES)).toBeLessThan(1);
  });

  it('holds the nearest authored colour flat outside the authored range', () => {
    const ramp = sampleVectorGradientRamp({
      kind: 'linear',
      angleDeg: 0,
      stops: [{ offset: 0.25, color: '#ff0000', alpha: 1 }, { offset: 0.75, color: '#0000ff', alpha: 1 }],
    }, 4);

    expect(ramp.map((stop) => stop.color)).toEqual(['#ff0000', '#ff0000', '#bc00bc', '#0000ff', '#0000ff']);
  });

  it('renders equal offsets as a hard step rather than a ramp', () => {
    const ramp = sampleVectorGradientRamp({
      kind: 'linear',
      angleDeg: 0,
      stops: [
        { offset: 0, color: '#000000', alpha: 1 },
        { offset: 0.5, color: '#000000', alpha: 1 },
        { offset: 0.5, color: '#ffffff', alpha: 1 },
        { offset: 1, color: '#ffffff', alpha: 1 },
      ],
    }, 4);

    expect(ramp.map((stop) => stop.color)).toEqual(['#000000', '#000000', '#ffffff', '#ffffff', '#ffffff']);
  });

  it('lerps alpha directly, because alpha is not gamma-encoded', () => {
    const ramp = sampleVectorGradientRamp({
      kind: 'linear',
      angleDeg: 0,
      stops: [{ offset: 0, color: '#ffffff', alpha: 0 }, { offset: 1, color: '#ffffff', alpha: 1 }],
    }, 4);

    expect(ramp.map((stop) => stop.alpha)).toEqual([0, 0.25, 0.5, 0.75, 1]);
  });

  it('falls back to the shipped sample count for a non-positive or non-finite request', () => {
    expect(sampleVectorGradientRamp(blackToWhite(), 0)).toHaveLength(VECTOR_GRADIENT_RAMP_SAMPLES + 1);
    expect(sampleVectorGradientRamp(blackToWhite(), Number.NaN)).toHaveLength(VECTOR_GRADIENT_RAMP_SAMPLES + 1);
  });
});

describe('vectorPathBounds', () => {
  it('measures a rect and a line exactly', () => {
    expect(vectorPathBounds(shapePathFromRect('rect', { x: 10, y: 20, w: 30, h: 40 })))
      .toEqual({ x: 10, y: 20, w: 30, h: 40 });
    expect(vectorPathBounds(shapePathFromRect('line', { x: 40, y: 60, w: -30, h: -40 })))
      .toEqual({ x: 10, y: 20, w: 30, h: 40 });
  });

  it('keeps an ellipse inside its drag box, because the bezier arcs bow inward', () => {
    const bounds = vectorPathBounds(shapePathFromRect('ellipse', { x: 0, y: 0, w: 100, h: 50 }));

    expect(bounds?.x).toBeCloseTo(0, 6);
    expect(bounds?.y).toBeCloseTo(0, 6);
    expect(bounds?.w).toBeCloseTo(100, 6);
    expect(bounds?.h).toBeCloseTo(50, 6);
  });

  it('returns null for a path with no points at all', () => {
    expect(vectorPathBounds({ subpaths: [] })).toBeNull();
    expect(vectorPathBounds({ subpaths: [{ closed: true, anchors: [] }] })).toBeNull();
  });
});

describe('pathEnclosedArea', () => {
  it('measures hand-computable areas rather than guessing from the shape kind', () => {
    // A 10x10 rect is 100. A 4-gon inscribed in a 40x40 box is 2 * 20 * 20 = 800.
    expect(pathEnclosedArea(shapePathFromRect('rect', { x: 3, y: 7, w: 10, h: 10 }))).toBeCloseTo(100, 9);
    expect(pathEnclosedArea(shapePathFromRect('polygon', { x: 0, y: 0, w: 40, h: 40 }, 4))).toBeCloseTo(800, 9);
    // An inscribed polygon is always *smaller* than the circle it approximates,
    // so pi * 20 * 20 = 1256.64 is a hard ceiling here, not a target; at the
    // 0.25 px flattening tolerance the chords give up 0.6 % of it.
    const disc = pathEnclosedArea(shapePathFromRect('ellipse', { x: 0, y: 0, w: 40, h: 40 }));

    expect(disc).toBeLessThan(Math.PI * 20 * 20);
    expect(disc).toBeGreaterThan(Math.PI * 20 * 20 * 0.99);
  });

  it('scores zero for geometry with no interior', () => {
    expect(pathEnclosedArea(shapePathFromRect('line', { x: 0, y: 0, w: 40, h: 40 }))).toBe(0);
    expect(pathEnclosedArea({ subpaths: [{ closed: true, anchors: [{ x: 4, y: 4 }, { x: 20, y: 20 }] }] })).toBe(0);
    expect(pathEnclosedArea({ subpaths: [{ closed: true, anchors: [{ x: 0, y: 5 }, { x: 10, y: 5 }, { x: 20, y: 5 }] }] }))
      .toBeCloseTo(0, 9);
  });

  it('sums two oppositely wound subpaths instead of cancelling them to nothing', () => {
    const forward = shapePathFromRect('rect', { x: 0, y: 0, w: 10, h: 10 }).subpaths[0]!;
    const reversed = shapePathFromRect('rect', { x: 40, y: 40, w: 10, h: 10 }).subpaths[0]!;

    // Both paint under the nonzero rule; a signed sum across subpaths would
    // report 0 here and call a plainly filled shape interior-free.
    expect(pathEnclosedArea({
      subpaths: [forward, { closed: true, anchors: [...reversed.anchors].reverse() }],
    })).toBeCloseTo(200, 9);
  });

  /**
   * The gate must answer the question the `nonzero` fill answers.
   *
   * `pathEnclosedArea` abs-es the shoelace sum once per SUBPATH, so a bowtie's
   * two opposite-winding lobes cancel before the abs and it measures zero area
   * — while `fill(path, 'nonzero')`, the call this gate protects, paints both
   * lobes. Inside/outside alignment therefore degraded silently to centred on a
   * shape the renderer plainly fills, and the Pen tool reaches this easily.
   */
  it('sees an interior in a self-intersecting path the nonzero fill would paint', () => {
    const bowtie = {
      subpaths: [{
        closed: true,
        anchors: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 100 }, { x: 100, y: 100 }],
      }],
    };

    // The measured signed area still cancels — that function is honest about
    // what it measures and is not what changed.
    expect(pathEnclosedArea(bowtie)).toBeCloseTo(0, 9);
    // ...but the shape has an interior, and the gate must say so.
    expect(pathEnclosesArea(bowtie)).toBe(true);
  });

  it('still refuses an interior to a path that spans no area at all', () => {
    // A slit: out and back along one line. Non-empty, closed, and paints nothing.
    expect(pathEnclosesArea({
      subpaths: [{ closed: true, anchors: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 25, y: 0 }] }],
    })).toBe(false);
    expect(pathEnclosesArea({
      subpaths: [{ closed: true, anchors: [{ x: 7, y: 7 }, { x: 7, y: 7 }, { x: 7, y: 7 }] }],
    })).toBe(false);
  });

  it('gates inside/outside alignment on measured area, not on shape kind', () => {
    expect(pathEnclosesArea(shapePathFromRect('rect', { x: 0, y: 0, w: 1, h: 1 }))).toBe(true);
    expect(pathEnclosesArea(shapePathFromRect('line', { x: 0, y: 0, w: 40, h: 40 }))).toBe(false);
    expect(pathEnclosesArea({ subpaths: [{ closed: false, anchors: [{ x: 0, y: 0 }, { x: 9, y: 9 }, { x: 0, y: 9 }] }] })).toBe(false);
  });
});

describe('renderVectorToPixels gradient fills', () => {
  afterEach(removeCanvasStub);

  /**
   * A 4 px-wide box is chosen so every pixel centre lands exactly on an emitted
   * ramp stop: (x + 0.5) / 4 is 0.125 / 0.375 / 0.625 / 0.875, and each of those
   * times 256 is a whole number. So these are the ramp's own bytes with no
   * interpolation in the way, and they are hand-computable from
   * linear_to_srgb: 0.3886 / 0.6461 / 0.8124 / 0.9429 of 255.
   */
  it('paints hand-computed linear-light bytes across the shape, not an sRGB ramp', () => {
    installCanvasStub();
    const pixels = renderVectorToPixels(
      shapeContent(shapePathFromRect('rect', { x: 0, y: 0, w: 4, h: 4 }), {
        fill: createVectorFill({ color: '#3b82f6', gradient: blackToWhite() }),
      }),
      4,
      4,
    );
    const row = [0, 1, 2, 3].map((x) => pixels[(2 * 4 + x) * 4]);

    expect(row).toEqual([99, 165, 207, 240]);
    // The same four samples mixed in sRGB — what canvas does when handed the
    // two authored stops directly — would be 32 / 96 / 159 / 223.
    expect(row).not.toEqual([32, 96, 159, 223]);
  });

  it('runs the linear axis corner to corner at 45 degrees and edge to edge at 0 and 90', () => {
    const stub = installCanvasStub();
    const box = { x: 0, y: 0, w: 40, h: 40 };

    for (const angleDeg of [0, 90, 45]) {
      renderVectorToPixels(
        shapeContent(shapePathFromRect('rect', box), { fill: createVectorFill({ gradient: blackToWhite({ angleDeg }) }) }),
        40,
        40,
      );
    }

    expect(stub.gradients.map((gradient) => gradient.kind)).toEqual(['linear', 'linear', 'linear']);
    expect(stub.gradients[0]?.geometry).toEqual([0, 20, 40, 20]);
    stub.gradients[1]?.geometry.forEach((value, index) => expect(value).toBeCloseTo([20, 0, 20, 40][index]!, 9));
    // 40 * cos45 + 40 * sin45 = 56.5685, half of it along (0.7071, 0.7071) from
    // the centre — which is the box's own corners, exactly as documented.
    stub.gradients[2]?.geometry.forEach((value, index) => expect(value).toBeCloseTo([0, 0, 40, 40][index]!, 9));
  });

  it('centres a radial gradient on the box and scales its radius off the long edge', () => {
    const stub = installCanvasStub();
    const content = shapeContent(shapePathFromRect('rect', { x: 10, y: 10, w: 40, h: 20 }), {
      fill: createVectorFill({
        gradient: { kind: 'radial', centerX: 0.5, centerY: 0.5, radiusScale: 1, stops: blackToWhite().stops },
      }),
    });

    renderVectorToPixels(content, 80, 80);

    // Centre (30, 20); radius = 1 * max(40, 20) / 2 = 20.
    expect(stub.gradients[0]?.kind).toBe('radial');
    expect(stub.gradients[0]?.geometry).toEqual([30, 20, 0, 30, 20, 20]);
  });

  it('follows an off-centre radial origin in box-relative units', () => {
    const stub = installCanvasStub();
    renderVectorToPixels(shapeContent(shapePathFromRect('rect', { x: 0, y: 0, w: 40, h: 40 }), {
      fill: createVectorFill({
        gradient: { kind: 'radial', centerX: 0.25, centerY: 0.75, radiusScale: Math.SQRT2, stops: blackToWhite().stops },
      }),
    }), 40, 40);

    expect(stub.gradients[0]?.geometry[0]).toBeCloseTo(10, 9);
    expect(stub.gradients[0]?.geometry[1]).toBeCloseTo(30, 9);
    expect(stub.gradients[0]?.geometry[5]).toBeCloseTo(28.284271, 5);
  });

  it('hands canvas the dense ramp rather than the two authored stops', () => {
    const stub = installCanvasStub();
    renderVectorToPixels(
      shapeContent(shapePathFromRect('rect', { x: 0, y: 0, w: 40, h: 40 }), {
        fill: createVectorFill({ gradient: blackToWhite() }),
      }),
      40,
      40,
    );

    expect(stub.gradients[0]?.stops).toHaveLength(VECTOR_GRADIENT_RAMP_SAMPLES + 1);
  });

  it('multiplies the fill alpha over each stop alpha instead of replacing it', () => {
    installCanvasStub();
    const pixels = renderVectorToPixels(
      shapeContent(shapePathFromRect('rect', { x: 0, y: 0, w: 4, h: 4 }), {
        fill: createVectorFill({
          alpha: 0.5,
          gradient: {
            kind: 'linear',
            angleDeg: 0,
            stops: [{ offset: 0, color: '#ffffff', alpha: 0.5 }, { offset: 1, color: '#ffffff', alpha: 0.5 }],
          },
        }),
      }),
      4,
      4,
    );

    // Canvas multiplies the stop's own alpha by globalAlpha: 0.5 * 0.5 = 0.25.
    expect(pixels[(2 * 4 + 1) * 4 + 3]).toBeGreaterThan(58);
    expect(pixels[(2 * 4 + 1) * 4 + 3]).toBeLessThan(70);
  });

  it('falls back to the declared solid when the box has no axis for the gradient to run along', () => {
    const stub = installCanvasStub();
    // A collapsed box has no extent along any axis, so there is no gradient to
    // build; `color` is the declared fallback for exactly this case.
    renderVectorToPixels(shapeContent(shapePathFromRect('rect', { x: 5, y: 5, w: 0, h: 0 }), {
      fill: createVectorFill({ color: '#ff0000', gradient: blackToWhite() }),
    }), 40, 40);

    expect(stub.gradients).toHaveLength(0);
    expect(stub.fills).toEqual([{ color: '#ff0000', alpha: 1, rule: 'nonzero' }]);
  });

  it('leaves a fill with no gradient painting exactly the solid it always did', () => {
    const stub = installCanvasStub();
    renderVectorToPixels(shapeContent(shapePathFromRect('rect', { x: 0, y: 0, w: 10, h: 10 })), 20, 20);

    expect(stub.gradients).toHaveLength(0);
    expect(stub.fills).toEqual([{ color: '#3b82f6', alpha: 1, rule: 'nonzero' }]);
  });
});

/**
 * Stroke geometry is asserted at the drawing-protocol level: the software
 * canvas stand-in rasterizes fills through the project's own scanline
 * rasterizer, but it cannot rasterize a *stroke* — there is no polygon to
 * hand it — so a pixel assertion here would be measuring nothing. What is
 * checked instead is the construction itself: the clip, the doubled width, the
 * destination-out punch, and the measured-area branch that chooses between
 * them. Each is exactly the step that would be missing if alignment were
 * silently centred.
 */
describe('renderVectorToPixels stroke properties', () => {
  afterEach(removeCanvasStub);

  const dashed = createVectorStroke({
    enabled: true,
    width: 4,
    cap: 'square',
    join: 'miter',
    miterLimit: 3,
    dash: { pattern: [6, 2], offset: -1 },
  });

  it('carries cap, join, miter limit, and dash through to the context', () => {
    const stub = installCanvasStub();
    renderVectorToPixels(shapeContent(shapePathFromRect('rect', { x: 0, y: 0, w: 10, h: 10 }), { stroke: dashed }), 20, 20);

    expect(stub.strokes[0]).toMatchObject({ cap: 'square', join: 'miter', miterLimit: 3, dash: [6, 2], dashOffset: -1 });
  });

  it('does not leak one shape dash pattern into the next shape painted', () => {
    const stub = installCanvasStub();
    const path = shapePathFromRect('rect', { x: 0, y: 0, w: 10, h: 10 });

    renderVectorToPixels({
      shapes: [
        { id: 'dashed', path, fill: createVectorFill({ enabled: false }), stroke: dashed },
        { id: 'solid', path, fill: createVectorFill({ enabled: false }), stroke: createVectorStroke({ enabled: true, width: 4 }) },
      ],
    }, 20, 20);

    expect(stub.strokes[0]?.dash).toEqual([6, 2]);
    expect(stub.strokes[1]?.dash).toEqual([]);
    expect(stub.strokes[1]?.dashOffset).toBe(0);
  });

  it('copies the dash pattern rather than handing the model array to canvas', () => {
    const stub = installCanvasStub();
    const stroke = createVectorStroke({ enabled: true, width: 4, dash: { pattern: [6, 2], offset: 0 } });

    renderVectorToPixels(shapeContent(shapePathFromRect('rect', { x: 0, y: 0, w: 10, h: 10 }), { stroke }), 20, 20);
    stroke.dash!.pattern[0] = 99;

    expect(stub.strokes[0]?.dash).toEqual([6, 2]);
  });

  it('strokes an inside-aligned shape at double width inside a nonzero clip', () => {
    const stub = installCanvasStub();
    renderVectorToPixels(shapeContent(shapePathFromRect('rect', { x: 0, y: 0, w: 20, h: 20 }), {
      stroke: createVectorStroke({ enabled: true, width: 4, align: 'inside' }),
    }), 40, 40);

    expect(stub.clips).toHaveLength(1);
    expect(stub.clips[0]?.rule).toBe('nonzero');
    expect(stub.strokes).toHaveLength(1);
    expect(stub.strokes[0]).toMatchObject({ width: 8, clipped: true });
    expect(stub.drawImages).toBe(0);
  });

  /**
   * One scratch surface for the whole render, not one per shape.
   *
   * The scratch canvas used to be allocated inside `paintAlignedStroke`, which
   * runs once per shape — so a sidecar with N outside-stroked shapes allocated
   * N full-document canvases sequentially on every vector edit. At 6000x4000
   * that is roughly 96 MB of backing store each. The Adjust panel says its
   * controls "edit the first shape only", so multi-shape content is expected.
   */
  it('reuses one scratch surface across every outside-aligned stroke', () => {
    const stub = installCanvasStub();
    const stroke = createVectorStroke({ enabled: true, width: 4, align: 'outside' });
    const fill = createVectorFill({ enabled: false });
    renderVectorToPixels({
      shapes: [0, 1, 2, 3].map((index) => ({
        id: `shape-${String(index)}`,
        path: shapePathFromRect('rect', { x: index * 4, y: 0, w: 12, h: 12 }),
        fill,
        stroke,
      })),
    }, 40, 40);

    // Four outside-aligned strokes...
    expect(stub.strokes).toHaveLength(4);
    expect(stub.drawImages).toBe(4);
    // ...and still exactly two canvases: the destination and one scratch.
    expect(stub.canvases).toBe(2);
  });

  it('punches the interior out of a double-width stroke for an outside-aligned shape', () => {
    const stub = installCanvasStub();
    renderVectorToPixels(shapeContent(shapePathFromRect('rect', { x: 0, y: 0, w: 20, h: 20 }), {
      fill: createVectorFill({ enabled: false }),
      stroke: createVectorStroke({ enabled: true, width: 4, align: 'outside' }),
    }), 40, 40);

    // One scratch canvas beyond the destination, a double-width stroke into it,
    // the interior removed with destination-out, then one composite back in.
    expect(stub.canvases).toBe(2);
    expect(stub.strokes[0]).toMatchObject({ width: 8 });
    // The punch is a mask: the scratch context's fill style is irrelevant and
    // deliberately never set, so it is still canvas's own default black.
    expect(stub.fills).toEqual([{ color: '#000000', alpha: 1, rule: 'nonzero', composite: 'destination-out' }]);
    expect(stub.drawImages).toBe(1);
    expect(stub.clips).toHaveLength(0);
  });

  it('centres the stroke by default, with no clip, no scratch canvas, and the authored width', () => {
    const stub = installCanvasStub();
    renderVectorToPixels(shapeContent(shapePathFromRect('rect', { x: 0, y: 0, w: 20, h: 20 }), {
      stroke: createVectorStroke({ enabled: true, width: 4 }),
    }), 40, 40);

    expect(stub.clips).toHaveLength(0);
    expect(stub.canvases).toBe(1);
    expect(stub.drawImages).toBe(0);
    expect(stub.strokes[0]).toMatchObject({ width: 4, clipped: false });
  });

  it.each(['inside', 'outside'] as const)('falls back to a centred %s stroke on a path that encloses no area', (align) => {
    const stub = installCanvasStub();
    renderVectorToPixels(shapeContent(shapePathFromRect('line', { x: 2, y: 2, w: 30, h: 30 }), {
      fill: createVectorFill({ enabled: false }),
      stroke: createVectorStroke({ enabled: true, width: 4, align }),
    }), 40, 40);

    // A line has no interior: the doubled-width construction would paint
    // nothing inside and twice the weight outside, so the measured-area gate
    // sends it down the centred path at its authored width.
    expect(stub.clips).toHaveLength(0);
    expect(stub.canvases).toBe(1);
    expect(stub.drawImages).toBe(0);
    expect(stub.strokes[0]).toMatchObject({ width: 4, clipped: false });
  });

  /**
   * The aligned construction strokes at DOUBLE width, and canvas extends a
   * round/square cap by `lineWidth / 2` past each dash end — so each end
   * overshoots by `w` where a true aligned stroke of width `w` overshoots by
   * `w / 2`. Width 4 with a 6/2 pattern painted 6 + 2*4 = 14 on and 2 - 8 off
   * instead of 6 + 4 = 10 and 2 - 4: a quarter wrong on both, at the model's
   * own default cap.
   *
   * This test used to assert that `[6, 2]` reached the context, which is true of
   * the broken behaviour and of the correct one alike — it pinned the arguments
   * rather than the geometry, and passed throughout.
   */
  it('compensates a dashed inside-aligned stroke for the doubled-width cap', () => {
    const stub = installCanvasStub();
    renderVectorToPixels(shapeContent(shapePathFromRect('rect', { x: 0, y: 0, w: 20, h: 20 }), {
      stroke: { ...dashed, align: 'inside' },
    }), 40, 40);

    const call = stub.strokes[0];
    expect(call).toMatchObject({ width: 8, cap: 'square', join: 'miter', miterLimit: 3, clipped: true });

    // Authored 6 on / 2 off at width 4, emitted as 2 on / 6 off so the 4px of
    // cap on each end brings the PAINTED run back to 6 + 4 = 10, with the 8px
    // period preserved exactly.
    const dash = call?.dash ?? [];
    expect(dash).toEqual([2, 6]);
    expect((dash[0] ?? 0) + 2 * 4).toBe(6 + 4);
    expect((dash[0] ?? 0) + (dash[1] ?? 0)).toBe(6 + 2);
  });

  it('keeps an authored butt cap uncompensated, because it overshoots nothing', () => {
    const stub = installCanvasStub();
    renderVectorToPixels(shapeContent(shapePathFromRect('rect', { x: 0, y: 0, w: 20, h: 20 }), {
      stroke: { ...dashed, align: 'inside', cap: 'butt' },
    }), 40, 40);

    expect(stub.strokes[0]).toMatchObject({ width: 8, cap: 'butt', dash: [6, 2] });
  });

  /** The doubled width's caps alone are longer than such a dash, so each dash is drawn beside the path at its own width. */
  it('keeps the placement of a dash that is shorter than its stroke is wide', () => {
    const stub = installCanvasStub();
    renderVectorToPixels(shapeContent(shapePathFromRect('rect', { x: 0, y: 0, w: 20, h: 20 }), {
      stroke: { ...dashed, align: 'inside', dash: { pattern: [3, 9], offset: 0 } },
    }), 40, 40);

    expect(stub.strokes[0]).toMatchObject({ width: 4, dash: [], clipped: true });
  });
});

describe('ready shapes', () => {
  it('every named shape has a drawing that reads: a broken one would silently drop out of the menu', async () => {
    const { READY_SHAPE_KEYS } = await import('@/lib/vector/readyShapeNames');
    const { readyShapes } = await import('@/lib/vector/readyShapes');
    const shapes = readyShapes();
    expect(shapes.map((shape) => shape.key)).toEqual(READY_SHAPE_KEYS);
    const open = shapes.filter((shape) => !shape.outline.every((subpath) => subpath.closed && subpath.anchors.length >= 2)).map((shape) => shape.key);
    expect(open).toEqual([]);
  });

  it('a plain drag keeps the shape in proportion, Shift frees it, and the path fills the box', async () => {
    const { readyShapeDragBox } = await import('@/ui/layout/readyShapeArm');
    const { readyShapePath, readyShapes } = await import('@/lib/vector/readyShapes');
    const kept = readyShapeDragBox(2, { x: 10, y: 10 }, { x: 30, y: 100 }, false, false);
    expect(kept.w / kept.h).toBeCloseTo(2);
    expect(readyShapeDragBox(2, { x: 10, y: 10 }, { x: 30, y: 100 }, true, false)).toEqual({ x: 10, y: 10, w: 20, h: 90 });
    const heart = readyShapes().find((shape) => shape.key === 'heart');
    if (!heart) throw new Error('The heart is missing.');
    const points = flattenVectorPath(readyShapePath(heart, { x: 0, y: 0, w: 216, h: 200 })).flatMap((line) => line.points);
    expect(Math.min(...points.map((p) => p.x))).toBeGreaterThanOrEqual(0);
    expect(Math.max(...points.map((p) => p.x))).toBeLessThanOrEqual(216);
    expect(Math.max(...points.map((p) => p.y))).toBeGreaterThan(190);
  });
  it('every shape stays inside its own box across every knob extreme', async () => {
    const { readyShapePath, readyShapes } = await import('@/lib/vector/readyShapes');
    const overflows: string[] = [];
    for (const shape of readyShapes()) {
      const width = shape.aspect * 100;
      const choices = shape.knobs.map((knob) => [...new Set([knob.min, knob.start, knob.max])]);
      const combos: number[][] = choices.reduce<number[][]>(
        (acc, list) => acc.flatMap((prev) => list.map((value) => [...prev, value])),
        [[]],
      );
      for (const values of combos) {
        const bounds = vectorPathBounds(readyShapePath(shape, { x: 0, y: 0, w: width, h: 100 }, values));
        if (!bounds || bounds.x < -0.5 || bounds.y < -0.5 || bounds.x + bounds.w > width + 0.5 || bounds.y + bounds.h > 100.5) {
          overflows.push(`${shape.key}(${values.join(',')}): ${JSON.stringify(bounds)}`);
        }
      }
    }
    expect(overflows).toEqual([]);
  });

  it('persists ready-shape parameters, retunes by knob or on-canvas handle, and yields once hand-edited', async () => {
    const { dragReadyShapeGrip, knobsOfReadyShape, readyShapeByKey, readyShapePath, retunedReadyShape } = await import('@/lib/vector/readyShapes');
    const { cloneVectorContent, validateVectorContent } = await import('@/model/VectorContent');
    const { vectorContentShifted } = await import('@/lib/vector/shapeSourcePlan');
    const speech = readyShapeByKey('speech')!;
    const box = { x: 40, y: 20, w: 240, h: 200 };
    const startValues = speech.knobs.map((k) => k.start);
    const created = validateVectorContent({
      shapes: [{
        id: 's1',
        path: readyShapePath(speech, box, startValues),
        fill: { enabled: true, color: '#ffffff', alpha: 1 },
        stroke: { enabled: false, color: '#000000', alpha: 1, width: 2 },
        ready: { key: 'speech', values: startValues, box },
      }],
    });
    expect(created?.shapes[0]?.ready).toEqual({ key: 'speech', values: startValues, box });
    const shifted = vectorContentShifted(cloneVectorContent(created!), { x: -20, y: -10 });
    expect(shifted.shapes[0]!.ready!.box).toEqual({ x: 20, y: 10, w: 240, h: 200 });
    expect(knobsOfReadyShape(shifted.shapes[0]!)?.values).toEqual(startValues);

    // Dragging the tail handle to the right moves the tail smoothly right.
    const dragged = dragReadyShapeGrip(shifted, 0, 0, { x: 240, y: 210 });
    expect(dragged?.values[0]).toBeGreaterThan(80);
    expect(dragged?.readout).toMatch(/^Tail \d+%$/);

    // Retuning updates values and path; moving an anchor by hand stops ready-shape retuning.
    const retuned = retunedReadyShape(dragged!.content.shapes[0]!, [50, 24]);
    expect(retuned?.ready?.values).toEqual([50, 24]);
    const handEdited = {
      ...retuned!,
      path: {
        subpaths: retuned!.path.subpaths.map((subpath, si) => (si === 0 ? {
          ...subpath,
          anchors: subpath.anchors.map((a, ai) => (ai === 0 ? { ...a, x: a.x + 25 } : a)),
        } : subpath)),
      },
    };
    expect(knobsOfReadyShape(handEdited)).toBeNull();
    expect(retunedReadyShape(handEdited, [10, 4])).toBeNull();

    // Malformed ready metadata is dropped without rejecting the valid vector path.
    const dropped = validateVectorContent({
      shapes: [{ ...created!.shapes[0]!, ready: { key: '', values: [NaN], box: { x: 0, y: 0, w: -5, h: 10 } } as never }],
    });
    expect(dropped?.shapes[0]?.ready).toBeUndefined();
  });
});

describe('My shapes', () => {
  it('keeps a closed path in a box 100 high, reads it back, and keeps a row it cannot read', async () => {
    const { vi } = await import('vitest');
    const stored = new Map<string, string>([['gimpshop:myShapes', JSON.stringify([{ id: 'later', future: true }])]]);
    vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); } });
    try {
      const { myShapeFromPath, readMyShapes, removeMyShape, saveMyShape, saveMyShapeFromPath } = await import('@/ui/layout/myShapes');
      const square = { subpaths: [{ closed: true, anchors: [{ x: 10, y: 10 }, { x: 50, y: 10 }, { x: 50, y: 30 }, { x: 10, y: 30 }] }] };
      const shape = myShapeFromPath(square, 'Box', 'a');
      expect(shape).toMatchObject({ aspect: 2, d: 'M0 0L200 0L200 100L0 100Z' });
      expect(myShapeFromPath({ subpaths: [{ closed: false, anchors: [{ x: 0, y: 0 }, { x: 9, y: 9 }] }] }, 'Line', 'b')).toBeNull();
      expect(saveMyShape(shape)).toBe('saved');
      expect(readMyShapes().map((each) => each.name)).toEqual(['Box']);
      expect(removeMyShape('a')).toBe(true);
      expect(JSON.parse(stored.get('gimpshop:myShapes') ?? '[]')).toEqual([{ id: 'later', future: true }]);

      // A 2,500-anchor curved closed path must not stack-overflow and must report too-complex, not nothing-closed.
      const dense = {
        subpaths: [{
          closed: true,
          anchors: Array.from({ length: 2500 }, (_, i) => {
            const a = (i / 2500) * Math.PI * 2;
            const x = 3000 + Math.cos(a) * 2000;
            const y = 2000 + Math.sin(a) * 1500;
            return { x, y, hIn: { x: x - 4, y }, hOut: { x: x + 4, y } };
          }),
        }],
      };
      expect(saveMyShapeFromPath(dense, 'Complex', 'c')).toBe('too-complex');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
