import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN } from '@/lib/fill/textureFill';
import { dilate, erode } from '@/lib/marketplace/morphology';
import { boxBlurSeparable } from '@/lib/pixelOps/scalarFieldFilter';
import type { CutoutEdgeTile } from '@/lib/selection/cutoutEdgeColor';

export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

export interface PixelRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface ThingSprite {
  /** Tight bounding box in document pixels (union of the thing and its cast shadow, if found). */
  readonly rect: PixelRect;
  /** Straight-alpha sRGB RGBA, top-down, sized `rect.w * rect.h * 4`. */
  readonly rgba: Uint8Array;
  /** Ground contact anchor (bottom-center of the object core, not the shadow), in document pixels. */
  readonly footX: number;
  readonly footY: number;
  readonly hasShadow: boolean;
}

export interface HoleFillJob {
  /** Surround crop in document pixels handed to `selectionFill.worker.ts`. */
  readonly region: PixelRect;
  /** Tight bounding box of the feathered hole pixels in document pixels. */
  readonly changed: PixelRect;
  /** Copy of the photo pixels over `region` (a worker transfers its own clone). */
  readonly original: Uint8ClampedArray;
  /** Per-pixel role over `region`: FILL_KNOWN, FILL_HOLE, or FILL_IGNORED. */
  readonly state: Uint8Array;
  /** Smooth 0..1 coverage over `changed` so the filled layer blends invisibly over the untouched photo. */
  readonly coverage: Float32Array;
}

export interface FilledPatch {
  readonly rect: PixelRect;
  /** Straight-alpha sRGB RGBA of the filled hole patch (alpha = feathered hole coverage). */
  readonly rgba: Uint8Array;
}

export interface DefringeCrop {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly mask: Float32Array;
}

const LINEAR = Float32Array.from({ length: 256 }, (_, code) => srgbToLinearChannel(code / 255));
const SHADOW_MAX_ALPHA = 0.82;
const SHADOW_MIN_ALPHA = 0.025;
/** Below this alpha a surround pixel's colour says little; falls back to `alpha >= 1` when no solid pixel exists. */
const SOLID_ALPHA = 250;
/** Coverage threshold below which a feathered pixel cannot change an 8-bit byte. */
const LEAST_COVERAGE = 0.5 / 255;

/** Resamples a 0..1 Float32 mask to another grid size with bilinear interpolation. */
export function resampleMask(mask: Float32Array, fromW: number, fromH: number, toW: number, toH: number): Float32Array {
  if (fromW === toW && fromH === toH) return mask;
  const out = new Float32Array(toW * toH);
  for (let y = 0; y < toH; y += 1) {
    const sy = Math.max(0, Math.min(fromH - 1, ((y + 0.5) * fromH) / toH - 0.5));
    const y0 = sy | 0, y1 = Math.min(fromH - 1, y0 + 1), fy = sy - y0;
    const row0 = y0 * fromW, row1 = y1 * fromW;
    for (let x = 0; x < toW; x += 1) {
      const sx = Math.max(0, Math.min(fromW - 1, ((x + 0.5) * fromW) / toW - 0.5));
      const x0 = sx | 0, x1 = Math.min(fromW - 1, x0 + 1), fx = sx - x0;
      const top = mask[row0 + x0]! * (1 - fx) + mask[row0 + x1]! * fx;
      const low = mask[row1 + x0]! * (1 - fx) + mask[row1 + x1]! * fx;
      out[y * toW + x] = top * (1 - fy) + low * fy;
    }
  }
  return out;
}

/** Resamples a 0/255 byte mask to a 0..1 Float32 mask at a target size. */
export function resampleByteMaskToFloat(mask: Uint8Array, fromW: number, fromH: number, toW: number, toH: number): Float32Array {
  const float = new Float32Array(mask.length);
  for (let i = 0; i < mask.length; i += 1) float[i] = mask[i]! / 255;
  return resampleMask(float, fromW, fromH, toW, toH);
}

/** Square Chebyshev dilation of a 0/1 plane by `radius` pixels (matches 2-pass separable box blur support exactly). */
function spreadSquare(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  if (radius <= 0) return mask.slice();
  const pass = (input: Uint8Array, lines: number, length: number, line: number, step: number): Uint8Array => {
    const out = new Uint8Array(input.length);
    for (let l = 0; l < lines; l += 1) {
      let last = -1;
      for (let p = 0; p < length; p += 1) {
        if (!input[l * line + p * step]) continue;
        const end = Math.min(length - 1, p + radius);
        for (let q = Math.max(last + 1, p - radius); q <= end; q += 1) out[l * line + q * step] = 1;
        last = end;
      }
    }
    return out;
  };
  return pass(pass(mask, height, width, width, 1), width, height, 1, width);
}

/**
 * Closes narrow contact pockets between the object's foot and its detected cast shadow (e.g. a small reflection
 * exclusion or core rim gap under a ceramic base) without growing the outer shadow boundary or touching cutouts far
 * from the shadow (such as a mug handle loop).
 */
export function closeShadowGap(
  objectMask: Float32Array,
  shadowMask: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  const n = width * height;
  const shadowBin = new Uint8Array(n);
  const union = new Float32Array(n);
  let hasShadow = false;
  for (let i = 0; i < n; i += 1) {
    if (shadowMask[i]! > 0) {
      shadowBin[i] = 1;
      union[i] = 1;
      hasShadow = true;
    } else if (objectMask[i]! >= 0.35) {
      union[i] = 1;
    }
  }
  if (!hasShadow) return shadowMask;

  // Fill only enclosed pockets of `(object | shadow)` that lie right next to the shadow (never an unrelated handle hole).
  const closeR = Math.max(3, Math.min(12, Math.round(Math.min(width, height) * 0.014)));
  const nearShadow = dilate(shadowBin, width, height, closeR * 2 + 4);
  const filled = fillSmallInteriorHoles(union, width, height, 0.05);
  const bin = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    if (union[i]! >= 0.5 || (filled[i]! >= 0.5 && nearShadow[i])) bin[i] = 1;
  }
  const closed = erode(dilate(bin, width, height, closeR), width, height, closeR);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    if (shadowBin[i] || ((bin[i] || closed[i]) && nearShadow[i] && objectMask[i]! < 0.5)) {
      out[i] = 255;
    }
  }
  return out;
}

/**
 * Estimates per-pixel shadow darkening alpha (0..1) on the work grid from `shadowMask` (0/255 returned by
 * `measureLocalRemovalShadow`). Uses `litSurface` (from the filled unshadowed surface, when available) or the local
 * lit surround outside the object and shadow. Compositing `(0, 0, 0, alpha)` over any new ground multiplies that
 * ground by `1 - alpha`, so the shadow preserves the new surface's texture and color.
 */
export function computeShadowAlpha(
  photo: RgbaImage,
  objectMask: Float32Array,
  shadowMask: Uint8Array,
  litSurface?: { readonly rect: PixelRect; readonly rgba: Uint8ClampedArray | Uint8Array } | null,
): Float32Array {
  const { width, height, data } = photo;
  const n = width * height;
  const closedShadow = closeShadowGap(objectMask, shadowMask, width, height);
  const radius = Math.max(4, Math.round(Math.min(width, height) * 0.012));
  // Union the closed shadow with the object interior before two-pass blurring so the contact shadow stays full
  // strength right up to the object's foot while the outer edge fades out into a soft studio penumbra.
  const seed = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    if (closedShadow[i]! > 0 || objectMask[i]! >= 0.45) seed[i] = 1;
  }
  const softShadow = boxBlurSeparable(boxBlurSeparable(seed, width, height, radius), width, height, radius);

  // Fallback lit surface luminance from a band right outside the object + shadow.
  let fallbackLit = 0.5;
  if (!litSurface) {
    const union = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) if (objectMask[i]! >= 0.3 || closedShadow[i]! > 0) union[i] = 1;
    const near = dilate(union, width, height, 4);
    const far = dilate(near, width, height, 14);
    const lumas: number[] = [];
    for (let i = 0; i < n; i += 1) {
      if (!far[i] || near[i]) continue;
      const p = i * 4;
      if (data[p + 3]! < 200) continue;
      lumas.push(0.2126 * LINEAR[data[p]!]! + 0.7152 * LINEAR[data[p + 1]!]! + 0.0722 * LINEAR[data[p + 2]!]!);
    }
    if (lumas.length > 0) {
      lumas.sort((a, b) => a - b);
      fallbackLit = Math.max(0.04, lumas[Math.floor(lumas.length * 0.65)]!);
    }
  }

  const alpha = new Float32Array(n);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      const weight = softShadow[i]!;
      if (weight < 0.02 || objectMask[i]! >= 0.99) continue;
      const p = i * 4;
      const origLuma = 0.2126 * LINEAR[data[p]!]! + 0.7152 * LINEAR[data[p + 1]!]! + 0.0722 * LINEAR[data[p + 2]!]!;
      let litLuma = fallbackLit;
      if (litSurface) {
        const lx = x - litSurface.rect.x;
        const ly = y - litSurface.rect.y;
        if (lx >= 0 && ly >= 0 && lx < litSurface.rect.w && ly < litSurface.rect.h) {
          const q = (ly * litSurface.rect.w + lx) * 4;
          litLuma = Math.max(0.03, 0.2126 * LINEAR[litSurface.rgba[q]!]! + 0.7152 * LINEAR[litSurface.rgba[q + 1]!]! + 0.0722 * LINEAR[litSurface.rgba[q + 2]!]!);
        }
      }
      const transmittance = Math.min(1, Math.max(1 - SHADOW_MAX_ALPHA, origLuma / Math.max(0.03, litLuma)));
      const a = (1 - transmittance) * Math.min(1, weight * 1.15);
      if (a >= SHADOW_MIN_ALPHA) alpha[i] = Math.min(SHADOW_MAX_ALPHA, a);
    }
  }
  return alpha;
}

/**
 * Extracts a tightly cropped straight-alpha RGBA sprite of the thing (with optional defringed edge tiles from
 * `cutoutEdge` and multiplicative cast shadow `shadowAlpha` composited underneath in linear light).
 */
export function buildThingSprite(
  photo: RgbaImage,
  objectMask: Float32Array,
  shadowAlpha: Float32Array | null,
  defringeTiles?: readonly CutoutEdgeTile[] | null,
): ThingSprite | null {
  const { width, height, data } = photo;
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  let objX0 = width, objX1 = -1, objY1 = -1;
  let hasShadow = false;

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      const ao = objectMask[i]!;
      const as = shadowAlpha ? shadowAlpha[i]! : 0;
      if (ao >= 0.5) {
        if (x < objX0) objX0 = x;
        if (x > objX1) objX1 = x;
        if (y > objY1) objY1 = y;
      }
      if (as >= SHADOW_MIN_ALPHA) hasShadow = true;
      if (ao >= 0.01 || as >= SHADOW_MIN_ALPHA) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < x0 || y1 < y0) return null;

  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  const rgba = new Uint8Array(w * h * 4);

  // Copy source RGB (overlaid with defringed edge pixels where `cutoutEdge` unmixed the old background).
  for (let y = 0; y < h; y += 1) {
    const srcStart = ((y0 + y) * width + x0) * 4;
    rgba.set(data.subarray(srcStart, srcStart + w * 4), y * w * 4);
  }
  if (defringeTiles && defringeTiles.length > 0) {
    for (const tile of defringeTiles) {
      const tx0 = Math.max(x0, tile.rect.x);
      const ty0 = Math.max(y0, tile.rect.y);
      const tx1 = Math.min(x1 + 1, tile.rect.x + tile.rect.w);
      const ty1 = Math.min(y1 + 1, tile.rect.y + tile.rect.h);
      for (let py = ty0; py < ty1; py += 1) {
        for (let px = tx0; px < tx1; px += 1) {
          const from = ((py - tile.rect.y) * tile.rect.w + (px - tile.rect.x)) * 4;
          const to = ((py - y0) * w + (px - x0)) * 4;
          rgba[to] = tile.pixels[from]!;
          rgba[to + 1] = tile.pixels[from + 1]!;
          rgba[to + 2] = tile.pixels[from + 2]!;
        }
      }
    }
  }

  // Composite object OVER neutral darkening shadow (0, 0, 0, as) in linear light:
  //   a_out = ao + as * (1 - ao)
  //   C_out_lin = C_obj_lin * (ao / a_out)   (straight alpha: C_out * a_out + B * (1 - a_out) = C_obj * ao + B * (1 - ao) * (1 - as)).
  for (let y = 0; y < h; y += 1) {
    const srcRow = (y0 + y) * width + x0;
    const dstRow = y * w;
    for (let x = 0; x < w; x += 1) {
      const i = srcRow + x;
      const to = (dstRow + x) * 4;
      const srcAlpha = data[i * 4 + 3]! / 255;
      const ao = Math.min(1, Math.max(0, objectMask[i]!)) * srcAlpha;
      const as = shadowAlpha ? Math.min(SHADOW_MAX_ALPHA, Math.max(0, shadowAlpha[i]!)) : 0;
      const aOut = ao + as * (1 - ao);
      if (aOut < 0.004) {
        rgba[to] = 0; rgba[to + 1] = 0; rgba[to + 2] = 0; rgba[to + 3] = 0;
        continue;
      }
      if (ao <= 0.004) {
        rgba[to] = 0; rgba[to + 1] = 0; rgba[to + 2] = 0;
        rgba[to + 3] = Math.round(aOut * 255);
      } else if (as > 0.004 && ao < 0.996) {
        const gain = ao / aOut;
        rgba[to] = Math.round(linearToSrgbChannel(LINEAR[rgba[to]!]! * gain) * 255);
        rgba[to + 1] = Math.round(linearToSrgbChannel(LINEAR[rgba[to + 1]!]! * gain) * 255);
        rgba[to + 2] = Math.round(linearToSrgbChannel(LINEAR[rgba[to + 2]!]! * gain) * 255);
        rgba[to + 3] = Math.round(aOut * 255);
      } else {
        rgba[to + 3] = Math.round(ao * 255);
      }
    }
  }

  const footX = objX1 >= objX0 ? (objX0 + objX1 + 1) / 2 : x0 + w / 2;
  const footY = objY1 >= 0 ? objY1 + 1 : y0 + h;
  return { rect: { x: x0, y: y0, w, h }, rgba, footX, footY, hasShadow };
}

/** Extracts a tight padded RGBA + mask crop for `cutoutEdge` defringing without copying the whole frame. */
export function extractDefringeCrop(photo: RgbaImage, mask: Float32Array, pad = 24): DefringeCrop | null {
  const { width, height, data } = photo;
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (mask[row + x]! >= 0.02) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < x0 || y1 < y0) return null;
  const cx0 = Math.max(0, x0 - pad), cy0 = Math.max(0, y0 - pad);
  const cx1 = Math.min(width - 1, x1 + pad), cy1 = Math.min(height - 1, y1 + pad);
  const cw = cx1 - cx0 + 1, ch = cy1 - cy0 + 1;
  const rgba = new Uint8Array(cw * ch * 4);
  const cropMask = new Float32Array(cw * ch);
  for (let y = 0; y < ch; y += 1) {
    const srcStart = ((cy0 + y) * width + cx0) * 4;
    rgba.set(data.subarray(srcStart, srcStart + cw * 4), y * cw * 4);
    const mStart = (cy0 + y) * width + cx0;
    cropMask.set(mask.subarray(mStart, mStart + cw), y * cw);
  }
  return { x: cx0, y: cy0, width: cw, height: ch, rgba, mask: cropMask };
}

/** Default hole rim expansion in pixels for a photo of dimensions `(width, height)`. */
export function defaultHoleRimPx(width: number, height: number): number {
  return Math.max(2, Math.min(6, Math.round(Math.max(width, height) * 0.0022)));
}

export interface HoleFillJobOptions {
  readonly rimOverride?: number;
  /** Surround margin in pixels (callers pass `selectionFillMargin(kind, w, h)` when available). */
  readonly margin?: number;
}

/**
 * Prepares the hole + surround region for `selectionFill.worker.ts`.
 *
 * The hole covers BOTH the moved object and its cast shadow (with any narrow contact pocket closed), keeping the
 * object rim tight so nearby props are not swallowed while feathering the shadow edge more softly. Coverage ramps
 * continuously from 1.0 over the expanded core to 0.0 across a 2-pass box-blurred feather band (no alpha cliff),
 * and every feathered pixel is marked `FILL_HOLE` so the synthesized background spans the transition cleanly.
 */
export function buildHoleFillJob(
  photo: RgbaImage,
  objectMask: Float32Array,
  shadowMask: Uint8Array | null,
  options?: HoleFillJobOptions | number,
): HoleFillJob | null {
  const rimOverride = typeof options === 'number' ? options : options?.rimOverride;
  const explicitMargin = typeof options === 'number' ? undefined : options?.margin;
  const { width, height, data } = photo;
  const n = width * height;
  const closedShadow = shadowMask ? closeShadowGap(objectMask, shadowMask, width, height) : null;
  const rawObj = new Uint8Array(n);
  const rawShadow = closedShadow ? new Uint8Array(n) : null;
  let any = false;
  let anyShadow = false;
  for (let i = 0; i < n; i += 1) {
    if (objectMask[i]! >= 0.06) {
      rawObj[i] = 1;
      any = true;
    }
    if (closedShadow && closedShadow[i]! > 0) {
      rawShadow![i] = 1;
      any = true;
      anyShadow = true;
    }
  }
  if (!any) return null;

  const rim = rimOverride !== undefined ? Math.max(1, Math.round(rimOverride)) : defaultHoleRimPx(width, height);
  const expandedObj = dilate(rawObj, width, height, rim);
  const shadowRim = rimOverride !== undefined
    ? Math.max(rim, Math.round(rimOverride * 1.8))
    : Math.max(rim, Math.min(16, Math.round(Math.max(width, height) * 0.006)));
  const expandedShadow = anyShadow && rawShadow ? dilate(rawShadow, width, height, shadowRim) : null;

  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      if (!expandedObj[i] && !expandedShadow?.[i]) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < x0 || y1 < y0) return null;

  // Square dilation of `2 * r` matches the exact support of two separable box blurs of radius `r`, keeping every pixel
  // inside the core at 1.0 while minimizing outward bloat. Shadows get a softer ramp without widening the object rim.
  const maxR = Math.max(1, Math.floor(Math.min(width, height) / 16));
  const rObj = Math.max(1, Math.min(2, maxR));
  const rSh = expandedShadow
    ? Math.max(rObj, Math.min(maxR, Math.min(12, Math.round(Math.max(width, height) * 0.0045))))
    : rObj;
  const pad = 4 * rSh;
  const cx0 = Math.max(0, x0 - pad);
  const cy0 = Math.max(0, y0 - pad);
  const cx1 = Math.min(width - 1, x1 + pad);
  const cy1 = Math.min(height - 1, y1 + pad);
  const changed: PixelRect = { x: cx0, y: cy0, w: cx1 - cx0 + 1, h: cy1 - cy0 + 1 };

  const objLocal = new Uint8Array(changed.w * changed.h);
  for (let y = 0; y < changed.h; y += 1) {
    const srcRow = (changed.y + y) * width + changed.x;
    objLocal.set(expandedObj.subarray(srcRow, srcRow + changed.w), y * changed.w);
  }
  const objMid = spreadSquare(objLocal, changed.w, changed.h, 2 * rObj);
  const objFloat = new Float32Array(changed.w * changed.h);
  for (let i = 0; i < objMid.length; i += 1) objFloat[i] = objMid[i]!;
  const coverage = boxBlurSeparable(boxBlurSeparable(objFloat, changed.w, changed.h, rObj), changed.w, changed.h, rObj);

  if (expandedShadow) {
    const shLocal = new Uint8Array(changed.w * changed.h);
    for (let y = 0; y < changed.h; y += 1) {
      const srcRow = (changed.y + y) * width + changed.x;
      shLocal.set(expandedShadow.subarray(srcRow, srcRow + changed.w), y * changed.w);
    }
    const shMid = spreadSquare(shLocal, changed.w, changed.h, 2 * rSh);
    const shFloat = new Float32Array(changed.w * changed.h);
    for (let i = 0; i < shMid.length; i += 1) shFloat[i] = shMid[i]!;
    const shCov = boxBlurSeparable(boxBlurSeparable(shFloat, changed.w, changed.h, rSh), changed.w, changed.h, rSh);
    for (let i = 0; i < coverage.length; i += 1) if (shCov[i]! > coverage[i]!) coverage[i] = shCov[i]!;
  }

  const margin = explicitMargin ?? Math.min(768, Math.max(64, Math.round(0.8 * Math.max(changed.w, changed.h))));
  const rx0 = Math.max(0, changed.x - margin);
  const ry0 = Math.max(0, changed.y - margin);
  const rx1 = Math.min(width, changed.x + changed.w + margin);
  const ry1 = Math.min(height, changed.y + changed.h + margin);
  const region: PixelRect = { x: rx0, y: ry0, w: rx1 - rx0, h: ry1 - ry0 };
  if (region.w < 3 || region.h < 3) return null;

  const original = new Uint8ClampedArray(region.w * region.h * 4);
  for (let y = 0; y < region.h; y += 1) {
    const srcStart = ((ry0 + y) * width + rx0) * 4;
    original.set(data.subarray(srcStart, srcStart + region.w * 4), y * region.w * 4);
  }

  const state = new Uint8Array(region.w * region.h);
  const offX = changed.x - region.x;
  const offY = changed.y - region.y;
  const mark = (leastAlpha: number): { holes: number; known: number } => {
    let holes = 0;
    let known = 0;
    for (let i = 0; i < state.length; i += 1) {
      state[i] = original[i * 4 + 3]! >= leastAlpha ? FILL_KNOWN : FILL_IGNORED;
    }
    for (let y = 0; y < changed.h; y += 1) {
      const covRow = y * changed.w;
      const stRow = (offY + y) * region.w + offX;
      for (let x = 0; x < changed.w; x += 1) {
        if (coverage[covRow + x]! <= LEAST_COVERAGE) continue;
        const p = stRow + x;
        state[p] = original[p * 4 + 3]! === 0 ? FILL_IGNORED : FILL_HOLE;
        if (state[p] === FILL_HOLE) holes += 1;
      }
    }
    for (let i = 0; i < state.length; i += 1) if (state[i] === FILL_KNOWN) known += 1;
    return { holes, known };
  };
  let counts = mark(SOLID_ALPHA);
  if (counts.known === 0) counts = mark(1);
  if (counts.holes === 0 || counts.known === 0) return null;

  return { region, changed, original, state, coverage };
}

/** Packs the worker's filled region bytes into a tight RGBA patch layer (transparent outside the feathered hole). */
export function buildFilledPatch(
  job: Pick<HoleFillJob, 'region' | 'changed' | 'coverage'>,
  filledRegion: Uint8ClampedArray,
): FilledPatch {
  const { region, changed, coverage } = job;
  const rgba = new Uint8Array(changed.w * changed.h * 4);
  const offX = changed.x - region.x;
  const offY = changed.y - region.y;
  for (let y = 0; y < changed.h; y += 1) {
    for (let x = 0; x < changed.w; x += 1) {
      const cov = coverage[y * changed.w + x]!;
      if (cov <= LEAST_COVERAGE) continue;
      const from = ((offY + y) * region.w + (offX + x)) * 4;
      const to = (y * changed.w + x) * 4;
      rgba[to] = filledRegion[from]!;
      rgba[to + 1] = filledRegion[from + 1]!;
      rgba[to + 2] = filledRegion[from + 2]!;
      rgba[to + 3] = Math.round(cov * 255);
    }
  }
  return { rect: changed, rgba };
}

/**
 * Fills small enclosed interior holes (such as specular foam or highlight dropouts) smaller than `maxHoleFraction` of
 * the object's area while preserving genuine background cutouts (like a mug handle hole) and any region touching the frame.
 * Always called on the compact work grid (<= 1024 px) so it takes < 4 ms even for 24 MP photos.
 */
export function fillSmallInteriorHoles(mask: Float32Array, width: number, height: number, maxHoleFraction = 0.01): Float32Array {
  const n = width * height;
  let objArea = 0;
  for (let i = 0; i < n; i += 1) if (mask[i]! >= 0.5) objArea += 1;
  if (objArea < 64) return mask;
  const maxHolePixels = Math.max(12, Math.floor(objArea * maxHoleFraction));

  const visited = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0, tail = 0;
  const enqueue = (idx: number) => {
    if (visited[idx] || mask[idx]! >= 0.5) return;
    visited[idx] = 1;
    queue[tail++] = idx;
  };
  for (let x = 0; x < width; x += 1) { enqueue(x); enqueue((height - 1) * width + x); }
  for (let y = 1; y < height - 1; y += 1) { enqueue(y * width); enqueue(y * width + width - 1); }
  while (head < tail) {
    const i = queue[head++]!;
    const x = i % width;
    if (x > 0) enqueue(i - 1);
    if (x < width - 1) enqueue(i + 1);
    if (i >= width) enqueue(i - width);
    if (i + width < n) enqueue(i + width);
  }

  let out: Float32Array | null = null;
  const compQueue = new Int32Array(n);
  for (let start = 0; start < n; start += 1) {
    if (visited[start] || mask[start]! >= 0.5) continue;
    let cHead = 0, cTail = 0;
    visited[start] = 1;
    compQueue[cTail++] = start;
    while (cHead < cTail) {
      const i = compQueue[cHead++]!;
      const x = i % width;
      const tryNext = (j: number) => {
        if (!visited[j] && mask[j]! < 0.5) { visited[j] = 1; compQueue[cTail++] = j; }
      };
      if (x > 0) tryNext(i - 1);
      if (x < width - 1) tryNext(i + 1);
      if (i >= width) tryNext(i - width);
      if (i + width < n) tryNext(i + width);
    }
    if (cTail <= maxHolePixels) {
      out ??= mask.slice();
      for (let k = 0; k < cTail; k += 1) out[compQueue[k]!] = 1;
    }
  }
  return out ?? mask;
}

/** Applies any small interior holes filled on the compact work grid back onto a full-resolution mask in place. */
export function applyWorkHoleFillToFullMask(
  fullMask: Float32Array,
  docW: number,
  docH: number,
  workBefore: Float32Array,
  workAfter: Float32Array,
  workW: number,
  workH: number,
): Float32Array {
  if (workAfter === workBefore) return fullMask;
  if (docW === workW && docH === workH) return workAfter;
  let minX = workW, minY = workH, maxX = -1, maxY = -1;
  for (let y = 0; y < workH; y += 1) {
    const row = y * workW;
    for (let x = 0; x < workW; x += 1) {
      if (workAfter[row + x]! > workBefore[row + x]!) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX) return fullMask;
  const out = fullMask.slice();
  const dy0 = Math.max(0, Math.floor((minY * docH) / workH));
  const dy1 = Math.min(docH - 1, Math.ceil(((maxY + 1) * docH) / workH) - 1);
  const dx0 = Math.max(0, Math.floor((minX * docW) / workW));
  const dx1 = Math.min(docW - 1, Math.ceil(((maxX + 1) * docW) / workW) - 1);
  for (let y = dy0; y <= dy1; y += 1) {
    const wy = Math.min(workH - 1, Math.floor(((y + 0.5) * workH) / docH)) * workW;
    const dstRow = y * docW;
    for (let x = dx0; x <= dx1; x += 1) {
      const wi = wy + Math.min(workW - 1, Math.floor(((x + 0.5) * workW) / docW));
      if (workAfter[wi]! > workBefore[wi]!) out[dstRow + x] = 1;
    }
  }
  return out;
}

/** Tests whether a document point lies inside (or within `slopPx` work pixels of) the picked thing's mask. */
export function maskContainsPoint(
  mask: Float32Array,
  width: number,
  height: number,
  docWidth: number,
  docHeight: number,
  docX: number,
  docY: number,
  slopPx = 4,
): boolean {
  const mx = Math.floor((docX / docWidth) * width);
  const my = Math.floor((docY / docHeight) * height);
  if (mx < 0 || my < 0 || mx >= width || my >= height) return false;
  if (mask[my * width + mx]! >= 0.35) return true;
  if (slopPx <= 0) return false;
  const r2 = slopPx * slopPx;
  for (let dy = -slopPx; dy <= slopPx; dy += 1) {
    const py = my + dy;
    if (py < 0 || py >= height) continue;
    for (let dx = -slopPx; dx <= slopPx; dx += 1) {
      if (dx * dx + dy * dy > r2) continue;
      const px = mx + dx;
      if (px < 0 || px >= width) continue;
      if (mask[py * width + px]! >= 0.5) return true;
    }
  }
  return false;
}
