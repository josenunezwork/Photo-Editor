// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { createBlankDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import { useAskSetController } from './useAskSetController';

const thumbnails = vi.hoisted(() => ({
  hold: null as null | Promise<void>,
  waiting: 0,
}));

vi.mock('@/lib/library/libraryDb', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/library/libraryDb')>();
  return {
    ...actual,
    refsWithLibraryThumbnailDataUrls: async (refs: Parameters<typeof actual.refsWithLibraryThumbnailDataUrls>[0]) => {
      if (thumbnails.hold) {
        thumbnails.waiting += 1;
        await thumbnails.hold;
      }
      return refs.map(ref => ({ ...ref, thumbnail: null }));
    },
  };
});

vi.mock('@/lib/library/projectDocumentAccess', () => ({
  loadProjectDocuments: async () => ({
    loadProjectDocumentComposite: async () => ({
      width: 20,
      height: 20,
      data: new Uint8Array(20 * 20 * 4).fill(150),
    }),
    projectSnapshotStorageHeadroom: async () => Infinity,
    projectDocumentToFile: vi.fn(),
  }),
}));

function makeProject(id: string, name: string, count: number): LibraryProject {
  return {
    id,
    name,
    createdAt: 1,
    updatedAt: 1,
    documents: Array.from({ length: count }, (_, index) => ({
      id: `${id}-photo-${index + 1}`,
      title: `${name} ${index + 1}`,
      width: 4000,
      height: 3000,
      layerCount: 1,
      thumbnail: null,
      addedAt: 1,
      source: { kind: 'snapshot' as const, tileDocumentId: `${id}-tile-${index + 1}` },
    })),
  };
}

function compileSet(text: string, availableSetCount = 6) {
  const intent = readAskSetRequest(text, { hasOpenDocument: false, availableSetCount });
  if (!intent) throw new Error(`Expected set request for: ${text}`);
  return intent;
}

const projectA = makeProject('sample-products', 'Sample products', 6);
const projectB = makeProject('autumn-shoot', 'Autumn shoot', 3);

let createdUrls: string[] = [];
let revokedUrls: string[] = [];

beforeEach(() => {
  thumbnails.hold = null;
  thumbnails.waiting = 0;
  createdUrls = [];
  revokedUrls = [];
  useEditorStore.setState({ document: null, hubOpen: true, automationDocumentIsolationActive: false });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useLibraryStore.setState({ projects: [projectA, projectB], hubSection: 'projects', hubProjectId: projectA.id });
  useAgentWorkspaceStore.setState({
    open: false,
    projectScopeId: null,
    hubAskProjectId: null,
    editorAskBeforeHub: null,
    hubAskTransientLeaseCount: 0,
  });
  rememberProjectPhotoSelection(projectA.id, []);
  rememberProjectPhotoSelection(projectB.id, []);
  let seq = 0;
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() {
      const url = `blob:preview-${++seq}`;
      createdUrls.push(url);
      return url;
    }
    static revokeObjectURL(url: string) {
      revokedUrls.push(url);
    }
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('useAskSetController scope transitions (set-leak)', () => {
  it('clears project set review, drafts and scope when switching from a 6-draft project to a single photo', async () => {
    useAgentWorkspaceStore.getState().openHubProjectAsk(projectA.id);
    const { result } = renderHook(() => useAskSetController({ actions: null }));

    await act(() => result.current.startSetDraft(compileSet('make all photos warmer', 6)));
    expect(result.current.view.open).toBe(true);
    expect(result.current.view.scope).toBe('project');
    expect(result.current.view.projectId).toBe(projectA.id);
    expect(result.current.view.projectName).toBe('Sample products');
    expect(result.current.view.tiles).toHaveLength(6);
    expect(createdUrls.length).toBeGreaterThan(0);

    // Leave the project and open a standalone single photo (e.g. Citrus sample).
    // Library hubProjectId stays on the last-viewed project in the hub, as in the app.
    const citrus = createBlankDocument(20, 20, 'Citrus');
    act(() => {
      useAgentWorkspaceStore.getState().retireHubProjectAsk();
      useEditorStore.setState({ hubOpen: false, document: citrus });
    });

    expect(result.current.view.open).toBe(false);
    expect(result.current.view.tiles).toHaveLength(0);
    expect(result.current.view.intent).toBeNull();
    expect(result.current.view.projectId).toBeNull();
    expect(result.current.view.projectName).toBeNull();
    expect(result.current.view.hasProject).toBe(false);
    expect(result.current.view.hasSelection).toBe(false);
    expect(result.current.view.inspection).toBeNull();
    expect(result.current.view.scope).toBe('photo');
    expect(new Set(revokedUrls)).toEqual(new Set(createdUrls));
  });

  // How a set was started does not matter (W7 in the scope rule's table): before, a set started in the hub was
  // cleared the moment a photo of its own project opened.
  it('keeps a project set started in the hub when a single photo of that same project opens', async () => {
    useAgentWorkspaceStore.getState().openHubProjectAsk(projectA.id);
    const { result } = renderHook(() => useAskSetController({ actions: null }));

    await act(() => result.current.startSetDraft(compileSet('make all photos warmer', 6)));
    expect(result.current.view.open).toBe(true);
    expect(result.current.view.tiles).toHaveLength(6);

    const linkedPhoto = createBlankDocument(20, 20, 'Sample products 1');
    rememberProjectDocumentLink(linkedPhoto.id, { projectId: projectA.id, refId: projectA.documents[0]!.id });
    act(() => {
      useAgentWorkspaceStore.getState().retireHubProjectAsk();
      useEditorStore.setState({ hubOpen: false, document: linkedPhoto });
    });

    expect(result.current.view.open).toBe(true);
    expect(result.current.view.tiles).toHaveLength(6);
    expect(result.current.view.projectId).toBe(projectA.id);
    expect(result.current.view.scope).toBe('project');
  });

  it('clears project set review even if a stale projectScopeId lingers when switching to an open photo', async () => {
    useAgentWorkspaceStore.setState({ projectScopeId: projectA.id });
    const { result } = renderHook(() => useAskSetController({ actions: null }));

    await act(() => result.current.startSetDraft(compileSet('make all photos warmer', 6)));
    expect(result.current.view.open).toBe(true);
    expect(result.current.view.tiles).toHaveLength(6);

    const citrus = createBlankDocument(20, 20, 'Citrus');
    act(() => {
      useEditorStore.setState({ hubOpen: false, document: citrus });
    });

    expect(result.current.view.open).toBe(false);
    expect(result.current.view.tiles).toHaveLength(0);
    expect(result.current.view.projectId).toBeNull();
    expect(result.current.view.scope).toBe('photo');
  });

  it('never shows project A review, drafts or chosen scope when switching from project A to project B', async () => {
    rememberProjectPhotoSelection(projectA.id, [projectA.documents[0]!.id, projectA.documents[1]!.id]);
    rememberProjectPhotoSelection(projectB.id, [projectB.documents[1]!.id]);
    useAgentWorkspaceStore.getState().openHubProjectAsk(projectA.id);
    const { result } = renderHook(() => useAskSetController({ actions: null }));

    await act(() => result.current.startSetDraft(compileSet('make all photos warmer', 6)));
    expect(result.current.view.open).toBe(true);
    expect(result.current.view.projectId).toBe(projectA.id);
    expect(result.current.view.tiles).toHaveLength(6);

    act(() => {
      useLibraryStore.setState({ hubProjectId: projectB.id });
      useAgentWorkspaceStore.getState().openHubProjectAsk(projectB.id);
    });

    expect(result.current.view.open).toBe(false);
    expect(result.current.view.tiles).toHaveLength(0);
    expect(result.current.view.intent).toBeNull();
    expect(result.current.view.projectId).toBeNull();
    expect(result.current.view.projectName).toBeNull();

    await act(() => result.current.startSetDraft(compileSet('make these warmer', 3)));
    expect(result.current.view.open).toBe(true);
    expect(result.current.view.projectId).toBe(projectB.id);
    expect(result.current.view.projectName).toBe('Autumn shoot');
    expect(result.current.view.scope).toBe('selection');
    expect(result.current.view.tiles.map(tile => tile.id)).toEqual([projectB.documents[1]!.id]);
  });

  it('drops a remembered project scope choice when leaving and returning to the same project', async () => {
    rememberProjectPhotoSelection(projectA.id, [projectA.documents[0]!.id]);
    useAgentWorkspaceStore.setState({ projectScopeId: projectA.id });
    const { result } = renderHook(() => useAskSetController({ actions: null }));

    await act(() => result.current.startSetDraft(compileSet('make these warmer', 6)));
    expect(result.current.view.scope).toBe('selection');
    await act(async () => result.current.changeScope('project'));
    expect(result.current.view.scope).toBe('project');

    const citrus = createBlankDocument(20, 20, 'Citrus');
    act(() => {
      useAgentWorkspaceStore.setState({ projectScopeId: null });
      useEditorStore.setState({ hubOpen: false, document: citrus });
    });
    expect(result.current.view.open).toBe(false);
    expect(result.current.view.scope).toBe('photo');

    act(() => {
      useEditorStore.setState({ hubOpen: true, document: null });
      useAgentWorkspaceStore.setState({ projectScopeId: projectA.id });
    });
    await act(() => result.current.startSetDraft(compileSet('make these warmer', 6)));
    expect(result.current.view.scope).toBe('selection');
    expect(result.current.view.tiles.map(tile => tile.id)).toEqual([projectA.documents[0]!.id]);
  });

  it('resets preparing state when leaving a project mid-preparation so subsequent work is not stuck busy', async () => {
    let release!: () => void;
    thumbnails.hold = new Promise<void>(resolve => { release = resolve; });
    useAgentWorkspaceStore.getState().openHubProjectAsk(projectA.id);
    const { result } = renderHook(() => useAskSetController({ actions: null }));

    let pending!: Promise<void>;
    act(() => {
      pending = result.current.startSetDraft(compileSet('make all photos warmer', 6));
    });
    await waitFor(() => expect(thumbnails.waiting).toBe(1));
    expect(result.current.view.preparing).toBe(true);

    const citrus = createBlankDocument(20, 20, 'Citrus');
    act(() => {
      useAgentWorkspaceStore.getState().retireHubProjectAsk();
      useEditorStore.setState({ hubOpen: false, document: citrus });
    });

    thumbnails.hold = null;
    release();
    await act(() => pending);

    expect(result.current.view.open).toBe(false);
    expect(result.current.view.preparing).toBe(false);
    expect(result.current.view.tiles).toHaveLength(0);
    expect(result.current.view.scope).toBe('photo');

    // Return to project B and confirm the controller is not locked by stale preparingRef.
    act(() => {
      useEditorStore.setState({ hubOpen: true, document: null });
      useLibraryStore.setState({ hubProjectId: projectB.id });
      useAgentWorkspaceStore.getState().openHubProjectAsk(projectB.id);
    });
    await act(() => result.current.startSetDraft(compileSet('make all photos warmer', 3)));
    expect(result.current.view.open).toBe(true);
    expect(result.current.view.projectId).toBe(projectB.id);
    expect(result.current.view.tiles).toHaveLength(3);
  });

  it('explains why an active preparation stopped when switching to another project page or standalone photo, and stays quiet when idle', async () => {
    const showToast = vi.fn();
    const actions = { showToast } as unknown as CanvasActions;
    useAgentWorkspaceStore.getState().openHubProjectAsk(projectA.id);
    const { result } = renderHook(() => useAskSetController({ actions }));

    // Quiet idle review: closing on project switch emits no toast.
    await act(() => result.current.startSetDraft(compileSet('make all photos warmer', 6)));
    expect(result.current.view.open).toBe(true);
    expect(result.current.view.preparing).toBe(false);
    act(() => {
      useLibraryStore.setState({ hubProjectId: projectB.id });
      useAgentWorkspaceStore.getState().openHubProjectAsk(projectB.id);
    });
    expect(result.current.view.open).toBe(false);
    expect(showToast).not.toHaveBeenCalled();

    // Active preparation interrupted by switching to another project page: emits matching info toast.
    let releaseOtherProject!: () => void;
    thumbnails.hold = new Promise<void>(resolve => { releaseOtherProject = resolve; });
    let pendingOtherProject!: Promise<void>;
    act(() => {
      pendingOtherProject = result.current.startSetDraft(compileSet('make all photos warmer', 3));
    });
    await waitFor(() => expect(thumbnails.waiting).toBe(1));
    act(() => {
      useLibraryStore.setState({ hubProjectId: projectA.id });
      useAgentWorkspaceStore.getState().openHubProjectAsk(projectA.id);
    });
    expect(showToast).toHaveBeenCalledWith(COPY.retiredByMove('other-project-page', 0, true), 'info');
    thumbnails.hold = null;
    releaseOtherProject();
    await act(() => pendingOtherProject);

    // Active preparation interrupted by opening a standalone photo outside the project.
    showToast.mockClear();
    let releaseLoosePhoto!: () => void;
    thumbnails.hold = new Promise<void>(resolve => { releaseLoosePhoto = resolve; });
    let pendingLoosePhoto!: Promise<void>;
    act(() => {
      pendingLoosePhoto = result.current.startSetDraft(compileSet('make all photos warmer', 6));
    });
    await waitFor(() => expect(thumbnails.waiting).toBe(2));
    const standalone = createBlankDocument(20, 20, 'Standalone');
    act(() => {
      useAgentWorkspaceStore.getState().retireHubProjectAsk();
      useEditorStore.setState({ hubOpen: false, document: standalone });
    });
    expect(showToast).toHaveBeenCalledWith(COPY.retiredByMove('photo-of-no-project', 0, true), 'info');
    thumbnails.hold = null;
    releaseLoosePhoto();
    await act(() => pendingLoosePhoto);

    // Every close reason reads true: a working run was stopped; a finished one only lost its unkept engine results.
    expect(COPY.retiredByMove('other-project-page', 0, true)).toBe('Stopped the set run because you opened another project.');
    expect(COPY.retiredByMove('photo-of-other-project', 0, true)).toBe('Stopped the set run because you left this project.');
    expect(COPY.retiredByMove('photo-of-no-project', 0, true)).toBe('Stopped the set run because you left this project.');
    expect(COPY.retiredByMove('project-gone', 0, true)).toBe('Stopped the set run because the project is no longer in your library.');
    expect(COPY.retiredByMove('seated-on-project', 0, true)).toBe('Stopped the set run because you opened Ask on a project.');
    expect(COPY.retiredByMove('other-project-page', 0, false)).toBe(
      'Closed the set because you opened another project. Its unkept image engine results were discarded.',
    );
    expect(COPY.retiredByMove('other-project-page', 1, true)).toBe(
      'Stopped the set run because you opened another project. 1 kept photo stays saved.',
    );
    expect(COPY.retiredByMove('other-project-page', 2, false)).toBe(
      'Closed the set because you opened another project. Its unkept image engine results were discarded. 2 kept photos stay saved.',
    );
  });
});
