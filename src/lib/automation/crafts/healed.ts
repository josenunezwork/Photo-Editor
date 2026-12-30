/**
 * Where a thing was taken out of a photo: does its place look like the ground around it? Reads what `askLook/signs.ts` cannot see: a
 * smooth fill in a rough ground, a wrong tone, a thin ring, a pale rest, the shadow left behind. The ground may be lit unevenly: all is
 * held against its slope. The limits are the measured ones of the old engine's removal check; L*, a*, b* are CIE Lab, light is 0 to 255 as stored.
 */
import { boxOf, cut, wider, within } from '@/lib/automation/askChain/picture';
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { away, made, planesOf, soft, type Plane, type Planes } from '@/lib/automation/imagine/plane';
import { linearRgbToLab, median, percentileSorted, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';

export type HealKind = 'ghost' | 'ink' | 'fringe' | 'seam' | 'flat' | 'smear' | 'ring' | 'shadow';
export interface HealSign { readonly kind: HealKind; readonly box: Box; /** What was measured, for the one who looks. */ readonly words: string }

/** Long side it is read at, and the ground needed around the place: the ring's second look ends 28 pixels out. */
const EDGE = 1400, REACH = 40, SAMPLES = 6000;
/** New here and not measured: a place that came no nearer to the ground than this was recolored or filled with a thing, not emptied. */
const NEARER = 0.75;
/** An outline turned from dark to light is drawn by the fill alone, so half the limit is enough for it. */
const GHOST = 0.28, TURNED = 0.14, OUTLINE_STEP = 12;
/** Ink: how far its color must stand off from the 95 % of the ground, and how far it may lie off the hue of the thing. */
const INK = 12, HUE = Math.tan(18 * Math.PI / 180);

const thin = <T>(list: readonly T[], most = SAMPLES): readonly T[] => { const step = Math.max(1, Math.floor(list.length / most)); return step === 1 ? list : list.filter((_, n) => n % step === 0); };
/** One sigma that a few strangers do not move. */
const spreadOf = (values: readonly number[]): number => { const mid = median(values); return 1.4826 * median(values.map((value) => Math.abs(value - mid))); };
const percent = (share: number): string => `${Math.round(share * 100).toString()} %`;

interface Lab { readonly l: Float32Array; readonly a: Float32Array; readonly b: Float32Array }
function labOf([red, green, blue]: Planes, at: readonly number[]): Lab {
  const count = red.of.length, out = { l: new Float32Array(count), a: new Float32Array(count), b: new Float32Array(count) }, linear = (of: Plane, p: number): number => SRGB8_TO_LINEAR[Math.round(of.of[p]!)]!;
  for (const p of at) { const { a, b, l } = linearRgbToLab(linear(red, p), linear(green, p), linear(blue, p)); out.l[p] = l; out.a[p] = a; out.b[p] = b; }
  return out;
}

interface Ground { readonly at: (p: number) => number; readonly spread: number }
/** An even slope through the ground, laid twice: the second time without what stands on it. */
function groundOf(of: Float32Array, ring: readonly number[], width: number): Ground | null {
  if (ring.length < 48) return null;
  const some = thin(ring), slope = (those: readonly number[]): Ground['at'] => {
    let mx = 0, my = 0, mv = 0, xx = 0, yy = 0, xy = 0, xv = 0, yv = 0;
    for (const p of those) { mx += p % width / those.length; my += Math.floor(p / width) / those.length; mv += of[p]! / those.length; }
    for (const p of those) { const x = p % width - mx, y = Math.floor(p / width) - my, v = of[p]! - mv; xx += x * x; yy += y * y; xy += x * y; xv += x * v; yv += y * v; }
    const all = xx * yy - xy * xy, across = all > 1e-6 ? (xv * yy - yv * xy) / all : 0, down = all > 1e-6 ? (yv * xx - xv * xy) / all : 0;
    return (p) => mv + across * (p % width - mx) + down * (Math.floor(p / width) - my);
  };
  const first = slope(some), off = some.map((p) => Math.abs(of[p]! - first(p))), limit = Math.max(1, 2.5 * 1.4826 * median(off)), kept = some.filter((_, n) => off[n]! <= limit), at = slope(kept);
  return { at, spread: spreadOf(kept.map((p) => of[p]! - at(p))) };
}

/** How rough it is: the middle of the 16-pixel blocks, so that one edge in the ground does not count as grain. */
function roughOf(fine: Float32Array, at: readonly number[], width: number): number | null {
  const blocks = new Map<number, number[]>();
  for (const p of at) { const key = Math.floor(Math.floor(p / width) / 16) * width + Math.floor(p % width / 16), block = blocks.get(key); if (block) block.push(fine[p]!); else blocks.set(key, [fine[p]!]); }
  const all = thin([...blocks.values()].filter(({ length }) => length >= 8), 300);
  return all.length ? median(all.map(spreadOf)) : at.length >= 8 ? spreadOf(thin(at).map((p) => fine[p]!)) : null;
}

/** So much of the thing's outline is still there; below 0 when it is turned round. Read in cells, because on a light and a dark ground its steps cancel out. Null when it had no clear outline of its own. */
function outlineLeft(core: Uint8Array, was: Planes, now: Planes, cell: number, leastPairs: number, leastCells: number): { readonly left: number; readonly at: readonly number[] } | null {
  const { height, width } = was[0], across = Math.ceil(width / cell), cells = new Map<number, { energy: number; agree: number; gone: number; contrast: number; pairs: number; way: number[]; at: number[] }>();
  const pair = (p: number, q: number): void => {
    if (core[p] === core[q]) return;
    const inner = core[p] ? p : q, outer = core[p] ? q : p, old = was.map(({ of }) => of[inner]! - of[outer]!), next = now.map(({ of }) => of[inner]! - of[outer]!);
    // An edge nobody touched can belong to the photo.
    if (Math.max(...old.map(Math.abs)) < OUTLINE_STEP || Math.max(...was.map(({ of }, c) => Math.abs(of[inner]! - now[c]!.of[inner]!))) < OUTLINE_STEP) return;
    const key = Math.floor(Math.floor(inner / width) / cell) * across + Math.floor(inner % width / cell), sum = cells.get(key) ?? { energy: 0, agree: 0, gone: 0, contrast: 0, pairs: 0, way: [0, 0, 0], at: [] };
    let energy = 0, agree = 0;
    old.forEach((by, c) => { energy += by * by; agree += by * next[c]!; sum.gone += (by - next[c]!) ** 2; sum.way[c]! += by; });
    sum.energy += energy; sum.agree += agree; sum.contrast += Math.sqrt(energy); sum.pairs += 1;
    if (Math.abs(agree) > energy * TURNED) sum.at.push(inner);
    cells.set(key, sum);
  };
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const p = y * width + x; if (x < width - 1) pair(p, p + 1); if (y < height - 1) pair(p, p + width); }
  // Lines of the ground that cross the outline step up here and down there; the edge of a thing steps one way, and the fill took some of it.
  const good = [...cells.values()].filter(({ agree, contrast, energy, gone, pairs, way }) => pairs >= leastPairs && Math.hypot(...way) >= contrast / 2 && energy - agree >= Math.sqrt(energy * gone) / 2);
  return good.length < leastCells ? null : { left: good.reduce((sum, { agree }) => sum + agree, 0) / good.reduce((sum, { energy }) => sum + energy, 0), at: good.flatMap(({ at }) => at) };
}

/** Along the line `offset` pixels outside of the edge: where a thin band is darker, or brighter, than what lies on both sides of it. A step or a slope is not. */
function bandsAt({ height, of, width }: Plane, side: Int16Array, offset: number, noise: number): { readonly seen: number; readonly dark: readonly number[]; readonly bright: readonly number[] } {
  const line: number[] = [], sum = new Float64Array(24), count = new Float64Array(24), dark: number[] = [], bright: number[] = [];
  side.forEach((by, p) => { if (by === offset + 1) line.push(p); });
  const mean = (from: number, to: number): number | null => { let all = 0, n = 0; for (let d = from + 11; d <= to + 11; d += 1) { all += sum[d]!; n += count[d]!; } return n >= 10 ? all / n : null; };
  let seen = 0;
  for (const p of thin(line, 4000)) {
    const x = p % width, y = (p - x) / width;
    sum.fill(0); count.fill(0);
    for (let v = Math.max(0, y - 8); v <= Math.min(height - 1, y + 8); v += 1) for (let u = Math.max(0, x - 8); u <= Math.min(width - 1, x + 8); u += 1) { const q = v * width + u, d = side[q]! - offset + 11; if (d >= 0 && d < 24) { sum[d]! += of[q]!; count[d]! += 1; } }
    const inner = mean(-11, -7), outer = mean(8, 12);
    let low = Infinity, high = -Infinity, few = Infinity;
    for (let d = -3; d <= 6; d += 1) {
      // The edge itself has no pixels: inside begins at -1, outside at 1.
      if (offset === 0 && d === 0) continue;
      const n = count[d + 11]!;
      few = Math.min(few, n);
      if (n) { low = Math.min(low, sum[d + 11]! / n); high = Math.max(high, sum[d + 11]! / n); }
    }
    if (inner === null || outer === null || few < 5) continue;
    seen += 1;
    const limit = Math.max(3, 5 * noise / Math.sqrt(few));
    if (Math.min(inner, outer) - low > limit) dark.push(p);
    if (high - Math.max(inner, outer) > limit) bright.push(p);
  }
  return { seen, dark, bright };
}

/** `gone`: not 0 where the photo was changed to take something out, in its size. Both pictures solid and of one size. Empty when the place looks right, when it was not emptied but recolored, or when too little ground is left to tell. */
export function healSigns(before: Pixels, after: Pixels, gone: Uint8Array): HealSign[] {
  const box = boxOf(gone, before.width, 1);
  if (!box || before.width !== after.width || before.height !== after.height) return [];
  const by = Math.max(1, Math.max(box.right - box.left, box.bottom - box.top) / (EDGE - 2 * REACH)), area = within(wider(box, Math.ceil(REACH * by)), before), wide = area.right - area.left, high = area.bottom - area.top;
  const width = Math.max(1, Math.round(wide / by)), height = Math.max(1, Math.round(high / by)), count = width * height, kx = wide / width, ky = high / height;
  const is = Uint8Array.from({ length: count }, (_, p) => { const x = p % width, y = (p - x) / width; return gone[(area.top + Math.floor((y + 0.5) * ky)) * before.width + area.left + Math.floor((x + 0.5) * kx)] ? 1 : 0; });
  const out = away((p) => is[p] === 1, width, height, REACH), deep = away((p) => is[p] === 0, width, height, REACH), inside: number[] = [], near: number[] = [];
  let radius = 0;
  for (let p = 0; p < count; p += 1) { if (is[p]) { inside.push(p); radius = Math.max(radius, deep[p]!); } if (out[p]! <= 25) near.push(p); }
  if (inside.length < 16 || inside.length === count) return [];

  const reach = Math.max(8, Math.min(24, Math.round(2 * radius + 6))), around = (from: number, to: number): number[] => near.filter((p) => out[p]! >= from && out[p]! <= to), far = around(Math.min(6, reach - 2), reach);
  const was = planesOf(cut(before, area), { width, height }), now = planesOf(cut(after, area), { width, height }), old = labOf(was, near), next = labOf(now, near), l = groundOf(old.l, far, width), a = groundOf(old.a, far, width), b = groundOf(old.b, far, width);
  if (!l || !a || !b) return [];
  const off = (of: Lab, p: number): number => Math.hypot(of.l[p]! - l.at(p), of.a[p]! - a.at(p), of.b[p]! - b.at(p)), some = thin(inside), offs = some.map((p) => off(old, p));
  if (some.reduce((sum, p) => sum + off(next, p), 0) > offs.reduce((sum, one) => sum + one, 0) * NEARER) return [];
  // The thing itself: a mask often reaches a little further than its edge.
  const half = percentileSorted(offs.sort((one, other) => one - other), 0.9) / 2, core = new Uint8Array(count), things = inside.filter((p) => off(old, p) >= half);
  for (const p of things) core[p] = 1;

  const found: HealSign[] = [], cell = Math.max(24, Math.round(Math.max(width, height) / 8)), across = Math.ceil(width / cell);
  /** The place is where most of it is: the middle of a ring shows nothing. */
  const tell = (kind: HealKind, at: readonly number[], words: string): void => {
    const many = new Uint32Array(across * Math.ceil(height / cell));
    for (const p of at) many[Math.floor(Math.floor(p / width) / cell) * across + Math.floor(p % width / cell)]! += 1;
    const most = many.reduce((best, n, k) => (n > many[best]! ? k : best), 0), x = most % across * cell, y = Math.floor(most / across) * cell;
    found.push({ kind, words, box: within({ left: area.left + x * kx, top: area.top + y * ky, right: Math.min(area.right, area.left + (x + cell) * kx), bottom: Math.min(area.bottom, area.top + (y + cell) * ky) }, before) });
  };

  const all = outlineLeft(core, was, now, Infinity, 32, 1), parts = all ? null : outlineLeft(core, was, now, 32, 16, 2), ghost = all ?? parts;
  if (ghost && ghost.left > GHOST && ghost.left <= 1) tell('ghost', ghost.at, `the outline of what went is still there, ${percent(ghost.left)} as strong as it was`);
  else if (all && all.left < -TURNED && all.left >= -1) tell('ghost', all.at, 'the outline of what went is still there, light where it was dark or dark where it was light');

  const inkOf = (of: Planes, p: number): readonly [number, number] => { const y = 0.2126 * of[0].of[p]! + 0.7152 * of[1].of[p]! + 0.0722 * of[2].of[p]!; return [0.635 * (of[0].of[p]! - y), 0.539 * (of[2].of[p]! - y)]; };
  const inkMean = (at: readonly number[]): readonly [number, number] => { let r = 0, d = 0; for (const p of at) { const ink = inkOf(was, p); r += ink[0] / at.length; d += ink[1] / at.length; } return [r, d]; };
  const bare = inkMean(far), ink = inkMean(things), strong = Math.hypot(ink[0] - bare[0], ink[1] - bare[1]);
  if (strong >= INK) {
    const u = (ink[0] - bare[0]) / strong, v = (ink[1] - bare[1]) / strong, along = (of: Planes, p: number): readonly [number, number] => { const [r, d] = inkOf(of, p), x = r - bare[0], y = d - bare[1]; return [x * u + y * v, Math.abs(y * u - x * v)]; };
    // Not the largest of the ground: a bit of the thing beyond the mask would hide the rest of it.
    const limit = Math.max(INK, percentileSorted(Float64Array.from(thin(far), (p) => along(was, p)[0]).sort(), 0.95) + INK), isInk = (of: Planes, p: number): boolean => { const [on, beside] = along(of, p); return on > limit && beside <= on * HUE; };
    const had = inside.filter((p) => isInk(was, p)), has = had.filter((p) => isInk(now, p) && was.some(({ of }, c) => Math.abs(of[p]! - now[c]!.of[p]!) >= 4));
    if (had.length >= 16 && has.length > Math.ceil(had.length * 0.05)) tell('ink', has, `a pale rest in the color of what went, on ${percent(has.length / had.length)} of its place`);
  }

  let ca = 0, cb = 0;
  for (const p of things) { ca += (old.a[p]! - a.at(p)) / things.length; cb += (old.b[p]! - b.at(p)) / things.length; }
  const hue = Math.hypot(ca, cb), tintLimit = Math.max(6, 3 * Math.max(a.spread, b.spread) + 3), isTinted = (p: number): boolean => { const da = next.a[p]! - a.at(p), db = next.b[p]! - b.at(p); return (hue >= 8 ? (da * ca + db * cb) / hue : Math.hypot(da, db)) > tintLimit; };
  const usual = far.filter(isTinted).length / far.length, rims = [around(1, 2), inside.filter((p) => deep[p]! <= 2)].map((rim) => { const at = rim.filter(isTinted); return { at, share: at.length / Math.max(1, rim.length) }; }).sort((one, other) => other.share - one.share), rim = rims[0]!;
  if (rim.at.length >= 12 && rim.share >= 0.3 && rim.share >= usual * 3) tell('fringe', rim.at, `a fringe of another color along ${percent(rim.share)} of the edge of the place`);

  /** 10 and 4 of L* are the 24 and 10 steps of 255 of the old check. */
  const isGround = (p: number): boolean => is[p] === 0 && Math.abs(old.l[p]! - l.at(p)) <= Math.max(10, 3 * l.spread + 4), isAround = (p: number): boolean => out[p]! >= 2 && out[p]! <= reach;
  // The slope just outside goes on inside: only what is more than that is a step, so light that falls off is none.
  const bend = (of: Float32Array, p: number, by1: number): number => of[p]! - 2 * of[p + by1]! + of[p + 2 * by1]!, step = { l: 0, signed: 0, ab: 0, n: 0 }, floor = { l: 0, ab: 0, n: 0 }, steps: number[] = [];
  for (const p of near) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    const x = p % width + 2 * dx, y = Math.floor(p / width) + 2 * dy, way = dy * width + dx;
    if (x < 0 || y < 0 || x >= width || y >= height) continue;
    if (is[p]) {
      if (!isGround(p + way) || !isGround(p + 2 * way)) continue;
      const light = bend(next.l, p, way), color = Math.hypot(bend(next.a, p, way), bend(next.b, p, way));
      step.l += Math.abs(light); step.signed += light; step.ab += color; step.n += 1;
      if (Math.abs(light) >= 2.5 || color >= 2.5) steps.push(p);
    } else if (dx + dy > 0 && isAround(p) && isAround(p + way) && isAround(p + 2 * way)) { floor.l += Math.abs(bend(old.l, p, way)); floor.ab += Math.hypot(bend(old.a, p, way), bend(old.b, p, way)); floor.n += 1; }
  }
  if (step.n >= 16 && floor.n >= 16) {
    const usualLight = floor.l / floor.n, whole = Math.abs(step.signed / step.n);
    if (step.l / step.n >= 1.8 * usualLight + 2.5 || step.ab / step.n >= 1.8 * floor.ab / floor.n + 3 || whole >= Math.max(3, 0.6 * usualLight)) tell('seam', steps, 'a step in light or color all along the edge of the place, more than the ground has');
  }

  const lights = [was, now].map(([red, green, blue]) => made(red, (p) => 0.2126 * red.of[p]! + 0.7152 * green.of[p]! + 0.0722 * blue.of[p]!)) as [Plane, Plane], [fineWas, fineNow] = lights.map((light) => { const mean = soft(light, 1); return light.of.map((value, p) => value - mean.of[p]!); }) as [Float32Array, Float32Array];
  const rough = roughOf(fineWas, around(3, reach), width), roughIn = roughOf(fineNow, inside.filter((p) => deep[p]! >= 2), width), isThin = radius <= 6 && inside.length / (2 * radius) >= 40;
  // A cable is seen as a smooth line much sooner than a patch.
  if (rough !== null && roughIn !== null && rough >= 3 && roughIn < rough * (isThin ? 0.55 : 0.4)) tell('flat', inside, `smooth, as if blurred: ${percent(roughIn / rough)} of the grain or texture of the ground around it`);

  const middle = inside.filter((p) => deep[p]! >= 3), beside = around(1, 4).filter(isGround), offIn = (at: readonly number[]): number => median(thin(at).map((p) => next.l[p]! - l.at(p)));
  if (middle.length >= 48 && beside.length >= 48) {
    // Less what the ground right beside it is off as well: a bent backdrop is no smear.
    const tone = offIn(middle) - offIn(beside);
    if (Math.abs(tone) >= Math.max(6, 1.2 * l.spread)) tell('smear', middle, `${tone < 0 ? 'darker' : 'brighter'} than the ground around it`);
  }

  // A mean over 3 by 3 pixels takes a ninth of the grain's power with it.
  const noise = (rough ?? 0) / Math.sqrt(8 / 9), side = Int16Array.from(is, (one, p) => (one ? Math.min(-1, -Math.round(deep[p]!)) : Math.max(1, Math.round(out[p]!)))), edge = bandsAt(lights[1], side, 0, noise);
  if (edge.seen >= 32) {
    // The same beside the edge tells how often the ground itself has such bands.
    const outer = bandsAt(lights[1], side, 16, noise), other = outer.seen >= 32 ? outer : bandsAt(lights[1], side, -16, noise);
    for (const tone of ['dark', 'bright'] as const) { const share = edge[tone].length / edge.seen; if (other.seen >= 32 && share >= 0.15 && share >= 2 * other[tone].length / other.seen + 0.05) { tell('ring', edge[tone], `a thin ${tone} line along ${percent(share)} of the edge of the place`); break; } }
  }

  const clear = around(12, 24), lit = groundOf(old.l, clear, width);
  if (lit) {
    const ra = thin(clear).map((p) => old.a[p]!), rb = thin(clear).map((p) => old.b[p]!), ma = median(ra), mb = median(rb), drop = Math.max(4, 2.5 * lit.spread), most = Math.max(6, 3 * Math.max(spreadOf(ra), spreadOf(rb)));
    // A shadow darkens and keeps the hue.
    const isShaded = (p: number): boolean => { const due = lit.at(p), light = next.l[p]!, share = light / due; return due > 0 && light <= due - drop && share >= 0.45 && share <= 0.95 && Math.hypot(next.a[p]! - share * ma, next.b[p]! - share * mb) <= most; };
    const band = around(1, 10), shaded = band.filter(isShaded), share = shaded.length / Math.max(1, band.length);
    if (shaded.length >= 24 && share >= 0.12 && share >= 3 * clear.filter(isShaded).length / clear.length) tell('shadow', shaded, 'a shadow beside the place, though nothing stands there any more');
  }
  return found;
}
