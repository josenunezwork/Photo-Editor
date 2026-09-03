import { describe, expect, it } from 'vitest';
import { CREATIVE_STUDIO_V2, parseDesignCandidateSpecV2, type DesignCandidateSpecV2 } from '@/lib/automation/studio/grammar/designSpecV2';
import { createDesignFindingV1, type DesignFindingV1 } from '@/lib/automation/studio/evaluators/evaluatorPort';
import {
  STUDIO_TASTE_V1,
  TASTE_ATTRIBUTE_IDS_V1,
  TASTE_MEMORY_BUDGETS_V1,
  TASTE_MEMORY_RETENTION_MS,
  createTasteEventV1,
  describeTastePreferenceFactsV1,
  parseTasteEventV1,
  projectTasteAttributesV1,
  rankSpecsByTasteV1,
  summariseTastePreferencesV1,
  verifyTasteEventV1,
  type TasteAttributeIdV1,
  type TasteEventV1,
} from './tasteMemory';

const d = (letter: string) => letter.repeat(64);
const frame = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
const NOW = 1_700_000_000_000;

function specValue(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: CREATIVE_STUDIO_V2,
    kind: 'design-candidate-spec-v2',
    briefDigest: d('a'),
    brandKitDigest: d('b'),
    referenceBoardDigest: d('c'),
    source: { sourceDigest: d('d'), sourceRevision: 3 },
    directionDigest: d('e'),
    canvas: { width: 2_550, height: 3_300, artboards: [] },
    grid: { columns: 6, gutterPm: 200, marginPm: 500, baselinePm: 40 },
    palette: {
      tokens: [
        { id: 'ink', from: { source: 'system', id: 'system-near-black' }, alphaBp: 10_000 },
        { id: 'surface', from: { source: 'brand', index: 0 }, alphaBp: 10_000 },
        { id: 'accent', from: { source: 'reference', digest: d('f'), rank: 0 }, alphaBp: 10_000 },
      ],
    },
    typeScale: {
      steps: [
        { id: 'display', sizePm: 1_200, lineHeightBp: 10_500, trackingBp: -200, weight: 700, font: { source: 'catalog', id: 'inter' } },
        { id: 'body', sizePm: 300, lineHeightBp: 14_000, trackingBp: 0, weight: 400, font: { source: 'brand', index: 1 } },
      ],
    },
    background: { kind: 'color', token: 'surface' },
    elements: [
      { id: 'photo', kind: 'image', ref: { source: 'document' }, frame: frame(0, 0, 10_000, 6_000), fit: 'cover', focalPm: null, radiusPm: 0, opacityBp: 10_000, blend: 'normal' },
      {
        id: 'panel', kind: 'shape', geometry: 'rect', sides: null, frame: frame(500, 5_000, 9_000, 2_000), radiusPm: 40,
        fill: { kind: 'linear-gradient', fromToken: 'surface', toToken: 'accent', angleDeg: 90, alphaBp: 9_000 },
        stroke: null, opacityBp: 10_000, blend: 'normal',
      },
      {
        id: 'headline', kind: 'text', role: 'headline', frame: frame(700, 5_200, 8_600, 1_200),
        align: 'left', valign: 'top', wrap: 'box', maxLines: 3,
        runs: [{ textSource: 'brief-objective', authoredText: null, step: 'display', token: 'ink', weightDelta: 0, italic: false }],
        opacityBp: 10_000,
      },
    ],
    rationale: { direction: 'Editorial with a grounded panel', hierarchy: ['headline'], risks: [] },
    ...overrides,
  };
}

function spec(overrides: Record<string, unknown> = {}): DesignCandidateSpecV2 {
  const parsed = parseDesignCandidateSpecV2(specValue(overrides));
  if (!parsed) throw new Error('Expected the V2 specification fixture to parse.');
  return parsed;
}

function contrast(observedBp: number): DesignFindingV1 {
  return createDesignFindingV1({
    evaluator: 'contrast', metric: 'wcag-contrast-ratio', elementId: 'headline',
    severity: observedBp >= 450 ? 'pass' : 'concern', observedBp,
    targetLoBp: 450, targetHiBp: null, unit: 'contrast-ratio-bp',
  });
}

async function event(
  index: number,
  chosen: readonly TasteAttributeIdV1[],
  rejected: readonly TasteAttributeIdV1[],
  createdAt = NOW,
): Promise<TasteEventV1> {
  const value = await createTasteEventV1({
    briefDigest: d('a'),
    chosen: { specDigest: `${index}`.padStart(64, '1'), attributes: chosen, findings: [] },
    rejected: { specDigest: `${index}`.padStart(64, '2'), attributes: rejected, findings: [] },
  }, createdAt);
  if (!value) throw new Error('Expected the taste event to record.');
  return value;
}

describe('Taste attribute projection', () => {
  it('reads only the facts a specification structurally states', () => {
    expect(projectTasteAttributesV1(spec())).toEqual([
      'gradient-fill', 'grid-declared', 'high-type-size-contrast',
      'left-aligned-headline', 'reference-derived-colour', 'sans-display', 'sparse-composition',
    ]);
  });

  it('says nothing about a ground whose lightness it cannot know', () => {
    // `surface` resolves to a brand slot, and the kit is not an input here. An
    // absent attribute is the honest output; a guessed one would be counted as
    // evidence by the summariser.
    expect(projectTasteAttributesV1(spec())).not.toContain('dark-ground');
    expect(projectTasteAttributesV1(spec())).not.toContain('light-ground');
    expect(projectTasteAttributesV1(spec({ background: { kind: 'color', token: 'ink' } }))).toContain('dark-ground');
    expect(projectTasteAttributesV1(spec({ background: { kind: 'none' } }))).toContain('no-ground');
  });

  it('classifies the display family from the shipped catalog', () => {
    const serif = spec({
      typeScale: { steps: [{ id: 'display', sizePm: 1_200, lineHeightBp: 10_500, trackingBp: 0, weight: 700, font: { source: 'catalog', id: 'garamond' } }] },
    });

    expect(projectTasteAttributesV1(serif)).toContain('serif-display');
    expect(projectTasteAttributesV1(serif)).not.toContain('sans-display');
  });

  it('reads text contrast from the findings, never from the specification', () => {
    expect(projectTasteAttributesV1(spec(), [contrast(900), contrast(750)])).toContain('high-text-contrast');
    expect(projectTasteAttributesV1(spec(), [contrast(900), contrast(300)])).toContain('low-text-contrast');
    expect(projectTasteAttributesV1(spec(), [])).not.toContain('high-text-contrast');
  });

  it('emits a canonical, repeat-free order whatever the specification looks like', () => {
    const attributes = projectTasteAttributesV1(spec({ background: { kind: 'none' } }), [contrast(900)]);
    const ranks = attributes.map((id) => TASTE_ATTRIBUTE_IDS_V1.indexOf(id));

    expect(new Set(attributes).size).toBe(attributes.length);
    expect([...ranks].sort((left, right) => left - right)).toEqual(ranks);
  });
});

describe('Taste event records', () => {
  it('round trips through its parser and re-derives its own digest', async () => {
    const recorded = await event(1, ['centred-headline', 'dark-ground'], ['grid-declared']);

    expect(recorded.version).toBe(STUDIO_TASTE_V1);
    expect(recorded.expiresAt).toBe(recorded.createdAt + TASTE_MEMORY_RETENTION_MS);
    expect(parseTasteEventV1(recorded)).toEqual(recorded);
    expect(await verifyTasteEventV1(recorded)).toEqual(recorded);
  });

  it('refuses a choice of a specification over itself', async () => {
    const same = d('7');

    expect(await createTasteEventV1({
      briefDigest: d('a'),
      chosen: { specDigest: same, attributes: [], findings: [] },
      rejected: { specDigest: same, attributes: [], findings: [] },
    }, NOW)).toBeNull();
  });

  it('refuses a draft projected with a different vocabulary', async () => {
    const draft = (attributes: readonly string[]) => ({
      briefDigest: d('a'),
      chosen: { specDigest: d('1'), attributes: attributes as readonly TasteAttributeIdV1[], findings: [] },
      rejected: { specDigest: d('2'), attributes: [] as readonly TasteAttributeIdV1[], findings: [] },
    });

    expect(await createTasteEventV1(draft(['likes-blue']), NOW)).toBeNull();
    expect(await createTasteEventV1(draft(['grid-declared', 'grid-declared']), NOW)).toBeNull();
    // Order is normalised, not refused: the caller's iteration order carries no
    // meaning, whereas an unknown or repeated id means a different vocabulary.
    const recorded = await createTasteEventV1(draft(['grid-declared', 'centred-headline']), NOW);
    expect(recorded?.chosenAttributes).toEqual(['centred-headline', 'grid-declared']);
  });

  it('keeps the most severe findings and records how many there were', async () => {
    const findings = [
      ...Array.from({ length: 20 }, () => contrast(900)),
      createDesignFindingV1({
        evaluator: 'safe-area', metric: 'safe-area-inset', elementId: null, severity: 'blocker',
        observedBp: -120, targetLoBp: 0, targetHiBp: null, unit: 'permille',
      }),
    ];
    const recorded = await createTasteEventV1({
      briefDigest: d('a'),
      chosen: { specDigest: d('1'), attributes: [], findings },
      rejected: { specDigest: d('2'), attributes: [], findings: [] },
    }, NOW);
    if (!recorded) throw new Error('Expected the taste event to record.');

    expect(recorded.findingsSnapshot).toHaveLength(TASTE_MEMORY_BUDGETS_V1.maxFindings);
    expect(recorded.findingsSnapshot[0]!.severity).toBe('blocker');
    // Without the observed count a truncated snapshot would read as complete.
    expect(recorded.findingsObserved).toBe(21);
  });

  it('refuses every incoherent stored event', async () => {
    const recorded = await event(3, ['centred-headline'], ['grid-declared']);
    const cases: readonly (readonly [string, unknown])[] = [
      ['not a record', 'taste'],
      ['a wrong version', { ...recorded, version: 'studio-taste-v2' }],
      ['an extra key', { ...recorded, note: 'liked it' }],
      ['a free-text note in place of an attribute', { ...recorded, chosenAttributes: ['likes bold type'] }],
      ['an unknown attribute', { ...recorded, chosenAttributes: ['prefers-blue'] }],
      ['attributes out of canonical order', { ...recorded, chosenAttributes: ['grid-declared', 'centred-headline'] }],
      ['a repeated attribute', { ...recorded, chosenAttributes: ['centred-headline', 'centred-headline'] }],
      ['the same specification on both sides', { ...recorded, rejectedSpecDigest: recorded.chosenSpecDigest }],
      ['a retention window that does not match', { ...recorded, expiresAt: recorded.createdAt + 1_000 }],
      ['a snapshot longer than the count it samples', {
        ...recorded,
        findingsSnapshot: [{ metric: 'wcag-contrast-ratio', severity: 'pass', observedBp: 900 }],
        findingsObserved: 0,
      }],
      ['an unsorted snapshot', {
        ...recorded,
        findingsSnapshot: [
          { metric: 'wcag-contrast-ratio', severity: 'pass', observedBp: 900 },
          { metric: 'wcag-contrast-ratio', severity: 'blocker', observedBp: 100 },
        ],
        findingsObserved: 2,
      }],
      ['an unknown metric', {
        ...recorded,
        findingsSnapshot: [{ metric: 'vibes', severity: 'pass', observedBp: 900 }],
        findingsObserved: 1,
      }],
    ];

    for (const [label, value] of cases) {
      expect(parseTasteEventV1(value), label).toBeNull();
    }
  });

  it('fails verification when a parseable field is edited', async () => {
    const recorded = await event(4, ['centred-headline'], ['grid-declared']);
    const edited = { ...recorded, chosenAttributes: ['centred-headline', 'dark-ground'] };

    expect(parseTasteEventV1(edited)).not.toBeNull();
    expect(await verifyTasteEventV1(edited)).toBeNull();
  });
});

describe('Taste summarisation', () => {
  it('says nothing from a single choice', async () => {
    expect(summariseTastePreferencesV1([await event(1, ['centred-headline'], ['grid-declared'])], NOW)).toEqual([]);
  });

  it('needs its evidence floor before it will call anything a preference', async () => {
    const two = [await event(1, ['grid-declared'], []), await event(2, ['grid-declared'], [])];
    const three = [...two, await event(3, ['grid-declared'], [])];

    expect(TASTE_MEMORY_BUDGETS_V1.minEvidence).toBe(3);
    expect(summariseTastePreferencesV1(two, NOW)).toEqual([]);
    expect(summariseTastePreferencesV1(three, NOW)).toEqual([
      { attribute: 'grid-declared', disposition: 'prefers', chosenCount: 3, rejectedCount: 0, sampleCount: 3 },
    ]);
  });

  it('reports a rejection the way the ADR states it', async () => {
    const events = [
      await event(1, [], ['centred-headline']),
      await event(2, [], ['centred-headline']),
      await event(3, [], ['centred-headline']),
      await event(4, [], ['centred-headline']),
      await event(5, ['centred-headline'], []),
    ];

    const facts = summariseTastePreferencesV1(events, NOW);

    expect(facts).toEqual([
      { attribute: 'centred-headline', disposition: 'rejects', chosenCount: 1, rejectedCount: 4, sampleCount: 5 },
    ]);
    expect(describeTastePreferenceFactsV1(facts)).toBe('rejects centred headlines (4 of 5)');
  });

  it('refuses to call a near-tie a preference', async () => {
    const chose = async (index: number) => event(index, ['grid-declared'], []);
    const rejected = async (index: number) => event(index, [], ['grid-declared']);
    // 3 of 5 is exactly the stated margin and does count; an even split and a
    // 4-of-7 lean are coin flips wearing a fact's shape.
    const margin = [await chose(1), await chose(2), await chose(3), await rejected(4), await rejected(5)];
    const tied = [...margin, await chose(6), await rejected(7)];
    const lean = [...margin, await chose(6), await rejected(7), await rejected(8)];

    expect(summariseTastePreferencesV1(margin, NOW)).toEqual([
      { attribute: 'grid-declared', disposition: 'prefers', chosenCount: 3, rejectedCount: 2, sampleCount: 5 },
    ]);
    expect(summariseTastePreferencesV1(tied, NOW)).toEqual([]);
    expect(summariseTastePreferencesV1(lean, NOW)).toEqual([]);
  });

  it('drops expired events exactly as the outcome-exemplar ranking does', async () => {
    const stale = await Promise.all([
      event(1, ['grid-declared'], [], NOW - TASTE_MEMORY_RETENTION_MS - 1),
      event(2, ['grid-declared'], [], NOW - TASTE_MEMORY_RETENTION_MS - 1),
      event(3, ['grid-declared'], [], NOW - TASTE_MEMORY_RETENTION_MS - 1),
    ]);

    expect(summariseTastePreferencesV1(stale, NOW)).toEqual([]);
    expect(summariseTastePreferencesV1(stale, NOW - TASTE_MEMORY_RETENTION_MS)).toHaveLength(1);
  });

  it('caps and orders its facts deterministically', async () => {
    const many: TasteAttributeIdV1[] = [
      'brand-palette-only', 'centred-headline', 'dark-ground', 'dense-composition',
      'full-bleed-image', 'gradient-fill', 'grid-declared',
    ];
    const events = await Promise.all([
      event(1, many, []), event(2, many, []), event(3, many, []), event(4, many, []),
    ]);

    const facts = summariseTastePreferencesV1(events, NOW);

    expect(facts).toHaveLength(TASTE_MEMORY_BUDGETS_V1.maxFacts);
    expect(facts.map((fact) => fact.attribute)).toEqual(many.slice(0, TASTE_MEMORY_BUDGETS_V1.maxFacts));
    expect(summariseTastePreferencesV1([...events].reverse(), NOW)).toEqual(facts);
  });

  it('refuses to summarise against a nonsense clock', async () => {
    const events = [await event(1, ['grid-declared'], []), await event(2, ['grid-declared'], []), await event(3, ['grid-declared'], [])];

    expect(summariseTastePreferencesV1(events, -1)).toEqual([]);
    expect(summariseTastePreferencesV1(events, 1.5)).toEqual([]);
  });

  it('describes an empty history without inventing a personality', () => {
    expect(describeTastePreferenceFactsV1([])).toBe('no recorded preferences');
  });
});

describe('Taste ranking', () => {
  it('scores by evidence weight and breaks ties on digest', async () => {
    const events = await Promise.all([
      event(1, ['grid-declared'], ['centred-headline']),
      event(2, ['grid-declared'], ['centred-headline']),
      event(3, ['grid-declared'], ['centred-headline']),
    ]);
    const facts = summariseTastePreferencesV1(events, NOW);

    const ranked = rankSpecsByTasteV1([
      { specDigest: d('c'), attributes: ['centred-headline'] },
      { specDigest: d('b'), attributes: ['grid-declared'] },
      { specDigest: d('a'), attributes: ['grid-declared'] },
      { specDigest: d('d'), attributes: [] },
    ], facts);

    expect(ranked.map((entry) => entry.specDigest)).toEqual([d('a'), d('b'), d('d'), d('c')]);
    expect(ranked[0]!.score).toBe(3);
    expect(ranked[3]!.score).toBe(-3);
  });

  it('leaves the order alone when nothing is known yet', () => {
    const candidates = [
      { specDigest: d('b'), attributes: ['grid-declared'] as readonly TasteAttributeIdV1[] },
      { specDigest: d('a'), attributes: [] as readonly TasteAttributeIdV1[] },
    ];

    expect(rankSpecsByTasteV1(candidates, []).every((entry) => entry.score === 0)).toBe(true);
  });
});
