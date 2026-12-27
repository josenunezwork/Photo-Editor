import type { HandPhoto } from '@/lib/hand/snapPath';
import type { Damage, Place } from './handCases';

/** The damage of `handCases.ts`, done by program, so that the photo as it was is the known answer. */
export interface Damaged { readonly truth: HandPhoto; readonly photo: HandPhoto; /** What `{hex}` in the wish stands for. */ readonly hex?: string }

const TO_LINEAR = Float32Array.from({ length: 256 }, (_, v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
const toByte = (v: number): number => { const c = Math.min(1, Math.max(0, v)); return 255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055); };
const smooth = (v: number): number => { const t = Math.min(1, Math.max(0, v)); return t * t * (3 - 2 * t); };
const copyOf = (photo: HandPhoto): HandPhoto => ({ width: photo.width, height: photo.height, data: new Uint8ClampedArray(photo.data) });

/** Catmull-Rom, so that a photo made larger keeps its edges. */
export function enlarged(photo: HandPhoto, long: number): HandPhoto {
  const factor = long / Math.max(photo.width, photo.height), width = Math.round(photo.width * factor), height = Math.round(photo.height * factor);
  const weights = (size: number, from: number) => Array.from({ length: size }, (_, i) => {
    const at = (i + 0.5) * from / size - 0.5, base = Math.floor(at), t = at - base;
    return [-1, 0, 1, 2].map((k) => ({ at: Math.min(from - 1, Math.max(0, base + k)), w: k === -1 ? -0.5 * t + t * t - 0.5 * t ** 3 : k === 0 ? 1 - 2.5 * t * t + 1.5 * t ** 3 : k === 1 ? 0.5 * t + 2 * t * t - 1.5 * t ** 3 : -0.5 * t * t + 0.5 * t ** 3 }));
  });
  const across = weights(width, photo.width), down = weights(height, photo.height), rows = new Float32Array(width * photo.height * 3), data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < photo.height; y += 1) for (let x = 0; x < width; x += 1) for (let c = 0; c < 3; c += 1) {
    let sum = 0;
    for (const { at, w } of across[x]!) sum += w * photo.data[(y * photo.width + at) * 4 + c]!;
    rows[(y * width + x) * 3 + c] = sum;
  }
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const to = (y * width + x) * 4;
    for (let c = 0; c < 3; c += 1) {
      let sum = 0;
      for (const { at, w } of down[y]!) sum += w * rows[(at * width + x) * 3 + c]!;
      data[to + c] = sum;
    }
    data[to + 3] = 255;
  }
  return { width, height, data };
}

/** A curve through the places, in pixels, a point about every pixel, each with its share of the way. */
function curve(places: readonly Place[], width: number, height: number): { x: number; y: number; share: number }[] {
  const p = places.map(([x, y]) => ({ x: x * width, y: y * height })), out: { x: number; y: number; share: number }[] = [];
  for (let i = 0; i + 1 < p.length; i += 1) {
    const [a, b, c, d] = [p[Math.max(0, i - 1)]!, p[i]!, p[i + 1]!, p[Math.min(p.length - 1, i + 2)]!], steps = Math.ceil(Math.hypot(c.x - b.x, c.y - b.y));
    const at = (k: 'x' | 'y', t: number) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t ** 3);
    for (let s = 0; s < steps; s += 1) out.push({ x: at('x', s / steps), y: at('y', s / steps), share: 0 });
  }
  return out.map((q, i) => ({ ...q, share: i / out.length }));
}

/** Calls `each` with every pixel near the curve, its distance from it, and the share of the way there. */
function along(photo: HandPhoto, way: readonly { x: number; y: number; share: number }[], reach: number, each: (at: number, distance: number, share: number, above: number) => void): void {
  const near = new Map<number, number>();
  way.forEach((q, i) => {
    for (let y = Math.max(0, Math.floor(q.y - reach)); y <= Math.min(photo.height - 1, q.y + reach); y += 1) for (let x = Math.max(0, Math.floor(q.x - reach)); x <= Math.min(photo.width - 1, q.x + reach); x += 1) {
      const at = y * photo.width + x, old = near.get(at), d = (x - q.x) ** 2 + (y - q.y) ** 2;
      if (d <= reach * reach && (old === undefined || d < (x - way[old]!.x) ** 2 + (y - way[old]!.y) ** 2)) near.set(at, i);
    }
  });
  for (const [at, i] of near) { const q = way[i]!, x = at % photo.width, y = Math.floor(at / photo.width); each(at, Math.hypot(x - q.x, y - q.y), q.share, q.y - y); }
}

/** How far inside an outline (positive) each pixel of a small picture lies, in shares of the longer side, read back at any pixel of the photo. */
function insideOf(outline: readonly Place[], photo: HandPhoto): (x: number, y: number) => number {
  const long = Math.max(photo.width, photo.height), step = Math.max(1, long / 1000), w = Math.ceil(photo.width / step) + 2, h = Math.ceil(photo.height / step) + 2, p = outline.map(([x, y]) => ({ x: x * photo.width, y: y * photo.height })), map = new Float32Array(w * h);
  for (let j = 0; j < h; j += 1) for (let i = 0; i < w; i += 1) {
    const x = i * step, y = j * step;
    let best = Infinity, inside = false;
    for (let k = 0; k < p.length; k += 1) {
      const a = p[k]!, b = p[(k + 1) % p.length]!, dx = b.x - a.x, dy = b.y - a.y, t = Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy)));
      best = Math.min(best, Math.hypot(x - a.x - t * dx, y - a.y - t * dy));
      if ((a.y > y) !== (b.y > y) && x < a.x + (y - a.y) * dx / dy) inside = !inside;
    }
    map[j * w + i] = (inside ? best : -best) / long;
  }
  return (x, y) => {
    const u = x / step, v = y / step, i = Math.floor(u), j = Math.floor(v), s = u - i, t = v - j, at = j * w + i;
    return (map[at]! * (1 - s) + map[at + 1]! * s) * (1 - t) + (map[at + w]! * (1 - s) + map[at + w + 1]! * s) * t;
  };
}

/** A round place with an uneven rim, always the same one. */
const blob = (at: Place, radius: number, photo: HandPhoto) => (x: number, y: number): number => {
  const long = Math.max(photo.width, photo.height), dx = x - at[0] * photo.width, dy = y - at[1] * photo.height, a = Math.atan2(dy, dx);
  return radius * (1 + 0.16 * Math.sin(3 * a + 1) + 0.08 * Math.sin(5 * a + 4) + 0.05 * Math.sin(9 * a)) - Math.hypot(dx, dy) / long;
};

function eachPixel(photo: HandPhoto, change: (at: number, x: number, y: number) => void): void {
  for (let y = 0; y < photo.height; y += 1) for (let x = 0; x < photo.width; x += 1) change((y * photo.width + x) * 4, x, y);
}
function relight({ data }: HandPhoto, at: number, light: (linear: number, channel: number) => number): void {
  for (let c = 0; c < 3; c += 1) data[at + c] = toByte(light(TO_LINEAR[data[at + c]!]!, c));
}
const lightOf = (d: ArrayLike<number>, at: number): number => 0.2126 * TO_LINEAR[d[at]!]! + 0.7152 * TO_LINEAR[d[at + 1]!]! + 0.0722 * TO_LINEAR[d[at + 2]!]!;
const gray = (photo: HandPhoto, at: number, share: number): void => { const y = lightOf(photo.data, at); relight(photo, at, (v) => v + (y - v) * share); };

/** Two numbers that say which color a pixel has, whatever light falls on it. */
function hueOf(d: ArrayLike<number>, at: number): readonly [number, number] {
  const r = TO_LINEAR[d[at]!]! + 0.004, g = TO_LINEAR[d[at + 1]!]! + 0.004, b = TO_LINEAR[d[at + 2]!]! + 0.004;
  return [Math.log(r / g), Math.log(b / g)];
}

/** Takes the shadow off an even backdrop: what is darker than the smooth surface through the rest is lifted to it, its grain stays. */
function withoutShadow(photo: HandPhoto, outline: readonly Place[], thing: readonly Place[]): HandPhoto {
  const out = copyOf(photo), step = Math.max(2, Math.round(Math.max(photo.width, photo.height) / 500)), inShade = insideOf(outline, photo), inThing = insideOf(thing, photo), w = Math.floor(photo.width / step), h = Math.floor(photo.height / step);
  const terms = (x: number, y: number) => { const u = x / photo.width - 0.5, v = y / photo.height - 0.5; return [1, u, v, u * u, u * v, v * v, u ** 3, u * u * v, u * v * v, v ** 3]; };
  const surfaces = [0, 1, 2].map((c) => {
    const small = new Float32Array(w * h);
    for (let j = 0; j < h; j += 1) for (let i = 0; i < w; i += 1) { let sum = 0; for (let k = 0; k < step * step; k += 1) sum += TO_LINEAR[photo.data[((j * step + Math.floor(k / step)) * photo.width + i * step + k % step) * 4 + c]!]!; small[j * w + i] = Math.log(sum / step / step + 1e-4); }
    // The rim of the photo begins the surface; what fits it joins, what is darker (shadow) or another thing stays out.
    let fit: number[] = [];
    for (let round = 0; round < 6; round += 1) {
      const A = Array.from({ length: 10 }, () => new Array<number>(11).fill(0));
      for (let j = 0; j < h; j += 2) for (let i = 0; i < w; i += 2) {
        const x = i * step, y = j * step, t = terms(x, y), v = small[j * w + i]!, away = fit.length ? v - t.reduce((s, q, k) => s + q * fit[k]!, 0) : 0;
        if (inThing(x, y) > -0.01 || (round ? away < -0.03 || away > 0.08 : inShade(x, y) > 0.03 || Math.min(i, w - i, j, h - j) > w * 0.2)) continue;
        for (let a = 0; a < 10; a += 1) { for (let b = 0; b < 10; b += 1) A[a]![b]! += t[a]! * t[b]!; A[a]![10]! += t[a]! * v; }
      }
      for (let a = 0; a < 10; a += 1) A[a]![a]! += 1e-3;
      for (let a = 0; a < 10; a += 1) for (let b = 0; b < 10; b += 1) if (a !== b) { const f = A[b]![a]! / A[a]![a]!; for (let k = a; k <= 10; k += 1) A[b]![k]! -= f * A[a]![k]!; }
      fit = A.map((row, a) => row[10]! / row[a]!);
    }
    const level = (x: number, y: number) => terms(x, y).reduce((s, q, k) => s + q * fit[k]!, 0);
    return { level, lift: small.map((v, at) => { const x = at % w * step, y = Math.floor(at / w) * step; return inThing(x, y) > -0.001 ? -1 : Math.max(0, level(x, y) - v); }) };
  });
  eachPixel(out, (at, x, y) => {
    const share = smooth(inShade(x, y) / 0.03) * smooth(-inThing(x, y) / 0.002);
    if (!share) return;
    const u = Math.min(w - 2, x / step), v = Math.min(h - 2, y / step), i = Math.floor(u), j = Math.floor(v);
    const gains = surfaces.map(({ lift }) => {
      let sum = 0, all = 0;
      for (const [di, dj] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) { const value = lift[(j + dj) * w + i + di]!, weight = value < 0 ? 0 : (di ? u - i : 1 - u + i) * (dj ? v - j : 1 - v + j); sum += value * weight; all += weight; }
      return all > 0.01 ? Math.exp(share * sum / all) : 1;
    });
    // Nothing gets lighter than the ground itself: a rim of the thing that the outline missed would shine.
    relight(out, at, (value, c) => Math.max(value, Math.min(value * gains[c]!, 1.12 * Math.exp(surfaces[c]!.level(x, y)))));
  });
  return out;
}

export function damaged(photo: HandPhoto, damage: Damage): Damaged {
  const { width, height } = photo, long = Math.max(width, height), out = copyOf(photo), d = out.data;
  const lay = (to: HandPhoto, at: number, color: readonly number[], share: number) => { for (let c = 0; c < 3; c += 1) to.data[at * 4 + c] = to.data[at * 4 + c]! * (1 - share) + color[c]! * share; };
  switch (damage.kind) {
    case 'scratch': case 'cable': {
      const half = damage.width * long / 2, round = damage.kind === 'cable';
      along(out, curve(damage.way, width, height), half + 1.5, (at, far, share, above) => {
        const broken = round ? 1 : 0.75 + 0.25 * Math.sin(share * 190), light = round ? 34 * Math.exp(-(((above / half) - 0.4) ** 2) / 0.05) : 0;
        lay(out, at, damage.color.map((v) => v + light), Math.min(1, Math.max(0, half * broken + 0.5 - far)) * damage.cover);
      });
      return { truth: photo, photo: out };
    }
    case 'spots':
      damage.at.forEach(([x, y], i) => {
        const r = damage.radius * long * [1, 0.75, 1.15, 0.85, 1][i % 5]!, cx = x * width, cy = y * height;
        for (let j = Math.floor(cy - 2 * r); j <= cy + 2 * r; j += 1) for (let k = Math.floor(cx - 2 * r); k <= cx + 2 * r; k += 1) {
          const share = smooth((1.25 - Math.hypot(k - cx, (j - cy) * 1.1) / r) / 0.6);
          if (share) relight(out, (j * width + k) * 4, (v, c) => v * (1 - share * [0.55, 0.72, 0.74][c]!));
        }
      });
      return { truth: photo, photo: out };
    case 'stain': {
      const inside = blob(damage.at, damage.radius, photo);
      eachPixel(out, (at, x, y) => { const deep = inside(x, y); if (deep > -0.003) { const share = smooth((deep + 0.003) / 0.006) * (0.8 + 0.2 * smooth(1 - deep / 0.01)); relight(out, at, (v, c) => v * (1 - share * [0.42, 0.56, 0.68][c]!)); } });
      return { truth: photo, photo: out };
    }
    case 'grayPatch': {
      const inside = blob(damage.at, damage.radius, photo);
      eachPixel(out, (at, x, y) => { const share = smooth((inside(x, y) + 0.003) / 0.006); if (share) gray(out, at, share); });
      return { truth: photo, photo: out };
    }
    case 'darkFace':
      eachPixel(out, (at, x, y) => { const share = smooth((1.12 - Math.hypot((x / width - damage.at[0]) / damage.reach[0], (y / height - damage.at[1]) / damage.reach[1])) / 0.35); if (share) relight(out, at, (v) => v * (1 - 0.62 * share)); });
      return { truth: photo, photo: out };
    case 'glare': {
      const inside = insideOf(damage.outline, photo);
      eachPixel(out, (at, x, y) => { const share = smooth((inside(x, y) + 0.03) / 0.06); if (share) relight(out, at, (v) => v + (1 - (1 - v) ** 2.6 - v) * share * 0.9); });
      return { truth: photo, photo: out };
    }
    case 'colorGone': {
      const inside = insideOf(damage.outline, photo), sum = [0, 0, 0, 0], r = Math.round(long * 0.012), cx = Math.round(damage.like[0] * width), cy = Math.round(damage.like[1] * height);
      for (let j = cy - r; j <= cy + r; j += 1) for (let i = cx - r; i <= cx + r; i += 1) { for (let c = 0; c < 3; c += 1) sum[c]! += d[(j * width + i) * 4 + c]!; sum[3]! += 1; }
      const middle = Uint8ClampedArray.from([sum[0]! / sum[3]!, sum[1]! / sum[3]!, sum[2]! / sum[3]!, 255]), like = hueOf(middle, 0), strong = Math.hypot(...like);
      eachPixel(out, (at, x, y) => {
        const deep = inside(x, y);
        if (deep <= 0) return;
        const hue = hueOf(d, at), turned = Math.abs(hue[0] * like[1] - hue[1] * like[0]) / strong / Math.max(1e-3, Math.hypot(...hue)), same = (hue[0] * like[0] + hue[1] * like[1]) / strong / strong, off = Math.abs(hue[0] * like[1] - hue[1] * like[0]) / strong / strong;
        gray(out, at, smooth(deep / 0.006) * smooth((same - (damage.from ?? 0.3)) / 0.12) * smooth((0.75 - off) / 0.25) * smooth(((damage.turn ?? 9) - turned) / 0.15));
      });
      return { truth: photo, photo: out, hex: `#${[...middle.subarray(0, 3)].map((v) => v.toString(16).padStart(2, '0')).join('')}` };
    }
    case 'noShadow': return { truth: photo, photo: withoutShadow(photo, damage.outline, damage.thing) };
    case 'line': {
      const truth = copyOf(photo), [from, to] = damage.gap, [first, last] = damage.width;
      along(truth, curve(damage.way, width, height), Math.max(first, last) * long / 2 + 1.5, (at, far, share) => {
        const light = 0.55 + 0.45 * Math.min(1, lightOf(photo.data, at * 4) / 0.35), cover = Math.min(1, Math.max(0, (first + (last - first) * share) * long / 2 + 0.5 - far)) * 0.92, color = damage.color.map((v) => v * light);
        lay(truth, at, color, cover);
        if (share < from || share > to) lay(out, at, color, cover);
      });
      return { truth, photo: out };
    }
  }
}
