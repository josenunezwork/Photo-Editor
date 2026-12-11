// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';

import { useProjectBatchExportWorkflow } from './useProjectBatchExportWorkflow';
import { isExportFinishing } from './projectBatchExportPace';

const locks = vi.hoisted(() => [] as { acquire: ReturnType<typeof vi.fn>; release: ReturnType<typeof vi.fn> }[]);
vi.mock('@/lib/platform/runWakeLock', () => ({
  createRunWakeLock: () => {
    const lock = { acquire: vi.fn(), release: vi.fn() };
    locks.push(lock);
    return lock;
  },
}));

let clock = 0;
beforeEach(() => {
  clock = 1_000_000;
  locks.length = 0;
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const refs = (count: number): LibraryDocumentRef[] => Array.from({ length: count }, (_, index) => ({
  id: `photo-${index}`, title: `Photo ${index}`, addedAt: 1, width: 100, height: 100, thumbnail: null, layerCount: 1,
  source: { kind: 'snapshot', tileDocumentId: `snap-${index}`, fidelity: 'editable' },
}));
const file = () => new File(['x'], 'photo.png');

function setup(count: number) {
  const documents = refs(count);
  const project: LibraryProject = { id: 'cat', name: 'Catalogue', createdAt: 7, updatedAt: 7, documents };
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id,
    cullRequest: null, projectAutomationProjectId: null });
  return { project, documents, hook: renderHook(() => useProjectBatchExportWorkflow('detail', project.id)) };
}

/** Each photo takes 1.5 s of clock time; the photo at `holdAt` waits for the returned release. */
function pacedResolver(holdAt: number) {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const resolveFile = async (ref: LibraryDocumentRef) => {
    if (Number(ref.id.slice(6)) === holdAt) await gate;
    clock += 1_500;
    return file();
  };
  return { resolveFile, release: () => release() };
}

it('shows no pace until the floor, then a steady pace, and drops it when the export ends', async () => {
  const { project, documents, hook } = setup(300);
  const early = pacedResolver(2);
  let pending!: ReturnType<typeof hook.result.current.run>;
  act(() => { pending = hook.result.current.run(project, 'All photos', documents, { resolveFile: early.resolveFile, download: vi.fn() }, { current: () => true }); });
  await waitFor(() => expect(hook.result.current.view?.processed).toBe(2));
  expect(hook.result.current.view?.pace).toBeNull();
  hook.result.current.stop();
  await act(async () => { early.release(); await pending; });
  expect(hook.result.current.view?.phase).toBe('stopped');
  expect(hook.result.current.view?.pace).toBeNull();

  // A second attempt starts its own samples: the stopped attempt's readings do not count.
  const steady = pacedResolver(12);
  act(() => { pending = hook.result.current.run(project, 'All photos', documents, { resolveFile: steady.resolveFile, download: vi.fn() }, { current: () => true }); });
  await waitFor(() => expect(hook.result.current.view?.processed).toBe(12));
  const pace = hook.result.current.view?.pace;
  expect(pace).toBeTruthy();
  expect(isExportFinishing(pace)).toBe(false);
  if (!pace || isExportFinishing(pace)) throw new Error('expected a steady pace, not the finishing marker');
  expect(Math.round(pace.perMinute)).toBe(40);
  expect(Math.round(pace.secondsLeft / 60)).toBe(7);
  hook.result.current.stop();
  await waitFor(() => expect(hook.result.current.view?.phase).toBe('stopping'));
  expect(hook.result.current.view?.pace).toBeNull();
  await act(async () => { steady.release(); await pending; });
});

it('resets the estimate for a second attempt', async () => {
  const { project, documents, hook } = setup(40);
  const first = pacedResolver(10);
  let pending!: ReturnType<typeof hook.result.current.run>;
  act(() => { pending = hook.result.current.run(project, 'All photos', documents, { resolveFile: first.resolveFile, download: vi.fn() }, { current: () => true }); });
  await waitFor(() => expect(hook.result.current.view?.pace).not.toBeNull());
  hook.result.current.stop();
  await act(async () => { first.release(); await pending; });
  hook.result.current.dismiss();
  const second = pacedResolver(1);
  act(() => { pending = hook.result.current.run(project, 'All photos', documents, { resolveFile: second.resolveFile, download: vi.fn() }, { current: () => true }); });
  await waitFor(() => expect(hook.result.current.view?.processed).toBe(1));
  expect(hook.result.current.view?.pace).toBeNull();
  hook.result.current.stop();
  await act(async () => { second.release(); await pending; });
});

it('holds the screen awake once per attempt and lets go when it completes', async () => {
  const { project, documents, hook } = setup(3);
  await act(async () => { await hook.result.current.run(project, 'All photos', documents, { resolveFile: async () => file(), download: vi.fn() }, { current: () => true }); });
  expect(hook.result.current.view?.phase).toBe('completed');
  expect(locks).toHaveLength(1);
  expect(locks[0]!.acquire).toHaveBeenCalledTimes(1);
  expect(locks[0]!.release).toHaveBeenCalled();
  await act(async () => { await hook.result.current.run(project, 'All photos', documents, { resolveFile: async () => file(), download: vi.fn() }, { current: () => true }); });
  expect(locks).toHaveLength(2);
  expect(locks[1]!.acquire).toHaveBeenCalledTimes(1);
  expect(locks[1]!.release).toHaveBeenCalled();
});

it('holds the lock while stopping and lets go once stopped', async () => {
  const { project, documents, hook } = setup(5);
  const held = pacedResolver(1);
  let pending!: ReturnType<typeof hook.result.current.run>;
  act(() => { pending = hook.result.current.run(project, 'All photos', documents, { resolveFile: held.resolveFile, download: vi.fn() }, { current: () => true }); });
  await waitFor(() => expect(hook.result.current.view?.processed).toBe(1));
  act(() => { hook.result.current.stop(); });
  expect(hook.result.current.view?.phase).toBe('stopping');
  expect(locks[0]!.acquire).toHaveBeenCalledTimes(1);
  expect(locks[0]!.release).not.toHaveBeenCalled();
  await act(async () => { held.release(); await pending; });
  expect(hook.result.current.view?.phase).toBe('stopped');
  expect(locks[0]!.release).toHaveBeenCalled();
});

it('lets go when the export ends unconfirmed', async () => {
  const { project, documents, hook } = setup(3);
  await act(async () => {
    await hook.result.current.run(project, 'All photos', documents, { resolveFile: async () => file(), download: vi.fn() },
      { current: () => true }, done => { if (done === 2) throw new Error('lost'); });
  });
  expect(hook.result.current.view?.phase).toBe('unconfirmed');
  expect(locks[0]!.acquire).toHaveBeenCalledTimes(1);
  expect(locks[0]!.release).toHaveBeenCalled();
});

it('lets go at once when the view unmounts mid-export', async () => {
  const { project, documents, hook } = setup(5);
  const held = pacedResolver(1);
  let pending!: ReturnType<typeof hook.result.current.run>;
  act(() => { pending = hook.result.current.run(project, 'All photos', documents, { resolveFile: held.resolveFile, download: vi.fn() }, { current: () => true }); });
  await waitFor(() => expect(hook.result.current.view?.processed).toBe(1));
  expect(locks[0]!.release).not.toHaveBeenCalled();
  hook.unmount();
  expect(locks[0]!.release).toHaveBeenCalled();
  held.release();
  await pending;
});
