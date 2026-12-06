import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProjectMethodKeepPool, projectMethodKeepDeadlineMs, projectMethodKeepWorkingBytes } from './projectMethodKeepPool';
import type { ProjectMethodKeepWork, ProjectMethodKeepWorkResult } from './projectMethodKeep.worker';

const photos = (count: number) => Array.from({ length: count }, (_value, ordinal): ProjectMethodKeepWork => ({
  jobId: 'job', ordinal, title: 'Photo', workingBytes: projectMethodKeepWorkingBytes(2_700_000), target: {
    documentRefId: `photo-${ordinal}`, headTileDocumentId: `tile-${ordinal}`, revisionAtAdd: 0, versionCount: 0, sourceJson: '{}',
  },
}));
const deadline = projectMethodKeepDeadlineMs(projectMethodKeepWorkingBytes(2_700_000));
const reply = (ordinal: number) => ({ data: { ordinal, snapshot: { casWrites: [{ byteLength: 0 }] } } as unknown as ProjectMethodKeepWorkResult });

class FakeWorker {
  readonly postMessage = vi.fn<(request: ProjectMethodKeepWork) => void>();
  readonly terminate = vi.fn();
  onmessage: ((event: { data: ProjectMethodKeepWorkResult | null }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  get ordinal() { return this.postMessage.mock.lastCall![0].ordinal; }
  finish() { this.onmessage?.(reply(this.ordinal)); }
}

function harness(count: number, workers: number, prepare?: (worker: FakeWorker) => void,
  getReviewRaster?: (request: ProjectMethodKeepWork) => Promise<ProjectMethodKeepWork['reviewRaster']>) {
  const spawned: FakeWorker[] = [];
  const makeWorker = vi.fn(() => {
    const worker = new FakeWorker();
    prepare?.(worker);
    spawned.push(worker);
    return worker as unknown as Worker;
  });
  const pool = createProjectMethodKeepPool(photos(count), { workers, window: count, budget: Infinity }, undefined,
    makeWorker, undefined, getReviewRaster);
  const posted = () => spawned.flatMap(worker => worker.postMessage.mock.calls.map(([request]) => request.ordinal));
  return { pool, spawned, makeWorker, posted };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('Keep pool recovery', () => {
  it('sends only the photo of an errored worker to the editor path and replaces that worker', async () => {
    const { pool, spawned, posted } = harness(4, 2);
    spawned[0]!.onerror!();
    expect(spawned[0]!.terminate).toHaveBeenCalledOnce();
    expect(spawned).toHaveLength(3);
    expect(spawned[2]!.ordinal).toBe(2);
    expect(await pool.takeNext(new Set([0, 1, 2, 3]))).toEqual({ index: 0, result: null });
    pool.release(0);
    spawned[1]!.finish();
    expect(await pool.takeNext(new Set([1, 2, 3]))).toMatchObject({ index: 1, result: { ordinal: 1 } });
    spawned[2]!.finish();
    expect(await pool.takeNext(new Set([2, 3]))).toMatchObject({ index: 2, result: { ordinal: 2 } });
    spawned[1]!.finish();
    expect(await pool.takeNext(new Set([3]))).toMatchObject({ index: 3, result: { ordinal: 3 } });
    // The failed photo is never handed to a second worker.
    expect(posted().sort()).toEqual([0, 1, 2, 3]);
    expect(pool.stats()).toEqual({ replacedWorkers: 1, fallbackPhotos: 1, disposedForFailures: false });
    pool.dispose();
  });

  it('expires a silent worker, ignores its late reply, and leaves no timer after dispose', async () => {
    const { pool, spawned, posted } = harness(4, 1);
    spawned[0]!.finish();
    expect(spawned[0]!.ordinal).toBe(1);
    const lateReply = spawned[0]!.onmessage!;
    vi.advanceTimersByTime(deadline - 1);
    expect(spawned[0]!.terminate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(spawned[0]!.terminate).toHaveBeenCalledOnce();
    expect(spawned[1]!.ordinal).toBe(2);
    lateReply(reply(1));
    expect(await pool.takeNext(new Set([0, 1, 2, 3]))).toMatchObject({ index: 0, result: { ordinal: 0 } });
    pool.release(0);
    expect(await pool.takeNext(new Set([1, 2, 3]))).toEqual({ index: 1, result: null });
    pool.release(1);
    spawned[1]!.finish();
    expect(await pool.takeNext(new Set([2, 3]))).toMatchObject({ index: 2, result: { ordinal: 2 } });
    expect(vi.getTimerCount()).toBe(1);
    spawned[1]!.finish();
    expect(await pool.takeNext(new Set([3]))).toMatchObject({ index: 3, result: { ordinal: 3 } });
    expect(vi.getTimerCount()).toBe(0);
    expect(posted()).toEqual([0, 1, 2, 3]);
    expect(pool.stats()).toEqual({ replacedWorkers: 1, fallbackPhotos: 1, disposedForFailures: false });
    pool.release(2);
    pool.release(3);
    pool.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('clears the deadline of a photo still rendering when Keep stops', () => {
    const { pool } = harness(4, 2);
    expect(vi.getTimerCount()).toBe(2);
    pool.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stops after three spawns when every worker errors', async () => {
    const { pool, spawned, makeWorker } = harness(8, 2);
    for (let turn = 0; turn < 8; turn++) spawned.find(worker => !worker.terminate.mock.calls.length)?.onerror!();
    expect(makeWorker).toHaveBeenCalledTimes(3);
    expect(pool.stats()).toEqual({ replacedWorkers: 1, fallbackPhotos: 3, disposedForFailures: true });
    for (const worker of spawned) expect(worker.terminate).toHaveBeenCalledOnce();
    expect(await pool.takeNext(new Set([0, 1, 2, 3, 4, 5, 6, 7]))).toEqual({ index: 0, result: null });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stops after three spawns when no worker accepts a photo', () => {
    const { pool, makeWorker } = harness(8, 4, worker => worker.postMessage.mockImplementation(() => { throw new Error('closed'); }));
    expect(makeWorker).toHaveBeenCalledTimes(3);
    expect(pool.stats().disposedForFailures).toBe(true);
  });

  it('counts only failures with no result between them', async () => {
    const { pool, spawned } = harness(7, 1);
    spawned[0]!.onerror!();
    spawned[1]!.onerror!();
    spawned[2]!.finish();
    spawned[2]!.onerror!();
    spawned[3]!.onerror!();
    expect(pool.stats()).toEqual({ replacedWorkers: 4, fallbackPhotos: 4, disposedForFailures: false });
    expect(spawned[4]!.ordinal).toBe(5);
    spawned[4]!.finish();
    expect(await pool.takeNext(new Set([2, 5]))).toMatchObject({ index: 2, result: { ordinal: 2 } });
    pool.dispose();
  });

  it('starts the deadline when the photo is posted, not while the review raster is read', async () => {
    let deliver = (_raster?: ProjectMethodKeepWork['reviewRaster']) => {};
    const { pool, spawned } = harness(1, 1, undefined, () => new Promise(done => { deliver = done; }));
    await vi.advanceTimersByTimeAsync(10 * deadline);
    expect(spawned[0]!.terminate).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    deliver();
    await vi.advanceTimersByTimeAsync(0);
    expect(spawned[0]!.postMessage).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(1);
    pool.dispose();
  });

  it('posts nothing to a worker that errored while the review raster was read', async () => {
    let deliver = (_raster?: ProjectMethodKeepWork['reviewRaster']) => {};
    const { pool, spawned } = harness(1, 1, undefined, () => new Promise(done => { deliver = done; }));
    spawned[0]!.onerror!();
    deliver();
    await vi.advanceTimersByTimeAsync(0);
    expect(spawned[0]!.postMessage).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    expect(await pool.takeNext(new Set([0]))).toEqual({ index: 0, result: null });
    pool.dispose();
  });

  it('allows a 12 MP photo three minutes', () => {
    expect(projectMethodKeepDeadlineMs(projectMethodKeepWorkingBytes(12_000_000))).toBe(180_000);
  });
});
