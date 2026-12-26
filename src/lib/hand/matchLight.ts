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
  /** Places that already look right. Without them the commonest stuff around the strokes counts. */
  readonly like?: readonly HandPoint[];
  /** The place is lighter than it should be, a glare or a burnt patch, and loses light. */
  readonly bright?: boolean;
  /** Long side of the grid the shape is worked out on. */
  readonly grid?: number;
}

export interface MatchedLight {
  /** Where the grid lies in the photo. */
  readonly rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
  readonly gridWidth: number;
  readonly gridHeight: number;
  /** 0 to about 1: how much of the step each grid cell needs. */
  readonly shape: Float32Array;
  /** Stops to add to linear red, green and blue where the shape is 1. */
  readonly step: readonly [number, number, number];
  /** Stops between the strokes and their surroundings before and after, for a report. */
  readonly before: number;
  readonly after: number;
}

const LINEAR = Float32Array.from({ length: 256 }, (_, v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
const LUMA = [0.2126, 0.7152, 0.0722] as const;

/** Mean over a square, any radius at the same cost. */
function boxBlur(source: Float32Array, w: number, h: number, radius: number, rounds = 3): Float32Array {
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
function grow(mask: Uint8Array, w: number, h: number, radius: number, inside = false): Uint8Array {
  const spread = boxBlur(Float32Array.from(mask, v => (v ? 1 : 0)), w, h, radius, 1), least = 0.5 / (2 * radius + 1) ** 2;
  return Uint8Array.from(spread, v => ((inside ? v > 1 - least : v > least) ? 1 : 0));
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

/** Flat inside, flat outside and a clean edge between: weighted total variation. */
export function flatten(raw: Float32Array, weight: Float32Array, w: number, h: number, strength: number, rounds: number): Float32Array {
  const u = raw.slice(), ahead = raw.slice(), px = new Float32Array(raw.length), py = new Float32Array(raw.length), t = 0.35;
  for (let r = 0; r < rounds; r++) {
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
      const a = px[i]! + t * (x + 1 < w ? ahead[i + 1]! - ahead[i]! : 0), b = py[i]! + t * (y + 1 < h ? ahead[i + w]! - ahead[i]! : 0), n = Math.max(1, Math.sqrt(a * a + b * b) / strength);
      px[i] = a / n; py[i] = b / n;
    }
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
      const spread = px[i]! - (x > 0 ? px[i - 1]! : 0) + py[i]! - (y > 0 ? py[i - w]! : 0), pull = t * weight[i]!, next = (u[i]! + t * spread + pull * raw[i]!) / (1 + pull);
      ahead[i] = 2 * next - u[i]!; u[i] = next;
    }
  }
  return u;
}

const middleOf = (list: number[]): number => { if (list.length === 0) return 0; const s = Float64Array.from(list).sort(); return s[s.length >> 1]!; };

/** Null when the strokes do not lie on anything darker (or, with `bright`, lighter) than the same stuff beside them. */
export function matchLight(photo: HandPhoto, strokes: readonly RoughStroke[], options: MatchLightOptions = {}): MatchedLight | null {
  const all = strokes.flatMap(s => s.points.map(p => ({ ...p, r: s.width / 2 }))), sign = options.bright ? -1 : 1;
  if (all.length === 0) return null;
  const widest = Math.max(...all.map(p => p.r)), margin = Math.max(24, widest * 0.9);
  const x0 = Math.max(0, Math.floor(Math.min(...all.map(p => p.x - p.r)) - margin)), y0 = Math.max(0, Math.floor(Math.min(...all.map(p => p.y - p.r)) - margin));
  const x1 = Math.min(photo.width, Math.ceil(Math.max(...all.map(p => p.x + p.r)) + margin)), y1 = Math.min(photo.height, Math.ceil(Math.max(...all.map(p => p.y + p.r)) + margin));
  const rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  if (rect.w < 8 || rect.h < 8) return null;
  const cell = Math.max(1, Math.max(rect.w, rect.h) / (options.grid ?? 384)), w = Math.max(4, Math.round(rect.w / cell)), h = Math.max(4, Math.round(rect.h / cell)), size = w * h;
  const kx = rect.w / w, ky = rect.h / h;

  // Mean linear color of every grid cell: the grain of cloth or skin averages out.
  const light = [new Float32Array(size), new Float32Array(size), new Float32Array(size)];
  const cells = new Float32Array(size), each = Math.max(1, Math.floor(cell / 4));
  for (let y = 0; y < rect.h; y += each) for (let x = 0; x < rect.w; x += each) {
    const g = Math.min(h - 1, (y / ky) | 0) * w + Math.min(w - 1, (x / kx) | 0), p = ((y + rect.y) * photo.width + x + rect.x) * 4;
    for (let c = 0; c < 3; c++) light[c]![g] += LINEAR[photo.data[p + c]!]!;
    cells[g] += 1;
  }
  const soft = light.map(plane => boxBlur(plane.map((v, i) => v / Math.max(1, cells[i]!)), w, h, 1, 2));
  const logs = soft.map(plane => plane.map(v => sign * Math.log2(Math.max(0.002, v))));
  const luma = new Float32Array(size), tint = [new Float32Array(size), new Float32Array(size), new Float32Array(size)];
  for (let i = 0; i < size; i++) {
    const sum = soft[0]![i]! + soft[1]![i]! + soft[2]![i]! + 1e-4;
    luma[i] = sign * Math.log2(Math.max(0.002, soft[0]![i]! * LUMA[0] + soft[1]![i]! * LUMA[1] + soft[2]![i]! * LUMA[2]));
    for (let c = 0; c < 3; c++) tint[c]![i] = Math.sqrt(soft[c]![i]! / sum);
  }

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
  const touched = Uint8Array.from(cover, v => (v > 0.02 ? 1 : 0)), zone = grow(touched, w, h, Math.max(4, Math.round(margin * 0.7 / cell)));

  // Which stuff is meant: its own color, whatever the light on it.
  const spots = (options.like ?? []).map(p => ({ x: Math.round((p.x - rect.x) / kx), y: Math.round((p.y - rect.y) / ky) })).filter(p => p.x >= 0 && p.y >= 0 && p.x < w && p.y < h);
  const sample: number[] = [];
  if (spots.length > 0) for (const s of spots) for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) { const x = s.x + dx, y = s.y + dy; if (x >= 0 && y >= 0 && x < w && y < h) sample.push(y * w + x); }
  else for (let i = 0; i < size; i++) if (zone[i] && !touched[i]) sample.push(i);
  if (sample.length < 12) return null;
  const own = tint.map(plane => middleOf(sample.map(i => plane[i]!))), top = middleOf(sample.map(i => luma[i]!)), stuff = new Float32Array(size), same = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    const d = ((tint[0]![i]! - own[0]!) ** 2 + (tint[1]![i]! - own[1]!) ** 2 + (tint[2]![i]! - own[2]!) ** 2) / 0.0025;
    stuff[i] = Math.exp(-d); same[i] = stuff[i]! > 0.4 && zone[i] ? 1 : 0;
  }

  const open = (mask: Uint8Array) => grow(grow(mask, w, h, 2, true), w, h, 2);
  const nearDark = Math.max(2, Math.round(9 / cell));
  let lit = same.map((v, i) => (v && Math.abs(luma[i]! - top) < 0.6 ? 1 : 0)), beside: Float32Array[] = logs, step: [number, number, number] = [0, 0, 0], tall = 0;
  for (let turn = 0; turn < 5; turn++) {
    beside = spreadKnown(logs, Float32Array.from(lit, (v, i) => (v && cover[i]! < 0.97 ? 1 : 0)), w, h);
    const gap = (i: number) => (beside[0]![i]! - logs[0]![i]!) * LUMA[0] + (beside[1]![i]! - logs[1]![i]!) * LUMA[1] + (beside[2]![i]! - logs[2]![i]!) * LUMA[2];
    // The commonest depth under the strokes, not the deepest: an eyelash or a seam must not set the measure.
    const counts = new Float64Array(52), inside: number[] = [];
    for (let i = 0; i < size; i++) if (cover[i]! > 0.35 && same[i]) { const g = gap(i); if (g > 0.12 && g < 1.7) { inside.push(i); counts[Math.min(51, Math.floor((g - 0.1) / 1.6 * 52))] += g + 0.25; } }
    if (inside.length < 24) return null;
    let most = 0, depth = 0;
    for (let b = 0; b < 52; b++) { let sum = 0; for (let k = Math.max(0, b - 3); k <= Math.min(51, b + 3); k++) sum += counts[k]!; if (sum > most) { most = sum; depth = 0.1 + (b + 0.5) * 1.6 / 52; } }
    const core = inside.filter(i => Math.abs(gap(i) - depth) < 0.22 * depth + 0.06);
    step = [0, 1, 2].map(c => middleOf(core.map(i => beside[c]![i]! - logs[c]![i]!))) as [number, number, number];
    tall = step[0] * LUMA[0] + step[1] * LUMA[1] + step[2] * LUMA[2];
    if (!(tall > 0.08)) return null;
    const dark = open(same.map((v, i) => { const a = gap(i) / tall; return v && a > 0.2 && a < 1.6 ? 1 : 0; })), away = grow(dark, w, h, nearDark);
    const next = same.map((v, i) => { const a = gap(i) / tall; return v && a < 0.3 && a > -0.6 && !away[i] ? 1 : 0; });
    if (next.reduce((a, b) => a + b, 0) < 60) break;
    lit = next;
  }

  const scale = step.reduce((sum, s, c) => sum + s * s * LUMA[c]!, 0), raw = new Float32Array(size), sure = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    let along = 0;
    for (let c = 0; c < 3; c++) along += (beside[c]![i]! - logs[c]![i]!) * step[c]! * LUMA[c]!;
    raw[i] = Math.min(1.25, Math.max(-0.15, along / scale)); sure[i] = (zone[i] ? stuff[i]! : 0) * 0.9 + 0.02;
  }
  // Flattening takes a little height off every step; a second pass on what it took gives that back.
  const strength = 0.1, first = flatten(raw, sure, w, h, strength, 150), again = flatten(raw.map((v, i) => v + (sure[i]! > 0.3 ? v - first[i]! : 0)), sure, w, h, strength, 150);
  let shape = boxBlur(again, w, h, 1, 1).map(v => (v < 0.02 ? 0 : Math.min(1.1, v)));

  // Only the shadow the strokes touch, and other things only where a stroke lies on them.
  const keep = new Uint8Array(size), queue: number[] = [];
  for (let i = 0; i < size; i++) if (cover[i]! > 0.3 && shape[i]! > 0.12) { keep[i] = 1; queue.push(i); }
  while (queue.length > 0) {
    const i = queue.pop()!, x = i % w;
    for (const j of [x > 0 ? i - 1 : -1, x + 1 < w ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < size && !keep[j] && zone[j] && shape[j]! > 0.12) { keep[j] = 1; queue.push(j); }
  }
  const allowed = boxBlur(Float32Array.from(grow(keep, w, h, Math.max(2, Math.round(6 / cell))), (v, i) => (v && zone[i] ? 1 : 0)), w, h, Math.max(1, Math.round(3 / cell)), 2);
  const mine = boxBlur(stuff.map(v => (v > 0.25 ? 1 : 0)), w, h, 1, 1);
  shape = shape.map((v, i) => v * allowed[i]! * Math.max(mine[i]!, Math.min(1, Math.max(0, cover[i]! * 1.6 - 0.3))));

  let before = 0, after = 0, count = 0;
  for (let i = 0; i < size; i++) if (cover[i]! > 0.5 && same[i]) { const g = (beside[1]![i]! - logs[1]![i]!); before += Math.abs(g); after += Math.abs(g - shape[i]! * step[1]); count++; }
  return { rect, gridWidth: w, gridHeight: h, shape, step: [step[0] * sign, step[1] * sign, step[2] * sign], before: before / Math.max(1, count), after: after / Math.max(1, count) };
}

/** Gives the light back, in place, on straight-alpha sRGB bytes. `amount` 1 is all of it. */
export function applyLight(photo: { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }, light: MatchedLight, amount = 1): void {
  const { rect, gridWidth: w, gridHeight: h, shape, step } = light, kx = w / rect.w, ky = h / rect.h;
  const tables = step.map(s => Float32Array.from({ length: 257 }, (_, a) => 2 ** (s * amount * a / 256 * 1.1)));
  const encode = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255;
  for (let y = 0; y < rect.h; y++) {
    const fy = Math.min(h - 1, Math.max(0, (y + 0.5) * ky - 0.5)), y0 = fy | 0, y1 = Math.min(h - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < rect.w; x++) {
      const fx = Math.min(w - 1, Math.max(0, (x + 0.5) * kx - 0.5)), x0 = fx | 0, x1 = Math.min(w - 1, x0 + 1), tx = fx - x0;
      const a = (shape[y0 * w + x0]! * (1 - tx) + shape[y0 * w + x1]! * tx) * (1 - ty) + (shape[y1 * w + x0]! * (1 - tx) + shape[y1 * w + x1]! * tx) * ty;
      if (a < 0.004) continue;
      const p = ((y + rect.y) * photo.width + x + rect.x) * 4, k = Math.min(256, Math.round(a / 1.1 * 256));
      for (let c = 0; c < 3; c++) photo.data[p + c] = Math.round(Math.min(255, encode(Math.min(1, LINEAR[photo.data[p + c]!]! * tables[c]![k]!))));
    }
  }
}
