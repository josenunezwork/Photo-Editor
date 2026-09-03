import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import { idbRequestResult, type AutomationIdbEnvelope } from '@/lib/automation/core/idb';
import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';
import { digestCanonicalJson } from '@/lib/automation/core/digest';
import {
  CREATIVE_STUDIO_CANVAS_MATERIALIZER_V1,
  CREATIVE_STUDIO_MATERIALIZATION_MAPPING_V1,
  CREATIVE_STUDIO_V1,
  canonicalCreativeStudioArtifactV1,
  digestCreativeStudioArtifactV1,
} from '@/lib/automation/studio/contracts';
import {
  CREATIVE_STUDIO_ARTIFACTS_STORE,
  CREATIVE_STUDIO_DB_VERSION,
  CREATIVE_STUDIO_PREVIEWS_STORE,
  CREATIVE_STUDIO_REFERENCES_STORE,
  CREATIVE_STUDIO_SESSIONS_STORE,
  CREATIVE_STUDIO_STORAGE_KIND_ADMISSION_V1,
  CREATIVE_STUDIO_STORAGE_POLICY,
  CreativeStudioDatabase,
} from './creativeStudioDatabase';

const d = 'a'.repeat(64);
const candidateDigest = 'c'.repeat(64);
const previewDigest = 'e'.repeat(64);
const materializationDigest = 'f'.repeat(64);
const testIncarnation = '1'.repeat(32);

async function createSession(database: CreativeStudioDatabase, sessionKey: string, value: unknown) {
  return database.createSession(sessionKey, value);
}

async function capability(database: CreativeStudioDatabase, sessionKey: string) {
  const value = await database.acquireSessionWriteCapability(sessionKey);
  if (!value) throw new Error('Expected a Creative Studio session write capability.');
  return value;
}

async function saveArtifact(database: CreativeStudioDatabase, sessionKey: string, generation: number, value: unknown) {
  return database.saveArtifact(await capability(database, sessionKey), generation, value);
}

async function loadArtifact(database: CreativeStudioDatabase, sessionKey: string, generation: number, digest: string) {
  return database.loadArtifact(sessionKey, generation, digest);
}

async function saveReferenceMetadata(database: CreativeStudioDatabase, sessionKey: string, generation: number, value: unknown) {
  return database.saveReferenceMetadata(await capability(database, sessionKey), generation, value);
}

async function savePreviewMetadata(database: CreativeStudioDatabase, sessionKey: string, generation: number, value: unknown, evidence: unknown) {
  return database.savePreviewMetadata(await capability(database, sessionKey), generation, value, evidence);
}

async function saveSession(database: CreativeStudioDatabase, sessionKey: string, version: number, value: unknown) {
  return database.saveSession(await capability(database, sessionKey), version, value);
}

async function deleteSession(database: CreativeStudioDatabase, sessionKey: string) {
  return database.deleteSession(await capability(database, sessionKey));
}

function digestKey(index: number): string {
  return index.toString(16).padStart(64, '0');
}

function session(generation = 0, briefDigest = d) {
  return {
    version: CREATIVE_STUDIO_V1,
    kind: 'creative-studio-session',
    phase: 'briefing',
    briefDigest,
    source: { sourceDigest: d, sourceRevision: 0 },
    generation,
    candidateDigests: [],
    selectedCandidateDigest: null,
    publishedReceiptDigest: null,
  } as const;
}

function brief() {
  return {
    version: CREATIVE_STUDIO_V1,
    kind: 'creative-studio-brief',
    objective: 'Sell',
    audience: 'Designers',
    deliverable: 'Poster',
    hierarchy: ['headline'],
    requiredCopy: ['hello'],
    constraints: ['clean'],
    acceptanceCriteria: ['legible'],
  } as const;
}

function direction(suffix = '') {
  return {
    version: CREATIVE_STUDIO_V1,
    kind: 'creative-direction',
    direction: `Quiet${suffix}`,
    rationale: 'Careful',
    hierarchy: ['headline'],
    referenceDigests: [],
  } as const;
}

function brandPolicy() {
  return { version: CREATIVE_STUDIO_V1, kind: 'brand-policy', summary: 'Quiet brand', allowedColors: ['#112233'], allowedFontFamilies: ['Inter'], rules: ['Keep contrast'] } as const;
}

function preview() {
  return {
    version: CREATIVE_STUDIO_V1,
    kind: 'design-candidate-artifact',
    candidateDigest,
    materializationDigest,
    source: { sourceDigest: d, sourceRevision: 0 },
    previewDigest,
    previewWidth: 2,
    previewHeight: 2,
    previewByteLength: 16,
  } as const;
}

async function evidencePack(graph: Readonly<{ briefDigest: string; brandPolicyDigest: string | null; referenceBoardDigest: string; directionDigest: string; digest: string; baseSession: ReturnType<typeof session> }>, artifact = { ...preview(), candidateDigest: graph.digest, source: graph.baseSession.source }) {
  const unsigned = {
    version: 'studio-evidence-v1',
    sourceDigest: graph.baseSession.source.sourceDigest,
    sourceRevision: graph.baseSession.source.sourceRevision,
    briefDigest: graph.briefDigest,
    brandDigest: graph.brandPolicyDigest,
    referenceDigest: graph.referenceBoardDigest,
    directionDigest: graph.directionDigest,
    candidateDigest: artifact.candidateDigest,
    materializationDigest: artifact.materializationDigest,
    previewDigest: artifact.previewDigest,
    images: [
      { role: 'full', cropOrdinal: null, digest: digestKey(201), width: artifact.previewWidth, height: artifact.previewHeight, byteLength: artifact.previewByteLength },
      { role: 'before', cropOrdinal: null, digest: digestKey(202), width: artifact.previewWidth, height: artifact.previewHeight, byteLength: artifact.previewByteLength },
      { role: 'diff', cropOrdinal: null, digest: digestKey(203), width: artifact.previewWidth, height: artifact.previewHeight, byteLength: artifact.previewByteLength },
    ],
    qa: { classes: [
      { id: 'text', complete: true, status: 'pass' },
      { id: 'contrast', complete: true, status: 'pass' },
      { id: 'palette', complete: true, status: 'pass' },
      { id: 'font', complete: true, status: 'pass' },
      { id: 'safe-area', complete: true, status: 'pass' },
    ] },
    authority: 'read-only',
  } as const;
  return Object.freeze({ ...unsigned, digest: await digestCanonicalJson(unsigned, AUTOMATION_CORE_BUDGETS.parser, { domain: 'studio-evidence-v1' }) });
}

async function rehashEvidence(evidence: Awaited<ReturnType<typeof evidencePack>>, changes: Readonly<Record<string, unknown>>) {
  const { digest: _digest, ...unsigned } = { ...evidence, ...changes };
  return Object.freeze({ ...unsigned, digest: await digestCanonicalJson(unsigned, AUTOMATION_CORE_BUDGETS.parser, { domain: 'studio-evidence-v1' }) });
}

function decisionFor(graph: Awaited<ReturnType<typeof candidateGraph>>, accepted = true, rationale = 'Operator selected this direction') {
  return { version: CREATIVE_STUDIO_V1, kind: 'studio-decision', candidateDigest: graph.digest, materializationDigest: graph.artifact.materializationDigest, previewDigest: graph.artifact.previewDigest, evidenceDigest: graph.evidence.digest, rationale, accepted } as const;
}

function receiptFor(graph: Awaited<ReturnType<typeof candidateGraph>>, decisionDigest: string, outcome: 'selected' | 'published' | 'cancelled' | 'failed' = 'selected') {
  return { version: CREATIVE_STUDIO_V1, kind: 'studio-receipt', briefDigest: graph.briefDigest, source: graph.baseSession.source, generation: graph.baseSession.generation, candidateDigest: graph.digest, materializationDigest: graph.artifact.materializationDigest, previewDigest: graph.artifact.previewDigest, evidenceDigest: graph.evidence.digest, decisionDigest, materializerVersion: CREATIVE_STUDIO_CANVAS_MATERIALIZER_V1, mappingVersion: CREATIVE_STUDIO_MATERIALIZATION_MAPPING_V1, publicationKind: 'new-unsaved-editable-tab', revision: 1, outcome } as const;
}

function candidateLayout() {
  return {
    version: CREATIVE_STUDIO_V1,
    kind: 'creative-layout',
    look: 'editorial-contrast',
    frames: [
      { role: 'image', x: 0, y: 0, width: 10_000, height: 10_000, textSource: 'none', palette: 'neutral-light', emphasis: 'normal', preset: 'soft-photo', fit: 'cover', shape: null },
      { role: 'headline', x: 600, y: 680, width: 8_800, height: 1_600, textSource: 'brief-objective', palette: 'neutral-light', emphasis: 'strong', preset: 'editorial', fit: null, shape: null },
      { role: 'body', x: 600, y: 2_520, width: 5_800, height: 760, textSource: 'brief-required-copy-1', palette: 'neutral-light', emphasis: 'normal', preset: 'editorial', fit: null, shape: null },
      { role: 'treatment', x: 0, y: 0, width: 10_000, height: 10_000, textSource: 'none', palette: 'neutral-light', emphasis: 'normal', preset: 'high-contrast', fit: null, shape: null },
    ],
  } as const;
}

function candidateSpec() {
  return {
    version: CREATIVE_STUDIO_V1,
    kind: 'design-candidate-spec',
    briefDigest: d,
    brandPolicyDigest: null,
    referenceBoardDigest: digestKey(40),
    source: { sourceDigest: d, sourceRevision: 0 },
    directionDigest: digestKey(41),
    canvasWidth: 1_080,
    canvasHeight: 1_080,
    layout: candidateLayout(),
    elements: [{ role: 'headline', x: 80, y: 80, width: 920, height: 180, textSource: 'brief-objective', palette: 'neutral-light', emphasis: 'strong', preset: 'editorial' }],
  } as const;
}

async function moveToReview(database: CreativeStudioDatabase, sessionKey: string, candidateDigests: readonly string[], base = session()): Promise<void> {
  expect(await saveSession(database, sessionKey, 1, { ...base, phase: 'directions' })).toMatchObject({ status: 'created' });
  expect(await saveSession(database, sessionKey, 2, { ...base, phase: 'rendering' })).toMatchObject({ status: 'created' });
  expect(await saveSession(database, sessionKey, 3, { ...base, phase: 'review', candidateDigests })).toMatchObject({ status: 'created' });
}

async function candidateGraph(generation = 0, referenceSummary = 'quiet reference', withBrand = false) {
  const briefValue = brief();
  const briefDigest = await digestCreativeStudioArtifactV1(briefValue);
  const board = referenceBoard(referenceSummary);
  const referenceBoardDigest = await digestCreativeStudioArtifactV1(board);
  const directionValue = { ...direction('-graph'), referenceDigests: [candidateDigest] };
  const directionDigest = await digestCreativeStudioArtifactV1(directionValue);
  const brand = withBrand ? brandPolicy() : null;
  const brandPolicyDigest = brand ? await digestCreativeStudioArtifactV1(brand) : null;
  const baseSession = session(generation, briefDigest);
  const candidate = { ...candidateSpec(), briefDigest, brandPolicyDigest, referenceBoardDigest, directionDigest, source: baseSession.source };
  const digest = await digestCreativeStudioArtifactV1(candidate);
  const artifact = { ...preview(), candidateDigest: digest, source: baseSession.source };
  const graph = { briefValue, briefDigest, brand, brandPolicyDigest, board, referenceBoardDigest, directionValue, directionDigest, baseSession, candidate, digest, artifact } as const;
  return { ...graph, evidence: await evidencePack(graph, artifact) } as const;
}

async function persistCandidateGraph(database: CreativeStudioDatabase, sessionKey: string, generation = 0, referenceSummary = 'quiet reference') {
  const graph = await candidateGraph(generation, referenceSummary);
  expect(await createSession(database, sessionKey, graph.baseSession)).toMatchObject({ status: 'created' });
  expect(await saveArtifact(database, sessionKey, generation, graph.briefValue)).toMatchObject({ status: 'created' });
  if (graph.brand) expect(await saveArtifact(database, sessionKey, generation, graph.brand)).toMatchObject({ status: 'created' });
  expect(await saveReferenceMetadata(database, sessionKey, generation, graph.board)).toMatchObject({ status: 'created' });
  expect(await saveArtifact(database, sessionKey, generation, graph.directionValue)).toMatchObject({ status: 'created' });
  await moveToReview(database, sessionKey, [graph.digest], graph.baseSession);
  expect(await saveArtifact(database, sessionKey, generation, graph.candidate)).toMatchObject({ status: 'created' });
  return graph;
}

function referenceBoard(summary: string) {
  return {
    version: CREATIVE_STUDIO_V1,
    kind: 'reference-board',
    references: [{ digest: candidateDigest, role: 'mood', summary, width: 2, height: 2 }],
  } as const;
}

function largeCandidate(seed: number) {
  return {
    version: CREATIVE_STUDIO_V1,
    kind: 'design-candidate-spec',
    briefDigest: d,
    brandPolicyDigest: null,
    referenceBoardDigest: d,
    source: { sourceDigest: d, sourceRevision: 0 },
    directionDigest: d,
    canvasWidth: 1_000,
    canvasHeight: 1_000,
    layout: candidateLayout(),
    elements: Array.from({ length: 20 }, (_, element) => ({
      role: 'shape' as const,
      x: element,
      y: element,
      width: 100,
      height: 100,
      values: Array.from({ length: 10 }, (_, value) => ({
        name: `value-${value}`,
        value: `${seed}-${element}-${value}-${'x'.repeat(180)}`,
      })),
    })),
  } as const;
}

function largeDirection(seed: number) {
  return {
    version: CREATIVE_STUDIO_V1,
    kind: 'creative-direction',
    direction: `Direction ${seed}`,
    rationale: `${seed}-${'x'.repeat(500)}`,
    hierarchy: Array.from({ length: 8 }, (_, index) => `level-${index}-${seed}-${'y'.repeat(230)}`),
    referenceDigests: [],
  } as const;
}

function largeBrief(seed: number) {
  const values = (prefix: string) => Array.from({ length: 8 }, (_, index) => `${prefix}-${index}-${seed}-${'x'.repeat(230)}`);
  return {
    version: CREATIVE_STUDIO_V1,
    kind: 'creative-studio-brief',
    objective: `${seed}-${'o'.repeat(500)}`,
    audience: `${seed}-${'a'.repeat(240)}`,
    deliverable: `${seed}-${'d'.repeat(240)}`,
    hierarchy: values('hierarchy'),
    requiredCopy: values('copy'),
    constraints: values('constraint'),
    acceptanceCriteria: values('acceptance'),
  } as const;
}

function rawOpen(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, CREATIVE_STUDIO_DB_VERSION);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function rawPut(factory: IDBFactory, name: string, store: string, value: unknown): Promise<void> {
  const database = await rawOpen(factory, name);
  await new Promise<void>((resolve, reject) => {
    const tx = database.transaction(store, 'readwrite');
    tx.objectStore(store).put(value);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
  });
  database.close();
}

async function rawPutAll(factory: IDBFactory, name: string, store: string, values: readonly unknown[]): Promise<void> {
  const database = await rawOpen(factory, name);
  await new Promise<void>((resolve, reject) => {
    const tx = database.transaction(store, 'readwrite');
    for (const value of values) tx.objectStore(store).put(value);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
  });
  database.close();
}

async function rawGetAll(factory: IDBFactory, name: string, store: string): Promise<unknown[]> {
  const database = await rawOpen(factory, name);
  const values = await new Promise<unknown[]>((resolve, reject) => {
    const tx = database.transaction(store, 'readonly');
    const request = tx.objectStore(store).getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  database.close();
  return values;
}

async function rawSessionIncarnation(factory: IDBFactory, name: string, sessionKey: string): Promise<string> {
  const rows = await rawGetAll(factory, name, CREATIVE_STUDIO_SESSIONS_STORE) as Array<Record<string, unknown>>;
  const value = rows.find((entry) => entry.sessionKey === sessionKey)?.incarnation;
  if (typeof value !== 'string') throw new Error('Expected an internal Creative Studio session incarnation.');
  return value;
}

function failRequestAt(failAt: number, error: Error | DOMException = new Error('injected request failure')) {
  let call = 0;
  return <T>(request: IDBRequest<T>, failureMessage: string): Promise<T> => {
    call += 1;
    return call === failAt ? Promise.reject(error) : idbRequestResult(request, failureMessage);
  };
}

function overrideRequestAt(callToOverride: number, value: unknown) {
  let call = 0;
  return <T>(request: IDBRequest<T>, failureMessage: string): Promise<T> => {
    call += 1;
    return call === callToOverride ? Promise.resolve(value as T) : idbRequestResult(request, failureMessage);
  };
}

function listingSeam(rows: readonly unknown[]): Readonly<{
  envelope: AutomationIdbEnvelope;
  requestResult: <T>(request: IDBRequest<T>, failureMessage: string) => Promise<T>;
}> {
  const countRequest = Object.freeze({}) as IDBRequest<number>;
  const rowsRequest = Object.freeze({}) as IDBRequest<unknown[]>;
  const store = Object.freeze({ count: () => countRequest, getAll: () => rowsRequest }) as unknown as IDBObjectStore;
  const tx = Object.freeze({ objectStore: () => store }) as unknown as IDBTransaction;
  const envelope: AutomationIdbEnvelope = Object.freeze({
    open: async () => { throw new Error('not used'); },
    transact: async <T>(
      _stores: string | readonly string[],
      _mode: IDBTransactionMode,
      work: (transaction: IDBTransaction) => Promise<T>,
    ): Promise<T> => work(tx),
  });
  return Object.freeze({
    envelope,
    requestResult: async <T>(request: IDBRequest<T>): Promise<T> => {
      if (request === countRequest as unknown as IDBRequest<T>) return rows.length as T;
      if (request === rowsRequest as unknown as IDBRequest<T>) return [...rows] as T;
      throw new Error('Unexpected fake request.');
    },
  });
}

function boundedWriteSeam(mode: 'sessions' | 'artifacts'): Readonly<{
  envelope: AutomationIdbEnvelope;
  requestResult: <T>(request: IDBRequest<T>, failureMessage: string) => Promise<T>;
  getAllLimits: readonly number[];
}> {
  const results = new Map<object, unknown>();
  const getAllLimits: number[] = [];
  const request = <T>(result: T): IDBRequest<T> => {
    const token = Object.freeze({}) as IDBRequest<T>;
    results.set(token, result);
    return token;
  };
  const parent = { kind: 'creative-studio-session-row-v2', sessionKey: 'b'.repeat(64), incarnation: testIncarnation, version: 1, session: session(), createdAt: 1, updatedAt: 1 };
  const sessions = Object.freeze({
    get: () => request(mode === 'sessions' ? undefined : parent),
    count: () => request(CREATIVE_STUDIO_STORAGE_POLICY.maxSessions),
    getAll: (_query?: IDBValidKey | IDBKeyRange | null, count?: number) => {
      if (count !== undefined) getAllLimits.push(count);
      return request([]);
    },
    add: () => request(undefined),
    put: () => request(undefined),
  }) as unknown as IDBObjectStore;
  const artifacts = Object.freeze({
    get: () => request(undefined),
    count: () => request(0),
    getAll: (_query?: IDBValidKey | IDBKeyRange | null, count?: number) => {
      if (count !== undefined) getAllLimits.push(count);
      return request([]);
    },
    index: () => Object.freeze({ count: () => request(0), getAll: (_query?: IDBValidKey | IDBKeyRange | null, count?: number) => { if (count !== undefined) getAllLimits.push(count); return request([]); } }) as unknown as IDBIndex,
    add: () => request(undefined),
  }) as unknown as IDBObjectStore;
  const tx = Object.freeze({ objectStore: (name: string) => name === CREATIVE_STUDIO_SESSIONS_STORE ? sessions : artifacts }) as unknown as IDBTransaction;
  const envelope: AutomationIdbEnvelope = Object.freeze({
    open: async () => { throw new Error('not used'); },
    transact: async <T>(
      _stores: string | readonly string[],
      _mode: IDBTransactionMode,
      work: (transaction: IDBTransaction) => Promise<T>,
    ): Promise<T> => work(tx),
  });
  return Object.freeze({
    envelope,
    getAllLimits,
    requestResult: async <T>(idbRequest: IDBRequest<T>): Promise<T> => {
      if (!results.has(idbRequest)) throw new Error('Unexpected fake request.');
      return results.get(idbRequest) as T;
    },
  });
}

describe('Creative Studio local database', () => {
  let db: CreativeStudioDatabase;
  let key: string;

  beforeEach(() => {
    key = 'b'.repeat(64);
    db = new CreativeStudioDatabase({ indexedDb: new IDBFactory(), databaseName: `studio-${Math.random()}`, now: () => 100 });
  });

  it('declares one closed durable admission path for every Studio artifact kind', () => {
    expect(CREATIVE_STUDIO_STORAGE_KIND_ADMISSION_V1).toEqual({
      'creative-studio-brief': { store: 'artifacts', fields: ['version', 'kind', 'objective', 'audience', 'deliverable', 'hierarchy', 'requiredCopy', 'constraints', 'acceptanceCriteria'] },
      'brand-policy': { store: 'artifacts', fields: ['version', 'kind', 'summary', 'allowedColors', 'allowedFontFamilies', 'rules'] },
      'reference-board': { store: 'references', fields: ['digest', 'role', 'summary', 'width', 'height'] },
      'creative-direction': { store: 'artifacts', fields: ['version', 'kind', 'direction', 'rationale', 'hierarchy', 'referenceDigests'] },
      'design-candidate-spec': { store: 'artifacts', fields: ['version', 'kind', 'briefDigest', 'brandPolicyDigest', 'referenceBoardDigest', 'source', 'directionDigest', 'canvasWidth', 'canvasHeight', 'layout', 'elements'] },
      'design-candidate-artifact': { store: 'previews', fields: ['version', 'kind', 'candidateDigest', 'materializationDigest', 'source', 'previewDigest', 'previewWidth', 'previewHeight', 'previewByteLength'] },
      'design-critique': { store: 'artifacts', fields: ['version', 'kind', 'role', 'candidateDigest', 'disposition', 'rationale', 'evidence'] },
      'studio-task-graph': { store: 'artifacts', fields: ['version', 'kind', 'tasks'] },
      'studio-decision': { store: 'artifacts', fields: ['version', 'kind', 'candidateDigest', 'materializationDigest', 'previewDigest', 'evidenceDigest', 'rationale', 'accepted'] },
      'studio-receipt': { store: 'artifacts', fields: ['version', 'kind', 'briefDigest', 'source', 'generation', 'candidateDigest', 'materializationDigest', 'previewDigest', 'evidenceDigest', 'decisionDigest', 'materializerVersion', 'mappingVersion', 'publicationKind', 'revision', 'outcome'] },
      'creative-studio-session': { store: 'sessions', fields: ['version', 'kind', 'phase', 'briefDigest', 'source', 'generation', 'candidateDigests', 'selectedCandidateDigest', 'publishedReceiptDigest'] },
    });
  });

  it('cuts over to isolated V2 stores without reading or deleting legacy V1 development rows', async () => {
    const factory = new IDBFactory();
    const name = `studio-v1-cutover-${Math.random()}`;
    const legacy = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(name, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('sessions', { keyPath: 'sessionKey' });
        request.result.createObjectStore('artifacts', { keyPath: 'key' });
        request.result.createObjectStore('references', { keyPath: 'key' });
        request.result.createObjectStore('previews', { keyPath: 'key' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = legacy.transaction('sessions', 'readwrite');
      tx.objectStore('sessions').put({ sessionKey: key, legacy: true });
      tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error); tx.onerror = () => reject(tx.error);
    });
    legacy.close();

    const checked = new CreativeStudioDatabase({ indexedDb: factory, databaseName: name });
    await expect(checked.listSessions()).resolves.toMatchObject({ status: 'listed', sessions: [] });
    const upgraded = await rawOpen(factory, name);
    // V3 adds DT4's three durable asset stores and still leaves both the legacy
    // V1 stores and every V2 store exactly where they were: the cutover
    // guarantee is "additive", and a later schema must not quietly relax it.
    expect([...upgraded.objectStoreNames]).toEqual([
      'artifacts', 'artifacts-v2', 'brand-kits-v3', 'previews', 'previews-v2',
      'reference-assets-v3', 'references', 'references-v2', 'sessions', 'sessions-v2',
      'taste-events-v3',
    ]);
    const legacyRows = await new Promise<unknown[]>((resolve, reject) => {
      const request = upgraded.transaction('sessions', 'readonly').objectStore('sessions').getAll();
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
    expect(legacyRows).toEqual([{ sessionKey: key, legacy: true }]);
    upgraded.close();
  });

  it('persists a closed candidate only when its digest, brief, and source match the session candidate set', async () => {
    const factory = new IDBFactory();
    const name = `studio-candidate-lineage-${Math.random()}`;
    const checked = new CreativeStudioDatabase({ indexedDb: factory, databaseName: name, now: () => 7 });
    const graph = await candidateGraph();
    await createSession(checked, key, graph.baseSession);
    await moveToReview(checked, key, [graph.digest], graph.baseSession);
    expect(await saveArtifact(checked, key, 0, graph.candidate)).toMatchObject({ status: 'invalid' });
    expect(await saveArtifact(checked, key, 0, graph.briefValue)).toMatchObject({ status: 'created' });
    expect(await saveArtifact(checked, key, 0, graph.directionValue)).toMatchObject({ status: 'created' });
    expect(await saveArtifact(checked, key, 0, graph.candidate)).toMatchObject({ status: 'invalid' });
    expect(await saveReferenceMetadata(checked, key, 0, graph.board)).toMatchObject({ status: 'created' });
    expect(await saveArtifact(checked, key, 0, graph.candidate)).toMatchObject({ status: 'created' });
    expect(await saveArtifact(checked, key, 0, { ...graph.candidate, briefDigest: digestKey(42) })).toMatchObject({ status: 'invalid' });
    expect(await saveArtifact(checked, key, 0, { ...graph.candidate, source: { ...graph.candidate.source, sourceRevision: 1 } })).toMatchObject({ status: 'invalid' });
    const unrelated = { ...graph.candidate, directionDigest: digestKey(43) };
    expect(await saveArtifact(checked, key, 0, unrelated)).toMatchObject({ status: 'invalid' });

    const rows = await rawGetAll(factory, name, CREATIVE_STUDIO_ARTIFACTS_STORE) as Array<Record<string, unknown>>;
    expect(rows).toContainEqual({ key: [key, graph.digest], sessionKey: key, sessionIncarnation: await rawSessionIncarnation(factory, name, key), generation: 0, digest: graph.digest, canonical: canonicalCreativeStudioArtifactV1(graph.candidate), createdAt: 7 });
  });

  it('requires an exact stored brand and rejects critique, decision, and preview rows until the candidate exists', async () => {
    const checked = new CreativeStudioDatabase();
    const graph = await candidateGraph(0, 'quiet reference', true);
    await createSession(checked, key, graph.baseSession);
    await saveArtifact(checked, key, 0, graph.briefValue);
    await saveReferenceMetadata(checked, key, 0, graph.board);
    await saveArtifact(checked, key, 0, graph.directionValue);
    await moveToReview(checked, key, [graph.digest], graph.baseSession);
    const critique = { version: CREATIVE_STUDIO_V1, kind: 'design-critique', role: 'art-director', candidateDigest: graph.digest, disposition: 'support', rationale: 'Looks sound', evidence: ['Hierarchy'] } as const;
    const decision = decisionFor(graph, true, 'Select it');
    const previewValue = graph.artifact;
    expect(await saveArtifact(checked, key, 0, graph.candidate)).toMatchObject({ status: 'invalid' });
    expect(await saveArtifact(checked, key, 0, critique)).toMatchObject({ status: 'invalid' });
    expect(await saveArtifact(checked, key, 0, decision)).toMatchObject({ status: 'invalid' });
    expect(await savePreviewMetadata(checked, key, 0, previewValue, graph.evidence)).toMatchObject({ status: 'invalid' });
    expect(await saveArtifact(checked, key, 0, graph.brand!)).toMatchObject({ status: 'created' });
    expect(await saveArtifact(checked, key, 0, graph.candidate)).toMatchObject({ status: 'created' });
    expect(await saveArtifact(checked, key, 0, critique)).toMatchObject({ status: 'created' });
    expect(await savePreviewMetadata(checked, key, 0, previewValue, graph.evidence)).toMatchObject({ status: 'created' });
    expect(await saveArtifact(checked, key, 0, decision)).toMatchObject({ status: 'created' });
  });

  it('rejects candidate admission when raw reference role or dimensions drift under the retained board digest', async () => {
    const factory = new IDBFactory();
    const name = `studio-forged-reference-${Math.random()}`;
    const checked = new CreativeStudioDatabase({ indexedDb: factory, databaseName: name });
    const graph = await candidateGraph();
    await createSession(checked, key, graph.baseSession);
    await saveArtifact(checked, key, 0, graph.briefValue);
    await saveReferenceMetadata(checked, key, 0, graph.board);
    await saveArtifact(checked, key, 0, graph.directionValue);
    await moveToReview(checked, key, [graph.digest], graph.baseSession);
    const exact = (await rawGetAll(factory, name, CREATIVE_STUDIO_REFERENCES_STORE) as Array<Record<string, unknown>>)[0]!;
    const exactBoard = exact.board as { references: Array<Record<string, unknown>> };
    const reference = exactBoard.references[0]!;
    for (const forged of [{ ...reference, summary: 'coherently substituted summary' }, { ...reference, role: 'typography' }, { ...reference, width: 3 }, { ...reference, height: 3 }]) {
      await rawPut(factory, name, CREATIVE_STUDIO_REFERENCES_STORE, { ...exact, board: { ...exactBoard, references: [forged] } });
      expect(await saveArtifact(checked, key, 0, graph.candidate)).toMatchObject({ status: 'invalid' });
    }
    const forgedReference = { ...reference, width: 4 };
    const forgedBoard = { ...exactBoard, references: [forgedReference] };
    const coherentForgery = { ...exact, board: forgedBoard, canonical: canonicalCreativeStudioArtifactV1(forgedBoard) };
    await rawPut(factory, name, CREATIVE_STUDIO_REFERENCES_STORE, coherentForgery);
    expect(await saveArtifact(checked, key, 0, graph.candidate)).toMatchObject({ status: 'invalid' });
    await rawPut(factory, name, CREATIVE_STUDIO_REFERENCES_STORE, exact);
    expect(await saveArtifact(checked, key, 0, graph.candidate)).toMatchObject({ status: 'created' });
    await rawPut(factory, name, CREATIVE_STUDIO_REFERENCES_STORE, coherentForgery);
    const decision = decisionFor(graph, true, 'Must revalidate anchored references');
    expect(await saveArtifact(checked, key, 0, decision)).toMatchObject({ status: 'invalid' });
    expect(await savePreviewMetadata(checked, key, 0, graph.artifact, graph.evidence)).toMatchObject({ status: 'invalid' });
    await rawPut(factory, name, CREATIVE_STUDIO_REFERENCES_STORE, exact);
  });

  it('rejects every downstream write and selection when a raw dependency has a forged canonical digest', async () => {
    const factory = new IDBFactory();
    const name = `studio-forged-dependency-${Math.random()}`;
    const checked = new CreativeStudioDatabase({ indexedDb: factory, databaseName: name });
    const graph = await candidateGraph();
    expect(await createSession(checked, key, graph.baseSession)).toMatchObject({ status: 'created' });
    const currentIncarnation = await rawSessionIncarnation(factory, name, key);
    expect(await saveArtifact(checked, key, 0, graph.briefValue)).toMatchObject({ status: 'created' });
    expect(await saveReferenceMetadata(checked, key, 0, graph.board)).toMatchObject({ status: 'created' });
    expect(await saveArtifact(checked, key, 0, graph.directionValue)).toMatchObject({ status: 'created' });
    await moveToReview(checked, key, [graph.digest], graph.baseSession);

    const exactDirectionRow = { key: [key, graph.directionDigest], sessionKey: key, sessionIncarnation: currentIncarnation, generation: 0, digest: graph.directionDigest, canonical: canonicalCreativeStudioArtifactV1(graph.directionValue), createdAt: 1 };
    const forgedDirectionRow = { ...exactDirectionRow, canonical: canonicalCreativeStudioArtifactV1(direction('-raw-forgery')) };
    await rawPut(factory, name, CREATIVE_STUDIO_ARTIFACTS_STORE, forgedDirectionRow);
    await expect(loadArtifact(checked, key, 0, graph.directionDigest)).resolves.toMatchObject({ status: 'corrupt' });
    expect(await saveArtifact(checked, key, 0, graph.candidate)).toMatchObject({ status: 'invalid' });

    await rawPut(factory, name, CREATIVE_STUDIO_ARTIFACTS_STORE, exactDirectionRow);
    expect(await saveArtifact(checked, key, 0, graph.candidate)).toMatchObject({ status: 'created' });
    const accepted = decisionFor(graph, true, 'Accept exact graph');
    expect(await savePreviewMetadata(checked, key, 0, graph.artifact, graph.evidence)).toMatchObject({ status: 'created' });
    expect(await saveArtifact(checked, key, 0, accepted)).toMatchObject({ status: 'created' });

    await rawPut(factory, name, CREATIVE_STUDIO_ARTIFACTS_STORE, forgedDirectionRow);
    const critique = { version: CREATIVE_STUDIO_V1, kind: 'design-critique', role: 'production', candidateDigest: graph.digest, disposition: 'blocker', rationale: 'Must not persist through forged lineage', evidence: ['forged dependency'] } as const;
    const laterDecision = { ...accepted, rationale: 'A later decision must revalidate' };
    expect(await saveArtifact(checked, key, 0, critique)).toMatchObject({ status: 'invalid' });
    expect(await saveArtifact(checked, key, 0, laterDecision)).toMatchObject({ status: 'invalid' });
    expect(await savePreviewMetadata(checked, key, 0, { ...graph.artifact, previewDigest: digestKey(55) }, graph.evidence)).toMatchObject({ status: 'invalid' });
    expect(await saveSession(checked, key, 4, { ...graph.baseSession, phase: 'selected', candidateDigests: [graph.digest], selectedCandidateDigest: graph.digest })).toMatchObject({ status: 'invalid' });
  });

  it('recursively revalidates the complete candidate graph and decision before selection', async () => {
    const factory = new IDBFactory();
    const name = `studio-selected-recursive-lineage-${Math.random()}`;
    const checked = new CreativeStudioDatabase({ indexedDb: factory, databaseName: name });
    const graph = await candidateGraph(0, 'selection reference', true);
    expect(await createSession(checked, key, graph.baseSession)).toMatchObject({ status: 'created' });
    expect(await saveArtifact(checked, key, 0, graph.briefValue)).toMatchObject({ status: 'created' });
    expect(await saveArtifact(checked, key, 0, graph.brand!)).toMatchObject({ status: 'created' });
    expect(await saveReferenceMetadata(checked, key, 0, graph.board)).toMatchObject({ status: 'created' });
    expect(await saveArtifact(checked, key, 0, graph.directionValue)).toMatchObject({ status: 'created' });
    await moveToReview(checked, key, [graph.digest], graph.baseSession);
    expect(await saveArtifact(checked, key, 0, graph.candidate)).toMatchObject({ status: 'created' });
    expect(await savePreviewMetadata(checked, key, 0, graph.artifact, graph.evidence)).toMatchObject({ status: 'created' });
    const decision = decisionFor(graph, true, 'Accept complete graph');
    const decisionDigest = await digestCreativeStudioArtifactV1(decision);
    expect(await saveArtifact(checked, key, 0, decision)).toMatchObject({ status: 'created' });
    const selected = { ...graph.baseSession, phase: 'selected', candidateDigests: [graph.digest], selectedCandidateDigest: graph.digest } as const;

    const artifacts = await rawGetAll(factory, name, CREATIVE_STUDIO_ARTIFACTS_STORE) as Array<Record<string, unknown>>;
    const byDigest = (digest: string) => artifacts.find((value) => value.digest === digest)!;
    const forgedArtifacts = [
      { exact: byDigest(graph.briefDigest), canonical: canonicalCreativeStudioArtifactV1({ ...graph.briefValue, objective: 'Forged brief' }) },
      { exact: byDigest(graph.brandPolicyDigest!), canonical: canonicalCreativeStudioArtifactV1({ ...graph.brand!, summary: 'Forged brand' }) },
      { exact: byDigest(graph.directionDigest), canonical: canonicalCreativeStudioArtifactV1({ ...graph.directionValue, rationale: 'Forged direction' }) },
      { exact: byDigest(graph.digest), canonical: canonicalCreativeStudioArtifactV1({ ...graph.candidate, canvasWidth: graph.candidate.canvasWidth + 1 }) },
      { exact: byDigest(decisionDigest), canonical: canonicalCreativeStudioArtifactV1({ ...decision, rationale: 'Forged decision' }) },
    ];
    for (const { exact, canonical } of forgedArtifacts) {
      await rawPut(factory, name, CREATIVE_STUDIO_ARTIFACTS_STORE, { ...exact, canonical });
      expect(await saveSession(checked, key, 4, selected)).toMatchObject({ status: 'invalid' });
      await rawPut(factory, name, CREATIVE_STUDIO_ARTIFACTS_STORE, exact);
    }

    const referenceRows = await rawGetAll(factory, name, CREATIVE_STUDIO_REFERENCES_STORE) as Array<Record<string, unknown>>;
    const exactReference = referenceRows[0]!;
    await rawPut(factory, name, CREATIVE_STUDIO_REFERENCES_STORE, { ...exactReference, sessionIncarnation: 'f'.repeat(32) });
    expect(await saveSession(checked, key, 4, selected)).toMatchObject({ status: 'invalid' });
    await rawPut(factory, name, CREATIVE_STUDIO_REFERENCES_STORE, exactReference);

    const exactReferenceBoard = exactReference.board as { references: Array<Record<string, unknown>> };
    const exactReferenceMetadata = exactReferenceBoard.references[0]!;
    for (const forged of [{ ...exactReferenceMetadata, summary: 'substituted local summary' }, { ...exactReferenceMetadata, role: 'typography' }, { ...exactReferenceMetadata, width: 3 }, { ...exactReferenceMetadata, height: 3 }]) {
      const board = { ...exactReferenceBoard, references: [forged] };
      await rawPut(factory, name, CREATIVE_STUDIO_REFERENCES_STORE, { ...exactReference, board, canonical: canonicalCreativeStudioArtifactV1(board) });
      expect(await saveSession(checked, key, 4, selected)).toMatchObject({ status: 'invalid' });
    }
    await rawPut(factory, name, CREATIVE_STUDIO_REFERENCES_STORE, exactReference);

    const exactPreview = (await rawGetAll(factory, name, CREATIVE_STUDIO_PREVIEWS_STORE) as Array<Record<string, unknown>>)[0]!;
    const exactPreviewMetadata = exactPreview.metadata as Record<string, unknown>;
    for (const metadata of [{ ...exactPreviewMetadata, previewWidth: 3 }, { ...exactPreviewMetadata, previewHeight: 3 }, { ...exactPreviewMetadata, previewByteLength: 17 }]) {
      await rawPut(factory, name, CREATIVE_STUDIO_PREVIEWS_STORE, { ...exactPreview, metadata });
      expect(await saveSession(checked, key, 4, selected)).toMatchObject({ status: 'invalid' });
    }
    let coherentPreviewForgery: Record<string, unknown> = exactPreview;
    for (const change of [{ field: 'previewWidth', manifestField: 'width', value: 3 }, { field: 'previewHeight', manifestField: 'height', value: 3 }, { field: 'previewByteLength', manifestField: 'byteLength', value: 18 }] as const) {
      const metadata = { ...exactPreviewMetadata, [change.field]: change.value };
      const evidence = await rehashEvidence(graph.evidence, { images: graph.evidence.images.map((image, index) => index === 0 ? { ...image, [change.manifestField]: change.value } : image) });
      coherentPreviewForgery = { ...exactPreview, metadata, artifactCanonical: canonicalCreativeStudioArtifactV1(metadata), artifactDigest: await digestCreativeStudioArtifactV1(metadata), evidence };
      await rawPut(factory, name, CREATIVE_STUDIO_PREVIEWS_STORE, coherentPreviewForgery);
      expect(await saveArtifact(checked, key, 0, { ...decision, rationale: `Reject coherent ${change.field} substitution` })).toMatchObject({ status: 'invalid' });
      expect(await saveSession(checked, key, 4, selected)).toMatchObject({ status: 'invalid' });
    }
    await rawPut(factory, name, CREATIVE_STUDIO_PREVIEWS_STORE, exactPreview);
    expect(await saveSession(checked, key, 4, selected)).toMatchObject({ status: 'created' });
    const receipt = receiptFor(graph, decisionDigest);
    await rawPut(factory, name, CREATIVE_STUDIO_PREVIEWS_STORE, coherentPreviewForgery);
    expect(await saveArtifact(checked, key, 0, receipt)).toMatchObject({ status: 'invalid' });
    await rawPut(factory, name, CREATIVE_STUDIO_PREVIEWS_STORE, exactPreview);
    expect(await saveArtifact(checked, key, 0, receipt)).toMatchObject({ status: 'created' });
  });

  it('binds preview, decision, and selected receipt metadata to one session lineage and keeps publication unavailable', async () => {
    const checked = new CreativeStudioDatabase();
    const graph = await persistCandidateGraph(checked, key);
    const previewValue = graph.artifact;
    const decision = decisionFor(graph);
    const decisionDigest = await digestCreativeStudioArtifactV1(decision);
    const receipt = receiptFor(graph, decisionDigest);
    expect(await savePreviewMetadata(checked, key, 0, { ...previewValue, source: { ...previewValue.source, sourceRevision: 1 } }, graph.evidence)).toMatchObject({ status: 'invalid' });
    expect(await savePreviewMetadata(checked, key, 0, { ...previewValue, candidateDigest: digestKey(44) }, graph.evidence)).toMatchObject({ status: 'invalid' });
    expect(await saveSession(checked, key, 4, { ...graph.baseSession, phase: 'selected', candidateDigests: [graph.digest], selectedCandidateDigest: graph.digest })).toMatchObject({ status: 'invalid' });
    expect(await savePreviewMetadata(checked, key, 0, previewValue, graph.evidence)).toMatchObject({ status: 'created' });
    expect(await saveArtifact(checked, key, 0, { ...decision, candidateDigest: digestKey(44) })).toMatchObject({ status: 'invalid' });
    expect(await saveArtifact(checked, key, 0, { ...decision, materializationDigest: digestKey(48) })).toMatchObject({ status: 'invalid' });
    expect(await saveArtifact(checked, key, 0, { ...decision, previewDigest: digestKey(49) })).toMatchObject({ status: 'invalid' });
    expect(await saveArtifact(checked, key, 0, { ...decision, evidenceDigest: digestKey(50) })).toMatchObject({ status: 'invalid' });
    expect(await saveArtifact(checked, key, 0, { ...decision, accepted: false, evidenceDigest: digestKey(51), rationale: 'Rejected but still exact' })).toMatchObject({ status: 'invalid' });
    expect(await saveSession(checked, key, 4, { ...graph.baseSession, phase: 'selected', candidateDigests: [graph.digest], selectedCandidateDigest: graph.digest })).toMatchObject({ status: 'invalid' });
    expect(await saveArtifact(checked, key, 0, { ...decision, accepted: false, rationale: 'Not yet' })).toMatchObject({ status: 'created' });
    expect(await saveSession(checked, key, 4, { ...graph.baseSession, phase: 'selected', candidateDigests: [graph.digest], selectedCandidateDigest: graph.digest })).toMatchObject({ status: 'invalid' });
    expect(await saveArtifact(checked, key, 0, decision)).toMatchObject({ status: 'created' });
    expect(await saveArtifact(checked, key, 0, receipt)).toMatchObject({ status: 'invalid' });
    expect(await saveSession(checked, key, 4, { ...graph.baseSession, phase: 'selected', candidateDigests: [graph.digest], selectedCandidateDigest: graph.digest })).toMatchObject({ status: 'created' });
    expect(await saveArtifact(checked, key, 0, { ...receipt, briefDigest: digestKey(45) })).toMatchObject({ status: 'invalid' });
    expect(await saveArtifact(checked, key, 0, { ...receipt, source: { ...receipt.source, sourceRevision: 1 } })).toMatchObject({ status: 'invalid' });
    expect(await saveArtifact(checked, key, 0, { ...receipt, generation: 1 })).toMatchObject({ status: 'invalid' });
    expect(await saveArtifact(checked, key, 0, { ...receipt, materializationDigest: digestKey(52) })).toMatchObject({ status: 'invalid' });
    expect(await saveArtifact(checked, key, 0, { ...receipt, previewDigest: digestKey(46) })).toMatchObject({ status: 'invalid' });
    expect(await saveArtifact(checked, key, 0, { ...receipt, evidenceDigest: digestKey(53) })).toMatchObject({ status: 'invalid' });
    expect(await saveArtifact(checked, key, 0, { ...receipt, decisionDigest: digestKey(47) })).toMatchObject({ status: 'invalid' });
    expect(await saveArtifact(checked, key, 0, { ...receipt, outcome: 'published' })).toMatchObject({ status: 'invalid' });
    expect(await saveArtifact(checked, key, 0, receipt)).toMatchObject({ status: 'created' });
    expect(await saveSession(checked, key, 5, { ...graph.baseSession, phase: 'published', candidateDigests: [graph.digest], selectedCandidateDigest: graph.digest, publishedReceiptDigest: await digestCreativeStudioArtifactV1(receipt) })).toMatchObject({ status: 'invalid' });
  });

  it.each(['persistent', 'ephemeral'] as const)('rejects true %s A→B→A parent and child ABA with the same key, generation, and visible id', async (mode) => {
    const factory = new IDBFactory();
    const name = `studio-aba-${mode}-${Math.random()}`;
    const checked = mode === 'persistent' ? new CreativeStudioDatabase({ indexedDb: factory, databaseName: name }) : new CreativeStudioDatabase();
    const first = await persistCandidateGraph(checked, key, 1);
    const firstCapability = await capability(checked, key);
    expect(Object.keys(firstCapability)).toEqual(['sessionKey']);
    expect(firstCapability.sessionKey).toBe(key);
    expect(await savePreviewMetadata(checked, key, 1, first.artifact, first.evidence)).toMatchObject({ status: 'created' });
    expect(await deleteSession(checked, key)).toMatchObject({ status: 'deleted' });

    const second = await candidateGraph(2);
    expect(await createSession(checked, key, second.baseSession)).toMatchObject({ status: 'created' });
    expect(await deleteSession(checked, key)).toMatchObject({ status: 'deleted' });

    const third = await candidateGraph(1);
    const created = await createSession(checked, key, third.baseSession);
    expect(created).toEqual({ status: 'created', persistence: mode });
    expect(await checked.listSessions()).toMatchObject({ sessions: [{ sessionKey: key }] });
    expect(Object.keys((await checked.listSessions()).sessions[0]!).sort()).toEqual(['createdAt', 'session', 'sessionKey', 'updatedAt', 'version']);
    expect(await checked.saveSession(firstCapability, 1, { ...third.baseSession, phase: 'directions' })).toMatchObject({ status: 'invalid' });
    expect(await checked.deleteSession(firstCapability)).toMatchObject({ status: 'invalid' });
    expect(await checked.listSessions()).toMatchObject({ sessions: [{ sessionKey: key, version: 1 }] });
    expect(await checked.saveArtifact(Object.freeze({ sessionKey: key }), 1, third.briefValue)).toMatchObject({ status: 'invalid' });
    expect(await checked.saveArtifact(firstCapability, 1, third.briefValue)).toMatchObject({ status: 'invalid' });
    expect(await checked.saveReferenceMetadata(firstCapability, 1, third.board)).toMatchObject({ status: 'invalid' });
    expect(await saveArtifact(checked, key, 1, third.briefValue)).toMatchObject({ status: 'created' });
    expect(await saveReferenceMetadata(checked, key, 1, third.board)).toMatchObject({ status: 'created' });
    expect(await saveArtifact(checked, key, 1, third.directionValue)).toMatchObject({ status: 'created' });
    await moveToReview(checked, key, [third.digest], third.baseSession);
    expect(await saveArtifact(checked, key, 1, third.candidate)).toMatchObject({ status: 'created' });
    expect(await checked.savePreviewMetadata(firstCapability, 1, third.artifact, third.evidence)).toMatchObject({ status: 'invalid' });
    expect(await savePreviewMetadata(checked, key, 1, third.artifact, third.evidence)).toMatchObject({ status: 'created' });

    if (mode === 'persistent') {
      const thirdIncarnation = await rawSessionIncarnation(factory, name, key);
      for (const store of [CREATIVE_STUDIO_ARTIFACTS_STORE, CREATIVE_STUDIO_REFERENCES_STORE, CREATIVE_STUDIO_PREVIEWS_STORE]) {
        const rows = await rawGetAll(factory, name, store) as Array<Record<string, unknown>>;
        expect(rows.length).toBeGreaterThan(0);
        expect(rows.every((value) => value.generation === 1 && value.sessionIncarnation === thirdIncarnation)).toBe(true);
      }
    }
  });

  it('uses digest CAS versions, immutable artifact bytes, and atomic deletion', async () => {
    expect(await createSession(db, key, session())).toMatchObject({ status: 'created', persistence: 'persistent' });
    expect(await saveSession(db, key, 1, { ...session(), phase: 'directions' })).toMatchObject({ status: 'created' });
    expect(await saveSession(db, key, 1, session())).toMatchObject({ status: 'conflict' });
    expect(await saveArtifact(db, key, 0, brief())).toMatchObject({ status: 'invalid' });
    expect(await deleteSession(db, key)).toMatchObject({ status: 'deleted' });
    expect(await db.listSessions()).toMatchObject({ status: 'listed', sessions: [] });
  });

  it('refuses backward phases and immutable source or brief drift despite matching CAS', async () => {
    await createSession(db, key, session());
    expect(await saveSession(db, key, 1, { ...session(), phase: 'directions', generation: 1 })).toMatchObject({ status: 'invalid' });
    expect(await saveSession(db, key, 1, { ...session(), phase: 'directions' })).toMatchObject({ status: 'created' });
    expect(await saveSession(db, key, 2, session())).toMatchObject({ status: 'invalid' });
    expect(await saveSession(db, key, 2, { ...session(), phase: 'rendering', source: { sourceDigest: 'c'.repeat(64), sourceRevision: 0 } })).toMatchObject({ status: 'invalid' });
  });

  it('stores reference metadata only and rejects invalid dimensions', async () => {
    await createSession(db, key, session());
    expect(await saveReferenceMetadata(db, key, 0, referenceBoard('x'))).toMatchObject({ status: 'created' });
    expect(await saveReferenceMetadata(db, key, 0, { ...referenceBoard('x'), references: [{ ...referenceBoard('x').references[0], width: 2_049 }] })).toMatchObject({ status: 'invalid' });
  });

  it('persists safe local-only reference and evidence metadata, never image-shaped payloads or preview bytes', async () => {
    const factory = new IDBFactory();
    const name = `studio-metadata-only-${Math.random()}`;
    const checked = new CreativeStudioDatabase({ indexedDb: factory, databaseName: name, now: () => 10 });
    const graph = await persistCandidateGraph(checked, key, 0, 'local-only private planning note');
    const legitimateProse = { ...direction('-metadata'), rationale: 'Document the terms data:, base64, and blob: without treating prose as pixels' };
    expect(await saveArtifact(checked, key, 0, legitimateProse)).toMatchObject({ status: 'created' });
    expect(await saveArtifact(checked, key, 0, {
      version: CREATIVE_STUDIO_V1,
      kind: 'brand-policy',
      summary: 'The documentation may literally say data: and base64',
      allowedColors: ['#000000'],
      allowedFontFamilies: ['Inter'],
      rules: ['Quiet'],
    })).toMatchObject({ status: 'created' });
    expect(await saveArtifact(checked, key, 0, {
      ...largeCandidate(700),
      elements: [{ role: 'image', x: 0, y: 0, width: 2, height: 2, values: [{ name: 'source', value: '<svg><image href="data:image/png;base64,AAAA"/></svg>' }] }],
    })).toMatchObject({ status: 'invalid' });
    expect(await saveArtifact(checked, key, 0, referenceBoard('data:image/png;base64,AAAA'))).toMatchObject({ status: 'invalid' });
    expect(await saveReferenceMetadata(checked, key, 0, referenceBoard('data:image/png;base64,AAAA'))).toMatchObject({ status: 'invalid' });
    expect(await saveArtifact(checked, key, 0, preview())).toMatchObject({ status: 'invalid' });
    expect(await saveArtifact(checked, key, 0, session())).toMatchObject({ status: 'invalid' });
    expect(await saveReferenceMetadata(checked, key, 0, graph.board)).toMatchObject({ status: 'existing' });
    const previewValue = graph.artifact;
    expect(await savePreviewMetadata(checked, key, 0, previewValue, graph.evidence)).toMatchObject({ status: 'created' });

    const artifacts = await rawGetAll(factory, name, CREATIVE_STUDIO_ARTIFACTS_STORE) as Array<Record<string, unknown>>;
    const references = await rawGetAll(factory, name, CREATIVE_STUDIO_REFERENCES_STORE) as Array<Record<string, unknown>>;
    const previews = await rawGetAll(factory, name, CREATIVE_STUDIO_PREVIEWS_STORE) as Array<Record<string, unknown>>;
    expect(artifacts).toHaveLength(5);
    const canonicals = artifacts.map((item) => item.canonical);
    expect(canonicals).toContain(canonicalCreativeStudioArtifactV1(legitimateProse));
    expect(canonicals.some((canonical) => typeof canonical === 'string' && canonical.includes('<svg'))).toBe(false);
    expect(references).toHaveLength(1);
    expect(references[0]).toMatchObject({ key: [key, graph.referenceBoardDigest], sessionKey: key, sessionIncarnation: await rawSessionIncarnation(factory, name, key), generation: 0, digest: graph.referenceBoardDigest, board: graph.board, createdAt: 10 });
    expect(references[0]!.canonical).toBe(canonicalCreativeStudioArtifactV1(graph.board));
    expect(previews).toHaveLength(1);
    expect(Object.keys(previews[0]!).sort()).toEqual(['artifactCanonical', 'artifactDigest', 'createdAt', 'digest', 'evidence', 'generation', 'key', 'metadata', 'sessionIncarnation', 'sessionKey']);
    expect(previews[0]!.metadata).toEqual(previewValue);
    expect(previews[0]!.evidence).toEqual(graph.evidence);
    expect(JSON.stringify([...artifacts, ...references, ...previews])).not.toMatch(/data:image|<svg/iu);
    expect(JSON.stringify(references)).toContain('local-only private planning note');
    expect(JSON.stringify(artifacts)).toContain('data:');
    expect(JSON.stringify(artifacts)).toContain('base64');
    expect([...artifacts, ...references, ...previews].some((value) => value instanceof Blob)).toBe(false);
  });

  it('keeps ephemeral reference and preview duplicate semantics identical to durable storage', async () => {
    const checked = new CreativeStudioDatabase();
    const graph = await persistCandidateGraph(checked, key);
    expect(await saveReferenceMetadata(checked, key, 0, graph.board)).toMatchObject({ status: 'existing' });
    const previewValue = graph.artifact;
    expect(await savePreviewMetadata(checked, key, 0, previewValue, graph.evidence)).toMatchObject({ status: 'created' });
    expect(await savePreviewMetadata(checked, key, 0, previewValue, graph.evidence)).toMatchObject({ status: 'existing' });
    expect(await savePreviewMetadata(checked, key, 0, { ...previewValue, previewByteLength: 17 }, graph.evidence)).toMatchObject({ status: 'invalid' });
  });

  it('passes explicit max-plus-one limits to every aggregate getAll materialization', async () => {
    const sessionSeam = boundedWriteSeam('sessions');
    const sessionDb = new CreativeStudioDatabase({ idbEnvelope: sessionSeam.envelope, idbRequestResult: sessionSeam.requestResult });
    expect(await createSession(sessionDb, key, session())).toMatchObject({ status: 'invalid' });
    expect(sessionSeam.getAllLimits).toEqual([CREATIVE_STUDIO_STORAGE_POLICY.maxSessions + 1]);

    const artifactSeam = boundedWriteSeam('artifacts');
    const artifactDb = new CreativeStudioDatabase({ idbEnvelope: artifactSeam.envelope, idbRequestResult: artifactSeam.requestResult });
    const artifactCapability = await capability(artifactDb, key);
    expect(await artifactDb.saveArtifact(artifactCapability, 0, direction('-bounded'))).toMatchObject({ status: 'created' });
    expect(artifactSeam.getAllLimits).toEqual([
      CREATIVE_STUDIO_STORAGE_POLICY.maxArtifactsPerSession + 1,
      CREATIVE_STUDIO_STORAGE_POLICY.maxReferencesPerSession + 1,
      CREATIVE_STUDIO_STORAGE_POLICY.maxPreviewsPerSession + 1,
      CREATIVE_STUDIO_STORAGE_POLICY.maxArtifactsPerSession + 1,
      CREATIVE_STUDIO_STORAGE_POLICY.maxReferencesPerSession + 1,
      CREATIVE_STUDIO_STORAGE_POLICY.maxPreviewsPerSession + 1,
      CREATIVE_STUDIO_STORAGE_POLICY.maxArtifacts + 1,
    ]);
  });

  it('reports synchronous open failures without silently replaying into ephemeral memory', async () => {
    const persistent = new CreativeStudioDatabase({ openDatabase: () => { throw new Error('offline'); } });
    expect(await createSession(persistent, key, session())).toEqual({ status: 'unavailable', persistence: 'persistent' });
    expect(await persistent.listSessions()).toMatchObject({ status: 'unavailable', sessions: [] });
  });

  it('surfaces a later open failure separately from a genuinely empty durable read', async () => {
    const factory = new IDBFactory();
    const name = `studio-later-open-${Math.random()}`;
    let opens = 0;
    const checked = new CreativeStudioDatabase({
      databaseName: name,
      openDatabase: (databaseName, version) => {
        opens += 1;
        if (opens === 2) throw new Error('later open failed');
        return factory.open(databaseName, version);
      },
    });
    expect(await createSession(checked, key, session())).toMatchObject({ status: 'created' });
    expect(await checked.listSessions()).toMatchObject({ status: 'unavailable', sessions: [] });
    await expect(new CreativeStudioDatabase({ indexedDb: factory, databaseName: name }).listSessions()).resolves.toMatchObject({ status: 'listed', sessions: [{ sessionKey: key }] });
  });

  it.each([1, 3])('aborts the transaction on request failure at request %i', async (failAt) => {
    const factory = new IDBFactory();
    const name = `studio-request-failure-${failAt}-${Math.random()}`;
    const checked = new CreativeStudioDatabase({ indexedDb: factory, databaseName: name, idbRequestResult: failRequestAt(failAt) });
    expect(await createSession(checked, key, session())).toEqual({ status: 'unavailable', persistence: 'persistent' });
    await expect(new CreativeStudioDatabase({ indexedDb: factory, databaseName: name }).listSessions()).resolves.toMatchObject({ status: 'listed', sessions: [] });
  });

  it('maps a quota request failure and leaves no partial session row', async () => {
    const factory = new IDBFactory();
    const name = `studio-quota-${Math.random()}`;
    const checked = new CreativeStudioDatabase({
      indexedDb: factory,
      databaseName: name,
      idbRequestResult: failRequestAt(2, new DOMException('full', 'QuotaExceededError')),
    });
    expect(await createSession(checked, key, session())).toEqual({ status: 'quota-exceeded', persistence: 'persistent' });
    await expect(new CreativeStudioDatabase({ indexedDb: factory, databaseName: name }).listSessions()).resolves.toMatchObject({ status: 'listed', sessions: [] });
  });

  it('rejects corrupt, legacy, and hostile-descriptor session rows without invoking getters', async () => {
    let getterCalls = 0;
    const hostile: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    Object.defineProperties(hostile, {
      kind: { enumerable: true, get: () => { getterCalls += 1; throw new Error('getter'); } },
      sessionKey: { enumerable: true, value: digestKey(8) },
      version: { enumerable: true, value: 1 },
      session: { enumerable: true, value: session() },
      createdAt: { enumerable: true, value: 1 },
      updatedAt: { enumerable: true, value: 1 },
    });
    const valid = { kind: 'creative-studio-session-row-v2', sessionKey: key, incarnation: testIncarnation, version: 1, session: session(), createdAt: 1, updatedAt: 1 };
    const corrupt = { ...valid, sessionKey: digestKey(9), version: 0 };
    const legacy = { ...valid, sessionKey: digestKey(10), legacyBlob: new Blob(['forbidden']) };
    const published = { ...valid, sessionKey: digestKey(11), session: { ...session(), phase: 'published', candidateDigests: [candidateDigest], selectedCandidateDigest: candidateDigest, publishedReceiptDigest: digestKey(12) } };
    const seam = listingSeam([valid, corrupt, legacy, hostile, published]);
    const checked = new CreativeStudioDatabase({ idbEnvelope: seam.envelope, idbRequestResult: seam.requestResult });
    await expect(checked.listSessions()).resolves.toMatchObject({ status: 'listed', sessions: [{ sessionKey: key }], corruptCount: 4 });
    expect(getterCalls).toBe(0);
  });

  it('quarantines raw-IDB published receipts and published sessions in Phase 1 reads', async () => {
    const factory = new IDBFactory();
    const name = `studio-published-quarantine-${Math.random()}`;
    const checked = new CreativeStudioDatabase({ indexedDb: factory, databaseName: name });
    await createSession(checked, key, session());
    const currentIncarnation = await rawSessionIncarnation(factory, name, key);
    const receipt = { version: CREATIVE_STUDIO_V1, kind: 'studio-receipt', briefDigest: d, source: session().source, generation: 0, candidateDigest, materializationDigest, previewDigest, evidenceDigest: digestKey(49), decisionDigest: digestKey(50), materializerVersion: CREATIVE_STUDIO_CANVAS_MATERIALIZER_V1, mappingVersion: CREATIVE_STUDIO_MATERIALIZATION_MAPPING_V1, publicationKind: 'new-unsaved-editable-tab', revision: 1, outcome: 'published' } as const;
    const receiptDigest = await digestCreativeStudioArtifactV1(receipt);
    await rawPut(factory, name, CREATIVE_STUDIO_ARTIFACTS_STORE, { key: [key, receiptDigest], sessionKey: key, sessionIncarnation: currentIncarnation, generation: 0, digest: receiptDigest, canonical: canonicalCreativeStudioArtifactV1(receipt), createdAt: 1 });
    await expect(loadArtifact(checked, key, 0, receiptDigest)).resolves.toEqual({ status: 'corrupt', artifact: null, persistence: 'persistent' });
    await rawPut(factory, name, CREATIVE_STUDIO_SESSIONS_STORE, { kind: 'creative-studio-session-row-v2', sessionKey: key, incarnation: currentIncarnation, version: 2, session: { ...session(), phase: 'published', candidateDigests: [candidateDigest], selectedCandidateDigest: candidateDigest, publishedReceiptDigest: receiptDigest }, createdAt: 1, updatedAt: 2 });
    await expect(checked.listSessions()).resolves.toMatchObject({ status: 'listed', sessions: [], corruptCount: 1 });
  });

  it('fails closed on hostile existing metadata rows without invoking accessors', async () => {
    const factory = new IDBFactory();
    const name = `studio-hostile-existing-${Math.random()}`;
    await new CreativeStudioDatabase({ indexedDb: factory, databaseName: name }).createSession(key, session());
    let getterCalls = 0;
    const hostile = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(hostile, 'role', { enumerable: true, get: () => { getterCalls += 1; throw new Error('getter'); } });
    const checked = new CreativeStudioDatabase({ indexedDb: factory, databaseName: name, idbRequestResult: overrideRequestAt(3, hostile) });
    expect(await saveReferenceMetadata(checked, key, 0, referenceBoard('x'))).toMatchObject({ status: 'conflict' });
    expect(getterCalls).toBe(0);
  });

  it('pins active sessions at the LRU cap and evicts only a terminal session with its related rows', async () => {
    const factory = new IDBFactory();
    const name = `studio-lru-${Math.random()}`;
    let time = 0;
    const checked = new CreativeStudioDatabase({ indexedDb: factory, databaseName: name, now: () => { time += 1; return time; } });
    const keys = Array.from({ length: CREATIVE_STUDIO_STORAGE_POLICY.maxSessions }, (_, index) => digestKey(index + 1));
    for (const sessionKey of keys) expect(await createSession(checked, sessionKey, session())).toMatchObject({ status: 'created' });
    const extra = digestKey(100);
    expect(await createSession(checked, extra, session())).toMatchObject({ status: 'invalid' });
    expect(await saveReferenceMetadata(checked, keys[0]!, 0, referenceBoard('x'))).toMatchObject({ status: 'created' });
    const unrelatedSessionKey = keys[1]!;
    const evictedRows = Array.from({ length: 65 }, (_, index) => ({ key: [keys[0]!, digestKey(2_000 + index)], sessionKey: keys[0]! }));
    const unrelatedRow = { key: [unrelatedSessionKey, digestKey(3_000)], sessionKey: unrelatedSessionKey };
    await rawPutAll(factory, name, CREATIVE_STUDIO_ARTIFACTS_STORE, [...evictedRows, unrelatedRow]);
    expect(await saveSession(checked, keys[0]!, 1, { ...session(), phase: 'failed' })).toMatchObject({ status: 'created' });
    expect(await createSession(checked, extra, session())).toMatchObject({ status: 'created' });
    const listed = await checked.listSessions();
    expect(listed.sessions).toHaveLength(CREATIVE_STUDIO_STORAGE_POLICY.maxSessions);
    expect(listed.sessions.some((item) => item.sessionKey === keys[0])).toBe(false);
    expect(listed.sessions.some((item) => item.sessionKey === extra)).toBe(true);
    expect(await rawGetAll(factory, name, CREATIVE_STUDIO_REFERENCES_STORE)).toEqual([]);
    expect(await rawGetAll(factory, name, CREATIVE_STUDIO_ARTIFACTS_STORE)).toEqual([unrelatedRow]);
  });

  it('enforces aggregate count caps for artifacts, references, and previews', async () => {
    const factory = new IDBFactory();
    const name = `studio-aggregate-counts-${Math.random()}`;
    const baseline = new CreativeStudioDatabase({ indexedDb: factory, databaseName: name });
    const graph = await persistCandidateGraph(baseline, key);

    const cappedArtifact = new CreativeStudioDatabase({ indexedDb: factory, databaseName: name, idbRequestResult: overrideRequestAt(12, CREATIVE_STUDIO_STORAGE_POLICY.maxArtifacts) });
    expect(await saveArtifact(cappedArtifact, key, 0, direction())).toMatchObject({ status: 'quota-exceeded' });

    const largeCanonical = canonicalCreativeStudioArtifactV1(largeBrief(900));
    const largeBytes = new TextEncoder().encode(largeCanonical).byteLength;
    const largeDigest = await digestCreativeStudioArtifactV1(largeBrief(900));
    const storedRows = Array.from({ length: Math.ceil(CREATIVE_STUDIO_STORAGE_POLICY.maxArtifactCanonicalBytesTotal / largeBytes) }, (_, index) => {
      const sessionKey = digestKey(1_000 + index);
      return { key: [sessionKey, largeDigest], sessionKey, sessionIncarnation: testIncarnation, generation: 0, digest: largeDigest, canonical: largeCanonical, createdAt: index };
    });
    const cappedArtifactBytes = new CreativeStudioDatabase({ indexedDb: factory, databaseName: name, idbRequestResult: overrideRequestAt(11, storedRows) });
    expect(await saveArtifact(cappedArtifactBytes, key, 0, direction('-bytes'))).toMatchObject({ status: 'quota-exceeded' });

    const cappedReference = new CreativeStudioDatabase({ indexedDb: factory, databaseName: name, idbRequestResult: overrideRequestAt(5, CREATIVE_STUDIO_STORAGE_POLICY.maxReferences) });
    expect(await saveReferenceMetadata(cappedReference, key, 0, referenceBoard('cap'))).toMatchObject({ status: 'quota-exceeded' });

    const cappedPreview = new CreativeStudioDatabase({ indexedDb: factory, databaseName: name, idbRequestResult: overrideRequestAt(11, CREATIVE_STUDIO_STORAGE_POLICY.maxPreviews) });
    expect(await savePreviewMetadata(cappedPreview, key, 0, graph.artifact, graph.evidence)).toMatchObject({ status: 'quota-exceeded' });
  });

  it('enforces the per-session artifact cap in ephemeral storage', async () => {
    const checked = new CreativeStudioDatabase();
    expect(await createSession(checked, key, session())).toMatchObject({ status: 'created', persistence: 'ephemeral' });
    for (let index = 0; index < CREATIVE_STUDIO_STORAGE_POLICY.maxArtifactsPerSession; index += 1) {
      expect(await saveArtifact(checked, key, 0, largeDirection(index))).toMatchObject({ status: 'created' });
    }
    expect(await saveArtifact(checked, key, 0, largeDirection(CREATIVE_STUDIO_STORAGE_POLICY.maxArtifactsPerSession))).toMatchObject({ status: 'quota-exceeded' });
  });

  it('uses transaction CAS across two local instances', async () => {
    const factory = new IDBFactory();
    const name = `studio-cas-${Math.random()}`;
    const first = new CreativeStudioDatabase({ indexedDb: factory, databaseName: name });
    const second = new CreativeStudioDatabase({ indexedDb: factory, databaseName: name });
    await createSession(first, key, session());
    const firstCapability = await capability(first, key); const secondCapability = await capability(second, key);
    const [left, right] = await Promise.all([
      first.saveSession(firstCapability, 1, { ...session(), phase: 'directions' }),
      second.saveSession(secondCapability, 1, { ...session(), phase: 'directions' }),
    ]);
    expect([left.status, right.status].sort()).toEqual(['conflict', 'created']);
  });

  it('cursor-cleans 65 corrupt child rows during an authorized delete while preserving unrelated rows exactly', async () => {
    const factory = new IDBFactory();
    const name = `studio-orphans-${Math.random()}`;
    const checked = new CreativeStudioDatabase({ indexedDb: factory, databaseName: name });
    await checked.listSessions();
    const missing = digestKey(300);
    const other = digestKey(301);
    await createSession(checked, missing, session());
    for (const store of [CREATIVE_STUDIO_ARTIFACTS_STORE, CREATIVE_STUDIO_REFERENCES_STORE, CREATIVE_STUDIO_PREVIEWS_STORE]) {
      const orphans = Array.from({ length: 65 }, (_, index) => ({ key: [missing, digestKey(4_000 + index)], sessionKey: missing }));
      await rawPutAll(factory, name, store, [...orphans, { key: [other, candidateDigest], sessionKey: other }]);
    }
    expect(await deleteSession(checked, missing)).toEqual({ status: 'deleted', persistence: 'persistent' });
    for (const store of [CREATIVE_STUDIO_ARTIFACTS_STORE, CREATIVE_STUDIO_REFERENCES_STORE, CREATIVE_STUDIO_PREVIEWS_STORE]) {
      expect(await rawGetAll(factory, name, store)).toEqual([{ key: [other, candidateDigest], sessionKey: other }]);
    }
  });

  it('reports delete failure as unavailable until readback resolves the state, with transaction rollback', async () => {
    const factory = new IDBFactory();
    const name = `studio-delete-failure-${Math.random()}`;
    const baseline = new CreativeStudioDatabase({ indexedDb: factory, databaseName: name });
    await createSession(baseline, key, session());
    await saveReferenceMetadata(baseline, key, 0, referenceBoard('x'));
    const failing = new CreativeStudioDatabase({ indexedDb: factory, databaseName: name, idbRequestResult: failRequestAt(2) });
    const failingCapability = await capability(failing, key);
    expect(await failing.deleteSession(failingCapability)).toEqual({ status: 'unavailable', persistence: 'persistent' });

    const reopened = new CreativeStudioDatabase({ indexedDb: factory, databaseName: name });
    await expect(reopened.listSessions()).resolves.toMatchObject({ status: 'listed', sessions: [{ sessionKey: key }] });
    expect(await rawGetAll(factory, name, CREATIVE_STUDIO_REFERENCES_STORE)).toHaveLength(1);
    expect(await deleteSession(reopened, key)).toEqual({ status: 'deleted', persistence: 'persistent' });
    await expect(new CreativeStudioDatabase({ indexedDb: factory, databaseName: name }).listSessions()).resolves.toMatchObject({ status: 'listed', sessions: [] });
  });

  it('reopens durable rows and exposes the latest committed CAS version', async () => {
    const factory = new IDBFactory();
    const name = `studio-reopen-${Math.random()}`;
    const first = new CreativeStudioDatabase({ indexedDb: factory, databaseName: name });
    expect(await createSession(first, key, session())).toMatchObject({ status: 'created' });
    const savedArtifact = direction('-durable');
    const savedDigest = await digestCreativeStudioArtifactV1(savedArtifact);
    expect(await saveArtifact(first, key, 0, savedArtifact)).toMatchObject({ status: 'created' });
    const second = new CreativeStudioDatabase({ indexedDb: factory, databaseName: name });
    await expect(second.listSessions()).resolves.toMatchObject({ status: 'listed', sessions: [{ sessionKey: key, version: 1, session: { phase: 'briefing' } }] });
    await expect(loadArtifact(second, key, 0, savedDigest)).resolves.toEqual({ status: 'loaded', artifact: savedArtifact, persistence: 'persistent' });
    expect(await saveSession(second, key, 1, { ...session(), phase: 'directions' })).toMatchObject({ status: 'created' });
    await expect(first.listSessions()).resolves.toMatchObject({ status: 'listed', sessions: [{ sessionKey: key, version: 2, session: { phase: 'directions' } }] });
    await rawPut(factory, name, CREATIVE_STUDIO_ARTIFACTS_STORE, { key: [key, savedDigest], sessionKey: key, sessionIncarnation: await rawSessionIncarnation(factory, name, key), generation: 0, digest: savedDigest, canonical: canonicalCreativeStudioArtifactV1(direction('-tampered')), createdAt: 1 });
    await expect(loadArtifact(second, key, 0, savedDigest)).resolves.toEqual({ status: 'corrupt', artifact: null, persistence: 'persistent' });
  });
});
