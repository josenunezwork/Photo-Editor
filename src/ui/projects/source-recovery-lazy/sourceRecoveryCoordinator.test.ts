import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { registerProjectSyncBackend, useLibraryStore, type ProjectSyncBackend, type ProjectSourceRecoveryOutcome } from '@/state/libraryStore';
import { createSourceRecoveryController } from './sourceRecoveryCoordinator';
import { SOURCE_RECOVERY_COPY as COPY } from './sourceRecoveryCopy';

const initialLibrary = useLibraryStore.getState();
function placeholder(id: string, reason: 'remote-pending' | 'remote-handle' = 'remote-pending'): LibraryDocumentRef {
  return { id, title: id, width: 4, height: 3, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'placeholder', reason } };
}
const project: LibraryProject = { id: 'project', name: 'Project', createdAt: 1, updatedAt: 2,
  documents: [placeholder('first'), placeholder('second'), placeholder('device', 'remote-handle')] };
function backend(): ProjectSyncBackend {
  return { canMutateCloud: true, refresh: vi.fn(async () => {}), enableBackup: vi.fn(async () => {}),
    disableBackup: vi.fn(async () => {}), backupNow: vi.fn(async () => {}), downloadRemoteProject: vi.fn(async () => {}),
    downloadRemoteDocument: vi.fn(async () => {}), recoverRemoteDocument: vi.fn(async (): Promise<ProjectSourceRecoveryOutcome> => ({ status: 'refused' })),
    deleteRemoteProject: vi.fn(async () => {}), deleteLocalAndCloudProject: vi.fn(async () => {}), invalidateForAuthChange: vi.fn() };
}
function setup(recovery: ProjectSyncBackend['recoverRemoteDocument']) {
  const registered = { ...backend(), recoverRemoteDocument: recovery };
  registerProjectSyncBackend(registered);
  const release = vi.fn();
  const open = vi.fn();
  const controller = createSourceRecoveryController({ projectId: project.id, backend: registered,
    current: () => true, release, open });
  return { registered, release, open, controller };
}
beforeEach(() => useLibraryStore.setState({ projects: [project], syncBusy: {} }));
afterEach(() => { registerProjectSyncBackend(null); useLibraryStore.setState(initialLibrary, true); });

describe('reviewed source recovery scheduling', () => {
  it('stops after the admitted file, retains uncertainty and requires fresh review for unstarted files', async () => {
    let resolve!: (value: ProjectSourceRecoveryOutcome) => void;
    const transfer = new Promise<ProjectSourceRecoveryOutcome>(done => { resolve = done; });
    const recover = vi.fn<ProjectSyncBackend['recoverRemoteDocument']>().mockReturnValueOnce(transfer);
    const { controller, open } = setup(recover);
    const shown = controller.getSnapshot();
    expect(shown.rows.map(row => [row.target.id, row.selected, row.status])).toEqual([
      ['first', true, 'ready'], ['second', true, 'ready'], ['device', false, 'device'],
    ]);
    const running = controller.run(shown);
    expect(recover).toHaveBeenCalledExactlyOnceWith(project.id, 'first');
    controller.stop();
    resolve({ status: 'uncertain', tileDocumentId: 'attached-first' });
    await running;
    expect(controller.getSnapshot().rows.map(row => row.status)).toEqual(['uncertain', 'unstarted', 'device']);
    controller.open(controller.getSnapshot(), 'first');
    expect(open).not.toHaveBeenCalled();
    controller.review();
    expect(controller.getSnapshot().rows.map(row => row.status)).toEqual(['uncertain', 'ready', 'device']);
    expect(controller.getSnapshot().rows[0].outcome).toEqual({ status: 'uncertain', tileDocumentId: 'attached-first' });
    expect(recover).toHaveBeenCalledTimes(1);
    controller.dispose();
  });

  it('counts only the sources being recovered in the progress line', async () => {
    let resolve!: (value: ProjectSourceRecoveryOutcome) => void;
    const transfer = new Promise<ProjectSourceRecoveryOutcome>(done => { resolve = done; });
    const recover = vi.fn<ProjectSyncBackend['recoverRemoteDocument']>().mockReturnValueOnce(transfer);
    const { controller } = setup(recover);
    controller.toggle(controller.getSnapshot(), 'first');
    const running = controller.run(controller.getSnapshot());
    expect(recover).toHaveBeenCalledExactlyOnceWith(project.id, 'second');
    expect(controller.getSnapshot().message).toBe(COPY.progress('second', 1, 1));
    resolve({ status: 'confirmed', tileDocumentId: 'attached-second' });
    await running;
    controller.dispose();
  });

  it('holds release through an admitted transfer after departure and starts no next transfer', async () => {
    let resolve!: (value: ProjectSourceRecoveryOutcome) => void;
    const transfer = new Promise<ProjectSourceRecoveryOutcome>(done => { resolve = done; });
    const recover = vi.fn<ProjectSyncBackend['recoverRemoteDocument']>().mockReturnValueOnce(transfer);
    const { controller, release } = setup(recover);
    const running = controller.run(controller.getSnapshot());
    controller.dispose();
    expect(release).not.toHaveBeenCalled();
    resolve({ status: 'confirmed', tileDocumentId: 'attached-first' });
    await running;
    expect(release).toHaveBeenCalledTimes(1);
    expect(recover).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot().rows).toEqual([]);
  });

  it('refuses changed metadata at dispatch and retires a replaced backend', async () => {
    const recover = vi.fn<ProjectSyncBackend['recoverRemoteDocument']>().mockResolvedValue({ status: 'refused' });
    const { controller } = setup(recover);
    const captured = controller.getSnapshot();
    useLibraryStore.setState({ projects: [{ ...project, documents: project.documents.map(ref => ({ ...ref, addedAt: 99 })) }] });
    await controller.run(captured);
    expect(recover).not.toHaveBeenCalled();
    expect(controller.getSnapshot().rows.slice(0, 2).map(row => row.status)).toEqual(['refused', 'refused']);
    registerProjectSyncBackend(backend());
    controller.review();
    await controller.run(controller.getSnapshot());
    expect(recover).not.toHaveBeenCalled();
    controller.dispose();
  });

  it('opens only separately confirmed exact local attachment and never automatically', async () => {
    const recover = vi.fn<ProjectSyncBackend['recoverRemoteDocument']>().mockImplementation(async (_id, documentId) => {
      useLibraryStore.setState({ projects: [{ ...project, documents: project.documents.map(ref => ref.id === documentId
        ? { ...ref, source: { kind: 'snapshot', tileDocumentId: `local-${documentId}` } } : ref) }] });
      return { status: 'confirmed', tileDocumentId: `local-${documentId}` };
    });
    const { controller, open } = setup(recover);
    const review = controller.getSnapshot();
    controller.toggle(review, 'second');
    await controller.run(controller.getSnapshot());
    expect(open).not.toHaveBeenCalled();
    controller.open(controller.getSnapshot(), 'first');
    expect(open).toHaveBeenCalledExactlyOnceWith('first', 'local-first');
    useLibraryStore.setState({ projects: [{ ...project, documents: [{ ...project.documents[0],
      source: { kind: 'snapshot', tileDocumentId: 'replacement' } }] }] });
    controller.open(controller.getSnapshot(), 'first');
    expect(open).toHaveBeenCalledTimes(1);
    controller.dispose();
  });
});
