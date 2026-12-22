// A cut-out from the caller's own mask (--mask-dir). The mask is the matte: it is not segmented again, closed, grown,
// shrunk or matted. Only the color of half-transparent edge pixels is worked out, so the old backdrop does not show.
import { parse } from 'node:path';

import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';

const LINEAR = Float64Array.from({ length: 256 }, (_, i) => srgbToLinearChannel(i / 255));
/** Below this alpha the unmixed color is mostly noise, so it leans on the nearest solid product pixel. */
const LOW_ALPHA = 0.25;

/** The mask file for one photo, or why none can be chosen. */
export interface MaskChoice { readonly name: string | null; readonly conflict?: string }

/**
 * Finds each photo's mask by name in the folder listing. Asking the disk instead would let `Mug.jpg` take the mask of
 * `mug.png` where names ignore case, and output stems (`a b` and `a_b` both give `a_b`) would cross the same way.
 */
export function chooseMasks(photos: ReadonlyMap<string, string>, listing: readonly string[]): Map<string, MaskChoice> {
  const names = new Map([...photos.keys()].map(file => [file, parse(file).name]));
  const claims = new Map<string, string[]>(), out = new Map<string, MaskChoice>();
  for (const [file, stem] of photos) {
    const name = names.get(file)!, shared = [...names].some(([other, value]) => other !== file && value.toLowerCase() === name.toLowerCase());
    const wanted = shared && stem !== name ? [stem, name] : [name, stem];
    const found = wanted.map(value => value + '.png').find(value => listing.includes(value))
      ?? wanted.map(value => listing.find(entry => entry.toLowerCase() === value.toLowerCase() + '.png')).find(Boolean);
    out.set(file, { name: found ?? null });
    if (found) claims.set(found, [...claims.get(found) ?? [], file]);
  }
  for (const [mask, files] of claims) if (files.length > 1) {
    const own = files.filter(file => names.get(file) + '.png' === mask);
    for (const file of files) if (own.length !== 1) {
      out.set(file, { name: null, conflict: `mask ${mask} fits more than one photo; name it by the photo's SHA-256` });
    } else if (file !== own[0]) out.set(file, { name: null });
  }
  return out;
}

export interface SuppliedCutout {
  readonly alpha: Float32Array;
  /** RGB. A pixel the mask marks fully (255) keeps the photo's bytes. */
  readonly foreground: Uint8Array;
}

/** Gaussian-like (two box passes) softening of the mask edge, `px` source pixels wide. */
function feathered(mask: Uint8Array, width: number, height: number, px: number): Float32Array {
  let plane = Float32Array.from(mask, value => value / 255);
  for (let pass = 0; pass < 2; pass++) for (const [count, length, step, stride] of [[height, width, 1, width], [width, height, width, 1]] as const) {
    const out = new Float32Array(plane.length);
    for (let line = 0; line < count; line++) {
      const base = line * stride;
      for (let at = 0; at < length; at++) {
        let sum = 0;
        for (let d = -px; d <= px; d++) sum += plane[base + Math.max(0, Math.min(length - 1, at + d)) * step]!;
        out[base + at * step] = sum / (2 * px + 1);
      }
    }
    plane = out;
  }
  return plane.map(value => value > 1 - 1e-4 ? 1 : value < 1e-4 ? 0 : value);
}

/** For each pixel, the index of a near pixel where `known` holds (two chamfer passes), or -1. */
function nearestKnown(known: (index: number) => boolean, width: number, height: number): Int32Array {
  const n = width * height, near = new Int32Array(n).fill(-1), distance = new Float64Array(n).fill(Infinity);
  for (let i = 0; i < n; i++) if (known(i)) { near[i] = i; distance[i] = 0; }
  const pull = (i: number, x: number, y: number, dx: number, dy: number) => {
    const nx = x + dx, ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= width || ny >= height) return;
    const origin = near[ny * width + nx]!;
    if (origin < 0) return;
    const ox = origin % width, d = (x - ox) ** 2 + (y - (origin - ox) / width) ** 2;
    if (d < distance[i]!) { distance[i] = d; near[i] = origin; }
  };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    if (distance[i]) { pull(i, x, y, -1, 0); pull(i, x, y, 0, -1); pull(i, x, y, -1, -1); pull(i, x, y, 1, -1); }
  }
  for (let y = height - 1; y >= 0; y--) for (let x = width - 1; x >= 0; x--) {
    const i = y * width + x;
    if (distance[i]) { pull(i, x, y, 1, 0); pull(i, x, y, 0, 1); pull(i, x, y, 1, 1); pull(i, x, y, -1, 1); }
  }
  return near;
}

export function suppliedCutout(rgba: Uint8Array, mask: Uint8Array, width: number, height: number, featherPx = 0): SuppliedCutout {
  const n = width * height;
  const alpha = featherPx ? feathered(mask, width, height, featherPx) : Float32Array.from(mask, value => value / 255);
  const foreground = new Uint8Array(n * 3);
  let soft = false;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) foreground[i * 3 + c] = rgba[i * 4 + c]!;
    if (alpha[i]! > 0 && alpha[i]! < 1) soft = true;
  }
  if (!soft) return { alpha, foreground };
  const backdrop = nearestKnown(i => alpha[i] === 0, width, height), product = nearestKnown(i => alpha[i] === 1, width, height);
  for (let i = 0; i < n; i++) {
    const a = alpha[i]!;
    if (a <= 0 || a >= 1 || backdrop[i]! < 0) continue;
    const solid = product[i]!;
    // A photo's own edge is blurred, so a mask often claims a little more product than the pixel holds and the rest of
    // the old backdrop would stay as a gray rim. Next to solid product the color therefore comes mostly from there.
    const beside = solid >= 0 && (i % width - solid % width) ** 2 + (Math.floor(i / width) - Math.floor(solid / width)) ** 2 <= 5;
    const lean = solid < 0 ? 0 : beside ? 1 - a * a : Math.max(0, 1 - a / LOW_ALPHA);
    for (let c = 0; c < 3; c++) {
      const unmixed = (LINEAR[rgba[i * 4 + c]!]! - (1 - a) * LINEAR[rgba[backdrop[i]! * 4 + c]!]!) / a;
      const value = Math.max(0, Math.min(1, unmixed));
      foreground[i * 3 + c] = Math.round(linearToSrgbChannel(lean ? value + (LINEAR[rgba[solid * 4 + c]!]! - value) * lean : value) * 255);
    }
  }
  return { alpha, foreground };
}
