import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { LOCAL_METHOD_DEFERRED_CHECK, type LocalMethodCheckResult, type LocalMethodReceipt } from '@/lib/automation/generalImage/methodLocalRunner';
import {
  createHoldReasonTally,
  deferredDraftValidationIssues,
  recordHeldReceipt,
  refuseHeldOut,
  validateLabel,
  writeBenchReceiptOnce,
} from './measure';

function makeReceipt(failures: string[], route?: string): LocalMethodReceipt {
  return {
    methodDigest: 'a'.repeat(64),
    invocationDigest: 'b'.repeat(64),
    catalogDigest: 'c'.repeat(64),
    pixelDigest: 'd'.repeat(64),
    source: { width: 1024, height: 1024, identity: 'scene', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' },
    failures,
    checks: [],
    ...(route ? { subject: { route, confidence: 0.9, borderContact: 0, reason: null } } : {}),
  };
}

describe('draftKeep harness helpers', () => {
  it('refuses held-out paths and labels', () => {
    expect(() => refuseHeldOut('/tmp/holdout/x')).toThrow(/held-out/i);
    expect(() => refuseHeldOut('/tmp/held-out/x')).toThrow(/held-out/i);
    expect(() => validateLabel('heldout-1')).toThrow(/held-out/i);
    expect(() => validateLabel('../bad')).toThrow(/Invalid label/);
    expect(validateLabel('m0-a-run1')).toBe('m0-a-run1');
  });

  it('detects size-dependent checks that carry a value on a deferred draft', () => {
    const clean: LocalMethodCheckResult[] = [
      { metric: 'subject-position', required: true, value: null, status: 'unavailable', reason: LOCAL_METHOD_DEFERRED_CHECK },
      { metric: 'background-residual', required: true, value: null, status: 'unavailable', reason: LOCAL_METHOD_DEFERRED_CHECK },
      { metric: 'source-preservation', required: true, value: 0, status: 'pass', reason: null },
    ];
    expect(deferredDraftValidationIssues(clean)).toEqual([]);

    const leaky: LocalMethodCheckResult[] = [
      { metric: 'subject-position', required: true, value: null, status: 'unavailable', reason: LOCAL_METHOD_DEFERRED_CHECK },
      { metric: 'background-residual', required: true, value: 2.4, status: 'pass', reason: null },
      { metric: 'source-preservation', required: true, value: 0, status: 'pass', reason: null },
    ];
    expect(deferredDraftValidationIssues(leaky)).toEqual([
      { metric: 'background-residual', status: 'pass', value: 2.4, reason: null },
    ]);
  });

  it('tallies held receipts across normalizeHoldReason and classifyNeedCheckRow and records unmapped texts', () => {
    const tally = createHoldReasonTally();
    recordHeldReceipt(tally, 0, 'c0', makeReceipt(['not-separated'], 'busy-scene'));
    recordHeldReceipt(tally, 1, 'c1', makeReceipt(['totally-unmapped-token']));
    expect(tally.holds).toBe(2);
    expect(tally.normalized['not-separated']).toBe(1);
    expect(tally.normalized.unknown).toBe(1);
    expect(tally.unknownCount).toBe(1);
    expect(tally.unmappedNormalizedTexts).toEqual(['totally-unmapped-token']);
    expect(tally.boardGroup['busy-background']).toBe(1);
    expect(tally.boardGroup['other-check']).toBe(1);
    expect(tally.otherCheckCount).toBe(1);
    expect(tally.unmappedBoardTexts).toEqual(['totally-unmapped-token']);
  });

  it('writes a receipt once and refuses to overwrite an existing label', () => {
    const dir = mkdtempSync(join(tmpdir(), 'draft-keep-test-'));
    try {
      const path = writeBenchReceiptOnce(dir, 'run1', { ok: true });
      expect(path).toBe(join(dir, 'run1.json'));
      expect(() => writeBenchReceiptOnce(dir, 'run1', { ok: false })).toThrow(/already exists/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
