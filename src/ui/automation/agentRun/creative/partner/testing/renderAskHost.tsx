import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import type { LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { openAskEntry, openHubAskEntry } from '@/lib/shell/askEntryRouting';
import { announceAskPhotoOpened } from '@/lib/shell/askPhotoOpen';
import { useHubAskRetirement } from '@/lib/shell/useHubAskRetirement';
import { createBlankDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { EditorCommandRegistryProvider } from '@/ui/automation/shared/EditorCommandRegistry';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { clearProjectDocumentLinks, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { dismissAskSeatForSendingRun, hasLiveGroupEngineRun, useAskSeatForSendingRun } from '@/ui/projects/group-engine/groupEngineBoard';
import { CreativePartnerWorkspaceHost } from '@/ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost';
import '@/test/askLateModules';
import { renderStrict } from './renderStrict';

type AskHostPresentation = ComponentProps<typeof CreativePartnerWorkspaceHost>['presentation'];

/**
 * The real Ask host as the app seats it: StrictMode, the command registry and tooltips around it, hub Ask retired by
 * the app shell's own rule, and the host mounted from the moment Ask first opens (`open || retained`, as the shell
 * keeps it). Tests reach a state only through `askApp`'s moves, which call the functions the app calls; they never
 * write Ask's scope, hub Ask or the hub's project into a store.
 */
export function renderAskHost(options: { readonly shellSeat?: boolean; readonly presentation?: AskHostPresentation } = {}) {
  return renderStrict(<EditorCommandRegistryProvider><TooltipProvider><CanvasArea /><AskSeat shellSeat={options.shellSeat ?? false} presentation={options.presentation ?? 'column'} /></TooltipProvider></EditorCommandRegistryProvider>);
}

/**
 * The canvas area as `CanvasView` draws it: the `#canvas-workspace` the set review is portalled into, inside a section
 * made `invisible` (CSS, which jsdom does not apply) while the hub is open. A test finds what the hub hides by that
 * class, since nothing under it can be seen or pressed.
 */
function CanvasArea() {
  const hubOpen = useEditorStore(state => state.hubOpen);
  return <section aria-label="Canvas workspace" className={hubOpen ? 'invisible' : ''}><div id="canvas-workspace" /></section>;
}

/**
 * Whether `element` sits where the open hub hides it: under an `invisible` ancestor, such as the canvas area, or, with
 * `shellSeat`, in Ask's column while the shell does not seat it (`hidden`).
 */
export const hiddenByTheHub = (element: Element) => element.closest('.invisible, .hidden') !== null;

/**
 * Ask's column. With `shellSeat` it is hidden while the hub is open unless Ask is seated beside the page the hub
 * shows or a group run is sending (`useAskSeatForSendingRun`), as `AppShell` (`hubProjectAskActive`) hides it; without
 * it the column is always on screen.
 */
function AskSeat({ shellSeat, presentation }: { readonly shellSeat: boolean; readonly presentation: AskHostPresentation }) {
  useHubAskRetirement();
  const open = useAgentWorkspaceStore(state => state.open);
  const retained = useAgentWorkspaceStore(state => state.retained);
  const hubAskProjectId = useAgentWorkspaceStore(state => state.hubAskProjectId);
  const hubOpen = useEditorStore(state => state.hubOpen);
  const hubProjectMatches = useLibraryStore(state => state.hubSection === 'projects' && state.hubProjectId !== null && state.hubProjectId === hubAskProjectId);
  const hubShowsIt = open && hubProjectMatches;
  const seatForSendingRun = useAskSeatForSendingRun();
  const seated = !shellSeat || (!hubOpen ? open : hubShowsIt || seatForSendingRun);
  const closeAsk = () => {
    const state = useAgentWorkspaceStore.getState();
    if (state.hubAskProjectId !== null) {
      dismissAskSeatForSendingRun();
      state.retireHubProjectAsk();
    } else if (useEditorStore.getState().hubOpen && hasLiveGroupEngineRun()) {
      dismissAskSeatForSendingRun();
    } else {
      state.closeWorkspace();
    }
  };
  return open || retained || seatForSendingRun
    ? <div className={seated ? 'contents' : 'hidden'}><CreativePartnerWorkspaceHost active={open || seatForSendingRun} onClose={closeAsk} presentation={presentation} /></div>
    : null;
}

export type AskTestPhoto = ReturnType<typeof createBlankDocument>;

/** Moves the app the way a person does. Each move runs inside `act`. */
export const askApp = {
  /** The library as loaded; the hub shows its project list. */
  loadProjects(projects: readonly LibraryProject[]) {
    act(() => { useLibraryStore.setState({ projects: [...projects] }); });
  },
  /** The hub opens on `projectId`'s page (a document must be open for the hub to close again). */
  showProjectPage(projectId: string) {
    act(() => {
      const library = useLibraryStore.getState();
      library.setHubSection('projects');
      library.selectHubProject(projectId);
      useEditorStore.getState().setHubOpen(true);
    });
  },
  /** The hub opens on Start. */
  showStart() {
    act(() => {
      useLibraryStore.getState().setHubSection('start');
      useEditorStore.getState().setHubOpen(true);
    });
  },
  /** The hub opens on Recents. */
  showRecents() {
    act(() => {
      useLibraryStore.getState().setHubSection('recents');
      useEditorStore.getState().setHubOpen(true);
    });
  },
  /** Open Ask from the menu bar or toolbar. */
  openAsk() {
    act(() => { openAskEntry(true); });
  },
  /** Ask beside the project page the hub shows. */
  openHubAsk(projectId: string) {
    act(() => { openHubAskEntry(true, projectId); });
  },
  /**
   * A photo opens in the editor tab and the hub steps aside, as opening a project photo from Review does: the
   * document is published with its tab, linked to its project ref when it has one, announced to Ask, then shown.
   */
  openPhoto(name: string, link?: { readonly projectId: string; readonly refId: string }): AskTestPhoto {
    const photo = createBlankDocument(360, 360, name);
    act(() => {
      useEditorStore.setState({ document: photo });
      useDocumentTabsStore.setState({ tabs: [{ ...createEmptyDocumentTab(`tab-${photo.id}`), kind: 'document', title: photo.name,
        session: { ...useEditorStore.getState().captureDocumentSession(), document: photo } }], activeTabId: `tab-${photo.id}` });
      if (link) {
        const project = useLibraryStore.getState().projects.find(item => item.id === link.projectId);
        rememberProjectDocumentLink(photo.id, { ...link, ...(project ? { projectCreatedAt: project.createdAt } : {}) });
      }
      announceAskPhotoOpened(photo.id);
      useEditorStore.getState().setHubOpen(false);
    });
    return photo;
  },
  /**
   * The open photo's tab closes and the editor falls back to `photo`, opened earlier (by `openPhoto`). The hub stays
   * as it is: closed, or open with `photo` behind it.
   */
  showTab(photo: AskTestPhoto) {
    act(() => {
      useEditorStore.setState({ document: photo });
      useDocumentTabsStore.setState({ tabs: [{ ...createEmptyDocumentTab(`tab-${photo.id}`), kind: 'document', title: photo.name,
        session: { ...useEditorStore.getState().captureDocumentSession(), document: photo } }], activeTabId: `tab-${photo.id}` });
    });
  },
  /** The last photo tab closes: nothing is shown in the editor. */
  closePhoto() {
    act(() => {
      useEditorStore.setState({ document: null });
      useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
    });
  },
  /** Types `words` into Ask's composer and sends them. */
  async send(words: string) {
    const box = await screen.findByRole('textbox');
    fireEvent.change(box, { target: { value: words } });
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }); });
  },
};

/** The set review Ask shows, or null. */
export const askSetReview = () => document.querySelector('[data-ask-set-review]');

/** Waits for the set review, then lets `turns` more microtask turns pass so a retire that followed it would show. */
export async function expectSetReviewStays(turns = 5) {
  await waitFor(() => { if (!askSetReview()) throw new Error('No set review shown.'); }, { timeout: 10_000 });
  for (let i = 0; i < turns; i += 1) await act(async () => { await Promise.resolve(); });
  if (!askSetReview()) throw new Error('The set review was shown, then retired.');
}

/** Puts every store the harness moves back to its first state. */
export function resetAskApp() {
  clearProjectDocumentLinks();
  useAgentWorkspaceStore.setState(useAgentWorkspaceStore.getInitialState(), true);
  useLibraryStore.setState(useLibraryStore.getInitialState(), true);
  useDocumentTabsStore.setState(useDocumentTabsStore.getInitialState(), true);
  useEditorStore.setState(useEditorStore.getInitialState(), true);
}
