/** Takes away exactly what a mask covers: the light of the ground runs through from rim to rim, and the ground's own grain lies on it. For letters, lines and small marks on any ground, and for larger things on a soft one. */
import { CLEAR } from './clearGround';
import { withoutShade } from './lightBack';
import type { Box, Picture } from './pictures';

/** Beside letters a photo holds the ringing of its JPEG and a sharpened rim, lighter than the ground: so many pixels more go along. */
const MORE = 4;
/** The ground is read this smooth, so that no grain runs on as a streak; around the hole this far. */
const SOFT = 2, ROOM = 24;
/** Rounds of settling on each size of the picture. */
const ROUNDS = 60;

type Plane = Float32Array;
interface Level { readonly width: number; readonly height: number; readonly color: Plane; /** 1 where the ground is known. */ readonly known: Uint8Array }

/** Half as large: the mean of what is known. */
function half({ color, height, known, width }: Level): Level {
  const wide = Math.ceil(width / 2), high = Math.ceil(height / 2), out = new Float32Array(wide * high * 3), is = new Uint8Array(wide * high);
  for (let y = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1) {
    let many = 0; const sum = [0, 0, 0];
    for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) { const a = x * 2 + u, b = y * 2 + v, p = b * width + a; if (a < width && b < height && known[p]) { many += 1; for (let c = 0; c < 3; c += 1) sum[c]! += color[p * 3 + c]!; } }
    if (many) { is[y * wide + x] = 1; for (let c = 0; c < 3; c += 1) out[(y * wide + x) * 3 + c] = sum[c]! / many; }
  }
  return { width: wide, height: high, color: out, known: is };
}
/** Fills what is not known, from the smallest size up, so that the light runs through smoothly. */
function run(level: Level): void {
  const { color, height, known, width } = level, holes: number[] = [];
  for (let p = 0; p < known.length; p += 1) if (!known[p]) holes.push(p);
  if (!holes.length || holes.length === known.length) return;
  if (Math.max(width, height) > 4) {
    const less = half(level);
    run(less);
    for (const p of holes) {
      const u = Math.max(0, Math.min(less.width - 1, (p % width - 0.5) / 2)), v = Math.max(0, Math.min(less.height - 1, (Math.floor(p / width) - 0.5) / 2)), l = Math.floor(u), t = Math.floor(v), r = Math.min(less.width - 1, l + 1), b = Math.min(less.height - 1, t + 1), x = u - l, y = v - t;
      for (let c = 0; c < 3; c += 1) { const get = (i: number, j: number): number => less.color[(j * less.width + i) * 3 + c]!; color[p * 3 + c] = (get(l, t) * (1 - x) + get(r, t) * x) * (1 - y) + (get(l, b) * (1 - x) + get(r, b) * x) * y; }
    }
  }
  for (let round = 0; round < ROUNDS; round += 1) for (const p of holes) {
    const x = p % width, near = [x > 0 ? p - 1 : p, x < width - 1 ? p + 1 : p, p >= width ? p - width : p, p + width < known.length ? p + width : p];
    for (let c = 0; c < 3; c += 1) { const now = color[p * 3 + c]!, mean = (color[near[0]! * 3 + c]! + color[near[1]! * 3 + c]! + color[near[2]! * 3 + c]! + color[near[3]! * 3 + c]!) / 4; color[p * 3 + c] = now + 1.5 * (mean - now); }
  }
}

/** The mean of the known pixels around each. */
function smooth({ color, height, known, width }: Level, by: number): Plane {
  const sum = new Float32Array(color.length), many = new Float32Array(known.length), out = new Float32Array(color.length);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const p = y * width + x; for (let u = Math.max(0, x - by); u <= Math.min(width - 1, x + by); u += 1) { const q = y * width + u; if (known[q]) { many[p]! += 1; for (let c = 0; c < 3; c += 1) sum[p * 3 + c]! += color[q * 3 + c]!; } } }
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const p = y * width + x; let all = 0; const own = [0, 0, 0]; for (let v = Math.max(0, y - by); v <= Math.min(height - 1, y + by); v += 1) { const q = v * width + x; all += many[q]!; for (let c = 0; c < 3; c += 1) own[c]! += sum[q * 3 + c]!; } for (let c = 0; c < 3; c += 1) out[p * 3 + c] = all ? own[c]! / all : 0; }
  return out;
}

/** The grain, light and dark but without color, beside a pixel of the hole: the same way for a whole patch, from where the ground is known and calm. */
const PATCH = 24;
function grainOf(rest: Plane, known: Uint8Array, width: number, height: number): Plane {
  const out = new Float32Array(rest.length);
  for (let top = 0; top < height; top += PATCH) for (let left = 0; left < width; left += PATCH) {
    const own: number[] = [];
    for (let y = top; y < Math.min(height, top + PATCH); y += 1) for (let x = left; x < Math.min(width, left + PATCH); x += 1) if (!known[y * width + x]) own.push(y * width + x);
    if (!own.length) continue;
    const some = own.filter((_, n) => n % Math.max(1, Math.floor(own.length / 40)) === 0), found: { readonly u: number; readonly v: number; readonly by: number }[] = [];
    for (let far = PATCH / 2; far <= PATCH * 8 && found.length < 6; far += PATCH / 2) for (let turn = 0; turn < 12; turn += 1) {
      const u = Math.round(Math.cos(turn * Math.PI / 6) * far), v = Math.round(Math.sin(turn * Math.PI / 6) * far);
      let miss = 0, by = 0;
      for (const p of some) { const x = p % width + u, y = Math.floor(p / width) + v; if (x < 0 || y < 0 || x >= width || y >= height || !known[y * width + x]) { miss += 1; continue; } const q = (y * width + x) * 3; by += rest[q]! ** 2 + rest[q + 1]! ** 2 + rest[q + 2]! ** 2; }
      if (miss <= some.length * 0.1) found.push({ u, v, by: by / (some.length - miss) });
    }
    if (!found.length) continue;
    // The calm half: the busy ones hold an edge of something.
    const { u, v } = found.sort((a, b) => a.by - b.by)[Math.floor(found.length / 3)]!;
    for (const p of own) { const x = p % width + u, y = Math.floor(p / width) + v, q = y * width + x; if (x >= 0 && y >= 0 && x < width && y < height && known[q]) { const one = (rest[q * 3]! + rest[q * 3 + 1]! + rest[q * 3 + 2]!) / 3; for (let c = 0; c < 3; c += 1) out[p * 3 + c] = one; } }
  }
  return out;
}

/** The photo without what `cover` holds, 0 to 255 for each of its pixels; what `kept` holds stays to the pixel, and is no ground to go by. `isLit`: the soft shadow round it gets its light back; not where the shadow is in the cover already. */
export function clearCover(given: Picture, cover: Uint8Array, box: Box, kept: Uint8Array | null = null, isLit = true): Picture {
  const photo = !isLit ? given : withoutShade(given, box, (p) => cover[p]! >= 40, (p) => kept !== null && kept[p]! >= CLEAR);
  const left = Math.max(0, box.left - ROOM), top = Math.max(0, box.top - ROOM), right = Math.min(photo.width, box.right + ROOM), bottom = Math.min(photo.height, box.bottom + ROOM), width = right - left, height = bottom - top, goes = new Uint8Array(width * height), color = new Float32Array(width * height * 3), at = (p: number): number => (Math.floor(p / width) + top) * photo.width + p % width + left;
  for (let p = 0; p < goes.length; p += 1) {
    const q = at(p);
    for (let c = 0; c < 3; c += 1) color[p * 3 + c] = photo.data[q * 4 + c]!;
    if (cover[q]! >= 40) for (let v = -MORE; v <= MORE; v += 1) for (let u = -MORE; u <= MORE; u += 1) { const x = p % width + u, y = Math.floor(p / width) + v; if (x >= 0 && y >= 0 && x < width && y < height) goes[y * width + x] = 1; }
  }
  const isKept = (p: number): boolean => kept !== null && kept[at(p)]! >= CLEAR, seen = (p: number): number => photo.data[at(p) * 4 + 3]!, bare = Uint8Array.from(goes, (is, p) => Number(!is && !isKept(p)));
  if (bare.reduce((sum, is) => sum + is, 0) < bare.length * 0.05) throw new Error('clear(photo, mask): that mask leaves no ground around it to go on with.');
  // Clear ground goes on as clear ground, and the color under it is none.
  const known = bare.map((is, p) => Number(is && seen(p) >= CLEAR)), from: Level = { width, height, color, known }, even: Level = { width, height, color: smooth(from, SOFT), known }, rest = new Float32Array(color.length), alpha = Array.from(goes.keys()).some((p) => seen(p) < 255) ? Float32Array.from({ length: color.length }, (_, n) => seen(Math.floor(n / 3))) : null;
  for (let p = 0; p < known.length; p += 1) if (known[p]) for (let c = 0; c < 3; c += 1) rest[p * 3 + c] = color[p * 3 + c]! - even.color[p * 3 + c]!;
  run(even);
  if (alpha) run({ width, height, color: alpha, known: bare });
  const grain = grainOf(rest, known, width, height), data = new Uint8ClampedArray(photo.data);
  for (let p = 0; p < goes.length; p += 1) {
    if (!goes[p] || isKept(p)) continue;
    const q = at(p) * 4;
    if (alpha && alpha[p * 3]! < CLEAR) { data.fill(0, q, q + 4); continue; }
    for (let c = 0; c < 3; c += 1) data[q + c] = even.color[p * 3 + c]! + grain[p * 3 + c]!;
    if (alpha) data[q + 3] = alpha[p * 3]!;
  }
  return { ...photo, data };
}
