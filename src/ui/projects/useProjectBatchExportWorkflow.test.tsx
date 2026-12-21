// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { BATCH_EXPORT_FAILURE_COPY, BatchExportRefusal } from '@/lib/library/batchExportCopy';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { STORAGE_FULL_OPERATION, storageFullMessage } from '@/lib/platform/storageFullCopy';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';

import { PROJECT_BATCH_EXPORT_COPY as COPY } from './projectBatchExportCopy';
import { useProjectBatchExportWorkflow } from './useProjectBatchExportWorkflow';

afterEach(cleanup);

it.each([true, false])('checks native file identity when Library reloads a handle (%s)', async sameEntry => {
  const reloadedHandle = { kind: 'file', name: 'photo.jpg' } as FileSystemFileHandle;
  let verifyIdentity!: (same: boolean) => void;
  const isSameEntry = vi.fn(() => new Promise<boolean>(resolve => { verifyIdentity = resolve; }));
  const handle = { ...reloadedHandle, isSameEntry } as FileSystemFileHandle;
  const ref: LibraryDocumentRef = {
    id: 'photo', title: 'Photo', addedAt: 1, width: 1000, height: 1000, thumbnail: null, layerCount: 1,
    source: { kind: 'handle', handle },
  };
  const project: LibraryProject = { id: 'catalogue', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: [ref] };
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id,
    cullRequest: null, projectAutomationProjectId: null });
  const { result } = renderHook(() => useProjectBatchExportWorkflow('detail', project.id));
  const download = vi.fn();
  const resolveFile = async () => {
    useLibraryStore.setState({
      projects: [{ ...project, documents: [{ ...ref, source: { kind: 'handle', handle: reloadedHandle } }] }],
    });
    return new File(['photo'], 'photo.jpg');
  };
  let pending!: ReturnType<typeof result.current.run>;
  act(() => {
    pending = result.current.run(project, 'All photos', [ref], { resolveFile, download }, { current: () => true });
  });
  await waitFor(() => expect(isSameEntry).toHaveBeenCalledExactlyOnceWith(reloadedHandle));
  expect(download).not.toHaveBeenCalled();
  await act(async () => { verifyIdentity(sameEntry); await pending; });
  const outcome = await pending;
  expect(download).toHaveBeenCalledTimes(sameEntry ? 1 : 0);
  expect(outcome?.summary.failed).toEqual(sameEntry ? [] : [{ id: ref.id, title: ref.title, reason: COPY.sourceChanged }]);
});

it('shows the required space when a photo export hits the storage limit', async () => {
  const ref: LibraryDocumentRef = {
    id: 'photo', title: 'Photo', addedAt: 1, width: 1000, height: 1000, thumbnail: null, layerCount: 1,
    source: { kind: 'snapshot', tileDocumentId: 'photo-snapshot', fidelity: 'editable' },
  };
  const project: LibraryProject = { id: 'catalogue', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: [ref] };
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id,
    cullRequest: null, projectAutomationProjectId: null });
  const { result } = renderHook(() => useProjectBatchExportWorkflow('detail', project.id));
  const file = new File(['photo'], 'photo.png');
  const download = vi.fn(() => { throw new DOMException('Native storage detail', 'QuotaExceededError'); });

  await act(async () => {
    await result.current.run(project, 'All photos', [ref], { resolveFile: async () => file, download }, { current: () => true });
  });

  // The storage sentence continues the not-exported sentence, so only its capital drops; it already says the photo is unchanged.
  const storage = storageFullMessage(STORAGE_FULL_OPERATION.exportFile, file.size);
  expect(result.current.view?.firstFailure).toBe(`“Photo” was not exported: s${storage.slice(1)}`);
  expect(result.current.view?.requested).toBe(0);
});

it('keeps authored folder refusal copy verbatim and uses destination-honest fallbacks without blaming Downloads', async () => {
  const ref: LibraryDocumentRef = {
    id: 'photo', title: 'Shoe', addedAt: 1, width: 1000, height: 1000, thumbnail: null, layerCount: 1,
    source: { kind: 'snapshot', tileDocumentId: 'photo-snapshot', fidelity: 'editable' },
  };
  const project: LibraryProject = { id: 'catalogue', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: [ref] };
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id,
    cullRequest: null, projectAutomationProjectId: null });
  const { result } = renderHook(() => useProjectBatchExportWorkflow('detail', project.id));

  const clash = 'A folder named “Shoe.jpg” is already there, so the photo was not saved.';
  await act(async () => {
    await result.current.run(project, 'All photos', [ref], {
      resolveFile: async () => new File(['photo'], 'Shoe.jpg'),
      delivery: { kind: 'folder', open: async () => ({ write: async () => { throw new BatchExportRefusal(clash); } }) },
    }, { current: () => true });
  });
  expect(result.current.view?.firstFailure).toBe('“Shoe” was not exported: a folder named “Shoe.jpg” is already there, so the photo was not saved. Your photos are unchanged.');
  expect(result.current.view?.firstFailure).not.toContain('downloads');

  await act(async () => {
    await result.current.run(project, 'All photos', [ref], {
      resolveFile: async () => new File(['photo'], 'Shoe.jpg'),
      delivery: { kind: 'zip', open: async () => ({ write: async () => { throw new Error('internal stack trace'); }, finish: async () => true }) },
    }, { current: () => true });
  });
  expect(result.current.view?.firstFailure).toBe(`“Shoe” was not exported: t${BATCH_EXPORT_FAILURE_COPY.unconfirmedZip.slice(1)} Your photos are unchanged.`);
  expect(result.current.view?.firstFailure).not.toContain('downloads');

  // Unconfirmed throw on folder / ZIP uses destination-honest unconfirmed copy.
  await act(async () => {
    await result.current.run(project, 'All photos', [ref], {
      planFileNames: () => { throw new Error('unexpected planner crash'); },
      resolveFile: async () => new File(['photo'], 'Shoe.jpg'),
      delivery: { kind: 'folder', open: async () => ({ write: async () => true }) },
    }, { current: () => true });
  });
  expect(result.current.view?.phase).toBe('unconfirmed');
  expect(result.current.view?.firstFailure).toBe(COPY.unconfirmedFolderDetail);
  expect(result.current.view?.firstFailure).not.toContain('Downloads');
});
