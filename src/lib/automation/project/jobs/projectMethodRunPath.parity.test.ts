import { afterEach, describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import type { ContextNoteV1 } from '@/lib/automation/project/context/contextTypes';
import { runProjectMethodJob, type ProjectMethodExecutionPorts } from './projectMethodExecutor';
import { keepProjectMethodResults } from './projectMethodKeep';
import { undoProjectMethodResults } from './projectMethodUndoAll';
import { subscribeProjectMethodInFlight } from './projectMethodTypes';
import {
  readTestSnapshot, realProjectMethodWorkers, realWorkerJobSetup, type ProjectMethodSnapshotPixels, type RealWorkerSetup,
  type RealWorkerSetupOptions,
} from './projectMethodBatchWorker.testFixture';

const shared = vi.hoisted(() => ({
  snapshots: new Map() as ProjectMethodSnapshotPixels,
  snapshotReads: 0,
  held: new Set<string>(),
  throws: new Set<string>(),
  markError: new Set<string>(),
  onRun: new Map<string, () => void>(),
}));
// The one seam on the worker side: a snapshot photo's pixels come from the setup instead of the library's store.
vi.mock('@/lib/library/projectDocuments', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/library/projectDocuments')>(),
  loadProjectDocumentSnapshotResource: (tileDocumentId: string, _resource: string, maxPixels?: number) => {
    shared.snapshotReads++;
    return readTestSnapshot(shared.snapshots, tileDocumentId, maxPixels);
  },
}));
// The real Method, except for the photos a scenario names: a size hold, a throw, or a mark error in the receipt.
vi.mock('@/lib/automation/generalImage/methodLocalRunner', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/methodLocalRunner')>();
  return { ...actual, runLocalMethod: vi.fn(async (...args: Parameters<typeof actual.runLocalMethod>) => {
    const source = args[1];
    shared.onRun.get(source.identity)?.();
    if (shared.throws.has(source.identity)) throw new Error('The method broke on this photo.');
    const result = await actual.runLocalMethod(...args);
    if (shared.markError.has(source.identity)) {
      return { status: 'needs-check' as const, receipt: { ...result.receipt, failures: ['stale-mark-evidence'] } };
    }
    return shared.held.has(source.identity) ? { status: 'needs-check' as const, receipt: { ...result.receipt,
      failures: ['source-enlargement-required'], keepSizeEligible: true, requiredEnlargement: 2.5, enlargementLimit: 1.5 } } : result;
  }) };
});

afterEach(() => {
  vi.restoreAllMocks(); vi.unstubAllGlobals();
  shared.snapshots.clear(); shared.snapshotReads = 0; shared.held.clear(); shared.throws.clear(); shared.markError.clear(); shared.onRun.clear();
});

type Driver = 'serial' | 'worker';

interface Scenario {
  readonly name: string;
  readonly setup?: RealWorkerSetupOptions;
  readonly held?: readonly number[];
  readonly throws?: readonly number[];
  readonly markError?: readonly number[];
  /** Shadow notes on: the app's notes and scene log are observed. */
  readonly notes?: boolean;
  /** After this photo's own write, a person asks to pause or cancel. */
  readonly control?: { readonly after: number; readonly action: 'pause' | 'cancel' };
  readonly before?: (s: RealWorkerSetup) => void;
  /** While this photo is being made, the person replaces it in the project. */
  readonly replacedWhileMade?: number;
  /** Keep every ready photo, then Undo all, and observe the project. */
  readonly keep?: boolean;
}

const WRITES = ['beginItem', 'skipItem', 'stageMethodCandidate', 'skipNextMethodItem', 'stageNextMethodItem', 'markItemUncertain',
  'failProjectMethodMarkLearning', 'transition', 'finalizeProjectBatchCancellation', 'appendEvent', 'requestControl'] as const;

const json = (value: unknown) => JSON.stringify(value, (_key, item: unknown) =>
  ArrayBuffer.isView(item) ? `bytes:${(item as Uint8Array).byteLength}` : item) ?? 'undefined';

/** Every typed array in a decoded candidate becomes the sha256 of its bytes, so planes compare by content. */
async function hashPlanes(value: unknown): Promise<unknown> {
  if (ArrayBuffer.isView(value)) {
    const view = value as Uint8Array;
    return `sha256:${await sha256Bytes(new Uint8Array(view.buffer, view.byteOffset, view.byteLength))}`;
  }
  if (Array.isArray(value)) return Promise.all(value.map(hashPlanes));
  if (value && typeof value === 'object') {
    const entries = await Promise.all(Object.entries(value).map(async ([key, item]) => [key, await hashPlanes(item)] as const));
    return Object.fromEntries(entries.sort(([a], [b]) => a.localeCompare(b)));
  }
  return value;
}

/**
 * One run of `scenario` through `driver` (serial: no `Worker`, so the executor takes its serial loop; worker: the real
 * worker module), observed as a flat map of named values: the run's error; every job field (the batch summary field by
 * field, events as type and message); every item field and its stored candidate, hashed plane by plane; the shadow
 * notes and scene log; the calls seen at the ports (progress, in-flight tiles, pixel reads, workers, each job write by
 * name); and with `keep`, Keep of every ready photo then Undo of all.
 */
async function observe(scenario: Scenario, driver: Driver): Promise<Map<string, string>> {
  shared.snapshots.clear(); shared.snapshotReads = 0; shared.held.clear(); shared.throws.clear(); shared.markError.clear();
  const s = await realWorkerJobSetup(shared.snapshots, { now: () => 5_000, ...scenario.setup });
  for (const [list, ordinals] of [[shared.held, scenario.held], [shared.throws, scenario.throws], [shared.markError, scenario.markError]] as const) {
    for (const ordinal of ordinals ?? []) list.add(s.sources[ordinal]!.identity);
  }
  shared.onRun.clear();
  if (scenario.replacedWhileMade !== undefined) {
    const ref = s.project.documents[scenario.replacedWhileMade]!;
    shared.onRun.set(ref.id, () => { ref.source = { kind: 'snapshot', tileDocumentId: 'replaced', fidelity: 'editable' }; });
  }
  scenario.before?.(s);
  const startDocuments = s.project.documents.map(ref => json(ref));
  const trace = driver === 'worker' ? realProjectMethodWorkers() : null;
  if (driver === 'serial') expect(typeof Worker).toBe('undefined');

  const calls = new Map<string, number>();
  const order: string[] = [];
  for (const name of WRITES) {
    const original = (s.database[name] as (...args: unknown[]) => Promise<unknown>).bind(s.database);
    vi.spyOn(s.database, name).mockImplementation((async (...args: unknown[]) => {
      calls.set(name, (calls.get(name) ?? 0) + 1);
      const at = args[2] as number | { ordinal?: number } | undefined;
      const ordinal = typeof at === 'number' ? at : at?.ordinal;
      order.push(ordinal === undefined ? name : `${name}:${ordinal}`);
      const result = await original(...args);
      const control = scenario.control;
      if (control && (name === 'stageMethodCandidate' || name === 'stageNextMethodItem')) {
        const ordinal = (args[2] as { ordinal: number }).ordinal;
        if (ordinal === control.after) await s.database.requestControl('method-job', control.action, 'person');
      }
      return result;
    }) as never);
  }
  let inFlightPublished = false;
  const unsubscribe = subscribeProjectMethodInFlight(() => { inFlightPublished = true; });
  const notes: ContextNoteV1[] = [];
  const scenes: number[] = [];
  const ports: Partial<ProjectMethodExecutionPorts> = scenario.notes ? {
    contextShadow: async () => ({ adjustments: [], recordContextNote: note => { notes.push(note); order.push(`note:${note.ordinal}`); } }),
    recordReleasedScene: (_run, entry) => { scenes.push(entry.ordinal); order.push(`scene:${entry.ordinal}`); },
  } : {};
  let progress = 0;
  const claimed = await s.database.claim('method-job', 'tab', 100_000);
  if (claimed.status !== 'claimed') throw new Error('Missing method job');
  let runError: string | null = null;
  try {
    await runProjectMethodJob(claimed.job, claimed.fence, s.database, {
      readSource: s.publication.readSource, browserWorker: { ensureReadPermission: async () => true }, ...ports,
    }, async () => s.project, { assertActive() {} }, { signal: new AbortController().signal, onProgress: () => { progress++; } });
  } catch (error) {
    runError = error instanceof Error ? error.message : String(error);
  } finally {
    unsubscribe();
  }

  const out = new Map<string, string>();
  out.set('run.error', json(runError));
  const { job } = await s.database.load('method-job');
  for (const [key, value] of Object.entries(job ?? {})) {
    if (key === 'batchSummary' && value) for (const [field, item] of Object.entries(value)) out.set(`job.batchSummary.${field}`, json(item));
    // A report's creation time is the wall clock, not the job's clock.
    else if (key === 'artifacts') out.set('job.artifacts', json((value as { createdAt?: number }[]).map(({ createdAt: _at, ...rest }) => rest)));
    else out.set(`job.${key}`, json(value));
  }
  const { events } = await s.database.listEvents('method-job');
  out.set('job.events', json(events.map(event => [event.payload.type, 'message' in event.payload ? event.payload.message : null])));
  const { items } = await s.database.listItems('method-job');
  for (const item of items) {
    for (const [field, value] of Object.entries(item)) out.set(`item.${item.ordinal}.${field}`, json(value));
    const record = await s.database.readMethodCandidate('method-job', item.ordinal);
    out.set(`candidate.${item.ordinal}`, record ? json(await hashPlanes(record)) : 'none');
  }
  out.set('shadow.notes', json(notes.map(note => [note.ordinal, note.holdReason, note.wouldApply])));
  out.set('shadow.scenes', json(scenes));
  out.set('calls.onProgress', json(progress > 0));
  out.set('calls.inFlightPublished', json(inFlightPublished));
  out.set('calls.readSource', json(s.publication.readSource.mock.calls.length));
  out.set('calls.workerSnapshotReads', json(shared.snapshotReads));
  out.set('calls.workers', json(trace ? trace.created > 0 : false));
  for (const name of WRITES) out.set(`calls.db.${name}`, json(calls.get(name) ?? 0));
  // The order the writes and shadow notes happened in; compared with a fixed sequence, never between the two paths.
  out.set('seq.writes', json(order));
  if (scenario.keep) {
    const ready = items.filter(item => item.status === 'succeeded').map(item => item.ordinal);
    const keepPorts = { database: s.database, ...s.publication };
    out.set('keep.outcomes', json(await keepProjectMethodResults('method-job', ready, keepPorts, undefined, 'ready-only')));
    out.set('keep.commands', json(s.commands()));
    await undoProjectMethodResults('method-job', ready, keepPorts);
    out.set('keep.undoneToStart', json(json(s.project.documents.map(ref => json(ref))) === json(startDocuments)));
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  return out;
}

function differences(serial: Map<string, string>, worker: Map<string, string>): Map<string, [string, string]> {
  const out = new Map<string, [string, string]>();
  for (const key of [...new Set([...serial.keys(), ...worker.keys()])].sort().filter(name => !name.startsWith('seq.'))) {
    const a = serial.get(key) ?? 'absent', b = worker.get(key) ?? 'absent';
    if (a !== b) out.set(key, [a, b]);
  }
  return out;
}

const SCENARIOS = [
  { name: 'all pass', keep: true },
  { name: 'held photos with notes', held: [1, 3], notes: true, keep: true },
  { name: 'photo replaced before it is made',
    before: s => { s.project.documents[2]!.source = { kind: 'snapshot', tileDocumentId: 'replaced', fidelity: 'editable' }; } },
  { name: 'photo replaced while it is made', replacedWhileMade: 2 },
  { name: 'unreadable source', setup: { unreadable: [1] } },
  { name: 'changed linked file', setup: { linkedFileBytes: new Uint8Array(80 * 80 * 4).fill(7) }, notes: true },
  { name: 'prepare throws once', throws: [2] },
  { name: 'prepare throws on three photos in a row', throws: [1, 2, 3] },
  { name: 'a photo raises a mark error', markError: [2] },
  // Above LOCAL_METHOD_REVIEW_EDGE, so a review draft differs from the full-size result.
  { name: 'review drafts on', setup: { total: 2, reviewDrafts: true, targetEdge: 660, sourceScale: 14 } },
  { name: 'pause requested mid-run', control: { after: 1, action: 'pause' } },
  { name: 'cancel requested mid-run', control: { after: 1, action: 'cancel' } },
] as const satisfies readonly Scenario[];

type ScenarioName = (typeof SCENARIOS)[number]['name'];

/**
 * Every observable allowed to differ between the two paths today, each naming its row of the run-path divergence
 * inventory and its verdict: intended (a deliberate property of one path), latent (a defect on the serial path, which
 * no browser takes) or live (a defect on the worker path, which every browser takes). Keys are observable names;
 * `*` matches any run of characters. A difference no entry covers fails, and so does an entry none of whose keys
 * differs in one of its scenarios: this list shrinks only on purpose, when a path changes.
 */
interface DriverDifference {
  readonly row: number;
  readonly verdict: 'intended' | 'latent' | 'live';
  readonly scenarios: 'every' | readonly ScenarioName[];
  readonly keys: readonly string[];
  /**
   * For a wide entry: what the worker path's value must be, by key (`*` as in `keys`; the first pin that matches a
   * key is used). A string is the exact value; a pattern is a stated shape for a value that holds a digest or a size.
   * Without it an entry would pass whenever any one of its keys differed, so a worker-side regression inside the
   * others would go unseen. Every key of the entry that differs must have a pin, and the pin must hold.
   */
  readonly pins?: Readonly<Record<string, string | RegExp>>;
}

const SKIPPING: readonly ScenarioName[] = ['held photos with notes', 'photo replaced before it is made', 'unreadable source',
  'changed linked file', 'prepare throws once', 'prepare throws on three photos in a row', 'a photo raises a mark error'];

const DRIVER_DIFFERENCES: readonly DriverDifference[] = [
  // Serial claims each photo (`beginItem`) before making it; the worker path never claims. The claim is one more job
  // write per photo, so the job's write clock ends further on.
  { row: 3, verdict: 'intended', scenarios: 'every', keys: ['calls.db.beginItem', 'job.updatedAt'] },
  // Serial stores into the claimed item; the worker path stores into the next pending one (same transaction otherwise).
  { row: 30, verdict: 'intended', scenarios: 'every', keys: ['calls.db.stageMethodCandidate', 'calls.db.stageNextMethodItem'] },
  { row: 30, verdict: 'intended', scenarios: [...SKIPPING, 'photo replaced while it is made'],
    keys: ['calls.db.skipItem', 'calls.db.skipNextMethodItem'] },
  // The worker path notices a waiting pause or cancel when its next write is refused (a refused stage, then a refused
  // skip), the serial path at the top of the next photo. The stored outcome is the same.
  { row: 7, verdict: 'intended', scenarios: ['pause requested mid-run', 'cancel requested mid-run'], keys: ['calls.db.skipNextMethodItem'] },
  // Serial reads pixels through the host's `readSource` port, without the file digest or pixel bound; the worker
  // reads them itself. (The worker never reads a photo it already knows is stale or a file whose digest changed.)
  { row: 13, verdict: 'latent', scenarios: 'every', keys: ['calls.readSource', 'calls.workerSnapshotReads'] },
  // Serial never reports progress, so the screen hears nothing until the run ends.
  { row: 39, verdict: 'latent', scenarios: 'every', keys: ['calls.onProgress'] },
  // The worker path publishes the photos being made; the serial path's tiles fall back to the stored progress.
  { row: 40, verdict: 'intended', scenarios: 'every', keys: ['calls.inFlightPublished'] },
  // The driver itself: the worker path ran in workers.
  { row: 43, verdict: 'intended', scenarios: 'every', keys: ['calls.workers'] },
  // A photo replaced while its result was being made: the worker path checks it again at commit and skips it as
  // stale; serial stages the result made from the old photo.
  { row: 11, verdict: 'latent', scenarios: ['photo replaced while it is made'],
    keys: ['item.2.*', 'candidate.2', 'job.batchSummary.*', 'job.artifacts'],
    pins: {
      'item.2.methodFailureSourceHead': '{"headTileDocumentId":"head-2","revisionAtAdd":1,"versionCount":0}',
      'item.2.methodResult': 'absent', 'item.2.needsCheck': 'true', 'item.2.status': '"skipped"',
      'item.2.skipReason': '"The source photo changed. Run the method again on this photo."', 'candidate.2': 'none',
      'job.batchSummary.candidateStorageBytes': /^[1-9]\d*$/u, 'job.batchSummary.needsCheck': '1', 'job.batchSummary.processed': '4',
      'job.batchSummary.skipped': '1',
      'job.artifacts': '[{"kind":"report","id":"report:method-job","name":"Project Method Results","summary":"Done: 4 results prepared, 1 needs a check","metrics":{"processed":4,"skipped":1,"exported":0}}]',
    } },
  // A changed linked file: serial decodes it, the witness differs and the photo gets a hold note; the worker stops
  // at the file digest, before the prepare step, so it reports no context and gets no note.
  { row: 15, verdict: 'live', scenarios: ['changed linked file'], keys: ['shadow.notes'] },
  // The photo's own code throws: serial skips it as "could not be read" with no receipt; the worker path tries it on
  // a second worker, then holds it as "needs a check" with `internal-method-error`.
  { row: 16, verdict: 'latent', scenarios: ['prepare throws once'], keys: ['item.2.methodFailureJson', 'item.2.skipReason'] },
  // ... and on three such photos in a row the worker path fails the run with the cause, leaving the rest pending
  // (the coordinator then records the failure); serial skips every one and the run succeeds.
  { row: 16, verdict: 'latent', scenarios: ['prepare throws on three photos in a row'],
    keys: ['run.error', 'job.status', 'job.steps', 'job.attempts', 'job.lease', 'job.outcome', 'job.artifacts', 'job.batchSummary.*',
      'item.1.*', 'item.2.*', 'item.3.*', 'item.4.*', 'candidate.4', 'calls.db.transition'],
    pins: {
      'run.error': '"The method broke on this photo."', 'job.status': '"running"', 'job.outcome': 'null', 'job.artifacts': '[]',
      'job.lease': '{"ownerId":"tab","fencingEpoch":1,"expiresAt":105000}', 'candidate.4': 'none', 'calls.db.transition': '0',
      'job.steps': '[{"status":"running","id":"run-batch","label":"Prepare Method Results","sideEffect":"none","startedAt":5000,"endedAt":null,"error":null},{"status":"pending","id":"record-report","label":"Record Results","sideEffect":"none","startedAt":null,"endedAt":null,"error":null}]',
      'job.attempts': '[{"status":"running","number":1,"ownerId":"tab","fencingEpoch":1,"startedAt":5000,"endedAt":null,"error":null}]',
      'item.1.methodFailureJson': '"{\\"failures\\":[\\"internal-method-error\\"]}"', 'item.2.methodFailureJson': '"{\\"failures\\":[\\"internal-method-error\\"]}"',
      'item.1.skipReason': '"This photo needs a check before it can continue."', 'item.2.skipReason': '"This photo needs a check before it can continue."',
      'item.3.endedAt': 'null', 'item.3.methodFailureSourceHead': 'absent', 'item.3.needsCheck': 'absent', 'item.3.skipReason': 'null',
      'item.3.startedAt': 'null', 'item.3.status': '"pending"',
      'item.4.endedAt': 'null', 'item.4.methodResult': 'absent', 'item.4.startedAt': 'null', 'item.4.status': '"pending"',
      'job.batchSummary.candidateStorageBytes': /^[1-9]\d*$/u, 'job.batchSummary.completed': '3', 'job.batchSummary.needsCheck': '2',
      'job.batchSummary.nextOrdinal': '3', 'job.batchSummary.processed': '1', 'job.batchSummary.skipped': '2',
    } },
  // The saved "needed another worker" note for each retried photo.
  { row: 18, verdict: 'intended', scenarios: ['prepare throws once', 'prepare throws on three photos in a row'],
    keys: ['job.events', 'job.nextEventSequence', 'calls.db.appendEvent'] },
  // The plan asks for review drafts; the worker makes them, serial always makes the full-size result.
  { row: 19, verdict: 'latent', scenarios: ['review drafts on'],
    keys: ['candidate.*', 'item.*.methodResult', 'job.batchSummary.candidateStorageBytes'],
    pins: {
      // The draft's candidate carries the deferred full-size raster the serial one lacks, and still passes every check.
      'candidate.*': /"deferredRaster":\{"margin":0\.1,"maxMainPieces":1,"requiresSubject":true\}.*"failures":\[\]/u,
      'item.*.methodResult': /^\{"candidateId":"method:method-job:\d","payloadDigest":"[0-9a-f]{64}","storageBytes":[1-9]\d*,"executionJson":".*\\"failures\\":\[\]/u,
      'job.batchSummary.candidateStorageBytes': /^[1-9]\d*$/u,
    } },
];
// Inventory rows this test cannot see, and why, so a reader knows the list above is not the whole inventory:
// - 4 (item `startedAt`): both runs use one fixed clock, so claim time and settle time are equal.
// - 5, 6 (a tab death or a full checkpoint mid-photo): not simulated; with `browserWorker` passed both paths use the
//   coordinator's light checkpoint.
// - 8, 9, 10, 23, 24, 42: no difference in stored outcome (lease fields, renewals, stop signals).
// - 12, 20, 21, 22 (the two project readers, subject evidence, `photoAnalysis`, the cached matte): this look needs
//   no subject model and no photo has a prepared matte; the outputs compared equal here.
// - 17 (time limit), 26 (a capability with no session), 25 (capability order): no capability-bound look here.
// - 27, 28, 29 (packing, plan check, compression): the stored rows compare equal plane by plane.
// - 31, 32, 33 (storage limit, device full): not simulated. 34, 35 (mark errors): the stored outcome compared equal.
// - 36, 37 (notes and scene log): compared equal in 'held photos with notes'.
// - 38 (notes queued when a run stops early), 41, 44 (pool progress, 256-photo chunks), 45, 46: not observable here.

function matches(pattern: string, key: string): boolean {
  return new RegExp(`^${pattern.split('*').map(part => part.replace(/[.+?^${}()|[\]\\]/gu, '\\$&')).join('.*')}$`, 'u').test(key);
}

/** The differences `name` may show, by key, against those it shows; returns what is unlisted and what no longer differs. */
function checkDriverDifferences(name: ScenarioName, diff: ReadonlyMap<string, [string, string]>,
  list: readonly DriverDifference[] = DRIVER_DIFFERENCES) {
  const entries = list.filter(entry => entry.scenarios === 'every' || entry.scenarios.includes(name));
  const unlisted = [...diff].filter(([key]) => !entries.some(entry => entry.keys.some(pattern => matches(pattern, key))))
    .map(([key, [serial, worker]]) => `${key}: serial ${serial.slice(0, 200)} | worker ${worker.slice(0, 200)}`);
  // A wide entry also pins the worker path's own value for each key it covers.
  const unpinned = [...diff].flatMap(([key, [, worker]]) => entries.flatMap(entry => {
    if (!entry.pins || !entry.keys.some(pattern => matches(pattern, key))) return [];
    const pin = Object.entries(entry.pins).find(([pattern]) => matches(pattern, key))?.[1];
    const holds = pin === undefined ? false : typeof pin === 'string' ? worker === pin : pin.test(worker);
    return holds ? [] : [`row ${entry.row} ${key}: worker ${worker.slice(0, 200)} | pinned ${String(pin)}`];
  }));
  const stale = entries.filter(entry => !entry.keys.some(pattern => [...diff.keys()].some(key => matches(pattern, key))))
    .map(entry => `row ${entry.row}: ${entry.keys.join(', ')}`);
  return { unlisted, unpinned, stale };
}

/**
 * The order the worker path writes in, per scenario (a write's name and photo, and the shadow notes and scene log it
 * drives). The per-name counts above cannot see a reordering, such as a note recorded before its photo's write.
 */
const WORKER_WRITE_ORDER: Partial<Record<ScenarioName, readonly string[]>> = {
  'all pass': ['stageNextMethodItem:0', 'stageNextMethodItem:1', 'stageNextMethodItem:2', 'stageNextMethodItem:3',
    'stageNextMethodItem:4', 'transition'],
  'held photos with notes': ['stageNextMethodItem:0', 'scene:0', 'skipNextMethodItem:1', 'note:1', 'stageNextMethodItem:2', 'scene:2',
    'skipNextMethodItem:3', 'note:3', 'stageNextMethodItem:4', 'scene:4', 'transition'],
  'prepare throws once': ['appendEvent', 'stageNextMethodItem:0', 'stageNextMethodItem:1', 'skipNextMethodItem:2',
    'stageNextMethodItem:3', 'stageNextMethodItem:4', 'transition'],
};

describe('one project look run through the serial loop and through the real workers', () => {
  it.each(SCENARIOS)('$name', async (scenario: Scenario & { readonly name: ScenarioName }) => {
    const serial = await observe(scenario, 'serial');
    const worker = await observe(scenario, 'worker');
    expect(checkDriverDifferences(scenario.name, differences(serial, worker))).toEqual({ unlisted: [], unpinned: [], stale: [] });
    const order = WORKER_WRITE_ORDER[scenario.name];
    if (order) expect(JSON.parse(worker.get('seq.writes')!)).toEqual(order);
    if ('keep' in scenario) {
      // Keep then Undo leaves the project as it started, with one History command per kept photo, on both paths.
      expect(serial.get('keep.undoneToStart')).toBe('true');
      expect(worker.get('keep.undoneToStart')).toBe('true');
    }
  }, 120_000);
});

