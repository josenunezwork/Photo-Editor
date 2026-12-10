import { describe, expect, it } from 'vitest';
import type { ContextOutcomeKind } from './contextTypes';
import { buildProjectContext, type ProjectContextEvent } from './projectContext';
import { adjustmentFor, inferProjectAdjustments } from './projectInference';

const SIZE = 'source-enlargement-required';
const ev = (jobId: string, ordinal: number, reason: string, outcome: ContextOutcomeKind, at: number): ProjectContextEvent =>
  ({ jobId, ordinal, reason, outcome, at });
const infer = (events: ProjectContextEvent[]) => inferProjectAdjustments(buildProjectContext(events, 10_000));

const keepSize3in2 = [ev('a', 0, SIZE, 'keep-size', 100), ev('a', 1, SIZE, 'keep-size', 101), ev('b', 0, SIZE, 'keep-size', 200)];

function shuffle<T>(items: readonly T[], seed: number): T[] {
  const out = [...items];
  let s = seed;
  for (let i = out.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) % 2147483648;
    const j = s % (i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

describe('inferProjectAdjustments', () => {
  it('relaxes to keep-size after 3 photos in 2 runs, with a plain sentence naming the count', () => {
    const [adjustment, ...rest] = infer(keepSize3in2);
    expect(rest).toEqual([]);
    expect(adjustment).toMatchObject({ kind: 'relax', override: 'keep-size', reason: SIZE,
      why: { evidence: { outcome: 'keep-size', reason: SIZE, photos: 3, runs: 2 } } });
    expect(adjustment!.why.sentence).toBe('Kept their size: you chose Keep Size for 3 photos held for size in the last 2 runs.');
  });

  it('gives nothing for 3 photos in 1 run', () => {
    expect(infer([ev('a', 0, SIZE, 'keep-size', 1), ev('a', 1, SIZE, 'keep-size', 2), ev('a', 2, SIZE, 'keep-size', 3)])).toEqual([]);
  });

  it('gives nothing for 2 photos in 2 runs', () => {
    expect(infer(keepSize3in2.slice(1))).toEqual([]);
  });

  it('gives nothing when a newer original follows', () => {
    expect(infer([...keepSize3in2, ev('c', 0, SIZE, 'original', 300)])).toEqual([]);
  });

  it('gives nothing on a tie', () => {
    expect(infer([...keepSize3in2, ev('c', 0, SIZE, 'omit', 50), ev('c', 1, SIZE, 'omit', 51), ev('c', 2, SIZE, 'omit', 52)])).toEqual([]);
  });

  it('relaxes smaller-result and margin text for their own reasons only', () => {
    const smaller = infer([ev('a', 0, SIZE, 'smaller-result', 1), ev('a', 1, SIZE, 'smaller-result', 2), ev('b', 0, SIZE, 'smaller-result', 3)]);
    expect(smaller[0]).toMatchObject({ override: 'smaller-result' });
    const margin = infer([ev('a', 0, 'margin-text', 'margin-text-leave-out', 1), ev('a', 1, 'margin-text', 'margin-text-leave-out', 2), ev('b', 0, 'margin-text', 'margin-text-leave-out', 3)]);
    expect(margin[0]).toMatchObject({ override: 'margin-text-leave-out', reason: 'margin-text' });
    expect(infer([ev('a', 0, 'margin-text', 'keep-size', 1), ev('a', 1, 'margin-text', 'keep-size', 2), ev('b', 0, 'margin-text', 'keep-size', 3)])).toEqual([]);
  });

  it('tightens to check-first after 2 hand fixes, and that suppresses a relax', () => {
    const fixes = [ev('a', 0, 'low-contrast', 'fixed-by-hand', 1), ev('b', 0, 'low-contrast', 'fixed-by-hand', 2)];
    const [adjustment] = infer(fixes);
    expect(adjustment).toMatchObject({ kind: 'check-first', reason: 'low-contrast' });
    expect(adjustment!.override).toBeUndefined();
    expect(adjustment!.why.sentence).toContain('2 photos');
    expect(infer([...keepSize3in2, ev('c', 0, SIZE, 'fixed-in-ask', 400), ev('d', 0, SIZE, 'fixed-by-hand', 401)])
      .map(a => a.kind)).toEqual(['check-first']);
    expect(infer(fixes.slice(1))).toEqual([]);
  });

  it('is deterministic for shuffled events', () => {
    const events = [...keepSize3in2, ev('c', 0, 'low-contrast', 'fixed-by-hand', 5), ev('d', 0, 'low-contrast', 'fixed-in-ask', 6)];
    const reference = JSON.stringify(infer(events));
    for (let seed = 1; seed <= 40; seed++) expect(JSON.stringify(infer(shuffle(events, seed)))).toBe(reference);
  });
});

describe('adjustmentFor', () => {
  const photo = (holdReason?: 'source-enlargement-required' | 'person-or-animal') =>
    ({ version: 1, native: { width: 10, height: 10 }, ...(holdReason ? { holdReason } : {}) }) as const;
  it('picks the adjustment for the hold reason, or none', () => {
    const adjustments = infer(keepSize3in2);
    expect(adjustmentFor(photo(SIZE), adjustments)).toBe(adjustments[0]);
    expect(adjustmentFor(photo(), adjustments)).toBeNull();
    expect(adjustmentFor(photo('person-or-animal'), adjustments)).toBeNull();
  });
});
