import { describe, expect, it } from 'vitest';
import {
  REFERENCE_FACTS_BUDGETS_V1,
  canonicalReferenceFactsV1,
  describeReferenceFactsV1,
  parseReferenceFactsV1,
  type ReferenceRoleV1,
} from './referenceFacts';
import { computeReferenceFactsV1, type ReferenceSampleV1 } from './computeReferenceFacts';

const DIGEST = 'a'.repeat(64);

/** Paints `width * height` pixels from a pure function of the coordinate. */
function image(
  width: number,
  height: number,
  paint: (x: number, y: number) => readonly [number, number, number, number],
): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [red, green, blue, alpha] = paint(x, y);
      const offset = (y * width + x) * 4;
      rgba[offset] = red; rgba[offset + 1] = green; rgba[offset + 2] = blue; rgba[offset + 3] = alpha;
    }
  }
  return rgba;
}

function sample(overrides: Partial<ReferenceSampleV1> = {}): ReferenceSampleV1 {
  const width = overrides.width ?? 40;
  const height = overrides.height ?? 20;
  return {
    digest: DIGEST,
    role: 'palette',
    width,
    height,
    // Two thirds white, one third a saturated red: an easy palette to reason
    // about by hand, which is what makes the coverage assertions meaningful.
    rgba: overrides.rgba ?? image(width, height, (x) => (x < 27 ? [255, 255, 255, 255] : [204, 0, 0, 255])),
    ...overrides,
  };
}

function computed(overrides: Partial<ReferenceSampleV1> = {}) {
  const facts = computeReferenceFactsV1(sample(overrides));
  if (!facts) throw new Error('Expected the reference sample to describe.');
  return facts;
}

describe('Reference facts computation', () => {
  it('produces facts its own parser admits', () => {
    const facts = computed();

    // The producer runs its result through the parser, so this asserts the
    // contract rather than re-deriving it: what comes back IS parsed output.
    expect(parseReferenceFactsV1(facts)).toEqual(facts);
    expect(facts.version).toBe('reference-facts-v1');
    expect(facts.digest).toBe(DIGEST);
    expect(facts.role).toBe('palette');
    expect(facts.saliency).toBeNull();
  });

  it('ranks the palette by coverage, densely, without exceeding the whole', () => {
    const facts = computed();

    expect(facts.palette.length).toBeGreaterThanOrEqual(2);
    expect(facts.palette.map((entry) => entry.rank)).toEqual(facts.palette.map((_, index) => index));
    expect(facts.palette[0]!.hex).toBe('#ffffff');
    expect(facts.palette[0]!.coverageBp).toBe(6_750);
    expect(facts.palette[1]!.hex).toBe('#cc0000');
    expect(facts.palette[1]!.coverageBp).toBe(3_250);

    let previous = 10_001;
    let total = 0;
    for (const entry of facts.palette) {
      expect(entry.coverageBp).toBeLessThanOrEqual(previous);
      previous = entry.coverageBp;
      total += entry.coverageBp;
    }
    expect(total).toBeLessThanOrEqual(10_000);
  });

  it('is deterministic over the same pixels, and over a copy of them', () => {
    const first = computed();
    const second = computed();
    const copied = computeReferenceFactsV1(sample({ rgba: new Uint8ClampedArray(sample().rgba) }));

    expect(canonicalReferenceFactsV1(second)).toBe(canonicalReferenceFactsV1(first));
    expect(copied).not.toBeNull();
    expect(canonicalReferenceFactsV1(copied)).toBe(canonicalReferenceFactsV1(first));
  });

  it('does not mutate the pixels it was given', () => {
    const rgba = sample().rgba;
    const before = new Uint8ClampedArray(rgba);

    computeReferenceFactsV1(sample({ rgba }));

    expect(Array.from(rgba)).toEqual(Array.from(before));
  });

  it('caps the palette at the grammar budget on a photographic gradient', () => {
    const facts = computed({
      width: 128,
      height: 128,
      rgba: image(128, 128, (x, y) => [x * 2, y * 2, (x + y), 255]),
    });

    expect(facts.palette.length).toBeLessThanOrEqual(REFERENCE_FACTS_BUDGETS_V1.maxPaletteEntries);
    expect(facts.palette.length).toBeGreaterThan(4);
  });

  it('reads tone as ordered percentiles and a contrast class', () => {
    const flat = computed({ rgba: image(40, 20, () => [128, 128, 128, 255]) });
    // Three equal bands, so each percentile lands in a different one and the
    // ordering assertion is about the statistic rather than about a tie.
    const banded = computed({
      rgba: image(40, 20, (x) => (x < 13 ? [0, 0, 0, 255] : x < 27 ? [128, 128, 128, 255] : [255, 255, 255, 255])),
    });

    expect(flat.contrastClass).toBe('low');
    expect(flat.luminance.p05Bp).toBe(flat.luminance.p95Bp);
    expect(banded.contrastClass).toBe('high');
    expect(banded.luminance.p05Bp).toBeLessThan(banded.luminance.p50Bp);
    expect(banded.luminance.p50Bp).toBeLessThan(banded.luminance.p95Bp);
    expect(banded.luminance.p95Bp).toBe(10_000);
  });

  it('signs warmth toward the dominant end of the spectrum', () => {
    const warm = computed({ rgba: image(40, 20, () => [220, 120, 40, 255]) });
    const cool = computed({ rgba: image(40, 20, () => [40, 120, 220, 255]) });
    const neutral = computed({ rgba: image(40, 20, () => [128, 128, 128, 255]) });

    expect(warm.warmthBp).toBeGreaterThan(0);
    expect(cool.warmthBp).toBeLessThan(0);
    expect(neutral.warmthBp).toBe(0);
    expect(warm.warmthBp).toBe(-cool.warmthBp);
  });

  it('keeps the chroma mean inside the grammar even on a monochrome image with one accent', () => {
    // The case that forced the upper-trimmed mean: 96% grey, 4% saturated. A
    // plain mean here exceeds its own 95th percentile, and the DT0 parser
    // refuses that pair — so the producer would have had to clamp, i.e. repair.
    const facts = computed({
      width: 50,
      height: 20,
      rgba: image(50, 20, (x) => (x < 48 ? [128, 128, 128, 255] : [255, 0, 0, 255])),
    });

    expect(facts.saturation.meanChromaBp).toBeLessThanOrEqual(facts.saturation.p95ChromaBp);
    expect(facts.saturation.meanChromaBp).toBe(0);
    expect(parseReferenceFactsV1(facts)).toEqual(facts);
  });

  it('counts transparent pixels in the whole but describes none of them', () => {
    const facts = computed({
      width: 40,
      height: 20,
      rgba: image(40, 20, (x) => (x < 20 ? [0, 0, 255, 255] : [0, 0, 0, 0])),
    });

    expect(facts.palette).toHaveLength(1);
    expect(facts.palette[0]!.hex).toBe('#0000ff');
    // Half the image is invisible, so the palette covers half of the whole.
    expect(facts.palette[0]!.coverageBp).toBe(5_000);
  });

  it('states its aspect in the grammar units', () => {
    expect(computed({ width: 40, height: 20 }).aspectBp).toBe(20_000);
    expect(computed({ width: 32, height: 32, rgba: image(32, 32, () => [10, 20, 30, 255]) }).aspectBp).toBe(10_000);
  });

  it('describes itself through the shipped legend', () => {
    const text = describeReferenceFactsV1(computed());

    expect(text).toContain('role=palette');
    expect(text).toContain('#0 #ffffff 6750bp');
    expect(text).toContain('saliency=none');
  });

  it('refuses a sample it cannot describe', () => {
    const cases: readonly (readonly [string, Partial<ReferenceSampleV1>])[] = [
      ['a short digest', { digest: 'a'.repeat(63) }],
      ['an uppercase digest', { digest: 'A'.repeat(64) }],
      ['an unknown role', { role: 'vibes' as unknown as ReferenceRoleV1 }],
      ['a zero width', { width: 0 }],
      ['a fractional height', { height: 20.5 }],
      ['an edge past the budget', { width: REFERENCE_FACTS_BUDGETS_V1.maxEdge + 1 }],
      ['a buffer that disagrees with the stated size', { rgba: new Uint8ClampedArray(4) }],
      ['a plain array of bytes', { rgba: [255, 255, 255, 255] as unknown as Uint8ClampedArray }],
      // The grammar caps aspect at 100:1; a 1px-tall strip past that is refused
      // rather than described with a number the parser would reject anyway.
      ['an aspect ratio past the grammar', { width: 2_000, height: 1, rgba: image(2_000, 1, () => [1, 2, 3, 255]) }],
      ['an image with no visible pixel', { rgba: image(40, 20, () => [0, 0, 0, 0]) }],
    ];

    for (const [label, overrides] of cases) {
      expect(computeReferenceFactsV1(sample(overrides)), label).toBeNull();
    }
  });

  it('describes every closed role', () => {
    const roles: readonly ReferenceRoleV1[] = ['mood', 'composition', 'typography', 'palette', 'image-treatment', 'avoid'];

    for (const role of roles) {
      expect(computed({ role }).role).toBe(role);
    }
  });
});
