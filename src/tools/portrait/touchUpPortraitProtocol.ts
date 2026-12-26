/**
 * Message protocol, defaults, dynamic brush sizing, and tight-region readback planners
 * between the Touch Up Portrait dialog and `touchUpPortrait.worker.ts`.
 *
 * Pure types and tiny geometry helpers only — keeps worker math out of the UI chunk.
 */
import { SMOOTH_SKIN_DEFAULTS } from '@/engine/ops/smoothSkin';

export interface PortraitPoint {
  /** Normalized 0..1 across photo width. */
  readonly x: number;
  /** Normalized 0..1 across photo height. */
  readonly y: number;
}

export interface PortraitSpotMark {
  readonly id: string;
  /** Normalized 0..1 across photo width. */
  readonly x: number;
  /** Normalized 0..1 across photo height. */
  readonly y: number;
  /** Normalized radius relative to `min(width, height)`. */
  readonly radius: number;
  /** True when suggested automatically; false when placed by the person. */
  readonly auto: boolean;
}

export interface UnderEyeStroke {
  readonly id: string;
  /** Normalized radius relative to `min(width, height)`. */
  readonly radius: number;
  readonly points: readonly PortraitPoint[];
}

export interface PortraitClickMark {
  readonly id: string;
  readonly x: number;
  readonly y: number;
}

export interface MeasuredEye {
  readonly id: string;
  /** Refined pupil/iris center (normalized 0..1). */
  readonly x: number;
  readonly y: number;
  /** Estimated iris radius (normalized to `min(width, height)`). */
  readonly irisRadius: number;
  /** 85th-percentile Oklab lightness of this eye's sclera (excluding specular catchlights), or null. */
  readonly scleraL: number | null;
}

export interface PortraitPatch {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** Straight-alpha sRGB8 RGBA pixels (alpha = 0 outside the retouched area). */
  readonly rgba: Uint8Array;
}

export interface PortraitRegionOffset {
  readonly x: number;
  readonly y: number;
  readonly fullWidth: number;
  readonly fullHeight: number;
}

export interface PortraitPixelRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface PortraitSourceRegion {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rgba: ArrayBuffer;
}

export interface PortraitTouchUpStrengths {
  /** 0..100 */
  readonly spots: number;
  /** 0..100 (33 = one third of Smooth Skin's default strength) */
  readonly skin: number;
  /** 0..100 */
  readonly underEyes: number;
  /** 0..100 */
  readonly teeth: number;
  /** 0..100 */
  readonly eyes: number;
}

export interface PortraitTouchUpStateInput {
  readonly spots: readonly PortraitSpotMark[];
  readonly underEyeStrokes: readonly UnderEyeStroke[];
  readonly teethClicks: readonly PortraitClickMark[];
  readonly eyeClicks: readonly PortraitClickMark[];
  readonly strengths: PortraitTouchUpStrengths;
}

export interface BuiltPortraitSkinLayer {
  readonly width: number;
  readonly height: number;
  /** Top-down 8-bit coverage mask (0..255) for Smooth Skin's `AdjustmentAreaRecord`. */
  readonly alpha8: ArrayBuffer;
  /** Smooth Skin `spotSize` scaled to the full-resolution photo's pixels. */
  readonly spotSize: number;
  /** Layer opacity (0..1). */
  readonly opacity: number;
}

export interface BuiltPortraitRasterLayer {
  readonly kind: 'spots' | 'under-eyes' | 'teeth' | 'eyes';
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** Tight-bbox straight-alpha sRGB8 RGBA buffer. */
  readonly rgba: ArrayBuffer;
  /** Layer opacity (0..1). */
  readonly opacity: number;
}

export interface PortraitFullResRegionsInput {
  readonly spots?: readonly PortraitSourceRegion[];
  readonly underEyes?: PortraitSourceRegion;
  readonly eyes?: readonly PortraitSourceRegion[];
  readonly teeth?: PortraitSourceRegion;
}

export interface PlannedPortraitRegions {
  readonly spots: readonly PortraitPixelRect[];
  readonly underEyes: PortraitPixelRect | null;
  readonly eyes: readonly PortraitPixelRect[];
  readonly teeth: PortraitPixelRect | null;
}

/** Default Smooth Skin amount used by the Touch Up Portrait Skin layer (matches Smooth Skin default). */
export const PORTRAIT_SKIN_NODE_AMOUNT = SMOOTH_SKIN_DEFAULTS.amount;
/** Default Spots slider (begins low; 100% fully removes marked spots with healed skin texture). */
export const PORTRAIT_SPOTS_DEFAULT_STRENGTH = 40;
/** Default Skin slider (33% opacity of Smooth Skin's default = one third of its strength). */
export const PORTRAIT_SKIN_DEFAULT_STRENGTH = 33;
export const PORTRAIT_UNDER_EYES_DEFAULT_STRENGTH = 30;
export const PORTRAIT_TEETH_DEFAULT_STRENGTH = 30;
export const PORTRAIT_EYES_DEFAULT_STRENGTH = 30;
/** Fallback radius (fraction of short edge) when skin span is unavailable. */
export const PORTRAIT_UNDER_EYE_BRUSH_RADIUS = 0.018;
export const PORTRAIT_MANUAL_SPOT_RADIUS = 0.008;

export const MIN_UNDER_EYE_RADIUS = 0.005;
export const MAX_UNDER_EYE_RADIUS = 0.045;
export const MIN_MANUAL_SPOT_RADIUS = 0.003;
export const MAX_MANUAL_SPOT_RADIUS = 0.025;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Scales the default under-eye brush radius from deterministic skin span (or measured iris
 * radius once the person clicks eyes) so close-ups and head-and-shoulders shots both get
 * a brush that fits beneath the eye without overlapping the iris.
 */
export function defaultUnderEyeBrushRadius(
  skinFraction: number,
  width: number,
  height: number,
  meanIrisRadius?: number | null,
): number {
  if (typeof meanIrisRadius === 'number' && Number.isFinite(meanIrisRadius) && meanIrisRadius > 0) {
    return clamp(meanIrisRadius * 1.08, 0.006, 0.032);
  }
  const shortEdge = Math.max(1, Math.min(width, height));
  const skinSpanRatio = skinFraction > 0.005
    ? Math.sqrt(skinFraction * width * height) / shortEdge
    : 0.45;
  return clamp(skinSpanRatio * 0.034, 0.009, 0.026);
}

/** Scales the default manual spot click radius from deterministic skin span. */
export function defaultManualSpotRadius(skinFraction: number, width: number, height: number): number {
  const shortEdge = Math.max(1, Math.min(width, height));
  const skinSpanRatio = skinFraction > 0.005
    ? Math.sqrt(skinFraction * width * height) / shortEdge
    : 0.45;
  return clamp(skinSpanRatio * 0.014, 0.005, 0.016);
}

function clampRect(x0: number, y0: number, x1: number, y1: number, width: number, height: number): PortraitPixelRect | null {
  const cx0 = Math.max(0, Math.floor(x0));
  const cy0 = Math.max(0, Math.floor(y0));
  const cx1 = Math.min(width, Math.ceil(x1));
  const cy1 = Math.min(height, Math.ceil(y1));
  const w = cx1 - cx0;
  const h = cy1 - cy0;
  return w > 0 && h > 0 ? { x: cx0, y: cy0, w, h } : null;
}

/** Merges nearby rectangles when their union wastes at most 35% extra pixels, keeping readbacks compact. */
function mergeNearbyRects(rects: readonly PortraitPixelRect[]): PortraitPixelRect[] {
  const out: PortraitPixelRect[] = [];
  for (const r of rects) out.push({ ...r });
  let merged = true;
  while (merged && out.length > 1) {
    merged = false;
    outer: for (let i = 0; i < out.length; i += 1) {
      const a = out[i]!;
      for (let j = i + 1; j < out.length; j += 1) {
        const b = out[j]!;
        const ux0 = Math.min(a.x, b.x);
        const uy0 = Math.min(a.y, b.y);
        const ux1 = Math.max(a.x + a.w, b.x + b.w);
        const uy1 = Math.max(a.y + a.h, b.y + b.h);
        const unionArea = (ux1 - ux0) * (uy1 - uy0);
        if (unionArea <= (a.w * a.h + b.w * b.h) * 1.35) {
          out[i] = { x: ux0, y: uy0, w: ux1 - ux0, h: uy1 - uy0 };
          out.splice(j, 1);
          merged = true;
          break outer;
        }
      }
    }
  }
  return out;
}

/**
 * Computes the exact bounded pixel regions needed at full resolution for each active raster
 * feature, so a 24 MP Apply reads only a few megabytes of tight crops instead of 96 MB
 * (and reads 0 bytes when only the live Skin adjustment layer is active).
 */
export function planPortraitFullResRegions(
  fullWidth: number,
  fullHeight: number,
  state: PortraitTouchUpStateInput,
): PlannedPortraitRegions {
  const shortEdge = Math.min(fullWidth, fullHeight);
  const { strengths } = state;

  // 1. Spots: per-spot donor search box merged into compact disjoint clusters.
  const spotRawRects: PortraitPixelRect[] = [];
  if (state.spots.length > 0 && strengths.spots > 0) {
    for (const s of state.spots) {
      const sx = Math.round(s.x * fullWidth);
      const sy = Math.round(s.y * fullHeight);
      const r = Math.max(3, Math.min(64, Math.round(s.radius * shortEdge)));
      const boundary = Math.max(2, Math.min(12, Math.ceil(r * 0.25)));
      const searchR = Math.min(160, Math.max(r * 6, 36));
      const pad = searchR + r + boundary + 4;
      const rect = clampRect(sx - pad, sy - pad, sx + pad + 1, sy + pad + 1, fullWidth, fullHeight);
      if (rect) spotRawRects.push(rect);
    }
  }
  const spots = mergeNearbyRects(spotRawRects);

  // 2. Under Eyes: tight stroke bbox + cheek sampling margin.
  let underEyes: PortraitPixelRect | null = null;
  if (state.underEyeStrokes.length > 0 && strengths.underEyes > 0) {
    let sMinX = fullWidth;
    let sMinY = fullHeight;
    let sMaxX = 0;
    let sMaxY = 0;
    let maxR = 6;
    for (const stroke of state.underEyeStrokes) {
      const r = Math.max(5, Math.round(stroke.radius * shortEdge));
      maxR = Math.max(maxR, r);
      for (const p of stroke.points) {
        const px = p.x * fullWidth;
        const py = p.y * fullHeight;
        sMinX = Math.min(sMinX, px - r);
        sMinY = Math.min(sMinY, py - r);
        sMaxX = Math.max(sMaxX, px + r);
        sMaxY = Math.max(sMaxY, py + r);
      }
    }
    if (sMaxX > sMinX && sMaxY > sMinY) {
      const margin = Math.max(18, Math.round(maxR * 1.6)) + 2;
      underEyes = clampRect(sMinX - margin, sMinY - margin, sMaxX + margin, sMaxY + margin, fullWidth, fullHeight);
    }
  }

  // 3. Eyes: needed whenever Eyes are active OR Teeth are active with clicked Eyes (for full-res sclera ceiling).
  const eyeRawRects: PortraitPixelRect[] = [];
  if (state.eyeClicks.length > 0 && (strengths.eyes > 0 || (state.teethClicks.length > 0 && strengths.teeth > 0))) {
    const snapR = Math.max(3, Math.round(shortEdge * 0.01));
    const maxIrisR = Math.max(14, Math.round(shortEdge * 0.034));
    const padX = snapR + Math.ceil(maxIrisR * 2.8) + 6;
    const padY = snapR + Math.ceil(maxIrisR * 1.45) + 6;
    for (const c of state.eyeClicks) {
      const cx = Math.round(c.x * fullWidth);
      const cy = Math.round(c.y * fullHeight);
      const rect = clampRect(cx - padX, cy - padY, cx + padX + 1, cy + padY + 1, fullWidth, fullHeight);
      if (rect) eyeRawRects.push(rect);
    }
  }
  const eyes = mergeNearbyRects(eyeRawRects);

  // 4. Teeth: bounded mouth box around clicked teeth.
  let teeth: PortraitPixelRect | null = null;
  if (state.teethClicks.length > 0 && strengths.teeth > 0) {
    const searchRx = Math.max(24, Math.round(shortEdge * 0.14)) + 2;
    const searchRy = Math.max(16, Math.round(shortEdge * 0.065)) + 2;
    let tx0 = fullWidth;
    let ty0 = fullHeight;
    let tx1 = 0;
    let ty1 = 0;
    for (const c of state.teethClicks) {
      const cx = Math.min(fullWidth - 1, Math.max(0, Math.round(c.x * fullWidth)));
      const cy = Math.min(fullHeight - 1, Math.max(0, Math.round(c.y * fullHeight)));
      tx0 = Math.min(tx0, cx - searchRx);
      ty0 = Math.min(ty0, cy - searchRy);
      tx1 = Math.max(tx1, cx + searchRx + 1);
      ty1 = Math.max(ty1, cy + searchRy + 1);
    }
    teeth = clampRect(tx0, ty0, tx1, ty1, fullWidth, fullHeight);
  }

  return { spots, underEyes, eyes, teeth };
}

export type TouchUpPortraitWorkerRequest =
  | {
    readonly kind: 'init';
    readonly requestId: number;
    readonly width: number;
    readonly height: number;
    readonly rgba: ArrayBuffer;
  }
  | {
    readonly kind: 'render-preview';
    readonly requestId: number;
    readonly state: PortraitTouchUpStateInput;
  }
  | {
    readonly kind: 'render-tile';
    readonly requestId: number;
    readonly fullWidth: number;
    readonly fullHeight: number;
    readonly tile: PortraitSourceRegion;
    readonly state: PortraitTouchUpStateInput;
  }
  | {
    readonly kind: 'build-full-res';
    readonly requestId: number;
    readonly fullWidth: number;
    readonly fullHeight: number;
    /** Present only when region readback was unavailable and a full buffer fallback was supplied. */
    readonly fullImage?: ArrayBuffer;
    readonly regions?: PortraitFullResRegionsInput;
    readonly state: PortraitTouchUpStateInput;
  };

export type TouchUpPortraitWorkerResponse =
  | {
    readonly kind: 'progress';
    readonly requestId: number;
    readonly fraction: number;
    readonly step: string;
  }
  | {
    readonly kind: 'initialized';
    readonly requestId: number;
    readonly autoSpots: readonly PortraitSpotMark[];
    readonly skinFraction: number;
    readonly spotSize: number;
    readonly defaultUnderEyeRadius: number;
    readonly defaultSpotRadius: number;
  }
  | {
    readonly kind: 'preview-rendered';
    readonly requestId: number;
    readonly width: number;
    readonly height: number;
    readonly rgba: ArrayBuffer;
    readonly measuredEyes: readonly MeasuredEye[];
    readonly teethFoundPixels: number;
    readonly teethRejectedClicks: number;
    readonly scleraCeilingL: number | null;
  }
  | {
    readonly kind: 'tile-rendered';
    readonly requestId: number;
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
    readonly rgba: ArrayBuffer;
  }
  | {
    readonly kind: 'full-res-built';
    readonly requestId: number;
    readonly skin: BuiltPortraitSkinLayer | null;
    readonly layers: readonly BuiltPortraitRasterLayer[];
  }
  | {
    readonly kind: 'error';
    readonly requestId: number;
    readonly message: string;
  };
