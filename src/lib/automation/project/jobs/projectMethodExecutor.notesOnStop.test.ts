import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContextNoteV1 } from '@/lib/automation/project/context/contextTypes';
import { runProjectMethodJob } from './projectMethodExecutor';
import {
  readTestSnapshot, realProjectMethodWorkers, realWorkerJobSetup, type ProjectMethodSnapshotPixels, type RealWorkerSetupOptions,
} from './projectMethodBatchWorker.testFixture';

const shared = vi.hoisted(() => ({ snapshots: new Map() as ProjectMethodSnapshotPixels, held: new Set<string>(), throws: new Set<string>() }));
// The one seam on the worker side: a snapshot photo's pixels come from the setup instead of the library's store.
vi.mock('@/lib/library/projectDocuments', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/library/projectDocuments')>(),
  loadProjectDocumentSnapshotResource: (tileDocumentId: string, _resource: string, maxPixels?: number) =>
    readTestSnapshot(shared.snapshots, tileDocumentId, maxPixels),
}));
// The real Method, except that the photos a case names are held for their size, or throw every time.
vi.mock('@/lib/automation/generalImage/methodLocalRunner', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/methodLocalRunner')>();
  return { ...actual, runLocalMethod: vi.fn(async (...args: Parameters<typeof actual.runLocalMethod>) => {
    if (shared.throws.has(args[1].identity)) throw new Error('The method broke on this photo.');
    const result = await actual.runLocalMethod(...args);
    return shared.held.has(args[1].identity) ? { status: 'needs-check' as const, receipt: { ...result.receipt,
      failures: ['source-enlargement-required'], keepSizeEligible: true, requiredEnlargement: 2.5, enlargementLimit: 1.5 } } : result;
  }) };
});

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); shared.snapshots.clear(); shared.held.clear(); shared.throws.clear(); });

type Driver = 'in-thread' | 'worker';

/**
 * One run with shadow notes on, whose context source answers only after `shadowDelayMs` (a slow project read). With a
 * delay far longer than the run itself, every note is still queued when the run stops. Returns the notes stored, the
 * job's status as each note was written, and the job's final status.
 */
async function runWithSlowNotes(driver: Driver, options: {
  readonly setup?: RealWorkerSetupOptions;
  readonly held?: readonly number[];
  readonly stopAfter?: { readonly ordinal: number; readonly action: 'pause' | 'cancel' };
  readonly before?: (s: Awaited<ReturnType<typeof realWorkerJobSetup>>) => void;
  readonly shadowDelayMs?: number;
}) {
  const s = await realWorkerJobSetup(shared.snapshots, { now: () => 5_000, ...options.setup });
  for (const ordinal of options.held ?? []) shared.held.add(s.sources[ordinal]!.identity);
  options.before?.(s);
  if (driver === 'worker') realProjectMethodWorkers();
  else expect(typeof Worker).toBe('undefined');
  const stop = options.stopAfter;
  if (stop) {
    const stage = s.database.stageNextMethodItem.bind(s.database);
    vi.spyOn(s.database, 'stageNextMethodItem').mockImplementation(async (...args) => {
      const result = await stage(...args);
      if (args[2].ordinal === stop.ordinal) await s.database.requestControl('method-job', stop.action, 'person');
      return result;
    });
  }
  const notes: ContextNoteV1[] = [];
  // Read in the same task as the note, so this read is ordered before any later write to the job.
  const statusAtNote: Promise<string | undefined>[] = [];
  const claimed = await s.database.claim('method-job', 'tab', 100_000);
  if (claimed.status !== 'claimed') throw new Error('Missing method job');
  await runProjectMethodJob(claimed.job, claimed.fence, s.database, {
    readSource: s.publication.readSource, browserWorker: { ensureReadPermission: async () => true },
    contextShadow: () => new Promise(resolve => setTimeout(() => resolve({ adjustments: [], recordContextNote: note => {
      notes.push(note);
      statusAtNote.push(s.database.load('method-job').then(({ job }) => job?.status));
    } }), options.shadowDelayMs ?? 0)),
    recordReleasedScene: () => undefined,
  }, async () => s.project, { assertActive() {} }, { signal: new AbortController().signal, onProgress: () => undefined });
  const { job } = await s.database.load('method-job');
  return { notes: notes.map(note => [note.ordinal, note.holdReason]), status: job?.status, statusAtNote: await Promise.all(statusAtNote) };
}

describe.each<Driver>(['in-thread', 'worker'])('shadow notes when a run stops early (%s)', driver => {
  it('a paused run stores the notes of the photos it held before the pause', async () => {
    const result = await runWithSlowNotes(driver, { held: [0], stopAfter: { ordinal: 1, action: 'pause' }, shadowDelayMs: 1_000 });
    // Written while the job was still running under this run's lease, before the pause.
    expect(result).toEqual({ status: 'paused', notes: [[0, 'source-enlargement-required']], statusAtNote: ['running'] });
  }, 60_000);

  it('a cancelled run stores them too', async () => {
    const result = await runWithSlowNotes(driver, { held: [0], stopAfter: { ordinal: 1, action: 'cancel' }, shadowDelayMs: 1_000 });
    expect(result).toEqual({ status: 'cancelled', notes: [[0, 'source-enlargement-required']], statusAtNote: ['running'] });
  }, 60_000);
});

describe.each<Driver>(['in-thread', 'worker'])('a photo that changed gets a note on every source kind (%s)', driver => {
  it('a linked file whose bytes changed', async () => {
    const result = await runWithSlowNotes(driver, { setup: { linkedFileBytes: new Uint8Array(80 * 80 * 4).fill(7) } });
    expect(result).toMatchObject({ status: 'succeeded', notes: [[0, 'stale-source']] });
  }, 60_000);

  it('a snapshot whose pixels changed', async () => {
    const result = await runWithSlowNotes(driver, { before: s => {
      // Same tile and size, other pixels: the read succeeds and the witness differs.
      const stored = shared.snapshots.get('head-0')!;
      shared.snapshots.set('head-0', { ...stored, data: new Uint8Array(stored.data.length).fill(9) });
      const read = s.publication.readSource.getMockImplementation()!;
      s.publication.readSource.mockImplementation(async (project, id) => {
        const source = await read(project, id);
        return id === s.sources[0]!.identity ? { ...source, rgba: new Uint8Array(source.rgba.length).fill(9) } : source;
      });
    } });
    expect(result).toMatchObject({ status: 'succeeded', notes: [[0, 'stale-source']] });
  }, 60_000);
});

describe.each<Driver>(['in-thread', 'worker'])('retry notes when a run fails (%s)', driver => {
  it('stores every retry note before a run that fails on three photos in a row returns', async () => {
    // Its own job id: the pool keeps per-tab retry memory by job id.
    const jobId = `retry-notes-${driver}`;
    const s = await realWorkerJobSetup(shared.snapshots, { now: () => 5_000, jobId });
    for (const ordinal of [1, 2, 3]) shared.throws.add(s.sources[ordinal]!.identity);
    if (driver === 'worker') realProjectMethodWorkers();
    else expect(typeof Worker).toBe('undefined');
    // A slow event store: every note is still being written when the third failure ends the run.
    const append = s.database.appendEvent.bind(s.database);
    vi.spyOn(s.database, 'appendEvent').mockImplementation(async (...args) => {
      await new Promise(resolve => setTimeout(resolve, 300));
      return append(...args);
    });
    const claimed = await s.database.claim(jobId, 'tab', 100_000);
    if (claimed.status !== 'claimed') throw new Error('Missing method job');
    await expect(runProjectMethodJob(claimed.job, claimed.fence, s.database, {
      readSource: s.publication.readSource, browserWorker: { ensureReadPermission: async () => true },
    }, async () => s.project, { assertActive() {} }, { signal: new AbortController().signal, onProgress: () => undefined }))
      .rejects.toThrow('The method broke on this photo.');
    const { events } = await s.database.listEvents(jobId);
    const notes = events.flatMap(event => event.payload.type === 'info' ? [event.payload.message] : []).sort();
    expect(notes).toEqual(['Photo 2 needed another worker.', 'Photo 3 needed another worker.', 'Photo 4 needed another worker.']);
  }, 60_000);
});
