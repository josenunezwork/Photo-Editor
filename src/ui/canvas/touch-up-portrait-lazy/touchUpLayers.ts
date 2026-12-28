/** The touch-ups as layers in a group of their own, right over the photo. */
import { linearLuma709, linearToSrgbChannel } from '@/lib/color/color';
import { oklabOf } from '@/lib/color/oklab';
import { TOUCH_UPS } from '@/lib/repairChoices';
import { planSpeckPatches, type SpeckMask, type SpeckPatchPlan } from '@/lib/specks/speckPatches';
import { createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { fillSpecks } from '@/ui/canvas/find-specks-lazy/speckWorkerHost';
import { freeLayerName, installPixels, type KeptPixels } from '@/ui/canvas/restore-old-photo-lazy/keptPixels';
import { createLayersOverPhoto } from '@/ui/canvas/restore-old-photo-lazy/layersOverPhoto';
import type { SeenPhoto } from '@/ui/canvas/restore-old-photo-lazy/photoAsSeen';
import { SRGB_TO_LINEAR_U8, cutPart } from '@/ui/canvas/smooth-skin-lazy/skinArea';

import { maskOfSpot, type Spot } from './portraitSpots';
import type { PhotoPixels, TonePicture } from './portraitTones';
import { TOUCH_UP_PORTRAIT_COPY as COPY } from './touchUpPortraitCopy';

export type TouchUpId = (typeof TOUCH_UPS)[number];
/** 0 to 100, as the sliders have them: how opaque each layer is. */
export type Amounts = Readonly<Record<TouchUpId, number>>;

/** The middle of Shine takes most of a wet spot away, and the middle of Under the Eyes lifts a dark ring clearly while keeping natural depth. 0 and 100 are what they were. */
const opacityOf = (id: TouchUpId, amount: number): number => (
  id === 'shine' ? 1 - (1 - amount / 100) ** 2.3 : id === 'eyes' ? 1 - (1 - amount / 100) ** 1.4 : amount / 100
);

const BLEND = { spots: 'normal', shine: 'multiply', eyes: 'divide' } as const;

/** A picture and where it lies on the photo; `bytes` is what History keeps of it. */
export type TouchUpPicture = Omit<TonePicture, 'data'> & Pick<KeptPixels, 'bytes' | 'lay'>;

export const pictureOfTones = ({ data, ...place }: TonePicture): TouchUpPicture => ({ ...place, bytes: data.byteLength, lay: () => data });

const medianOf = (values: number[]): number => {
  values.sort((a, b) => a - b);
  return values[values.length >> 1] ?? 0;
};

/**
 * Fits a robust linear-light luminance plane to skin-like pixels in the ring around a healed spot and carries that
 * illumination slope across the patch while preserving chroma. Non-skin neighbors (brows, lashes, hair, lips) are
 * rejected by Oklab distance from the ring median and MAD residual trimming so they never smudge or tint the fill.
 */
export function matchPatchLightSlope(
  filled: Uint8Array,
  surround: Uint8Array,
  plan: SpeckPatchPlan,
  allMasks: readonly SpeckMask[],
): Uint8Array {
  const { h: sh, w: sw, x: sx, y: sy } = plan.surround;
  const { h: rh, w: rw, x: rx, y: ry } = plan.rect;
  const ox = rx - sx, oy = ry - sy, cx = rw / 2, cy = rh / 2;
  const masked = new Uint8Array(sw * sh);
  for (const m of allMasks) {
    for (let v = Math.max(sy, m.top); v < Math.min(sy + sh, m.top + m.height); v += 1) {
      for (let u = Math.max(sx, m.left); u < Math.min(sx + sw, m.left + m.width); u += 1) {
        if (m.mask[(v - m.top) * m.width + (u - m.left)]) masked[(v - sy) * sw + (u - sx)] = 1;
      }
    }
  }
  interface RingPoint {
    readonly dx: number;
    readonly dy: number;
    readonly rgb: readonly [number, number, number];
    readonly y: number;
    readonly l: number;
    readonly ca: number;
    readonly cb: number;
  }
  const fitPlane = <T extends { readonly dx: number; readonly dy: number }>(pts: readonly T[], read: (p: T) => number) => {
    const n = pts.length;
    if (n < 8) return null;
    let mx = 0, my = 0, mv = 0;
    for (const p of pts) { mx += p.dx; my += p.dy; mv += read(p); }
    mx /= n; my /= n; mv /= n;
    let sxx = 0, syy = 0, sxy = 0, sxv = 0, syv = 0;
    for (const p of pts) {
      const dx = p.dx - mx, dy = p.dy - my, dv = read(p) - mv;
      sxx += dx * dx; syy += dy * dy; sxy += dx * dy; sxv += dx * dv; syv += dy * dv;
    }
    const det = sxx * syy - sxy * sxy;
    if (Math.abs(det) < 1e-4) return [mv, 0, 0] as const;
    const bx = (syy * sxv - sxy * syv) / det, by = (sxx * syv - sxy * sxv) / det;
    return [mv - bx * mx - by * my, bx, by] as const;
  };
  const ringR = Math.max(4, Math.round(Math.min(rw, rh) * 0.3));
  const rawRing: RingPoint[] = [];
  for (let v = Math.max(0, oy - ringR); v <= Math.min(sh - 1, oy + rh + ringR); v += 1) {
    for (let u = Math.max(0, ox - ringR); u <= Math.min(sw - 1, ox + rw + ringR); u += 1) {
      if (masked[v * sw + u]) continue;
      const p = (v * sw + u) * 4;
      if (surround[p + 3]! < 255) continue;
      const dx = u - ox - cx, dy = v - oy - cy;
      const rNorm = Math.hypot(dx / Math.max(1, cx), dy / Math.max(1, cy));
      if (rNorm < 1.02 || rNorm > 1.7) continue;
      const r = SRGB_TO_LINEAR_U8[surround[p]!]!, g = SRGB_TO_LINEAR_U8[surround[p + 1]!]!, b = SRGB_TO_LINEAR_U8[surround[p + 2]!]!;
      const [l, a, ob] = oklabOf(r, g, b), denom = Math.max(0.15, l);
      rawRing.push({ dx, dy, rgb: [r, g, b], y: linearLuma709(r, g, b), l, ca: a / denom, cb: ob / denom });
    }
  }
  if (rawRing.length < 12) return filled;
  // Reject non-skin neighbors (brows, lashes, hair, lips) by Oklab distance from the surround ring's median skin tone.
  const medL = medianOf(rawRing.map((p) => p.l));
  const medCa = medianOf(rawRing.map((p) => p.ca));
  const medCb = medianOf(rawRing.map((p) => p.cb));
  const skinRing = rawRing.filter((p) => Math.abs(p.l - medL) <= 0.22 && Math.hypot(p.ca - medCa, p.cb - medCb) <= 0.085);
  const initialPlane = fitPlane(skinRing, (p) => p.y);
  if (!initialPlane) return filled;
  const residuals = skinRing.map((p) => Math.abs(p.y - (initialPlane[0] + initialPlane[1] * p.dx + initialPlane[2] * p.dy)));
  const trim = Math.max(0.015, medianOf([...residuals]) * 2.5);
  const inliers = skinRing.filter((_, idx) => residuals[idx]! <= trim);
  const cleanRing = inliers.length >= 12 ? inliers : skinRing;
  const ringLum = fitPlane(cleanRing, (p) => p.y);
  const ringRgb = ([0, 1, 2] as const).map((c) => fitPlane(cleanRing, (p) => p.rgb[c]));
  const fillPts: { dx: number; dy: number; rgb: readonly [number, number, number]; y: number }[] = [];
  for (let v = 0, i = 0; v < rh; v += 1) for (let u = 0; u < rw; u += 1, i += 1) {
    if (!plan.mask[i]) continue;
    const p = i * 4;
    const r = SRGB_TO_LINEAR_U8[filled[p]!]!, g = SRGB_TO_LINEAR_U8[filled[p + 1]!]!, b = SRGB_TO_LINEAR_U8[filled[p + 2]!]!;
    fillPts.push({ dx: u - cx, dy: v - cy, rgb: [r, g, b], y: linearLuma709(r, g, b) });
  }
  const fillLum = fitPlane(fillPts, (p) => p.y);
  const fillRgb = ([0, 1, 2] as const).map((c) => fitPlane(fillPts, (p) => p.rgb[c]));
  if (!ringLum || !fillLum || ringRgb.some((p) => !p) || fillRgb.some((p) => !p)) return filled;
  const out = filled.slice();
  for (let v = 0, i = 0; v < rh; v += 1) for (let u = 0; u < rw; u += 1, i += 1) {
    if (!plan.mask[i]) continue;
    const dx = u - cx, dy = v - cy, p = i * 4;
    const lumScale = Math.min(1.55, Math.max(0.65, Math.max(0.004, ringLum[0] + ringLum[1] * dx + ringLum[2] * dy) / Math.max(0.004, fillLum[0] + fillLum[1] * dx + fillLum[2] * dy)));
    for (let c = 0; c < 3; c += 1) {
      const rp = ringRgb[c]![0] + ringRgb[c]![1] * dx + ringRgb[c]![2] * dy;
      const fp = fillRgb[c]![0] + fillRgb[c]![1] * dx + fillRgb[c]![2] * dy;
      const rawScale = Math.max(0.004, rp) / Math.max(0.004, fp);
      const scale = Math.min(1.55, Math.max(0.65, Math.min(lumScale * 1.22, Math.max(lumScale * 0.82, rawScale))));
      out[p + c] = Math.round(linearToSrgbChannel(Math.min(1, Math.max(0, SRGB_TO_LINEAR_U8[filled[p + c]!]! * scale))) * 255);
    }
  }
  return out;
}

/** The spots filled with the skin round them, by Content-Aware Fill's own fill. Null when there are none, or it was stopped. */
export async function healSpots(photo: PhotoPixels, spots: readonly Spot[], signal: AbortSignal): Promise<TouchUpPicture | null> {
  if (!spots.length) return null;
  const masks = spots.map((spot) => maskOfSpot(spot, photo.width, photo.height)), source = { ...photo, data: photo.data as Uint8Array };
  const jobs = planSpeckPatches(masks, photo.width, photo.height).map((plan) => {
    const { h, w, x, y } = plan.surround;
    return { plan, surround: cutPart(source, { x, y, width: w, height: h }).data };
  });
  const filled = await fillSpecks(jobs, masks, signal);
  const patches = jobs.flatMap(({ plan, surround }, index) => {
    const raw = filled?.[index];
    return raw ? [{ data: matchPatchLightSlope(raw, surround, plan, masks), mask: plan.mask, rect: plan.rect }] : [];
  });
  if (!patches.length) return null;
  const x = Math.min(...patches.map(({ rect }) => rect.x)), y = Math.min(...patches.map(({ rect }) => rect.y));
  const width = Math.max(...patches.map(({ rect }) => rect.x + rect.w)) - x, height = Math.max(...patches.map(({ rect }) => rect.y + rect.h)) - y;
  return {
    x, y, width, height, columns: width, rows: height, bytes: patches.reduce((sum, { data, mask }) => sum + data.byteLength + mask.byteLength, 0),
    lay: () => {
      const out = new Uint8Array(width * height * 4);
      for (const { data, mask, rect } of patches) for (let v = 0, i = 0; v < rect.h; v += 1) for (let u = 0; u < rect.w; u += 1, i += 1) {
        const to = ((rect.y - y + v) * width + rect.x - x + u) * 4;
        // Clear pixels beside the spot keep the photo's color, or a layer that is turned later would draw a dark rim.
        out[to] = data[i * 4]!; out[to + 1] = data[i * 4 + 1]!; out[to + 2] = data[i * 4 + 2]!;
        out[to + 3] = mask[i] ? data[i * 4 + 3]! : 0;
      }
      return out;
    },
  };
}

export type TouchUpLayers = ReturnType<typeof createTouchUpLayers>;

export function createTouchUpLayers(actions: CanvasActions, photo: SeenPhoto, bridge: LayerResourceBridge, onTrouble: (reason: string) => void) {
  const { document } = photo, over = createLayersOverPhoto(actions, photo, bridge, COPY, onTrouble), laid = new Map<TouchUpId, KeptPixels>();
  const group = createGroupLayer({ name: freeLayerName(document, COPY.title), width: document.width, height: document.height });
  /** Layers another one took the place of: the canvas may still show them. */
  let leaving: KeptPixels[] = [];

  const inUse = (amounts: Amounts): KeptPixels[] => TOUCH_UPS.flatMap((id) => {
    const one = laid.get(id);
    return one && amounts[id] > 0 ? [{ ...one, layer: { ...one.layer, opacity: opacityOf(id, amounts[id]) } }] : [];
  });
  const grouped = (pixels: readonly KeptPixels[]): Layer[] => [group, ...pixels.map(({ layer }) => layer)];

  return {
    /** Puts a picture in place of the one before; null takes it away. The next `show` shows it. False when it was stopped. */
    async lay(id: TouchUpId, picture: TouchUpPicture | null, signal: AbortSignal): Promise<boolean> {
      let next: KeptPixels | null = null;
      if (picture) {
        const { bytes, columns, height, lay, rows, width, x, y } = picture;
        next = { bytes, columns, lay, layer: createRasterLayer({ name: COPY.names[id], blendMode: BLEND[id], sourceSize: { w: columns, h: rows }, width, height, offset: { x, y }, parentId: group.id }), rows };
        const isDone = await installPixels(next, bridge, signal);
        if (!isDone || signal.aborted) {
          if (isDone) over.drop([next]);
          if (!signal.aborted) onTrouble(COPY.failed);
          return false;
        }
      }
      const before = laid.get(id);
      if (before) leaving.push(before);
      if (next) laid.set(id, next); else laid.delete(id);
      return true;
    },
    /** Whether `amounts` change anything. */
    has: (amounts: Amounts): boolean => inUse(amounts).length > 0,
    /** Shows the photo with the touch-ups, or as it was with null. */
    show(amounts: Amounts | null): void {
      const pixels = amounts ? inUse(amounts) : [];
      if (pixels.length) over.show(grouped(pixels)); else over.clear();
      over.drop(leaving);
      leaving = [];
    },
    /** One step of History. Returns why there is none. */
    keep(amounts: Amounts): string | null {
      const pixels = inUse(amounts), refusal = over.keep(grouped(pixels), pixels);
      if (refusal) return refusal;
      // These belong to the document now.
      for (const id of TOUCH_UPS) if (amounts[id] > 0) laid.delete(id);
      return null;
    },
    /** Takes everything back that was not kept. */
    letGo(): void {
      over.clear();
      over.drop([...laid.values(), ...leaving]);
      laid.clear();
      leaving = [];
    },
  };
}
