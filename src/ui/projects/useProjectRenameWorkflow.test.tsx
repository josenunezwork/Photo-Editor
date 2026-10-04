// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadProjectStrict } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useProjectRenameWorkflow } from './useProjectRenameWorkflow';

vi.mock('@/lib/library/libraryDb', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/library/libraryDb')>()), loadProjectStrict: vi.fn(),
}));
const initialLibrary = useLibraryStore.getState();
const initialEditor = useEditorStore.getState();
const project: LibraryProject = { id: 'project-1', name: 'Stored', createdAt: 1, updatedAt: 2, documents: [] };

beforeEach(() => {
  vi.mocked(loadProjectStrict).mockReset();
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id,
    cullRequest: null, projectAutomationProjectId: null });
});
afterEach(() => {
  cleanup();
  useLibraryStore.setState(initialLibrary, true);
  useEditorStore.setState(initialEditor, true);
});

describe('owned project rename recovery', () => {
  it('retains a rejected request without retry and checks its exact stored name separately', async () => {
    const rename = vi.fn<typeof initialLibrary.renameProject>().mockRejectedValue(new Error('cache publication failed'));
    useLibraryStore.setState({ renameProject: rename });
    const { result } = renderHook(() => useProjectRenameWorkflow('detail', project.id, project.name));
    act(() => result.current.changeName(project.id, project.name, ' Requested '));
    act(() => { result.current.submit(); result.current.submit(); });
    await waitFor(() => expect(result.current.view?.phase).toBe('unconfirmed'));
    expect(result.current.view).toMatchObject({ name: 'Requested', requestedName: 'Requested', edited: true });
    expect(result.current.readOnly).toBe(true);
    expect(rename).toHaveBeenCalledExactlyOnceWith(project.id, 'Requested');
    act(() => result.current.submit());
    expect(rename).toHaveBeenCalledTimes(1);

    vi.mocked(loadProjectStrict).mockResolvedValue({ ...project, name: 'Requested' });
    act(() => result.current.checkStoredName());
    await waitFor(() => expect(result.current.view?.phase).toBe('matched'));
    expect(loadProjectStrict).toHaveBeenCalledExactlyOnceWith(project.id);
    expect(rename).toHaveBeenCalledTimes(1);
    act(() => result.current.useStoredName());
    expect(result.current.view).toMatchObject({ phase: 'draft', name: 'Requested', edited: false });
  });

  it('uses a newer canonical name when cache publication follows a strict read', async () => {
    const rename = vi.fn<typeof initialLibrary.renameProject>().mockRejectedValue(new Error('unknown outcome'));
    useLibraryStore.setState({ renameProject: rename });
    const { result } = renderHook(() => useProjectRenameWorkflow('detail', project.id, project.name));
    act(() => result.current.changeName(project.id, project.name, 'Requested'));
    act(() => result.current.submit());
    await waitFor(() => expect(result.current.view?.phase).toBe('unconfirmed'));
    vi.mocked(loadProjectStrict).mockResolvedValue({ ...project, name: 'Different' });
    act(() => result.current.checkStoredName());
    await waitFor(() => expect(result.current.view?.phase).toBe('different'));
    act(() => useLibraryStore.setState({ projects: [{ ...project, name: 'Newer' }] }));
    act(() => result.current.useStoredName());
    expect(result.current.view).toMatchObject({ phase: 'draft', name: 'Newer', edited: false });
    expect(rename).toHaveBeenCalledTimes(1);
  });

  it('retires pending presentation permanently across away and back', async () => {
    let reject!: (reason: Error) => void;
    const pending = new Promise<Awaited<ReturnType<typeof initialLibrary.renameProject>>>((_resolve, fail) => { reject = fail; });
    const rename = vi.fn<typeof initialLibrary.renameProject>().mockReturnValue(pending);
    useLibraryStore.setState({ renameProject: rename });
    const { result } = renderHook(() => useProjectRenameWorkflow('detail', project.id, project.name));
    act(() => result.current.changeName(project.id, project.name, 'Requested'));
    act(() => result.current.submit());
    expect(result.current.busy).toBe(true);
    act(() => { useEditorStore.setState({ hubOpen: false }); useEditorStore.setState({ hubOpen: true }); });
    expect(result.current.view).toBeNull();
    await act(async () => reject(new Error('late rejection')));
    expect(result.current.view).toBeNull();
    expect(result.current.busy).toBe(false);
    expect(rename).toHaveBeenCalledTimes(1);
  });
});
