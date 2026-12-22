import { describe, expect, it, vi } from 'vitest';
import {
  analyseLightBackground,
  lightBackgroundSubjectMask,
  type LightBackgroundMask,
  type LightBackgroundReference,
  type LightBackgroundSample,
} from './lightBackground';
import {
  excludeFlatBackdropFromLettering,
  expandLightBackgroundMask
} from './lightBackgroundProduct';

// Frozen copy of main (17f1c164d9d7) for byte-identical verification.
const MAIN_BORDER_FRACTION = 0.06;
const MAIN_TEXTURE_LIMIT = 3;
const MAIN_CONNECTED_BACKDROP_FRACTION = 0.75;

function mainInBorder(x: number, y: number, width: number, height: number): boolean {
  return x < width * MAIN_BORDER_FRACTION || x >= width * (1 - MAIN_BORDER_FRACTION)
    || y < height * MAIN_BORDER_FRACTION || y >= height * (1 - MAIN_BORDER_FRACTION);
}

function mainHasSmoothConnectedBackdrop(
  { width, height }: LightBackgroundSample,
  candidates: readonly number[],
  matches: number,
  matchesTone: (offset: number) => boolean,
  lightness: (offset: number) => number,
): boolean {
  let grain = 0, pairs = 0;
  for (const offset of candidates) {
    if (!matchesTone(offset)) continue;
    const p = offset / 4;
    const below = offset + width * 4;
    if (p % width + 1 < width && matchesTone(offset + 4)) {
      grain += Math.abs(lightness(offset) - lightness(offset + 4));
      pairs++;
    }
    if (p + width < width * height && matchesTone(below)) {
      grain += Math.abs(lightness(offset) - lightness(below));
      pairs++;
    }
  }
  if (pairs === 0 || grain / pairs > MAIN_TEXTURE_LIMIT) return false;
  const size = width * height;
  const visited = new Uint8Array(size), queue = new Uint32Array(size);
  let tail = 0, largest = 0;
  const visit = (p: number) => {
    if (visited[p]) return;
    visited[p] = 1;
    if (matchesTone(p * 4)) queue[tail++] = p;
  };
  for (const offset of candidates) {
    tail = 0;
    visit(offset / 4);
    let borderCount = 0;
    for (let head = 0; head < tail; head++) {
      const p = queue[head]!, x = p % width;
      if (mainInBorder(x, (p - x) / width, width, height)) borderCount++;
      if (x > 0) visit(p - 1);
      if (x + 1 < width) visit(p + 1);
      if (p >= width) visit(p - width);
      if (p + width < size) visit(p + width);
    }
    if (borderCount + largest >= matches * MAIN_CONNECTED_BACKDROP_FRACTION) return true;
    largest = Math.max(largest, borderCount);
  }
  return false;
}

function mainAnalyseLightBackground(sample: LightBackgroundSample): LightBackgroundReference | null {
  const { width: w, height: h, data } = sample;
  if (!Number.isSafeInteger(w) || !Number.isSafeInteger(h) || w < 8 || h < 8 || data.length !== w * h * 4) return null;
  const neutralLight = (i: number) => {
    const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
    return data[i + 3] === 255 && Math.min(r, g, b) >= 205 && Math.max(r, g, b) - Math.min(r, g, b) <= 20;
  };
  const lightness = (i: number) => (data[i]! + data[i + 1]! + data[i + 2]!) / 3;
  const candidates: number[] = [];
  const bins = new Map<number, number>();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!mainInBorder(x, y, w, h)) continue;
    const i = (y * w + x) * 4;
    candidates.push(i);
    if (!neutralLight(i)) continue;
    const bin = Math.round(lightness(i) / 8);
    bins.set(bin, (bins.get(bin) ?? 0) + 1);
  }
  let mode = -1, count = 0;
  for (const [bin, n] of bins) if (n > count) { mode = bin; count = n; }
  if (mode < 0) return null;
  const matchesTone = (i: number) => neutralLight(i) && Math.abs(lightness(i) - mode * 8) <= 24;
  let rSum = 0, gSum = 0, bSum = 0, matches = 0, lightCount = 0, lightSum = 0, lightSquareSum = 0, textureSum = 0, textureCount = 0;
  const edges = [0, 0, 0, 0], totals = [0, 0, 0, 0];
  for (const i of candidates) {
    const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
    const light = lightness(i), neutral = neutralLight(i);
    const hit = neutral && Math.abs(light - mode * 8) <= 24;
    if (hit) { matches++; rSum += r; gSum += g; bSum += b; }
    if (neutral) {
      lightSum += light; lightSquareSum += light * light; lightCount++;
    }
    const p = i / 4, x = p % w, y = Math.floor(p / w);
    if (x + 1 < w) { textureSum += Math.abs(light - lightness(i + 4)); textureCount++; }
    if (y + 1 < h) { textureSum += Math.abs(light - lightness(i + w * 4)); textureCount++; }
    const at = [x < w * MAIN_BORDER_FRACTION, x >= w * (1 - MAIN_BORDER_FRACTION), y < h * MAIN_BORDER_FRACTION, y >= h * (1 - MAIN_BORDER_FRACTION)];
    for (let e = 0; e < 4; e++) if (at[e]) { totals[e]!++; if (hit) edges[e]!++; }
  }
  const fraction = matches / candidates.length;
  const variance = lightSquareSum / Math.max(1, lightCount) - (lightSum / Math.max(1, lightCount)) ** 2;
  if (variance > 144 || fraction < 0.7 || edges.filter((n, e) => n / totals[e]! >= 0.65).length < 3) return null;
  if (textureSum / Math.max(1, textureCount) > MAIN_TEXTURE_LIMIT
    && !mainHasSmoothConnectedBackdrop(sample, candidates, matches, matchesTone, lightness)) return null;
  return { rgb: [rSum / matches, gSum / matches, bSum / matches], borderFraction: fraction };
}

function mainLightBackgroundSubjectMask(
  sample: LightBackgroundSample,
  reference: LightBackgroundReference,
  cached?: LightBackgroundMask | null,
): LightBackgroundMask {
  const { width: w, height: h, data } = sample;
  const n = w * h, background = new Uint8Array(n), queue = new Uint32Array(n);
  let head = 0, tail = 0;
  const visit = (p: number) => {
    if (background[p]) return;
    const i = p * 4;
    if (data[i + 3] !== 255
      || Math.max(Math.abs(data[i]! - reference.rgb[0]), Math.abs(data[i + 1]! - reference.rgb[1]), Math.abs(data[i + 2]! - reference.rgb[2])) > 56
      || Math.max(data[i]!, data[i + 1]!, data[i + 2]!) - Math.min(data[i]!, data[i + 1]!, data[i + 2]!) > 25) return;
    background[p] = 1; queue[tail++] = p;
  };
  for (let x = 0; x < w; x++) { visit(x); visit((h - 1) * w + x); }
  for (let y = 1; y < h - 1; y++) { visit(y * w); visit(y * w + w - 1); }
  while (head < tail) {
    const p = queue[head++]!, x = p % w;
    if (x > 0) visit(p - 1);
    if (x < w - 1) visit(p + 1);
    if (p >= w) visit(p - w);
    if (p < n - w) visit(p + w);
  }
  const alpha = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    const distance = Math.max(Math.abs(data[i]! - reference.rgb[0]), Math.abs(data[i + 1]! - reference.rgb[1]), Math.abs(data[i + 2]! - reference.rgb[2]));
    const t = Math.max(0, Math.min(1, (distance - 40) / 16));
    alpha[p] = background[p] ? Math.round(255 * t * t * (3 - 2 * t)) : 255;
    if (cached && cached.alpha.length === cached.width * cached.height) {
      const x = Math.min(cached.width - 1, Math.floor((p % w + 0.5) * cached.width / w));
      const y = Math.min(cached.height - 1, Math.floor((Math.floor(p / w) + 0.5) * cached.height / h));
      alpha[p] = Math.max(alpha[p]!, cached.alpha[y * cached.width + x]!);
    }
  }
  return { width: w, height: h, alpha };
}

function mainExcludeFlatBackdropFromLettering(sample: LightBackgroundSample, lettering: Uint8Array): Uint8Array {
  if (lettering.length !== sample.width * sample.height) return lettering;
  const reference = mainAnalyseLightBackground(sample);
  if (!reference) return lettering;
  const foreground = mainLightBackgroundSubjectMask(sample, reference).alpha;
  const [red, green, blue] = reference.rgb;
  const refined = lettering.map((coverage, index) => {
    if (!coverage || foreground[index] !== 0) return coverage;
    const offset = index * 4;
    const sameTone = Math.abs(sample.data[offset]! - red) <= 2
      && Math.abs(sample.data[offset + 1]! - green) <= 2
      && Math.abs(sample.data[offset + 2]! - blue) <= 2;
    return sameTone ? 0 : coverage;
  });
  return refined.some(coverage => coverage > 0) ? refined : lettering;
}

function mainExpandLightBackgroundMask(
  mask: LightBackgroundMask,
  width: number,
  height: number,
  selection?: Readonly<{ width: number; height: number; data: Float32Array }> | null,
): Uint8Array {
  if (!selection && mask.width === width && mask.height === height) return mask.alpha.slice();
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const sy = Math.max(0, Math.min(mask.height - 1, (y + 0.5) * mask.height / height - 0.5));
    const y0 = Math.floor(sy), y1 = Math.min(mask.height - 1, y0 + 1), fy = sy - y0;
    for (let x = 0; x < width; x++) {
      const sx = Math.max(0, Math.min(mask.width - 1, (x + 0.5) * mask.width / width - 0.5));
      const x0 = Math.floor(sx), x1 = Math.min(mask.width - 1, x0 + 1), fx = sx - x0;
      const top = mask.alpha[y0 * mask.width + x0]! * (1 - fx) + mask.alpha[y0 * mask.width + x1]! * fx;
      const bottom = mask.alpha[y1 * mask.width + x0]! * (1 - fx) + mask.alpha[y1 * mask.width + x1]! * fx;
      const coverage = selection ? selection.data[Math.min(selection.height - 1, Math.floor((y + 0.5) * selection.height / height)) * selection.width
        + Math.min(selection.width - 1, Math.floor((x + 0.5) * selection.width / width))]! : 1;
      out[y * width + x] = Math.round((top * (1 - fy) + bottom * fy) * coverage);
    }
  }
  return out;
}

// Synthetic photo generators (no fixture files).
function makePlainPhoto(width: number, height: number, backdrop: readonly [number, number, number] = [248, 247, 246]): LightBackgroundSample {
  const data = new Uint8Array(width * height * 4);
  const x0 = Math.floor(width * 0.25), x1 = Math.floor(width * 0.75);
  const y0 = Math.floor(height * 0.2), y1 = Math.floor(height * 0.8);
  const lx0 = Math.floor(width * 0.45), lx1 = Math.floor(width * 0.55);
  const ly0 = Math.floor(height * 0.45), ly1 = Math.floor(height * 0.55);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      const inLabel = x >= lx0 && x < lx1 && y >= ly0 && y < ly1;
      const inSubject = x >= x0 && x < x1 && y >= y0 && y < y1;
      if (inLabel) {
        data[p] = 250; data[p + 1] = 249; data[p + 2] = 248; data[p + 3] = 255;
      } else if (inSubject) {
        data[p] = 45; data[p + 1] = 65; data[p + 2] = 120; data[p + 3] = 255;
      } else {
        data[p] = backdrop[0]; data[p + 1] = backdrop[1]; data[p + 2] = backdrop[2]; data[p + 3] = 255;
      }
    }
  }
  return { width, height, data };
}

function makeShadowPhoto(width: number, height: number): LightBackgroundSample {
  const data = new Uint8Array(width * height * 4);
  const cx = width * 0.5, cy = height * 0.5;
  const rInner = Math.min(width, height) * 0.22;
  const rOuter = Math.min(width, height) * 0.38;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      const dist = Math.hypot(x - cx, y - cy);
      if (dist < rInner) {
        data[p] = 60; data[p + 1] = 90; data[p + 2] = 140; data[p + 3] = 255;
      } else if (dist < rOuter) {
        // Smooth contact shadow sweeping across the 40..56 distance smoothstep ramp.
        const frac = (dist - rInner) / (rOuter - rInner);
        const v = Math.round(186 + frac * 62);
        data[p] = v; data[p + 1] = v; data[p + 2] = Math.min(255, v + 1); data[p + 3] = 255;
      } else {
        data[p] = 248; data[p + 1] = 248; data[p + 2] = 249; data[p + 3] = 255;
      }
    }
  }
  return { width, height, data };
}

function makeGradientPhoto(width: number, height: number): LightBackgroundSample {
  const data = new Uint8Array(width * height * 4);
  const x0 = Math.floor(width * 0.28), x1 = Math.floor(width * 0.72);
  const y0 = Math.floor(height * 0.2), y1 = Math.floor(height * 0.8);
  for (let y = 0; y < height; y++) {
    const v = Math.round(251 - 28 * y / Math.max(1, height - 1));
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      if (x >= x0 && x < x1 && y >= y0 && y < y1) {
        data[p] = 80; data[p + 1] = 110; data[p + 2] = 65; data[p + 3] = 255;
      } else {
        data[p] = v; data[p + 1] = Math.max(0, v - 1); data[p + 2] = v; data[p + 3] = 255;
      }
    }
  }
  return { width, height, data };
}

function makeDarkBackdropPhoto(width: number, height: number): LightBackgroundSample {
  return makePlainPhoto(width, height, [42, 44, 48]);
}

function makeBinTiePhoto(firstVal: number, secondVal: number): LightBackgroundSample {
  const width = 100, height = 100;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const v = y < 50 ? firstVal : secondVal;
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      data[p] = v; data[p + 1] = v; data[p + 2] = v; data[p + 3] = 255;
    }
  }
  return { width, height, data };
}

function makeTexturedFallbackPhoto(size: number): LightBackgroundSample {
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 255; data[i + 1] = 255; data[i + 2] = 255; data[i + 3] = 255;
  }
  const paint = (x0f: number, y0f: number, x1f: number, y1f: number, rgb: readonly [number, number, number]) => {
    const l = Math.round(x0f * size), t = Math.round(y0f * size);
    const r = Math.round(x1f * size), b = Math.round(y1f * size);
    for (let y = t; y < b; y++) for (let x = l; x < r; x++) {
      const p = (y * size + x) * 4;
      data[p] = rgb[0]; data[p + 1] = rgb[1]; data[p + 2] = rgb[2]; data[p + 3] = 255;
    }
  };
  paint(0.29, 0.025, 0.73, 0.84, [12, 97, 135]);
  for (const x of [0.30, 0.43, 0.56, 0.69]) paint(x, 0.84, x + 0.022, 1, [10, 60, 90]);
  for (const y of [0.95, 0.968, 0.986]) {
    for (let col = 0; col < 24; col++) {
      const x = 0.745 + col * 0.01;
      paint(x, y, x + 0.004, y + 0.009, [25, 25, 25]);
    }
  }
  return { width: size, height: size, data };
}

function makeHighFrontierCombPhoto(size: number): LightBackgroundSample {
  // Alternating vertical dark/white teeth with 2px pitch inside a white frame so BFS frontier
  // grows across many narrow corridors and forces ring-buffer queue growth.
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const p = (y * size + x) * 4;
      const inInterior = x >= 2 && x < size - 2 && y >= 2 && y < size - 2;
      const tooth = inInterior && (x % 2 === 1) && (y % 4 !== 0);
      const v = tooth ? 40 : 250;
      data[p] = v; data[p + 1] = v; data[p + 2] = v; data[p + 3] = 255;
    }
  }
  return { width: size, height: size, data };
}

function makeSpiralLabyrinthPhoto(size: number): LightBackgroundSample {
  // Concentric walls with alternating gaps force deep U-turns in all four flood-fill directions.
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 248; data[i + 1] = 248; data[i + 2] = 248; data[i + 3] = 255;
  }
  for (let ring = 4; ring < size / 2 - 4; ring += 4) {
    const lo = ring, hi = size - 1 - ring;
    for (let t = lo; t <= hi; t++) {
      for (const [x, y] of [[t, lo], [t, hi], [lo, t], [hi, t]] as const) {
        const p = (y * size + x) * 4;
        data[p] = 50; data[p + 1] = 70; data[p + 2] = 110;
      }
    }
    // Carve one gap per ring on alternating sides.
    const side = (ring / 4) % 4;
    const gx = side === 0 ? lo + 2 : side === 1 ? hi : side === 2 ? hi - 2 : lo;
    const gy = side === 0 ? lo : side === 1 ? lo + 2 : side === 2 ? hi : hi - 2;
    const gp = (gy * size + gx) * 4;
    data[gp] = 248; data[gp + 1] = 248; data[gp + 2] = 248;
  }
  return { width: size, height: size, data };
}

function makePercolationNoisePhoto(size: number): LightBackgroundSample {
  // Deterministic 58%-open pseudo-random speckle mixing flat backdrop, 40..56 ramp, and dark walls.
  const data = new Uint8Array(size * size * 4);
  let state = 0x12345678;
  for (let p = 0; p < size * size; p++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const bucket = state % 100;
    const v = bucket < 48 ? 248 : bucket < 58 ? 196 + (state % 16) : 60;
    const i = p * 4;
    data[i] = v; data[i + 1] = v; data[i + 2] = v; data[i + 3] = 255;
  }
  return { width: size, height: size, data };
}

function assertExactReference(actual: LightBackgroundReference | null, expected: LightBackgroundReference | null) {
  if (expected === null) {
    expect(actual).toBeNull();
    return;
  }
  expect(actual).not.toBeNull();
  expect(Object.is(actual!.rgb[0], expected.rgb[0])).toBe(true);
  expect(Object.is(actual!.rgb[1], expected.rgb[1])).toBe(true);
  expect(Object.is(actual!.rgb[2], expected.rgb[2])).toBe(true);
  expect(Object.is(actual!.borderFraction, expected.borderFraction)).toBe(true);
}

function assertExactBytes(actual: Uint8Array, expected: Uint8Array) {
  expect(actual.length).toBe(expected.length);
  expect(Buffer.compare(actual, expected)).toBe(0);
}

function trackAllocations<T>(frameSize: number, fn: () => T): {
  result: T;
  uint8Count: number;
  uint8Bytes: number;
  uint8FullFrameCount: number;
  uint32Count: number;
  uint32Bytes: number;
  mapCount: number;
  arrayPushCalls: number;
  arrayFilterCalls: number;
} {
  const OrigUint8 = globalThis.Uint8Array;
  const OrigUint32 = globalThis.Uint32Array;
  const OrigMap = globalThis.Map;
  const origPush = Array.prototype.push;
  const origFilter = Array.prototype.filter;

  let uint8Count = 0;
  let uint8Bytes = 0;
  let uint8FullFrameCount = 0;
  let uint32Count = 0;
  let uint32Bytes = 0;
  let mapCount = 0;
  let arrayPushCalls = 0;
  let arrayFilterCalls = 0;

  globalThis.Uint8Array = new Proxy(OrigUint8, {
    construct(_target, args) {
      const inst = Reflect.construct(OrigUint8, args, OrigUint8) as Uint8Array;
      uint8Count++;
      uint8Bytes += inst.byteLength;
      if (inst.byteLength === frameSize) uint8FullFrameCount++;
      return inst;
    },
  });
  globalThis.Uint32Array = new Proxy(OrigUint32, {
    construct(_target, args) {
      const inst = Reflect.construct(OrigUint32, args, OrigUint32) as Uint32Array;
      uint32Count++;
      uint32Bytes += inst.byteLength;
      return inst;
    },
  });
  globalThis.Map = new Proxy(OrigMap, {
    construct(_target, args) {
      mapCount++;
      return Reflect.construct(OrigMap, args, OrigMap) as Map<unknown, unknown>;
    },
  });
  Array.prototype.push = new Proxy(origPush, {
    apply(target, thisArg, argArray) {
      arrayPushCalls++;
      return Reflect.apply(target, thisArg, argArray);
    },
  });
  Array.prototype.filter = new Proxy(origFilter, {
    apply(target, thisArg, argArray) {
      arrayFilterCalls++;
      return Reflect.apply(target, thisArg, argArray);
    },
  });

  try {
    const result = fn();
    return {
      result,
      uint8Count,
      uint8Bytes,
      uint8FullFrameCount,
      uint32Count,
      uint32Bytes,
      mapCount,
      arrayPushCalls,
      arrayFilterCalls,
    };
  } finally {
    globalThis.Uint8Array = OrigUint8;
    globalThis.Uint32Array = OrigUint32;
    globalThis.Map = OrigMap;
    Array.prototype.push = origPush;
    Array.prototype.filter = origFilter;
  }
}

describe('lightBackground byte-identity against frozen main', () => {
  it('integer tone window and bin index match floating-point lightness for all uint8 sums', () => {
    for (let sum = 0; sum <= 765; sum++) {
      expect(Math.round(sum / 24)).toBe(Math.round((sum / 3) / 8));
      for (let mode = 0; mode <= 32; mode++) {
        const expected = Math.abs(sum / 3 - mode * 8) <= 24;
        const actual = Math.abs(sum - mode * 24) <= 72;
        expect(actual).toBe(expected);
      }
    }
  });

  const cases: readonly { name: string; sample: () => LightBackgroundSample }[] = [
    { name: 'plain-white', sample: () => makePlainPhoto(120, 90, [255, 255, 255]) },
    { name: 'plain-offwhite', sample: () => makePlainPhoto(120, 90, [248, 247, 246]) },
    { name: 'plain-cool-grey', sample: () => makePlainPhoto(120, 90, [218, 220, 219]) },
    { name: 'plain-clamped-array', sample: () => { const s = makePlainPhoto(81, 63); return { width: s.width, height: s.height, data: new Uint8ClampedArray(s.data) }; } },
    { name: 'shadow-ramp', sample: () => makeShadowPhoto(160, 120) },
    { name: 'gradient-sweep', sample: () => makeGradientPhoto(140, 100) },
    { name: 'dark-backdrop', sample: () => makeDarkBackdropPhoto(120, 90) },
    { name: 'colored-backdrop', sample: () => makePlainPhoto(80, 60, [235, 220, 180]) },
    { name: 'translucent', sample: () => ({ width: 40, height: 40, data: new Uint8Array(40 * 40 * 4).fill(128) }) },
    { name: 'tiny-8x8', sample: () => makePlainPhoto(8, 8, [250, 250, 250]) },
    { name: 'tiny-9x11', sample: () => makePlainPhoto(9, 11, [245, 246, 244]) },
    { name: 'tiny-17x17', sample: () => makePlainPhoto(17, 17, [240, 240, 240]) },
    { name: 'tiny-25x19', sample: () => makeGradientPhoto(25, 19) },
    { name: 'too-small-7x8', sample: () => ({ width: 7, height: 8, data: new Uint8Array(7 * 8 * 4).fill(255) }) },
    { name: 'bin-tie-high-first', sample: () => makeBinTiePhoto(248, 240) },
    { name: 'bin-tie-low-first', sample: () => makeBinTiePhoto(240, 248) },
    { name: 'texture-fallback-128', sample: () => makeTexturedFallbackPhoto(128) },
    { name: 'split-backdrop-256', sample: () => {
      const s = makePlainPhoto(256, 256, [255, 255, 255]);
      for (let y = 0; y < 256; y++) for (let x = 96; x < 160; x++) {
        const p = (y * 256 + x) * 4;
        s.data[p] = 12; s.data[p + 1] = 97; s.data[p + 2] = 135; s.data[p + 3] = 255;
      }
      return s;
    } },
    { name: 'repeated-seams-rejected', sample: () => {
      const s = makePlainPhoto(128, 128, [246, 246, 246]);
      for (let i = 0; i < s.data.length; i += 4) { s.data[i] = 246; s.data[i + 1] = 246; s.data[i + 2] = 246; s.data[i + 3] = 255; }
      for (let row = 1; row < 16; row++) {
        const y = Math.round(row * 128 / 16);
        for (let x = 0; x < 128; x++) {
          const p = (y * 128 + x) * 4;
          s.data[p] = 100; s.data[p + 1] = 100; s.data[p + 2] = 100;
        }
      }
      return s;
    } },
    { name: 'checkerboard-rejected', sample: () => {
      const data = new Uint8Array(128 * 128 * 4);
      for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
        const v = (x + y) % 2 === 0 ? 248 : 236;
        const p = (y * 128 + x) * 4;
        data[p] = v; data[p + 1] = v; data[p + 2] = v; data[p + 3] = 255;
      }
      return { width: 128, height: 128, data };
    } },
    { name: 'adversarial-comb-256', sample: () => makeHighFrontierCombPhoto(256) },
    { name: 'large-2000x2000-plain', sample: () => makePlainPhoto(2000, 2000, [242, 242, 242]) },
    { name: 'large-2000x2000-shadow', sample: () => makeShadowPhoto(2000, 2000) },
    { name: 'large-2000x2000-gradient', sample: () => makeGradientPhoto(2000, 2000) },
    { name: 'large-2000x2000-dark', sample: () => makeDarkBackdropPhoto(2000, 2000) },
  ];

  it.each(cases)('matches main byte-for-byte on $name', ({ sample: build }) => {
    const sample = build();
    const expectedRef = mainAnalyseLightBackground(sample);
    const actualRef = analyseLightBackground(sample);
    assertExactReference(actualRef, expectedRef);

    if (expectedRef) {
      const expectedMask = mainLightBackgroundSubjectMask(sample, expectedRef);
      const actualMask = lightBackgroundSubjectMask(sample, actualRef!);
      expect(actualMask.width).toBe(expectedMask.width);
      expect(actualMask.height).toBe(expectedMask.height);
      assertExactBytes(actualMask.alpha, expectedMask.alpha);
    }
  });

  it('matches main byte-for-byte for cached cutout merge (same-size, resized, and empty)', () => {
    const sample = makeShadowPhoto(120, 90);
    const ref = analyseLightBackground(sample)!;

    const sameCached = new Uint8Array(120 * 90);
    for (let i = 0; i < sameCached.length; i += 37) sameCached[i] = (i * 13) & 255;
    assertExactBytes(
      lightBackgroundSubjectMask(sample, ref, { width: 120, height: 90, alpha: sameCached }).alpha,
      mainLightBackgroundSubjectMask(sample, ref, { width: 120, height: 90, alpha: sameCached }).alpha,
    );

    const smallCached = new Uint8Array(31 * 23);
    for (let i = 0; i < smallCached.length; i++) smallCached[i] = (i * 29) & 255;
    assertExactBytes(
      lightBackgroundSubjectMask(sample, ref, { width: 31, height: 23, alpha: smallCached }).alpha,
      mainLightBackgroundSubjectMask(sample, ref, { width: 31, height: 23, alpha: smallCached }).alpha,
    );

    assertExactBytes(
      lightBackgroundSubjectMask(sample, ref, { width: 0, height: 0, alpha: new Uint8Array(0) }).alpha,
      mainLightBackgroundSubjectMask(sample, ref, { width: 0, height: 0, alpha: new Uint8Array(0) }).alpha,
    );
  });

  it('matches main byte-for-byte on adversarial flood-fill topologies (spiral, percolation noise, 1D strips)', () => {
    const ref: LightBackgroundReference = { rgb: [248, 248, 248], borderFraction: 1 };
    for (const sample of [
      makeSpiralLabyrinthPhoto(128),
      makePercolationNoisePhoto(256),
      { width: 1, height: 1, data: new Uint8Array([248, 248, 248, 255]) },
      { width: 1, height: 64, data: new Uint8Array(64 * 4).fill(248).map((v, i) => (i % 4 === 3 ? 255 : v)) },
      { width: 64, height: 1, data: new Uint8Array(64 * 4).fill(248).map((v, i) => (i % 4 === 3 ? 255 : v)) },
    ]) {
      assertExactBytes(
        lightBackgroundSubjectMask(sample, ref).alpha,
        mainLightBackgroundSubjectMask(sample, ref).alpha,
      );
    }
  });

  it('matches main byte-for-byte for excludeFlatBackdropFromLettering and expandLightBackgroundMask', () => {
    const sample = makePlainPhoto(128, 96, [250, 249, 248]);
    const partial = new Uint8Array(128 * 96);
    partial[0] = 255; // backdrop same tone -> cleared
    partial[48 * 128 + 64] = 200; // subject -> kept
    partial[5 * 128 + 5] = 180; // backdrop same tone -> cleared
    assertExactBytes(
      excludeFlatBackdropFromLettering(sample, partial),
      mainExcludeFlatBackdropFromLettering(sample, partial),
    );

    // All lettering on flat backdrop -> must return exact original lettering reference.
    const allBackdrop = new Uint8Array(128 * 96);
    allBackdrop[0] = 255;
    allBackdrop[1] = 128;
    expect(excludeFlatBackdropFromLettering(sample, allBackdrop)).toBe(allBackdrop);
    expect(mainExcludeFlatBackdropFromLettering(sample, allBackdrop)).toBe(allBackdrop);

    const ref = analyseLightBackground(sample)!;
    const mask = lightBackgroundSubjectMask(sample, ref);
    const selection = { width: 40, height: 30, data: new Float32Array(40 * 30).map((_, i) => (i % 17) / 16) };
    assertExactBytes(expandLightBackgroundMask(mask, 128, 96), mainExpandLightBackgroundMask(mask, 128, 96));
    assertExactBytes(expandLightBackgroundMask(mask, 320, 210), mainExpandLightBackgroundMask(mask, 320, 210));
    assertExactBytes(expandLightBackgroundMask(mask, 320, 210, selection), mainExpandLightBackgroundMask(mask, 320, 210, selection));
    assertExactBytes(expandLightBackgroundMask(mask, 47, 33, selection), mainExpandLightBackgroundMask(mask, 47, 33, selection));
  });
});

describe('lightBackground allocation & loop-overhead guards (audit finding 2)', () => {
  it('analyseLightBackground performs zero boxed candidates.push, zero edges.filter, and zero Map allocations', () => {
    const sample = makePlainPhoto(2000, 2000, [242, 242, 242]);
    const tracked = trackAllocations(sample.width * sample.height, () => analyseLightBackground(sample));
    expect(tracked.result).not.toBeNull();
    expect(tracked.arrayPushCalls).toBe(0);
    expect(tracked.arrayFilterCalls).toBe(0);
    expect(tracked.mapCount).toBe(0);
  });

  it('hasSmoothConnectedBackdrop avoids boxed candidates and full-frame Uint32Array queue', () => {
    const sample = makeTexturedFallbackPhoto(256);
    const tracked = trackAllocations(sample.width * sample.height, () => analyseLightBackground(sample));
    expect(tracked.result).not.toBeNull();
    expect(tracked.arrayPushCalls).toBe(0);
    expect(tracked.uint32Bytes).toBeLessThan(sample.width * sample.height * 4);
  });

  it('lightBackgroundSubjectMask allocates one full-frame Uint8Array and a bounded BFS queue on 2000x2000', () => {
    const sample = makePlainPhoto(2000, 2000, [242, 242, 242]);
    const ref = analyseLightBackground(sample)!;
    const framePixels = sample.width * sample.height;
    const tracked = trackAllocations(framePixels, () => lightBackgroundSubjectMask(sample, ref));
    expect(tracked.result.alpha.length).toBe(framePixels);
    expect(tracked.uint8FullFrameCount).toBe(1);
    expect(tracked.uint32Bytes).toBeLessThanOrEqual(256 * 1024);
    expect(tracked.uint8Bytes + tracked.uint32Bytes).toBeLessThanOrEqual(framePixels + 256 * 1024);
  });

  it('excludeFlatBackdropFromLettering uses plain loops instead of Uint8Array.prototype.map/some', () => {
    const sample = makePlainPhoto(256, 256, [250, 249, 248]);
    const lettering = new Uint8Array(256 * 256);
    lettering[0] = 255;
    lettering[128 * 256 + 128] = 255;
    const mapSpy = vi.spyOn(Uint8Array.prototype, 'map');
    const someSpy = vi.spyOn(Uint8Array.prototype, 'some');
    try {
      const out = excludeFlatBackdropFromLettering(sample, lettering);
      expect(out[0]).toBe(0);
      expect(out[128 * 256 + 128]).toBe(255);
      expect(mapSpy).toHaveBeenCalledTimes(0);
      expect(someSpy).toHaveBeenCalledTimes(0);
    } finally {
      mapSpy.mockRestore();
      someSpy.mockRestore();
    }
  });
});
