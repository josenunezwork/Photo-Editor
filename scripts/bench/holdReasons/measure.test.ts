import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  extractRowFailures,
  readReportRows,
  sanitizeReasonText,
  tallyHoldReasonRows,
  type ReceiptRow,
} from './measure';

describe('holdReasons harness', () => {
  it('tallies held rows across normalizeHoldReason and classifyNeedCheckRow without leaking paths', () => {
    const rows: ReceiptRow[] = [
      { status: 'released', methodReasons: [] },
      { status: 'held', methodReasons: ['not-separated'], execution: { subject: { route: 'busy-scene' } } },
      { status: 'held', methodReasons: ['source-enlargement-required'] },
      { status: 'held', methodReasons: ['custom-unmapped /Users/alice/secret/photo.jpg'] },
      { status: 'needs-check', failures: ['background-residual:outside-method-threshold'] },
    ];
    const summary = tallyHoldReasonRows(rows);
    expect(summary.holds).toBe(4);
    expect(summary.unknown).toBe(1);
    expect(summary.otherCheck).toBe(1);
    expect(summary.normalizedCounts['not-separated']).toBe(1);
    expect(summary.normalizedCounts['source-enlargement-required']).toBe(1);
    expect(summary.normalizedCounts['method-check-failed']).toBe(1);
    expect(summary.boardGroupCounts['busy-background']).toBe(1);
    expect(summary.boardGroupCounts['would-enlarge']).toBe(1);
    expect(summary.boardGroupCounts['background-check']).toBe(1);
    expect(summary.unmappedNormalized).toEqual(['custom-unmapped <path>']);
    expect(summary.unmappedBoard).toEqual(['custom-unmapped <path>']);
  });

  it('prefers failures, then methodReasons, then reasons, then prepareReasons', () => {
    expect(extractRowFailures({ failures: ['a'], methodReasons: ['b'] })).toEqual(['a']);
    expect(extractRowFailures({ methodReasons: ['b'], reasons: ['c'] })).toEqual(['b']);
    expect(extractRowFailures({ methodReasons: [], reasons: ['c'], prepareReasons: ['d'] })).toEqual(['c']);
    expect(extractRowFailures({ methodReasons: [], reasons: [], prepareReasons: ['d'] })).toEqual(['d']);
  });

  it('sanitizes paths out of unmapped reason strings', () => {
    expect(sanitizeReasonText('error reading /Users/test/folder/mug.jpg\nsecond line')).toBe('error reading <path>');
  });

  it('refuses held-out paths and reads both flat and recursive report.json files', () => {
    expect(() => readReportRows('/tmp/holdout/run')).toThrow(/held-out/i);
    expect(() => readReportRows('/tmp/held-out/run')).toThrow(/held-out/i);

    const dir = mkdtempSync(join(tmpdir(), 'hold-reasons-test-'));
    try {
      const flat = join(dir, 'flat');
      mkdirSync(flat, { recursive: true });
      writeFileSync(join(flat, 'report.json'), JSON.stringify({
        schema: 'catalogue-release-v1',
        rows: [{ status: 'held', methodReasons: ['margin-text'] }],
      }));
      expect(readReportRows(flat)).toHaveLength(1);

      const tree = join(dir, 'tree');
      mkdirSync(join(tree, 'sub'), { recursive: true });
      writeFileSync(join(tree, 'sub/report.json'), JSON.stringify({
        schema: 'catalogue-release-v1',
        rows: [{ status: 'held', methodReasons: ['overlay-text'] }],
      }));
      writeFileSync(join(tree, 'report.json'), JSON.stringify({
        schema: 'catalogue-release-tree-v1',
        folders: [{ report: 'sub/report.json' }],
      }));
      expect(readReportRows(tree)).toHaveLength(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
