/**
 * Set consistency across one batch: the fill, centre and groundline spread,
 * robust outliers, and the identity of the preset and layout every image used.
 *
 * Outliers are values more than `madK` median absolute deviations from the
 * median. The MAD has a floor so a perfectly uniform set (MAD 0) does not flag
 * every sub-pixel wobble.
 */
import { median } from './color';
import type { MarketplaceImageMetrics } from './checker';
import type { Verdict } from './types';

/** The measurements the set summary reads; any caller that has them can summarize a set. */
export type SetSummaryMetrics = Pick<MarketplaceImageMetrics, 'fillLongest' | 'centreOffset' | 'groundline' | 'bgExact255Fraction'>;

export interface SetSummaryItem {
  readonly stem: string;
  readonly presetHash: string;
  /** Hash of the layout options; optional for callers with one fixed layout. */
  readonly layoutHash?: string;
  readonly metrics: SetSummaryMetrics;
}

export interface SetSummaryOptions {
  readonly madK?: number;
  readonly madFloor?: number;
  readonly exact255Threshold?: number;
}

export interface RobustSpread {
  readonly median: number;
  readonly mad: number;
}

export type SetMetric = 'fillLongest' | 'centreX' | 'centreY' | 'groundline';

export interface SetOutlier {
  readonly stem: string;
  readonly metric: SetMetric;
  readonly value: number;
  /** |value − median| ÷ max(MAD, floor). */
  readonly deviation: number;
}

export interface MarketplaceSetSummary {
  readonly count: number;
  readonly fillLongest: RobustSpread;
  readonly centreX: RobustSpread;
  readonly centreY: RobustSpread;
  readonly groundline: RobustSpread | null;
  readonly outliers: readonly SetOutlier[];
  readonly presetHashes: readonly string[];
  readonly presetHashIdentical: boolean;
  readonly layoutHashIdentical: boolean;
  readonly backgroundIdentical: boolean;
  readonly backgroundDeviants: readonly string[];
  readonly verdict: Verdict;
  readonly reasons: readonly string[];
}

export const SET_MAD_K = 3;
export const SET_MAD_FLOOR = 0.002;

function spread(values: readonly number[]): RobustSpread {
  const middle = median(values);
  return { median: middle, mad: median(values.map((value) => Math.abs(value - middle))) };
}

export function summarizeSet(items: readonly SetSummaryItem[], options: SetSummaryOptions = {}): MarketplaceSetSummary {
  const madK = options.madK ?? SET_MAD_K, floor = options.madFloor ?? SET_MAD_FLOOR, threshold = options.exact255Threshold ?? 0.995;
  const series: Record<SetMetric, { stem: string; value: number }[]> = { fillLongest: [], centreX: [], centreY: [], groundline: [] };
  for (const item of items) {
    const m = item.metrics;
    series.fillLongest.push({ stem: item.stem, value: m.fillLongest });
    series.centreX.push({ stem: item.stem, value: m.centreOffset.x });
    series.centreY.push({ stem: item.stem, value: m.centreOffset.y });
    if (m.groundline !== null) series.groundline.push({ stem: item.stem, value: m.groundline });
  }
  const spreads = {} as Record<SetMetric, RobustSpread>;
  const outliers: SetOutlier[] = [];
  for (const metric of ['fillLongest', 'centreX', 'centreY', 'groundline'] as const) {
    const entries = series[metric];
    spreads[metric] = spread(entries.map((entry) => entry.value));
    const scale = Math.max(spreads[metric].mad, floor);
    for (const entry of entries) {
      const deviation = Math.abs(entry.value - spreads[metric].median) / scale;
      if (deviation > madK) outliers.push({ stem: entry.stem, metric, value: entry.value, deviation });
    }
  }
  const presetHashes = [...new Set(items.map((item) => item.presetHash))].sort();
  const layoutHashes = new Set(items.map((item) => item.layoutHash ?? ''));
  const backgroundDeviants = items.filter((item) => item.metrics.bgExact255Fraction < threshold).map((item) => item.stem);
  const presetHashIdentical = presetHashes.length <= 1;
  const layoutHashIdentical = layoutHashes.size <= 1;
  const backgroundIdentical = backgroundDeviants.length === 0;
  const reasons: string[] = [];
  if (!presetHashIdentical) reasons.push(`shadow preset hash differs across the set (${presetHashes.length.toString()} distinct)`);
  if (!layoutHashIdentical) reasons.push('layout differs across the set');
  if (!backgroundIdentical) reasons.push(`${backgroundDeviants.length.toString()} image(s) below exact-255 ${threshold.toString()}`);
  if (outliers.length) reasons.push(`${outliers.length.toString()} outlier value(s) beyond ${madK.toString()} MAD`);
  const verdict: Verdict = !presetHashIdentical || !layoutHashIdentical || !backgroundIdentical ? 'fail' : outliers.length ? 'warn' : 'pass';
  return {
    count: items.length,
    fillLongest: spreads.fillLongest,
    centreX: spreads.centreX,
    centreY: spreads.centreY,
    groundline: series.groundline.length ? spreads.groundline : null,
    outliers,
    presetHashes,
    presetHashIdentical,
    layoutHashIdentical,
    backgroundIdentical,
    backgroundDeviants,
    verdict,
    reasons,
  };
}
