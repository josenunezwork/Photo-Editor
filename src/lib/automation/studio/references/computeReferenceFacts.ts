/**
 * Reference-facts computation (DT4 of the Designer Team program, ADR 0042).
 *
 * `referenceFacts.ts` pinned WHAT a reference image is to the program. This is
 * the pure function that produces it: straight sRGB pixels in, a bounded closed
 * `ReferenceFactsV1` out, with nothing in between that touches a document, a
 * compositor, or the network.
 *
 * Two properties are load-bearing:
 *
 * 1. **Determinism.** These numbers become a value source — a candidate that
 *    uses `{ source: 'reference', digest, rank }` is naming rank N of THIS
 *    palette — and they are digested into artifacts. A palette that shifted
 *    between two runs over the same pixels would make a spec's colour depend on
 *    when it was rendered. So: no `Math.random`, no time, no locale, no Map
 *    iteration order carried into a result, and every comparator is total.
 * 2. **The producer cannot emit what the parser would refuse.** The result is
 *    handed to `parseReferenceFactsV1` before it is returned, so the structural
 *    invariants (dense ascending ranks, non-increasing coverage summing within
 *    the whole, ordered percentiles) are enforced on the way out by the same
 *    code that enforces them on the way in.
 *
 * Refusal, never repair: an image with no visible pixels, an aspect ratio the
 * grammar cannot express, or a buffer whose length disagrees with its stated
 * size is refused whole rather than described approximately.
 */
import {
  REFERENCE_FACTS_BUDGETS_V1,
  REFERENCE_FACTS_V1,
  REFERENCE_ROLES_V1,
  parseReferenceFactsV1,
  type ReferenceContrastClassV1,
  type ReferenceFactsV1,
  type ReferencePaletteEntryV1,
  type ReferenceRoleV1,
} from './referenceFacts';
import type { Sha256Hex } from '@/lib/automation/core/digest';

export const REFERENCE_FACTS_COMPUTATION_V1 = 'reference-facts-median-cut-v1' as const;

export const REFERENCE_FACTS_SAMPLE_BUDGETS_V1 = Object.freeze({
  /**
   * A reference is described, not reproduced. 16k samples resolve an 8-entry
   * palette far past the point where more pixels move a coverage figure by a
   * basis point, and they bound the work for a board of 24 images.
   */
  maxSamples: 16_384,
  /** 5 bits per channel: the classic median-cut histogram (Heckbert 1982). */
  histogramBits: 5,
  /** p95 − p05 luminance spread, in bp, below which the image reads flat. */
  contrastLowMaxBp: 3_000,
  contrastMediumMaxBp: 6_000,
});

export interface ReferenceSampleV1 {
  readonly digest: Sha256Hex;
  readonly role: ReferenceRoleV1;
  readonly width: number;
  readonly height: number;
  /** Straight (un-premultiplied) sRGB bytes; length === width * height * 4. */
  readonly rgba: Uint8ClampedArray;
}

/**
 * How each produced number is defined, for the reader who has to trust it.
 * `referenceFacts.ts` states the units; this states the method, which is the
 * other half a person needs before quoting a number at a model.
 */
export const REFERENCE_FACTS_METHOD_V1 = Object.freeze({
  sampling: 'one integer stride over both axes; fully transparent pixels are counted in the whole but described in nothing',
  palette: 'median cut over a 5-bit-per-channel histogram, boxes averaged count-weighted, identical hexes merged, ranked by coverage',
  coverage: 'floored share of ALL sampled pixels, so ranks stay non-increasing and the sum stays within the whole',
  luminance: 'WCAG relative luminance of linearised sRGB; percentiles are nearest-rank',
  contrastClass: 'p95 minus p05 luminance spread against the shipped thresholds',
  warmth: 'mean linear red minus mean linear blue, signed',
  chroma: 'max minus min sRGB channel; the mean is taken over the samples at or below p95',
  saliency: 'not computed in DT4 — the segmentation-backed box is recorded as follow-up work',
});

const DIGEST = /^[a-f0-9]{64}$/u;

/** sRGB → linear, precomputed once because every sample needs all three. */
const LINEAR = Object.freeze(Array.from({ length: 256 }, (_, value) => {
  const channel = value / 255;
  return channel <= 0.040_45 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}));

interface Bucket {
  readonly key: number;
  readonly red: number;
  readonly green: number;
  readonly blue: number;
  readonly count: number;
}

function integer(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}

function hex(red: number, green: number, blue: number): string {
  return `#${[red, green, blue].map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
}

/** Nearest-rank percentile over an ascending array; `values` is never empty. */
function percentile(values: readonly number[], fraction: number): number {
  const index = Math.min(values.length - 1, Math.max(0, Math.ceil(fraction * values.length) - 1));
  return values[index]!;
}

function bp(value: number): number {
  return Math.floor(value * 10_000);
}

function widestChannel(buckets: readonly Bucket[]): { readonly channel: 0 | 1 | 2; readonly range: number } {
  let lowRed = 255; let highRed = 0;
  let lowGreen = 255; let highGreen = 0;
  let lowBlue = 255; let highBlue = 0;
  for (const bucket of buckets) {
    if (bucket.red < lowRed) lowRed = bucket.red;
    if (bucket.red > highRed) highRed = bucket.red;
    if (bucket.green < lowGreen) lowGreen = bucket.green;
    if (bucket.green > highGreen) highGreen = bucket.green;
    if (bucket.blue < lowBlue) lowBlue = bucket.blue;
    if (bucket.blue > highBlue) highBlue = bucket.blue;
  }
  const red = highRed - lowRed;
  const green = highGreen - lowGreen;
  const blue = highBlue - lowBlue;
  // Ties resolve to the lowest channel index, so the split is reproducible.
  if (red >= green && red >= blue) return { channel: 0, range: red };
  if (green >= blue) return { channel: 1, range: green };
  return { channel: 2, range: blue };
}

function channelOf(bucket: Bucket, channel: 0 | 1 | 2): number {
  return channel === 0 ? bucket.red : channel === 1 ? bucket.green : bucket.blue;
}

/**
 * Median cut to at most `limit` boxes. Every comparator is total (channel then
 * histogram key) and the box chosen for each split is the first with the widest
 * range, so the same buckets always produce the same boxes.
 */
function medianCutBoxes(buckets: readonly Bucket[], limit: number): readonly (readonly Bucket[])[] {
  let boxes: (readonly Bucket[])[] = [buckets];
  while (boxes.length < limit) {
    let target = -1;
    let bestRange = -1;
    for (let index = 0; index < boxes.length; index += 1) {
      const box = boxes[index]!;
      if (box.length < 2) continue;
      const { range } = widestChannel(box);
      if (range > bestRange) { bestRange = range; target = index; }
    }
    if (target < 0) break;

    const box = boxes[target]!;
    const { channel } = widestChannel(box);
    const sorted = [...box].sort((left, right) => channelOf(left, channel) - channelOf(right, channel) || left.key - right.key);
    const total = sorted.reduce((sum, bucket) => sum + bucket.count, 0);
    let accumulated = 0;
    let split = 0;
    for (let index = 0; index < sorted.length; index += 1) {
      accumulated += sorted[index]!.count;
      if (accumulated * 2 >= total) { split = index + 1; break; }
    }
    // Both halves must be non-empty or the loop would never terminate.
    split = Math.min(Math.max(split, 1), sorted.length - 1);
    boxes = [...boxes.slice(0, target), sorted.slice(0, split), sorted.slice(split), ...boxes.slice(target + 1)];
  }
  return boxes;
}

function paletteFrom(buckets: readonly Bucket[], sampled: number): readonly ReferencePaletteEntryV1[] {
  const merged = new Map<string, number>();
  for (const box of medianCutBoxes(buckets, REFERENCE_FACTS_BUDGETS_V1.maxPaletteEntries)) {
    let red = 0;
    let green = 0;
    let blue = 0;
    let count = 0;
    for (const bucket of box) {
      red += bucket.red * bucket.count;
      green += bucket.green * bucket.count;
      blue += bucket.blue * bucket.count;
      count += bucket.count;
    }
    if (count === 0) continue;
    // Two boxes can round to one colour on a near-flat image. Merging keeps the
    // ranks meaningful; leaving both would spend a rank on a duplicate.
    const value = hex(Math.round(red / count), Math.round(green / count), Math.round(blue / count));
    merged.set(value, (merged.get(value) ?? 0) + count);
  }
  const ranked = [...merged.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .map(([value, count], rank) => Object.freeze({
      rank,
      hex: value,
      // Floored: floor is monotone, so a non-increasing count order stays a
      // non-increasing coverage order, and the sum can never exceed the whole.
      coverageBp: Math.floor((count * 10_000) / sampled),
    }));
  return Object.freeze(ranked);
}

/**
 * Compute the closed local description of a reference image.
 *
 * Returns null — never a partial or approximate description — when the sample
 * is not describable: a malformed buffer, an aspect ratio outside the grammar's
 * range, or an image with no visible pixel at all.
 */
export function computeReferenceFactsV1(sample: ReferenceSampleV1): ReferenceFactsV1 | null {
  const { digest, role, width, height, rgba } = sample;
  if (typeof digest !== 'string' || !DIGEST.test(digest)) return null;
  if (!REFERENCE_ROLES_V1.includes(role)) return null;
  if (!integer(width, 1, REFERENCE_FACTS_BUDGETS_V1.maxEdge)) return null;
  if (!integer(height, 1, REFERENCE_FACTS_BUDGETS_V1.maxEdge)) return null;
  if (!(rgba instanceof Uint8ClampedArray) || rgba.length !== width * height * 4) return null;

  const aspectBp = Math.round((width * 10_000) / height);
  // The grammar caps aspect at 100:1. A strip past that is refused rather than
  // described with a number the parser would reject anyway.
  if (!integer(aspectBp, 1, 1_000_000)) return null;

  const stride = Math.max(1, Math.ceil(Math.sqrt((width * height) / REFERENCE_FACTS_SAMPLE_BUDGETS_V1.maxSamples)));
  const histogram = new Map<number, { red: number; green: number; blue: number; count: number }>();
  const luminances: number[] = [];
  const chromas: number[] = [];
  let sampled = 0;
  let warmthSum = 0;

  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      sampled += 1;
      const offset = (y * width + x) * 4;
      // Fully transparent pixels are part of the whole — that is why coverage
      // can sum to less than 10000 — but they have no colour to describe.
      if (rgba[offset + 3] === 0) continue;
      const red = rgba[offset]!;
      const green = rgba[offset + 1]!;
      const blue = rgba[offset + 2]!;
      const key = ((red >> 3) << 10) | ((green >> 3) << 5) | (blue >> 3);
      const entry = histogram.get(key);
      if (entry) {
        entry.red += red; entry.green += green; entry.blue += blue; entry.count += 1;
      } else {
        histogram.set(key, { red, green, blue, count: 1 });
      }
      const linearRed = LINEAR[red]!;
      const linearGreen = LINEAR[green]!;
      const linearBlue = LINEAR[blue]!;
      luminances.push(0.2126 * linearRed + 0.7152 * linearGreen + 0.0722 * linearBlue);
      chromas.push((Math.max(red, green, blue) - Math.min(red, green, blue)) / 255);
      warmthSum += linearRed - linearBlue;
    }
  }
  if (luminances.length === 0 || sampled === 0) return null;

  // Sorting the histogram by key removes the last dependence on insertion
  // order, so the palette does not depend on which pixel was scanned first.
  const buckets: readonly Bucket[] = Object.freeze([...histogram.entries()]
    .sort((left, right) => left[0] - right[0])
    .map(([key, entry]) => Object.freeze({
      key,
      red: entry.red / entry.count,
      green: entry.green / entry.count,
      blue: entry.blue / entry.count,
      count: entry.count,
    })));

  luminances.sort((left, right) => left - right);
  chromas.sort((left, right) => left - right);
  const described = luminances.length;
  const meanLuminance = luminances.reduce((sum, value) => sum + value, 0) / described;
  const p05Bp = bp(percentile(luminances, 0.05));
  const p50Bp = bp(percentile(luminances, 0.5));
  const p95Bp = bp(percentile(luminances, 0.95));
  const spreadBp = p95Bp - p05Bp;
  const contrastClass: ReferenceContrastClassV1 = spreadBp <= REFERENCE_FACTS_SAMPLE_BUDGETS_V1.contrastLowMaxBp
    ? 'low' : spreadBp <= REFERENCE_FACTS_SAMPLE_BUDGETS_V1.contrastMediumMaxBp ? 'medium' : 'high';

  /**
   * The chroma mean is taken over the samples at or below p95, and that is a
   * deliberate choice rather than a convenience. `parseReferenceFactsV1`
   * refuses `meanChromaBp > p95ChromaBp`, and a plain mean legitimately exceeds
   * its own 95th percentile on a near-monochrome image carrying one saturated
   * accent — a very ordinary reference-board image. Clamping the plain mean
   * would be repair, which this program bans; an upper-trimmed mean satisfies
   * the invariant by construction and is an honest statistic in its own right.
   */
  const chromaIndex = Math.min(chromas.length - 1, Math.max(0, Math.ceil(0.95 * chromas.length) - 1));
  const trimmed = chromas.slice(0, chromaIndex + 1);
  const meanChromaBp = bp(trimmed.reduce((sum, value) => sum + value, 0) / trimmed.length);
  const p95ChromaBp = bp(chromas[chromaIndex]!);

  return parseReferenceFactsV1({
    version: REFERENCE_FACTS_V1,
    kind: 'reference-facts',
    digest,
    role,
    width,
    height,
    aspectBp,
    palette: paletteFrom(buckets, sampled),
    luminance: { meanBp: bp(meanLuminance), p05Bp, p50Bp, p95Bp },
    contrastClass,
    warmthBp: Math.round((warmthSum / described) * 10_000),
    saturation: { meanChromaBp, p95ChromaBp },
    // DT4 does not compute saliency: the box wants the shipped segmentation
    // model, which is heavy and human-review-gated. Recorded as follow-up work
    // rather than approximated with a centre-weighted guess that would read
    // like a measurement.
    saliency: null,
  });
}
