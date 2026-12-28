import type { HandPhoto } from '@/lib/hand/snapPath';
import type { Damage, Place } from './handCases';

/**
 * Is the damage gone, and is everything else untouched? All three photos are brought to 1500 pixels, about what a screen shows,
 * and compared there in steps of 255. The bars were set by eye on a row of results before anything was counted.
 */
export interface Judgement { readonly verdict: 'right' | 'wrong' | 'stopped'; /** What a person has now, against a photo that nobody touched. */ readonly outcome: Outcome; readonly why: string; readonly numbers: Readonly<Record<string, number>>; readonly box: readonly [number, number, number, number] }

export type Outcome = 'right' | 'better' | 'untouched' | 'worse';

const LONG = 1500;
interface Small { readonly w: number; readonly h: number; readonly v: Float32Array }

function small(photo: HandPhoto): Small {
  const factor = Math.min(1, LONG / Math.max(photo.width, photo.height)), w = Math.round(photo.width * factor), h = Math.round(photo.height * factor), v = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const x0 = Math.floor(x / factor), x1 = Math.max(x0 + 1, Math.min(photo.width, Math.floor((x + 1) / factor))), y0 = Math.floor(y / factor), y1 = Math.max(y0 + 1, Math.min(photo.height, Math.floor((y + 1) / factor)));
    for (let j = y0; j < y1; j += 1) for (let i = x0; i < x1; i += 1) for (let c = 0; c < 3; c += 1) v[(y * w + x) * 3 + c]! += photo.data[(j * photo.width + i) * 4 + c]!;
    for (let c = 0; c < 3; c += 1) v[(y * w + x) * 3 + c]! /= (x1 - x0) * (y1 - y0);
  }
  return { w, h, v };
}

/** The mean over a square of 2 r + 1 pixels, each channel for itself. */
function calm(v: Float32Array, w: number, h: number, r: number, channels = 3): Float32Array {
  let from = v;
  for (const [step, count, lines, stride] of [[channels, w, h, w * channels], [w * channels, h, w, channels]] as const) {
    const to = new Float32Array(from.length);
    for (let line = 0; line < lines; line += 1) for (let c = 0; c < channels; c += 1) {
      const base = line * stride + c;
      let sum = 0, n = 0;
      for (let i = -r; i < count; i += 1) {
        if (i + r < count) { sum += from[base + (i + r) * step]!; n += 1; }
        if (i - r - 1 >= 0) { sum -= from[base + (i - r - 1) * step]!; n -= 1; }
        if (i >= 0) to[base + i * step] = sum / n;
      }
    }
    from = to;
  }
  return from;
}
const share = (list: number[], part: number): number => list.length ? list.sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(part * list.length))]! : 0;
const lum = (v: Float32Array, i: number): number => 0.2126 * v[i * 3]! + 0.7152 * v[i * 3 + 1]! + 0.0722 * v[i * 3 + 2]!;
const stops = (level: number): number => Math.log2(((Math.max(level, 2) / 255) ** 2.2) + 1e-4);

/** How much of the damage may be left, how far its worst place may be off, and how far anything outside it. */
const BARS: Readonly<Record<Damage['kind'], { readonly left: number; readonly worst: number; readonly away: number }>> = {
  scratch: { left: 0.35, worst: 14, away: 10 }, cable: { left: 0.2, worst: 22, away: 12 }, spots: { left: 0.35, worst: 18, away: 8 }, stain: { left: 0.18, worst: 11, away: 10 },
  darkFace: { left: 0.35, worst: 30, away: 14 }, glare: { left: 0.35, worst: 30, away: 14 }, grayPatch: { left: 0.35, worst: 26, away: 10 }, colorGone: { left: 0.35, worst: 40, away: 14 },
  noShadow: { left: 0, worst: 0, away: 0 }, line: { left: 0.45, worst: 45, away: 12 },
};

/** So much that got clearly worse, as a share of the damaged place, and a person would rather have the photo as it was. */
const MUCH_HARM = 0.06;

export function judge(damage: Damage, photo: HandPhoto, result: HandPhoto, truth: HandPhoto): Judgement {
  const { kind } = damage;
  const [p, r, t] = [small(photo), small(result), small(truth)], { w, h } = p, blur = 2, fp = calm(p.v, w, h, blur), fr = calm(r.v, w, h, blur), ft = calm(t.v, w, h, blur), n = w * h;
  const off = (a: Float32Array, b: Float32Array, i: number) => (Math.abs(a[i * 3]! - b[i * 3]!) + Math.abs(a[i * 3 + 1]! - b[i * 3 + 1]!) + Math.abs(a[i * 3 + 2]! - b[i * 3 + 2]!)) / 3;
  const hurt = new Float32Array(n);
  let x0 = w, y0 = h, x1 = 0, y1 = 0, before = 0, after = 0, changed = 0, harmed = 0, was = 0, is = 0;
  for (let i = 0; i < n; i += 1) {
    if (off(fp, ft, i) > 4) { hurt[i] = 1; const x = i % w, y = (i - x) / w; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    if (off(fp, fr, i) > 4) changed += 1;
  }
  const near = calm(hurt, w, h, Math.round(LONG * 0.01), 1), inside: number[] = [], outside: number[] = [];
  let spoiled = 0;
  for (let i = 0; i < n; i += 1) {
    // A place that is plainly farther from the true photo than it was, whether the damage lay there or not.
    was += off(fp, ft, i); is += off(fr, ft, i);
    if (off(fr, ft, i) > off(fp, ft, i) + BARS[kind].worst) harmed += 1;
    if (hurt[i]) { before += off(fp, ft, i); after += off(fr, ft, i); inside.push(off(fr, ft, i)); }
    else if (!near[i]) { const d = off(fr, fp, i); if (d > 1.5) outside.push(d); if (d > BARS[kind].away) spoiled += 1; }
  }
  const box = [x0 / w, y0 / h, (x1 + 1) / w, (y1 + 1) / h] as const, round = (v: number, digits = 2) => Number(v.toFixed(digits));
  if (changed < 12) return { verdict: 'stopped', outcome: 'untouched', why: 'nothing changed', numbers: { left: 1 }, box };
  if (damage.kind === 'noShadow') return shadow(fp, fr, ft, hurt, near, w, h, box, damage.thing);
  // Paper-thin rims are felt less than places: the worst is the 97th of a hundred.
  const left = after / before, worst = share(inside, 0.97), away = spoiled / n * 1000, bar = BARS[kind];
  const why = left > bar.left ? 'damage still there' : worst > bar.worst ? 'a trace shows' : away > 0.4 ? 'something else changed' : '';
  const hurtAll = inside.length, harm = harmed / hurtAll;
  return { verdict: why ? 'wrong' : 'right', outcome: !why ? 'right' : is >= was || harm > MUCH_HARM ? 'worse' : 'better', why, numbers: { left: round(left), worst: round(worst, 1), away: round(away), harm: round(harm), all: round(is / was), touched: outside.length }, box };
}

/** For each column of the picture the row where the thing rests on the ground, or -1: a handle that hangs in the air rests nowhere. */
function footOf(thing: readonly Place[], w: number, h: number): Float32Array {
  const lowest = Math.max(...thing.map(([, y]) => y)), foot = new Float32Array(w).fill(-1);
  for (let i = 0; i + 1 < thing.length; i += 1) {
    const [x0, y0] = thing[i]!, [x1, y1] = thing[i + 1]!;
    for (let x = Math.ceil(Math.min(x0, x1) * w); x < Math.max(x0, x1) * w; x += 1) { const y = y0 + (y1 - y0) * (x / w - x0) / (x1 - x0); if (y > lowest - 0.07) foot[x] = Math.max(foot[x]!, y * h); }
  }
  return foot;
}

/** The thing and the ground right beside it, where even a soft shadow ends sharply: at the thing's own edge. */
function besideOf(thing: readonly Place[], w: number, h: number, r: number): Float32Array {
  const inside = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    let on = false;
    thing.forEach(([ax, ay], i) => { const [bx, by] = thing[(i + 1) % thing.length]!; if ((ay * h > y) !== (by * h > y) && x < (ax + (y / h - ay) * (bx - ax) / (by - ay)) * w) on = !on; });
    if (on) inside[y * w + x] = 1;
  }
  return calm(inside, w, h, r, 1);
}

/**
 * A shadow need not be the one the photo had: it has to lie where one can lie, touch the thing, be soft and neither faint nor
 * black. And it has to carry the thing: darkest where the thing rests, paler away from it. An even gray blot beside the foot
 * passed before, and no eye takes it for a shadow.
 */
function shadow(fp: Float32Array, fr: Float32Array, ft: Float32Array, hurt: Float32Array, near: Float32Array, w: number, h: number, box: Judgement['box'], thing: readonly Place[]): Judgement {
  const foot = footOf(thing, w, h), beside = besideOf(thing, w, h, Math.round(LONG * 0.02));
  // Where the photo's own shadow was a pale one, a pale one is right: deep enough is measured against that.
  const own = Array.from(hurt, (v, i) => (v && !beside[i] ? stops(lum(fp, i)) - stops(lum(ft, i)) : 0)).filter((v) => v > 0.05), isPale = share(own, 0.97) < 0.35, least = isPale ? share(own, 0.6) : 0.35;
  let mass = 0, wrongPlace = 0, there = 0, seen = 0, want = 0, wild = 0, brighter = 0;
  const depth = new Float32Array(w * h);
  for (let i = 0; i < w * h; i += 1) {
    const d = stops(lum(fp, i)) - stops(lum(fr, i)), wanted = stops(lum(fp, i)) - stops(lum(ft, i));
    depth[i] = d;
    if (d > 0.05) mass += d;
    if (d < -0.08) brighter += 1;
    if (wanted > least) { there += 1; seen += Math.max(0, d); want += wanted; }
    if (d > 0.05 && !hurt[i] && !near[i]) wrongPlace += d;
  }
  for (let y = 4; y < h - 4; y += 1) for (let x = 4; x < w - 4; x += 1) { const i = y * w + x; if (hurt[i] && !beside[i] && Math.max(Math.abs(depth[i + 4]! - depth[i - 4]!), Math.abs(depth[i + 4 * w]! - depth[i - 4 * w]!)) > 0.45) wild += 1; }
  // The first line of ground under the thing, the darkest place in each column, and what of the shadow lies farther off.
  const contact: number[] = [], far: number[] = [], close = [Math.round(LONG * 0.002), Math.round(LONG * 0.014)] as const;
  for (let x = 0; x < w; x += 1) {
    if (foot[x]! < 0) continue;
    let most = 0;
    for (let y = Math.round(foot[x]!) + close[0]; y < Math.min(h, foot[x]! + close[1]); y += 1) most = Math.max(most, depth[y * w + x]!);
    contact.push(most);
    for (let y = Math.round(foot[x]! + LONG * 0.035); y < h; y += 1) if (depth[y * w + x]! > 0.08) far.push(depth[y * w + x]!);
  }
  const touch = share(contact, 0.4), away = share(far, 0.5);
  const deep = seen / Math.max(1, there), astray = mass ? wrongPlace / mass : 1, hard = wild / Math.max(1, there), numbers = { deep: Number(deep.toFixed(2)), wanted: Number((want / Math.max(1, there)).toFixed(2)), astray: Number(astray.toFixed(2)), hard: Number(hard.toFixed(2)), touch: Number(touch.toFixed(2)), away: Number(away.toFixed(2)), brighter };
  const why = deep < (isPale ? 0.5 * want / Math.max(1, there) : 0.3) ? 'hardly a shadow where one belongs' : deep > 1.6 ? 'too black' : astray > 0.35 ? 'much of it lies where no shadow can be' : hard > 0.12 ? 'a hard rim' : touch < 0.4 ? 'no dark line where the thing rests' : touch < 1.3 * away ? 'as dark far off as at the foot' : brighter > 200 ? 'something got brighter' : '';
  return { verdict: why ? 'wrong' : 'right', outcome: !why ? 'right' : brighter > 200 || deep > 1.6 || hard > 0.12 || (mass > 0 && astray > 0.35) ? 'worse' : 'better', why, numbers, box };
}

/** Photo, result and truth side by side around the damage, and larger in the middle of it. */
export function picture(photos: readonly HandPhoto[], [x0, y0, x1, y1]: Judgement['box']): HandPhoto {
  const { width, height } = photos[0]!, grow = 0.04, side = Math.max((x1 - x0 + 2 * grow) * width, (y1 - y0 + 2 * grow) * height, 200), cx = (x0 + x1) / 2 * width, cy = (y0 + y1) / 2 * height, tile = 440, out = { width: tile * photos.length, height: tile, data: new Uint8ClampedArray(tile * photos.length * tile * 4).fill(255) }, factor = side / tile, reach = Math.max(1, Math.floor(factor));
  photos.forEach((photo, k) => {
    for (let y = 0; y < tile; y += 1) for (let x = 0; x < tile - 4; x += 1) {
      const px = Math.floor(cx - side / 2 + x * factor), py = Math.floor(cy - side / 2 + y * factor), to = (y * out.width + k * tile + x) * 4, sum = [0, 0, 0, 0];
      for (let j = py; j < py + reach; j += 1) for (let i = px; i < px + reach; i += 1) if (i >= 0 && j >= 0 && i < width && j < height) { for (let c = 0; c < 3; c += 1) sum[c]! += photo.data[(j * width + i) * 4 + c]!; sum[3]! += 1; }
      for (let c = 0; c < 3; c += 1) out.data[to + c] = sum[3] ? sum[c]! / sum[3]! : 128;
    }
  });
  return out;
}
