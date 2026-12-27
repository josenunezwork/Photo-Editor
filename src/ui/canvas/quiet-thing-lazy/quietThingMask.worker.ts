/**
 * Quiet a Thing's mask at the photo's own size, away from the page: the small outline enlarged, and along it every pixel
 * told by its own color whether it is the thing or what stands round it. So no loud hairline stays, and nothing beside
 * the thing changes.
 */

export interface QuietFaceBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly maskW: number;
  readonly maskH: number;
  readonly maskAlpha: Uint8Array;
}

export interface QuietMaskWorkerRequest {
  readonly width: number;
  readonly height: number;
  /** The photo at that size, or null when it cannot be read: the edge is then as soft as the small outline. */
  readonly rgba: Uint8Array | null;
  /** The small outline ({@link SPARED} on the skin and hair of who wears it), and the photo as small as it. */
  readonly seed: Uint8Array;
  readonly seedRgba: Uint8Array;
  readonly seedWidth: number;
  readonly seedHeight: number;
  readonly faces: readonly QuietFaceBox[];
}

export type QuietMaskWorkerResponse =
  | { readonly ok: true; readonly masks: readonly Uint8Array[] }
  | { readonly ok: false; readonly error: string };

/** In a small outline: not the thing, and to be left alone more strictly than what else stands round it. */
export const SPARED = 1;

/** How far from the small outline, in its pixels, the true edge may lie, and how far colors are looked for. */
const BAND = 3;
const AROUND = 7;
/** What light counts beside color, for each of the three channels. */
const LIGHT = 0.12;

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

/** Whether each cell keeps its side (`inside` or not) `by` cells round itself. */
function sureOf(solid: Uint8Array, w: number, h: number, by: number): Uint8Array {
  let from = solid;
  for (let step = 0; step < by; step += 1) {
    const next = from.slice();
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = y * w + x;
        if (from[i] && ((x > 0 && !from[i - 1]) || (x + 1 < w && !from[i + 1]) || (y > 0 && !from[i - w]) || (y + 1 < h && !from[i + w]))) next[i] = 0;
      }
    }
    from = next;
  }
  return from;
}

/** The mean color round each cell of those marked in `side`, the sure ones far before the others; four numbers a cell. */
function meansRound(rgba: Uint8Array, stride: number, x0: number, y0: number, w: number, h: number, side: Uint8Array, sure: Uint8Array): Float32Array {
  const pass = new Float32Array(w * h * 4);
  const out = new Float32Array(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    if (!side[i]) continue;
    const weight = sure[i] ? 1 : 0.02;
    const o = ((y0 + Math.floor(i / w)) * stride + x0 + (i % w)) * 4;
    for (let k = 0; k < 3; k += 1) pass[i * 4 + k] = rgba[o + k]! * weight;
    pass[i * 4 + 3] = weight;
  }
  const slide = (from: Float32Array, to: Float32Array, lines: number, length: number, line: number, step: number) => {
    for (let l = 0; l < lines; l += 1) {
      for (let k = 0; k < 4; k += 1) {
        let sum = 0;
        for (let n = -AROUND; n < length; n += 1) {
          if (n + AROUND < length) sum += from[(l * line + (n + AROUND) * step) * 4 + k]!;
          if (n - AROUND - 1 >= 0) sum -= from[(l * line + (n - AROUND - 1) * step) * 4 + k]!;
          if (n >= 0) to[(l * line + n * step) * 4 + k] = sum;
        }
      }
    }
  };
  const across = new Float32Array(pass.length);
  slide(pass, across, h, w, w, 1);
  slide(across, out, w, h, 1, w);
  for (let i = 0; i < w * h; i += 1) {
    const weight = out[i * 4 + 3]!;
    if (weight > 0.015) for (let k = 0; k < 3; k += 1) out[i * 4 + k]! /= weight;
    else out[i * 4 + 3] = 0;
  }
  return out;
}

export function finishQuietMask(req: QuietMaskWorkerRequest): Uint8Array {
  const { width: w, height: h, rgba, seed, seedRgba, seedWidth: sw, seedHeight: sh, faces } = req;
  const out = new Uint8Array(w * h);
  let minX = sw, maxX = -1, minY = sh, maxY = -1;
  for (let i = 0; i < seed.length; i += 1) {
    if (seed[i]! < 8) continue;
    const x = i % sw, y = (i - x) / sw;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  if (maxX < 0) return out;

  // The part of the small photo that matters.
  const pad = BAND + AROUND + 2;
  const cx = Math.max(0, minX - pad), cy = Math.max(0, minY - pad);
  const cw = Math.min(sw, maxX + pad + 1) - cx, ch = Math.min(sh, maxY + pad + 1) - cy;
  const inside = new Uint8Array(cw * ch), outside = new Uint8Array(cw * ch);
  for (let i = 0; i < cw * ch; i += 1) {
    const on = seed[(cy + Math.floor(i / cw)) * sw + cx + (i % cw)]! >= 128;
    inside[i] = on ? 1 : 0;
    outside[i] = on ? 0 : 1;
  }
  const thing = meansRound(seedRgba, sw, cx, cy, cw, ch, inside, sureOf(inside, cw, ch, 2));
  const round = meansRound(seedRgba, sw, cx, cy, cw, ch, outside, sureOf(outside, cw, ch, 2));
  const deep = sureOf(inside, cw, ch, BAND), far = sureOf(outside, cw, ch, BAND);

  const x0 = Math.floor((cx * w) / sw), x1 = Math.min(w, Math.ceil(((cx + cw) * w) / sw));
  const y0 = Math.floor((cy * h) / sh), y1 = Math.min(h, Math.ceil(((cy + ch) * h) / sh));
  for (let y = y0; y < y1; y += 1) {
    const v = clamp(((y + 0.5) * sh) / h - 0.5 - cy, 0, ch - 1);
    const v0 = Math.floor(v), v1 = Math.min(ch - 1, v0 + 1), fv = v - v0;
    const cellRow = clamp(Math.floor(((y + 0.5) * sh) / h) - cy, 0, ch - 1) * cw;
    for (let x = x0; x < x1; x += 1) {
      const cell = cellRow + clamp(Math.floor(((x + 0.5) * sw) / w) - cx, 0, cw - 1);
      if (far[cell]) continue;
      if (deep[cell]) { out[y * w + x] = 255; continue; }
      const u = clamp(((x + 0.5) * sw) / w - 0.5 - cx, 0, cw - 1);
      const u0 = Math.floor(u), u1 = Math.min(cw - 1, u0 + 1), fu = u - u0;
      const at = (a: number, b: number) => seed[(cy + b) * sw + cx + a]!;
      const soft = (at(u0, v0) * (1 - fu) + at(u1, v0) * fu) * (1 - fv) + (at(u0, v1) * (1 - fu) + at(u1, v1) * fu) * fv;
      let share = soft / 255;
      const c = cell * 4;
      if (rgba && thing[c + 3] && round[c + 3]) {
        const o = (y * w + x) * 4;
        // Color before light: a lit seam is brighter than the thing, and still of its color.
        const dr = thing[c]! - round[c]!, dg = thing[c + 1]! - round[c + 1]!, db = thing[c + 2]! - round[c + 2]!;
        const pr = rgba[o]! - round[c]!, pg = rgba[o + 1]! - round[c + 1]!, pb = rgba[o + 2]! - round[c + 2]!;
        const warm = dr - dg, sunny = (dr + dg) / 2 - db, light = (dr + dg + db) * LIGHT;
        const apart = warm * warm + sunny * sunny + light * light;
        const along = (pr - pg) * warm + ((pr + pg) / 2 - pb) * sunny + (pr + pg + pb) * LIGHT * light;
        const [from, over] = seed[(cy + Math.floor(cell / cw)) * sw + cx + (cell % cw)] === SPARED ? [0.4, 0.3] : [0.05, 0.25];
        // A pixel with only some of the thing's color in it is changed whole: half changed, it would still be a line.
        const told = apart > 0 ? clamp((along / apart - from) / over, 0, 1) : 0;
        // Where thing and surroundings look alike the small outline knows better.
        const trust = clamp((Math.sqrt(apart) - 18) / 30, 0, 1);
        share = share * (1 - trust) + told * trust;
      }
      out[y * w + x] = Math.round(share * 255);
    }
  }

  for (const face of faces) {
    const fx0 = clamp(Math.floor(face.x) - 2, 0, w), fx1 = clamp(Math.ceil(face.x + face.w) + 2, 0, w);
    const fy0 = clamp(Math.floor(face.y) - 2, 0, h), fy1 = clamp(Math.ceil(face.y + face.h) + 2, 0, h);
    for (let y = fy0; y < fy1; y += 1) {
      const row = clamp(Math.floor(((y - face.y) / Math.max(1, face.h)) * face.maskH), 0, face.maskH - 1) * face.maskW;
      for (let x = fx0; x < fx1; x += 1) {
        const f = face.maskAlpha[row + clamp(Math.floor(((x - face.x) / Math.max(1, face.w)) * face.maskW), 0, face.maskW - 1)] ?? 0;
        if (f >= 32) out[y * w + x] = Math.round(out[y * w + x]! * Math.max(0, 1 - f / 128));
      }
    }
  }
  return out;
}

if (typeof self !== 'undefined' && typeof document === 'undefined' && typeof (self as unknown as Worker).postMessage === 'function') {
  const scope = self as unknown as DedicatedWorkerGlobalScope;
  scope.onmessage = ({ data: { seeds, ...rest } }: MessageEvent<Omit<QuietMaskWorkerRequest, 'seed'> & { readonly seeds: readonly Uint8Array[] }>) => {
    try {
      const masks = seeds.map((seed) => finishQuietMask({ ...rest, seed }));
      scope.postMessage({ ok: true, masks } satisfies QuietMaskWorkerResponse, masks.map((mask) => mask.buffer));
    } catch (error) {
      scope.postMessage({ ok: false, error: error instanceof Error ? error.message : 'mask-finish-failed' } satisfies QuietMaskWorkerResponse);
    }
  };
}
