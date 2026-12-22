// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const editor = {
    hubOpen: true,
    document: null as { id: string; revision: number } | null,
    setHubOpen: vi.fn((open: boolean) => { if (open || editor.document) editor.hubOpen = open; }),
    setExperienceMode: vi.fn(),
  };
  const library = {
    hubProjectId: null as string | null,
    projects: [] as Array<{ id: string; createdAt: number; documents: Array<{ id: string; title: string; source: { kind: string; tileDocumentId?: string } }> }>,
    selectHubProject: vi.fn((id: string | null) => { library.hubProjectId = id; }),
    setHubSection: vi.fn(),
    touchProjectOpened: vi.fn(async () => undefined),
  };
  const workspace = {
    hubAskProjectId: null as string | null,
    openWorkspace: vi.fn(),
    closeWorkspace: vi.fn(),
    openHubProjectAsk: vi.fn(() => true),
    retireHubProjectAsk: vi.fn(),
  };
  const tabs = { tabs: [] as Array<{ id: string; session: { document: { id: string } | null } | null }>, activeTabId: null as string | null };
  const actions = {
    switchDocumentTab: vi.fn(async (id: string) => { tabs.activeTabId = id; }),
    closeDocumentTab: vi.fn(async () => undefined),
    openLibrarySnapshotInTab: vi.fn(async () => {
      editor.document = { id: 'doc-from-project', revision: 3 };
      return { opened: true as const, fidelity: 'editable' };
    }),
  };
  return { editor, library, workspace, tabs, actions, published: { current: actions as typeof actions | null } };
});

vi.mock('@/state/editorStore', () => ({ useEditorStore: { getState: () => h.editor } }));
vi.mock('@/state/libraryStore', () => ({ useLibraryStore: { getState: () => h.library } }));
vi.mock('@/state/documentTabsStore', () => ({ useDocumentTabsStore: { getState: () => h.tabs } }));
vi.mock('@/lib/shell/agentWorkspaceLayout', () => ({ useAgentWorkspaceStore: { getState: () => h.workspace } }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ peekPublishedCanvasActions: () => h.published.current }));
vi.mock('@/ui/projects/openProjectPhotoGuard', () => ({
  openProjectPhotoWithGuard: vi.fn(async (o: {
    project: { createdAt: number };
    ref: { id: string };
    openRef: (ref: unknown) => Promise<{ opened: boolean; reason?: string }>;
    onConfirmedOpen: (ref: unknown, createdAt: number) => void;
  }) => {
    const result = await o.openRef(o.ref);
    if (result.opened) o.onConfirmedOpen(o.ref, o.project.createdAt);
    return { ...result, ref: o.ref, projectCreatedAt: o.project.createdAt };
  }),
}));
const openTab = vi.hoisted(() => ({ current: null as { show: () => Promise<{ shown: boolean }> } | null }));
vi.mock('@/ui/projects/openProjectPhotoTab', () => ({ openProjectPhotoTab: () => openTab.current }));
vi.mock('@/ui/projects/projectDocumentLinkage', () => ({
  projectDocumentLink: (projectId: string, ref: { id: string }) => ({ projectId, refId: ref.id }),
  rememberProjectDocumentLink: vi.fn(),
}));

const { default: navigatePart, waitFor } = await import('./navigate.part');
const { openProjectPhotoWithGuard } = await import('@/ui/projects/openProjectPhotoGuard');
const { rememberProjectDocumentLink } = await import('@/ui/projects/projectDocumentLinkage');

function goto() {
  return navigatePart.install({ window, document, build: { mode: 'dev', agentic: false, sha: null } }).goto!;
}

function mount(html: string): void {
  document.body.innerHTML = html;
}

beforeEach(() => {
  h.editor.hubOpen = true;
  h.editor.document = null;
  h.library.hubProjectId = null;
  h.library.projects = [{ id: 'p1', createdAt: 5, documents: [
    { id: 'ref-0', title: 'Gone', source: { kind: 'placeholder' } },
    { id: 'ref-1', title: 'Mug', source: { kind: 'snapshot', tileDocumentId: 'tile-1' } },
  ] }];
  h.workspace.hubAskProjectId = null;
  h.tabs.tabs = [];
  h.tabs.activeTabId = null;
  h.published.current = h.actions;
});

afterEach(() => {
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

describe('goto', () => {
  it('projects: opens the hub on all projects and resolves once that screen is mounted', async () => {
    h.library.hubProjectId = 'p1';
    mount('<div data-hub-section="projects"></div>');
    await goto()('projects');
    expect(h.editor.setHubOpen).toHaveBeenCalledWith(true);
    expect(h.library.selectHubProject).toHaveBeenCalledWith(null);
    expect(h.library.setHubSection).toHaveBeenCalledWith('projects');
  });

  it('project: selects the project and waits for its detail root', async () => {
    const pending = goto()('project', { projectId: 'p1', ask: 'open' });
    let done = false;
    void pending.then(() => { done = true; });
    await new Promise((resolve) => { setTimeout(resolve, 120); });
    expect(done).toBe(false);
    mount('<div data-hub-section="projects"><div data-project-detail="p1"></div></div>');
    await pending;
    expect(h.library.selectHubProject).toHaveBeenLastCalledWith('p1');
    expect(h.workspace.openHubProjectAsk).toHaveBeenCalledWith('p1');
  });

  it('project: refuses an unknown project before navigating', async () => {
    await expect(goto()('project', { projectId: 'nope' })).rejects.toThrow(/no project nope/);
    expect(h.library.selectHubProject).not.toHaveBeenCalled();
  });

  it('editor: switches to the tab holding the document, leaves the hub, sets workspace and Ask', async () => {
    h.editor.document = { id: 'doc-a', revision: 1 };
    h.tabs.tabs = [{ id: 'tab-a', session: null }, { id: 'tab-b', session: { document: { id: 'doc-b' } } }];
    h.tabs.activeTabId = 'tab-a';
    mount('<section data-effect-comparison-active="false"></section>');
    await goto()('editor', { documentId: 'doc-b', workspace: 'simple', ask: 'closed' });
    expect(h.actions.switchDocumentTab).toHaveBeenCalledWith('tab-b');
    expect(h.editor.setHubOpen).toHaveBeenCalledWith(false);
    expect(h.editor.setExperienceMode).toHaveBeenCalledWith('essentials');
    expect(h.workspace.closeWorkspace).toHaveBeenCalledTimes(1);
  });

  it('editor: opens the first stored photo of a project through the guarded project open', async () => {
    mount('<section data-effect-comparison-active="false"></section>');
    await goto()('editor', { projectId: 'p1', workspace: 'pro', ask: 'open' });
    expect(openProjectPhotoWithGuard).toHaveBeenCalledTimes(1);
    expect(h.actions.openLibrarySnapshotInTab).toHaveBeenCalledWith('tile-1', 'Mug', { preserveHubOnOpen: true });
    expect(rememberProjectDocumentLink).toHaveBeenCalledWith('doc-from-project', { projectId: 'p1', refId: 'ref-1' });
    expect(h.library.touchProjectOpened).toHaveBeenCalledWith('p1', 'ref-1');
    expect(h.editor.hubOpen).toBe(false);
    expect(h.editor.setExperienceMode).toHaveBeenCalledWith('pro');
    expect(h.workspace.openWorkspace).toHaveBeenCalledTimes(1);
  });

  it('editor: shows the open tab of a project photo instead of opening it again', async () => {
    mount('<section data-effect-comparison-active="false"></section>');
    h.editor.document = { id: 'doc-edited', revision: 4 };
    const show = vi.fn(async () => ({ shown: true }));
    openTab.current = { show };
    try { await goto()('editor', { projectId: 'p1' }); } finally { openTab.current = null; }
    expect(show).toHaveBeenCalledTimes(1);
    expect(openProjectPhotoWithGuard).not.toHaveBeenCalled();
    expect(rememberProjectDocumentLink).not.toHaveBeenCalled();
    expect(h.editor.hubOpen).toBe(false);
  });

  it('editor: refuses with no document, and when the editor has not published its actions', async () => {
    await expect(goto()('editor')).rejects.toThrow(/no document/);
    h.published.current = null;
    await expect(goto()('editor', { projectId: 'p1' })).rejects.toThrow(/not published its actions/);
  });

  it('refuses Ask open on the projects list', async () => {
    mount('<div data-hub-section="projects"></div>');
    await expect(goto()('projects', { ask: 'open' })).rejects.toThrow(/Ask opens on the editor or a project/);
    expect(h.editor.setHubOpen).not.toHaveBeenCalled();
  });
});

describe('waitFor', () => {
  it('rejects naming what it waited for', async () => {
    await expect(waitFor(window, () => false, 'the moon', 60)).rejects.toThrow(/timed out after 60 ms waiting for the moon/);
  });
});
