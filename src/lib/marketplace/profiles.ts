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
  readonly exportFormat: MarketplaceExportFormat;
  readonly shadowPolicy: ShadowPolicy;
  /** Bbox centre offset (fraction of the canvas side) above which the image warns. */
  readonly centreTolerance: number;
  readonly edge: {
    /** p95 halo residual ΔE2000 in the outer ring above which `haloSeverity` applies. */
    readonly haloP95Max: number;
    readonly haloSeverity: RuleSeverity;
    /** Mean inner-band fringe ΔE2000 above which the image warns. */
    readonly fringeMeanMax: number;
  };
  readonly drift: {
    readonly p99Max: number;
    readonly maxMax: number;
  };
  /** Present only on the unresolved Walmart template; the checker refuses such a profile. */
  readonly unresolvedOption?: 'walmartMin';
}

const PNG: MarketplaceExportFormat = Object.freeze({ kind: 'png', quality: 95, subsampling: '4:4:4' });
const DRIFT = Object.freeze({ p99Max: 0.5, maxMax: 2 });
const STRICT_EDGE = Object.freeze({ haloP95Max: 6, haloSeverity: 'fail' as const, fringeMeanMax: 12 });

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
  exportFormat: PNG,
  shadowPolicy: 'contact-only',
  centreTolerance: 0.02,
  edge: STRICT_EDGE,
  drift: DRIFT,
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
  exportFormat: PNG,
  shadowPolicy: 'any',
  centreTolerance: 0.02,
  edge: STRICT_EDGE,
  drift: DRIFT,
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
  exportFormat: PNG,
  shadowPolicy: 'any',
  centreTolerance: 0.02,
  edge: { haloP95Max: 6, haloSeverity: 'warn', fringeMeanMax: 12 },
  drift: DRIFT,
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
  exportFormat: PNG,
  shadowPolicy: 'contact-only',
  centreTolerance: 0.02,
  edge: STRICT_EDGE,
  drift: DRIFT,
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
  const parsedFill = {
    min: fill.min === null ? null : num(fill.min, 'fill.min', 0, 1),
    targetMin: num(fill.targetMin, 'fill.targetMin', 0, 1),
    targetMax: num(fill.targetMax, 'fill.targetMax', 0, 1),
    layoutTarget: num(fill.layoutTarget, 'fill.layoutTarget', 0.05, 1),
  };
  if (parsedFill.targetMin > parsedFill.targetMax) throw new MarketplaceProfileError('fill.targetMin must not exceed fill.targetMax.');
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
    exportFormat: { kind: oneOf(format.kind, 'exportFormat.kind', ['png', 'jpeg']), quality, subsampling: '4:4:4' },
    shadowPolicy: oneOf(raw.shadowPolicy, 'shadowPolicy', ['none', 'contact-only', 'any']),
    centreTolerance: num(raw.centreTolerance, 'centreTolerance', 0, 0.5),
    edge: {
      haloP95Max: num(edge.haloP95Max, 'edge.haloP95Max', 0, 100),
      haloSeverity: oneOf(edge.haloSeverity, 'edge.haloSeverity', ['warn', 'fail']),
      fringeMeanMax: num(edge.fringeMeanMax, 'edge.fringeMeanMax', 0, 100),
    },
    drift: { p99Max: num(drift.p99Max, 'drift.p99Max', 0, 100), maxMax: num(drift.maxMax, 'drift.maxMax', 0, 100) },
  });
}
