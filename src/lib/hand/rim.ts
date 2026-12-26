import { LINEAR } from './patch';
import type { HandCover, HandRect } from './shape';
import { evenPoints, type HandPhoto, type HandPoint } from './snapPath';

type Rgb = readonly [number, number, number];

/**
 * Along its edge a thing shares its pixels with what lies behind it, and a photo file blurs color wider than light. This
 * compares the edge with the colors a few pixels further in and further out, finds where it really runs and how wide it is,
 * and so how much of each pixel is the thing. A new color then takes all of the old one with it and nothing of the
 * background: no fringe stays, nothing spills over. The edge is judged as one line, not pixel by pixel: a bright thread in
 * a dark weave is no piece of a white wall.
 */
export interface HandRim {
  readonly cover: HandCover;
  /** The bytes of a pixel the thing shares, once `change` has been made to the thing's own color (linear light), or, `beside` it, to the color of what lies behind it; null for all others. */
  readonly mix: (index: number, change: (own: Rgb) => Rgb, amount: number, beside?: boolean) => Rgb | null;
}

/** A side of the edge: its middle brightness, its middle color without the brightness, and how much both vary. */
interface Side { light: number; tone: [number, number, number]; lightVaries: number; toneVaries: number }

const clamp = (v: number, least = 0, most = 1): number => Math.min(most, Math.max(least, v));
const ramp = (v: number, from: number, to: number): number => clamp((v - from) / (to - from));
const encoded = (v: number): number => (v <= 0.0031308 ? Math.max(0, v) * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const lightOf = (r: number, g: number, b: number): number => r * 0.299 + g * 0.587 + b * 0.114;

/** `lines` are the outlines of the thing, all with the thing on the same side: around it, and around its holes the other way round. */
export function rimOf(photo: HandPhoto, lines: readonly (readonly HandPoint[])[], { rect, data }: HandCover, scale: number): HandRim {
  const band = 5 + Math.round(clamp(scale - 1, 0, 3) * 2), far = band * 3, rings = lines.map((line) => evenPoints(line, 1, true)), points = rings.flat(), n = points.length;
  const ringOf = rings.flatMap((ring, r) => ring.map(() => r)), starts = rings.map((_, r) => rings.slice(0, r).reduce((sum, ring) => sum + ring.length, 0));
  /** The point `k` steps further along the same outline. */
  const along = (s: number, k: number) => { const r = ringOf[s]!, many = rings[r]!.length, from = starts[r]!; return from + (((s - from + k) % many) + many) % many; };
  const x0 = Math.max(0, rect.x - far), y0 = Math.max(0, rect.y - far), w = Math.min(photo.width, rect.x + rect.w + far) - x0, h = Math.min(photo.height, rect.y + rect.h + far) - y0;
  const wide: HandRect = { x: x0, y: y0, w, h }, share = new Float32Array(w * h), near = new Int32Array(w * h).fill(-1), gap = new Float32Array(w * h).fill(Infinity);
  for (let y = 0; y < rect.h; y += 1) share.set(data.subarray(y * rect.w, (y + 1) * rect.w), (y + rect.y - y0) * w + rect.x - x0);
  const byte = (i: number, c: number) => photo.data[((Math.floor(i / w) + y0) * photo.width + i % w + x0) * 4 + c]! / 255;
  const turn = points.reduce((sum, a, i) => { const b = points[along(i, 1)]!; return sum + a.x * b.y - b.x * a.y; }, 0) > 0 ? 1 : -1;
  const out = points.map((_, i) => { const a = points[along(i, -2)]!, b = points[along(i, 2)]!, long = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { x: (b.y - a.y) / long * turn, y: (a.x - b.x) / long * turn }; });
  for (let s = 0; s < n; s += 1) {
    const px = points[s]!.x - x0, py = points[s]!.y - y0;
    for (let y = Math.max(0, Math.floor(py - band)); y <= Math.min(h - 1, py + band); y += 1) for (let x = Math.max(0, Math.floor(px - band)); x <= Math.min(w - 1, px + band); x += 1) {
      const d = (x + 0.5 - px) ** 2 + (y + 0.5 - py) ** 2, i = y * w + x;
      if (d < gap[i]! && d <= band * band) { gap[i] = d; near[i] = s; }
    }
  }
  const beside = (s: number, sign: 1 | -1): Side | null => {
    const sums = [0, 0, 0, 0, 0, 0], { x, y } = points[s]!, o = out[s]!;
    let count = 0;
    for (let a = band + 1; a <= far; a += Math.max(1, band / 4)) for (let b = -band; b <= band; b += band / 2) {
      const px = Math.floor(x + o.x * a * sign - o.y * b - x0), py = Math.floor(y + o.y * a * sign + o.x * b - y0), i = py * w + px;
      if (px < 0 || py < 0 || px >= w || py >= h || near[i]! >= 0 || (sign < 0 ? share[i]! < 0.99 : share[i]! > 0.01) || photo.data[((py + y0) * photo.width + px + x0) * 4 + 3]! < 255) continue;
      const c = [byte(i, 0), byte(i, 1), byte(i, 2)], light = lightOf(c[0]!, c[1]!, c[2]!);
      count += 1; sums[0]! += light; sums[4]! += light * light;
      for (let k = 0; k < 3; k += 1) { const tone = c[k]! - light; sums[k + 1]! += tone; sums[5]! += tone * tone; }
    }
    if (count < 6) return null;
    const light = sums[0]! / count, tone: Side['tone'] = [sums[1]! / count, sums[2]! / count, sums[3]! / count];
    return { light, tone, lightVaries: Math.sqrt(Math.max(0, sums[4]! / count - light * light)), toneVaries: Math.sqrt(Math.max(0, sums[5]! / count - tone.reduce((sum, v) => sum + v * v, 0))) };
  };
  const inner = points.map((_, s) => beside(s, -1)), outer = points.map((_, s) => beside(s, 1));
  // How far the sides differ, against how much each varies by itself: that is how far light and color can be trusted there.
  const trust = points.map((_, s) => {
    const a = inner[s], b = outer[s];
    if (!a || !b) return [0, 0] as const;
    const tone = Math.hypot(...a.tone.map((v, c) => v - b.tone[c]!)), light = Math.abs(a.light - b.light);
    return [ramp(light / (a.lightVaries + b.lightVaries + 0.015), 1, 2.6), ramp(tone / (a.toneVaries + b.toneVaries + 0.015), 1, 2.6)] as const;
  });
  /** Where a pixel lies between the two sides, 0 behind and 1 the thing, by light and by color. */
  const between = (i: number, s: number): readonly [number, number] => {
    const a = inner[s]!, b = outer[s]!, r = byte(i, 0), g = byte(i, 1), l = byte(i, 2), light = lightOf(r, g, l), way = a.tone.map((v, c) => v - b.tone[c]!), long = way.reduce((sum, v) => sum + v * v, 0);
    return [clamp((light - b.light) / ((a.light - b.light) || 1), -0.6, 1.6), clamp([r - light, g - light, l - light].reduce((sum, v, c) => sum + (v - b.tone[c]!) * way[c]!, 0) / (long || 1), -0.6, 1.6)];
  };
  const pixels: number[] = [];
  for (let i = 0; i < near.length; i += 1) if (near[i]! >= 0) pixels.push(i);
  const across = (i: number) => { const s = near[i]!, p = points[s]!, o = out[s]!; return (i % w + x0 + 0.5 - p.x) * o.x + (Math.floor(i / w) + y0 + 0.5 - p.y) * o.y; };
  // How far the real edge lies outside the outline, first for each point by itself, then evened out along it.
  const lean = new Float64Array(n), weight = new Float64Array(n), held = new Float64Array(n);
  for (const i of pixels) {
    const s = near[i]!, [light, tone] = trust[s]!;
    held[s]! += 1;
    if (!(light + tone > 0)) continue;
    const [byLight, byTone] = between(i, s), drawn = clamp(0.5 - across(i));
    lean[s]! += ((byLight - drawn) * light + (byTone - drawn) * tone) / (light + tone);
  }
  for (let s = 0; s < n; s += 1) { weight[s] = held[s]! > 0 ? Math.max(...trust[s]!) : 0; lean[s] = held[s]! > 0 ? lean[s]! / held[s]! * 2 * band : 0; }
  const reach = band + 1, sure = new Float64Array(n), moved = Float64Array.from({ length: n }, (_, s) => {
    let sum = 0, all = 0, share = 0;
    for (let k = -reach; k <= reach; k += 1) { const j = along(s, k), m = (reach + 1 - Math.abs(k)); sum += lean[j]! * weight[j]! * m; all += weight[j]! * m; share += m; }
    sure[s] = ramp(all / share, 0.15, 0.5);
    return all > 0 ? clamp(sum / all, 2 - band, band - 2) : 0;
  });
  // How light and color really change across this edge, over its whole length.
  const slots = band * 4 + 1, slotOf = (d: number) => clamp((d + band) * 2, 0, slots - 1);
  const profile = (which: 0 | 1): Float64Array | null => {
    const sum = new Float64Array(slots), all = new Float64Array(slots);
    for (const i of pixels) { const s = near[i]!, t = trust[s]![which] * sure[s]!; if (t > 0) { const k = Math.round(slotOf(across(i) - moved[s]!)); sum[k]! += between(i, s)[which] * t; all[k]! += t; } }
    const middle = (from: number, to: number) => { let a = 0, b = 0; for (let k = from; k < to; k += 1) { a += sum[k]!; b += all[k]!; } return b > 12 ? a / b : null; }, top = middle(2, band), floor = middle(slots - band, slots - 2);
    if (top === null || floor === null || top - floor < 0.5) return null;
    const steps = Float64Array.from(sum, (v, k) => (all[k]! > 0 ? clamp((v / all[k]! - floor) / (top - floor)) : k < slots / 2 ? 1 : 0));
    for (let k = slots - 2; k >= 0; k -= 1) steps[k] = Math.max(steps[k]!, steps[k + 1]!);
    return steps;
  };
  const light = profile(0), tone = profile(1), step = Float64Array.from({ length: slots }, (_, k) => clamp(0.5 - (k / 2 - band)));
  const read = (steps: Float64Array, d: number) => { const at = slotOf(d), k = Math.floor(at); return steps[k]! + ((steps[k + 1] ?? steps[k]!) - steps[k]!) * (at - k); };
  const parts = new Map<number, readonly [number, number]>();
  for (const i of pixels) {
    // Towards the end of the band the cover goes over into what was drawn, so that no faint line stays where the band ends.
    const s = near[i]!, off = across(i), t = sure[s]! * ramp(band - Math.abs(off), 0, 2), drawn = share[i]!;
    if (!(t > 0) || !inner[s] || !outer[s]) continue;
    const d = off - moved[s]!, a = drawn + (read(light ?? tone ?? step, d) - drawn) * t, b = drawn + (read(tone ?? light ?? step, d) - drawn) * t;
    share[i] = Math.max(a, b);
    if (Math.max(a, b) > 0.004 && Math.min(a, b) < 0.996) parts.set(i, [a, b]);
  }
  return {
    cover: { rect: wide, data: share },
    mix: (i, change, amount, beside = false) => {
      const shares = parts.get(i);
      if (!shares) return null;
      const s = near[i]!, [a, b] = beside ? [outer[s]!, inner[s]!] : [inner[s]!, outer[s]!], part = beside ? shares.map((v) => 1 - v) as [number, number] : shares, now = [byte(i, 0), byte(i, 1), byte(i, 2)], light = lightOf(now[0]!, now[1]!, now[2]!);
      // The thing's own light and color there: what is left once the background's part is taken out, the steadier the smaller the part.
      const own = (here: number, thing: number, behind: number, share: number) => thing + (behind + (here - behind) / Math.max(0.3, share) - thing) * share;
      const ownLight = clamp(own(light, a.light, b.light, part[0])), ownTone = now.map((v, c) => own(v - light, a.tone[c]!, b.tone[c]!, part[1]));
      const from = ownTone.map((v) => clamp(v + ownLight)), became = change(from.map((v) => LINEAR[Math.round(v * 255)]!) as unknown as Rgb).map(encoded);
      const wasLight = lightOf(from[0]!, from[1]!, from[2]!), isLight = lightOf(became[0]!, became[1]!, became[2]!);
      return now.map((v, c) => Math.round(clamp(v + amount * (part[0] * (isLight - wasLight) + part[1] * (became[c]! - isLight - from[c]! + wasLight))) * 255)) as unknown as Rgb;
    },
  };
}
