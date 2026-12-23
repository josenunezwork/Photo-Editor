import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AutomationTransientDocumentLease } from '@/lib/automation/agent/canvasPort';
import type { AutomationRuntime } from '@/lib/automation/recipe/runtime';

import {
  clearSessionBatchResultPreviews,
  createBatchTargetPreviewCollector,
  deleteBatchResultPreviewsForJob,
  readBatchResultPreviewsForJob,
  saveBatchResultPreview,
} from './batchResultPreviews';

describe('batchResultPreviews', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    clearSessionBatchResultPreviews();
  });

  afterEach(() => {
    clearSessionBatchResultPreviews();
    vi.unstubAllGlobals();
  });

  it('takes back a preview whose run another tab deleted while the pictures were taken', async () => {
    const { AutomationJobsDatabase, AUTOMATION_JOBS_DB_NAME } = await import('./database');
    await new AutomationJobsDatabase({ databaseName: AUTOMATION_JOBS_DB_NAME }).list();
    await saveBatchResultPreview({ jobId: 'deleted-elsewhere', ordinal: 0, beforeBlob: new Blob(['before']), afterBlob: null });
    clearSessionBatchResultPreviews();
    expect((await readBatchResultPreviewsForJob('deleted-elsewhere')).size).toBe(0);
  });

  it('captures before and after composite blobs inside a transient lease and persists them by job and ordinal', async () => {
    const beforeBytes = new Blob(['before-png'], { type: 'image/png' });
    const afterBytes = new Blob(['after-png'], { type: 'image/png' });
    let call = 0;
    const runtime = {
      actions: {
        snapshotComposite: vi.fn(async () => {
          call += 1;
          return {
            blob: call === 1 ? beforeBytes : afterBytes,
            width: 800,
            height: 600,
            sourceWidth: 4000,
            sourceHeight: 3000,
          };
        }),
      },
      editor: {},
    } as unknown as AutomationRuntime;

    const lease = {
      documentId: 'transient-1',
      assertActive: () => undefined,
    } as unknown as AutomationTransientDocumentLease;

    const collector = createBatchTargetPreviewCollector('job-preview-1', 2, runtime);
    expect(collector).not.toBeNull();
    await collector!.leaseObserver.onOpened?.(lease);
    await collector!.leaseObserver.onBeforeClose?.(lease);
    await collector!.persist();

    clearSessionBatchResultPreviews();
    const loaded = await readBatchResultPreviewsForJob('job-preview-1');
    const entry = loaded.get(2);
    expect(entry).toBeDefined();
    expect(entry?.width).toBe(4000);
    expect(entry?.height).toBe(3000);
    expect(entry?.beforeBlob?.size).toBe(beforeBytes.size);
    expect(entry?.afterBlob?.size).toBe(afterBytes.size);

    await deleteBatchResultPreviewsForJob('job-preview-1');
    const afterDelete = await readBatchResultPreviewsForJob('job-preview-1');
    expect(afterDelete.size).toBe(0);
  });

  it('retains a before preview even when a target fails before producing an after preview', async () => {
    await saveBatchResultPreview({
      jobId: 'job-failed',
      ordinal: 0,
      beforeBlob: new Blob(['source'], { type: 'image/png' }),
      afterBlob: null,
      width: 1200,
      height: 800,
    });

    const loaded = await readBatchResultPreviewsForJob('job-failed');
    expect(loaded.get(0)?.beforeBlob).not.toBeNull();
    expect(loaded.get(0)?.afterBlob).toBeNull();
  });
});
