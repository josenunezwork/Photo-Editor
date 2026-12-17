// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readProjectCollectionChoices, readProjectIncarnationV1 } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import { useCreativeStudioLayoutStore } from '@/lib/automation/studio/creativeStudioLayout';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { PROJECT_COLLECTION_APPEND_COPY as COPY } from './projectCollectionAppendCopy';
import { useProjectCollectionAppendWorkflow } from './useProjectCollectionAppendWorkflow';

vi.mock('@/lib/library/libraryDb', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/library/libraryDb')>()),
  readProjectIncarnationV1: vi.fn(),
  readProjectCollectionChoices: vi.fn(),
}));

vi.mock('@/ui/projects/organization-lazy/ProjectCollectionAppendDialog', () => {
  throw new Error('Failed to fetch dynamically imported module');
});

const initialLibrary = useLibraryStore.getState();
const initialEditor = useEditorStore.getState();
const initialStudio = useCreativeStudioLayoutStore.getState();
const project: LibraryProject = { id: 'project-1', name: 'Autumn Shoot', createdAt: 1, updatedAt: 2, documents: [] };

function allAppendCopyValues(): string[] {
  return [
    COPY.launch,
    COPY.title,
    COPY.description,
    COPY.scope(3, 1),
    COPY.search,
    COPY.searchPlaceholder,
    COPY.destinations,
    COPY.local,
    COPY.cloud,
    COPY.documents(4),
    COPY.details,
    COPY.identity('project-2'),
    COPY.reviewedDestination('Catalogue'),
    COPY.review('Catalogue', 3, 5),
    COPY.metadata,
    COPY.noProjects,
    COPY.noMatches,
    COPY.noEligible,
    COPY.page(1, 2),
    COPY.previous,
    COPY.next,
    COPY.add,
    COPY.open,
    COPY.refresh,
    COPY.close,
    COPY.return,
    COPY.preparing,
    COPY.checking,
    COPY.unavailable,
    COPY.storageFailed,
    COPY.busy,
    COPY.sourceChanged,
    COPY.destinationChanged,
    COPY.cloudChanged,
    COPY.placeholder,
    COPY.nativeRefused,
    COPY.refused,
    COPY.pending,
    COPY.added('Catalogue', 3),
    COPY.recovered('Catalogue', 3),
    COPY.unconfirmed,
    COPY.cacheFailed,
    COPY.refreshing,
    COPY.refreshed,
    COPY.refreshFailed,
    COPY.opening,
    COPY.absent,
    COPY.openFailed,
  ];
}

beforeEach(() => {
  vi.mocked(readProjectIncarnationV1).mockReset().mockResolvedValue('inc-1');
  vi.mocked(readProjectCollectionChoices).mockReset().mockResolvedValue([]);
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

describe('useProjectCollectionAppendWorkflow copy and load failure', () => {
  it('settles with plain reload-or-connection copy when the lazy dialog module rejects', async () => {
    const reserve = vi.fn(() => ({ current: () => true, finish: () => {} }));
    const { result } = renderHook(() => useProjectCollectionAppendWorkflow(project.id, reserve));
    const opener = document.createElement('button');

    act(() => {
      result.current.begin(['doc-1', 'doc-2'], 0, opener);
    });

    await waitFor(() => expect(result.current.view?.phase).toBe('settled'));
    expect(readProjectIncarnationV1).toHaveBeenCalledWith(project.id, project.createdAt);
    expect(readProjectCollectionChoices).toHaveBeenCalledWith(project.id);
    expect(result.current.Body).toBeNull();
    expect(result.current.view?.message).toBe(COPY.unavailable);
    expect(result.current.view?.message).not.toContain('Connect to the internet');
    expect(result.current.view?.message).not.toContain('Project organization');
    expect(result.current.view?.message).toContain('reload');
  });

  it('uses photos and Projects words instead of storage jargon while keeping Cloud backup consent wording', () => {
    for (const text of allAppendCopyValues()) {
      expect(text).not.toMatch(/Project organization/i);
      expect(text).not.toMatch(/Connect to the internet/i);
      expect(text).not.toMatch(/document reference/i);
      expect(text).not.toMatch(/\bdocuments?\b/i);
      expect(text).not.toContain('Library');
      expect(text).not.toMatch(/\bcollection\b/i);
      expect(text).not.toMatch(/\breferences?\b/i);
      expect(text).not.toMatch(/\bappend\b/i);
    }

    expect(COPY.review('Catalogue', 2, 5)).toBe('Add 2 photos to “Catalogue”, which currently contains 5 photos.');
    expect(COPY.refresh).toBe('Refresh Projects');
    expect(COPY.noProjects).toContain('another project');
    expect(COPY.description).toContain('Choose a project that has never used Cloud backup. This is not a separate backup.');
    expect(COPY.cloud).toBe('Unavailable: recorded Cloud backup history');
    expect(COPY.noEligible).toContain('recorded Cloud backup history');
    expect(COPY.noEligible).toContain('this action does not change backup consent');
    expect(COPY.cloudChanged).toContain('recorded Cloud backup history');
  });
});
