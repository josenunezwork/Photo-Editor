import { rememberAskTriageProject } from '@/lib/library/askProjectTriageContext';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { projectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { useAgentWorkspaceStore } from './agentWorkspaceLayout';
import { ASK_ENTRY_COPY } from './askEntryCopy';
import { publishAskWorkspaceDraft } from './askWorkspaceDraft';
import { takeEngineLinkArrival } from './engineOffer';

/** Navigation only. Opening Ask captures no photo and submits no request. */
export function openAskEntry(available: boolean): boolean {
  const workspace = useAgentWorkspaceStore.getState();
  if (!available || workspace.liveRunGuard) return false;
  const library = useLibraryStore.getState();
  useAgentWorkspaceStore.setState({
    hubAskProjectId: null,
    editorAskBeforeHub: null,
    projectScopeId: useEditorStore.getState().hubOpen && library.hubSection === 'projects' ? library.hubProjectId : null,
  });
  workspace.setSurface('ask');
  workspace.openWorkspace();
  return true;
}

/** Opens Ask seated beside a project in the Hub without overwriting the editor's Ask context. */
export function openHubAskEntry(available: boolean, projectId: string): boolean {
  if (!available) return false;
  const library = useLibraryStore.getState();
  if (!useEditorStore.getState().hubOpen || library.hubSection !== 'projects') return false;
  if (library.hubProjectId !== null && library.hubProjectId !== projectId) return false;
  return useAgentWorkspaceStore.getState().openHubProjectAsk(projectId);
}

/**
 * The hub's own Ask entry on a project page, shared by the hub's Ask chip and the page's group-engine line: Ask seated
 * beside `projectId`'s page, with the project remembered for Ask's triage. `openAskEntry` is not a stand-in here: with
 * the hub open it leaves Ask un-seated, so from the hub it shows nothing.
 */
export function openHubProjectAskEntry(available: boolean, projectId: string): boolean {
  if (!openHubAskEntry(available, projectId)) return false;
  rememberAskTriageProject(projectId, useEditorStore.getState().document?.id ?? null);
  return true;
}

/**
 * UX10 F2 — the image worker's printed link lands in Ask (ADR 0097): the same navigation as Open Ask, once per
 * arrival. It reads no token and checks, captures, chooses and starts nothing; the engine panel's own offer does
 * the one prefill. Returns whether Ask opened, so the caller can leave the Start screen the way Open Ask does.
 */
export function openAskOnEngineLinkArrival(available: boolean): boolean {
  return takeEngineLinkArrival() && openAskEntry(available);
}

/** What became of a project page's open: `reported` means the page already told the person why it failed. */
export type HubAskPhotoOpenResult = 'opened' | 'reported' | 'failed' | 'gone';
export interface HubAskPhotoOpener {
  /** Opens one of the page's photos in the editor, as a double-click on its tile does. */
  readonly open: (refId: string) => Promise<HubAskPhotoOpenResult>;
  /** Tells the person, in one plain sentence, why nothing opened. */
  readonly say: (message: string) => void;
}
const hubPhotoOpeners = new Map<string, HubAskPhotoOpener>();
export function registerHubAskPhotoOpener(projectId: string, opener: HubAskPhotoOpener): () => void {
  hubPhotoOpeners.set(projectId, opener);
  return () => { if (hubPhotoOpeners.get(projectId) === opener) hubPhotoOpeners.delete(projectId); };
}

/**
 * Whether `openHubAskPhotoForEngine` would answer these words for this project (a page is shown to open the photo),
 * without opening or saying anything. Ask's engine button reads it so its name never promises a send the page takes.
 */
export function hubAskPhotoTakesEngine(projectId: string, words: string): boolean {
  return hubPhotoOpeners.has(projectId) && words.trim().length > 0;
}

/** The page's photos an engine request can go with, what is selected of them, and the one photo that settles, if any. */
function hubEnginePhoto(projectId: string) {
  const photos = useLibraryStore.getState().projects.find(project => project.id === projectId)?.documents
    .filter(ref => ref.source.kind !== 'placeholder') ?? [];
  const selected = projectPhotoSelection(projectId);
  const live = selected.filter(id => photos.some(ref => ref.id === id));
  return { photos, gone: selected.length > 0 && live.length === 0,
    refId: live.length === 1 ? live[0] : selected.length === 0 && photos.length === 1 ? photos[0]!.id : undefined };
}

/**
 * Whether the page would take an engine request but cannot tell which one photo it is for, so the caller can ask with a
 * control instead of ending on a message. A live run and a photo that is gone keep their own messages.
 */
export function hubAskEnginePhotoUnchosen(projectId: string): boolean {
  if (!hubPhotoOpeners.has(projectId) || useAgentWorkspaceStore.getState().liveRunGuard) return false;
  const { photos, gone, refId } = hubEnginePhoto(projectId);
  return photos.length > 1 && !gone && refId === undefined;
}

/**
 * An engine request the person sent by a click in Ask beside a project page. The engine sends the photo open in the
 * editor, and beside the page none is open (or another one is, behind the page), so its review there could only
 * dead-end or send the wrong photo. Instead the one photo Ask sits on opens in the editor as a double-click would, Ask
 * follows it there, and the photo's Ask opens the engine's review with the same words; the person still presses the
 * card's Send. That photo is the one selected photo, or the project's only photo when none is selected: with several
 * selected, none, or a photo gone, nothing opens and the page says why. So does a live run (checked before opening,
 * so the photo never opens without Ask following) and any failed open. Returns false, changing nothing, only when no
 * project page is shown to open it, and true whenever the page answered (opening or saying why not).
 * `chosen` is the photo the person picked for this request by a control of the caller's; it stands before the selection.
 */
export function openHubAskPhotoForEngine(projectId: string, words: string, chosen?: string): boolean {
  const page = hubPhotoOpeners.get(projectId);
  if (!page || !hubAskPhotoTakesEngine(projectId, words)) return false;
  const settled = hubEnginePhoto(projectId);
  const gone = chosen === undefined ? settled.gone : !settled.photos.some(ref => ref.id === chosen);
  const refId = chosen === undefined ? settled.refId : gone ? undefined : chosen;
  if (useAgentWorkspaceStore.getState().liveRunGuard) { page.say(ASK_ENTRY_COPY.engineRunLive); return true; }
  if (!refId) {
    page.say(gone ? ASK_ENTRY_COPY.enginePhotoGone : ASK_ENTRY_COPY.engineChoosePhoto);
    return true;
  }
  void page.open(refId).then(result => {
    const document = useEditorStore.getState().document;
    if (result !== 'opened' || !document) {
      if (result !== 'reported') page.say(result === 'gone' ? ASK_ENTRY_COPY.enginePhotoGone : ASK_ENTRY_COPY.engineOpenFailed);
      return;
    }
    // Ask beside the page ends here (as leaving the page would end it) and stays open on the photo, without changing
    // the saved choice of showing Ask when a photo opens.
    useAgentWorkspaceStore.setState({ hubAskProjectId: null, editorAskBeforeHub: null, projectScopeId: null, pendingPhotoId: null,
      open: true, retained: true, automatic: false, surface: 'ask', editorPanelsVisible: false, askDockExpanded: false });
    if (publishAskWorkspaceDraft(words, 'engine', document.id) !== 'published') page.say(ASK_ENTRY_COPY.engineWordsNotCarried);
  }, () => { page.say(ASK_ENTRY_COPY.engineOpenFailed); });
  return true;
}
