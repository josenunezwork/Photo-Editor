import { describe, expect, it } from 'vitest';
import { PROJECT_BATCH_EXPORT_COPY } from '@/ui/projects/projectBatchExportCopy';
import { advanceExportFailures, catalogueExportBatch, catalogueStage, NO_EXPORT_FAILURES, type CatalogueStageInputs } from './catalogueStage';

const baseInputs: CatalogueStageInputs = {
  photoCount: 10, importing: null, importResult: null, exportRun: null,
  waiting: null, secondaryWaiting: null, cullWaiting: null, withLook: 10, delivery: null, canChooseLook: true,
};

describe('export failures on the band track', () => {
  it('marks the photo just handled when the failed count rises, and keeps earlier marks', () => {
    let trail = advanceExportFailures(NO_EXPORT_FAILURES, { processed: 1, failed: 0 });
    trail = advanceExportFailures(trail, { processed: 2, failed: 1 });
    trail = advanceExportFailures(trail, { processed: 3, failed: 1 });
    trail = advanceExportFailures(trail, { processed: 4, failed: 2 });
    expect(trail.failedAt).toEqual([1, 3]);
  });

  it('is idempotent for the same report and starts over when a new run reports less', () => {
    const once = advanceExportFailures(NO_EXPORT_FAILURES, { processed: 2, failed: 1 });
    expect(advanceExportFailures(once, { processed: 2, failed: 1 })).toBe(once);
    expect(advanceExportFailures(once, { processed: 1, failed: 0 }).failedAt).toEqual([]);
  });

  it('marks the last photos handled when several fail at once', () => {
    expect(advanceExportFailures(advanceExportFailures(NO_EXPORT_FAILURES, { processed: 4, failed: 0 }), { processed: 5, failed: 3 }).failedAt).toEqual([2, 3, 4]);
  });

  it('hands the band real counts and failures only while the export runs', () => {
    const trail = advanceExportFailures(NO_EXPORT_FAILURES, { processed: 3, failed: 1 });
    expect(catalogueExportBatch({ phase: 'running', processed: 3, total: 8 }, trail)).toEqual({ done: 3, total: 8, failedAt: [2] });
    expect(catalogueExportBatch({ phase: 'running', processed: 2, total: 8 }, NO_EXPORT_FAILURES)).toEqual({ done: 2, total: 8 });
    expect(catalogueExportBatch({ phase: 'completed', processed: 8, total: 8 }, trail)).toBeNull();
    expect(catalogueExportBatch(null, trail)).toBeNull();
  });

  it('offers Export Remaining Photos as the export-problem primary when retryable photos remain', () => {
    const stage = catalogueStage({
      ...baseInputs,
      exportRun: { pending: false, stopping: false, label: '1 photo to check', problem: true, canRetryRemaining: true },
    });
    expect(stage.stage).toBe('export-problem');
    expect(stage.primary).toEqual({ kind: 'export', label: PROJECT_BATCH_EXPORT_COPY.resume, retryRemaining: true });
  });
});
