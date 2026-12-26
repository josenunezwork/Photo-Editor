import { LINEAR, toByte } from './patch';
import { missing, shadowRim, type Room } from './shadowRim';
import type { HandPhoto, HandPoint } from './snapPath';

/**
 * Light until it matches. A few rough strokes say where; this finds the shape of the shadow (or bright patch) under them,
 * how much light it takes from each color, and what to give back so that the place looks like the same stuff beside it.
 * The photo is read as: light beside it, minus shape times one color step, plus the grain of the stuff. Pure: no canvas, no GPU.
 */

export interface RoughStroke {
  readonly points: readonly HandPoint[];
  /** Full width of the stroke in photo pixels. For an area: over how many pixels it fades out at its rim. */
  readonly width: number;
  /** The points are an outline, and everything inside it is meant. */
  readonly area?: boolean;
}

export interface MatchLightOptions {
  /** The place is lighter than it should be, a glare or a burnt patch, and loses light. */
  readonly bright?: boolean;
  /** Long side of the grid the shape is worked out on. */
  readonly grid?: number;
}

export interface MatchedLight {
  /** The part of the photo that changes, in whole pixels. */
  readonly rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
  /** Where the grid begins in the photo, and the size of its cells in pixels. */
  readonly from: HandPoint;
  readonly cell: HandPoint;
  readonly gridWidth: number;
  readonly gridHeight: number;
  /** Stops that each cell lacks in red, green and blue; for a bright place, has too much. */
  readonly gain: readonly [Float32Array, Float32Array, Float32Array];
  readonly sign: number;
  /** Stops to add to linear red, green and blue in the core. */
  readonly step: readonly [number, number, number];
}

/** How far off the marked rim the true one is looked for, in cells of the coarse grid; one cell is about a 190th of the place. */
const FARTHEST = 14;
/** How much of the photo beside the strokes is read, as a share of their longer side. */
const BESIDE = 0.08;
/** How far a very soft rim may run out beyond the part that is read, in cells of the coarse grid. */
const FARTHEST_OUT = 60;

/** Mean over a square, any radius at the same cost. */
export function boxBlur(source: Float32Array, w: number, h: number, radius: number, rounds = 3): Float32Array {
  let from: Float32Array = source, to: Float32Array = new Float32Array(source.length);
  const turn = (length: number, lines: number, at: (line: number, i: number) => number) => {
    for (let line = 0; line < lines; line++) {
      let sum = 0;
      for (let i = -radius; i <= radius; i++) sum += from[at(line, Math.min(length - 1, Math.max(0, i)))]!;
      for (let i = 0; i < length; i++) {
        to[at(line, i)] = sum / (2 * radius + 1);
        sum += from[at(line, Math.min(length - 1, i + radius + 1))]! - from[at(line, Math.max(0, i - radius))]!;
      }
    }
    [from, to] = [to, from === source ? new Float32Array(source.length) : from];
  };
  for (let r = 0; r < rounds; r++) { turn(w, h, (line, i) => line * w + i); turn(h, w, (line, i) => i * w + line); }
  return from;
}

/** Everything within `radius` of a marked cell, or, with `inside`, only what is that far from an unmarked one. */
export function grow(mask: Uint8Array, w: number, h: number, radius: number, inside = false): Uint8Array {
  const spread = boxBlur(Float32Array.from(mask, v => (v ? 1 : 0)), w, h, radius, 1), least = 0.5 / (2 * radius + 1) ** 2;
  return Uint8Array.from(spread, v => ((inside ? v > 1 - least : v > least) ? 1 : 0));
}

/** Mean linear color of every cell in `rect` as blurred log2 planes, plus per-cell opaque sample counts. */
export function logGrid(
  photo: { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray },
  rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
  w: number, h: number, sign = 1, fillGaps = false,
): { readonly logs: Float32Array[]; readonly cells: Float32Array } {
  const size = w * h, kx = rect.w / w, ky = rect.h / h, each = Math.max(1, Math.floor(Math.max(kx, ky) / 4));
  const light = [new Float32Array(size), new Float32Array(size), new Float32Array(size)], cells = new Float32Array(size);
  for (let y = 0; y < rect.h; y += each) for (let x = 0; x < rect.w; x += each) {
    const g = Math.min(h - 1, (y / ky) | 0) * w + Math.min(w - 1, (x / kx) | 0), p = ((y + rect.y) * photo.width + x + rect.x) * 4;
    if (photo.data[p + 3]! === 0) continue;
    for (let c = 0; c < 3; c++) light[c]![g] += LINEAR[photo.data[p + c]!]!;
    cells[g] += 1;
  }
  const raw = light.map(plane => plane.map((v, i) => (cells[i]! > 0 ? sign * Math.log2(Math.max(0.002, v / cells[i]!)) : 0)));
  const filled = fillGaps && cells.some(n => n === 0) ? spreadKnown(raw, Float32Array.from(cells, n => (n > 0 ? 1 : 0)), w, h) : raw;
  return { logs: filled.map(plane => boxBlur(plane, w, h, 1, 1)), cells };
}

/** Turns a `shadowRim` shape and step into a `MatchedLight` ready for `applyLight`. */
export function lightFromRim(
  bounds: { readonly width: number; readonly height: number },
  rect: { readonly x: number; readonly y: number },
  w: number, h: number, kx: number, ky: number,
  around: Room, shape: Float32Array, step: readonly [number, number, number], sign = 1,
): MatchedLight {
  const from = { x: rect.x - around.left * kx, y: rect.y - around.top * ky }, gridWidth = w + around.left + around.right, gridHeight = h + around.top + around.bottom;
  const left = Math.max(0, Math.floor(from.x)), top = Math.max(0, Math.floor(from.y));
  return {
    rect: { x: left, y: top, w: Math.min(bounds.width, Math.ceil(from.x + gridWidth * kx)) - left, h: Math.min(bounds.height, Math.ceil(from.y + gridHeight * ky)) - top },
    from, cell: { x: kx, y: ky }, gridWidth, gridHeight, sign,
    gain: step.map(s => shape.map(v => (v < 0.003 ? 0 : missing(v, s)))) as unknown as [Float32Array, Float32Array, Float32Array],
    step: [step[0] * sign, step[1] * sign, step[2] * sign],
  };
}

/** Known values spread smoothly over the cells that have none, from coarse to fine. */
export function spreadKnown(values: readonly Float32Array[], known: Float32Array, w: number, h: number): Float32Array[] {
  interface Level { w: number; h: number; weight: Float32Array; sums: Float32Array[] }
  const levels: Level[] = [{ w, h, weight: known, sums: values.map(v => v.map((x, i) => x * known[i]!)) }];
  while (Math.min(levels.at(-1)!.w, levels.at(-1)!.h) > 3) {
    const last = levels.at(-1)!, nw = Math.ceil(last.w / 2), nh = Math.ceil(last.h / 2);
    const half = (from: Float32Array) => {
      const to = new Float32Array(nw * nh);
      for (let y = 0; y < last.h; y++) for (let x = 0; x < last.w; x++) to[(y >> 1) * nw + (x >> 1)] += from[y * last.w + x]! / 4;
      return to;
    };
    levels.push({ w: nw, h: nh, weight: half(last.weight), sums: last.sums.map(half) });
  }
  let coarse: Float32Array[] | null = null, cw = 0, ch = 0;
  for (const level of levels.reverse()) {
    const total = level.weight.reduce((a, b) => a + b, 0) || 1;
    const next = level.sums.map((sum, c) => {
      const mean = sum.reduce((a, b) => a + b, 0) / total, out = new Float32Array(level.w * level.h);
      for (let y = 0; y < level.h; y++) for (let x = 0; x < level.w; x++) {
        const i = y * level.w + x, k = Math.min(1, level.weight[i]!);
        let below = mean;
        if (coarse) {
          const fx = Math.min(cw - 1, Math.max(0, (x + 0.5) / 2 - 0.5)), fy = Math.min(ch - 1, Math.max(0, (y + 0.5) / 2 - 0.5)), x0 = fx | 0, y0 = fy | 0, x1 = Math.min(cw - 1, x0 + 1), y1 = Math.min(ch - 1, y0 + 1), g = coarse[c]!;
          below = (g[y0 * cw + x0]! * (1 - fx + x0) + g[y0 * cw + x1]! * (fx - x0)) * (1 - fy + y0) + (g[y1 * cw + x0]! * (1 - fx + x0) + g[y1 * cw + x1]! * (fx - x0)) * (fy - y0);
        }
        out[i] = k > 0 ? sum[i]! / level.weight[i]! * k + below * (1 - k) : below;
      }
      return boxBlur(out, level.w, level.h, 1, 1);
    });
    coarse = next; cw = level.w; ch = level.h;
  }
  return coarse!;
}

/** Null when the strokes do not lie on anything darker (or, with `bright`, lighter) than the same stuff beside them. */
export function matchLight(photo: HandPhoto, strokes: readonly RoughStroke[], options: MatchLightOptions = {}): MatchedLight | null {
  const all = strokes.flatMap(s => s.points.map(p => ({ ...p, r: s.width / 2 }))), sign = options.bright ? -1 : 1;
  if (all.length === 0) return null;
  const widest = Math.max(...all.map(p => p.r)), span = (axis: 'x' | 'y') => Math.max(...all.map(p => p[axis])) - Math.min(...all.map(p => p[axis]));
  const touchesBorder = all.some(p => p.x - p.r <= 2 || p.y - p.r <= 2 || p.x + p.r >= photo.width - 2 || p.y + p.r >= photo.height - 2);
  const margin = Math.max(touchesBorder ? 96 : 24, widest * (touchesBorder ? 2.5 : 0.9), Math.max(span('x'), span('y')) * (touchesBorder ? 0.25 : BESIDE));
  const x0 = Math.max(0, Math.floor(Math.min(...all.map(p => p.x - p.r)) - margin)), y0 = Math.max(0, Math.floor(Math.min(...all.map(p => p.y - p.r)) - margin));
  const x1 = Math.min(photo.width, Math.ceil(Math.max(...all.map(p => p.x + p.r)) + margin)), y1 = Math.min(photo.height, Math.ceil(Math.max(...all.map(p => p.y + p.r)) + margin));
  const rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  if (rect.w < 8 || rect.h < 8) return null;
  const cell = Math.max(1, Math.max(rect.w, rect.h) / (options.grid ?? 384)), w = Math.max(4, Math.round(rect.w / cell)), h = Math.max(4, Math.round(rect.h / cell)), size = w * h;
  const kx = rect.w / w, ky = rect.h / h;
  const { logs } = logGrid(photo, rect, w, h, sign, true);

  // The strokes on the grid: 1 in their middle, soft towards the rim.
  const cover = new Float32Array(size);
  for (const { points, width, area } of strokes) {
    const r = Math.max(1, width / 2);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const cx = rect.x + (x + 0.5) * kx, cy = rect.y + (y + 0.5) * ky;
      let near = Infinity, inside = false;
      for (let k = 0; k < points.length; k++) {
        const a = points[k]!, b = points[k + 1] ?? (area ? points[0]! : a);
        if (area && (a.y <= cy) !== (b.y <= cy) && cx < a.x + (b.x - a.x) * (cy - a.y) / (b.y - a.y)) inside = !inside;
        const dx = b.x - a.x, dy = b.y - a.y, long = dx * dx + dy * dy, t = long > 0 ? Math.min(1, Math.max(0, ((cx - a.x) * dx + (cy - a.y) * dy) / long)) : 0;
        near = Math.min(near, Math.hypot(cx - a.x - dx * t, cy - a.y - dy * t));
      }
      const v = area ? Math.min(1, Math.max(0, 0.5 + (inside ? near : -near) / (2 * r))) : Math.min(1, Math.max(0, (r - near) / (r * 0.5)));
      if (v > cover[y * w + x]!) cover[y * w + x] = v;
    }
  }
  const mask = Uint8Array.from(cover, v => (v >= 0.5 ? 1 : 0)); let deep = 0;
  for (let thin: Uint8Array = mask; deep < 60 && thin.some(v => v); deep++) thin = grow(thin, w, h, 1, true);
  // Twice: far and wide on a coarse grid, then close by on the fine one.
  const cw = Math.ceil(w / 2), ch = Math.ceil(h / 2), half = (from: ArrayLike<number>) => { const to = new Float32Array(cw * ch), n = new Float32Array(cw * ch); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y >> 1) * cw + (x >> 1); to[i]! += from[y * w + x]!; n[i]! += 1; } return to.map((v, i) => v / n[i]!); };
  const beyond = (px: number, one: number) => Math.min(FARTHEST_OUT, Math.ceil(px / one / 2)), out = { left: beyond(rect.x, kx), top: beyond(rect.y, ky), right: beyond(photo.width - x1, kx), bottom: beyond(photo.height - y1, ky) };
  const wide = shadowRim({ w: cw, h: ch, planes: logs.map(half) }, Uint8Array.from(half(mask), v => (v >= 0.5 ? 1 : 0)), Math.max(2, Math.min(Math.round(deep * 0.35), FARTHEST)), out);
  if (!wide) return null;
  // What the coarse grid said, between its cells; a sharp rim is looked at once more on the fine grid.
  const { room } = wide, wideW = cw + room.left + room.right, wideH = ch + room.top + room.bottom, twice = { left: room.left * 2, top: room.top * 2, right: room.right * 2, bottom: room.bottom * 2 };
  const between = (cx: number, cy: number) => {
    const x = Math.max(0, (cx + 0.5) / 2 - 0.5 + room.left), y = Math.max(0, (cy + 0.5) / 2 - 0.5 + room.top), x0 = Math.min(wideW - 1, x | 0), y0 = Math.min(wideH - 1, y | 0), x1 = Math.min(wideW - 1, x0 + 1), y1 = Math.min(wideH - 1, y0 + 1), tx = x - x0, ty = y - y0, g = wide.shape;
    return (g[y0 * wideW + x0]! * (1 - tx) + g[y0 * wideW + x1]! * tx) * (1 - ty) + (g[y1 * wideW + x0]! * (1 - tx) + g[y1 * wideW + x1]! * tx) * ty;
  };
  const drawn = (around: Room) => { const across = w + around.left + around.right; return Float32Array.from({ length: across * (h + around.top + around.bottom) }, (_, i) => between(i % across - around.left, (i / across | 0) - around.top)); };
  const close = wide.soft > 5 ? null : shadowRim({ w, h, planes: logs }, Uint8Array.from(drawn({ left: 0, top: 0, right: 0, bottom: 0 }), v => (v >= 0.5 ? 1 : 0)), Math.max(2, Math.min(6, Math.round(deep * 0.35))), twice, wide.told);
  return lightFromRim(photo, rect, w, h, kx, ky, close?.room ?? twice, close?.shape ?? drawn(twice), wide.step, sign);
}

/** Gives the light back, in place, on straight-alpha sRGB bytes. `amount` 1 is all of it. */
export function applyLight(photo: { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }, light: MatchedLight, amount = 1): void {
  const { rect, from, cell, gridWidth: w, gridHeight: h, gain, sign } = light, times = Float32Array.from({ length: 4097 }, (_, v) => 2 ** ((v - 2048) / 512));
  for (let y = 0; y < rect.h; y++) {
    const fy = Math.min(h - 1, Math.max(0, (y + rect.y + 0.5 - from.y) / cell.y - 0.5)), y0 = fy | 0, y1 = Math.min(h - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < rect.w; x++) {
      const fx = Math.min(w - 1, Math.max(0, (x + rect.x + 0.5 - from.x) / cell.x - 0.5)), x0 = fx | 0, x1 = Math.min(w - 1, x0 + 1), tx = fx - x0, p = ((y + rect.y) * photo.width + x + rect.x) * 4;
      if (photo.data[p + 3]! === 0) continue;
      for (let c = 0; c < 3; c++) {
        const plane = gain[c]!, a = (plane[y0 * w + x0]! * (1 - tx) + plane[y0 * w + x1]! * tx) * (1 - ty) + (plane[y1 * w + x0]! * (1 - tx) + plane[y1 * w + x1]! * tx) * ty;
        if (Math.abs(a) < 0.004) continue;
        photo.data[p + c] = toByte(LINEAR[photo.data[p + c]!]! * times[Math.min(4096, Math.max(0, Math.round(a * sign * amount * 512 + 2048)))]!);
      }
    }
  }
}
