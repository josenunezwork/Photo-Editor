// @vitest-environment jsdom
// A finished export tells the page what it saved (count and last file name) so the page can show the line
// and, on desktop, Show in Finder. A stopped export, a folder export or a ZIP held for a later archive says nothing.
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { ProjectExportWriter } from '@/lib/library/batchExport';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';

import { useProjectBatchExportWorkflow } from './useProjectBatchExportWorkflow';
import { createProjectExportRecordHold } from './projectBatchExportRecords';

afterEach(cleanup);

const refs: LibraryDocumentRef[] = [1, 2, 3, 4].map(n => ({
  id: `photo-${n.toString()}`, title: `Shoe ${n.toString()}`, addedAt: 1, width: 10, height: 10, thumbnail: null, layerCount: 1,
  source: { kind: 'snapshot', tileDocumentId: `snap-${n.toString()}`, fidelity: 'editable' },
}));
const project: LibraryProject = { id: 'catalogue', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: refs };

function mount() {
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id,
    cullRequest: null, projectAutomationProjectId: null });
  return renderHook(() => useProjectBatchExportWorkflow('detail', project.id));
}
const resolveFile = async (ref: LibraryDocumentRef) => new File(['x'], `${ref.title}.png`);
const writer = (): ProjectExportWriter => ({ write: async () => true, finish: async () => true });

it('sets the saved count and the last file handed to Downloads when an export finishes', async () => {
  const { result } = mount();
  const download = vi.fn();
  await act(async () => {
    await result.current.run(project, 'All photos', refs, { resolveFile, download }, { current: () => true });
  });
  const last = download.mock.calls.at(-1)?.[1] as string;
  expect(download).toHaveBeenCalledTimes(4);
  expect(result.current.view?.phase).toBe('completed');
  expect(result.current.view?.saved).toEqual({ count: 4, fileName: last });
});

it('names the ZIP a one-run ZIP export saved, and nothing for a folder or a ZIP held for a later archive', async () => {
  const { result } = mount();
  await act(async () => {
    await result.current.run(project, 'All photos', refs, { resolveFile, delivery: { kind: 'zip', open: async () => writer() } }, { current: () => true });
  });
  expect(result.current.view?.saved).toEqual({ count: 4, fileName: 'Catalogue.zip' });
  await act(async () => {
    await result.current.run(project, 'All photos', refs, { resolveFile, delivery: { kind: 'folder', open: async () => writer() } }, { current: () => true });
  });
  expect(result.current.view?.phase).toBe('completed');
  expect(result.current.view?.saved).toBeUndefined();
  await act(async () => {
    await result.current.run(project, 'All photos', refs, { resolveFile, delivery: { kind: 'zip', open: async () => writer() } },
      { current: () => true }, undefined, createProjectExportRecordHold());
  });
  expect(result.current.view?.saved).toBeUndefined();
});

it('says nothing was saved when the export is stopped before the end', async () => {
  const { result } = mount();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const download = vi.fn();
  let pending!: ReturnType<typeof result.current.run>;
  act(() => { pending = result.current.run(project, 'All photos', refs, {
    resolveFile: async (ref: LibraryDocumentRef) => { if (ref.id === 'photo-2') await gate; return resolveFile(ref); }, download }, { current: () => true }); });
  await waitFor(() => expect(result.current.view?.processed).toBe(1));
  act(() => { result.current.stop(); });
  await act(async () => { release(); await pending; });
  expect(download).toHaveBeenCalled();
  expect(result.current.view?.phase).toBe('stopped');
  expect(result.current.view?.saved).toBeUndefined();
});
