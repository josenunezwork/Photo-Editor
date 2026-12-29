// @vitest-environment jsdom
/**
 * Red until the integrator mounts ps-m8-record (notes A, B and C): an export run through the workflow writes its
 * rows into the project record, and the band's "Export N Changed" leaves out photos that would come out the same.
 */
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const record = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('@/lib/automation/project/record/projectRecordHandle', () => ({ projectRecord: () => record.db }));

import { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { createProjectRecordDb, type ProjectRecordDb } from '@/lib/automation/project/record/projectRecordDb';
import type { RecordEventType } from '@/lib/automation/project/record/recordEvents';
import { exportContentKeysFromRecord } from '@/lib/library/exportRecord/exportRecordWriter';
import { NO_PHOTO_DECISIONS } from '@/lib/library/deliverables/photoStanding';
import { captureDeliveryHeads, recordProjectDeliveryHeads } from '@/lib/library/projectDeliveryLedger';
import { forgetProjectRowsForTests } from '@/lib/library/projectRows';
import { recordProjectExportReceipt } from '@/lib/library/projectExportActivity';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useCatalogueDelivery } from '@/ui/projects/catalogue-flow/ProjectStatusBand';
import { PROJECT_STATUS_BAND_COPY } from '@/ui/projects/catalogue-flow/projectStatusBandCopy';
import { useProjectBatchExportWorkflow } from '@/ui/projects/useProjectBatchExportWorkflow';

const refs = (count: number, tile = 'snap'): LibraryDocumentRef[] => Array.from({ length: count }, (_, index) => ({
  id: `photo-${index}`, title: `Photo ${index}`, addedAt: 1, width: 100, height: 100, thumbnail: null, layerCount: 1,
  source: { kind: 'snapshot', tileDocumentId: `${tile}-${index}`, fidelity: 'editable' },
}));
const H = (n: number) => n.toString(16).padStart(64, '0');
let databases = 0;

beforeEach(async () => {
  localStorage.clear();
  vi.stubGlobal('indexedDB', new IDBFactory());
  forgetProjectRowsForTests();
  // jsdom's File has no arrayBuffer(); browsers do, and the tee's hash reads the handed-off file through it.
  if (typeof Blob.prototype.arrayBuffer !== 'function') {
    Blob.prototype.arrayBuffer = function (this: Blob) {
      return new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(this);
      });
    };
  }
  const database = new AutomationJobsDatabase({ databaseName: `export-record-${databases += 1}`, indexedDb: new IDBFactory() });
  await database.list();
  record.db = createProjectRecordDb(database, { now: () => 1_000, keyRange: IDBKeyRange });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const rowsOf = async (project: LibraryProject, type: string) =>
  (await (record.db as ProjectRecordDb).readEventsOfType({ projectId: project.id, projectCreatedAt: project.createdAt }, type as RecordEventType)).rows;

it('an export of 3 files through the workflow leaves 3 exported rows and one export-finished', async () => {
  const documents = refs(3);
  const project: LibraryProject = { id: 'library-project-cat', name: 'Catalogue', createdAt: 7, updatedAt: 7, documents };
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id, cullRequest: null, projectAutomationProjectId: null });
  const hook = renderHook(() => useProjectBatchExportWorkflow('detail', project.id));
  await act(async () => {
    await hook.result.current.run(project, 'All photos', documents, {
      resolveFile: async ref => new File([`bytes ${ref.id}`], `${ref.id}.src`),
      delivery: { kind: 'folder', open: async () => ({ write: async () => true }) },
    }, { current: () => true });
  });
  await waitFor(async () => expect(await rowsOf(project, 'export-finished')).toHaveLength(1));
  const exported = await rowsOf(project, 'exported');
  expect(exported.map(row => row.refId)).toEqual(['photo-0', 'photo-1', 'photo-2']);
  expect((await rowsOf(project, 'export-finished'))[0]).toMatchObject({ destination: 'folder', outcome: 'completed', written: 3, asked: 3, inProject: 3 });
});

it('the band reads "Export 5 Changed" when 20 were written as they are but the ledger lags, and 5 were retouched since', async () => {
  const written = refs(20);
  const project = { id: 'library-project-band', createdAt: 9 };
  const receiptId = 'receipt-band';
  recordProjectExportReceipt({ id: receiptId, projectId: project.id, projectCreatedAt: project.createdAt, at: 5, delivery: 'folder',
    total: 20, requested: 20, failed: 0, unrequested: 0, outcome: 'completed' });
  // The ledger holds older heads (an unconfirmed export does not move it), so on its own it calls all 20 changed.
  const older = refs(20, 'older');
  await recordProjectDeliveryHeads({ projectId: project.id, projectCreatedAt: project.createdAt, receiptId, at: 5,
    heads: captureDeliveryHeads(older), delivered: older.map(ref => ref.id) });
  const keys = { projectId: project.id, projectCreatedAt: project.createdAt };
  const db = record.db as ProjectRecordDb;
  const latest = { unreadable: 0, truncated: false, rows: written.map((ref, index) => ({ refId: ref.id, kept: { outputDigest: H(index + 100) } })) };
  record.db = { ...db, readPhotoLatest: async () => latest };
  const atExport = await exportContentKeysFromRecord(async () => record.db as ProjectRecordDb)(keys, written);
  for (const ref of written) {
    expect((await db.appendEvent({ ...keys, actor: 'person', refId: ref.id, jobId: null, type: 'exported', receiptId, fileName: `${ref.id}.png`,
      fileDigest: H(1), fileByteLength: 1, contentKey: atExport.get(ref.id) ?? null } as never)).ok).toBe(true);
  }
  // Five were retouched by hand after that export: same kept look, new head, so a different file would be written.
  const now = written.map((ref, index) => index < 5 ? { ...ref, source: { kind: 'snapshot' as const, tileDocumentId: `retouched-${index}`, fidelity: 'editable' as const } } : ref);
  const { result } = renderHook(() => useCatalogueDelivery(project, now, NO_PHOTO_DECISIONS));
  await waitFor(() => expect(result.current?.changed).toHaveLength(5));
  expect(PROJECT_STATUS_BAND_COPY.exportChangedNow(result.current!.changed!.length)).toBe('Export 5 Changed');
});
