import { describe, expect, it } from 'vitest';
import {
  addSourcePriorObservations, emptySourcePriorTable, parseSourcePriorFeatures, parseSourcePriorTable,
  serializeSourcePriorTable, shouldSkipSource, SOURCE_PRIOR_MIN_EVIDENCE, sourcePriorClassKey, sourcePriorSizeBand,
  wilsonUpperBound, type SourcePriorFeatures, type SourcePriorObservation, type SourcePriorOutcome,
} from './sourcePriorTable';

const REVISION = 'toolkit-7';
const OPAQUE_SAM: SourcePriorFeatures = {
  requestClass: 'remove-object', surfaceKind: 'textured', grounding: 'tier1-sam', transmittance: 'opaque',
  periodicity: 'aperiodic', sizeBand: 'medium',
};
const TRANSLUCENT_STROKE: SourcePriorFeatures = { ...OPAQUE_SAM, grounding: 'tier1-mark-stroke', transmittance: 'translucent' };

const observe = (features: SourcePriorFeatures, sourceKind: string, outcome: SourcePriorOutcome, times: number): SourcePriorObservation[] =>
  Array.from({ length: times }, () => ({ features, sourceKind, outcome }));
const table = (...observations: SourcePriorObservation[][]) =>
  addSourcePriorObservations(emptySourcePriorTable(REVISION), observations.flat());
const ask = (prior: ReturnType<typeof table>, features: SourcePriorFeatures, sourceKind: string, toolkitRevision = REVISION) =>
  shouldSkipSource(prior, { ...features, sourceKind, toolkitRevision });

describe('shouldSkipSource', () => {
  it('skips a local competitor refused on every one of many observations in its class', () => {
    const prior = table(observe(OPAQUE_SAM, 'op:remove-mark', 'refused', 22));
    const decision = ask(prior, OPAQUE_SAM, 'op:remove-mark');
    expect(decision).toMatchObject({ skip: true, reason: 'rarely-useful', n: 22 });
    expect(decision.usefulUpper).toBeLessThan(0.15);
    expect(decision.usefulMean).toBeCloseTo(1 / 24);
  });

  it('does not prune on thin evidence: 4 or 15 straight refusals are not enough', () => {
    expect(ask(table(observe(OPAQUE_SAM, 'op:remove-mark', 'refused', 4)), OPAQUE_SAM, 'op:remove-mark'))
      .toMatchObject({ skip: false, reason: 'thin-evidence' });
    expect(ask(table(observe(OPAQUE_SAM, 'op:remove-mark', 'refused', 15)), OPAQUE_SAM, 'op:remove-mark'))
      .toMatchObject({ skip: false, reason: 'useful-rate-plausible' });
    expect(ask(table(observe(OPAQUE_SAM, 'inpaint:donor', 'lost', 21)), OPAQUE_SAM, 'inpaint:donor').skip).toBe(false);
  });

  it('keeps a source that is sometimes useful, however many failures it has', () => {
    const prior = table(observe(OPAQUE_SAM, 'inpaint:donor', 'lost', 40), observe(OPAQUE_SAM, 'inpaint:donor', 'won', 4));
    expect(ask(prior, OPAQUE_SAM, 'inpaint:donor')).toMatchObject({ skip: false, reason: 'useful-rate-plausible' });
  });

  it('never carries evidence across classes: refusals on opaque SAM finds do not prune translucent mark strokes', () => {
    const prior = table(observe(OPAQUE_SAM, 'op:remove-mark', 'refused', 50));
    expect(ask(prior, OPAQUE_SAM, 'op:remove-mark').skip).toBe(true);
    expect(ask(prior, TRANSLUCENT_STROKE, 'op:remove-mark')).toMatchObject({ skip: false, reason: 'no-evidence' });
  });

  it('never skips on an unknown feature, another toolkit revision, or a kind that is not a local competitor', () => {
    const unknown = { ...OPAQUE_SAM, surfaceKind: 'unknown' } as const;
    const prior = table(observe(unknown, 'op:remove-mark', 'refused', 50), observe(OPAQUE_SAM, 'op:remove-mark', 'refused', 50),
      observe(OPAQUE_SAM, 'op:recolor-surface', 'refused', 50));
    expect(ask(prior, unknown, 'op:remove-mark')).toMatchObject({ skip: false, reason: 'unknown-feature' });
    expect(ask(prior, OPAQUE_SAM, 'op:remove-mark', 'toolkit-8')).toMatchObject({ skip: false, reason: 'revision-mismatch' });
    expect(ask(prior, OPAQUE_SAM, 'op:recolor-surface')).toMatchObject({ skip: false, reason: 'not-skippable' });
  });

  it('agrees with the documented Wilson bound and floor', () => {
    expect(SOURCE_PRIOR_MIN_EVIDENCE).toBe(10);
    expect(wilsonUpperBound(0, 0)).toBe(1);
    expect(wilsonUpperBound(0, 21)).toBeGreaterThan(0.15);
    expect(wilsonUpperBound(0, 22)).toBeLessThan(0.15);
    expect(wilsonUpperBound(5, 10)).toBeCloseTo(0.7634, 3);
  });
});

describe('serialized prior tables carry physical classes only', () => {
  const fitted = table(observe(OPAQUE_SAM, 'op:remove-mark', 'refused', 3), observe(TRANSLUCENT_STROKE, 'inpaint:lama', 'won', 2));

  it('round-trips deterministically', () => {
    const text = serializeSourcePriorTable(fitted);
    expect(parseSourcePriorTable(text)).toEqual(fitted);
    expect(serializeSourcePriorTable(parseSourcePriorTable(text))).toBe(text);
    expect(Object.keys(fitted.cells)).toEqual([sourcePriorClassKey(OPAQUE_SAM), sourcePriorClassKey(TRANSLUCENT_STROKE)].sort());
  });

  type TableJson = { cells: Record<string, Record<string, Record<string, unknown>>>; [field: string]: unknown };
  const mutate = (edit: (value: TableJson) => void) => {
    const value = JSON.parse(serializeSourcePriorTable(fitted)) as TableJson;
    edit(value);
    return JSON.stringify(value);
  };
  const hash = '9d2194a642870723267a5f281a2ad07b613cdb8cb7ea74928ee0f28cafef6a23';

  it.each([
    ['a photo hash as a class key', (v: TableJson) => { v.cells[hash] = { 'op:remove-mark': { useful: 0, lost: 0, refused: 1 } }; }],
    ['a file name inside a class key', (v: TableJson) => { v.cells['remove-object|textured|tier1-sam|opaque|aperiodic|IMG_0042.jpg'] = {}; }],
    ['a task id as a source kind', (v: TableJson) => { v.cells[sourcePriorClassKey(OPAQUE_SAM)]!['op:remove-mark/task-81'] = { useful: 0, lost: 0, refused: 1 }; }],
    ['an extra top-level field', (v: TableJson) => { v.photos = [hash]; }],
    ['an extra counts field', (v: TableJson) => { v.cells[sourcePriorClassKey(OPAQUE_SAM)]!['op:remove-mark']!.box = [1, 2, 3, 4]; }],
    ['a fractional count', (v: TableJson) => { v.cells[sourcePriorClassKey(OPAQUE_SAM)]!['op:remove-mark']!.refused = 2.5; }],
    ['a revision with a path', (v: TableJson) => { v.toolkitRevision = '/Users/someone/run'; }],
  ])('refuses %s', (_label, edit) => {
    expect(() => parseSourcePriorTable(mutate(edit))).toThrow(/Refused source prior table/);
  });

  it('refuses observations and features outside the closed lists', () => {
    expect(() => parseSourcePriorFeatures({ ...OPAQUE_SAM, photo: hash })).toThrow(/unknown field/);
    expect(() => parseSourcePriorFeatures({ ...OPAQUE_SAM, surfaceKind: 'red mailbox' })).toThrow(/surfaceKind/);
    expect(() => addSourcePriorObservations(emptySourcePriorTable(REVISION),
      [{ features: OPAQUE_SAM, sourceKind: `op:${hash}`, outcome: 'refused' }])).toThrow(/source kind/);
    expect(() => emptySourcePriorTable('../escape')).toThrow(/plain toolkit revision/);
  });

  it('refuses a table past 16 KiB', () => {
    expect(() => parseSourcePriorTable(' '.repeat(16 * 1024 + 1))).toThrow(/16384 bytes/);
  });
});

describe('sourcePriorSizeBand', () => {
  it('bands the target share of the frame', () => {
    expect(sourcePriorSizeBand(40, 10_000)).toBe('small');
    expect(sourcePriorSizeBand(400, 10_000)).toBe('medium');
    expect(sourcePriorSizeBand(600, 10_000)).toBe('large');
    expect(sourcePriorSizeBand(10, 0)).toBe('unknown');
    expect(sourcePriorSizeBand(Number.NaN, 100)).toBe('unknown');
  });
});
