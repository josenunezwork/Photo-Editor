/**
 * Marketplace main-image profiles: every numeric rule the checker applies.
 *
 * The numbers come from third-party seller guides, not from the marketplaces'
 * own pages, so each built-in profile says `sourceStatus:
 * 'third-party-guide-unverified'` until someone checks the official page.
 * Text, props and packaging claims are never machine-checked; the checker
 * reports them as `notChecked`.
 *
 * Walmart's minimum size is deliberately absent: published sources disagree,
 * so `resolveProfile('walmart', { walmartMin })` requires the caller to pick.
 */
import { isRecord } from '@/lib/guards';

import type { Size } from './types';

export type ProfileSourceStatus = 'third-party-guide-unverified' | 'owner-supplied' | 'verified-official';
export type RuleSeverity = 'warn' | 'fail';
export type ShadowPolicy = 'none' | 'contact-only' | 'any';
export type SquareRule = 'fail' | 'warn' | 'none';

export interface MarketplaceExportFormat {
  readonly kind: 'png' | 'jpeg';
  /** JPEG only, 1..100. */
  readonly quality: number;
  /** JPEG only. 4:4:4 keeps chroma at full resolution next to the edge. */
  readonly subsampling: '4:4:4';
}

export interface SubjectRules {
  /**
   * Opaque product pixels (`alpha >= 0.5`) as a share of the canvas, divided
   * by `fill.layoutTarget²` (the square a subject at the fill target spans).
   * Below this the product is specks or a sliver: fail.
   */
  readonly minOpaqueShareOfTarget: number;
  /**
   * Share of the opaque product pixels that differ visibly from the white
   * canvas. Below this the "product" is the white backdrop: fail.
   */
  readonly minVisibleFraction: number;
  /** Fraction of the source frame ring the matte touches above which the product may be cropped (warn) … */
  readonly borderContactWarn: number;
  /** … or is the backdrop or inverted (fail). */
  readonly borderContactFail: number;
  /** Layout scale (canvas px per source px) above which the image warns … */
  readonly enlargementWarn: number;
  /** … and fails: the product is too small in the source for this canvas. */
  readonly enlargementFail: number;
  /**
   * Subject contrast (`SubjectContrast.edgeRatio`): the outline's edge strength
   * over the surrounding texture's. Below `edgeRatioFail` the outline is no
   * stronger than the texture around it, so the "product" is a piece cut out of
   * texture (fail); below `edgeRatioWarn` it is only weakly stronger (warn).
   */
  readonly edgeRatioFail: number;
  readonly edgeRatioWarn: number;
  /**
   * Warn when the subject's colours overlap its surroundings' by at least this
   * (Bhattacharyya coefficient) while the surroundings are textured (ring
   * gradient at least `texturedRingGradient`): a piece of a pile of the same
   * stuff. On a flat backdrop a matching colour is a white-on-white product.
   */
  readonly colourOverlapWarn: number;
  readonly texturedRingGradient: number;
}

export interface MarketplaceProfile {
  readonly id: string;
  readonly label: string;
  readonly sourceStatus: ProfileSourceStatus;
  readonly background: {
    /** Minimum fraction of checked background pixels at exactly (255, 255, 255). */
    readonly exact255Min: number;
    readonly severity: RuleSeverity;
  };
  readonly fill: {
    /** Below this `fillLongest` the image fails; `null` means no hard minimum. */
    readonly min: number | null;
    /** Outside [targetMin, targetMax] the image warns. */
    readonly targetMin: number;
    readonly targetMax: number;
    /** The fill `planLayout` aims at. */
    readonly layoutTarget: number;
  };
  readonly size: {
    /** Longest side below this fails; `null` means no minimum. */
    readonly minLongest: number | null;
    /** Longest side below this warns; `null` means no recommendation. */
    readonly recommendedLongest: number | null;
    /** When set, any other dimensions fail. */
    readonly exact: Size | null;
  };
  readonly square: SquareRule;
  readonly exportCanvas: Size;
  /**
   * When true, `chooseExportCanvas` may export a smaller canvas than
   * `exportCanvas` (never below `size.minLongest`) so a small source is not
   * enlarged beyond `subject.enlargementWarn`. Ignored when `size.exact` is set.
   */
  readonly adaptiveCanvas: boolean;
  readonly exportFormat: MarketplaceExportFormat;
  readonly shadowPolicy: ShadowPolicy;
  /** Bbox centre offset (fraction of the canvas side) above which the image warns. */
  readonly centreTolerance: number;
  readonly edge: {
    /** p95 halo residual ΔE2000 in the outer ring above which the image warns. */
    readonly haloWarnP95: number;
    /** p95 halo residual ΔE2000 in the outer ring above which `haloSeverity` applies. */
    readonly haloP95Max: number;
    readonly haloSeverity: RuleSeverity;
    /** Mean inner-band fringe ΔE2000 above which the image warns. */
    readonly fringeMeanMax: number;
  };
  readonly drift: {
    readonly p99Max: number;
    readonly maxMax: number;
    /**
     * The eroded drift core must cover at least this fraction of the opaque
     * (`alpha >= 0.5`) product, or drift is reported as not measured (warn).
     * An empty core always fails: nothing was compared.
     */
    readonly minCoreCoverage: number;
  };
  /** Subject-presence rules: they look at the product itself, so no layout can pass them by construction. */
  readonly subject: SubjectRules;
  /** Present only on the unresolved Walmart template; the checker refuses such a profile. */
  readonly unresolvedOption?: 'walmartMin';
}

const PNG: MarketplaceExportFormat = Object.freeze({ kind: 'png', quality: 95, subsampling: '4:4:4' });
const DRIFT = Object.freeze({ p99Max: 0.5, maxMax: 2, minCoreCoverage: 0.5 });
/**
 * Halo limits, recalibrated 2026-11-06 on the 49 ABO pack shots run through
 * the real white-route cutout, against a grey ring injected 1–3 px outside the
 * same mattes (spec DEVIATION "halo recalibration"). Clean pack shots reach
 * p95 9.46, except one whose saturated red edges carry JPEG chroma bleed from
 * the source (15.19). A ring at grey 160 measures at least 21.6, and a ring at
 * grey 205 measures 9.5 to 13.8. The old single limit of 6 failed 10 clean
 * pack shots. Warning sits above the clean body, and failing sits between the
 * chroma-bleed outlier and the weakest grey-160 ring.
 */
export const HALO_WARN_P95 = 10;
export const HALO_P95_MAX = 16;
const STRICT_EDGE = Object.freeze({ haloWarnP95: HALO_WARN_P95, haloP95Max: HALO_P95_MAX, haloSeverity: 'fail' as const, fringeMeanMax: 12 });
/**
 * Subject-contrast defaults (2026-11-06). The limits are round, meaningful values, not fitted ones:
 * an outline no stronger than the texture around it (edge ratio 1), at most twice as strong (2), and
 * 90 % colour overlap with textured surroundings (ring gradient at least 2; white ABO sweeps measure
 * at most 0.7). They were checked against the bench using only the image kind as the label: 106 ABO
 * and Openverse product photos against 26 background-only photos, with the mattes of run
 * 20261106T104636-audit. The check left out one category at a time (39 categories: 15 ABO, 7
 * Openverse product, 17 background kinds) and refitted the limits on the rest: the 2 % and 10 %
 * quantiles of product edge ratio, and the 97 % quantile of product overlap over textured rings.
 * - The refitted limits ranged over 0.98–1.28, 1.63–2.20 and 0.896–0.917, which brackets the round
 *   values.
 * - Held out, the refitted rule failed 8 of 26 backgrounds, warned on 11 and passed 7. It failed 3 of
 *   106 products and no ABO image.
 * - The round rule fails 7 backgrounds and warns on 13. It fails 2 products, a pile of whisk debris
 *   and a hat's backdrop, and both are broken cutouts. It also warns on 14 Openverse products and on
 *   no ABO image.
 */
export const SUBJECT_CONTRAST_RULES = Object.freeze({
  edgeRatioFail: 1,
  edgeRatioWarn: 2,
  colourOverlapWarn: 0.9,
  texturedRingGradient: 2,
});

/**
 * Subject-presence defaults, calibrated 2026-11-06 on run 20261106T-mktfix-oldmasks: the
 * integration run's own SAM masks replayed through `--mask-dir`, so the known-bad mattes meet the
 * new checker unchanged.
 * - `minVisibleFraction` 0.2: the 10 backdrop-for-product mattes show at most 0.079 visible product.
 *   The whitest real products show at least 0.471: a white cup on white, at 0.477, and a headphone
 *   at 0.471.
 * - `minOpaqueShareOfTarget` 0.01: the thinnest real product, a fine necklace, is 0.033.
 * - `borderContact*`: see `MASK_BORDER_CONTACT_MAX` in `subject.ts`. Warn at 0.02, the point where
 *   a product clearly stands on the frame edge (ABO boots touch at most 0.102). Fail at 0.2.
 * - `enlargement*` 2 and 4: a source subject below 1/4 of the canvas subject is visibly soft. The
 *   40 px soap dispenser that passed before was enlarged 25 times.
 */
export const DEFAULT_SUBJECT_RULES: SubjectRules = Object.freeze({
  minOpaqueShareOfTarget: 0.01,
  minVisibleFraction: 0.2,
  borderContactWarn: 0.02,
  borderContactFail: 0.2,
  enlargementWarn: 2,
  enlargementFail: 4,
  ...SUBJECT_CONTRAST_RULES,
});

function freezeProfile(profile: MarketplaceProfile): MarketplaceProfile {
  for (const value of Object.values(profile)) if (value && typeof value === 'object') Object.freeze(value);
  return Object.freeze(profile);
}

const AMAZON_MAIN = freezeProfile({
  id: 'amazon-main',
  label: 'Amazon main image',
  sourceStatus: 'third-party-guide-unverified',
  background: { exact255Min: 0.995, severity: 'fail' },
  fill: { min: 0.85, targetMin: 0.85, targetMax: 0.9, layoutTarget: 0.875 },
  size: { minLongest: 1000, recommendedLongest: 2000, exact: null },
  square: 'warn',
  exportCanvas: { width: 2000, height: 2000 },
  adaptiveCanvas: true,
  exportFormat: PNG,
  shadowPolicy: 'contact-only',
  centreTolerance: 0.02,
  edge: STRICT_EDGE,
  drift: DRIFT,
  subject: DEFAULT_SUBJECT_RULES,
});

const SHOPIFY = freezeProfile({
  id: 'shopify',
  label: 'Shopify product image',
  sourceStatus: 'third-party-guide-unverified',
  background: { exact255Min: 0.995, severity: 'fail' },
  fill: { min: null, targetMin: 0.8, targetMax: 0.9, layoutTarget: 0.85 },
  size: { minLongest: null, recommendedLongest: null, exact: { width: 2048, height: 2048 } },
  square: 'fail',
  exportCanvas: { width: 2048, height: 2048 },
  adaptiveCanvas: false,
  exportFormat: PNG,
  shadowPolicy: 'any',
  centreTolerance: 0.02,
  edge: STRICT_EDGE,
  drift: DRIFT,
  subject: DEFAULT_SUBJECT_RULES,
});

const EBAY = freezeProfile({
  id: 'ebay',
  label: 'eBay listing photo',
  sourceStatus: 'third-party-guide-unverified',
  background: { exact255Min: 0.995, severity: 'warn' },
  fill: { min: null, targetMin: 0.8, targetMax: 0.9, layoutTarget: 0.85 },
  size: { minLongest: 500, recommendedLongest: 1600, exact: null },
  square: 'none',
  exportCanvas: { width: 1600, height: 1600 },
  adaptiveCanvas: true,
  exportFormat: PNG,
  shadowPolicy: 'any',
  centreTolerance: 0.02,
  edge: { haloWarnP95: HALO_WARN_P95, haloP95Max: HALO_P95_MAX, haloSeverity: 'warn', fringeMeanMax: 12 },
  drift: DRIFT,
  subject: DEFAULT_SUBJECT_RULES,
});

/** Walmart template: `size.minLongest` and `exportCanvas` are filled by `resolveProfile`. */
const WALMART_TEMPLATE = freezeProfile({
  id: 'walmart',
  label: 'Walmart main image',
  sourceStatus: 'third-party-guide-unverified',
  background: { exact255Min: 0.995, severity: 'fail' },
  fill: { min: null, targetMin: 0.85, targetMax: 0.9, layoutTarget: 0.875 },
  size: { minLongest: null, recommendedLongest: null, exact: null },
  square: 'fail',
  exportCanvas: { width: 2200, height: 2200 },
  adaptiveCanvas: true,
  exportFormat: PNG,
  shadowPolicy: 'contact-only',
  centreTolerance: 0.02,
  edge: STRICT_EDGE,
  drift: DRIFT,
  subject: DEFAULT_SUBJECT_RULES,
  unresolvedOption: 'walmartMin',
});

export const MARKETPLACE_PROFILES: Readonly<Record<'amazon-main' | 'shopify' | 'ebay' | 'walmart', MarketplaceProfile>> = Object.freeze({
  'amazon-main': AMAZON_MAIN,
  shopify: SHOPIFY,
  ebay: EBAY,
  walmart: WALMART_TEMPLATE,
});

export const WALMART_EXPORT_FLOOR = 2200;

export interface ResolveProfileOptions {
  /** Required for `walmart`: the minimum longest side the seller's category demands. */
  readonly walmartMin?: number;
  /** Shopify's exact-255 rule is configurable; `'any'` downgrades it to a warning. */
  readonly shopifyBackground?: 'exact-255' | 'any';
  /** Required for `custom`: a profile object with this module's schema. */
  readonly customJson?: unknown;
  /** Overrides the export format's kind (`--format`). */
  readonly format?: 'png' | 'jpeg';
  readonly jpegQuality?: number;
}

export class MarketplaceProfileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MarketplaceProfileError';
  }
}

function withFormat(profile: MarketplaceProfile, options: ResolveProfileOptions): MarketplaceProfile {
  if (options.format === undefined && options.jpegQuality === undefined) return profile;
  const quality = options.jpegQuality ?? profile.exportFormat.quality;
  if (!Number.isInteger(quality) || quality < 1 || quality > 100) throw new MarketplaceProfileError('JPEG quality must be an integer in 1..100.');
  return freezeProfile({ ...profile, exportFormat: { kind: options.format ?? profile.exportFormat.kind, quality, subsampling: '4:4:4' } });
}

/** Resolves a profile id (or `custom`) into a complete, frozen profile. */
export function resolveProfile(id: string, options: ResolveProfileOptions = {}): MarketplaceProfile {
  switch (id) {
    case 'amazon-main':
    case 'ebay':
      return withFormat(MARKETPLACE_PROFILES[id], options);
    case 'shopify':
      return withFormat(options.shopifyBackground === 'any'
        ? freezeProfile({ ...SHOPIFY, background: { ...SHOPIFY.background, severity: 'warn' } })
        : SHOPIFY, options);
    case 'walmart': {
      const min = options.walmartMin;
      if (min === undefined) throw new MarketplaceProfileError('The walmart profile needs --walmart-min: published minimum sizes disagree, so there is no default.');
      if (!Number.isInteger(min) || min < 100 || min > 10_000) throw new MarketplaceProfileError('--walmart-min must be an integer in 100..10000.');
      const side = Math.max(min, WALMART_EXPORT_FLOOR);
      const { unresolvedOption: _unresolved, ...template } = WALMART_TEMPLATE;
      return withFormat(freezeProfile({
        ...template,
        size: { minLongest: min, recommendedLongest: null, exact: null },
        exportCanvas: { width: side, height: side },
      }), options);
    }
    case 'custom':
      return withFormat(parseCustomProfile(options.customJson), options);
    default:
      throw new MarketplaceProfileError(`Unknown marketplace profile "${id}".`);
  }
}

function record(value: unknown, path: string): Record<string, unknown> {
  if (!isRecord(value)) throw new MarketplaceProfileError(`${path} must be an object.`);
  return value;
}

function num(value: unknown, path: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new MarketplaceProfileError(`${path} must be a number in ${min.toString()}..${max.toString()}.`);
  return value;
}

function bool(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') throw new MarketplaceProfileError(`${path} must be a boolean.`);
  return value;
}

function nullableInt(value: unknown, path: string): number | null {
  if (value === null) return null;
  const n = num(value, path, 1, 20_000);
  if (!Number.isInteger(n)) throw new MarketplaceProfileError(`${path} must be an integer.`);
  return n;
}

function oneOf<T extends string>(value: unknown, path: string, allowed: readonly T[]): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) throw new MarketplaceProfileError(`${path} must be one of ${allowed.join(', ')}.`);
  return value as T;
}

function size(value: unknown, path: string): Size {
  const raw = record(value, path);
  const width = nullableInt(raw.width, `${path}.width`), height = nullableInt(raw.height, `${path}.height`);
  if (width === null || height === null) throw new MarketplaceProfileError(`${path} needs a width and a height.`);
  return { width, height };
}

/** Validates an owner-supplied profile. Every field is required; nothing is defaulted silently. */
export function parseCustomProfile(json: unknown): MarketplaceProfile {
  const raw = record(json, 'custom profile');
  if (typeof raw.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,47}$/.test(raw.id)) throw new MarketplaceProfileError('custom profile id must be a lowercase slug.');
  if (raw.id in MARKETPLACE_PROFILES) throw new MarketplaceProfileError(`custom profile id "${raw.id}" collides with a built-in profile.`);
  if (typeof raw.label !== 'string' || raw.label.length === 0) throw new MarketplaceProfileError('custom profile label must be a non-empty string.');
  const background = record(raw.background, 'background');
  const fill = record(raw.fill, 'fill');
  const sizeRule = record(raw.size, 'size');
  const format = record(raw.exportFormat, 'exportFormat');
  const edge = record(raw.edge, 'edge');
  const drift = record(raw.drift, 'drift');
  const subject = record(raw.subject, 'subject');
  const parsedFill = {
    min: fill.min === null ? null : num(fill.min, 'fill.min', 0, 1),
    targetMin: num(fill.targetMin, 'fill.targetMin', 0, 1),
    targetMax: num(fill.targetMax, 'fill.targetMax', 0, 1),
    layoutTarget: num(fill.layoutTarget, 'fill.layoutTarget', 0.05, 1),
  };
  if (parsedFill.targetMin > parsedFill.targetMax) throw new MarketplaceProfileError('fill.targetMin must not exceed fill.targetMax.');
  if (typeof edge.haloWarnP95 === 'number' && typeof edge.haloP95Max === 'number' && edge.haloWarnP95 > edge.haloP95Max) throw new MarketplaceProfileError('edge.haloWarnP95 must not exceed edge.haloP95Max.');
  const quality = num(format.quality, 'exportFormat.quality', 1, 100);
  if (!Number.isInteger(quality)) throw new MarketplaceProfileError('exportFormat.quality must be an integer.');
  if (format.subsampling !== '4:4:4') throw new MarketplaceProfileError('exportFormat.subsampling must be "4:4:4".');
  return freezeProfile({
    id: raw.id,
    label: raw.label,
    sourceStatus: raw.sourceStatus === undefined ? 'owner-supplied' : oneOf(raw.sourceStatus, 'sourceStatus', ['third-party-guide-unverified', 'owner-supplied', 'verified-official']),
    background: { exact255Min: num(background.exact255Min, 'background.exact255Min', 0, 1), severity: oneOf(background.severity, 'background.severity', ['warn', 'fail']) },
    fill: parsedFill,
    size: {
      minLongest: nullableInt(sizeRule.minLongest, 'size.minLongest'),
      recommendedLongest: nullableInt(sizeRule.recommendedLongest, 'size.recommendedLongest'),
      exact: sizeRule.exact === null ? null : size(sizeRule.exact, 'size.exact'),
    },
    square: oneOf(raw.square, 'square', ['fail', 'warn', 'none']),
    exportCanvas: size(raw.exportCanvas, 'exportCanvas'),
    // Optional for profiles written before it existed; absent means a fixed canvas, and the report records the choice.
    adaptiveCanvas: raw.adaptiveCanvas === undefined ? false : bool(raw.adaptiveCanvas, 'adaptiveCanvas'),
    exportFormat: { kind: oneOf(format.kind, 'exportFormat.kind', ['png', 'jpeg']), quality, subsampling: '4:4:4' },
    shadowPolicy: oneOf(raw.shadowPolicy, 'shadowPolicy', ['none', 'contact-only', 'any']),
    centreTolerance: num(raw.centreTolerance, 'centreTolerance', 0, 0.5),
    edge: {
      haloWarnP95: num(edge.haloWarnP95, 'edge.haloWarnP95', 0, 100),
      haloP95Max: num(edge.haloP95Max, 'edge.haloP95Max', 0, 100),
      haloSeverity: oneOf(edge.haloSeverity, 'edge.haloSeverity', ['warn', 'fail']),
      fringeMeanMax: num(edge.fringeMeanMax, 'edge.fringeMeanMax', 0, 100),
    },
    drift: {
      p99Max: num(drift.p99Max, 'drift.p99Max', 0, 100),
      maxMax: num(drift.maxMax, 'drift.maxMax', 0, 100),
      minCoreCoverage: num(drift.minCoreCoverage, 'drift.minCoreCoverage', 0, 1),
    },
    subject: parseSubjectRules(subject),
  });
}

function parseSubjectRules(subject: Record<string, unknown>): SubjectRules {
  const rules = {
    minOpaqueShareOfTarget: num(subject.minOpaqueShareOfTarget, 'subject.minOpaqueShareOfTarget', 0, 1),
    minVisibleFraction: num(subject.minVisibleFraction, 'subject.minVisibleFraction', 0, 1),
    borderContactWarn: num(subject.borderContactWarn, 'subject.borderContactWarn', 0, 1),
    borderContactFail: num(subject.borderContactFail, 'subject.borderContactFail', 0, 1),
    enlargementWarn: num(subject.enlargementWarn, 'subject.enlargementWarn', 0.01, 1000),
    enlargementFail: num(subject.enlargementFail, 'subject.enlargementFail', 0.01, 1000),
    edgeRatioFail: num(subject.edgeRatioFail, 'subject.edgeRatioFail', 0, 1000),
    edgeRatioWarn: num(subject.edgeRatioWarn, 'subject.edgeRatioWarn', 0, 1000),
    colourOverlapWarn: num(subject.colourOverlapWarn, 'subject.colourOverlapWarn', 0, 1),
    texturedRingGradient: num(subject.texturedRingGradient, 'subject.texturedRingGradient', 0, 1000),
  };
  if (rules.edgeRatioFail > rules.edgeRatioWarn) throw new MarketplaceProfileError('subject.edgeRatioFail must not exceed subject.edgeRatioWarn.');
  if (rules.borderContactWarn > rules.borderContactFail) throw new MarketplaceProfileError('subject.borderContactWarn must not exceed subject.borderContactFail.');
  if (rules.enlargementWarn > rules.enlargementFail) throw new MarketplaceProfileError('subject.enlargementWarn must not exceed subject.enlargementFail.');
  return rules;
}
