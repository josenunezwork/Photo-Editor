/**
 * Builds the before (Scene A) and truth-after (Scene B) photos for `move.ts`, inside the browser page.
 * Each thing is cut cleanly from its plain studio photo (with open handle/strap holes) or drawn as a framed wall piece,
 * then composited in linear light over the same real ground photo at Place A and Place B with physically consistent shade.
 */
import { LINEAR, toByteFast } from '@/lib/hand/patch';

import type { MoveCase, MoveThingKind } from './moveCases';
import { makeSignCutout, ramp, randomFrom, SCENE_THINGS, type SceneThingSpec } from './sceneThings';

const LARGE_PIXELS = 24_000_000;
/** How far a long shade reaches from the middle of the thing's base, in widths of the thing. */
const LONG_REACH = 2.4;

export interface Box { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }
export interface Cutout {
  readonly width: number;
  readonly height: number;
  /** Premultiplied linear RGB + alpha (4 floats per pixel). */
  readonly data: Float32Array;
  readonly solid: number;
  /** Horizontal span of the base in shares of width, for standing contact shadows. */
  readonly base: readonly [number, number];
}

export interface BuiltMoveScene {
  readonly width: number;
  readonly height: number;
  /** Scene A JPEG bytes to open in the app. */
  readonly sceneAJpeg: Uint8Array;
  /** Union region covering both Place A and Place B plus surround margin. */
  readonly union: Box;
  /** Pixels inside `union` (row-major RGBA8). */
  readonly ground: Uint8ClampedArray;
  readonly sceneA: Uint8ClampedArray;
  readonly truthB: Uint8ClampedArray;
  /** Coverage of the thing (0..1) and its shadow darkening (0..1) inside `union`. */
  readonly thingA: Float32Array;
  readonly shadowA: Float32Array;
  readonly thingB: Float32Array;
  readonly shadowB: Float32Array;
  /** Bounding boxes (in full-photo coordinates) of A and B (including shadow). */
  readonly boxA: Box;
  readonly boxB: Box;
  /** Thing center and size in full-photo coordinates at A and B. */
  readonly centerA: readonly [number, number];
  readonly centerB: readonly [number, number];
  readonly sizeA: readonly [number, number];
  readonly scaleRatio: number;
  /** Guaranteed solid interior point on the thing at Place A, in shares of photo width/height. */
  readonly clickA: readonly [number, number];
}

async function loadBitmap(src: string): Promise<ImageBitmap> {
  const image = Object.assign(new Image(), { src });
  await image.decode();
  return createImageBitmap(image);
}

function backdropField(pixels: Float32Array, width: number, height: number): (x: number, y: number, c: number) => number {
  const terms = (x: number, y: number) => {
    const u = (x / width) * 2 - 1, v = (y / height) * 2 - 1;
    return [1, u, v, u * u, u * v, v * v];
  };
  let fits: number[][] = [];
  const value = (x: number, y: number, c: number) => {
    const t = terms(x, y), k = fits[c]!;
    let sum = 0;
    for (let i = 0; i < 6; i += 1) sum += t[i]! * k[i]!;
    return Math.max(0.01, sum);
  };
  const step = Math.max(4, Math.round(Math.max(width, height) / 220));
  for (let pass = 0; pass < 4; pass += 1) {
    const normal = Array.from({ length: 3 }, () => Array.from({ length: 6 }, () => new Array<number>(7).fill(0)));
    for (let y = 0; y < height; y += step) for (let x = 0; x < width; x += step) {
      const p = (y * width + x) * 3;
      const near = Math.min(x, y, width - 1 - x, height - 1 - y) < Math.min(width, height) * 0.05;
      if (pass === 0 ? !near : ![0, 1, 2].every((c) => Math.abs(pixels[p + c]! / value(x, y, c) - 1) < (pass === 1 ? 0.08 : 0.05))) continue;
      const t = terms(x, y);
      for (let c = 0; c < 3; c += 1) for (let i = 0; i < 6; i += 1) {
        for (let j = 0; j < 6; j += 1) normal[c]![i]![j]! += t[i]! * t[j]!;
        normal[c]![i]![6]! += t[i]! * pixels[p + c]!;
      }
    }
    fits = normal.map((rows) => {
      for (let i = 0; i < 6; i += 1) {
        rows[i]![i]! += 1e-6;
        for (let j = 0; j < 6; j += 1) if (j !== i) {
          const f = rows[j]![i]! / rows[i]![i]!;
          for (let k = i; k < 7; k += 1) rows[j]![k]! -= f * rows[i]![k]!;
        }
      }
      return rows.map((row, i) => row[6]! / row[i]!);
    });
  }
  return value;
}

function onePiece(mask: Uint8Array, width: number, height: number): void {
  const label = (wanted: number) => {
    const ids = new Int32Array(mask.length).fill(-1), sizes: number[] = [], edge: boolean[] = [], stack: number[] = [];
    for (let start = 0; start < mask.length; start += 1) {
      if (mask[start] !== wanted || ids[start] !== -1) continue;
      const id = sizes.length;
      sizes.push(0); edge.push(false); stack.push(start); ids[start] = id;
      while (stack.length) {
        const at = stack.pop()!, x = at % width, y = (at - x) / width;
        sizes[id]! += 1;
        if (!x || !y || x === width - 1 || y === height - 1) edge[id] = true;
        for (const next of [x ? at - 1 : -1, x < width - 1 ? at + 1 : -1, y ? at - width : -1, y < height - 1 ? at + width : -1]) {
          if (next >= 0 && mask[next] === wanted && ids[next] === -1) { ids[next] = id; stack.push(next); }
        }
      }
    }
    return { ids, sizes, edge };
  };
  const on = label(1), largest = on.sizes.indexOf(Math.max(...on.sizes));
  for (let i = 0; i < mask.length; i += 1) mask[i] = on.ids[i] === largest ? 1 : 0;
  const off = label(0);
  for (let i = 0; i < mask.length; i += 1) {
    const id = off.ids[i]!;
    if (id >= 0 && !off.edge[id] && off.sizes[id]! < mask.length * 0.002) mask[i] = 1;
  }
}

function boxBlur(plane: Float32Array, width: number, height: number, radius: number, passes = 2): Float32Array {
  let from = plane;
  const r = Math.max(0, Math.round(radius));
  if (r === 0) return from;
  for (let pass = 0; pass < passes; pass += 1) {
    const across = new Float32Array(width * height), down = new Float32Array(width * height);
    for (let y = 0; y < height; y += 1) {
      let sum = 0;
      const row = y * width;
      for (let k = -r; k <= r; k += 1) sum += from[row + Math.min(width - 1, Math.max(0, k))]!;
      for (let x = 0; x < width; x += 1) {
        across[row + x] = sum / (2 * r + 1);
        sum += from[row + Math.min(width - 1, x + r + 1)]! - from[row + Math.max(0, x - r)]!;
      }
    }
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      for (let k = -r; k <= r; k += 1) sum += across[Math.min(height - 1, Math.max(0, k)) * width + x]!;
      for (let y = 0; y < height; y += 1) {
        down[y * width + x] = sum / (2 * r + 1);
        sum += across[Math.min(height - 1, y + r + 1) * width + x]! - across[Math.max(0, y - r) * width + x]!;
      }
    }
    from = down;
  }
  return from;
}

function makeSign(): Cutout {
  return { ...makeSignCutout(0.012), base: [0, 1] };
}

function makeFrame(): Cutout {
  const width = 560, height = 680, data = new Float32Array(width * height * 4), rand = randomFrom(202);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const rim = Math.min(x, y, width - 1 - x, height - 1 - y), g = (rand() - 0.5) * 0.015;
    let rgb: [number, number, number];
    if (rim < 30) {
      const grain = 0.02 * Math.sin((x * 0.12 + y * 0.04) * 3);
      rgb = [0.22 + grain, 0.13 + grain * 0.6, 0.06 + grain * 0.3];
    } else if (rim < 74) {
      rgb = [0.76, 0.74, 0.70];
    } else {
      const u = (x - 74) / (width - 148), v = (y - 74) / (height - 148);
      const ridge = 0.54 + 0.10 * Math.sin(u * 5.2 + 0.6) + 0.04 * Math.cos(u * 13);
      if (v < ridge) {
        // Warm sky + sun disc
        const sun = Math.hypot(u - 0.72, v - 0.28) < 0.11;
        rgb = sun ? [0.85, 0.56, 0.32] : [0.58 - 0.18 * v, 0.62 - 0.14 * v, 0.68 - 0.1 * v];
      } else {
        // Terracotta and sage hills
        const hill2 = 0.72 + 0.07 * Math.cos(u * 6.5 - 1);
        rgb = v < hill2 ? [0.34, 0.20, 0.14] : [0.14, 0.21, 0.16];
      }
    }
    data.set([Math.max(0, rgb[0] + g), Math.max(0, rgb[1] + g), Math.max(0, rgb[2] + g), 1], (y * width + x) * 4);
  }
  return { width, height, data, solid: 1, base: [0, 1] };
}

function measureBase(data: Float32Array, width: number, height: number): readonly [number, number] {
  let b0 = width, b1 = 0;
  for (let y = Math.floor(height * 0.90); y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3]! > 0.5) { b0 = Math.min(b0, x); b1 = Math.max(b1, x); }
    }
  }
  return b1 > b0 ? [b0 / width, (b1 + 1) / width] : [0.1, 0.9];
}

const cutoutCache = new Map<string, Promise<Cutout>>();

function polygonMask(width: number, height: number, outline: readonly (readonly [number, number])[], hole?: readonly (readonly [number, number])[], scale = 1): Uint8ClampedArray {
  const pen = new OffscreenCanvas(width, height).getContext('2d')!;
  pen.beginPath();
  outline.forEach(([x, y], i) => { if (i) pen.lineTo(x * scale, y * scale); else pen.moveTo(x * scale, y * scale); });
  pen.closePath();
  if (hole) {
    hole.forEach(([x, y], i) => { if (i) pen.lineTo(x * scale, y * scale); else pen.moveTo(x * scale, y * scale); });
    pen.closePath();
  }
  pen.fill('evenodd');
  return pen.getImageData(0, 0, width, height).data;
}

async function cutoutOf(folder: string, name: MoveThingKind): Promise<Cutout> {
  const key = `${folder}|${name}`;
  const cached = cutoutCache.get(key);
  if (cached) return cached;
  const work = (async (): Promise<Cutout> => {
    if (name === 'sign') return makeSign();
    if (name === 'frame') return makeFrame();
    const spec: SceneThingSpec = SCENE_THINGS[name];
    const bitmap = await loadBitmap(`${folder}/${spec.photo}.jpg`);
    const scale = Math.min(1, 1400 / Math.max(bitmap.width, bitmap.height));
    const width = Math.round(bitmap.width * scale), height = Math.round(bitmap.height * scale);
    const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    const rgba = ctx.getImageData(0, 0, width, height).data, count = width * height;
    const pixels = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) for (let c = 0; c < 3; c += 1) pixels[i * 3 + c] = LINEAR[rgba[i * 4 + c]!]!;

    const poly = polygonMask(width, height, spec.outline, spec.hole, scale);
    let holePoly: Uint8ClampedArray | null = null;
    if (spec.hole) holePoly = polygonMask(width, height, spec.hole, undefined, scale);

    const mask = new Uint8Array(count);
    if (spec.alone) {
      for (let i = 0; i < count; i += 1) mask[i] = poly[i * 4 + 3]! > 127 ? 1 : 0;
    } else {
      const field = backdropField(pixels, width, height);
      for (let y = 0, i = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, i += 1) {
        if (poly[i * 4 + 3]! <= 127) continue;
        const back = [field(x, y, 0), field(x, y, 1), field(x, y, 2)] as const;
        const r = pixels[i * 3]!, g = pixels[i * 3 + 1]!, b = pixels[i * 3 + 2]!;
        const ratio = (r / back[0] + g / back[1] + b / back[2]) / 3;
        const apart = Math.hypot(r / back[0] / ratio - 1, g / back[1] / ratio - 1, b / back[2] / ratio - 1);
        const inHole = holePoly !== null && holePoly[i * 4 + 3]! > 127;
        mask[i] = !inHole && (apart > 0.065 || ratio > 1.08 || ratio < 0.48) ? 1 : 0;
      }
      onePiece(mask, width, height);
    }

    const soft = boxBlur(Float32Array.from(mask), width, height, 1, 1);
    let x0 = width, y0 = height, x1 = 0, y1 = 0;
    for (let i = 0; i < count; i += 1) {
      const a = Math.max(0, Math.min(1, soft[i]! * 1.5 - 0.5));
      soft[i] = a;
      if (a > 0.02) {
        const x = i % width, y = (i - x) / width;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1); y0 = Math.min(y0, y); y1 = Math.max(y1, y + 1);
      }
    }
    const cw = x1 - x0, ch = y1 - y0, data = new Float32Array(cw * ch * 4);
    let solid = 0;
    for (let y = 0; y < ch; y += 1) for (let x = 0; x < cw; x += 1) {
      const sp = (y + y0) * width + (x + x0), a = soft[sp]!, dp = (y * cw + x) * 4;
      data[dp] = pixels[sp * 3]! * a;
      data[dp + 1] = pixels[sp * 3 + 1]! * a;
      data[dp + 2] = pixels[sp * 3 + 2]! * a;
      data[dp + 3] = a;
      solid += a;
    }
    return { width: cw, height: ch, data, solid: solid / (cw * ch), base: measureBase(data, cw, ch) };
  })();
  cutoutCache.set(key, work);
  return work;
}

function sampleCutout({ width, height, data }: Cutout, x: number, y: number, by: number, out: Float32Array): void {
  out.fill(0);
  const n = Math.max(1, Math.min(4, Math.ceil(by)));
  for (let v = 0; v < n; v += 1) for (let u = 0; u < n; u += 1) {
    const sx = x + ((u + 0.5) / n) * by - 0.5, sy = y + ((v + 0.5) / n) * by - 0.5;
    const i = Math.floor(sx), j = Math.floor(sy), s = sx - i, t = sy - j;
    const w00 = (1 - s) * (1 - t), w10 = s * (1 - t), w01 = (1 - s) * t, w11 = s * t;
    const add = (cx: number, cy: number, w: number) => {
      if (cx < 0 || cy < 0 || cx >= width || cy >= height) return;
      const p = (cy * width + cx) * 4, f = w / (n * n);
      out[0] = out[0]! + f * data[p]!;
      out[1] = out[1]! + f * data[p + 1]!;
      out[2] = out[2]! + f * data[p + 2]!;
      out[3] = out[3]! + f * data[p + 3]!;
    };
    add(i, j, w00); add(i + 1, j, w10); add(i, j + 1, w01); add(i + 1, j + 1, w11);
  }
}

let cachedGround: { key: string; width: number; height: number; data: Uint8ClampedArray } | null = null;

async function loadGround(folder: string, photo: string, large: boolean): Promise<{ width: number; height: number; data: Uint8ClampedArray }> {
  const key = `${folder}|${photo}|${large}`;
  if (cachedGround?.key === key) return cachedGround;
  const bitmap = await loadBitmap(`${folder}/${photo}.jpg`);
  const by = large ? Math.sqrt(LARGE_PIXELS / (bitmap.width * bitmap.height)) : 1;
  const width = Math.round(bitmap.width * by), height = Math.round(bitmap.height * by);
  const canvas = new OffscreenCanvas(width, height), ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const data = ctx.getImageData(0, 0, width, height).data;
  if (large) {
    // Realistic sensor grain at 24 MP: inline PRNG matches `randomFrom(7)` without 72M closure calls.
    let state = 7;
    const nextRand = () => {
      state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
      const t = Math.imul(state ^ (state >>> 13), 0x297a2d39);
      return ((t ^ (t >>> 16)) >>> 0) / 4294967296;
    };
    for (let i = 0; i < data.length; i += 4) {
      const grain = (nextRand() + nextRand() + nextRand() - 1.5) * 3.4;
      data[i] = data[i]! + grain;
      data[i + 1] = data[i + 1]! + grain;
      data[i + 2] = data[i + 2]! + grain;
    }
  }
  cachedGround = { key, width, height, data };
  return cachedGround;
}

interface Placement {
  readonly cx: number;
  readonly cy: number;
  readonly by: number;
  readonly w: number;
  readonly h: number;
  readonly left: number;
  readonly top: number;
  readonly box: Box;
}

function placementOf(cutout: Cutout, width: number, height: number, cx: number, cy: number, by: number, one: MoveCase): Placement {
  const w = cutout.width * by, h = cutout.height * by;
  const left = cx - w / 2, top = cy - h / 2;
  const reachX = one.mount === 'stand'
    ? (one.long ? w * LONG_REACH : one.light === 'side' ? w * 1.15 : w * 0.72)
    : Math.max(w * 0.25, Math.max(w, h) * 0.20);
  const reachUp = one.mount === 'hang' ? Math.max(h * 0.15, Math.max(w, h) * 0.14) : 4;
  const reachDown = one.mount === 'stand'
    ? Math.max(12, h * 0.24 + w * 0.10)
    : Math.max(h * 0.26, Math.max(w, h) * 0.22);
  const box: Box = {
    x0: Math.max(0, Math.floor(left - reachX)),
    y0: Math.max(0, Math.floor(top - reachUp)),
    x1: Math.min(width, Math.ceil(left + w + reachX)),
    y1: Math.min(height, Math.ceil(top + h + reachDown)),
  };
  return { cx, cy, by, w, h, left, top, box };
}

/** Precomputes a soft blurred drop shadow field for hanging objects on a compact grid covering `place.box`. */
function hangingShadow(cutout: Cutout, place: Placement, one: MoveCase): { readonly scale: number; readonly gw: number; readonly gh: number; readonly data: Float32Array } {
  const { box, left, top, w, h, by } = place;
  const bw = box.x1 - box.x0, bh = box.y1 - box.y0;
  const scale = Math.max(1, Math.round(Math.max(bw, bh) / 260));
  const gw = Math.max(4, Math.ceil(bw / scale)), gh = Math.max(4, Math.ceil(bh / scale));
  const alpha = new Float32Array(gw * gh), px = new Float32Array(4);
  for (let gy = 0; gy < gh; gy += 1) for (let gx = 0; gx < gw; gx += 1) {
    const x = box.x0 + (gx + 0.5) * scale, y = box.y0 + (gy + 0.5) * scale;
    sampleCutout(cutout, (x - left) / by, (y - top) / by, scale / by, px);
    alpha[gy * gw + gx] = px[3]!;
  }
  const shift = (dxPx: number, dyPx: number): Float32Array => {
    const dx = dxPx / scale, dy = dyPx / scale, out = new Float32Array(gw * gh);
    for (let gy = 0; gy < gh; gy += 1) for (let gx = 0; gx < gw; gx += 1) {
      const sx = gx - dx, sy = gy - dy, ix = Math.floor(sx), iy = Math.floor(sy), fx = sx - ix, fy = sy - iy;
      const at = (u: number, v: number) => (u >= 0 && v >= 0 && u < gw && v < gh ? alpha[v * gw + u]! : 0);
      out[gy * gw + gx] = (at(ix, iy) * (1 - fx) + at(ix + 1, iy) * fx) * (1 - fy) + (at(ix, iy + 1) * (1 - fx) + at(ix + 1, iy + 1) * fx) * fy;
    }
    return out;
  };
  const dx = one.light === 'side' ? one.lightDir * 0.085 * w : 0;
  const dy = one.light === 'side' ? 0.075 * h : 0.095 * h;
  const rSoft = Math.max(1, Math.round((0.042 * Math.max(w, h)) / scale));
  const rTight = Math.max(1, Math.round((0.014 * Math.max(w, h)) / scale));
  const soft = boxBlur(shift(dx, dy), gw, gh, rSoft, 2);
  const tight = boxBlur(shift(dx * 0.35, dy * 0.35), gw, gh, rTight, 2);
  const out = new Float32Array(gw * gh);
  for (let i = 0; i < out.length; i += 1) out[i] = Math.min(0.62, Math.max(0.42 * soft[i]!, 0.50 * tight[i]!));
  return { scale, gw, gh, data: out };
}

/** Paints `cutout` + its shadow at `place` onto `target` (which covers `targetOrigin`, size `targetW x targetH`). */
function paintPlacement(
  ground: { width: number; height: number; data: Uint8ClampedArray },
  cutout: Cutout,
  place: Placement,
  one: MoveCase,
  gain: number,
  target: Uint8ClampedArray,
  targetBox: Box,
  thingMask: Float32Array | null,
  shadowMask: Float32Array | null,
): void {
  const tw = targetBox.x1 - targetBox.x0;
  const { box, left, top, w, h, by } = place;
  const foot = top + h * 0.965;
  const baseL = left + cutout.base[0] * w, baseR = left + cutout.base[1] * w;
  const baseMid = (baseL + baseR) / 2, baseHalf = Math.max(6, (baseR - baseL) * 0.54);
  const hang = one.mount === 'hang' ? hangingShadow(cutout, place, one) : null;
  const px = new Float32Array(4);

  const xStart = Math.max(box.x0, targetBox.x0), xEnd = Math.min(box.x1, targetBox.x1);
  const yStart = Math.max(box.y0, targetBox.y0), yEnd = Math.min(box.y1, targetBox.y1);
  for (let y = yStart; y < yEnd; y += 1) {
    for (let x = xStart; x < xEnd; x += 1) {
      let dark = 0;
      if (one.mount === 'stand') {
        const u2 = (x - baseMid) / baseHalf;
        const v2 = (y - foot) / Math.max(3, h * 0.028);
        const contact = 0.58 * ramp(1 - Math.hypot(u2, v2));
        if (one.long) {
          // Along the shade 0 at the base and 1 at its end: it climbs a little, widens and grows weaker.
          const s1 = ((x - baseMid) * one.lightDir) / (w * LONG_REACH), out = Math.max(0, s1);
          const v1 = (y - (foot - h * 0.12 * out)) / (h * (0.055 + 0.15 * out) + w * 0.03);
          dark = Math.max(contact, 0.46 * ramp((s1 + 0.16) / 0.16) * ramp(1 - out) * ramp(1.15 - Math.abs(v1)));
        } else if (one.light === 'side') {
          const u1 = (x - (baseMid + one.lightDir * w * 0.34)) / (w * 0.66);
          const v1 = (y - foot) / (h * 0.10 + w * 0.045);
          dark = Math.max(contact, 0.40 * ramp(1.04 - Math.hypot(u1, v1)));
        } else {
          const u1 = (x - baseMid) / (w * 0.56);
          const v1 = (y - foot) / (h * 0.08 + w * 0.035);
          dark = Math.max(contact, 0.36 * ramp(1.04 - Math.hypot(u1, v1)));
        }
      } else if (hang) {
        const gx = (x - box.x0) / hang.scale - 0.5, gy = (y - box.y0) / hang.scale - 0.5;
        const ix = Math.min(hang.gw - 1, Math.max(0, Math.floor(gx))), iy = Math.min(hang.gh - 1, Math.max(0, Math.floor(gy)));
        const ix1 = Math.min(hang.gw - 1, ix + 1), iy1 = Math.min(hang.gh - 1, iy + 1);
        const fx = Math.min(1, Math.max(0, gx - ix)), fy = Math.min(1, Math.max(0, gy - iy));
        const d0 = hang.data[iy * hang.gw + ix]! * (1 - fx) + hang.data[iy * hang.gw + ix1]! * fx;
        const d1 = hang.data[iy1 * hang.gw + ix]! * (1 - fx) + hang.data[iy1 * hang.gw + ix1]! * fx;
        dark = d0 * (1 - fy) + d1 * fy;
      }

      let a = 0;
      if (x >= left - 2 && x <= left + w + 2 && y >= top - 2 && y <= top + h + 2) {
        sampleCutout(cutout, (x - left) / by, (y - top) / by, 1 / by, px);
        a = px[3]!;
      } else {
        px[0] = 0; px[1] = 0; px[2] = 0; px[3] = 0;
      }
      if (a <= 0.002 && dark <= 0.003) continue;

      const gp = (y * ground.width + x) * 4;
      const tp = (y - targetBox.y0) * tw + (x - targetBox.x0);
      for (let c = 0; c < 3; c += 1) {
        target[tp * 4 + c] = toByteFast(LINEAR[ground.data[gp + c]!]! * (1 - dark) * (1 - a) + px[c]! * gain);
      }
      target[tp * 4 + 3] = 255;
      if (thingMask) thingMask[tp] = a;
      if (shadowMask) shadowMask[tp] = dark * (1 - a);
    }
  }
}

function cropRgba(ground: { width: number; data: Uint8ClampedArray }, box: Box): Uint8ClampedArray {
  const w = box.x1 - box.x0, h = box.y1 - box.y0, out = new Uint8ClampedArray(w * h * 4);
  for (let row = 0; row < h; row += 1) {
    const from = ((box.y0 + row) * ground.width + box.x0) * 4;
    out.set(ground.data.subarray(from, from + w * 4), row * w * 4);
  }
  return out;
}

/** Finds a guaranteed solid interior point on `thingA` (never inside a mug handle hole), in shares of full photo size. */
function solidClickPoint(thingA: Float32Array, union: Box, width: number, height: number): readonly [number, number] {
  const uw = union.x1 - union.x0, uh = union.y1 - union.y0;
  let sx = 0, sy = 0, count = 0;
  for (let y = 0; y < uh; y += 2) for (let x = 0; x < uw; x += 2) {
    if (thingA[y * uw + x]! >= 0.9) { sx += x; sy += y; count += 1; }
  }
  if (!count) return [(union.x0 + uw / 2) / width, (union.y0 + uh / 2) / height];
  const mx = Math.round(sx / count), my = Math.round(sy / count);
  // Confirm a 7x7 patch around the click is solid so a slight viewport rounding still lands inside.
  const isDeep = (x: number, y: number): boolean => {
    for (let dy = -3; dy <= 3; dy += 3) for (let dx = -3; dx <= 3; dx += 3) {
      const u = x + dx, v = y + dy;
      if (u < 0 || v < 0 || u >= uw || v >= uh || thingA[v * uw + u]! < 0.9) return false;
    }
    return true;
  };
  if (isDeep(mx, my)) return [(union.x0 + mx) / width, (union.y0 + my) / height];
  let bestX = mx, bestY = my, bestDist = Infinity;
  for (let y = 0; y < uh; y += 3) for (let x = 0; x < uw; x += 3) {
    if (!isDeep(x, y)) continue;
    const d = (x - mx) ** 2 + (y - my) ** 2;
    if (d < bestDist) { bestDist = d; bestX = x; bestY = y; }
  }
  return [(union.x0 + bestX) / width, (union.y0 + bestY) / height];
}

export async function buildMoveScene(folder: string, one: MoveCase): Promise<BuiltMoveScene> {
  const [ground, cutout] = await Promise.all([loadGround(folder, one.photo, one.large ?? false), cutoutOf(folder, one.thing)]);
  const { width, height } = ground;
  const byA = Math.sqrt((one.share * width * height) / (cutout.width * cutout.height * cutout.solid));
  const scaleRatio = one.scale ?? 1;
  const cxA = Math.round(one.from[0] * width), cyA = Math.round(one.from[1] * height);
  const placeA = placementOf(cutout, width, height, cxA, cyA, byA, one);

  const cxB = one.to === 'overlap-right'
    ? Math.round(cxA + 0.5 * placeA.w)
    : one.to === 'overlap-left'
      ? Math.round(cxA - 0.5 * placeA.w)
      : Math.round(one.to[0] * width);
  const cyB = typeof one.to === 'string' ? cyA : Math.round(one.to[1] * height);
  const placeB = placementOf(cutout, width, height, cxB, cyB, byA * scaleRatio, one);

  // Match the thing's brightness to the ground at Place A (and keep the same reflectance at Place B).
  let lightSum = 0, seen = 0;
  for (let y = Math.max(0, Math.floor(placeA.top)); y < Math.min(height, placeA.top + placeA.h); y += 7) {
    for (let x = Math.max(0, Math.floor(placeA.left)); x < Math.min(width, placeA.left + placeA.w); x += 7) {
      lightSum += LINEAR[ground.data[(y * width + x) * 4 + 1]!]!;
      seen += 1;
    }
  }
  const gain = Math.min(1.2, Math.max(0.32, ((lightSum / Math.max(1, seen)) / 0.35) ** 0.5));

  const pad = Math.round(28 + 0.25 * Math.max(placeA.w, placeA.h, placeB.w, placeB.h));
  const union: Box = {
    x0: Math.max(0, Math.min(placeA.box.x0, placeB.box.x0) - pad),
    y0: Math.max(0, Math.min(placeA.box.y0, placeB.box.y0) - pad),
    x1: Math.min(width, Math.max(placeA.box.x1, placeB.box.x1) + pad),
    y1: Math.min(height, Math.max(placeA.box.y1, placeB.box.y1) + pad),
  };
  const uw = union.x1 - union.x0, uh = union.y1 - union.y0;
  const groundRegion = cropRgba(ground, union);
  const sceneARegion = groundRegion.slice(), truthBRegion = groundRegion.slice();
  const thingA = new Float32Array(uw * uh), shadowA = new Float32Array(uw * uh);
  const thingB = new Float32Array(uw * uh), shadowB = new Float32Array(uw * uh);

  paintPlacement(ground, cutout, placeA, one, gain, sceneARegion, union, thingA, shadowA);
  paintPlacement(ground, cutout, placeB, one, gain, truthBRegion, union, thingB, shadowB);

  // Build full Scene A JPEG by compositing the compact Place A patch onto the full ground canvas.
  const canvas = new OffscreenCanvas(width, height), ctx = canvas.getContext('2d')!;
  ctx.putImageData(new ImageData(ground.data as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
  ctx.putImageData(new ImageData(sceneARegion as Uint8ClampedArray<ArrayBuffer>, uw, uh), union.x0, union.y0);
  const sceneAJpeg = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.96 })).arrayBuffer());
  canvas.width = 0; canvas.height = 0;

  return {
    width,
    height,
    sceneAJpeg,
    union,
    ground: groundRegion,
    sceneA: sceneARegion,
    truthB: truthBRegion,
    thingA,
    shadowA,
    thingB,
    shadowB,
    boxA: placeA.box,
    boxB: placeB.box,
    centerA: [cxA, cyA],
    centerB: [cxB, cyB],
    sizeA: [placeA.w, placeA.h],
    scaleRatio,
    clickA: solidClickPoint(thingA, union, width, height),
  };
}
