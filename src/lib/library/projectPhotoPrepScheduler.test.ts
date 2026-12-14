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

import { pendingProjectPhotoPrepCount, startProjectIdlePrep, type ProjectIdlePrep } from './projectPhotoPrepScheduler';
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
  it.each(['keydown', 'pointerdown', 'wheel', 'touchstart'])('preempts on %s and waits 300 ms before starting the visible photo again', async event => {
    start();
    await vi.advanceTimersByTimeAsync(100);
    const worker = workers[0]!;
    expect(worker.postMessage).toHaveBeenCalledWith(expect.objectContaining({ ref: project.documents[1] }));
    const raced = worker.onmessage!;
    document.dispatchEvent(new Event(event));
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(ports.noteInput).toHaveBeenCalledOnce();
    raced({ data: { preparation: {} } });
    await vi.advanceTimersByTimeAsync(299);
    expect(workers).toHaveLength(1);
    expect(ports.write).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60);
    expect(workers).toHaveLength(2);
    expect(workers[1]!.postMessage).toHaveBeenCalledWith(expect.objectContaining({ ref: project.documents[1] }));
  });

  it('parks for an Apply or editor visit and hides while the page is not visible', async () => {
    const controller = start();
    await vi.advanceTimersByTimeAsync(100);
    controller.setBlocked(true);
    expect(workers[0]?.terminate).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(900);
    expect(workers).toHaveLength(1);
    controller.setBlocked(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(workers).toHaveLength(2);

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
