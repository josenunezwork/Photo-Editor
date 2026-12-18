import { describe, expect, it } from 'vitest';

import * as firstRowPolicy from './firstRowPolicy';
import {
  FIRST_ROW_POLICY_V, FIRST_ROW_REASONS, FIRST_ROW_TILES, JUST_PASSED_HEADROOM, REASON_COMMON_SHARE,
  REASON_PER_KIND_MAX, SPOT_CHECK_TOKEN, firstRowFactsOf, firstRowPlan, firstRowPolicyDigest,
  type FirstRowReason,
} from './firstRowPolicy';
import { MAX_SHOWN_REASONS } from './recordEvents';
import { isRecordToken, recordDigest } from './recordPrimitives';
import { H, testEvidence, testVerifier } from './recordTestFixtures';
import { SAMPLE_MAX, SAMPLE_MIN, SAMPLE_SHARE, sampleOf, sampleOrder, sampleSize } from './sampleOrder';

const ordinalsOf = (count: number): number[] => Array.from({ length: count }, (_, i) => i);

describe('firstRowPolicy', () => {
  it('returns the same plan and policyDigest for the same inputs', async () => {
    const resultOrdinals = ordinalsOf(40);
    const facts = new Map<number, readonly FirstRowReason[]>([
      [2, ['logo-removed']],
      [9, ['enlarged']],
      [15, ['usual-choice']],
    ]);

    const first = await firstRowPlan({ jobId: 'job-1', resultOrdinals, facts });
    const second = await firstRowPlan({ jobId: 'job-1', resultOrdinals, facts });
    const reversed = await firstRowPlan({ jobId: 'job-1', resultOrdinals: [...resultOrdinals].reverse(), facts });

    expect(second).toEqual(first);
    expect(reversed).toEqual(first);
    expect(first.policyDigest).toBe(await firstRowPolicyDigest());
  });

  it('keeps spot checks identical to sampleOf with matching sampleIndex across run sizes', async () => {
    for (const count of [0, 5, 40, 156]) {
      const resultOrdinals = ordinalsOf(count);
      const facts = new Map<number, readonly FirstRowReason[]>();
      if (count > 2) facts.set(1, ['logo-removed']);
      if (count > 10) facts.set(7, ['enlarged']);

      const plan = await firstRowPlan({ jobId: `job-${count}`, resultOrdinals, facts });
      const sample = await sampleOf(`job-${count}`, resultOrdinals);
      const spotEntries = plan.walk.filter(entry => entry.sampleIndex !== null);
      const byIndex = [...spotEntries].sort((a, b) => a.sampleIndex! - b.sampleIndex!);

      expect(plan.sampleSize).toBe(sampleSize(count));
      expect(spotEntries).toHaveLength(sample.length);
      expect(byIndex.map(entry => entry.sampleIndex)).toEqual(sample.map((_, i) => i));
      expect(byIndex.map(entry => entry.ordinal)).toEqual([...sample]);
    }
  });

  it('drops a reason carried by more than a quarter of the run and keeps one at exactly a quarter', async () => {
    const resultOrdinals = ordinalsOf(100);
    const over = new Map<number, readonly FirstRowReason[]>(ordinalsOf(30).map(o => [o, ['enlarged']]));
    const justOver = new Map<number, readonly FirstRowReason[]>(ordinalsOf(26).map(o => [o, ['enlarged']]));
    const exact = new Map<number, readonly FirstRowReason[]>(ordinalsOf(25).map(o => [o, ['enlarged']]));

    const overPlan = await firstRowPlan({ jobId: 'job-share', resultOrdinals, facts: over });
    const justOverPlan = await firstRowPlan({ jobId: 'job-share', resultOrdinals, facts: justOver });
    const exactPlan = await firstRowPlan({ jobId: 'job-share', resultOrdinals, facts: exact });

    expect(overPlan.walk.filter(e => e.reason === 'enlarged')).toHaveLength(0);
    expect(justOverPlan.walk.filter(e => e.reason === 'enlarged')).toHaveLength(0);
    expect(exactPlan.walk.filter(e => e.reason === 'enlarged')).toHaveLength(2);
  });

  it('picks the two earliest in sampleOrder for a reason and places them before plain spot checks', async () => {
    const resultOrdinals = ordinalsOf(50);
    const carriers = [4, 11, 22, 33, 44];
    const facts = new Map<number, readonly FirstRowReason[]>(carriers.map(o => [o, ['logo-removed']]));

    const order = await sampleOrder('job-rank', resultOrdinals);
    const expectedTwo = order.filter(o => carriers.includes(o)).slice(0, REASON_PER_KIND_MAX);
    const plan = await firstRowPlan({ jobId: 'job-rank', resultOrdinals, facts });

    const logoEntries = plan.walk.filter(e => e.reason === 'logo-removed');
    expect(logoEntries.map(e => e.ordinal)).toEqual(expectedTwo);
    expect(plan.walk.slice(0, 2).map(e => e.ordinal)).toEqual(expectedTwo);

    const firstPlainSpotIndex = plan.walk.findIndex(e => e.reason === null);
    expect(firstPlainSpotIndex).toBe(2);
  });

  it('skips ordinals already taken by an earlier reason and orders reasons in FIRST_ROW_REASONS order', async () => {
    const resultOrdinals = ordinalsOf(40);
    const order = await sampleOrder('job-priority', resultOrdinals);
    const [a, b, c] = order;
    const facts = new Map<number, readonly FirstRowReason[]>([
      [a!, ['usual-choice', 'logo-removed']],
      [b!, ['logo-removed']],
      [c!, ['logo-removed']],
    ]);

    const plan = await firstRowPlan({ jobId: 'job-priority', resultOrdinals, facts });
    expect(plan.walk.slice(0, 3).map(e => ({ ordinal: e.ordinal, reason: e.reason }))).toEqual([
      { ordinal: a!, reason: 'usual-choice' },
      { ordinal: b!, reason: 'logo-removed' },
      { ordinal: c!, reason: 'logo-removed' },
    ]);
  });

  it('lists a result that is both a reason entry and a sample member once, with both tokens', async () => {
    const resultOrdinals = ordinalsOf(40);
    const sample = await sampleOf('job-overlap', resultOrdinals);
    const overlapOrdinal = sample[3]!;
    const facts = new Map<number, readonly FirstRowReason[]>([[overlapOrdinal, ['usual-choice']]]);

    const plan = await firstRowPlan({ jobId: 'job-overlap', resultOrdinals, facts });
    const matches = plan.walk.filter(e => e.ordinal === overlapOrdinal);

    expect(matches).toHaveLength(1);
    expect(matches[0]).toEqual({
      ordinal: overlapOrdinal,
      reason: 'usual-choice',
      sampleIndex: 3,
      shownReasons: ['usual-choice', SPOT_CHECK_TOKEN],
    });
  });

  it('keeps every shownReasons list within MAX_SHOWN_REASONS and matching the record token rule', async () => {
    const resultOrdinals = ordinalsOf(60);
    const sample = await sampleOf('job-tokens', resultOrdinals);
    const nonSample = resultOrdinals.find(o => !sample.includes(o))!;
    const facts = new Map<number, readonly FirstRowReason[]>([
      [sample[0]!, ['usual-choice']],
      [nonSample, ['logo-removed']],
      [sample[1]!, ['enlarged']],
      [sample[2]!, ['just-passed']],
    ]);

    const plan = await firstRowPlan({ jobId: 'job-tokens', resultOrdinals, facts });
    expect(plan.walk.length).toBeGreaterThan(0);
    for (const entry of plan.walk) {
      expect(entry.shownReasons.length).toBeGreaterThan(0);
      expect(entry.shownReasons.length).toBeLessThanOrEqual(MAX_SHOWN_REASONS);
      for (const token of entry.shownReasons) expect(isRecordToken(token)).toBe(true);
    }
  });

  it('derives each fact independently, prefers full-size over draft, and ignores ordinal: null', () => {
    const usualChoiceRow = testEvidence({
      ordinal: 0,
      appliedFixes: [{ id: 'fix-1', actionDigest: H('1') }],
    });
    const logoRemovedRow = testEvidence({
      ordinal: 1,
      verifiers: [
        testVerifier(),
        testVerifier({ id: 'logo-residual', role: 'guard', required: false, status: 'noted', value: 0.01, limit: null }),
      ],
    });
    const enlargedRow = testEvidence({
      ordinal: 2,
      verifiers: [
        testVerifier({ id: 'enlargement', role: 'guard', required: true, status: 'pass', value: 1.2, unit: 'ratio', limit: { min: null, max: 2 } }),
      ],
    });
    const justPassedRow = testEvidence({
      ordinal: 3,
      verifiers: [
        testVerifier({ id: 'tone-clipping', required: true, status: 'pass', value: 0.018, limit: { min: null, max: 0.02 } }),
      ],
    });
    const plainRow = testEvidence({
      ordinal: 4,
      verifiers: [
        testVerifier({ id: 'enlargement', role: 'guard', required: true, status: 'pass', value: 1, unit: 'ratio', limit: { min: null, max: 2 } }),
        testVerifier({ id: 'tone-clipping', required: false, status: 'pass', value: 0.019, limit: { min: null, max: 0.02 } }),
        testVerifier({ id: 'background-evenness', required: true, status: 'fail', value: 0.05, limit: { min: null, max: 0.04 }, reason: 'outside-method-threshold' }),
        testVerifier({ id: 'source-preservation', required: true, status: 'pass', value: 0, limit: { min: null, max: 0 } }),
      ],
    });
    const sameStageOlder = testEvidence({
      ordinal: 7,
      stage: 'draft',
      writtenAt: 5,
      appliedFixes: [{ id: 'fix-old', actionDigest: H('4') }],
    });
    const sameStageNewer = testEvidence({
      ordinal: 7,
      stage: 'draft',
      writtenAt: 15,
      verifiers: [testVerifier({ id: 'logo-residual', role: 'guard', required: false, status: 'noted', value: 0.01, limit: null })],
    });
    const draftWinsTestDraft = testEvidence({
      ordinal: 5,
      stage: 'draft',
      writtenAt: 20,
      verifiers: [testVerifier({ id: 'logo-residual', role: 'guard', required: false, status: 'noted', value: 0.02, limit: null })],
    });
    const draftWinsTestFull = testEvidence({
      ordinal: 5,
      stage: 'full-size',
      writtenAt: 10,
      verifiers: [testVerifier({ id: 'tone-clipping', required: true, status: 'pass', value: 0.018, limit: { min: null, max: 0.02 } })],
    });
    const fullFirstFull = testEvidence({
      ordinal: 6,
      stage: 'full-size',
      writtenAt: 10,
      verifiers: [testVerifier()],
    });
    const fullFirstDraft = testEvidence({
      ordinal: 6,
      stage: 'draft',
      writtenAt: 30,
      appliedFixes: [{ id: 'fix-2', actionDigest: H('2') }],
    });
    const nullOrdinalRow = testEvidence({
      ordinal: null,
      resultClass: 'by-hand',
      madeBy: 'person',
      basis: null,
      basisDigest: null,
      intentDigest: null,
      appliedFixes: [{ id: 'fix-3', actionDigest: H('3') }],
      verifiers: [testVerifier({ id: 'logo-residual', role: 'guard', required: false, status: 'noted', value: 0.01, limit: null })],
    });

    const facts = firstRowFactsOf([
      usualChoiceRow,
      logoRemovedRow,
      enlargedRow,
      justPassedRow,
      plainRow,
      draftWinsTestDraft,
      draftWinsTestFull,
      fullFirstFull,
      fullFirstDraft,
      sameStageNewer,
      sameStageOlder,
      nullOrdinalRow,
    ]);

    expect(facts.get(0)).toEqual(['usual-choice']);
    expect(facts.get(1)).toEqual(['logo-removed']);
    expect(facts.get(2)).toEqual(['enlarged']);
    expect(facts.get(3)).toEqual(['just-passed']);
    expect(facts.get(4)).toBeUndefined();
    expect(facts.get(5)).toEqual(['just-passed']);
    expect(facts.get(6)).toBeUndefined();
    expect(facts.get(7)).toEqual(['logo-removed']);
    expect([...facts.keys()].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 5, 7]);
  });

  it('contains no banned comparison or score words in any exported string', () => {
    const strings: string[] = [];
    const collect = (value: unknown): void => {
      if (typeof value === 'string') {
        strings.push(value);
      } else if (Array.isArray(value)) {
        for (const item of value) collect(item);
      } else if (value !== null && typeof value === 'object') {
        for (const [k, v] of Object.entries(value)) {
          strings.push(k);
          collect(v);
        }
      }
    };
    collect(firstRowPolicy);
    expect(strings.length).toBeGreaterThan(0);
    for (const text of strings) {
      expect(text).not.toMatch(/unlike|different|outlier|confidence/i);
    }
  });

  it('computes policyDigest from the exported constants under the policy domain', async () => {
    const expected = await recordDigest('policy', {
      v: FIRST_ROW_POLICY_V,
      reasons: [...FIRST_ROW_REASONS],
      perKindMax: REASON_PER_KIND_MAX,
      commonShare: REASON_COMMON_SHARE,
      justPassedHeadroom: JUST_PASSED_HEADROOM,
      tiles: FIRST_ROW_TILES,
      sampleMin: SAMPLE_MIN,
      sampleMax: SAMPLE_MAX,
      sampleShare: SAMPLE_SHARE,
    });
    const altered = await recordDigest('policy', {
      v: FIRST_ROW_POLICY_V,
      reasons: [...FIRST_ROW_REASONS],
      perKindMax: REASON_PER_KIND_MAX + 1,
      commonShare: REASON_COMMON_SHARE,
      justPassedHeadroom: JUST_PASSED_HEADROOM,
      tiles: FIRST_ROW_TILES,
      sampleMin: SAMPLE_MIN,
      sampleMax: SAMPLE_MAX,
      sampleShare: SAMPLE_SHARE,
    });

    expect(await firstRowPolicyDigest()).toBe(expected);
    expect(expected).not.toBe(altered);
  });
});
