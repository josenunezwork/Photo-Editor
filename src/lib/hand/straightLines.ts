import type { HandRect } from './shape';
import type { HandPhoto, HandPoint } from './snapPath';

/** A long straight line in the photo, from its first to its last visible point. */
export interface StraightLine { readonly a: HandPoint; readonly b: HandPoint }

/** The photo is looked at this small: a line is long, and grain is not a line. */
const LONG_SIDE = 360;
const TURNS = 120, MOST = 16;

/** Lightness of a part of the photo in `w` by `h` cells, a little calmed. */
function lightness(photo: HandPhoto, rect: HandRect, w: number, h: number): Float32Array {
  const raw = new Float32Array(w * h), src = photo.data, pw = photo.width, step = Math.max(1, Math.floor(Math.min(rect.w / w, rect.h / h) / 3));
  const calm = (from: Float32Array, d: number, inside: (i: number) => boolean) => from.map((v, i) => (inside(i) ? (from[i - d]! + 2 * v + from[i + d]!) / 4 : v));
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const x0 = rect.x + Math.floor(x * rect.w / w), x1 = Math.max(x0 + 1, rect.x + Math.floor((x + 1) * rect.w / w)), y0 = rect.y + Math.floor(y * rect.h / h), y1 = Math.max(y0 + 1, rect.y + Math.floor((y + 1) * rect.h / h));
    let sum = 0, cnt = 0;
    for (let v = y0; v < y1; v += step) for (let u = x0; u < x1; u += step) { const p = (v * pw + u) * 4; sum += src[p]! * 0.3 + src[p + 1]! * 0.6 + src[p + 2]! * 0.1; cnt += 1; }
    raw[y * w + x] = sum / cnt;
  }
  return calm(calm(raw, 1, (i) => i % w > 0 && i % w < w - 1), w, (i) => i >= w && i < w * (h - 1));
}

/**
 * The long straight lines in a part of the photo, the clearest first: door frames, shelves, table edges, the horizon.
 * A thing that stands in front of a line does not cut it in two.
 */
export function straightLines(photo: HandPhoto, rect: HandRect): StraightLine[] {
  const k = Math.max(1, Math.max(rect.w, rect.h) / LONG_SIDE), w = Math.floor(rect.w / k), h = Math.floor(rect.h / k);
  if (w < 24 || h < 24) return [];
  const light = lightness(photo, rect, w, h), gx = new Float32Array(w * h), gy = new Float32Array(w * h), steep = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) {
    const i = y * w + x;
    gx[i] = (light[i + 1]! - light[i - 1]!) / 2; gy[i] = (light[i + w]! - light[i - w]!) / 2; steep[i] = Math.hypot(gx[i]!, gy[i]!);
  }
  // Every place on the crest of an edge votes for the lines that could run through it in the edge's direction.
  const least = Math.max(1.6, 2.2 * (Float32Array.from(steep).sort()[steep.length >> 1] ?? 0)), points: { x: number; y: number; turn: number; free: boolean }[] = [];
  for (let y = 2; y < h - 2; y += 1) for (let x = 2; x < w - 2; x += 1) {
    const i = y * w + x, v = steep[i]!;
    if (v < least) continue;
    const across = Math.abs(gx[i]!) > Math.abs(gy[i]!), a = steep[i - (across ? 1 : w)]!, b = steep[i + (across ? 1 : w)]!;
    if (v < a || v <= b) continue;
    const off = Math.max(-0.5, Math.min(0.5, 0.5 * (a - b) / (a - 2 * v + b || -1)));
    points.push({ x: x + (across ? off : 0), y: y + (across ? 0 : off), turn: (Math.atan2(gy[i]!, gx[i]!) + Math.PI) % Math.PI, free: true });
  }
  const half = Math.ceil(Math.hypot(w, h)), wide = 2 * half + 1, votes = new Float32Array(TURNS * wide);
  const vote = (p: HandPoint & { readonly turn: number }, share: number) => {
    for (let d = -2; d <= 2; d += 1) {
      const t = (Math.round(p.turn / Math.PI * TURNS) + d + TURNS) % TURNS, angle = t * Math.PI / TURNS;
      votes[t * wide + half + Math.round(p.x * Math.cos(angle) + p.y * Math.sin(angle))]! += share * (3 - Math.abs(d));
    }
  };
  for (const p of points) vote(p, 1);
  const lines: StraightLine[] = [], shortest = Math.max(30, 0.22 * Math.min(w, h));
  for (let round = 0; round < MOST * 2 && lines.length < MOST; round += 1) {
    let top = 0;
    for (let i = 1; i < votes.length; i += 1) if (votes[i]! > votes[top]!) top = i;
    if (votes[top]! < shortest) break;
    let angle = Math.floor(top / wide) * Math.PI / TURNS, cx = Math.cos(angle) * (top % wide - half), cy = Math.sin(angle) * (top % wide - half), on: typeof points = [], rough = 0;
    for (const near of [2.5, 1.6, 1.3]) {
      const nx = Math.cos(angle), ny = Math.sin(angle), turned = (t: number) => { const d = Math.abs(t - ((angle % Math.PI) + Math.PI) % Math.PI); return Math.min(d, Math.PI - d); };
      on = points.filter((p) => p.free && Math.abs((p.x - cx) * nx + (p.y - cy) * ny) < near && turned(p.turn) < 0.25);
      if (on.length < 3) break;
      cx = on.reduce((s, p) => s + p.x, 0) / on.length; cy = on.reduce((s, p) => s + p.y, 0) / on.length;
      let xx = 0, xy = 0, yy = 0;
      for (const p of on) { xx += (p.x - cx) ** 2; xy += (p.x - cx) * (p.y - cy); yy += (p.y - cy) ** 2; }
      angle = 0.5 * Math.atan2(2 * xy, xx - yy) + Math.PI / 2;
      rough = Math.sqrt(Math.max(0, (xx + yy - Math.hypot(xx - yy, 2 * xy)) / 2 / on.length));
    }
    if (!on.length) { votes[top] = 0; continue; }
    for (const p of on) { p.free = false; vote(p, -1); }
    // A piece of a curve looks straight too, but it leaves the line on both sides by more than an edge's own unrest.
    const tx = -Math.sin(angle), ty = Math.cos(angle), places = on.map((p) => (p.x - cx) * tx + (p.y - cy) * ty).sort((a, b) => a - b);
    // It begins and ends where it is dense: a few grains further out happen to lie on it.
    const from = places.find((s, i) => places[i + 7]! - s < 14), to = places.filter((s, i) => s - places[i - 7]! < 14).at(-1);
    if (from === undefined || to === undefined || rough > 0.6) continue;
    const seen = new Set(places.filter((s) => s >= from && s <= to).map(Math.round)).size;
    if (seen < shortest || seen < 0.4 * (to - from)) continue;
    const place = (s: number): HandPoint => ({ x: rect.x + (cx + tx * s + 0.5) * rect.w / w, y: rect.y + (cy + ty * s + 0.5) * rect.h / h });
    lines.push({ a: place(from), b: place(to) });
  }
  return lines;
}
