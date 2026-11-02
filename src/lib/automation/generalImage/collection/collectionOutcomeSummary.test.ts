import { describe, expect, it } from 'vitest';
import { collectionOutcomeSummary, type GeneralImageCollectionOutcomeCounts } from './collectionOutcomeSummary';

function counts(patch: Partial<GeneralImageCollectionOutcomeCounts> = {}): GeneralImageCollectionOutcomeCounts {
  return { total: 9, images: 9, unsupported: 0, active: 0, unattempted: 0, ready: 9, needsRepair: 0, unresolved: 0,
    written: 9, awaitingDelivery: 0, deliveryUncertain: 0, handoffRequested: 0, ...patch };
}

describe('collection reporting dimensions', () => {
  it('separates a settled queue with exceptions from visual qualification and delivery', () => {
    expect(collectionOutcomeSummary(counts({ ready: 7, needsRepair: 1, unresolved: 1, written: 7 }))).toMatchObject({
      executionSettled: true, visualQualification: { ready: 7, total: 9, needsRepair: 1, unresolved: 1, allQualified: false }, deliveryConfirmed: false,
    });
  });

  it('reports requirement-qualified and checked written entries without relying on a workflow phase or model receipt', () => {
    expect(collectionOutcomeSummary(counts())).toMatchObject({ executionSettled: true, visualQualification: { allQualified: true }, deliveryConfirmed: true });
  });

  it('does not promote physical delivery or critic-response counts into visual qualification', () => {
    const recorded = { ...counts({ ready: 7, needsRepair: 2 }), criticResponses: 9 };
    expect(collectionOutcomeSummary(recorded)).toMatchObject({ executionSettled: true,
      visualQualification: { ready: 7, total: 9, allQualified: false }, deliveryConfirmed: true });
  });

  it.each([
    { written: 0, handoffRequested: 9 },
    { written: 8, deliveryUncertain: 1 },
    { written: 8, awaitingDelivery: 1 },
  ])('does not confirm delivery from outstanding or handoff-only outputs %j', patch => {
    const outcome = collectionOutcomeSummary(counts(patch));
    expect(outcome.visualQualification.allQualified).toBe(true);
    expect(outcome.deliveryConfirmed).toBe(false);
  });

  it('retains unattempted and nonterminal entries when execution is inactive', () => {
    expect(collectionOutcomeSummary(counts({ ready: 7, written: 7, unattempted: 1 }))).toMatchObject({
      executionSettled: false, visualQualification: { pending: 1, unattempted: 1, allQualified: false }, deliveryConfirmed: false,
    });
    expect(collectionOutcomeSummary(counts({ active: 1 })).executionSettled).toBe(false);
  });

  it('keeps unsupported and duplicate census entries in the outcome denominator', () => {
    const census = { ...counts({ images: 7, unsupported: 2, ready: 7, written: 7 }), duplicates: 3 };
    expect(collectionOutcomeSummary(census)).toMatchObject({ executionSettled: true,
      visualQualification: { ready: 7, total: 9, unsupported: 2, allQualified: false }, deliveryConfirmed: false });
    const duplicates = { ...counts(), duplicates: 3 };
    expect(collectionOutcomeSummary(duplicates).visualQualification.total).toBe(9);
  });

  it('never turns an empty or inconsistent aggregate into qualified or confirmed output', () => {
    const empty = collectionOutcomeSummary(counts({ total: 0, images: 0, ready: 0, written: 0 }));
    expect(empty.executionSettled).toBe(false); expect(empty.visualQualification.allQualified).toBe(false); expect(empty.deliveryConfirmed).toBe(false);
    const inconsistent = collectionOutcomeSummary(counts({ ready: 10 }));
    expect(inconsistent.executionSettled).toBe(false); expect(inconsistent.visualQualification.allQualified).toBe(false); expect(inconsistent.deliveryConfirmed).toBe(false);
  });
});
