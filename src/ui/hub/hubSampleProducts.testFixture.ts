import { drawSampleProduct } from './hubSampleProducts';
import type { SampleProductSpec } from './hubSampleProductSpecs';

type Rgba = readonly [number, number, number, number];

function parseColor(text: string): Rgba {
  if (text.startsWith('#')) return [1, 3, 5].map(at => parseInt(text.slice(at, at + 2), 16)).concat(1) as unknown as Rgba;
  const parts = text.match(/[\d.]+/gu)!.map(Number);
  return [parts[0]!, parts[1]!, parts[2]!, parts[3] ?? 1];
}

/** A gradient's colour at a user-space point; canvas mixes stops with alpha premultiplied. */
class Gradient {
  readonly stops: { readonly at: number; readonly color: Rgba }[] = [];
  constructor(private readonly position: (x: number, y: number) => number) {}
  addColorStop(at: number, color: string) { this.stops.push({ at, color: parseColor(color) }); }
  colorAt(x: number, y: number): Rgba {
    const at = Math.min(1, Math.max(0, this.position(x, y)));
    const after = this.stops.find(stop => stop.at >= at) ?? this.stops.at(-1)!;
    const before = this.stops.filter(stop => stop.at <= at).at(-1) ?? after;
    const mix = after.at === before.at ? 0 : (at - before.at) / (after.at - before.at);
    const alpha = before.color[3] + (after.color[3] - before.color[3]) * mix;
    const channel = (c: 0 | 1 | 2) => alpha === 0 ? 0
      : (before.color[c] * before.color[3] * (1 - mix) + after.color[c] * after.color[3] * mix) / alpha;
    return [channel(0), channel(1), channel(2), alpha];
  }
}

/**
 * One sample photo's pixels as `drawSampleProduct` paints them, for tests: Node has no canvas, so this is the few 2D
 * calls that drawing makes, with no edge smoothing. A call it lacks throws, so a new shape cannot pass unseen.
 */
export function sampleProductPixels(spec: SampleProductSpec, size: number): { width: number; height: number; rgba: Uint8Array } {
  const rgba = new Uint8Array(size * size * 4).fill(255);
  let view = { tx: 0, ty: 0, sx: 1, sy: 1 };
  const saved: typeof view[] = [];
  let path: [number, number][] = [];
  const paint = (style: unknown, x0: number, y0: number, x1: number, y1: number, inside: (x: number, y: number) => boolean) => {
    const flat = typeof style === 'string' ? parseColor(style) : null;
    const from = (value: number) => Math.max(0, Math.round(value)), to = (value: number) => Math.min(size, Math.round(value));
    for (let y = from(y0 * view.sy + view.ty); y < to(y1 * view.sy + view.ty); y++) for (let x = from(x0 * view.sx + view.tx); x < to(x1 * view.sx + view.tx); x++) {
      const ux = (x + 0.5 - view.tx) / view.sx, uy = (y + 0.5 - view.ty) / view.sy;
      if (!inside(ux, uy)) continue;
      const color = flat ?? (style as Gradient).colorAt(ux, uy);
      const at = (y * size + x) * 4;
      for (let c = 0; c < 3; c++) rgba[at + c] = Math.round(rgba[at + c]! * (1 - color[3]) + color[c]! * color[3]);
    }
  };
  const context = {
    fillStyle: '' as unknown,
    fillRect(x: number, y: number, width: number, height: number) { paint(this.fillStyle, x, y, x + width, y + height, () => true); },
    createLinearGradient: (x0: number, _y0: number, x1: number) => new Gradient(x => (x - x0) / (x1 - x0)),
    /** Both circles of a canvas radial gradient: the largest one through the point decides its colour. */
    createRadialGradient: (x0: number, y0: number, r0: number, x1: number, y1: number, r1: number) => new Gradient((x, y) => {
      const cx = x1 - x0, cy = y1 - y0, dr = r1 - r0, px = x - x0, py = y - y0;
      const a = cx * cx + cy * cy - dr * dr, b = px * cx + py * cy + r0 * dr, c = px * px + py * py - r0 * r0;
      const root = Math.sqrt(Math.max(0, b * b - a * c));
      return Math.max((b + root) / a, (b - root) / a);
    }),
    save() { saved.push(view); },
    restore() { view = saved.pop()!; },
    translate(x: number, y: number) { view = { ...view, tx: view.tx + x * view.sx, ty: view.ty + y * view.sy }; },
    scale(x: number, y: number) { view = { ...view, sx: view.sx * x, sy: view.sy * y }; },
    beginPath() { path = []; },
    moveTo(x: number, y: number) { path.push([x, y]); },
    lineTo(x: number, y: number) { path.push([x, y]); },
    quadraticCurveTo(cx: number, cy: number, x: number, y: number) {
      const [sx, sy] = path.at(-1)!;
      for (let i = 1; i <= 12; i++) {
        const t = i / 12, u = 1 - t;
        path.push([u * u * sx + 2 * u * t * cx + t * t * x, u * u * sy + 2 * u * t * cy + t * t * y]);
      }
    },
    ellipse(cx: number, cy: number, rx: number, ry: number) {
      for (let i = 0; i < 96; i++) path.push([cx + rx * Math.cos(i / 48 * Math.PI), cy + ry * Math.sin(i / 48 * Math.PI)]);
    },
    closePath() { /* The fill closes the shape. */ },
    fill() {
      const xs = path.map(([x]) => x), ys = path.map(([, y]) => y), shape = path;
      paint(this.fillStyle, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), (x, y) => {
        let inside = false;
        for (let i = 0, j = shape.length - 1; i < shape.length; j = i++) {
          const [xi, yi] = shape[i]!, [xj, yj] = shape[j]!;
          if (yi > y !== yj > y && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
        }
        return inside;
      });
    },
  };
  drawSampleProduct(context as unknown as CanvasRenderingContext2D, spec, size, size);
  return { width: size, height: size, rgba };
}
