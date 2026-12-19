// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryProject } from './types';

const ports = vi.hoisted(() => ({
  load: vi.fn(), read: vi.fn(), prune: vi.fn(), invalidate: vi.fn(), write: vi.fn(),
  noteInput: vi.fn(), subscribe: vi.fn(),
}));
vi.mock('./libraryDb', () => ({ loadProjectStrict: ports.load }));
vi.mock('./libraryNotifications', () => ({ subscribeLibraryChanges: ports.subscribe }));
vi.mock('./projectPhotoPrepStore', () => ({
  projectPhotoPrepKey: (_projectId: string, ref: { id: string }) => ref.id,
  pruneProjectPhotoPrep: ports.prune,
  invalidateProjectPhotoPrep: ports.invalidate,
  readValidPhotoPreps: ports.read,
  deleteProjectPrep: vi.fn(),
  writeProjectPhotoPrep: ports.write,
}));
vi.mock('@/lib/shell/askIdleScheduler', () => ({
  isAskInputPending: () => false, shouldYieldAskSlice: () => false, noteAskUserInput: ports.noteInput,
}));

import { pendingProjectPhotoPrepCount, projectPhotoPrepPoolSize, startProjectIdlePrep, type ProjectIdlePrep } from './projectPhotoPrepScheduler';
import type { ProjectPhotoPrepRequest } from './projectPhotoPrep.worker';

const project: LibraryProject = { id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: ['first', 'visible', 'last'].map(id => ({
  id, title: id, width: 100, height: 100, thumbnail: null, layerCount: 1, addedAt: 1,
  source: { kind: 'snapshot' as const, tileDocumentId: id },
})) };

class TestWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  postMessage = vi.fn<(request: ProjectPhotoPrepRequest) => void>();
  terminate = vi.fn();
}
let prep: ProjectIdlePrep | undefined;
let visibility: DocumentVisibilityState;
let workers: TestWorker[];
let cores = 4;

function start(blocked = false) {
  prep = startProjectIdlePrep(project, {
    blocked, visiblePhotoIds: () => ['visible'],
    workerFactory: () => {
      const worker = new TestWorker();
      workers.push(worker);
      return worker as unknown as Worker;
    },
  });
  return prep;
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  vi.stubGlobal('requestIdleCallback', undefined);
  cores = 4;
  vi.spyOn(navigator, 'hardwareConcurrency', 'get').mockImplementation(() => cores);
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  workers = [];
  ports.subscribe.mockReturnValue(vi.fn());
  ports.load.mockResolvedValue(project);
  ports.read.mockResolvedValue(new Map());
});
afterEach(() => {
  prep?.stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('project photo idle preparation', () => {
  it.each(['keydown', 'pointerdown', 'wheel', 'touchstart'])('keeps an already-started worker on %s and pauses new dispatches for the 300 ms cooldown', async event => {
    start();
    await vi.advanceTimersByTimeAsync(100);
    const worker = workers[0]!;
    expect(worker.postMessage).toHaveBeenCalledWith(expect.objectContaining({ ref: project.documents[1] }));
    const inFlightHandler = worker.onmessage!;
    document.dispatchEvent(new Event(event));
    // Already-started worker is NOT terminated on user input.
    expect(worker.terminate).not.toHaveBeenCalled();
    expect(ports.noteInput).toHaveBeenCalledOnce();
    // In-flight photo finishes during the cooldown: its result IS saved, and no next photo is dispatched yet.
    inFlightHandler({ data: { kind: 'ok', preparation: { witness: {} } } });
    await vi.advanceTimersByTimeAsync(299);
    expect(ports.write).toHaveBeenCalledTimes(1);
    expect(worker.postMessage).toHaveBeenCalledTimes(1);
    expect(workers).toHaveLength(1);
    // After the 300 ms cooldown elapses, the next photo dispatches on the warm worker.
    await vi.advanceTimersByTimeAsync(60);
    expect(workers).toHaveLength(1);
    expect(worker.postMessage).toHaveBeenCalledTimes(2);
    expect(worker.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ ref: project.documents[0] }));
  });

  it('retires idle workers and leaves no timer when the last in-flight photo finishes during an input cooldown', async () => {
    const single: LibraryProject = { ...project, documents: [project.documents[0]!] };
    ports.load.mockResolvedValue(single);
    start();
    await vi.advanceTimersByTimeAsync(100);
    const worker = workers[0]!;
    document.dispatchEvent(new Event('keydown'));
    expect(worker.terminate).not.toHaveBeenCalled();
    worker.onmessage!({ data: { kind: 'ok', preparation: { witness: {} } } });
    await vi.advanceTimersByTimeAsync(0);
    expect(ports.write).toHaveBeenCalledOnce();
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('parks for an Apply or editor visit and hides while the page is not visible, discarding raced replies', async () => {
    const controller = start();
    await vi.advanceTimersByTimeAsync(100);
    const raced = workers[0]!.onmessage!;
    controller.setBlocked(true);
    expect(workers[0]?.terminate).toHaveBeenCalledOnce();
    // Guard: a raced reply from a terminated worker must never write to IndexedDB.
    raced({ data: { kind: 'ok', preparation: { witness: {} } } });
    await vi.advanceTimersByTimeAsync(900);
    expect(ports.write).not.toHaveBeenCalled();
    expect(workers).toHaveLength(1);
    controller.setBlocked(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(workers).toHaveLength(2);
    // Preempted visible photo was restored to the front of the queue and retried first.
    expect(workers[1]!.postMessage).toHaveBeenCalledWith(expect.objectContaining({ ref: project.documents[1] }));

    visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(workers[1]?.terminate).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(900);
    expect(workers).toHaveLength(2);
    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(100);
    expect(workers).toHaveLength(3);
  });

  it('sizes the idle worker pool to min(4, max(1, floor(cores/4))) and caps to 2 above 12 MP', () => {
    expect(projectPhotoPrepPoolSize(4_000_000, 2)).toBe(1);
    expect(projectPhotoPrepPoolSize(4_000_000, 4)).toBe(1);
    expect(projectPhotoPrepPoolSize(4_000_000, 8)).toBe(2);
    expect(projectPhotoPrepPoolSize(4_000_000, 12)).toBe(3);
    expect(projectPhotoPrepPoolSize(4_000_000, 16)).toBe(4);
    expect(projectPhotoPrepPoolSize(4_000_000, 30)).toBe(4);
    expect(projectPhotoPrepPoolSize(12_000_000, 30)).toBe(4);
    expect(projectPhotoPrepPoolSize(12_000_001, 30)).toBe(2);
    expect(projectPhotoPrepPoolSize(24_000_000, 30)).toBe(2);
    expect(projectPhotoPrepPoolSize(24_000_000, 4)).toBe(1);
  });

  it('runs up to 4 workers in parallel for <=12 MP photos and caps to 2 workers for >12 MP photos', async () => {
    cores = 16;
    const makeDocs = (count: number, width: number, height: number): LibraryProject => ({
      ...project,
      documents: Array.from({ length: count }, (_, i) => ({
        id: `p${i}`, title: `p${i}`, width, height, thumbnail: null, layerCount: 1, addedAt: 1,
        source: { kind: 'snapshot' as const, tileDocumentId: `p${i}` },
      })),
    });

    // 1. 8 photos at 4 MP (2000x2000) -> 4 concurrent workers, reused across all 8, all retired on completion.
    const smallProject = makeDocs(8, 2000, 2000);
    ports.load.mockResolvedValue(smallProject);
    const inFlightSmall: Array<() => void> = [];
    let peakSmall = 0;
    prep = startProjectIdlePrep(smallProject, {
      visiblePhotoIds: () => [],
      workerFactory: () => {
        const w = new TestWorker();
        workers.push(w);
        w.postMessage.mockImplementation(() => {
          inFlightSmall.push(() => w.onmessage?.({ data: { kind: 'ok', preparation: { witness: {} } } }));
          peakSmall = Math.max(peakSmall, inFlightSmall.length);
        });
        return w as unknown as Worker;
      },
    });
    await vi.advanceTimersByTimeAsync(100);
    expect(peakSmall).toBe(4);
    expect(workers).toHaveLength(4);
    expect(pendingProjectPhotoPrepCount()).toBe(8);
    // Drain batch 1, then batch 2; workers are reused without spawning a 5th.
    while (inFlightSmall.length) inFlightSmall.shift()!();
    await vi.advanceTimersByTimeAsync(100);
    expect(workers).toHaveLength(4);
    expect(inFlightSmall).toHaveLength(4);
    while (inFlightSmall.length) inFlightSmall.shift()!();
    await vi.advanceTimersByTimeAsync(100);
    expect(ports.write).toHaveBeenCalledTimes(8);
    expect(workers.every(w => w.terminate.mock.calls.length === 1)).toBe(true);
    expect(pendingProjectPhotoPrepCount()).toBe(0);
    prep.stop();

    // 2. 6 photos at 24 MP (6000x4000) -> capped to 2 concurrent workers.
    workers = [];
    ports.write.mockClear();
    const largeProject = makeDocs(6, 6000, 4000);
    ports.load.mockResolvedValue(largeProject);
    const inFlightLarge: Array<() => void> = [];
    let peakLarge = 0;
    prep = startProjectIdlePrep(largeProject, {
      visiblePhotoIds: () => [],
      workerFactory: () => {
        const w = new TestWorker();
        workers.push(w);
        w.postMessage.mockImplementation(() => {
          inFlightLarge.push(() => w.onmessage?.({ data: { kind: 'ok', preparation: { witness: {} } } }));
          peakLarge = Math.max(peakLarge, inFlightLarge.length);
        });
        return w as unknown as Worker;
      },
    });
    await vi.advanceTimersByTimeAsync(100);
    expect(peakLarge).toBe(2);
    expect(workers).toHaveLength(2);
    for (let round = 0; round < 3; round++) {
      while (inFlightLarge.length) inFlightLarge.shift()!();
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(workers).toHaveLength(2);
    expect(ports.write).toHaveBeenCalledTimes(6);
    expect(workers.every(w => w.terminate.mock.calls.length === 1)).toBe(true);
  });

  it('recovers cleanly when blocked between two concurrent photo writes: first stays saved, second resumes', async () => {
    cores = 16;
    const two: LibraryProject = { ...project, documents: project.documents.slice(0, 2) };
    ports.load.mockResolvedValue(two);
    const handlers = new Map<string, () => void>();
    const written: string[] = [];
    ports.write.mockImplementation(async (_proj: unknown, ref: { id: string }) => {
      written.push(ref.id);
      return true;
    });
    prep = startProjectIdlePrep(two, {
      visiblePhotoIds: () => [],
      workerFactory: () => {
        const w = new TestWorker();
        workers.push(w);
        w.postMessage.mockImplementation(req => {
          handlers.set(req.ref.id, () => w.onmessage?.({ data: { kind: 'ok', preparation: { witness: {} } } }));
        });
        return w as unknown as Worker;
      },
    });
    await vi.advanceTimersByTimeAsync(100);
    expect(handlers.size).toBe(2);
    // Photo 1 finishes and commits; before photo 2 replies, Apply blocks the scheduler.
    handlers.get('first')!();
    await vi.advanceTimersByTimeAsync(0);
    expect(written).toEqual(['first']);
    prep.setBlocked(true);
    // Raced reply for photo 2 after block is discarded.
    handlers.get('visible')!();
    await vi.advanceTimersByTimeAsync(100);
    expect(written).toEqual(['first']);
    // Unblock: only photo 2 is re-dispatched and completes.
    handlers.clear();
    prep.setBlocked(false);
    await vi.advanceTimersByTimeAsync(100);
    expect([...handlers.keys()]).toEqual(['visible']);
    handlers.get('visible')!();
    await vi.advanceTimersByTimeAsync(100);
    expect(written).toEqual(['first', 'visible']);
  });

  it('counts remaining work for test tooling: a due refresh, then queued photos; 0 while parked or stopped', async () => {
    expect(pendingProjectPhotoPrepCount()).toBe(0);
    const controller = start();
    expect(pendingProjectPhotoPrepCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(pendingProjectPhotoPrepCount()).toBe(3);
    workers[0]!.onmessage!({ data: { kind: 'skipped', reason: 'unreadable' } });
    await vi.advanceTimersByTimeAsync(0);
    expect(pendingProjectPhotoPrepCount()).toBe(2);
    controller.setBlocked(true);
    expect(pendingProjectPhotoPrepCount()).toBe(0);
    controller.setBlocked(false);
    expect(pendingProjectPhotoPrepCount()).toBe(2);
    controller.stop();
    expect(pendingProjectPhotoPrepCount()).toBe(0);
  });

  it('still invalidates a changed head while parked for Keep and Undo', async () => {
    start(true);
    const notify = ports.subscribe.mock.calls[0]![0] as (change: { kind: string; projectId: string; photoId: string }) => void;
    notify({ kind: 'photo-head-changed', projectId: project.id, photoId: 'first' });
    await vi.advanceTimersByTimeAsync(100);
    expect(ports.invalidate).toHaveBeenCalledWith(project.id, project.createdAt, 'first');
    expect(workers).toHaveLength(0);
  });

  describe('worker lifetime', () => {
    type Script = (request: ProjectPhotoPrepRequest, worker: TestWorker) => unknown | 'error' | 'hang';
    const photos = (kinds: readonly ('handle' | 'snapshot')[]) => ({
      ...project,
      documents: kinds.map((kind, index) => ({
        id: `p${index}`, title: `p${index}`, width: 100, height: 100, thumbnail: null, layerCount: 1, addedAt: 1,
        source: kind === 'handle' ? { kind, handle: {} as FileSystemFileHandle } : { kind, tileDocumentId: `p${index}` },
      })) as LibraryProject['documents'],
    });
    function run(target: LibraryProject, script: Script) {
      ports.load.mockResolvedValue(target);
      const requests: string[] = [];
      prep = startProjectIdlePrep(target, {
        visiblePhotoIds: () => [],
        workerFactory: () => {
          const worker = new TestWorker();
          workers.push(worker);
          worker.postMessage.mockImplementation(request => {
            requests.push(request.ref.id);
            queueMicrotask(() => {
              const reply = script(request, worker);
              if (reply === 'hang') return;
              if (reply === 'error') (worker as unknown as { onerror: (e: unknown) => void }).onerror({ preventDefault() {} });
              else worker.onmessage?.({ data: reply });
            });
          });
          return worker as unknown as Worker;
        },
      });
      return requests;
    }
    const ok = { kind: 'ok', preparation: { witness: {} } };
    const noAccess = { kind: 'skipped', reason: 'no-access' };

    it('keeps one worker and stops sending handle photos after the first no-access', async () => {
      const requests = run(photos(Array(20).fill('handle')), () => noAccess);
      await vi.advanceTimersByTimeAsync(5000);
      expect(workers).toHaveLength(1);
      expect(requests).toEqual(['p0']);
    });

    it('keeps one worker through unreadable photos and still prepares the snapshot photos', async () => {
      const unreadable = new Set(['p0', 'p2', 'p4']);
      const requests = run(photos(Array(8).fill('snapshot')), request => unreadable.has(request.ref.id)
        ? { kind: 'skipped', reason: 'unreadable' } : ok);
      await vi.advanceTimersByTimeAsync(5000);
      expect(workers).toHaveLength(1);
      expect(requests).toHaveLength(8);
      expect(ports.write).toHaveBeenCalledTimes(5);
    });

    it('treats the legacy null reply as unreadable without retiring the worker', async () => {
      run(photos(['snapshot', 'snapshot']), () => null);
      await vi.advanceTimersByTimeAsync(2000);
      expect(workers).toHaveLength(1);
      expect(ports.write).not.toHaveBeenCalled();
    });

    it('accepts a legacy bare preparation reply', async () => {
      run(photos(['snapshot']), () => ({ preparation: { witness: {} } }));
      await vi.advanceTimersByTimeAsync(2000);
      expect(ports.write).toHaveBeenCalledOnce();
    });

    it('retires a worker that errors and creates exactly one replacement', async () => {
      const requests = run(photos(['snapshot', 'snapshot', 'snapshot']), request => request.ref.id === 'p1' ? 'error' : ok);
      await vi.advanceTimersByTimeAsync(5000);
      expect(requests).toEqual(['p0', 'p1', 'p2']);
      expect(workers).toHaveLength(2);
      expect(workers[0]!.terminate).toHaveBeenCalledOnce();
      expect(ports.write).toHaveBeenCalledTimes(2);
    });

    it('retires a hung worker after the request timeout, skips the photo, continues, and leaves no timer after stop', async () => {
      const requests = run(photos(['snapshot', 'snapshot']), request => request.ref.id === 'p0' ? 'hang' : ok);
      await vi.advanceTimersByTimeAsync(100);
      expect(requests).toEqual(['p0']);
      await vi.advanceTimersByTimeAsync(30_000);
      await vi.advanceTimersByTimeAsync(500);
      expect(workers).toHaveLength(2);
      expect(workers[0]!.terminate).toHaveBeenCalledOnce();
      expect(requests).toEqual(['p0', 'p1']);
      expect(ports.write).toHaveBeenCalledOnce();
      prep!.stop();
      expect(vi.getTimerCount()).toBe(0);
    });

    it('leaves no request timer after stop mid-request', async () => {
      run(photos(['snapshot']), () => 'hang');
      await vi.advanceTimersByTimeAsync(100);
      prep!.stop();
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});

describe('too-large skip does not confirm handle access', () => {
  it('sends one permission probe on an ungranted handle project even when the first photo is too large', async () => {
    cores = 16;
    const target: LibraryProject = { ...project, documents: Array.from({ length: 20 }, (_, i) => ({
      id: `p${i}`, title: `p${i}`, width: i === 0 ? 9000 : 100, height: i === 0 ? 8000 : 100, thumbnail: null, layerCount: 1, addedAt: 1,
      source: { kind: 'handle' as const, handle: {} as FileSystemFileHandle },
    })) };
    ports.load.mockResolvedValue(target);
    const requests: string[] = [];
    prep = startProjectIdlePrep(target, { visiblePhotoIds: () => [], workerFactory: () => {
      const worker = new TestWorker();
      worker.postMessage.mockImplementation(r => { requests.push(r.ref.id); queueMicrotask(() => worker.onmessage?.({ data:
        r.ref.width * r.ref.height > 64_000_000 ? { kind: 'skipped', reason: 'too-large' } : { kind: 'skipped', reason: 'no-access' } })); });
      return worker as unknown as Worker;
    } });
    await vi.advanceTimersByTimeAsync(5000);
    expect(requests).toEqual(['p0', 'p1']);
  });
});

describe('500-photo handle project does not re-queue thumbnail-evicted prepared photos', () => {
  it('dispatches 0 worker jobs on a library metadata edit when all 500 handle photos already have valid prep', async () => {
    const count = 500;
    const docs = Array.from({ length: count }, (_, i) => ({
      id: `h${i}`, title: `h${i}`, width: 2000, height: 2000, thumbnail: null, layerCount: 1, addedAt: 1,
      source: { kind: 'handle' as const, handle: { name: `h${i}.jpg` } as FileSystemFileHandle },
    }));
    const largeProject: LibraryProject = { ...project, documents: docs };
    ports.load.mockResolvedValue(largeProject);
    // All 500 photos already have valid prep in IndexedDB, while none (or only 128) are in the thumbnail LRU.
    ports.read.mockResolvedValue(new Map(docs.map(doc => [doc.id, { witness: {} }])));

    const dispatched: string[] = [];
    prep = startProjectIdlePrep(largeProject, {
      visiblePhotoIds: () => docs.slice(0, 20).map(d => d.id),
      workerFactory: () => {
        const w = new TestWorker();
        workers.push(w);
        w.postMessage.mockImplementation(req => { dispatched.push(req.ref.id); });
        return w as unknown as Worker;
      },
    });
    await vi.advanceTimersByTimeAsync(500);
    expect(dispatched).toHaveLength(0);
    expect(workers).toHaveLength(0);

    // Simulate rating/flagging a photo (fires subscribeLibraryChanges).
    const notify = ports.subscribe.mock.calls[0]![0] as (change: { kind: string; projectId: string }) => void;
    notify({ kind: 'project-updated', projectId: largeProject.id });
    await vi.advanceTimersByTimeAsync(500);
    expect(dispatched).toHaveLength(0);
    expect(workers).toHaveLength(0);
    expect(pendingProjectPhotoPrepCount()).toBe(0);
  });
});
