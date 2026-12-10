import {
  summarizeCatalogueSetMetrics,
  type CatalogueSetMetrics,
  type CatalogueSetRowMetrics,
  type CatalogueSetShadowStyle,
} from '@/lib/automation/generalImage/catalogueSetSummary';
import { HAND_BUILT_MAX_MARGIN, HAND_BUILT_MIN_MARGIN } from '@/lib/automation/generalImage/methodHandBuiltLimits';
import {
  GENERAL_IMAGE_METHOD_MARK_LIMITS,
  type GeneralImageMethodRecipeShadow,
  type GeneralImageMethodWhenTooSmall,
} from '@/lib/automation/generalImage/methodRecipeTypes';
import { deltaE2000Srgb8, percentileSorted } from '@/lib/marketplace/color';

/** Long edges of the hand-built Look canvases (`HAND_BUILT_SIZES`), smallest first. */
export const SET_TARGET_LONG_EDGES = [1000, 1200, 1600, 2000] as const;
/** Sources shorter than this never set the canvas size while longer ones exist. */
export const SET_TARGET_QUALIFYING_LONG_EDGE = 800;
export const SET_TARGET_MIN_SAMPLES = 3;
export const SET_TARGET_MAX_SAMPLES = 12;
/** A backdrop this close (CIEDE2000) to pure white is written as `#ffffff`. */
const WHITE_SNAP_DE00 = 1;

export interface CatalogueSetTarget {
  readonly schema: 'catalogue-set-target-v1';
  readonly target: {
    readonly width: number;
    readonly height: number;
    readonly margin: number;
    readonly background: string;
    readonly shadow: GeneralImageMethodRecipeShadow;
    readonly baselineFraction: number | null;
    readonly maxEnlargement: number;
    readonly whenTooSmall: GeneralImageMethodWhenTooSmall;
  };
  readonly cohortFit: {
    readonly longEdgeCount: number;
    readonly qualifyingCount: number;
    readonly qualifyingP25LongEdge: number;
    readonly smallSourceCount: number;
  };
  readonly sampleAgreement: {
    readonly marginMad: number;
    readonly backgroundDe00Max: number;
    readonly shadowStyle: CatalogueSetShadowStyle;
    readonly shadowConsensus: string;
    readonly incompatibleSampleIds: readonly string[];
  };
  readonly warnings: readonly string[];
}

const round = (value: number, step: number): number => Math.round(Math.round(value / step) * step * 10_000) / 10_000;

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** The Look margin a sample shows: the tighter of its horizontal and vertical mean margins (the long axis). */
function sampleMargin(row: CatalogueSetRowMetrics): number | null {
  const m = row.margins;
  return m ? Math.min((m.left + m.right) / 2, (m.top + m.bottom) / 2) : null;
}

function shadowFor(set: CatalogueSetMetrics): GeneralImageMethodRecipeShadow {
  // Remove only when every measurable sample agrees there is no shadow; anything else keeps what the photo has.
  const { styleCounts, measuredCount } = set.shadow;
  return measuredCount > 0 && styleCounts.none === measuredCount && measuredCount === set.count ? 'remove' : 'keep';
}

/**
 * Derives a Look target (canvas, margin, backdrop, shadow, enlargement policy) from 3-12 sample measurements.
 * The canvas is the largest standard edge no longer than the 25th-percentile qualifying source long edge, so a
 * 1000 px supplier feed gets 1000 x 1000 instead of a 2000 px canvas every row would have to be enlarged into.
 * `folderLongEdges` (header-only dimensions of the whole folder) widens the size cohort beyond the samples.
 * Pure: no files, no network, deterministic.
 */
export function deriveSetTarget(
  samples: readonly CatalogueSetRowMetrics[],
  options: { readonly folderLongEdges?: readonly number[]; readonly maxEnlargement?: number } = {},
): CatalogueSetTarget {
  if (samples.length < SET_TARGET_MIN_SAMPLES || samples.length > SET_TARGET_MAX_SAMPLES) {
    throw new RangeError(`deriveSetTarget needs ${SET_TARGET_MIN_SAMPLES}-${SET_TARGET_MAX_SAMPLES} samples, got ${samples.length}.`);
  }
  const limits = GENERAL_IMAGE_METHOD_MARK_LIMITS;
  const maxEnlargement = Math.min(limits.maxEnlargement, Math.max(limits.minEnlargement,
    options.maxEnlargement ?? limits.defaultEnlargement));
  const set = summarizeCatalogueSetMetrics(samples);
  const warnings: string[] = [];

  const incompatibleSampleIds = set.rows.filter(r => r.flags.length > 0).map(r => r.photoId);
  const agreeing = samples.filter(s => !incompatibleSampleIds.includes(s.photoId));
  const basis = agreeing.length >= 2 ? agreeing : samples;
  if (incompatibleSampleIds.length) {
    warnings.push(`${incompatibleSampleIds.length} sample(s) disagree with the rest and were left out: ${incompatibleSampleIds.join(', ')}.`);
  }

  // Canvas: portrait 4:5 only when the samples are clearly portrait; otherwise square.
  const aspect = median(basis.map(s => s.height / Math.max(1, s.width)));
  const portrait = aspect >= 1.2;
  const longEdges = (options.folderLongEdges?.length ? options.folderLongEdges : samples.map(s => Math.max(s.width, s.height)))
    .filter(edge => Number.isFinite(edge) && edge > 0);
  const qualifying = longEdges.filter(edge => edge >= SET_TARGET_QUALIFYING_LONG_EDGE);
  const cohort = [...(qualifying.length ? qualifying : longEdges)].sort((a, b) => a - b);
  const p25 = cohort.length ? Math.round(percentileSorted(cohort, 0.25)) : SET_TARGET_LONG_EDGES[0];
  const canvasLong = [...SET_TARGET_LONG_EDGES].reverse().find(edge => edge <= p25) ?? SET_TARGET_LONG_EDGES[0];
  const width = portrait ? Math.round(canvasLong * 0.8) : canvasLong;
  const height = canvasLong;
  const smallSourceCount = longEdges.filter(edge => edge * maxEnlargement < canvasLong).length;
  const whenTooSmall: GeneralImageMethodWhenTooSmall = smallSourceCount > 0 ? 'keep-size' : 'needs-check';
  if (!qualifying.length) warnings.push(`No source reaches ${SET_TARGET_QUALIFYING_LONG_EDGE} px; the canvas is the smallest standard size.`);
  if (smallSourceCount) {
    warnings.push(`${smallSourceCount} source(s) would need more than ${maxEnlargement}x to fill ${canvasLong} px; they keep their size.`);
  }

  const margins = basis.flatMap(s => { const m = sampleMargin(s); return m === null ? [] : [m]; });
  const rawMargin = margins.length ? median(margins) : 0.075;
  const margin = round(Math.min(HAND_BUILT_MAX_MARGIN, Math.max(HAND_BUILT_MIN_MARGIN, rawMargin)), 0.005);
  const marginMad = margins.length ? round(median(margins.map(m => Math.abs(m - rawMargin))), 0.0001) : 0;

  const rgb = [0, 1, 2].map(c => Math.round(median(basis.map(s => s.backdropRgb[c]!)))) as [number, number, number];
  const nearWhite = deltaE2000Srgb8(rgb[0], rgb[1], rgb[2], 255, 255, 255) <= WHITE_SNAP_DE00;
  const background = nearWhite ? '#ffffff' : `#${rgb.map(c => c.toString(16).padStart(2, '0')).join('')}`;

  const { style, styleCounts, measuredCount } = set.shadow;
  const consensusCount = style === 'contact' || style === 'none' || style === 'directional' ? styleCounts[style] : 0;
  const shadowConsensus = style === 'mixed' || style === 'unknown' ? `${style} (${measuredCount}/${set.count} measured)`
    : `${style} (${consensusCount}/${measuredCount})`;
  if (style === 'unknown') warnings.push('Shadows could not be measured on most samples; the Look keeps each photo\'s shadow.');
  if (style === 'mixed') warnings.push('Samples disagree on shadow style; the Look keeps each photo\'s shadow.');

  const groundlines = basis.flatMap(s => s.groundlineY === null ? [] : [s.groundlineY]);

  return {
    schema: 'catalogue-set-target-v1',
    target: {
      width,
      height,
      margin,
      background,
      shadow: shadowFor(set),
      baselineFraction: groundlines.length ? round(median(groundlines), 0.0001) : null,
      maxEnlargement,
      whenTooSmall,
    },
    cohortFit: { longEdgeCount: longEdges.length, qualifyingCount: qualifying.length, qualifyingP25LongEdge: p25, smallSourceCount },
    sampleAgreement: {
      marginMad,
      backgroundDe00Max: set.backdrop.de00 ? Math.max(...set.rows.map(r => r.backdropDe00)) : 0,
      shadowStyle: style,
      shadowConsensus,
      incompatibleSampleIds,
    },
    warnings,
  };
}
