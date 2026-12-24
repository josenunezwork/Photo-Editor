import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import type { ProjectMethodWorkerConfig } from './projectMethodBatchProtocol';
import { adoptEncodedCandidate } from './projectMethodCandidateCodec';
import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';
import { prepareProjectMethodPhoto, type ProjectMethodPhotoServices, type ProjectMethodPhotoTask } from './projectMethodPhotoPrepare';
import { readProjectMethodPlan } from './projectMethodPlan';
import { ProjectMethodSourceError } from './projectMethodSourceReader';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { realWorkerJobSetup, type ProjectMethodSnapshotPixels } from './projectMethodBatchWorker.testFixture';

afterEach(() => { vi.restoreAllMocks(); });

/** The procedure on the calling thread, with direct services: pixels from the setup's sources, no shared services. */
async function direct(options: { readonly photoContext?: boolean; readonly readPixels?: ProjectMethodPhotoServices['readPixels'] } = {}) {
  const s = await realWorkerJobSetup(new Map() as ProjectMethodSnapshotPixels, { total: 2 });
  const config: ProjectMethodWorkerConfig = { jobId: 'method-job', plan: s.submission.plan, markSet: null, useBrowserSubject: false,
    capabilitySummaries: [], ...(options.photoContext ? { photoContext: true } : {}) };
  const readPixels = vi.fn(options.readPixels ?? (async (input): Promise<LocalMethodSource> => {
    const source = s.sources.find(row => row.identity === input.id)!;
    return { ...source, rgba: new Uint8Array(source.rgba) };
  }));
  const services = {
    config: vi.fn((): ProjectMethodWorkerConfig | null => config),
    readPlan: vi.fn(readProjectMethodPlan),
    readPixels,
    capabilitySessions: vi.fn(() => new Map()),
    getObjectModel: () => { throw new Error('No model on this path.'); },
    portsDone: vi.fn(),
    assertActive: vi.fn(),
  } satisfies ProjectMethodPhotoServices;
  const task = (ordinal: number): ProjectMethodPhotoTask => ({ kind: 'prepare', ordinal, usePairedSam: false,
    source: { kind: 'snapshot', id: s.sources[ordinal]!.identity, tileDocumentId: `head-${ordinal}` } });
  return { s, config, services, task };
}

describe('prepareProjectMethodPhoto with direct services', () => {
  it('prepares, packs and compresses a photo, and releases the shared services before packing', async () => {
    const { s, services, task } = await direct();
    const outcome = await prepareProjectMethodPhoto(task(1), services);
    expect(outcome.kind).toBe('candidate');
    if (outcome.kind !== 'candidate') return;
    expect(outcome.record.ordinal).toBe(1);
    expect(outcome.record.jobId).toBe('method-job');
    expect(outcome).not.toHaveProperty('context');
    // The row compressed here is the one staging accepts for this record.
    expect(adoptEncodedCandidate(outcome.record, outcome.stored)).not.toBeNull();
    expect(services.portsDone).toHaveBeenCalledTimes(1);
    expect(services.capabilitySessions).toHaveBeenCalledWith([]);
    // A snapshot photo is read against the witness's byte digest and bounded to the witnessed size.
    const source = s.sources[1]!;
    expect(services.readPixels).toHaveBeenCalledWith(task(1).source,
      { expectedFileDigest: source.originalByteDigest, maxPixels: source.width * source.height });
  });

  it('reports the photo context beside the result only when the run keeps notes', async () => {
    const { services, task } = await direct({ photoContext: true });
    const outcome = await prepareProjectMethodPhoto(task(0), services);
    expect(outcome.kind).toBe('candidate');
    expect(outcome).toHaveProperty('context');
  });

  it('labels a changed photo stale and any other read failure unavailable, without reaching the shared services', async () => {
    const changed = await direct({ readPixels: async () => { throw new ProjectMethodSourceError('source-unavailable', 'project-photo-changed'); } });
    expect(await prepareProjectMethodPhoto(changed.task(0), changed.services)).toEqual({ kind: 'skip', reason: COPY.staleSource });
    expect(changed.services.portsDone).not.toHaveBeenCalled();
    expect(changed.services.capabilitySessions).not.toHaveBeenCalled();
    const unreadable = await direct({ readPixels: async () => { throw new Error('disk gone'); } });
    expect(await prepareProjectMethodPhoto(unreadable.task(0), unreadable.services)).toEqual({ kind: 'skip', reason: COPY.unavailableSource });
  });

  it('refuses a task whose source is not the plan target, and a worker with no job', async () => {
    const { s, services, task } = await direct();
    await expect(prepareProjectMethodPhoto({ ...task(0), source: { ...task(0).source, id: s.sources[1]!.identity } }, services))
      .rejects.toThrow('The method worker target is invalid.');
    await expect(prepareProjectMethodPhoto({ ...task(0), ordinal: 9 }, services)).rejects.toThrow('The method worker target is invalid.');
    expect(services.readPixels).not.toHaveBeenCalled();
    services.config.mockReturnValue(null);
    await expect(prepareProjectMethodPhoto(task(0), services)).rejects.toThrow('The method worker has no job.');
  });

  it('reads the job again after the photo is prepared, as the worker does when a new job arrives mid-photo', async () => {
    const { config, services, task } = await direct();
    const replaced = { ...config, jobId: 'next-job' };
    services.portsDone.mockImplementation(() => { services.config.mockReturnValue(replaced); });
    const outcome = await prepareProjectMethodPhoto(task(0), services);
    expect(outcome.kind === 'candidate' && outcome.record.jobId).toBe('next-job');
  });

  it('yields between compression slices only when the host asks, and stores the same bytes either way', async () => {
    const { services, task } = await direct();
    // The compression's own waits are zero-delay timers; count them around each prepare.
    const compress = async (yieldBetweenSlices: boolean | undefined) => {
      const timers = vi.spyOn(globalThis, 'setTimeout');
      const outcome = await prepareProjectMethodPhoto(task(1),
        { ...services, ...(yieldBetweenSlices === undefined ? {} : { yieldBetweenSlices }) });
      const waits = timers.mock.calls.filter(call => call[1] === 0).length;
      timers.mockRestore();
      if (outcome.kind !== 'candidate' || !outcome.stored) throw new Error('No stored row');
      return { row: outcome.stored.row, waits };
    };
    const worker = await compress(undefined);
    const off = await compress(false);
    const on = await compress(true);
    expect(worker.waits).toBe(off.waits);
    expect(on.waits).toBeGreaterThan(off.waits);
    expect(on.row).toEqual(off.row);
    expect(worker.row).toEqual(off.row);
  });
});

describe('a photo linked from a desktop folder, whose File is stamped with the time it was read', () => {
  /** A whole run with the first photo linked; `reread` is what the run reads, after the plan recorded the photo. */
  async function run(source: 'folder' | true, reread: (planned: LocalMethodSource) => LocalMethodSource) {
    const s = await methodJobTestSetup(undefined, source);
    s.publication.readSource.mockImplementation(async (_project, id) => {
      const planned = s.sources.find(row => row.identity === id)!;
      return id === s.sources[0]!.identity ? reread(planned) : planned;
    });
    await s.coordinator.runNext();
    const { items } = await s.database.listItems('method-job');
    return { status: items[0]!.status, reason: items[0]!.skipReason, picture: await s.database.readMethodCandidate('method-job', 0) };
  }
  const later = (planned: LocalMethodSource): LocalMethodSource => ({ ...planned, revision: `file:999999:${planned.rgba.byteLength}` });

  it('gives the same stored picture and receipt as a browser file handle when only the read time moved', async () => {
    const linked = await run('folder', later);
    const handle = await run(true, planned => planned);
    expect(linked.status).toBe('succeeded');
    expect(linked.picture).not.toBeNull();
    expect(linked).toEqual(handle);
  });

  it.each<[string, (planned: LocalMethodSource) => LocalMethodSource]>([
    ['other bytes', planned => ({ ...later(planned), originalByteDigest: 'f'.repeat(64) })],
    ['other pixels', (planned) => { const rgba = new Uint8Array(planned.rgba); rgba[0]! ^= 1; return { ...later(planned), rgba }; }],
    ['another size', planned => ({ ...planned, revision: `file:999999:${planned.rgba.byteLength + 1}` })],
  ])('still holds a photo that was really edited: %s', async (_name, edit) => {
    expect(await run('folder', edit)).toEqual({ status: 'skipped', reason: COPY.staleSource, picture: null });
  });

  it('keeps comparing the date of a browser file handle', async () => {
    expect(await run(true, later)).toEqual({ status: 'skipped', reason: COPY.staleSource, picture: null });
  });
});
