/**
 * The only reader and writer of the seven project record stores (ADR 0294). Every method is one call
 * to `port.transactProjectRecord`; a refusal throws inside the transaction so it aborts and writes nothing, which is
 * what keeps a remembered choice and its event together. There is no delete, clear or prune here by design.
 */
import { idbRequestResult } from '@/lib/automation/core/index';
import type { AutomationProjectRecordStoreName } from '@/lib/automation/project/jobs/database';
import { assertDurableAutomationMetadataSafe, utf8AutomationBytes } from '@/lib/automation/project/jobs/types';
import type { ProjectKeyV1 } from './recordPrimitives';
import { MAX_PROJECT_RECORD_EVENTS, MAX_RECORD_EVENT_BYTES, decodeRecordEvent, type NewRecordEvent, type RecordEventType, type RecordEventV1 } from './recordEvents';
import {
  MAX_ACTIVE_REMEMBERED_FIXES, MAX_REMEMBERED_FIX_ROWS, actionDigestOf, confirmsEachRun, decodeRememberedFix, isLegalRememberedFixMove,
  rememberedFixRefusal, type RememberedFixActionV1, type RememberedFixOrigin, type RememberedFixScopeV1, type RememberedFixV1,
} from './rememberedFix';
import { decodeResultEvidence, type ResultEvidenceV1 } from './resultEvidence';
import {
  decodePhotoFeatures, decodePhotoLatest, decodeRecordMetaInstall, decodeRunBinding,
  type PhotoFeaturesV1, type PhotoLatestV1, type RecordMetaInstallV1, type RunBindingV1,
} from './recordStores';

/** The one method `AutomationJobsDatabase` gains. The shared `automationJobsDatabase` satisfies it. */
export interface ProjectRecordDbPort {
  transactProjectRecord<T>(stores: readonly AutomationProjectRecordStoreName[], mode: IDBTransactionMode, work: (tx: IDBTransaction) => Promise<T>): Promise<T>;
}

export interface ProjectRecordDbOptions {
  readonly now: () => number;
  /** Defaults to `globalThis.IDBKeyRange`. Tests pass the one exported by `fake-indexeddb`. */
  readonly keyRange?: Pick<typeof IDBKeyRange, 'bound' | 'only'>;
  /** Defaults to `crypto.getRandomValues`. Tests pass fixed bytes. */
  readonly randomBytes?: (length: number) => Uint8Array;
}

export type RecordWriteRefusal =
  | 'record-full' | 'fixes-full' | 'unreadable-row' | 'already-written' | 'not-found'
  | 'illegal-row' | 'illegal-move' | 'illegal-fix' | 'unsafe-row' | 'row-too-large';
export type RecordWrite<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly refusal: RecordWriteRefusal };
/** `truncated` is true when a read stopped at its limit with rows left unread. */
export interface RecordRead<T> { readonly rows: readonly T[]; readonly unreadable: number; readonly truncated: boolean }

type ReadOptions = { readonly afterSeq?: number; readonly limit?: number };

export interface ProjectRecordDb {
  readOrCreateInstallId(): Promise<RecordWrite<string>>;

  appendEvent(event: NewRecordEvent): Promise<RecordWrite<RecordEventV1>>;
  appendEvents(events: readonly NewRecordEvent[]): Promise<RecordWrite<readonly RecordEventV1[]>>;
  readEvents(project: ProjectKeyV1, options?: ReadOptions): Promise<RecordRead<RecordEventV1>>;
  readEventsOfType(project: ProjectKeyV1, type: RecordEventType, options?: ReadOptions): Promise<RecordRead<RecordEventV1>>;
  readEventsOfPhoto(project: ProjectKeyV1, refId: string, options?: ReadOptions): Promise<RecordRead<RecordEventV1>>;

  proposeRememberedFix(input: {
    readonly project: ProjectKeyV1; readonly id: string; readonly scope: RememberedFixScopeV1; readonly action: RememberedFixActionV1;
    readonly origin: RememberedFixOrigin; readonly fromEventSeqs: readonly number[]; readonly by: 'person' | 'run';
  }): Promise<RecordWrite<RememberedFixV1>>;
  moveRememberedFix(input:
    | { readonly project: ProjectKeyV1; readonly id: string; readonly to: 'active'; readonly by: 'person' }
    | { readonly project: ProjectKeyV1; readonly id: string; readonly to: 'forgotten'; readonly by: 'person'; readonly putBack: number }
    | { readonly project: ProjectKeyV1; readonly id: string; readonly to: 'lapsed'; readonly by: 'run'; readonly cause: 'reshoot' | 'look-removed' }
  ): Promise<RecordWrite<RememberedFixV1>>;
  readRememberedFixes(project: ProjectKeyV1): Promise<RecordRead<RememberedFixV1>>;

  writeResultEvidence(row: ResultEvidenceV1): Promise<RecordWrite<ResultEvidenceV1>>;
  readResultEvidence(project: ProjectKeyV1, refId: string, resultId: string): Promise<{ readonly draft: ResultEvidenceV1 | null; readonly fullSize: ResultEvidenceV1 | null; readonly unreadable: number }>;
  /** Every evidence row of one run, in ordinal order and 'draft' before 'full-size', read through the `byJob` index. */
  readResultEvidenceOfJob(jobId: string): Promise<RecordRead<ResultEvidenceV1>>;

  writeRunBinding(row: RunBindingV1): Promise<RecordWrite<RunBindingV1>>;
  readRunBinding(jobId: string): Promise<{ readonly row: RunBindingV1 | null; readonly unreadable: boolean }>;

  putPhotoFeatures(row: PhotoFeaturesV1): Promise<RecordWrite<PhotoFeaturesV1>>;
  readPhotoFeatures(project: ProjectKeyV1): Promise<RecordRead<PhotoFeaturesV1>>;
  putPhotoLatest(row: PhotoLatestV1): Promise<RecordWrite<PhotoLatestV1>>;
  readPhotoLatest(project: ProjectKeyV1): Promise<RecordRead<PhotoLatestV1>>;
}

const RECORD = 'projectRecord' as const satisfies AutomationProjectRecordStoreName;
const FIXES = 'rememberedFixes' as const satisfies AutomationProjectRecordStoreName;
const FEATURES = 'photoFeatures' as const satisfies AutomationProjectRecordStoreName;
const LATEST = 'photoLatest' as const satisfies AutomationProjectRecordStoreName;
const EVIDENCE = 'resultEvidence' as const satisfies AutomationProjectRecordStoreName;
const BINDINGS = 'runBindings' as const satisfies AutomationProjectRecordStoreName;
const META = 'recordMeta' as const satisfies AutomationProjectRecordStoreName;

/** Byte caps per store (section 5 of the ADR draft). */
const CAP = { record: MAX_RECORD_EVENT_BYTES, fixes: 4_096, features: 2_048, latest: 4_096, evidence: 32_768, bindings: 98_304, meta: 512 } as const;
const MAX_READ = 10_000;
/** Maximum events appended in one readwrite transaction so large batches keep IndexedDB commits short. */
export const MAX_APPEND_EVENTS_BATCH = 250;
const INSTALL_KEY = 'install';

class Refused extends Error {
  constructor(readonly refusal: RecordWriteRefusal) { super(refusal); }
}

const ask = <T>(request: IDBRequest<T>): Promise<T> => idbRequestResult(request, 'Project record request failed.');

/** Write checks for every row: it decodes, it passes the durable safety check, and it fits its store's cap. */
function check(row: unknown, decode: (value: unknown) => unknown, cap: number): void {
  if (decode(row) === null) throw new Refused('illegal-row');
  try { assertDurableAutomationMetadataSafe(row); } catch { throw new Refused('unsafe-row'); }
  if (utf8AutomationBytes(row) > cap) throw new Refused('row-too-large');
}

function hex(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) out += byte.toString(16).padStart(2, '0');
  return out;
}

export function createProjectRecordDb(port: ProjectRecordDbPort, options: ProjectRecordDbOptions): ProjectRecordDb {
  const keyRange = (): Pick<typeof IDBKeyRange, 'bound' | 'only'> => options.keyRange ?? globalThis.IDBKeyRange;
  const randomBytes = options.randomBytes ?? ((length: number) => crypto.getRandomValues(new Uint8Array(length)));
  // An empty array sorts above every number and string, so this covers every key that starts with these parts.
  const prefix = (...parts: readonly IDBValidKey[]): IDBKeyRange => keyRange().bound([...parts], [...parts, []]);
  const projectRange = (project: ProjectKeyV1): IDBKeyRange => prefix(project.projectId, project.projectCreatedAt);

  async function refusing<T>(work: () => Promise<T>): Promise<RecordWrite<T>> {
    try {
      return { ok: true, value: await work() };
    } catch (error) {
      if (error instanceof Refused) return { ok: false, refusal: error.refusal };
      throw error;
    }
  }

  async function installIdIn(tx: IDBTransaction): Promise<string> {
    const store = tx.objectStore(META);
    const raw = await ask(store.get(INSTALL_KEY));
    if (raw !== undefined) {
      const row = decodeRecordMetaInstall(raw);
      if (!row) throw new Refused('unreadable-row');
      return row.installId;
    }
    const row: RecordMetaInstallV1 = { key: INSTALL_KEY, v: 1, installId: hex(randomBytes(16)), createdAt: options.now() };
    check(row, decodeRecordMetaInstall, CAP.meta);
    await ask(store.add(row));
    return row.installId;
  }

  async function appendManyIn(tx: IDBTransaction, events: readonly NewRecordEvent[]): Promise<RecordEventV1[]> {
    if (events.length === 0) return [];
    const installId = await installIdIn(tx);
    const store = tx.objectStore(RECORD);
    const lastByProject = new Map<string, number>();
    const prepared: { readonly raw: Record<string, unknown>; readonly decoded: RecordEventV1 }[] = [];
    for (const event of events) {
      const key = `${event.projectCreatedAt}:${event.projectId}`;
      let last = lastByProject.get(key);
      if (last === undefined) {
        // `seq` comes from the key, never from a decoded value, so appends continue past an unreadable row.
        const cursor = await ask(store.openKeyCursor(projectRange(event), 'prev'));
        const existing = cursor ? (cursor.primaryKey as readonly unknown[])[2] : 0;
        if (typeof existing !== 'number' || !Number.isSafeInteger(existing)) throw new Refused('unreadable-row');
        last = existing;
      }
      if (last >= MAX_PROJECT_RECORD_EVENTS) throw new Refused('record-full');
      const next = last + 1;
      const row = { v: 1, ...event, seq: next, at: options.now(), installId };
      check(row, decodeRecordEvent, CAP.record);
      lastByProject.set(key, next);
      prepared.push({ raw: row, decoded: decodeRecordEvent(row)! });
    }
    // `add`, never `put`: a key that exists aborts the transaction instead of replacing a recorded event.
    await Promise.all(prepared.map(entry => ask(store.add(entry.raw))));
    return prepared.map(entry => entry.decoded);
  }

  async function appendIn(tx: IDBTransaction, event: NewRecordEvent): Promise<RecordEventV1> {
    const [row] = await appendManyIn(tx, [event]);
    return row!;
  }

  async function readRange<T>(source: IDBObjectStore | IDBIndex, range: IDBKeyRange, decode: (value: unknown) => T | null, options: ReadOptions = {}): Promise<RecordRead<T>> {
    const limit = Math.min(Math.max(0, Math.floor(options.limit ?? MAX_READ)), MAX_READ);
    const afterSeq = options.afterSeq ?? 0;
    const rows: T[] = [];
    let unreadable = 0;
    let cursor = await ask(source.openCursor(range));
    while (cursor && rows.length < limit) {
      const seq = (cursor.primaryKey as readonly unknown[])[2];
      if (typeof seq !== 'number' || seq > afterSeq) {
        const row = decode(cursor.value);
        if (row) rows.push(row);
        else unreadable += 1;
      }
      cursor.continue();
      cursor = await ask(cursor.request as IDBRequest<IDBCursorWithValue | null>);
    }
    return { rows, unreadable, truncated: cursor !== null };
  }

  async function readAll<T>(stores: AutomationProjectRecordStoreName, range: IDBKeyRange, decode: (value: unknown) => T | null): Promise<RecordRead<T>> {
    return port.transactProjectRecord([stores], 'readonly', async tx => {
      const raw = await ask(tx.objectStore(stores).getAll(range));
      const rows: T[] = [];
      let unreadable = 0;
      for (const value of raw) {
        const row = decode(value);
        if (row) rows.push(row);
        else unreadable += 1;
      }
      return { rows, unreadable, truncated: false };
    });
  }

  /** Write-once stores: any existing row, readable or not, refuses the write. */
  function addOnce<T>(storeName: AutomationProjectRecordStoreName, row: T, key: IDBValidKey, decode: (value: unknown) => T | null, cap: number): Promise<RecordWrite<T>> {
    return refusing(() => port.transactProjectRecord([storeName], 'readwrite', async tx => {
      const store = tx.objectStore(storeName);
      if (await ask(store.get(key)) !== undefined) throw new Refused('already-written');
      check(row, decode, cap);
      await ask(store.add(row));
      return decode(row)!;
    }));
  }

  /** Cache stores: replaced freely, except over a row this build cannot read. */
  function putCache<T>(storeName: AutomationProjectRecordStoreName, row: T, key: IDBValidKey, decode: (value: unknown) => T | null, cap: number): Promise<RecordWrite<T>> {
    return refusing(() => port.transactProjectRecord([storeName], 'readwrite', async tx => {
      const store = tx.objectStore(storeName);
      const existing = await ask(store.get(key));
      if (existing !== undefined && decode(existing) === null) throw new Refused('unreadable-row');
      check(row, decode, cap);
      await ask(store.put(row));
      return decode(row)!;
    }));
  }

  return {
    readOrCreateInstallId: () => refusing(() => port.transactProjectRecord([META], 'readwrite', installIdIn)),

    appendEvent: event => refusing(() => port.transactProjectRecord([RECORD, META], 'readwrite', tx => appendIn(tx, event))),

    async appendEvents(events) {
      if (events.length === 0) return { ok: true, value: [] };
      const written: RecordEventV1[] = [];
      for (let offset = 0; offset < events.length; offset += MAX_APPEND_EVENTS_BATCH) {
        const chunk = events.slice(offset, offset + MAX_APPEND_EVENTS_BATCH);
        const result = await refusing(() => port.transactProjectRecord([RECORD, META], 'readwrite', tx => appendManyIn(tx, chunk)));
        if (!result.ok) return result;
        written.push(...result.value);
      }
      return { ok: true, value: written };
    },

    readEvents: (project, readOptions) => port.transactProjectRecord([RECORD], 'readonly', tx =>
      readRange(tx.objectStore(RECORD), projectRange(project), decodeRecordEvent, readOptions)),
    readEventsOfType: (project, type, readOptions) => port.transactProjectRecord([RECORD], 'readonly', tx =>
      readRange(tx.objectStore(RECORD).index('byType'), prefix(project.projectId, project.projectCreatedAt, type), decodeRecordEvent, readOptions)),
    // A row whose `refId` is null is not in `byPhoto`: null is not a valid key part, so IndexedDB leaves it out.
    readEventsOfPhoto: (project, refId, readOptions) => port.transactProjectRecord([RECORD], 'readonly', tx =>
      readRange(tx.objectStore(RECORD).index('byPhoto'), prefix(project.projectId, project.projectCreatedAt, refId), decodeRecordEvent, readOptions)),

    async proposeRememberedFix(input) {
      if (rememberedFixRefusal(input.scope, input.action) !== null) return { ok: false, refusal: 'illegal-fix' };
      // Digests and the clock are read before the transaction: awaiting WebCrypto inside it would let it commit early.
      const actionDigest = await actionDigestOf(input.scope, input.action);
      const now = options.now();
      const row: RememberedFixV1 = {
        v: 1, projectId: input.project.projectId, projectCreatedAt: input.project.projectCreatedAt, id: input.id,
        scope: input.scope, action: input.action, actionDigest, origin: input.origin, fromEventSeqs: [...input.fromEventSeqs],
        state: 'proposed', createdAt: now, stateAt: now, appliesTo: 'photos-without-a-kept-result', confirmEachRun: confirmsEachRun(input.action),
      };
      return refusing(() => port.transactProjectRecord([FIXES, RECORD, META], 'readwrite', async tx => {
        const store = tx.objectStore(FIXES);
        if (await ask(store.count(projectRange(input.project))) >= MAX_REMEMBERED_FIX_ROWS) throw new Refused('fixes-full');
        if (await ask(store.get([input.project.projectId, input.project.projectCreatedAt, input.id])) !== undefined) throw new Refused('already-written');
        check(row, decodeRememberedFix, CAP.fixes);
        await ask(store.add(row));
        await appendIn(tx, {
          projectId: input.project.projectId, projectCreatedAt: input.project.projectCreatedAt, actor: input.by,
          refId: null, jobId: null, type: 'fix-proposed', fixId: input.id,
        });
        return decodeRememberedFix(row)!;
      }));
    },

    moveRememberedFix(input) {
      const { project } = input;
      return refusing(() => port.transactProjectRecord([FIXES, RECORD, META], 'readwrite', async tx => {
        const store = tx.objectStore(FIXES);
        const raw = await ask(store.get([project.projectId, project.projectCreatedAt, input.id]));
        if (raw === undefined) throw new Refused('not-found');
        const current = decodeRememberedFix(raw);
        if (!current) throw new Refused('unreadable-row');
        if (!isLegalRememberedFixMove(current.state, input.to, input.by)) throw new Refused('illegal-move');
        if (input.to === 'active') {
          // A row this build cannot read counts as active: it may be one, and the cap must hold across builds.
          const all = await ask(store.getAll(projectRange(project)));
          const active = all.filter(value => { const row = decodeRememberedFix(value); return row === null || row.state === 'active'; }).length;
          if (active >= MAX_ACTIVE_REMEMBERED_FIXES) throw new Refused('fixes-full');
        }
        // The only place in the record where an existing row's value changes: `state` and `stateAt`, nothing else.
        const moved: RememberedFixV1 = { ...current, state: input.to, stateAt: options.now() };
        check(moved, decodeRememberedFix, CAP.fixes);
        await ask(store.put(moved));
        const base = { projectId: project.projectId, projectCreatedAt: project.projectCreatedAt, actor: input.by, refId: null, jobId: null, fixId: input.id };
        await appendIn(tx, input.to === 'active' ? { ...base, type: 'fix-activated' }
          : input.to === 'forgotten' ? { ...base, type: 'fix-forgotten', putBack: input.putBack }
            : { ...base, type: 'fix-lapsed', cause: input.cause });
        return decodeRememberedFix(moved)!;
      }));
    },

    readRememberedFixes: project => readAll(FIXES, projectRange(project), decodeRememberedFix),

    writeResultEvidence: row => addOnce(EVIDENCE, row,
      [row.projectId, row.projectCreatedAt, row.refId, row.resultId, row.stage], decodeResultEvidence, CAP.evidence),

    readResultEvidence: (project, refId, resultId) => port.transactProjectRecord([EVIDENCE], 'readonly', async tx => {
      const raw = await ask(tx.objectStore(EVIDENCE).getAll(prefix(project.projectId, project.projectCreatedAt, refId, resultId)));
      let draft: ResultEvidenceV1 | null = null;
      let fullSize: ResultEvidenceV1 | null = null;
      let unreadable = 0;
      for (const value of raw) {
        const row = decodeResultEvidence(value);
        if (!row) unreadable += 1;
        else if (row.stage === 'draft') draft = row;
        else fullSize = row;
      }
      return { draft, fullSize, unreadable };
    }),

    readResultEvidenceOfJob: jobId => port.transactProjectRecord([EVIDENCE], 'readonly', async tx => {
      const raw = await ask(tx.objectStore(EVIDENCE).index('byJob').getAll(prefix(jobId), MAX_READ + 1));
      const rows: ResultEvidenceV1[] = [];
      let unreadable = 0;
      for (const value of raw.slice(0, MAX_READ)) {
        const row = decodeResultEvidence(value);
        if (row) rows.push(row);
        else unreadable += 1;
      }
      return { rows, unreadable, truncated: raw.length > MAX_READ };
    }),

    writeRunBinding: row => addOnce(BINDINGS, row, row.jobId, decodeRunBinding, CAP.bindings),

    readRunBinding: jobId => port.transactProjectRecord([BINDINGS], 'readonly', async tx => {
      const raw = await ask(tx.objectStore(BINDINGS).get(jobId));
      if (raw === undefined) return { row: null, unreadable: false };
      const row = decodeRunBinding(raw);
      return { row, unreadable: row === null };
    }),

    putPhotoFeatures: row => putCache(FEATURES, row, [row.projectId, row.projectCreatedAt, row.refId], decodePhotoFeatures, CAP.features),
    readPhotoFeatures: project => readAll(FEATURES, projectRange(project), decodePhotoFeatures),
    putPhotoLatest: row => putCache(LATEST, row, [row.projectId, row.projectCreatedAt, row.refId, row.lookMethodId], decodePhotoLatest, CAP.latest),
    readPhotoLatest: project => readAll(LATEST, projectRange(project), decodePhotoLatest),
  };
}
