/**
 * The paid "add a graphic" route, as pure steps (not wired into the planner or the app):
 *
 * 1. `planGraphicPrint`: before any spend, refuse a surface the graphic's own ink would vanish on
 *    (`sameColourSurface`); otherwise build the mask to send, which is the local placement's ink footprint
 *    grown by a small margin, so the model cannot choose its own size or position, and the request text.
 * 2. `composeGraphicPrint`: the paid reply enters the photo only inside that mask (feathered inwards);
 *    every pixel outside it is the original byte for byte.
 * 3. `judgeGraphicPrint`: rejects a reply that drew ink outside the mask (it would be clipped), fits a
 *    surface-aware reference (`fitGraphicSurfaceReference`), and runs the fidelity gate on the composite,
 *    which is what would be shown, not on the raw reply. Any rejection keeps the on-device placement.
 *
 * Pure: no I/O. The live call itself is made by the caller.
 */
import { squaredDistanceTransform } from '@/lib/marketplace/morphology';
import type { RgbaImage } from '@/lib/marketplace/types';
import { alphaBounds, measureGraphicFidelity, type GraphicFidelityOptions, type GraphicFidelityResult } from './graphicFidelity';
import { fitGraphicSurfaceReference, type GraphicSurfaceWarp } from './graphicSurfaceReference';
import { sameColourSurface, type GraphicRegion, type InkColour, type SameColourSurfaceResult } from './graphicSubstrate';

export const GRAPHIC_PRINT_ROUTE = Object.freeze({
  /** Mask margin around the ink, as a share of the ink's shorter side; never under `minMarginPx`. */
  maskMargin: 0.1,
  minMarginPx: 4,
  /** The composite ramps from the original to the paid pixel over this many pixels inside the mask edge. */
  featherPx: 2,
  /** Max channel difference (8-bit) from the clean plate that counts as paid ink outside the mask. */
  inkDelta: 32,
  /** Paid ink in the ring just outside the mask, as a share of the local ink, above which the print is clipped. */
  maxOutsideInk: 0.02,
  /** Width of that ring, as a share of the ink's shorter side. */
  outsideRing: 0.35,
});

export type GraphicPrintPlan =
  | { readonly refused: true; readonly reason: 'same-colour-surface' | 'empty-region' | 'no-ink'; readonly substrate: SameColourSurfaceResult | null }
  | {
    readonly refused: false;
    readonly substrate: SameColourSurfaceResult;
    /** Full-frame mask, 255 = the model may paint here. */
    readonly mask: Uint8Array;
    readonly marginPx: number;
    readonly prompt: string;
  };

export interface GraphicPrintPlanInput {
  readonly source: RgbaImage;
  /** The person-marked placement region. */
  readonly region: GraphicRegion;
  /** The local placement's ink coverage, 0..255, full frame. */
  readonly inkAlpha: Uint8Array;
  readonly inkColours: readonly InkColour[];
  /** Short plain words for the surface, when known ("the side of the mug"). */
  readonly surfaceWords?: string;
  readonly maskMargin?: number;
}

/** The request text: the mask is the graphic's own outline, so the model is told to fill it, not to lay it out. */
export function graphicPrintPrompt(inkColours: readonly InkColour[], surfaceWords?: string): string {
  // Thin anti-aliased edge clusters are not inks to name.
  const colours = inkColours.filter(c => c.share >= 0.08).map(c => c.hex.toUpperCase()).join(', ');
  return [
    `Print the graphic shown in the untagged reference image onto ${surfaceWords ?? 'the surface'}.`,
    'The editable masked area is the exact outline of where the graphic goes: fill that outline with the graphic at exactly that size and position, and paint nothing outside it.',
    'Reproduce the graphic exactly: every shape and every letter, same spelling, same proportions.',
    colours ? `Use exactly these ink colours: ${colours}. Do not lighten, darken or recolour them to make them stand out.` : '',
    'Make it look like a real print on this surface: follow the surface shape, texture and lighting.',
    'Do not add any other text, shapes, border, sticker or background patch, and change nothing else in the photo.',
  ].filter(Boolean).join(' ');
}

/** The local ink grown by `marginPx`: the only pixels the model is asked to paint and the only ones the composite takes. */
export function graphicPrintMask(inkAlpha: Uint8Array, width: number, height: number, marginPx: number): Uint8Array {
  const sites = new Uint8Array(width * height);
  for (let i = 0; i < sites.length; i++) if (inkAlpha[i]) sites[i] = 1;
  const distance = squaredDistanceTransform(sites, width, height);
  const mask = new Uint8Array(width * height);
  const limit = marginPx * marginPx;
  for (let i = 0; i < mask.length; i++) if (distance[i]! <= limit) mask[i] = 255;
  return mask;
}

export function planGraphicPrint(input: GraphicPrintPlanInput): GraphicPrintPlan {
  const { source, region, inkAlpha, inkColours } = input;
  const box = alphaBounds(inkAlpha, source.width, source.height);
  if (!box) return { refused: true, reason: 'no-ink', substrate: null };
  const substrate = sameColourSurface(source, region, inkColours);
  if (substrate.refused) return { refused: true, reason: substrate.reason ?? 'same-colour-surface', substrate };
  const marginPx = Math.max(GRAPHIC_PRINT_ROUTE.minMarginPx, Math.round((input.maskMargin ?? GRAPHIC_PRINT_ROUTE.maskMargin) * Math.min(box.width, box.height)));
  return {
    refused: false, substrate, marginPx,
    mask: graphicPrintMask(inkAlpha, source.width, source.height, marginPx),
    prompt: graphicPrintPrompt(inkColours, input.surfaceWords),
  };
}

/**
 * The paid reply inside the mask, the original everywhere else. Pixels outside the mask are copied from
 * `before` untouched (the pixel lock); inside, the paid pixel fades in over `featherPx` from the mask edge.
 */
export function composeGraphicPrint(before: RgbaImage, paid: RgbaImage, mask: Uint8Array, featherPx: number = GRAPHIC_PRINT_ROUTE.featherPx): RgbaImage | null {
  const { width, height } = before;
  if (paid.width !== width || paid.height !== height || mask.length !== width * height) return null;
  const outside = new Uint8Array(width * height);
  for (let i = 0; i < outside.length; i++) if (!mask[i]) outside[i] = 1;
  const depth = squaredDistanceTransform(outside, width, height);
  const data = new Uint8Array(before.data);
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const a = featherPx > 0 ? Math.min(1, Math.sqrt(depth[i]!) / (featherPx + 1)) : 1;
    for (let c = 0; c < 3; c++) data[i * 4 + c] = Math.round(before.data[i * 4 + c]! * (1 - a) + paid.data[i * 4 + c]! * a);
  }
  return { width, height, data };
}

/** Paid ink in the ring just outside the mask, as a share of the local ink: a print larger than its outline. */
export function inkOutsideMask(before: RgbaImage, paid: RgbaImage, mask: Uint8Array, inkAlpha: Uint8Array): number {
  const { width, height } = before;
  const box = alphaBounds(inkAlpha, width, height);
  if (!box) return 0;
  const sites = new Uint8Array(width * height);
  let inkCount = 0;
  for (let i = 0; i < sites.length; i++) {
    if (mask[i]) sites[i] = 1;
    if (inkAlpha[i]! >= 128) inkCount++;
  }
  const ring = GRAPHIC_PRINT_ROUTE.outsideRing * Math.min(box.width, box.height);
  const distance = squaredDistanceTransform(sites, width, height);
  let outside = 0;
  for (let i = 0; i < sites.length; i++) {
    // One pixel of grace: resampling blurs the edge of a print that fills its outline exactly.
    if (mask[i] || distance[i]! <= 1 || distance[i]! > ring * ring) continue;
    const o = i * 4;
    const delta = Math.max(Math.abs(paid.data[o]! - before.data[o]!), Math.abs(paid.data[o + 1]! - before.data[o + 1]!), Math.abs(paid.data[o + 2]! - before.data[o + 2]!));
    if (delta > GRAPHIC_PRINT_ROUTE.inkDelta) outside++;
  }
  return inkCount > 0 ? outside / inkCount : 0;
}

export type GraphicPrintRejection = 'size-mismatch' | 'ink-outside-mask' | 'surface-bend-at-bound' | 'fidelity';

export interface GraphicPrintVerdict {
  readonly accepted: boolean;
  readonly reason: GraphicPrintRejection | 'accepted';
  /** What would enter the photo; present whenever the sizes match, so a rejected print can still be looked at. */
  readonly composite: RgbaImage | null;
  readonly surface: 'flat' | 'bent';
  readonly warp: GraphicSurfaceWarp | null;
  readonly bendAtBound: readonly string[];
  readonly bendGain: number;
  readonly outsideInk: number;
  readonly fidelity: GraphicFidelityResult | null;
}

export interface GraphicPrintJudgeInput {
  readonly before: RgbaImage;
  readonly paid: RgbaImage;
  readonly localProjection: RgbaImage;
  readonly inkAlpha: Uint8Array;
  readonly mask: Uint8Array;
  readonly region: GraphicRegion;
  readonly inkColours?: readonly InkColour[];
}

export function judgeGraphicPrint(input: GraphicPrintJudgeInput, options?: GraphicFidelityOptions): GraphicPrintVerdict {
  const { before, paid, localProjection, inkAlpha, mask, region } = input;
  const composite = composeGraphicPrint(before, paid, mask);
  const rejected = (reason: GraphicPrintRejection, rest: Partial<GraphicPrintVerdict> = {}): GraphicPrintVerdict =>
    ({ accepted: false, reason, composite, surface: 'flat', warp: null, bendAtBound: [], bendGain: 0, outsideInk: 0, fidelity: null, ...rest });
  if (!composite) return rejected('size-mismatch');
  const outsideInk = inkOutsideMask(before, paid, mask, inkAlpha);
  if (outsideInk > GRAPHIC_PRINT_ROUTE.maxOutsideInk) return rejected('ink-outside-mask', { outsideInk });
  const reference = fitGraphicSurfaceReference({ before, paid: composite, localProjection, inkAlpha });
  const bend = { surface: reference.kind, warp: reference.warp, bendAtBound: reference.atBound, bendGain: reference.bentCorrelation - reference.flatCorrelation, outsideInk };
  if (reference.atBound.length) return rejected('surface-bend-at-bound', bend);
  const fidelity = measureGraphicFidelity({
    before, paid: composite, localProjection: reference.localProjection, inkAlpha: reference.inkAlpha, region, inkColours: input.inkColours,
  }, options);
  if (!fidelity.accepted) return rejected('fidelity', { ...bend, fidelity });
  return { accepted: true, reason: 'accepted', composite, ...bend, fidelity };
}
