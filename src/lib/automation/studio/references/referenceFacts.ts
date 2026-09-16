/**
 * Reference facts (DT0 of the Designer Team program).
 *
 * A reference image today is reduced to `{digest, role, filename, w, h}` and
 * influences nothing: the Studio never looks at it and no model ever sees it.
 * This module defines what a reference image *is* to the rest of the program —
 * a bounded, locally computed, closed-vocabulary description.
 *
 * It exists for two reasons that pull in the same direction:
 *
 * 1. **Measure, don't perceive.** A VLM cannot read absolute colours or subtle
 *    tonal relationships off pixels. The useful thing to send about a reference
 *    is its numbers, as text, with stated units — not the picture.
 * 2. **Privacy by default.** Facts are derived in the browser and carry no
 *    pixels, so sending them needs no consent. Sending the *image* remains a
 *    separate, itemised consent under the ADR 0023 pattern.
 *
 * The palette here is also the value source `DesignColorSourceV2` indexes with
 * `{ source: 'reference', digest, rank }` — so when a candidate uses a colour
 * "from the reference", it is using a value extracted from the operator's own
 * image rather than one a model invented.
 */
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { digestCanonicalJson, type Sha256Hex } from '@/lib/automation/core/digest';
import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';
import { dimensionText } from '@/lib/shell/copyFormat';

export const REFERENCE_FACTS_V1 = 'reference-facts-v1' as const;

export const REFERENCE_FACTS_BUDGETS_V1 = Object.freeze({
  maxPaletteEntries: 8,
  maxEdge: 2_048,
});

export type ReferenceRoleV1 =
  | 'mood' | 'composition' | 'typography' | 'palette' | 'image-treatment' | 'avoid';
export type ReferenceContrastClassV1 = 'low' | 'medium' | 'high';

export interface ReferencePaletteEntryV1 {
  /** 0 is the most-covering colour; this is the index `DesignColorSourceV2` names. */
  readonly rank: number;
  readonly hex: string;
  /** Share of sampled pixels nearest this entry, in bp of the whole. */
  readonly coverageBp: number;
}

export interface ReferenceLuminanceV1 {
  readonly meanBp: number;
  readonly p05Bp: number;
  readonly p50Bp: number;
  readonly p95Bp: number;
}

export interface ReferenceSaturationV1 {
  /**
   * Mean chroma over the samples at or below `p95ChromaBp` — an upper-trimmed
   * mean, not a plain one. The trim is not a convenience: this record refuses
   * `meanChromaBp > p95ChromaBp`, and a plain mean legitimately exceeds its own
   * 95th percentile on a near-monochrome image carrying one saturated accent,
   * which is an entirely ordinary reference-board image. Clamping a plain mean
   * would be repair, which this program bans; trimming satisfies the invariant
   * by construction. The legend and the model-facing description both name it
   * as trimmed, because a number described as something it is not is worse than
   * no number at all.
   */
  readonly meanChromaBp: number;
  readonly p95ChromaBp: number;
}

export interface ReferenceSaliencyV1 {
  readonly x: number; readonly y: number; readonly width: number; readonly height: number;
}

export interface ReferenceFactsV1 {
  readonly version: typeof REFERENCE_FACTS_V1;
  readonly kind: 'reference-facts';
  /** The reference board item this describes. */
  readonly digest: Sha256Hex;
  readonly role: ReferenceRoleV1;
  readonly width: number;
  readonly height: number;
  /** width/height x 10000; 10000 = square, 17780 = 16:9. */
  readonly aspectBp: number;
  readonly palette: readonly ReferencePaletteEntryV1[];
  readonly luminance: ReferenceLuminanceV1;
  readonly contrastClass: ReferenceContrastClassV1;
  /** Signed: positive is warmer than neutral, negative cooler. bp of a unit ratio. */
  readonly warmthBp: number;
  readonly saturation: ReferenceSaturationV1;
  /** Permille-space box of the dominant subject, or null when none was found. */
  readonly saliency: ReferenceSaliencyV1 | null;
}

const DIGEST = /^[a-f0-9]{64}$/u;
const COLOR = /^#[a-f0-9]{6}$/u;
const ROLES = ['mood', 'composition', 'typography', 'palette', 'image-treatment', 'avoid'] as const;
const CONTRAST_CLASSES = ['low', 'medium', 'high'] as const;

export const REFERENCE_ROLES_V1: readonly ReferenceRoleV1[] = Object.freeze([...ROLES]);

/** The legend that must accompany any model-facing rendering of these numbers. */
export const REFERENCE_FACTS_LEGEND_V1 = Object.freeze({
  aspectBp: 'width/height x 10000; 10000 = square, 17780 = 16:9',
  coverageBp: 'share of sampled pixels, 10000 = 100%',
  luminanceBp: 'relative luminance x 10000; 0 = black, 10000 = white',
  warmthBp: 'signed warm/cool ratio x 10000; positive = warmer than neutral',
  chromaBp: 'chroma x 10000 on the same scale as luminance; the mean is upper-trimmed at p95',
  saliency: 'permille box of the canvas; 10000 = the full edge',
});

function oneOf<T extends string>(value: unknown, values: readonly T[]): value is T {
  return typeof value === 'string' && values.includes(value as T);
}
function integer(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}
function frozen<T extends object>(value: T): Readonly<T> { return Object.freeze(value); }

function paletteEntry(value: unknown, expectedRank: number): ReferencePaletteEntryV1 | null {
  const r = readExactDataRecord(value, { required: ['rank', 'hex', 'coverageBp'] });
  return r && r.rank === expectedRank && typeof r.hex === 'string' && COLOR.test(r.hex)
    && integer(r.coverageBp, 0, 10_000)
    ? frozen({ rank: expectedRank, hex: r.hex, coverageBp: r.coverageBp }) : null;
}

function luminance(value: unknown): ReferenceLuminanceV1 | null {
  const r = readExactDataRecord(value, { required: ['meanBp', 'p05Bp', 'p50Bp', 'p95Bp'] });
  if (!r || !integer(r.meanBp, 0, 10_000) || !integer(r.p05Bp, 0, 10_000)
    || !integer(r.p50Bp, 0, 10_000) || !integer(r.p95Bp, 0, 10_000)) return null;
  // Percentiles must be ordered; an unordered triple is a producer bug, not data.
  if (r.p05Bp > r.p50Bp || r.p50Bp > r.p95Bp) return null;
  return frozen({ meanBp: r.meanBp, p05Bp: r.p05Bp, p50Bp: r.p50Bp, p95Bp: r.p95Bp });
}

function saturation(value: unknown): ReferenceSaturationV1 | null {
  const r = readExactDataRecord(value, { required: ['meanChromaBp', 'p95ChromaBp'] });
  if (!r || !integer(r.meanChromaBp, 0, 10_000) || !integer(r.p95ChromaBp, 0, 10_000)) return null;
  if (r.meanChromaBp > r.p95ChromaBp) return null;
  return frozen({ meanChromaBp: r.meanChromaBp, p95ChromaBp: r.p95ChromaBp });
}

function saliency(value: unknown): ReferenceSaliencyV1 | null {
  const r = readExactDataRecord(value, { required: ['x', 'y', 'width', 'height'] });
  if (!r || !integer(r.x, 0, 10_000) || !integer(r.y, 0, 10_000)
    || !integer(r.width, 1, 10_000) || !integer(r.height, 1, 10_000)) return null;
  if (r.x + r.width > 10_000 || r.y + r.height > 10_000) return null;
  return frozen({ x: r.x, y: r.y, width: r.width, height: r.height });
}

/**
 * Admitted only when internally coherent: ranks are dense and ascending from 0,
 * coverage never exceeds the whole, percentiles are ordered, and the saliency
 * box is contained. Refused whole otherwise — these numbers become a model's
 * only view of the reference, so a silently repaired one would be a lie.
 */
export function parseReferenceFactsV1(value: unknown): ReferenceFactsV1 | null {
  const r = readExactDataRecord(value, {
    required: ['version', 'kind', 'digest', 'role', 'width', 'height', 'aspectBp', 'palette',
      'luminance', 'contrastClass', 'warmthBp', 'saturation', 'saliency'],
  });
  if (!r || r.version !== REFERENCE_FACTS_V1 || r.kind !== 'reference-facts') return null;
  if (typeof r.digest !== 'string' || !DIGEST.test(r.digest) || !oneOf(r.role, ROLES)) return null;
  if (!integer(r.width, 1, REFERENCE_FACTS_BUDGETS_V1.maxEdge)
    || !integer(r.height, 1, REFERENCE_FACTS_BUDGETS_V1.maxEdge)
    || !integer(r.aspectBp, 1, 1_000_000) || !integer(r.warmthBp, -10_000, 10_000)
    || !oneOf(r.contrastClass, CONTRAST_CLASSES)) return null;
  const tone = luminance(r.luminance);
  const chroma = saturation(r.saturation);
  const values = readDenseDataArray(r.palette, REFERENCE_FACTS_BUDGETS_V1.maxPaletteEntries);
  if (!tone || !chroma || !values || values.length === 0) return null;
  const box = r.saliency === null ? null : saliency(r.saliency);
  if (r.saliency !== null && !box) return null;

  const palette: ReferencePaletteEntryV1[] = [];
  let coverage = 0;
  let previousCoverage = 10_001;
  for (let index = 0; index < values.length; index += 1) {
    const parsed = paletteEntry(values[index], index);
    if (!parsed) return null;
    // Ranks are a covering order: never increasing in coverage as rank grows.
    if (parsed.coverageBp > previousCoverage) return null;
    previousCoverage = parsed.coverageBp;
    coverage += parsed.coverageBp;
    palette.push(parsed);
  }
  if (coverage > 10_000) return null;

  return frozen({
    version: REFERENCE_FACTS_V1, kind: 'reference-facts' as const, digest: r.digest, role: r.role,
    width: r.width, height: r.height, aspectBp: r.aspectBp,
    palette: Object.freeze(palette), luminance: tone, contrastClass: r.contrastClass,
    warmthBp: r.warmthBp, saturation: chroma, saliency: box,
  });
}

export function canonicalReferenceFactsV1(value: unknown): string {
  const parsed = parseReferenceFactsV1(value);
  if (!parsed) throw new TypeError('Invalid reference facts artifact.');
  return canonicalStableJson(parsed, AUTOMATION_CORE_BUDGETS.parser);
}

export async function digestReferenceFactsV1(value: unknown): Promise<Sha256Hex> {
  return digestCanonicalJson(
    JSON.parse(canonicalReferenceFactsV1(value)),
    AUTOMATION_CORE_BUDGETS.parser,
    { domain: REFERENCE_FACTS_V1 },
  );
}

/**
 * The deterministic text form a council prompt carries instead of the image.
 * Every number keeps its unit inline, so the string is self-describing even
 * when it is quoted out of context.
 */
export function describeReferenceFactsV1(facts: ReferenceFactsV1): string {
  const palette = facts.palette
    .map((entry) => `#${entry.rank} ${entry.hex} ${entry.coverageBp}bp`)
    .join(', ');
  const box = facts.saliency
    ? `${facts.saliency.x},${facts.saliency.y} ${dimensionText(facts.saliency.width, facts.saliency.height, '')} permille`
    : 'none';
  return [
    `reference ${facts.digest.slice(0, 12)} role=${facts.role}`,
    `size=${dimensionText(facts.width, facts.height, '')} aspectBp=${facts.aspectBp}`,
    `palette=[${palette}]`,
    `luminanceBp mean=${facts.luminance.meanBp} p05=${facts.luminance.p05Bp} p50=${facts.luminance.p50Bp} p95=${facts.luminance.p95Bp}`,
    `contrast=${facts.contrastClass} warmthBp=${facts.warmthBp}`,
    `chromaBp trimmedMean=${facts.saturation.meanChromaBp} p95=${facts.saturation.p95ChromaBp}`,
    `saliency=${box}`,
  ].join(' | ');
}
