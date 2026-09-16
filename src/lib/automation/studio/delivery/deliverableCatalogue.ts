/**
 * The closed catalogue of deliverable classes (DT7).
 *
 * The Studio publishes exactly one canvas per session, sized to the source and
 * clamped to 2048 px, so "a poster and two social adaptations" has never been
 * expressible. A deliverable class is the missing noun: a NAMED size with a real
 * physical dimension, a stated density, a bleed, per-edge safe areas, and a
 * minimum body type size — the last one because DT3's `body-size-on-min-edge`
 * metric is a ratio, and a ratio has no meaning until something states what the
 * ratio is of.
 *
 * Three properties are load-bearing.
 *
 * 1. **Every pixel dimension is DERIVED, never typed.** A class declares either a
 *    physical trim in micrometres plus a density, or a pixel size plus the
 *    density its exports will be stamped with. Everything else — media pixels,
 *    trim pixels, bleed pixels, safe-area permille, the body-size target — is
 *    computed here from those declarations. A table of hand-typed pixel counts
 *    would drift from its own stated millimetres and nothing would notice.
 * 2. **Producibility is measured against the shipped preparation limits, not
 *    asserted.** `STUDIO_PREPARATION_LIMITS_V1` caps a prepared canvas at 2048 px
 *    on an edge and 4.19 Mpx. An A2 poster at 300 dpi is 5031 x 7086 px and this
 *    build genuinely cannot prepare it. The 300 dpi classes are therefore IN the
 *    catalogue and reported as over the limit with the exact overage, rather than
 *    quietly downscaled to something that would fit and then labelled "A2 300 dpi"
 *    in a manifest. The proof classes beside them state the density that does fit.
 * 3. **No colour claim beyond what the pipeline does.** Every class is sRGB.
 *    There is no CMYK conversion, no device link, no spot colour and no PDF/X
 *    conformance anywhere in this lane, and `DELIVERY_COLOR_PROFILE_CLAIM_V1`
 *    is the one sentence a manifest is allowed to say about colour.
 *
 * This module is data and arithmetic. It holds no capability, opens nothing, and
 * importing it grants nothing.
 */
import { STUDIO_PREPARATION_LIMITS_V1 } from '@/lib/automation/studio/preparationLimits';
import { DESIGN_LAYOUT_UNITS_V2 } from '@/lib/automation/studio/grammar/designSpecV2';

export const DELIVERY_CATALOGUE_V1 = 'delivery-catalogue-v1' as const;

/** One inch is exactly 25.4 mm; every physical conversion here derives from it. */
export const DELIVERY_MICROMETRES_PER_INCH = 25_400 as const;
/** One typographic point is 1/72 inch. */
export const DELIVERY_POINTS_PER_INCH = 72 as const;

/**
 * The only colour claim a DT7 manifest may make.
 *
 * Stated as a constant rather than written per call site so a future manifest
 * field cannot quietly upgrade it to a conformance claim. The working space is
 * linear sRGB and the display space is sRGB; a print shop needs a real prepress
 * step that this build does not perform.
 */
export const DELIVERY_COLOR_PROFILE_CLAIM_V1 =
  'sRGB IEC61966-2.1, labelled RGB. No CMYK conversion, no ICC device link, no spot colours, no PDF/X conformance.' as const;

export type DeliverableClassIdV1 =
  | 'poster-a2-300'
  | 'poster-a3-300'
  | 'poster-us-tabloid-300'
  | 'flyer-a5-300'
  | 'poster-a2-proof'
  | 'poster-a3-proof'
  | 'poster-us-tabloid-proof'
  | 'flyer-a5-200'
  | 'social-square'
  | 'social-story'
  | 'social-landscape'
  | 'web-banner-leaderboard'
  | 'web-hero';

export type DeliverableMediumV1 = 'print' | 'screen';
/**
 * What the class is FOR, which is not the same as its medium.
 *
 * `print-production` is the size a printer wants and this build cannot prepare;
 * `print-proof` is the same physical page at a density that fits the shipped
 * limits. Collapsing the two would let a proof be handed over as production art.
 */
export type DeliverableIntentV1 = 'print-production' | 'print-proof' | 'screen';

/** Per-edge safe area. Story formats are asymmetric in reality, so this is too. */
export interface DeliverableSafeAreaV1 {
  readonly topUm: number;
  readonly rightUm: number;
  readonly bottomUm: number;
  readonly leftUm: number;
}

export interface DeliverableClassV1 {
  readonly id: DeliverableClassIdV1;
  readonly label: string;
  readonly medium: DeliverableMediumV1;
  readonly intent: DeliverableIntentV1;
  /** Finished trim size in micrometres. Derived from pixels for screen classes. */
  readonly trimWidthUm: number;
  readonly trimHeightUm: number;
  /** Bleed on every edge, micrometres. Zero for every screen class. */
  readonly bleedUm: number;
  readonly safeArea: DeliverableSafeAreaV1;
  /** Dots per inch: the page geometry for print, the export stamp for screen. */
  readonly dpi: number;
  /**
   * Smallest type this class may set body copy in, in typographic points. A
   * poster read at two metres and a phone read at thirty centimetres do not
   * share a minimum, which is the entire reason this is per class.
   */
  readonly minBodyPointSize: number;
}

/**
 * How a class was declared. Screen classes are authored in pixels because their
 * pixel count IS the deliverable; print classes are authored in micrometres
 * because their millimetres are. Deriving the other direction in each case keeps
 * exactly one number per class hand-written.
 */
type CatalogueEntryV1 =
  | Readonly<{
    readonly kind: 'physical';
    readonly id: DeliverableClassIdV1;
    readonly label: string;
    readonly intent: 'print-production' | 'print-proof';
    readonly trimWidthUm: number;
    readonly trimHeightUm: number;
    readonly bleedUm: number;
    readonly safeAreaUm: number;
    readonly dpi: number;
    readonly minBodyPointSize: number;
  }>
  | Readonly<{
    readonly kind: 'pixel';
    readonly id: DeliverableClassIdV1;
    readonly label: string;
    readonly widthPx: number;
    readonly heightPx: number;
    readonly dpi: number;
    readonly safeTopPx: number;
    readonly safeRightPx: number;
    readonly safeBottomPx: number;
    readonly safeLeftPx: number;
    readonly minBodyPixelSize: number;
  }>;

const MM = 1_000;
const A2_WIDTH_UM = 420 * MM;
const A2_HEIGHT_UM = 594 * MM;
const A3_WIDTH_UM = 297 * MM;
const A3_HEIGHT_UM = 420 * MM;
const A5_WIDTH_UM = 148 * MM;
const A5_HEIGHT_UM = 210 * MM;
const US_TABLOID_WIDTH_UM = 11 * DELIVERY_MICROMETRES_PER_INCH;
const US_TABLOID_HEIGHT_UM = 17 * DELIVERY_MICROMETRES_PER_INCH;
const PRESS_BLEED_UM = 3 * MM;
const US_PRESS_BLEED_UM = DELIVERY_MICROMETRES_PER_INCH / 8;

function umFromPixels(pixels: number, dpi: number): number {
  return Math.round((pixels * DELIVERY_MICROMETRES_PER_INCH) / dpi);
}

/**
 * Physical length to whole device pixels at a density.
 *
 * Exported because the PDF box writer and the manifest must round identically:
 * two call sites rounding a bleed independently is how a trim box ends up half a
 * pixel away from the pixels that were actually rendered.
 */
export function deliveryPixelsFromMicrometresV1(micrometres: number, dpi: number): number {
  return Math.round((micrometres * dpi) / DELIVERY_MICROMETRES_PER_INCH);
}

const ENTRIES: readonly CatalogueEntryV1[] = Object.freeze([
  // --- print production: the sizes a printer asks for. Over this build's limits. ---
  {
    kind: 'physical', id: 'poster-a2-300', label: 'Poster A2 (300 dpi)', intent: 'print-production',
    trimWidthUm: A2_WIDTH_UM, trimHeightUm: A2_HEIGHT_UM, bleedUm: PRESS_BLEED_UM,
    safeAreaUm: 12 * MM, dpi: 300, minBodyPointSize: 12,
  },
  {
    kind: 'physical', id: 'poster-a3-300', label: 'Poster A3 (300 dpi)', intent: 'print-production',
    trimWidthUm: A3_WIDTH_UM, trimHeightUm: A3_HEIGHT_UM, bleedUm: PRESS_BLEED_UM,
    safeAreaUm: 10 * MM, dpi: 300, minBodyPointSize: 10,
  },
  {
    kind: 'physical', id: 'poster-us-tabloid-300', label: 'Poster US Tabloid (300 dpi)', intent: 'print-production',
    trimWidthUm: US_TABLOID_WIDTH_UM, trimHeightUm: US_TABLOID_HEIGHT_UM, bleedUm: US_PRESS_BLEED_UM,
    safeAreaUm: 10 * MM, dpi: 300, minBodyPointSize: 10,
  },
  {
    kind: 'physical', id: 'flyer-a5-300', label: 'Flyer A5 (300 dpi)', intent: 'print-production',
    trimWidthUm: A5_WIDTH_UM, trimHeightUm: A5_HEIGHT_UM, bleedUm: PRESS_BLEED_UM,
    safeAreaUm: 5 * MM, dpi: 300, minBodyPointSize: 8,
  },
  // --- print proof: the same pages at a density this build can actually prepare. ---
  {
    kind: 'physical', id: 'poster-a2-proof', label: 'Poster A2 proof (85 dpi)', intent: 'print-proof',
    trimWidthUm: A2_WIDTH_UM, trimHeightUm: A2_HEIGHT_UM, bleedUm: PRESS_BLEED_UM,
    safeAreaUm: 12 * MM, dpi: 85, minBodyPointSize: 12,
  },
  {
    kind: 'physical', id: 'poster-a3-proof', label: 'Poster A3 proof (120 dpi)', intent: 'print-proof',
    trimWidthUm: A3_WIDTH_UM, trimHeightUm: A3_HEIGHT_UM, bleedUm: PRESS_BLEED_UM,
    safeAreaUm: 10 * MM, dpi: 120, minBodyPointSize: 10,
  },
  {
    kind: 'physical', id: 'poster-us-tabloid-proof', label: 'Poster US Tabloid proof (118 dpi)', intent: 'print-proof',
    trimWidthUm: US_TABLOID_WIDTH_UM, trimHeightUm: US_TABLOID_HEIGHT_UM, bleedUm: US_PRESS_BLEED_UM,
    safeAreaUm: 10 * MM, dpi: 118, minBodyPointSize: 10,
  },
  {
    kind: 'physical', id: 'flyer-a5-200', label: 'Flyer A5 (200 dpi)', intent: 'print-proof',
    trimWidthUm: A5_WIDTH_UM, trimHeightUm: A5_HEIGHT_UM, bleedUm: PRESS_BLEED_UM,
    safeAreaUm: 5 * MM, dpi: 200, minBodyPointSize: 8,
  },
  // --- screen: authored in pixels, because the pixel count is the deliverable. ---
  {
    kind: 'pixel', id: 'social-square', label: 'Social square 1080', widthPx: 1_080, heightPx: 1_080, dpi: 72,
    safeTopPx: 64, safeRightPx: 64, safeBottomPx: 64, safeLeftPx: 64, minBodyPixelSize: 24,
  },
  {
    // Story chrome eats the top and bottom of the frame on every platform that
    // shows one, so a symmetric inset would report a pass over copy nobody can read.
    kind: 'pixel', id: 'social-story', label: 'Social story 1080 × 1920', widthPx: 1_080, heightPx: 1_920, dpi: 72,
    safeTopPx: 250, safeRightPx: 64, safeBottomPx: 320, safeLeftPx: 64, minBodyPixelSize: 26,
  },
  {
    kind: 'pixel', id: 'social-landscape', label: 'Social landscape 1920 × 1080', widthPx: 1_920, heightPx: 1_080, dpi: 72,
    safeTopPx: 64, safeRightPx: 64, safeBottomPx: 64, safeLeftPx: 64, minBodyPixelSize: 24,
  },
  {
    kind: 'pixel', id: 'web-banner-leaderboard', label: 'Web leaderboard 1456 × 180', widthPx: 1_456, heightPx: 180, dpi: 72,
    safeTopPx: 12, safeRightPx: 16, safeBottomPx: 12, safeLeftPx: 16, minBodyPixelSize: 14,
  },
  {
    kind: 'pixel', id: 'web-hero', label: 'Web hero 1920 × 960', widthPx: 1_920, heightPx: 960, dpi: 72,
    safeTopPx: 80, safeRightPx: 80, safeBottomPx: 80, safeLeftPx: 80, minBodyPixelSize: 18,
  },
]);

function toClass(entry: CatalogueEntryV1): DeliverableClassV1 {
  if (entry.kind === 'physical') {
    return Object.freeze({
      id: entry.id, label: entry.label, medium: 'print' as const, intent: entry.intent,
      trimWidthUm: entry.trimWidthUm, trimHeightUm: entry.trimHeightUm, bleedUm: entry.bleedUm,
      safeArea: Object.freeze({
        topUm: entry.safeAreaUm, rightUm: entry.safeAreaUm,
        bottomUm: entry.safeAreaUm, leftUm: entry.safeAreaUm,
      }),
      dpi: entry.dpi, minBodyPointSize: entry.minBodyPointSize,
    });
  }
  const toPoints = (pixels: number) => (pixels * DELIVERY_POINTS_PER_INCH) / entry.dpi;
  return Object.freeze({
    id: entry.id, label: entry.label, medium: 'screen' as const, intent: 'screen' as const,
    trimWidthUm: umFromPixels(entry.widthPx, entry.dpi),
    trimHeightUm: umFromPixels(entry.heightPx, entry.dpi),
    bleedUm: 0,
    safeArea: Object.freeze({
      topUm: umFromPixels(entry.safeTopPx, entry.dpi),
      rightUm: umFromPixels(entry.safeRightPx, entry.dpi),
      bottomUm: umFromPixels(entry.safeBottomPx, entry.dpi),
      leftUm: umFromPixels(entry.safeLeftPx, entry.dpi),
    }),
    dpi: entry.dpi,
    minBodyPointSize: toPoints(entry.minBodyPixelSize),
  });
}

export const DELIVERABLE_CLASSES_V1: readonly DeliverableClassV1[] = Object.freeze(ENTRIES.map(toClass));

export const DELIVERABLE_CLASS_IDS_V1: readonly DeliverableClassIdV1[] =
  Object.freeze(DELIVERABLE_CLASSES_V1.map((entry) => entry.id));

const BY_ID = new Map<DeliverableClassIdV1, DeliverableClassV1>(
  DELIVERABLE_CLASSES_V1.map((entry) => [entry.id, entry]),
);

/** `null` for an id outside the closed catalogue; nothing is invented on demand. */
export function deliverableClassV1(id: string): DeliverableClassV1 | null {
  return BY_ID.get(id as DeliverableClassIdV1) ?? null;
}

/**
 * Every pixel quantity a class implies, derived once.
 *
 * `mediaWidthPx = trimWidthPx + 2 * bleedPx` by construction rather than by
 * rounding the media size independently: the PDF trim box has to land exactly on
 * the pixels the renderer painted, and two independent roundings put it up to a
 * pixel off with nothing to notice.
 */
export interface DeliverableGeometryV1 {
  readonly trimWidthPx: number;
  readonly trimHeightPx: number;
  readonly bleedPx: number;
  readonly mediaWidthPx: number;
  readonly mediaHeightPx: number;
  readonly safeTopPx: number;
  readonly safeRightPx: number;
  readonly safeBottomPx: number;
  readonly safeLeftPx: number;
  /** Smallest lawful body type in device pixels at this class's density. */
  readonly minBodySizePx: number;
}

export function deliverableGeometryV1(entry: DeliverableClassV1): DeliverableGeometryV1 {
  const px = (micrometres: number) => deliveryPixelsFromMicrometresV1(micrometres, entry.dpi);
  const trimWidthPx = px(entry.trimWidthUm);
  const trimHeightPx = px(entry.trimHeightUm);
  const bleedPx = px(entry.bleedUm);
  return Object.freeze({
    trimWidthPx,
    trimHeightPx,
    bleedPx,
    mediaWidthPx: trimWidthPx + bleedPx * 2,
    mediaHeightPx: trimHeightPx + bleedPx * 2,
    safeTopPx: px(entry.safeArea.topUm),
    safeRightPx: px(entry.safeArea.rightUm),
    safeBottomPx: px(entry.safeArea.bottomUm),
    safeLeftPx: px(entry.safeArea.leftUm),
    minBodySizePx: Math.round((entry.minBodyPointSize * entry.dpi) / DELIVERY_POINTS_PER_INCH),
  });
}

/**
 * The safe area as an inset from each MEDIA edge in permille — the unit V2
 * frames are written in, so a reflow and a safe-area check can compare against a
 * frame without a conversion in between. Bleed is part of the inset: a frame
 * that stops at the trim line is still outside the safe area by the whole safe
 * inset, and a check that forgot the bleed would report a pass for copy that
 * gets guillotined.
 */
export interface DeliverableSafeAreaPermilleV1 {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export function deliverableSafeAreaPermilleV1(entry: DeliverableClassV1): DeliverableSafeAreaPermilleV1 {
  const geometry = deliverableGeometryV1(entry);
  const horizontal = (pixels: number) =>
    Math.round(((pixels + geometry.bleedPx) * DESIGN_LAYOUT_UNITS_V2) / geometry.mediaWidthPx);
  const vertical = (pixels: number) =>
    Math.round(((pixels + geometry.bleedPx) * DESIGN_LAYOUT_UNITS_V2) / geometry.mediaHeightPx);
  return Object.freeze({
    top: vertical(geometry.safeTopPx),
    right: horizontal(geometry.safeRightPx),
    bottom: vertical(geometry.safeBottomPx),
    left: horizontal(geometry.safeLeftPx),
  });
}

/**
 * The `body-size-on-min-edge` target for this class, in permille of the media
 * canvas's minimum edge — the reference `DESIGN_TYPE_SIZE_REFERENCE_V2` names.
 *
 * This is the number DT3's body-size metric has been missing. "12 pt" is not a
 * target until something states the page it is 12 pt on.
 */
export function deliverableBodySizeTargetPermilleV1(entry: DeliverableClassV1): number {
  const geometry = deliverableGeometryV1(entry);
  const minEdge = Math.min(geometry.mediaWidthPx, geometry.mediaHeightPx);
  return Math.round((geometry.minBodySizePx * DESIGN_LAYOUT_UNITS_V2) / minEdge);
}

export type DeliverableProducibilityCodeV1 =
  | 'producible'
  | 'over-edge-limit'
  | 'over-pixel-limit';

/**
 * Can this build actually prepare this class?
 *
 * The overage is reported, not just the verdict: "A2 at 300 dpi needs 7086 px on
 * its long edge and the preparer stops at 2048" is a fact somebody can act on,
 * and "not supported" is not. `limitEdgePx`/`limitPixels` ride along so a reader
 * never has to go and find the limits module to interpret the numbers.
 */
export interface DeliverableProducibilityV1 {
  readonly code: DeliverableProducibilityCodeV1;
  readonly mediaWidthPx: number;
  readonly mediaHeightPx: number;
  readonly maxEdgePx: number;
  readonly limitEdgePx: number;
  readonly mediaPixels: number;
  readonly limitPixels: number;
}

export function deliverableProducibilityV1(entry: DeliverableClassV1): DeliverableProducibilityV1 {
  const geometry = deliverableGeometryV1(entry);
  const maxEdgePx = Math.max(geometry.mediaWidthPx, geometry.mediaHeightPx);
  const mediaPixels = geometry.mediaWidthPx * geometry.mediaHeightPx;
  const limits = STUDIO_PREPARATION_LIMITS_V1;
  const code: DeliverableProducibilityCodeV1 = maxEdgePx > limits.maxCanvasEdge
    ? 'over-edge-limit'
    : mediaPixels > limits.maxCanvasPixels ? 'over-pixel-limit' : 'producible';
  return Object.freeze({
    code,
    mediaWidthPx: geometry.mediaWidthPx,
    mediaHeightPx: geometry.mediaHeightPx,
    maxEdgePx,
    limitEdgePx: limits.maxCanvasEdge,
    mediaPixels,
    limitPixels: limits.maxCanvasPixels,
  });
}

/** Media aspect in bp (10000 = 1:1), the unit `dropAt` thresholds are stated in. */
export function deliverableAspectBpV1(entry: DeliverableClassV1): number {
  const geometry = deliverableGeometryV1(entry);
  return Math.round((geometry.mediaWidthPx * 10_000) / geometry.mediaHeightPx);
}
