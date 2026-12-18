import { describe, expect, it } from 'vitest';

import { compareReplayRuns, type ReplayCaseRecord } from './measure';

function makeRecord(overrides: Partial<ReplayCaseRecord> = {}): ReplayCaseRecord {
  return {
    id: 'handle gap/white/s2/raw',
    status: 'checks-passed',
    failures: [],
    outputPixelDigest: 'aa'.repeat(32),
    maskDigest: 'bb'.repeat(32),
    checks: [{ metric: 'subject-position', status: 'pass', value: 0.002, reason: null }],
    nativePixelsDigest: 'cc'.repeat(32),
    keptCompositeDigest: 'dd'.repeat(32),
    ...overrides,
  };
}

describe('replaySame comparison helper', () => {
  it('passes when two worker runs match on all four fields', () => {
    const a = [makeRecord(), makeRecord({ id: 'cables/grey/s3/q85', status: 'needs-check', nativePixelsDigest: null, keptCompositeDigest: null })];
    const b = [makeRecord(), makeRecord({ id: 'cables/grey/s3/q85', status: 'needs-check', nativePixelsDigest: null, keptCompositeDigest: null })];
    const cmp = compareReplayRuns(a, b);
    expect(cmp.pass).toBe(true);
    expect(cmp.diffCases).toBe(0);
    expect(cmp.passedCases).toBe(1);
    expect(cmp.heldCases).toBe(1);
  });

  it('reports every differing field across output digest, mask digest, checks, and native keep hash', () => {
    const a = [makeRecord()];
    const b = [makeRecord({
      outputPixelDigest: '11'.repeat(32),
      maskDigest: '22'.repeat(32),
      checks: [{ metric: 'subject-position', status: 'pass', value: 0.003, reason: null }],
      keptCompositeDigest: '33'.repeat(32),
    })];
    const cmp = compareReplayRuns(a, b);
    expect(cmp.pass).toBe(false);
    expect(cmp.diffCases).toBe(1);
    expect(cmp.outputDigestDiffs).toBe(1);
    expect(cmp.maskDigestDiffs).toBe(1);
    expect(cmp.measurementDiffs).toBe(1);
    expect(cmp.nativeKeepDiffs).toBe(1);
    expect(cmp.diffs[0]?.fields).toEqual(['outputPixelDigest', 'maskDigest', 'checks', 'nativeKeep']);
  });
});
