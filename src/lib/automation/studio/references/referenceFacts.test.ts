import { describe, expect, it } from 'vitest';
import {
  REFERENCE_FACTS_LEGEND_V1, REFERENCE_FACTS_V1, REFERENCE_ROLES_V1,
  canonicalReferenceFactsV1, describeReferenceFactsV1, digestReferenceFactsV1,
  parseReferenceFactsV1,
} from './referenceFacts';

const d = (letter: string) => letter.repeat(64);

const facts = (overrides: Record<string, unknown> = {}) => ({
  version: REFERENCE_FACTS_V1,
  kind: 'reference-facts',
  digest: d('a'),
  role: 'palette',
  width: 1600,
  height: 900,
  aspectBp: 17_780,
  palette: [
    { rank: 0, hex: '#1c1d21', coverageBp: 4_200 },
    { rank: 1, hex: '#d8c3a2', coverageBp: 3_100 },
    { rank: 2, hex: '#245fc7', coverageBp: 900 },
  ],
  luminance: { meanBp: 4_100, p05Bp: 400, p50Bp: 3_900, p95Bp: 9_200 },
  contrastClass: 'high',
  warmthBp: 1_250,
  saturation: { meanChromaBp: 1_800, p95ChromaBp: 5_400 },
  saliency: { x: 2_000, y: 1_500, width: 6_000, height: 7_000 },
  ...overrides,
});

describe('parseReferenceFactsV1', () => {
  it('admits a coherent fact record', () => {
    const parsed = parseReferenceFactsV1(facts());
    expect(parsed).not.toBeNull();
    expect(parsed?.palette).toHaveLength(3);
    expect(Object.isFrozen(parsed)).toBe(true);
  });

  it('admits a record with no saliency box', () => {
    expect(parseReferenceFactsV1(facts({ saliency: null }))).not.toBeNull();
  });

  it('refuses an unknown version, kind or role', () => {
    expect(parseReferenceFactsV1(facts({ version: 'reference-facts-v2' }))).toBeNull();
    expect(parseReferenceFactsV1(facts({ kind: 'facts' }))).toBeNull();
    expect(parseReferenceFactsV1(facts({ role: 'vibe' }))).toBeNull();
  });

  it('refuses an extra own key', () => {
    expect(parseReferenceFactsV1({ ...facts(), extra: true })).toBeNull();
  });

  it('requires palette ranks to be dense and ascending from zero', () => {
    expect(parseReferenceFactsV1(facts({
      palette: [{ rank: 1, hex: '#000000', coverageBp: 100 }],
    }))).toBeNull();
    expect(parseReferenceFactsV1(facts({
      palette: [
        { rank: 0, hex: '#000000', coverageBp: 100 },
        { rank: 2, hex: '#ffffff', coverageBp: 50 },
      ],
    }))).toBeNull();
  });

  it('requires coverage to be non-increasing and to fit inside the whole', () => {
    expect(parseReferenceFactsV1(facts({
      palette: [
        { rank: 0, hex: '#000000', coverageBp: 100 },
        { rank: 1, hex: '#ffffff', coverageBp: 900 },
      ],
    }))).toBeNull();
    expect(parseReferenceFactsV1(facts({
      palette: [
        { rank: 0, hex: '#000000', coverageBp: 9_000 },
        { rank: 1, hex: '#ffffff', coverageBp: 8_000 },
      ],
    }))).toBeNull();
  });

  it('refuses an uppercase or short hex', () => {
    expect(parseReferenceFactsV1(facts({ palette: [{ rank: 0, hex: '#ABCDEF', coverageBp: 10 }] }))).toBeNull();
    expect(parseReferenceFactsV1(facts({ palette: [{ rank: 0, hex: '#abc', coverageBp: 10 }] }))).toBeNull();
  });

  it('refuses unordered luminance percentiles', () => {
    expect(parseReferenceFactsV1(facts({
      luminance: { meanBp: 4_100, p05Bp: 9_000, p50Bp: 3_900, p95Bp: 9_200 },
    }))).toBeNull();
  });

  it('refuses a mean chroma above its own p95', () => {
    expect(parseReferenceFactsV1(facts({ saturation: { meanChromaBp: 6_000, p95ChromaBp: 5_400 } }))).toBeNull();
  });

  it('refuses a saliency box that leaves the canvas', () => {
    expect(parseReferenceFactsV1(facts({ saliency: { x: 9_000, y: 0, width: 2_000, height: 100 } }))).toBeNull();
  });

  it('refuses an empty palette', () => {
    expect(parseReferenceFactsV1(facts({ palette: [] }))).toBeNull();
  });

  it('accepts warmth on both sides of neutral and refuses beyond the scale', () => {
    expect(parseReferenceFactsV1(facts({ warmthBp: -9_000 }))).not.toBeNull();
    expect(parseReferenceFactsV1(facts({ warmthBp: 10_001 }))).toBeNull();
  });
});

describe('canonical form and digest', () => {
  it('is stable and domain separated', async () => {
    expect(canonicalReferenceFactsV1(facts())).toBe(canonicalReferenceFactsV1(facts()));
    const digest = await digestReferenceFactsV1(facts());
    expect(digest).toMatch(/^[a-f0-9]{64}$/u);
    expect(await digestReferenceFactsV1(facts({ warmthBp: 0 }))).not.toBe(digest);
  });

  it('throws for invalid input rather than returning a partial form', () => {
    expect(() => canonicalReferenceFactsV1({})).toThrow(TypeError);
  });
});

describe('describeReferenceFactsV1', () => {
  it('renders every number with its unit inline and no pixels', () => {
    const parsed = parseReferenceFactsV1(facts());
    expect(parsed).not.toBeNull();
    const description = describeReferenceFactsV1(parsed!);
    expect(description).toContain('role=palette');
    expect(description).toContain('#0 #1c1d21 4200bp');
    expect(description).toContain('luminanceBp mean=4100');
    expect(description).toContain('warmthBp=1250');
    expect(description).toContain('saliency=2000,1500 6000 × 7000 permille');
    expect(description).not.toContain('data:');
  });

  it('states the saliency absence explicitly', () => {
    const parsed = parseReferenceFactsV1(facts({ saliency: null }));
    expect(describeReferenceFactsV1(parsed!)).toContain('saliency=none');
  });

  it('ships a legend for the units it uses', () => {
    expect(Object.keys(REFERENCE_FACTS_LEGEND_V1).length).toBeGreaterThan(0);
    expect(REFERENCE_FACTS_LEGEND_V1.coverageBp).toContain('10000');
    expect(REFERENCE_ROLES_V1).toContain('avoid');
  });
});
