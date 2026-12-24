/**
 * `goto(screen, options)`: moves between the app's screens through the same store actions the
 * navigation controls call (the hub rail, a project card, a project photo, the editor's tab strip,
 * the workspace switch and Ask's open and close). It changes no document and applies no edit, and
 * it resolves only once the target screen's root element is in the page.
 */
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { peekPublishedCanvasActions, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { openProjectPhotoWithGuard } from '@/ui/projects/openProjectPhotoGuard';
import { openProjectPhotoTab } from '@/ui/projects/openProjectPhotoTab';
import { projectDocumentLink, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';

import type { DriverGotoOptions, DriverPart, DriverScreen } from '@/driver/driverApi';

export const GOTO_TIMEOUT_MS = 15_000;
const POLL_MS = 50;

/** The editor's canvas container (the `Canvas workspace` section), the origin of its view transform. */
export const CANVAS_CONTAINER_SELECTOR = 'section[data-effect-comparison-active]';

/** Polls `test` until it returns true; rejects after `timeoutMs` with `what` in the message. */
export async function waitFor(win: Window, test: () => boolean, what: string, timeoutMs = GOTO_TIMEOUT_MS): Promise<void> {
  const start = win.performance.now();
  for (;;) {
    if (test()) return;
    if (win.performance.now() - start >= timeoutMs) throw new Error(`Driver timed out after ${timeoutMs.toString()} ms waiting for ${what}.`);
    await new Promise<void>((resolve) => { win.setTimeout(resolve, POLL_MS); });
  }
}

/** The canvas actions the editor published, or a plain refusal when the editor is not mounted. */
export function requireCanvasActions(): CanvasActions {
  const actions = peekPublishedCanvasActions();
  if (!actions) throw new Error('Driver: the editor has not published its actions yet; await __gimpshopDriver.ready() first.');
  return actions;
}

function cssString(value: string): string {
  return value.replace(/["\\]/g, '\\$&');
}

/** The Projects screen, as the hub rail's Projects button and a hub drop reach it. */
export function showProjects(): void {
  useEditorStore.getState().setHubOpen(true);
  const library = useLibraryStore.getState();
  if (useAgentWorkspaceStore.getState().hubAskProjectId !== null) useAgentWorkspaceStore.getState().retireHubProjectAsk();
  library.selectHubProject(null);
  library.setHubSection('projects');
}

async function openProjectPhoto(projectId: string, refId: string | null): Promise<void> {
  const project = useLibraryStore.getState().projects.find((candidate) => candidate.id === projectId);
  if (!project) throw new Error(`Driver goto: no project ${projectId}.`);
  const ref = refId === null
    ? project.documents.find((doc) => doc.source.kind !== 'placeholder')
    : project.documents.find((doc) => doc.id === refId);
  if (!ref) throw new Error(`Driver goto: project ${projectId} has no photo ${refId ?? '(any)'}.`);
  const actions = requireCanvasActions();
  // As a project tile does: the photo's open tab when it has one, otherwise the same guarded open.
  const openTab = openProjectPhotoTab(project, ref.id, actions);
  if (openTab) {
    if (!(await openTab.show()).shown) throw new Error('Driver goto: the photo is open, but its tab could not be shown.');
    return;
  }
  const result = await openProjectPhotoWithGuard({
    project,
    ref,
    closeTab: actions.closeDocumentTab,
    openRef: async (active: LibraryDocumentRef) => {
      if (active.source.kind !== 'snapshot') {
        return { opened: false, reason: 'Driver goto opens stored project photos only; open a linked photo from its tile.' };
      }
      const opened = await actions.openLibrarySnapshotInTab(active.source.tileDocumentId, active.title, { preserveHubOnOpen: true });
      return opened.opened ? { opened: true } : { opened: false, reason: opened.reason };
    },
    onConfirmedOpen: (confirmed, projectCreatedAt) => {
      const live = useEditorStore.getState().document;
      if (live) rememberProjectDocumentLink(live.id, projectDocumentLink(projectId, confirmed, live.revision, projectCreatedAt));
    },
  });
  if (!result.opened) throw new Error(`Driver goto: the photo did not open${result.reason ? `: ${result.reason}` : '.'}`);
  void useLibraryStore.getState().touchProjectOpened(projectId, result.ref.id);
}

async function enterEditor(o: DriverGotoOptions): Promise<void> {
  if (o.documentId !== undefined) {
    const tabs = useDocumentTabsStore.getState();
    const live = useEditorStore.getState().document;
    const tabId = tabs.tabs.find((tab) => tab.id === o.documentId || tab.session?.document?.id === o.documentId)?.id
      ?? (live?.id === o.documentId ? tabs.activeTabId : null);
    if (tabId) {
      if (tabId !== tabs.activeTabId) await requireCanvasActions().switchDocumentTab(tabId);
    } else if (o.projectId !== undefined) {
      await openProjectPhoto(o.projectId, o.documentId);
    } else {
      throw new Error(`Driver goto: no open tab or document ${o.documentId}; pass projectId to open a project photo.`);
    }
  } else if (o.projectId !== undefined) {
    await openProjectPhoto(o.projectId, null);
  }
  if (!useEditorStore.getState().document) throw new Error('Driver goto: the editor has no document; open one with seed.openImage or a projectId.');
  useEditorStore.getState().setHubOpen(false);
}

function applyAsk(screen: DriverScreen, ask: 'open' | 'closed', projectId: string | null): void {
  const workspace = useAgentWorkspaceStore.getState();
  if (screen === 'editor') {
    if (ask === 'open') workspace.openWorkspace();
    else if (workspace.hubAskProjectId !== null) workspace.retireHubProjectAsk();
    else workspace.closeWorkspace();
    return;
  }
  if (screen === 'project' && projectId !== null) {
    if (ask === 'open') workspace.openHubProjectAsk(projectId);
    else workspace.retireHubProjectAsk();
    return;
  }
  if (workspace.hubAskProjectId !== null) workspace.retireHubProjectAsk();
}

/** Whether `screen`'s root element is in the page. */
export function screenMounted(doc: Document, screen: DriverScreen, projectId: string | null): boolean {
  switch (screen) {
    case 'hub':
      return doc.querySelector('[data-hub-section="start"]') !== null;
    case 'projects':
      return doc.querySelector('[data-hub-section="projects"]') !== null && doc.querySelector('[data-project-detail]') === null;
    case 'project':
      return projectId !== null && doc.querySelector(`[data-project-detail="${cssString(projectId)}"]`) !== null;
    case 'editor': {
      const state = useEditorStore.getState();
      return !state.hubOpen && state.document !== null && doc.querySelector(CANVAS_CONTAINER_SELECTOR) !== null;
    }
  }
}

export async function goto(win: Window, screen: DriverScreen, o: DriverGotoOptions = {}): Promise<void> {
  if (o.ask === 'open' && (screen === 'hub' || screen === 'projects')) {
    throw new Error(`Driver goto: Ask opens on the editor or a project, not on ${screen}.`);
  }
  let projectId: string | null = null;
  switch (screen) {
    case 'hub': {
      useEditorStore.getState().setHubOpen(true);
      const library = useLibraryStore.getState();
      library.selectHubProject(null);
      library.setHubSection('start');
      break;
    }
    case 'projects':
      showProjects();
      break;
    case 'project': {
      projectId = o.projectId ?? useLibraryStore.getState().hubProjectId;
      if (projectId === null || !useLibraryStore.getState().projects.some((project) => project.id === projectId)) {
        throw new Error(`Driver goto: no project ${projectId ?? '(none given)'}.`);
      }
      useEditorStore.getState().setHubOpen(true);
      const library = useLibraryStore.getState();
      library.setHubSection('projects');
      library.selectHubProject(projectId);
      break;
    }
    case 'editor':
      await enterEditor(o);
      break;
    default:
      throw new Error(`Driver goto: unknown screen ${String(screen)}.`);
  }
  if (o.workspace) useEditorStore.getState().setExperienceMode(o.workspace === 'pro' ? 'pro' : 'essentials');
  if (o.ask) applyAsk(screen, o.ask, projectId);
  await waitFor(win, () => screenMounted(win.document, screen, projectId), `the ${screen} screen`);
}

const part: DriverPart = {
  name: 'navigate',
  install: (ctx) => ({
    goto: (screen, o) => goto(ctx.window, screen, o),
  }),
};
export default part;
