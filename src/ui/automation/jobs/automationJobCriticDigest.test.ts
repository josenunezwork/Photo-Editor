import { describe, expect, it } from 'vitest';

import {
  AUTOMATION_JOB_CRITIC_DIGEST_COPY,
  AUTOMATION_JOB_CRITIC_DIGEST_MAX_ROWS,
  automationJobCriticDigestV1,
  automationJobCriticNarrationV1,
} from './automationJobCriticDigest';
import type {
  AutomationJobCriticId,
  AutomationJobCriticReceipt,
  AutomationJobItem,
} from '@/lib/automation/project/jobs/types';

function receipt(
  deltas: ReadonlyArray<[AutomationJobCriticId, number]> = [],
  notMeasured: readonly AutomationJobCriticId[] = [],
): AutomationJobCriticReceipt {
  return {
    kind: 'automation-job-critic-v1',
    executionAuthority: 'none',
    deltas: deltas.map(([criticId, deltaBp]) => ({ criticId, deltaBp })),
    notMeasured,
  };
}

function item(
  ordinal: number,
  status: AutomationJobItem['status'],
  criticReceipt?: AutomationJobCriticReceipt,
): AutomationJobItem {
  return {
    jobId: 'job-1',
    ordinal,
    attachmentId: `attachment-${ordinal}`,
    documentRefId: `document-${ordinal}`,
    status,
    startedAt: 1,
    endedAt: status === 'pending' || status === 'running' ? null : 2,
    exportCount: status === 'succeeded' ? 1 : 0,
    skipReason: status === 'skipped' || status === 'uncertain' ? 'Source was unavailable.' : null,
    ...(criticReceipt ? { criticReceipt } : {}),
  };
}

describe('automationJobCriticDigestV1', () => {
  it('returns nothing before any target has succeeded', () => {
    expect(automationJobCriticDigestV1({ items: [], terminal: false })).toBeNull();
    expect(automationJobCriticDigestV1({
      items: [item(0, 'pending'), item(1, 'running'), item(2, 'skipped')],
      terminal: false,
    })).toBeNull();
  });

  it('sums three mutually exclusive categories over processed targets only', () => {
    const digest = automationJobCriticDigestV1({
      items: [
        // Uncertainty wins its category even though findings also exist.
        item(0, 'succeeded', receipt([['white-balance-drifted', 400]], ['perceptual-change-large'])),
        item(1, 'succeeded', receipt([['zone-contrast-collapsed', 1_200]])),
        item(2, 'succeeded', receipt()),
        item(3, 'succeeded', receipt()),
        item(4, 'skipped'),
        item(5, 'uncertain'),
        item(6, 'pending'),
      ],
      terminal: true,
    });
    expect(digest).not.toBeNull();
    expect(digest!.processed).toBe(4);
    expect(digest!.notFullyMeasured + digest!.withFindings + digest!.noFindings).toBe(digest!.processed);
    expect(digest).toMatchObject({ notFullyMeasured: 1, withFindings: 1, noFindings: 2, clear: false });
    expect(digest!.summary).toBe(
      'Pixel-check summary: 1 of 4 processed targets lacked one or more checks · 1 had measured findings · 2 had none of these measured findings.',
    );
  });

  it('says "so far" while the job is still running', () => {
    const digest = automationJobCriticDigestV1({
      items: [item(0, 'succeeded', receipt([], ['tone-banding-suspected'])), item(1, 'succeeded', receipt()), item(2, 'running')],
      terminal: false,
    });
    expect(digest!.summary).toBe(
      'Pixel-check summary so far: 1 of 2 processed targets lacked one or more checks · 0 had measured findings · 1 had none of these measured findings.',
    );
  });

  it('claims a clear batch only when nothing is unmeasured, found, or corrupt', () => {
    const clean = [item(0, 'succeeded', receipt()), item(1, 'succeeded', receipt())];
    const digest = automationJobCriticDigestV1({ items: clean, terminal: true });
    expect(digest).toMatchObject({ clear: true, rows: [] });
    expect(digest!.summary).toBe(
      'Pixel-check summary: all 2 processed targets completed the eight local checks · none of those checks reported a finding.',
    );
    // A corrupt ledger row is enough to withdraw the claim.
    const withCorruption = automationJobCriticDigestV1({ items: clean, terminal: true, corruptRecords: 1 });
    expect(withCorruption!.clear).toBe(false);
    expect(withCorruption!.summary).toContain('0 of 2 processed targets lacked one or more checks');
    expect(AUTOMATION_JOB_CRITIC_DIGEST_COPY.corruption(1)).toBe(
      '1 target record could not be read; this batch is not described as clear.',
    );
    expect(AUTOMATION_JOB_CRITIC_DIGEST_COPY.corruption(3)).toBe(
      '3 target records could not be read; this batch is not described as clear.',
    );
  });

  it('treats a receipt-free legacy target as not fully measured and says so on its row', () => {
    const digest = automationJobCriticDigestV1({
      items: [item(0, 'succeeded'), item(1, 'succeeded', receipt())],
      terminal: true,
    });
    expect(digest).toMatchObject({ notFullyMeasured: 1, noFindings: 1, clear: false });
    expect(digest!.rows).toEqual([
      { ordinal: 0, category: 'not-fully-measured', findings: [], notMeasured: [], legacy: true },
    ]);
    expect(AUTOMATION_JOB_CRITIC_DIGEST_COPY.legacyRow).toBe(
      'Pixel-check summary: this target was not measured by this version.',
    );
  });

  it('ranks uncertainty first, then clipping, then normalised excess, then ordinal', () => {
    const digest = automationJobCriticDigestV1({
      items: [
        item(0, 'succeeded', receipt([['zone-contrast-collapsed', 1_200]])),
        item(1, 'succeeded', receipt([['chroma-gamut-clipped', 101]])),
        item(2, 'succeeded', receipt([['shadow-clipping-introduced', 110]])),
        item(3, 'succeeded', receipt([], ['tone-banding-suspected'])),
        item(4, 'succeeded', receipt([['white-balance-drifted', 400]])),
      ],
      terminal: true,
      thresholdBpByCriticId: {
        'zone-contrast-collapsed': 1_000,
        'chroma-gamut-clipped': 100,
        'shadow-clipping-introduced': 100,
        'white-balance-drifted': 250,
      },
    });
    // 3 is unmeasured; 2 is the only clipping finding despite the smallest raw
    // delta; then 4 (400 bp against a 250 bp trigger, 6,000 bp of excess)
    // outranks 0 (1,200 against 1,000: 2,000 bp) despite a far smaller raw
    // delta, and 1 (101 against 100: 100 bp) is last. Raw bp order would have
    // been 0, 4, 1 — the false ranking this rule exists to prevent.
    expect(digest!.rows.map((row) => row.ordinal)).toEqual([3, 2, 4, 0, 1]);
  });

  it('caps normalised excess and falls back to ordinal when two findings both saturate', () => {
    const digest = automationJobCriticDigestV1({
      items: [
        item(0, 'succeeded', receipt([['white-balance-drifted', 5_000]])),
        item(1, 'succeeded', receipt([['zone-contrast-collapsed', 9_000]])),
      ],
      terminal: true,
      thresholdBpByCriticId: { 'white-balance-drifted': 250, 'zone-contrast-collapsed': 1_000 },
    });
    // Both exceed the 10,000 bp ceiling; past it the projection declines to
    // invent a difference and keeps the durable ordinal order.
    expect(digest!.rows.map((row) => row.ordinal)).toEqual([0, 1]);
  });

  it('keeps ordinal order inside the findings band when no thresholds are supplied', () => {
    const digest = automationJobCriticDigestV1({
      items: [
        item(0, 'succeeded', receipt([['zone-contrast-collapsed', 9_000]])),
        item(1, 'succeeded', receipt([['white-balance-drifted', 300]])),
        item(2, 'succeeded', receipt([['highlight-clipping-introduced', 110]])),
      ],
      terminal: true,
    });
    // Clipping still leads its class; the rest are NOT sorted by raw bp, which
    // would compare a zone-spread loss against a gray-world ratio movement.
    expect(digest!.rows.map((row) => row.ordinal)).toEqual([2, 0, 1]);
  });

  it('caps the pile at eight rows and counts the remainder exactly', () => {
    const items = Array.from({ length: 12 }, (_unused, ordinal) =>
      item(ordinal, 'succeeded', receipt([['white-balance-drifted', 300]])));
    const digest = automationJobCriticDigestV1({ items, terminal: true });
    expect(digest!.rows).toHaveLength(AUTOMATION_JOB_CRITIC_DIGEST_MAX_ROWS);
    expect(digest!.hiddenRows).toBe(4);
    expect(AUTOMATION_JOB_CRITIC_DIGEST_COPY.overflow(4)).toBe('4 more reviewed targets are not shown.');
    // Targets with nothing to report are never rows.
    expect(automationJobCriticDigestV1({
      items: Array.from({ length: 12 }, (_unused, ordinal) => item(ordinal, 'succeeded', receipt())),
      terminal: true,
    })).toMatchObject({ rows: [], hiddenRows: 0 });
  });

  it('sorts a copy and never the supplied ledger', () => {
    const items = [
      item(0, 'succeeded', receipt([['white-balance-drifted', 300]])),
      item(1, 'succeeded', receipt([], ['tone-banding-suspected'])),
    ];
    const snapshot = items.map((entry) => entry.ordinal);
    const digest = automationJobCriticDigestV1({ items, terminal: true });
    expect(digest!.rows.map((row) => row.ordinal)).toEqual([1, 0]);
    expect(items.map((entry) => entry.ordinal)).toEqual(snapshot);
  });

  it('carries the standing advisory sentence and no per-target narration', () => {
    expect(AUTOMATION_JOB_CRITIC_DIGEST_COPY.authority).toBe(
      'Advisory only. These checks never kept or put back a target.',
    );
    const digest = automationJobCriticDigestV1({
      items: [item(0, 'succeeded', receipt([['white-balance-drifted', 300]]))],
      terminal: true,
    });
    expect(automationJobCriticNarrationV1(digest)).toBe(digest!.summary);
    expect(automationJobCriticNarrationV1(null)).toBeNull();
  });

  it('emits no severity, prose, persona, or authority-shaped field', () => {
    const digest = automationJobCriticDigestV1({
      items: [item(0, 'succeeded', receipt([['white-balance-drifted', 300]], ['perceptual-change-large']))],
      terminal: true,
    });
    expect(Object.keys(digest!.rows[0]!).sort()).toEqual(['category', 'findings', 'legacy', 'notMeasured', 'ordinal']);
    expect(JSON.stringify(digest!.rows)).not.toMatch(/severity|caution|Printer|Colourist|keep|undo|retry|attention/i);
  });
});
