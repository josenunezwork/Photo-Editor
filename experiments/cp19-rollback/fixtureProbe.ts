/** Test-only probe, separately bundled against each immutable artifact source. Never shipped. */
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { IndexedDbTileStore, extractRgbaTiles } from '@/lib/platform/tileStore';
import { sha256Blob } from '@/lib/automation/core/digest';
import { pngFixture } from '@/lib/referenceImages/testFixtures';
import { loadProjectStrict, readProjectIncarnationV1, runCreativeExampleTransactionV1, saveProject } from '@/lib/library/libraryDb';
import { loadCreativeExamplesV1, saveCreativeExampleV1 } from '@/lib/library/creativeExampleDb';
import { loadProjectContextV1, saveProjectContextRecordV1 } from '@/lib/library/creativeContinuityDb';
import { loadProjectDocumentSnapshot } from '@/lib/library/projectDocuments';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { seriesPreparationStateFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeProjectExampleV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import type { LibraryProject } from '@/lib/library/types';

const projectId = 'project-1';
const libraryName = 'gimpshop-library';
const jobsName = 'gimpshop-automation-jobs';
function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
}
function complete(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error); tx.onerror = () => reject(tx.error); });
}
async function open(name: string, version?: number, upgrade?: (db: IDBDatabase) => void): Promise<IDBDatabase> {
  const request = indexedDB.open(name, version);
  request.onupgradeneeded = () => upgrade?.(request.result);
  return result(request);
}
async function readRows(name: string, store: string): Promise<unknown[]> {
  const db = await open(name);
  try { return await result(db.transaction(store).objectStore(store).getAll()); } finally { db.close(); }
}
async function normalized(value: unknown): Promise<unknown> {
  if (value instanceof Blob) return { mime: value.type, bytes: value.size, digest: await sha256Blob(value) };
  if (ArrayBuffer.isView(value)) return { type: value.constructor.name, bytes: [...new Uint8Array(value.buffer, value.byteOffset, value.byteLength)] };
  if (value instanceof ArrayBuffer) return { bytes: [...new Uint8Array(value)] };
  if (Array.isArray(value)) return Promise.all(value.map(normalized));
  if (value && typeof value === 'object') {
    const output: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) output[key] = await normalized(entry);
    return output;
  }
  return value;
}
async function digest(value: unknown): Promise<string> {
  return sha256Blob(new Blob([JSON.stringify(await normalized(value))]));
}
async function databaseDump(name: string) {
  const db = await open(name);
  const stores = [...db.objectStoreNames]; const version = db.version; db.close();
  const rows: Record<string, unknown[]> = {};
  for (const store of stores) rows[store] = await readRows(name, store);
  return { version, rows, digest: await digest(rows) };
}

export async function seedLegacyV4() {
  const preview = pngFixture(); const previewDigest = await sha256Blob(preview);
  const example: CreativeProjectExampleV1 = { version: 'creative-project-example-v1', id: 'legacy-example', projectId,
    assignmentId: 'legacy-assignment', sourceDigest: 'a'.repeat(64), sourceGeneration: 1, candidateId: 'legacy-candidate',
    treatment: { templateId: 'temperature-v1', temperaturePermille: 180 }, previewDigest, createdAt: 1 };
  const layer = createRasterLayer({ name: 'Native photo', width: 2, height: 2 });
  const document = createDocument({ name: 'Native saved photograph', width: 2, height: 2, layers: [layer] });
  const pixels = new Uint8Array([201, 83, 17, 255, 21, 107, 212, 255, 200, 32, 84, 255, 12, 230, 53, 255]);
  const tileStore = new IndexedDbTileStore({ databaseName: 'gimpshop-library-tiles' });
  for (const [index, tileId] of ['library/native-head', 'library/native-history'].entries()) {
    const data = Uint8Array.from(pixels, (byte, offset) => offset % 4 === 3 ? byte : (byte + index * 7) % 256);
    const resourceIds = ['__composite__', `layer:${layer.id}:source`];
    await tileStore.saveDocument({ documentId: tileId, estimatedBytes: 32, payload: { version: 1, document, fidelity: 'editable' },
      resourceIds, savedAt: 10, sessionKey: tileId, version: 1 }, resourceIds.map(layerId => ({
        checkpoint: { documentId: tileId, layerId, width: 2, height: 2, revision: document.revision, savedAt: 10, tileSize: 256 },
        mode: 'replace', tiles: extractRgbaTiles(data, 2, 2),
      })));
  }
  const project: LibraryProject = { id: projectId, name: 'Legacy native project', createdAt: 1, updatedAt: 1,
    brief: { objective: 'Keep the original photo', keep: ['Texture'], avoid: [], successChecks: [], updatedAt: 1 },
    documents: [{ id: 'native-ref', title: document.name, width: 2, height: 2, layerCount: 1, thumbnail: null,
      source: { kind: 'snapshot', tileDocumentId: 'library/native-head', fidelity: 'editable' }, addedAt: 1,
      versions: [{ id: 'native-history-version', tileDocumentId: 'library/native-history', savedAt: 1, estimatedBytes: 32, revisionAtSave: 0 }] }] };
  const db = await open(libraryName, 4, library => {
    for (const name of ['projects', 'recentAssets', 'providerKeys', 'creativeExamples']) {
      const store = library.createObjectStore(name, { keyPath: 'id' });
      if (name === 'creativeExamples') { store.createIndex('projectId', 'projectId'); store.createIndex('assignmentId', 'assignmentId'); }
    }
  });
  const tx = db.transaction(['projects', 'creativeExamples'], 'readwrite');
  tx.objectStore('projects').put(project);
  const examples = tx.objectStore('creativeExamples');
  examples.put({ id: 'lifecycle', kind: 'lifecycle', epoch: 'legacy-epoch' });
  examples.put({ id: JSON.stringify(['example', projectId, example.id]), kind: 'example', projectId, assignmentId: example.assignmentId,
    example, blob: preview, width: 2, height: 2, revision: 1 });
  examples.put({ id: JSON.stringify(['event', projectId, 'legacy-event']), kind: 'event', projectId, assignmentId: 'legacy-assignment', revision: 1,
    event: { version: 'creative-memory-event-v1', eventId: 'legacy-event', exampleId: example.id, settlementId: 'legacy-settlement',
      comparedProperty: 'temperature', verdict: 'support', sourceDigest: 'b'.repeat(64), createdAt: 1 } });
  await complete(tx); db.close();
  const jobs = await open(jobsName, 4, database => {
    const jobsStore = database.createObjectStore('jobs', { keyPath: 'id' });
    jobsStore.createIndex('byDedupeKey', 'dedupeKey', { unique: true }); jobsStore.createIndex('byUpdatedAt', 'updatedAt'); jobsStore.createIndex('byStatus', 'status');
    const events = database.createObjectStore('events', { keyPath: ['jobId', 'sequence'] }); events.createIndex('byJobId', 'jobId');
    const items = database.createObjectStore('jobItems', { keyPath: ['jobId', 'ordinal'] }); items.createIndex('byJobId', 'jobId'); items.createIndex('byStatus', ['jobId', 'status']);
    const checkpoints = database.createObjectStore('interactiveRunCheckpoints', { keyPath: 'jobId' });
    checkpoints.createIndex('byCheckpointDigest', 'checkpointDigest', { unique: true }); checkpoints.createIndex('byUpdatedAt', 'updatedAt');
  });
  // Historical opaque records are intentionally not runnable jobs.
  const historical = jobs.transaction(['events', 'jobItems', 'interactiveRunCheckpoints'], 'readwrite');
  historical.objectStore('events').put({ jobId: 'legacy-history', sequence: 1, payload: { type: 'info', message: 'Retained history.' } });
  historical.objectStore('jobItems').put({ jobId: 'legacy-history', ordinal: 0, libraryReviewJournal: { state: 'uncertain' } });
  historical.objectStore('interactiveRunCheckpoints').put({ jobId: 'legacy-history', checkpointDigest: 'legacy-preserved-checkpoint' });
  await complete(historical); jobs.close();
  return { library: await databaseDump(libraryName), jobs: await databaseDump(jobsName), tiles: await databaseDump('gimpshop-library-tiles'), projectDigest: await digest(project) };
}

export async function inspect() {
  const project = await loadProjectStrict(projectId);
  const examples = await loadCreativeExamplesV1(projectId);
  const context = await loadProjectContextV1(projectId);
  const seriesInspection = await automationJobsDatabase.inspectSeriesDraftStorageV1();
  const photos = [];
  for (const tileId of ['library/native-head', 'library/native-history']) {
    const snapshot = await loadProjectDocumentSnapshot(tileId);
    photos.push({ tileId, fidelity: snapshot?.fidelity, documentDigest: await digest(snapshot?.document),
      compositeDigest: await digest(snapshot?.composite), layerDigest: await digest(snapshot ? [...snapshot.layerPixels.entries()] : null) });
  }
  return { project, projectDigest: await digest(project), examples: await normalized(examples), context, seriesInspection, photos,
    library: await databaseDump(libraryName), jobs: await databaseDump(jobsName), tiles: await databaseDump('gimpshop-library-tiles') };
}

export async function saveCurrentData() {
  const project = await loadProjectStrict(projectId); if (!project) throw new Error('Missing seeded project');
  await saveProject({ ...project, notes: 'Saved by the candidate after the upgrade.' });
  const preview = pngFixture();
  const example: CreativeProjectExampleV1 = { version: 'creative-project-example-v1', id: 'candidate-example', projectId,
    assignmentId: null, sourceDigest: 'c'.repeat(64), sourceGeneration: 1, candidateId: 'candidate',
    treatment: { templateId: 'temperature-v1', temperaturePermille: 90 }, previewDigest: await sha256Blob(preview), createdAt: 2 };
  const savedExample = await saveCreativeExampleV1(example, preview);
  if (savedExample.code !== 'saved') throw new Error(`Example save refused: ${savedExample.code}`);
  const context = await saveProjectContextRecordV1({ projectId, id: 'candidate-direction', assignmentId: null,
    expectedProjectRevision: 1, expectedRevision: null, payload: { version: 'project-context-payload-v1', scope: 'project',
      kind: 'direction', property: 'temperature', name: 'Warm daylight', reference: { exampleId: example.id, previewDigest: example.previewDigest } } });
  const projectIncarnation = await readProjectIncarnationV1(projectId);
  if (!projectIncarnation) throw new Error('Missing project incarnation');
  const series = await automationJobsDatabase.putSeriesDraftRecordV1({ id: 'candidate-series', projectId, projectIncarnation,
    payload: seriesPreparationStateFixtureV1(), expected: null });
  return { context, series, snapshot: await inspect() };
}

export async function seedFutureContext() {
  const row = { id: JSON.stringify(['context', projectId, 'future-record']), kind: 'context-record', projectId,
    assignmentId: null, exampleId: null, revision: 1, payload: { version: 'project-context-payload-v999', note: 'Retain without influence.' } };
  await runCreativeExampleTransactionV1('readwrite', (_projects, _examples, _store, _rows, store) => { store.put(row); });
  return inspect();
}
export async function collectInertSeries() { await automationJobsDatabase.garbageCollectSeriesDraftsV1(); return inspect(); }
export async function oldOpeners() {
  const outcomes: string[] = [];
  for (const name of [libraryName, jobsName]) {
    try { const db = await open(name, 4); db.close(); outcomes.push('unexpected-open'); }
    catch (error) { outcomes.push(error instanceof DOMException ? error.name : String(error)); }
  }
  return outcomes;
}
