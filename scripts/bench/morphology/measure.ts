// Hand-run A/B timing of `dilate`, `erode` and `squaredDistanceTransformInto` against frozen copies of the
// Felzenszwalb-Huttenlocher versions they replaced (main f886e38c88), on synthetic 0/1 masks. Each pair is also checked
// byte for byte. Not in any gate.
// Usage: npx vite-node scripts/bench/morphology/measure.ts [--width 4000 --height 3000] [--runs 5]
import { dilate, erode, squaredDistanceTransformInto } from '@/lib/marketplace/morphology';

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 && process.argv[at + 1] ? process.argv[at + 1]! : fallback;
}
const width = Number(arg('width', '4000')), height = Number(arg('height', '3000')), runs = Number(arg('runs', '5'));
if (![width, height].every(v => Number.isInteger(v) && v >= 16 && v <= 20000)) throw new Error('--width and --height must be integers 16-20000.');
if (!Number.isInteger(runs) || runs < 1) throw new Error('--runs must be a positive integer.');

// ---- Frozen copies (do not edit: they are the A side) ----
const SQUARED_DISTANCE_NO_SITE = 2147483647;
function squaredDistanceTransform(sites: Uint8Array, width: number, height: number): Float64Array {
  const INF = 1e20;
  const out = new Float64Array(width * height);
  const n = Math.max(width, height);
  const f = new Float64Array(n), d = new Float64Array(n), z = new Float64Array(n + 1), v = new Int32Array(n);
  const pass = (length: number): void => {
    let k = 0;
    v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < length; q += 1) {
      let s = ((f[q]! + q * q) - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
      while (s <= z[k]!) {
        k -= 1;
        s = ((f[q]! + q * q) - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
      }
      k += 1; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < length; q += 1) {
      while (z[k + 1]! < q) k += 1;
      d[q] = (q - v[k]!) * (q - v[k]!) + f[v[k]!]!;
    }
  };
  // Column pass, row-major for cache order: `out` first holds the distance to the nearest site above (or at) each pixel.
  const last = new Int32Array(width).fill(-1);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (sites[row + x]) { last[x] = y; out[row + x] = 0; } else out[row + x] = last[x]! < 0 ? Infinity : y - last[x]!;
    }
  }
  last.fill(-1);
  for (let y = height - 1; y >= 0; y -= 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (sites[row + x]) last[x] = y;
      const below = last[x]! < 0 ? Infinity : last[x]! - y, nearest = Math.min(out[row + x]!, below);
      out[row + x] = nearest === Infinity ? INF : nearest * nearest;
    }
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) f[x] = out[y * width + x]!;
    pass(width);
    for (let x = 0; x < width; x += 1) out[y * width + x] = d[x]! >= INF / 2 ? Infinity : d[x]!;
  }
  return out;
}
function squaredDistanceTransformIntoOld(sites: Uint8Array, width: number, height: number, out: Int32Array): Int32Array {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 0 || height < 0) throw new RangeError('squaredDistanceTransformInto: size must be non-negative integers');
  if ((width - 1) * (width - 1) + (height - 1) * (height - 1) >= SQUARED_DISTANCE_NO_SITE) throw new RangeError('squaredDistanceTransformInto: frame too large for Int32 squared distances');
  if (out.length < width * height) throw new RangeError('squaredDistanceTransformInto: output is smaller than the frame');
  const NO_SITE = SQUARED_DISTANCE_NO_SITE, INF = 1e20;
  const n = Math.max(width, height);
  const f = new Float64Array(n), d = new Float64Array(n), z = new Float64Array(n + 1), v = new Int32Array(n);
  const pass = (length: number): void => {
    let k = 0;
    v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < length; q += 1) {
      let s = ((f[q]! + q * q) - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
      while (s <= z[k]!) {
        k -= 1;
        s = ((f[q]! + q * q) - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
      }
      k += 1; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < length; q += 1) {
      while (z[k + 1]! < q) k += 1;
      d[q] = (q - v[k]!) * (q - v[k]!) + f[v[k]!]!;
    }
  };
  // Column pass: `out` first holds the distance (not squared) to the nearest site above, `NO_SITE` when none.
  const last = new Int32Array(width).fill(-1);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (sites[row + x]) { last[x] = y; out[row + x] = 0; } else out[row + x] = last[x]! < 0 ? NO_SITE : y - last[x]!;
    }
  }
  last.fill(-1);
  for (let y = height - 1; y >= 0; y -= 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (sites[row + x]) last[x] = y;
      const below = last[x]! < 0 ? NO_SITE : last[x]! - y, nearest = Math.min(out[row + x]!, below);
      out[row + x] = nearest === NO_SITE ? NO_SITE : nearest * nearest;
    }
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) { const c = out[y * width + x]!; f[x] = c === NO_SITE ? INF : c; }
    pass(width);
    for (let x = 0; x < width; x += 1) out[y * width + x] = d[x]! >= INF / 2 ? NO_SITE : d[x]!;
  }
  return out;
}
function siteBounds(mask: Uint8Array, width: number, height: number, margin: number): { x: number; y: number; width: number; height: number } | null {
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (!mask[row + x]) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return null;
  const x0 = Math.max(0, minX - margin), y0 = Math.max(0, minY - margin);
  return { x: x0, y: y0, width: Math.min(width, maxX + margin + 1) - x0, height: Math.min(height, maxY + margin + 1) - y0 };
}
function dilateOld(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  if (radius <= 0) return binaryCopy(mask);
  const out = new Uint8Array(mask.length), limit = radius * radius;
  // The distance transform is exact inside the crop because every site lies in it, and every pixel outside the crop is
  // farther than `radius` from all sites. A small mark on a large photo then costs its own neighbourhood, not the frame,
  // which kept Ask's on-device removal blocking the page for over a second as its draft arrived.
  const bounds = siteBounds(mask, width, height, Math.ceil(radius));
  if (!bounds) return out;
  const sites = bounds.width === width && bounds.height === height ? mask : cropMask(mask, width, bounds);
  const distance = squaredDistanceTransform(sites, bounds.width, bounds.height);
  for (let y = 0; y < bounds.height; y += 1) {
    const from = y * bounds.width, to = (bounds.y + y) * width + bounds.x;
    for (let x = 0; x < bounds.width; x += 1) out[to + x] = distance[from + x]! <= limit ? 1 : 0;
  }
  return out;
}
function cropMask(mask: Uint8Array, width: number, bounds: { x: number; y: number; width: number; height: number }): Uint8Array {
  const out = new Uint8Array(bounds.width * bounds.height);
  for (let y = 0; y < bounds.height; y += 1) {
    const from = (bounds.y + y) * width + bounds.x;
    out.set(mask.subarray(from, from + bounds.width), y * bounds.width);
  }
  return out;
}
function binaryCopy(mask: Uint8Array): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i += 1) out[i] = mask[i] ? 1 : 0;
  return out;
}
function erodeOld(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  if (radius <= 0) return binaryCopy(mask);
  const out = new Uint8Array(mask.length), limit = radius * radius;
  // A mask pixel's nearest in-frame outside pixel lies in the mask's bounds grown by one: clamping any farther one onto
  // that ring keeps it in the frame and outside the mask while neither coordinate difference grows. Where the frame cuts
  // the ring, the frame-exterior clause below decides, as it does for the whole frame.
  const bounds = siteBounds(mask, width, height, 1);
  if (!bounds) return out;
  const outside = new Uint8Array(bounds.width * bounds.height);
  for (let y = 0; y < bounds.height; y += 1) {
    const from = (bounds.y + y) * width + bounds.x, to = y * bounds.width;
    for (let x = 0; x < bounds.width; x += 1) outside[to + x] = mask[from + x] ? 0 : 1;
  }
  const distance = squaredDistanceTransform(outside, bounds.width, bounds.height);
  for (let cy = 0; cy < bounds.height; cy += 1) {
    const y = bounds.y + cy;
    for (let cx = 0; cx < bounds.width; cx += 1) {
      const x = bounds.x + cx, i = y * width + x, frame = Math.min(x + 1, width - x, y + 1, height - y);
      out[i] = mask[i] && distance[cy * bounds.width + cx]! > limit && frame * frame > limit ? 1 : 0;
    }
  }
  return out;
}

// ---- Scenes ----
/** A subject-sized blob (an ellipse with a notch and a hole) touching the bottom edge, as a cutout matte core. */
function subjectMask(): Uint8Array {
  const mask = new Uint8Array(width * height);
  const cx = width * 0.5, cy = height * 0.62, rx = width * 0.3, ry = height * 0.4;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const dx = (x - cx) / rx, dy = (y - cy) / ry, hx = (x - cx) / (rx * 0.15), hy = (y - cy * 0.9) / (ry * 0.15);
    mask[y * width + x] = dx * dx + dy * dy < 1 && hx * hx + hy * hy > 1 && !(x > cx && y < cy - ry * 0.5) ? 1 : 0;
  }
  return mask;
}
/** A few small marks (a caption-scan seed) on an otherwise empty frame. */
function markMask(): Uint8Array {
  const mask = new Uint8Array(width * height);
  let s = 99;
  const rand = (): number => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s / 4294967296; };
  for (let k = 0; k < 6; k += 1) {
    const x0 = Math.floor(rand() * (width - 60)), y0 = Math.floor(rand() * (height - 20));
    for (let y = y0; y < y0 + 14; y += 1) for (let x = x0; x < x0 + 50; x += 1) if (rand() < 0.4) mask[y * width + x] = 1;
  }
  return mask;
}

function median(values: number[]): number { const s = [...values].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]!; }
function time(fn: () => unknown): number {
  fn();
  const times: number[] = [];
  for (let r = 0; r < runs; r += 1) { const t = performance.now(); fn(); times.push(performance.now() - t); }
  return median(times);
}
function same(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

const subject = subjectMask(), marks = markMask(), plane = new Int32Array(width * height);
const rows: Array<{ name: string; oldMs: number; newMs: number; identical: boolean }> = [];
function pair(name: string, oldFn: () => ArrayLike<number>, newFn: () => ArrayLike<number>): void {
  const identical = same(oldFn(), newFn());
  rows.push({ name, oldMs: time(oldFn), newMs: time(newFn), identical });
}
for (const r of [2, 3, 12]) pair(`erode subject r=${r}`, () => erodeOld(subject, width, height, r), () => erode(subject, width, height, r));
for (const r of [3, 12]) pair(`dilate subject r=${r}`, () => dilateOld(subject, width, height, r), () => dilate(subject, width, height, r));
for (const r of [8, 40]) pair(`dilate marks r=${r}`, () => dilateOld(marks, width, height, r), () => dilate(marks, width, height, r));
pair('squaredDistanceTransformInto subject', () => legacyInto(subject), () => squaredDistanceTransformInto(subject, width, height, plane).slice());
function legacyInto(mask: Uint8Array): Int32Array { return squaredDistanceTransformIntoOld(mask, width, height, new Int32Array(width * height)); }

console.log(`morphology A/B at ${width}x${height}, median of ${runs} (old = frozen FH copy, new = shipped)`);
for (const row of rows) console.log(`${row.name.padEnd(40)} old ${row.oldMs.toFixed(1).padStart(8)} ms  new ${row.newMs.toFixed(1).padStart(8)} ms  x${(row.oldMs / row.newMs).toFixed(2)}  ${row.identical ? 'identical' : 'DIFFERENT'}`);
if (rows.some(row => !row.identical)) process.exitCode = 1;
