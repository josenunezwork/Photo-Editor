import { gatherNotices, type NotificationDetail, type NotificationPolicy } from '@/lib/platform/notifications';
import { countNoun, countText, shortenName } from '@/lib/shell/copyFormat';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { peekPublishedCanvasActions, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { tabsSettled } from '@/ui/layout/stepPhoto';
import { collectProjectOwedTabIds, collectSavedProjectTabIds } from './projectCollectionSaveState';
import { detachedProjectPhotos } from './projectDocumentLinkState';
import { PROJECT_LINKED_COPY } from './projectLinkedCopy';

export interface UnsavedPhoto { readonly tabId: string; readonly documentId: string; readonly title: string }
export interface SaveAllResult {
  readonly saved: readonly UnsavedPhoto[];
  /** Still open and still unsaved, each with the editor's own reason. */
  readonly left: readonly (UnsavedPhoto & { readonly reason: string })[];
}
type SaveAllActions = Pick<CanvasActions, 'saveCurrentDocument' | 'saveProject' | 'showToast' | 'switchDocumentTab'> & Partial<Pick<CanvasActions, 'readProjectSaveDestination'>>;

export const SAVE_ALL_COPY = {
  saving: (at: number, of: number) => `Saving photo ${countText(at)} of ${countText(of)}…`,
  nothing: 'Every open photo is saved.',
  saved: (count: number) => `${countNoun(count, 'photo')} saved.`,
  left: (saved: number, names: readonly string[]) => {
    const shown = names.slice(0, 3).map((name) => `“${shortenName(name, 28)}”`).join(', ');
    const more = names.length > 3 ? ` and ${countText(names.length - 3)} more` : '';
    return `${saved > 0 ? SAVE_ALL_COPY.saved(saved) + ' ' : ''}Not saved, and still open: ${shown}${more}.`;
  },
  notShown: 'This photo could not be brought to the front, which saving it needs.',
  failed: 'The photo could not be saved. Save it by itself to see why.',
} as const;

const NOTICE_KEY = 'save-all';
/** One card for the whole run, over whichever photo or screen is up. */
const notice = (ending: NotificationPolicy['ending']): NotificationPolicy =>
  ({ subject: { kind: 'application', key: NOTICE_KEY }, ending, replaceKey: NOTICE_KEY });
/** A photo just brought to the front may still be loading its full-size pixels. */
const ARRIVAL_WAIT_MS = 15_000;
const RETRY_MS = 300;

/** The open photos that carry the unsaved dot, in the order of their tabs. */
export function unsavedPhotos(): UnsavedPhoto[] {
  const tabsState = useDocumentTabsStore.getState();
  const { document: live, dirty: liveDirty } = useEditorStore.getState();
  const { projects } = useLibraryStore.getState();
  const saved = collectSavedProjectTabIds(tabsState, live, projects);
  const owed = collectProjectOwedTabIds(tabsState, live, projects);
  return tabsState.tabs.flatMap((tab) => {
    const shown = tab.id === tabsState.activeTabId;
    const photo = shown ? live : tab.session?.document;
    if (tab.kind !== 'document' || !photo) return [];
    return ((shown ? liveDirty : tab.dirty) && !saved.has(tab.id)) || owed.has(tab.id) ? [{ tabId: tab.id, documentId: photo.id, title: tab.title }] : [];
  });
}

/** Settles with the last run asked for, whatever became of it. */
let running: Promise<void> | null = null;

/**
 * Saves every open photo that has changes, or only those among `documentIds`, each to where its own Save puts it. Works
 * from the editor and from Projects. Saving needs a photo in front, so it goes through the tabs and comes back to the
 * first; one notice says what was saved and names what was not. Asked again meanwhile, it waits and then looks for itself:
 * the run before may have been for other photos, and one it saved may have been edited since.
 */
export function saveAllPhotos(documentIds?: ReadonlySet<string>, readActions: () => SaveAllActions | null = peekPublishedCanvasActions): Promise<SaveAllResult> {
  const run = running ? running.then(() => saveThem(documentIds, readActions, true)) : saveThem(documentIds, readActions, false);
  const ended = run.then(() => undefined, () => undefined).then(() => { if (running === ended) running = null; });
  running = ended;
  return run;
}

async function saveThem(documentIds: ReadonlySet<string> | undefined, readActions: () => SaveAllActions | null, isFollowUp: boolean): Promise<SaveAllResult> {
  await tabsSettled(ARRIVAL_WAIT_MS);
  const front = () => useDocumentTabsStore.getState().activeTabId;
  const first = front();
  const photos = unsavedPhotos().filter(({ documentId }) => !documentIds || documentIds.has(documentId))
    .sort((a, b) => Number(b.tabId === first) - Number(a.tabId === first));
  const saved: UnsavedPhoto[] = [];
  const left: (UnsavedPhoto & { reason: string })[] = [];
  const say: SaveAllActions['showToast'] = (...words) => readActions()?.showToast(...words);
  if (photos.length === 0) {
    // After a run that said what it saved, "nothing to save" would wipe that away.
    if (!documentIds && !isFollowUp) say(SAVE_ALL_COPY.nothing, 'info', undefined, undefined, notice({ kind: 'timed', delayMs: 4200 }));
    return { saved, left };
  }
  let reason = null as string | null;
  let last = first;
  const stopGathering = gatherNotices((message, tone, policy) => {
    if (policy.replaceKey === NOTICE_KEY || policy.ending.kind === 'condition') return false;
    if (tone !== 'success') reason = message;
    return true;
  });
  try {
    for (const [index, photo] of photos.entries()) {
      reason = null;
      if (photos.length > 1) say(SAVE_ALL_COPY.saving(index + 1, photos.length), 'info', undefined, undefined, notice({ kind: 'condition', key: NOTICE_KEY }));
      if (front() !== photo.tabId) {
        await tabsSettled(ARRIVAL_WAIT_MS);
        await readActions()?.switchDocumentTab(photo.tabId);
      }
      if (front() !== photo.tabId) { left.push({ ...photo, reason: reason ?? SAVE_ALL_COPY.notShown }); continue; }
      last = photo.tabId;
      if (await saveFront(photo, readActions, index > 0 || first !== photo.tabId)) saved.push(photo);
      else left.push({ ...photo, reason: reason ?? SAVE_ALL_COPY.failed });
    }
    // Back to where the person was, unless they have gone to another photo themselves.
    if (front() === last && last !== first) {
      await tabsSettled(ARRIVAL_WAIT_MS);
      if (first !== null) await readActions()?.switchDocumentTab(first);
    }
  } finally {
    stopGathering();
    if (left.length === 0) say(SAVE_ALL_COPY.saved(saved.length), 'success', undefined, undefined, notice({ kind: 'timed', delayMs: 4200 }));
    else say(SAVE_ALL_COPY.left(saved.length, left.map(({ title }) => title)), 'error', undefined,
      left.map(({ title, reason: why }): NotificationDetail => ({ layerName: title, message: why })), notice({ kind: 'dismissed' }));
  }
  return { saved, left };

  async function saveFront({ documentId, tabId }: UnsavedPhoto, read: () => SaveAllActions | null, justArrived: boolean): Promise<boolean> {
    const removedFrom = detachedProjectPhotos.get(documentId);
    // Its Save would open a dialog to choose a file; that is a question for one photo at a time.
    if (removedFrom) { reason = PROJECT_LINKED_COPY.photoRemoved(removedFrom.projectName ?? PROJECT_LINKED_COPY.project); return false; }
    const until = Date.now() + ARRIVAL_WAIT_MS;
    for (;;) {
      const actions = read();
      if (!actions || front() !== tabId) return false;
      if (await (actions.saveCurrentDocument ?? actions.saveProject)()) return true;
      // Only a photo that is still arriving is asked again; nobody can have an edit open on it.
      if (!justArrived || reason !== PROJECT_LINKED_COPY.finishEditing || Date.now() > until) return false;
      await new Promise((resolve) => { window.setTimeout(resolve, RETRY_MS); });
      reason = null;
    }
  }
}
