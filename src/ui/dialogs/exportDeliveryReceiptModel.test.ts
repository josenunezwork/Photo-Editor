// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  EXPORT_DELIVERY_RECEIPT_MAX_FILES, EXPORT_DELIVERY_RECEIPT_MAX_STRING_UNITS,
  projectExportDeliveryReceipt,
} from './exportDeliveryReceiptModel';
import { exportCompletedSuccessfully, exportCompletedFileLine, exportCompletionSummary } from './exportCompletionCopy';
import type { ExportRunRecord } from './exportWorkspaceModel';
import { EXPORT_DELIVERY_RECEIPT_OWNER_COPY, exportDeliveryReceiptSummary } from './exportDeliveryReceiptOwnerCopy';
import { EXPORT_DELIVERY_RECEIPT_COPY, exportReceiptFileSettings } from './export-delivery-review-lazy/exportDeliveryReceiptCopy';
import { useExportDeliveryReceipt } from './useExportDeliveryReceipt';

function settledRun(): ExportRunRecord {
  return {
    background: 'transparent', bitDepth: 8, completed: 1, documentId: 'source', documentRevision: 3,
    fingerprint: 'live-recovery-only', format: 'png', metadata: undefined, outcome: 'finished',
    files: [{ status: 'download-requested', fileName: 'native.png', decision: null, hadUnconfirmedRequest: false }],
    activeIndex: null, announcement: '', quality: 0.82, scope: 'document', total: 1, queuedCount: 2,
    targets: [{ fileName: 'planned.png', width: 32, height: 24, scale: 1, suffix: '',
      format: 'png', background: 'transparent', bitDepth: 8, quality: undefined,
      metadata: { author: 'Author', description: 'Description' }, maxBytes: 1000 }],
    source: { documentId: 'source', documentName: 'Photo', documentRevision: 3,
      documentWidth: 32, documentHeight: 24, documentDpi: 300,
      activeLayerId: 'layer', activeLayerName: 'Layer', activeLayerExportable: true, hasSelection: false },
    sourceGeneration: 17,
  };
}

function copiedStringUnits(run: ExportRunRecord): number {
  return run.outcome.length + run.source.documentId.length + run.source.documentName.length
    + (run.source.activeLayerId?.length ?? 0) + (run.source.activeLayerName?.length ?? 0) + run.scope.length
    + run.files.reduce((total, file, index) => {
      const target = run.targets[index]!;
      return total + file.fileName.length + (file.reason?.length ?? 0) + file.status.length
        + target.fileName.length + target.suffix.length + target.format.length + target.background.length
        + (target.metadata?.author?.length ?? 0) + (target.metadata?.copyright?.length ?? 0)
        + (target.metadata?.description?.length ?? 0);
    }, 0);
}

describe('detached export delivery receipts', () => {
  it('copies exact native and planned metadata while excluding recovery authority and freezing every container', () => {
    const run = settledRun();
    run.files.push({ status: 'request-unconfirmed', fileName: 'uncertain.jpg', decision: 'omit', hadUnconfirmedRequest: true, reason: 'Handoff threw.' });
    run.targets.push({ ...run.targets[0]!, format: 'jpeg', fileName: 'planned.jpg', background: 'white', quality: 0.82 });
    run.total = 2;
    const receipt = projectExportDeliveryReceipt(run)!;
    expect(receipt.counts).toEqual({ total: 2, requested: 1, unconfirmed: 1, notRequested: 0, omitted: 1, earlierUnconfirmed: 1 });
    expect(receipt.details?.files[0]).toEqual({
      fileName: 'native.png', plannedFileName: 'planned.png', width: 32, height: 24, scale: 1, suffix: '',
      format: 'png', background: 'transparent', bitDepth: 8, quality: undefined, maxBytes: 1000,
      metadata: { author: 'Author', copyright: undefined, description: 'Description' },
      status: 'download-requested', omitted: false, earlierUnconfirmed: false, reason: null, sourceChanged: false,
    });
    expect(receipt.details?.files[1]).toMatchObject({ status: 'request-unconfirmed', omitted: true, earlierUnconfirmed: true });
    expect(Object.keys(receipt)).toEqual(['outcome', 'counts', 'detailsUnavailable', 'details']);
    expect(Object.keys(receipt.details!)).toEqual(['source', 'scope', 'queuedCount', 'files']);
    expect(JSON.stringify(receipt)).not.toContain(run.fingerprint);
    for (const value of [receipt, receipt.counts, receipt.details, receipt.details?.source,
      receipt.details?.files, ...receipt.details!.files, receipt.details?.files[0]?.metadata]) {
      expect(Object.isFrozen(value)).toBe(true);
    }
    run.files[0] = { ...run.files[0]!, fileName: 'changed.png' };
    run.targets[0] = { ...run.targets[0]!, metadata: { author: 'Changed' } };
    expect(receipt.details?.files[0]?.fileName).toBe('native.png');
    expect(receipt.details?.files[0]?.metadata?.author).toBe('Author');
    expect(receipt.details?.source).not.toBe(run.source);
  });

  it('retains at most eight complete file rows and replaces oversized detail with current counts', () => {
    const run = settledRun();
    run.targets = Array.from({ length: EXPORT_DELIVERY_RECEIPT_MAX_FILES }, () => ({ ...run.targets[0]! }));
    run.files = Array.from({ length: EXPORT_DELIVERY_RECEIPT_MAX_FILES }, () => ({ ...run.files[0]! }));
    run.total = EXPORT_DELIVERY_RECEIPT_MAX_FILES;
    expect(projectExportDeliveryReceipt(run)?.details?.files).toHaveLength(8);
    run.targets.push({ ...run.targets[0]! });
    run.files.push({ ...run.files[0]! });
    run.total += 1;
    expect(projectExportDeliveryReceipt(run)).toEqual({ outcome: 'finished', details: null, detailsUnavailable: 'oversized',
      counts: { total: 9, requested: 9, unconfirmed: 0, notRequested: 0, omitted: 0, earlierUnconfirmed: 0 } });
  });

  it('accepts the exact UTF-16 limit and refuses a single additional unit without truncation', () => {
    const run = settledRun();
    run.source = { ...run.source, documentName: '' };
    const remaining = EXPORT_DELIVERY_RECEIPT_MAX_STRING_UNITS - copiedStringUnits(run);
    run.source = { ...run.source, documentName: 'x'.repeat(remaining - 2) + '😀' };
    expect(copiedStringUnits(run)).toBe(EXPORT_DELIVERY_RECEIPT_MAX_STRING_UNITS);
    expect(projectExportDeliveryReceipt(run)?.details?.source.documentName).toBe(run.source.documentName);
    run.source = { ...run.source, documentName: run.source.documentName + 'x' };
    expect(projectExportDeliveryReceipt(run)).toMatchObject({ details: null, detailsUnavailable: 'oversized', counts: { requested: 1 } });
  });

  it('refuses a mismatched file inventory and never publishes a running plan', () => {
    const run = settledRun();
    expect(projectExportDeliveryReceipt({ ...run, outcome: 'running' })).toBeNull();
    run.targets = [];
    expect(projectExportDeliveryReceipt(run)).toMatchObject({ details: null, detailsUnavailable: 'unavailable', counts: { requested: 1 } });
  });

  it('retains one slot across visits, updates explicit omissions and replaces older detail with a counts fallback', () => {
    const { result, rerender } = renderHook(({ live }: { live: ExportRunRecord | null }) => useExportDeliveryReceipt(live),
      { initialProps: { live: null as ExportRunRecord | null } });
    const run = settledRun();
    act(() => result.current.publish(run));
    const first = result.current.receipt;
    act(() => result.current.publish({ ...run, outcome: 'running' }));
    expect(result.current.receipt).toBe(first);
    rerender({ live: { ...run, outcome: 'failed', files: [{ status: 'request-unconfirmed', fileName: 'native.png',
      decision: 'omit', hadUnconfirmedRequest: true }] } });
    expect(result.current.receipt?.counts).toMatchObject({ omitted: 1, unconfirmed: 1 });
    rerender({ live: null });
    expect(result.current.receipt?.counts.omitted).toBe(1);
    act(() => result.current.publish({ ...run, source: { ...run.source, documentName: 'x'.repeat(EXPORT_DELIVERY_RECEIPT_MAX_STRING_UNITS) } }));
    expect(result.current.receipt).toMatchObject({ details: null, detailsUnavailable: 'oversized', counts: { omitted: 0, requested: 1 } });
    act(() => result.current.clear());
    expect(result.current.receipt).toBeNull();
  });
});


describe('export completion presentation', () => {
  it('summarises the native filename, actual bytes and browser destination without changing the retained receipt', () => {
    const run = settledRun();
    run.files[0] = { ...run.files[0]!, byteSize: 2048 };
    expect(exportCompletedSuccessfully(run, null)).toBe(true);
    expect(exportCompletionSummary(run)).toBe(exportCompletedFileLine('native.png', '2.0 KB'));
    expect(projectExportDeliveryReceipt(run)?.details?.files[0]).not.toHaveProperty('byteSize');
    run.files[0] = { ...run.files[0]!, byteSize: undefined };
    expect(exportCompletionSummary(run)).toBe(exportCompletedFileLine('native.png', '32 × 24 px'));
  });

  it('totals known native bytes for a batch and omits the total if a handoff lacks size evidence', () => {
    const run = settledRun();
    run.files = [run.files[0]!, { ...run.files[0]!, fileName: 'second.png' }].map((file) => ({ ...file, byteSize: 2048 }));
    expect(exportCompletionSummary(run)).toContain('2 files');
    expect(exportCompletionSummary(run)).toContain('4.1 KB');
    expect(exportCompletionSummary(run)).not.toContain('native.png');
    run.files[1] = { ...run.files[1]!, byteSize: undefined };
    expect(exportCompletionSummary(run)).not.toContain('KB');
    expect(exportCompletedSuccessfully(null, null)).toBe(false);
  });

  it.each(['running', 'failed', 'stopped', 'source-changed', 'unconfirmed', 'omitted', 'earlier uncertainty', 'reason', 'error', 'empty'] as const)(
    'keeps %s outcomes out of the compact successful state', (kind) => {
      const run = settledRun();
      if (kind === 'running' || kind === 'failed' || kind === 'stopped' || kind === 'source-changed') run.outcome = kind;
      else if (kind === 'unconfirmed') run.files[0] = { ...run.files[0]!, status: 'request-unconfirmed' };
      else if (kind === 'omitted') run.files[0] = { ...run.files[0]!, status: 'not-requested', decision: 'omit' };
      else if (kind === 'earlier uncertainty') run.files[0] = { ...run.files[0]!, hadUnconfirmedRequest: true };
      else if (kind === 'reason') run.files[0] = { ...run.files[0]!, reason: 'Notifications failed.' };
      else if (kind === 'empty') run.files = [];
      expect(exportCompletedSuccessfully(run, kind === 'error' ? 'Export failed.' : null)).toBe(false);
    },
  );
});

describe('export delivery receipt wording', () => {
  it('uses plain words, keeps the duplicate-download warning and says Background not Matte', () => {
    const receipt = projectExportDeliveryReceipt(settledRun());
    const text = [...Object.values(EXPORT_DELIVERY_RECEIPT_OWNER_COPY), ...Object.values(EXPORT_DELIVERY_RECEIPT_COPY),
      exportDeliveryReceiptSummary(receipt!.counts), exportReceiptFileSettings(receipt!.details!.files[0]!)].join(' | ');
    expect(text).not.toMatch(/settled|retain|handoff|native outcome|Matte|Submitted|Historical|plan\b/i);
    expect(EXPORT_DELIVERY_RECEIPT_OWNER_COPY.title).toBe('Last Export');
    expect(EXPORT_DELIVERY_RECEIPT_OWNER_COPY.duplicateHint).toMatch(/twice/);
    expect(EXPORT_DELIVERY_RECEIPT_COPY.requested).toBe('Sent to Downloads');
    expect(exportReceiptFileSettings(receipt!.details!.files[0]!)).toContain('Background:');
  });
});
