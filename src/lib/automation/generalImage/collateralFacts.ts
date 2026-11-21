import type { GeneralImageInspectionRect } from './types';

/**
 * The host collateral gate's two summary sentences, owned in one place: the worker's collateral gate formats them and the browser's
 * critic-coverage reader parses them back out of a candidate summary. Byte-stable: golden gate reports and saved summaries hold them,
 * and the round-trip test breaks on any rewording of a prefix, suffix or the 'at x A-B, y C-D' box form.
 */
export type GeneralImageCollateralTier = 'strong' | 'evidence' | 'composite';
export type GeneralImageCollateralPlace = Readonly<{ reason: string; box: GeneralImageInspectionRect }>;

const SENTENCES: Readonly<Record<GeneralImageCollateralTier, Readonly<{ prefix: string; suffix: string }>>> = Object.freeze({
  strong: { prefix: 'Host collateral check flagged possible damage outside the requested change: ', suffix: ' Compare source and candidate crops there before accepting.' },
  evidence: { prefix: 'Host collateral evidence (weak signals for inspection, not proof of damage): ', suffix: ' Look at source and candidate crops there and judge each on sight.' },
  composite: { prefix: 'Composite inspection found possible defects: ', suffix: ' Judge each location against the original at native scale.' },
});
const BOX = /at x (\d+)-(\d+), y (\d+)-(\d+)/g;

/** One place as '<reason> at x A-B, y C-D' in source pixels. */
export const formatGeneralImageCollateralPlace = ({ reason, box }: GeneralImageCollateralPlace) => `${reason} at x ${box.x}-${box.x + box.width}, y ${box.y}-${box.y + box.height}`;
/** The tier's sentence over `places`, joined by '; '; callers decide when an empty list still yields a sentence. */
export function formatGeneralImageCollateralFact(tier: GeneralImageCollateralTier, places: readonly GeneralImageCollateralPlace[]): string {
  const { prefix, suffix } = SENTENCES[tier];
  return `${prefix}${places.map(formatGeneralImageCollateralPlace).join('; ')}.${suffix}`;
}

/** The tier's sentence found in a summary, prefix through suffix; '' when absent or cut off. */
export function generalImageCollateralSentence(summary: string, tier: GeneralImageCollateralTier): string {
  const { prefix, suffix } = SENTENCES[tier];
  const start = summary.indexOf(prefix); if (start < 0) return '';
  const end = summary.indexOf(suffix, start + prefix.length);
  return end < 0 ? '' : summary.slice(start, end + suffix.length);
}
/** Source-pixel boxes of the tier's sentence in a summary; [] when the sentence is absent. */
export function parseGeneralImageCollateralBoxes(summary: string, tier: GeneralImageCollateralTier): GeneralImageInspectionRect[] {
  return [...generalImageCollateralSentence(summary, tier).matchAll(BOX)].map(match => {
    const [x0, x1, y0, y1] = match.slice(1).map(Number) as [number, number, number, number];
    return { x: x0, y: y0, width: Math.max(0, x1 - x0), height: Math.max(0, y1 - y0) };
  });
}
