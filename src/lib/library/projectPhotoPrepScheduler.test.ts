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

import { startProjectIdlePrep, type ProjectIdlePrep } from './projectPhotoPrepScheduler';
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

  it('still invalidates a changed head while parked for Keep and Undo', async () => {
    start(true);
    const notify = ports.subscribe.mock.calls[0]![0] as (change: { kind: string; projectId: string; photoId: string }) => void;
    notify({ kind: 'photo-head-changed', projectId: project.id, photoId: 'first' });
    await vi.advanceTimersByTimeAsync(100);
    expect(ports.invalidate).toHaveBeenCalledWith(project.id, project.createdAt, 'first');
    expect(workers).toHaveLength(0);
  });
});
