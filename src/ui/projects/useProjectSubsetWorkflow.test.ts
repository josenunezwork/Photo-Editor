// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readProjectIncarnationV1 } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import { useCreativeStudioLayoutStore } from '@/lib/automation/studio/creativeStudioLayout';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { PROJECT_SUBSET_COPY as COPY } from './projectSubsetCopy';
import { useProjectSubsetWorkflow } from './useProjectSubsetWorkflow';

vi.mock('@/lib/library/libraryDb', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/library/libraryDb')>()),
  readProjectIncarnationV1: vi.fn(),
}));

vi.mock('@/ui/projects/organization-lazy/ProjectSubsetDialog', () => {
  throw new Error('Failed to fetch dynamically imported module');
});

const initialLibrary = useLibraryStore.getState();
const initialEditor = useEditorStore.getState();
const initialStudio = useCreativeStudioLayoutStore.getState();
const project: LibraryProject = { id: 'project-1', name: 'Autumn Shoot', createdAt: 1, updatedAt: 2, documents: [] };

function allSubsetCopyValues(): string[] {
  return [
    COPY.launch,
    COPY.title,
    COPY.description,
    COPY.scope(3, 1),
    COPY.name,
    COPY.create,
    COPY.open,
    COPY.close,
    COPY.return,
    COPY.loading,
    COPY.unavailable,
    COPY.busy,
    COPY.preparing,
    COPY.pending,
    COPY.created('Lookbook', 3),
    COPY.recovered('Lookbook', 3),
    COPY.cacheFailed,
    COPY.absent,
    COPY.unconfirmed,
    COPY.sourceUnavailable,
    COPY.openFailed,
    COPY.sourceChanged,
    COPY.placeholder,
    COPY.refused,
  ];
}

beforeEach(() => {
  vi.mocked(readProjectIncarnationV1).mockReset().mockResolvedValue('inc-1');
  useEditorStore.setState({ hubOpen: true });
  useCreativeStudioLayoutStore.setState({ open: false });
  useLibraryStore.setState({
    projects: [project],
    hubSection: 'projects',
    hubProjectId: project.id,
    cullRequest: null,
    projectAutomationProjectId: null,
  });
});

afterEach(() => {
  cleanup();
  useLibraryStore.setState(initialLibrary, true);
  useEditorStore.setState(initialEditor, true);
  useCreativeStudioLayoutStore.setState(initialStudio, true);
});

describe('useProjectSubsetWorkflow copy and load failure', () => {
  it('settles with plain reload-or-connection copy when the lazy dialog module rejects', async () => {
    const reserve = vi.fn(() => ({ current: () => true, finish: () => {} }));
    const { result } = renderHook(() => useProjectSubsetWorkflow(project.id, reserve));
    const opener = document.createElement('button');

    act(() => {
      result.current.begin(['doc-1', 'doc-2'], 0, opener);
    });

    await waitFor(() => expect(result.current.view?.phase).toBe('settled'));
    expect(readProjectIncarnationV1).toHaveBeenCalledWith(project.id, project.createdAt);
    expect(result.current.DialogComponent).toBeNull();
    expect(result.current.view?.message).toBe(COPY.unavailable);
    expect(result.current.view?.message).not.toContain('Connect to the internet');
    expect(result.current.view?.message).not.toContain('Project organization');
    expect(result.current.view?.message).toContain('reload');
  });

  it('uses photos and Projects words instead of storage jargon while keeping Cloud backup consent wording', () => {
    for (const text of allSubsetCopyValues()) {
      expect(text).not.toMatch(/Project organization/i);
      expect(text).not.toMatch(/Connect to the internet/i);
      expect(text).not.toMatch(/document reference/i);
      expect(text).not.toMatch(/\bdocuments?\b/i);
      expect(text).not.toContain('Library');
      expect(text).not.toMatch(/\bcollection\b/i);
    }

    expect(COPY.loading).toBe('Loading…');
    expect(COPY.openFailed).toContain('another project');
    expect(COPY.description).toContain('Notes, briefs and Cloud backup settings are not copied. This is not a separate backup.');
  });
});
