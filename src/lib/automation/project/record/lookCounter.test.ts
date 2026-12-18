import { describe, expect, it } from 'vitest';

import { lookCounterOf } from './lookCounter';
import { lookCounts, sameLookCounter, type RecordEventV1 } from './recordEvents';
import { fixSetDigestOf } from './recordStores';
import { EVENT_EXAMPLES, H, testBasis, testEvidence } from './recordTestFixtures';

describe('lookCounterOf', () => {
  it('returns null when the evidence row has no basis', async () => {
    const evidence = testEvidence({ resultClass: 'by-hand', madeBy: 'person', basis: null, basisDigest: null, intentDigest: null });
    expect(await lookCounterOf(evidence, null)).toBeNull();
    expect(await lookCounterOf(evidence, { fixSetDigest: H('5') })).toBeNull();
  });

  it('uses the binding fixSetDigest when given and fixSetDigestOf([]) otherwise', async () => {
    const evidence = testEvidence();
    const emptyFixSet = await fixSetDigestOf([]);
    const unbound = await lookCounterOf(evidence, null);
    const bound = await lookCounterOf(evidence, { fixSetDigest: H('5') });

    expect(unbound).toEqual({
      lookContentDigest: evidence.basis!.parts.look.lookContentDigest,
      codeDigest: evidence.basis!.parts.code.implementationDigest,
      fixSetDigest: emptyFixSet,
    });
    expect(bound).toEqual({
      lookContentDigest: evidence.basis!.parts.look.lookContentDigest,
      codeDigest: evidence.basis!.parts.code.implementationDigest,
      fixSetDigest: H('5'),
    });
    expect(bound!.fixSetDigest).not.toBe(unbound!.fixSetDigest);
    expect(await lookCounterOf(evidence, null)).toEqual(unbound);
  });

  it('produces matching counters for same look and code, and a distinct counter when implementationDigest changes', async () => {
    const first = testEvidence({ ordinal: 0, resultId: 'method:job-1:0' });
    const second = testEvidence({ ordinal: 1, resultId: 'method:job-1:1' });
    const otherBasis = testBasis();
    const otherCode = testEvidence({
      ordinal: 2,
      resultId: 'method:job-1:2',
      basis: {
        ...otherBasis,
        parts: { ...otherBasis.parts, code: { ...otherBasis.parts.code, implementationDigest: H('8') } },
      },
    });

    const firstCounter = await lookCounterOf(first, null);
    const secondCounter = await lookCounterOf(second, null);
    const otherCounter = await lookCounterOf(otherCode, null);

    expect(firstCounter).not.toBeNull();
    expect(secondCounter).not.toBeNull();
    expect(otherCounter).not.toBeNull();
    expect(sameLookCounter(firstCounter!, secondCounter!)).toBe(true);
    expect(sameLookCounter(firstCounter!, otherCounter!)).toBe(false);

    const lookedBase = EVENT_EXAMPLES['result-looked'];
    const events: RecordEventV1[] = [
      { ...lookedBase, seq: 1, resultId: 'method:job-1:0', counter: firstCounter! },
      { ...lookedBase, seq: 2, resultId: 'method:job-1:1', counter: secondCounter! },
      { ...lookedBase, seq: 3, resultId: 'method:job-1:2', counter: otherCounter! },
    ];

    expect(lookCounts(events, firstCounter!)).toEqual({
      sample: { looked: 2, changed: 0 },
      everyLook: { looked: 2, changed: 0 },
    });
    expect(lookCounts(events, otherCounter!)).toEqual({
      sample: { looked: 1, changed: 0 },
      everyLook: { looked: 1, changed: 0 },
    });
  });
});
