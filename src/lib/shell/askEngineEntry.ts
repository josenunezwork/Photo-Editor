import { projectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { hubPhotoOpeners } from '@/lib/shell/askEntryRouting';
import { publishAskWorkspaceDraft } from '@/lib/shell/askWorkspaceDraft';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';

/**
 * Whether `openHubAskPhotoForEngine` would answer these words for this project (a page is shown to open the photo),
 * without opening or saying anything. Ask's engine button reads it so its name never promises a send the page takes.
 */
export function hubAskPhotoTakesEngine(projectId: string, words: string): boolean {
  return hubPhotoOpeners.has(projectId) && words.trim().length > 0;
}

/** The page's photos an engine request can go with, what is selected of them, and the one photo that settles, if any. */
export function hubEnginePhoto(projectId: string) {
  const photos = useLibraryStore.getState().projects.find(project => project.id === projectId)?.documents
    .filter(ref => ref.source.kind !== 'placeholder') ?? [];
  const selected = projectPhotoSelection(projectId);
  const live = selected.filter(id => photos.some(ref => ref.id === id));
  return {
    photos, gone: selected.length > 0 && live.length === 0,
    refId: live.length === 1 ? live[0] : selected.length === 0 && photos.length === 1 ? photos[0]!.id : undefined
  };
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
    useAgentWorkspaceStore.setState({
      hubAskProjectId: null, editorAskBeforeHub: null, projectScopeId: null, pendingPhotoId: null,
      open: true, retained: true, automatic: false, surface: 'ask', editorPanelsVisible: false, askDockExpanded: false
    });
    if (publishAskWorkspaceDraft(words, 'engine', document.id) !== 'published') page.say(ASK_ENTRY_COPY.engineWordsNotCarried);
  }, () => { page.say(ASK_ENTRY_COPY.engineOpenFailed); });
  return true;
}
