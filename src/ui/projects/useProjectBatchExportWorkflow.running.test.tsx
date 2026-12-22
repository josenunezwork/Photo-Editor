// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { readProjectExportActivity } from '@/lib/library/projectExportActivity';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';

import { readRunningProjectExports } from './runningProjectExports';
import { useProjectBatchExportWorkflow } from './useProjectBatchExportWorkflow';

const refs = (count: number): LibraryDocumentRef[] => Array.from({ length: count }, (_, index) => ({
  id: `photo-${index}`, title: `Photo ${index}`, addedAt: 1, width: 100, height: 100, thumbnail: null, layerCount: 1,
  source: { kind: 'snapshot', tileDocumentId: `snap-${index}`, fidelity: 'editable' },
}));

function setup(count: number) {
  const documents = refs(count);
  const project: LibraryProject = { id: 'library-project-cat', name: 'Catalogue', createdAt: 7, updatedAt: 7, documents };
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id,
    cullRequest: null, projectAutomationProjectId: null });
  const hook = renderHook(() => useProjectBatchExportWorkflow('detail', project.id));
  return { project, documents, hook };
}
const file = () => new File(['x'], 'x.png');

function gatedExport(hook: ReturnType<typeof setup>['hook'], project: LibraryProject, documents: LibraryDocumentRef[]) {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const download = vi.fn();
  const resolveFile = async (ref: LibraryDocumentRef) => { if (ref.id !== 'photo-0') await gate; return file(); };
  let pending!: ReturnType<typeof hook.result.current.run>;
  act(() => { pending = hook.result.current.run(project, 'All photos', documents, { resolveFile, download }, { current: () => true }); });
  return { release, download, pending: () => pending };
}

beforeEach(() => { localStorage.clear(); });
afterEach(cleanup);

it('publishes a running export to Activity, and Activity’s Stop Export ends it exactly as the page’s Stop does', async () => {
  const { project, documents, hook } = setup(3);
  const { release, download, pending } = gatedExport(hook, project, documents);
  await waitFor(() => expect(download).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(readRunningProjectExports()).toMatchObject([
    { projectId: project.id, projectCreatedAt: project.createdAt, processed: 1, total: 3, stopping: false },
  ]));
  const [entry] = readRunningProjectExports();
  act(() => entry!.stop());
  expect(hook.result.current.view?.phase).toBe('stopping');
  expect(readRunningProjectExports()).toMatchObject([{ id: entry!.id, stopping: true }]);
  await act(async () => { release(); await pending(); });
  expect((await pending())?.termination).toBe('stopped');
  expect(download).toHaveBeenCalledTimes(1);
  expect(readRunningProjectExports()).toEqual([]);
  // The stored receipt is the same one the page's Stop leaves, keyed by the id Activity showed.
  expect(readProjectExportActivity()).toMatchObject([{ id: entry!.id, outcome: 'stopped', requested: 1, unrequested: 2 }]);
});

it('drops the running entry when the project view unmounts mid-export', async () => {
  const { project, documents, hook } = setup(3);
  const { release, download, pending } = gatedExport(hook, project, documents);
  await waitFor(() => expect(download).toHaveBeenCalledTimes(1));
  expect(readRunningProjectExports()).toHaveLength(1);
  hook.unmount();
  expect(readRunningProjectExports()).toEqual([]);
  await act(async () => { release(); await pending(); });
  expect(readRunningProjectExports()).toEqual([]);
});
