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
import { captureDeliveryHeads, recordProjectDeliveryHeads } from '@/lib/library/projectDeliveryLedger';
import { recordProjectExportReceipt } from '@/lib/library/projectExportActivity';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useCatalogueDelivery } from '@/ui/projects/catalogue-flow/CatalogueBand';
import { CATALOGUE_BAND_COPY } from '@/ui/projects/catalogue-flow/catalogueBandCopy';
import { useProjectBatchExportWorkflow } from '@/ui/projects/useProjectBatchExportWorkflow';

const refs = (count: number, tile = 'snap'): LibraryDocumentRef[] => Array.from({ length: count }, (_, index) => ({
  id: `photo-${index}`, title: `Photo ${index}`, addedAt: 1, width: 100, height: 100, thumbnail: null, layerCount: 1,
  source: { kind: 'snapshot', tileDocumentId: `${tile}-${index}`, fidelity: 'editable' },
}));
const H = (n: number) => n.toString(16).padStart(64, '0');
let databases = 0;

beforeEach(async () => {
  localStorage.clear();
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
afterEach(cleanup);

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

it('the band reads "Export 5 Changed" when 20 were kept again and 5 came out different', async () => {
  const before = refs(20);
  const project = { id: 'library-project-band', createdAt: 9 };
  const receiptId = 'receipt-band';
  recordProjectExportReceipt({ id: receiptId, projectId: project.id, projectCreatedAt: project.createdAt, at: 5, delivery: 'folder',
    total: 20, requested: 20, failed: 0, unrequested: 0, outcome: 'completed' });
  recordProjectDeliveryHeads({ projectId: project.id, projectCreatedAt: project.createdAt, receiptId, at: 5,
    heads: captureDeliveryHeads(before), delivered: before.map(ref => ref.id) });
  const keys = { projectId: project.id, projectCreatedAt: project.createdAt };
  const db = record.db as ProjectRecordDb;
  for (const [index, ref] of before.entries()) {
    expect((await db.appendEvent({ ...keys, actor: 'person', refId: ref.id, jobId: null, type: 'exported', receiptId, fileName: `${ref.id}.png`,
      fileDigest: H(1), fileByteLength: 1, contentKey: H(index + 100) } as never)).ok).toBe(true);
  }
  // What each photo would come out as now: the same for 15, different for 5.
  record.db = { ...db, readPhotoLatest: async () => ({ unreadable: 0, truncated: false,
    rows: before.map((ref, index) => ({ refId: ref.id, kept: { outputDigest: H(index < 5 ? index + 900 : index + 100) } })) }) };

  const keptAgain = refs(20, 'kept-again');
  const { result } = renderHook(() => useCatalogueDelivery(project, keptAgain));
  await waitFor(() => expect(result.current?.changed).toHaveLength(5));
  expect(CATALOGUE_BAND_COPY.exportChangedNow(result.current!.changed!.length)).toBe('Export 5 Changed');
});
