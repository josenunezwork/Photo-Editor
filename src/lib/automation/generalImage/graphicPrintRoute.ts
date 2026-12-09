/**
 * The paid "add a graphic" route, as pure steps (not wired into the planner or the app):
 *
 * 1. `planGraphicPrint`: before any spend, refuse a surface the graphic's own ink would vanish on
 *    (`sameColourSurface`); otherwise build the mask to send, which is the local placement's ink footprint
 *    grown by a few pixels, so the model cannot choose its own size or position, and the request text. The
 *    margin is slack for a soft print edge, not room to grow: a model fills whatever outline it is shown, so a
 *    wide margin returns a larger graphic (measured: 10 to 20% taller with a margin of a tenth of the ink).
 *    `graphicPrintRetryPrompt` is the request for the one further try: the same words plus what the first reply
 *    got wrong, because an identical second request mostly repeats the first miss.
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
  /** Mask margin around the ink, as a share of the ink's shorter side; never under `minMarginPx` or over `maxMarginPx`. */
  maskMargin: 0.04,
  minMarginPx: 4,
  /** The slack serves edge softness, which does not grow with the graphic; a wider one closes a ring's hole. */
  maxMarginPx: 8,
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
  /** Calibration only: a margin as a share of the ink's shorter side, with no upper limit in pixels. */
  readonly maskMargin?: number;
}

/**
 * The request text. The mask is the graphic's own outline plus a little slack, so the model is told the size in
 * words and told not to grow the graphic into the slack. Colour is asked in two separate parts, because "exact
 * colours" beside "follow the lighting" was read as leave to shade the inks toward the surface colour. The
 * reference travels flattened on white, and a ring came back with its inside painted cream like a sticker, so the
 * white is named as blank paper.
 */
export function graphicPrintPrompt(inkColours: readonly InkColour[], surfaceWords?: string, inkSize?: Readonly<{ width: number; height: number }>): string {
  // Thin anti-aliased edge clusters are not inks to name.
  const colours = inkColours.filter(c => c.share >= 0.08).map(c => c.hex.toUpperCase()).join(', ');
  const size = inkSize ? ` The graphic is about ${String(inkSize.width)} by ${String(inkSize.height)} pixels in this image.` : '';
  return [
    `Print the graphic shown in the untagged reference image onto ${surfaceWords ?? 'the surface'}.`,
    `The editable masked area shows where the graphic goes: it is the graphic's own outline with a few pixels of slack around it.${size}`,
    'Draw the graphic centred in the masked area at that size. Do not enlarge the graphic, or any part of it, to fill the masked area, and paint nothing outside it.',
    'Reproduce the graphic exactly: every shape and every letter, same spelling, and the same proportions between its parts as in the reference.',
    'The white in the reference image is blank paper, not part of the graphic: print only the inked shapes, and leave the surface untouched in every gap between them, including the inside of rings and letters.',
    colours ? `Its ink colours are ${colours}. Keep each ink's hue and saturation as in the reference: do not tint the inks toward the surface colour, and do not lighten or recolour them to make them stand out.` : '',
    'Make it look like a real print on this surface: it follows the surface shape, the surface texture may show through, and the light and shadow already on the surface may make it a little darker or lighter.',
    'Do not add any other text, shapes, border, sticker or background patch, and change nothing else in the photo.',
  ].filter(Boolean).join(' ');
}

/** What the first reply got wrong, as far as a second request can address it. */
export type GraphicPrintRetryKind = 'size' | 'colour' | 'shape';

const RETRY_WORDS: Readonly<Record<GraphicPrintRetryKind, string>> = Object.freeze({
  size: 'A previous attempt drew the graphic, or one part of it, larger than its outline, or painted over the gaps in it. Draw every part smaller this time, with a thin gap between the graphic and the edge of the masked area, keep the proportions between its parts exactly as in the reference, and leave the bare surface in every gap.',
  colour: 'A previous attempt changed the ink colours. Use the ink colours listed above exactly, with the same hue and saturation as the reference, whatever the surface colour is.',
  shape: 'A previous attempt changed, dropped or added shapes or letters. Copy the reference stroke for stroke: nothing missing, nothing extra, flat and upright in the masked area.',
});

/** The request for the one further try: the first request plus the sentence for what went wrong. */
export function graphicPrintRetryPrompt(prompt: string, kind: GraphicPrintRetryKind): string {
  return `${prompt} ${RETRY_WORDS[kind]}`;
}

/**
 * Which sentence a rejected reply earns. Size comes first: a graphic drawn too large is what the route sees most,
 * and it also reads as a bend on its bound or a stretch. A null verdict is a reply the service refused after the
 * call, which for this route means ink outside the outline.
 */
export function graphicPrintRetryKind(verdict: Pick<GraphicPrintVerdict, 'reason' | 'fidelity'> | null): GraphicPrintRetryKind {
  if (!verdict || verdict.reason === 'ink-outside-mask' || verdict.reason === 'surface-bend-at-bound' || verdict.reason === 'size-mismatch') return 'size';
  const failures = verdict.fidelity?.failures ?? [];
  if (failures.includes('stretched') || failures.includes('transform-at-bound')) return 'size';
  if (failures.includes('missing-ink') || failures.includes('extra-ink') || failures.includes('low-edge-agreement') || failures.includes('no-paid-ink')) return 'shape';
  return failures.includes('colour-shift') || failures.includes('lightness-shift') ? 'colour' : 'shape';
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
  const shortSide = Math.min(box.width, box.height);
  const marginPx = input.maskMargin === undefined
    ? Math.min(GRAPHIC_PRINT_ROUTE.maxMarginPx, Math.max(GRAPHIC_PRINT_ROUTE.minMarginPx, Math.round(GRAPHIC_PRINT_ROUTE.maskMargin * shortSide)))
    : Math.max(GRAPHIC_PRINT_ROUTE.minMarginPx, Math.round(input.maskMargin * shortSide));
  return {
    refused: false, substrate, marginPx,
    mask: graphicPrintMask(inkAlpha, source.width, source.height, marginPx),
    prompt: graphicPrintPrompt(inkColours, input.surfaceWords, box),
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
