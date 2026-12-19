import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { projectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { useAgentWorkspaceStore } from './agentWorkspaceLayout';
import { publishAskWorkspaceDraft } from './askWorkspaceDraft';
import { takeEngineLinkArrival } from './engineOffer';

/** Navigation only. Opening Ask captures no photo and submits no request. */
export function openAskEntry(available: boolean): boolean {
  const workspace = useAgentWorkspaceStore.getState();
  if (!available || workspace.liveRunGuard) return false;
  useAgentWorkspaceStore.setState({
    hubAskProjectId: null,
    editorAskBeforeHub: null,
    projectScopeId: useEditorStore.getState().hubOpen ? useLibraryStore.getState().hubProjectId : null,
  });
  workspace.setSurface('ask');
  workspace.openWorkspace();
  return true;
}

/** Opens Ask seated beside a project in the Hub without overwriting the editor's Ask context. */
export function openHubAskEntry(available: boolean, projectId: string): boolean {
  if (!available) return false;
  return useAgentWorkspaceStore.getState().openHubProjectAsk(projectId);
}

/**
 * UX10 F2 — the image worker's printed link lands in Ask (ADR 0097): the same navigation as Open Ask, once per
 * arrival. It reads no token and checks, captures, chooses and starts nothing; the engine panel's own offer does
 * the one prefill. Returns whether Ask opened, so the caller can leave the Start screen the way Open Ask does.
 */
export function openAskOnEngineLinkArrival(available: boolean): boolean {
  return takeEngineLinkArrival() && openAskEntry(available);
}

/** Each shown project page's way to open one of its photos in the editor, as a double-click on its tile does. */
const hubPhotoOpeners = new Map<string, (refId: string) => Promise<boolean>>();
export function registerHubAskPhotoOpener(projectId: string, open: (refId: string) => Promise<boolean>): () => void {
  hubPhotoOpeners.set(projectId, open);
  return () => { if (hubPhotoOpeners.get(projectId) === open) hubPhotoOpeners.delete(projectId); };
}

/**
 * An engine request made in Ask beside a project page. The engine sends the photo open in the editor, and beside the
 * page none is open (or another one is, behind the page), so its review there could only dead-end or send the wrong
 * photo. Instead the photo Ask sits on (the first selected, else the project's first) opens in the editor as a
 * double-click would, Ask follows it there, and the photo's Ask opens the engine's review with the same words; the
 * person still presses the card's Send. Returns false, changing nothing, when no page or photo can take it.
 */
export function openHubAskPhotoForEngine(projectId: string, words: string): boolean {
  const open = hubPhotoOpeners.get(projectId);
  const photos = useLibraryStore.getState().projects.find(project => project.id === projectId)?.documents
    .filter(ref => ref.source.kind !== 'placeholder') ?? [];
  const refId = projectPhotoSelection(projectId).find(id => photos.some(ref => ref.id === id)) ?? photos[0]?.id;
  if (!open || !refId || !words.trim()) return false;
  void open(refId).then(opened => {
    const document = useEditorStore.getState().document;
    if (!opened || !document || useAgentWorkspaceStore.getState().liveRunGuard) return;
    // Ask beside the page ends here (as leaving the page would end it) and stays open on the photo, without changing
    // the saved choice of showing Ask when a photo opens.
    useAgentWorkspaceStore.setState({ hubAskProjectId: null, editorAskBeforeHub: null, projectScopeId: null, pendingPhotoId: null,
      open: true, retained: true, automatic: false, surface: 'ask', editorPanelsVisible: false, askDockExpanded: false });
    publishAskWorkspaceDraft(words, 'engine', document.id);
  }, () => undefined);
  return true;
}
