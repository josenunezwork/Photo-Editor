// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { ProjectExportWriter } from '@/lib/library/batchExport';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';

import { projectBatchExportPendingLine } from './ProjectBatchExportStatus';
import { isExportFinishing } from './projectBatchExportPace';
import { useProjectBatchExportWorkflow } from './useProjectBatchExportWorkflow';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const refs = (count: number): LibraryDocumentRef[] => Array.from({ length: count }, (_, index) => ({
  id: `photo-${index}`, title: `Photo ${index}`, addedAt: 1, width: 100, height: 100, thumbnail: null, layerCount: 1,
  source: { kind: 'snapshot', tileDocumentId: `snap-${index}`, fidelity: 'editable' },
}));

function setup(count: number) {
  const documents = refs(count);
  const project: LibraryProject = { id: 'cat', name: 'Catalogue', createdAt: 7, updatedAt: 7, documents };
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id,
    cullRequest: null, projectAutomationProjectId: null });
  return { project, documents, hook: renderHook(() => useProjectBatchExportWorkflow('detail', project.id)) };
}

/** A ZIP writer whose finish waits for the test; it records whether it was allowed to publish. */
function zipDeps(kind: 'zip' | 'folder' = 'zip') {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const download = vi.fn();
  const writer: ProjectExportWriter = {
    write: async () => true,
    finish: async canPublish => { await gate; if (!await canPublish()) return false; download(); return true; },
  };
  return { release, download, deps: { resolveFile: async () => new File(['x'], 'p.png'), delivery: { kind, open: async () => writer } } };
}

it('shows the saving line, with no pace, while the ZIP is finishing, then the result', async () => {
  const { project, documents, hook } = setup(3);
  const zip = zipDeps();
  let pending!: ReturnType<typeof hook.result.current.run>;
  act(() => { pending = hook.result.current.run(project, 'All photos', documents, zip.deps, { current: () => true }); });
  await waitFor(() => expect(isExportFinishing(hook.result.current.view?.pace)).toBe(true));
  const view = hook.result.current.view!;
  expect(view.phase).toBe('running');
  expect(view.pace).toEqual({ finishing: 'zip' });
  expect(projectBatchExportPendingLine(view, false)).toBe('All 3 photos prepared · saving the ZIP…');
  expect(projectBatchExportPendingLine(view, false)).not.toMatch(/left|a minute/);
  await act(async () => { zip.release(); await pending; });
  expect(hook.result.current.view?.phase).toBe('completed');
  expect(hook.result.current.view?.pace).toBeNull();
  expect(zip.download).toHaveBeenCalledTimes(1);
});

it('says finishing the folder for a folder export', async () => {
  const { project, documents, hook } = setup(3);
  const folder = zipDeps('folder');
  let pending!: ReturnType<typeof hook.result.current.run>;
  act(() => { pending = hook.result.current.run(project, 'All photos', documents, folder.deps, { current: () => true }); });
  await waitFor(() => expect(isExportFinishing(hook.result.current.view?.pace)).toBe(true));
  expect(projectBatchExportPendingLine(hook.result.current.view!, true)).toBe('All 3 photos prepared · finishing the folder…');
  await act(async () => { folder.release(); await pending; });
  expect(hook.result.current.view?.pace).toBeNull();
});

it('Stop during finishing ends stopped with no download', async () => {
  const { project, documents, hook } = setup(3);
  const zip = zipDeps();
  let pending!: ReturnType<typeof hook.result.current.run>;
  act(() => { pending = hook.result.current.run(project, 'All photos', documents, zip.deps, { current: () => true }); });
  await waitFor(() => expect(isExportFinishing(hook.result.current.view?.pace)).toBe(true));
  act(() => { hook.result.current.stop(); });
  expect(hook.result.current.view?.phase).toBe('stopping');
  expect(hook.result.current.view?.pace).toBeNull();
  await act(async () => { zip.release(); await pending; });
  expect(hook.result.current.view?.phase).toBe('stopped');
  expect(hook.result.current.view?.pace).toBeNull();
  expect(zip.download).not.toHaveBeenCalled();
});

it('downloads delivery never shows finishing', async () => {
  const { project, documents, hook } = setup(3);
  const seen: unknown[] = [];
  await act(async () => {
    await hook.result.current.run(project, 'All photos', documents,
      { resolveFile: async () => new File(['x'], 'p.png'), download: vi.fn() }, { current: () => true }, () => seen.push(hook.result.current.view?.pace));
  });
  expect(hook.result.current.view?.phase).toBe('completed');
  expect(seen.some(isExportFinishing)).toBe(false);
});

it('a stopped ZIP that fails during finishing still ends with the normal result view', async () => {
  const { project, documents, hook } = setup(3);
  const deps = { resolveFile: async () => new File(['x'], 'p.png'), delivery: { kind: 'zip' as const, open: async () => ({
    write: async () => true, finish: async () => { throw new Error('disk full'); } }) } };
  await act(async () => { await hook.result.current.run(project, 'All photos', documents, deps, { current: () => true }); });
  expect(hook.result.current.view?.phase).toBe('completed');
  expect(hook.result.current.view?.pace).toBeNull();
  expect(hook.result.current.view?.failed).toBe(3);
});
