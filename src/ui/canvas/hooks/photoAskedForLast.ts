import type { DocumentTabSession } from '@/lib/document/documentTabs';
import type { DocumentTabTransitionOutcome, DocumentTabTransitionOwner } from '@/lib/document/documentTabTransitionOutcome';
import { clearHubOpenTransitionFrame, setHubOpenTransitionFrame } from '@/lib/shell/hubOpenTransition';
import { TextureRefusedError } from '@/engine/gl/textureRefusedError';
import type { Document as EditorDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { twoUpArrival } from '@/state/twoUpStore';

import { returningTabView } from './returningTabView';

type ReadTab = (tabId: string) => DocumentTabSession | undefined;

function showArrivingPhoto(tab: DocumentTabSession | undefined, isOpen: boolean): void {
  const arriving = tab?.session?.document;
  if (!tab || !arriving) { clearHubOpenTransitionFrame(); return; }
  if (!isOpen && twoUpArrival(tab.id) !== null) {
    setHubOpenTransitionFrame({ src: '', width: arriving.width, height: arriving.height, documentId: arriving.id, beside: true });
  // A picture older than the photo's last change would show the old version first, then the new one.
  } else if (tab.preview && (tab.previewRevision ?? arriving.revision) === arriving.revision) {
    setHubOpenTransitionFrame({ src: tab.preview, width: arriving.width, height: arriving.height,
      viewport: isOpen ? useEditorStore.getState().viewport : returningTabView(tab.session!), documentId: arriving.id });
  } else clearHubOpenTransitionFrame();
}

/** Shows the picture of whichever photo is on its way, from now until the returned function is called. */
export function showPhotosOnTheirWay(openTabId: string, readTab: ReadTab): () => void {
  const show = (tabId: string | null) => { if (tabId !== null) showArrivingPhoto(readTab(tabId), tabId === openTabId); };
  show(useDocumentTabsStore.getState().arrivingTabId);
  return useDocumentTabsStore.subscribe((now, before) => { if (now.arrivingTabId !== before.arrivingTabId) show(now.arrivingTabId); });
}

/**
 * Reads the photo a person asked for last, however often that changes on the way, and returns its tab: the one they left when
 * they came back to it. Every wait may end with another photo asked for, so each is followed by the question; the caller
 * publishes without a further wait.
 */
export async function loadPhotoAskedForLast({ leaving, readTab, tabInFrontNow, mayStayLoaded, writeLeaving, writeLeftEarlier, load, unload }: Readonly<{
  leaving: DocumentTabSession;
  readTab: ReadTab;
  tabInFrontNow: () => string;
  /** Whether the photo being left may stay in memory beside this one. */
  mayStayLoaded: (arriving: DocumentTabSession) => boolean;
  writeLeaving: (stayLoaded: boolean) => Promise<void>;
  /** Writes away the photos left before this one. Only after a refusal: otherwise nobody waits for it. */
  writeLeftEarlier: () => Promise<void>;
  load: (document: EditorDocument) => Promise<void>;
  unload: (document: EditorDocument) => Promise<unknown>;
}>): Promise<DocumentTabSession> {
  let leftWritten = false;
  let stayedLoaded = false;
  let madeRoom = false;
  for (;;) {
    const front = tabInFrontNow();
    const tab = readTab(front);
    if (!tab) throw new Error('The photo asked for is no longer open.');
    const mayStay = front !== leaving.id && mayStayLoaded(tab);
    // Asked again for each photo: what fits beside a small one may not fit beside the next.
    if (front !== leaving.id && (!leftWritten || (stayedLoaded && !mayStay))) {
      stayedLoaded = mayStay;
      await writeLeaving(mayStay);
      leftWritten = true;
      continue;
    }
    const arriving = front === leaving.id ? (leftWritten ? leaving.session?.document : null) : tab.session?.document;
    // A photo nobody waits for any more may also fail to load.
    if (arriving) try { await load(arriving); } catch (error) {
      if (tabInFrontNow() === front) {
        if (madeRoom || !(error instanceof TextureRefusedError)) throw error;
        // The graphics card has no room for all of them, so every photo but the one asked for goes first after all.
        madeRoom = true;
        if (stayedLoaded && front !== leaving.id) {
          stayedLoaded = false;
          await writeLeaving(false);
        }
        await writeLeftEarlier();
        continue;
      }
    }
    if (tabInFrontNow() === front) return tab;
    if (front === leaving.id) leftWritten = madeRoom = false;
    // Read for nothing: its pixels go back before another photo's come in.
    else if (arriving) try { await unload(arriving); } catch { /* The next visit tries again. */ }
  }
}

export function photoOwner(tab: DocumentTabSession, epoch: number): DocumentTabTransitionOwner {
  const document = tab.session?.document;
  return { tabId: tab.id, document: document ? new WeakRef(document) : null, epoch };
}

/** Read from both stores after the change, so that the observer hears of a photo only when it really is the open one. */
export function publishedPhotoOutcome(tab: DocumentTabSession): DocumentTabTransitionOutcome {
  const state = useEditorStore.getState();
  const { activeTabId, tabs } = useDocumentTabsStore.getState();
  const document = tab.session?.document ?? null;
  const isOpen = state.document === document && activeTabId === tab.id
    && (tabs.find(({ id }) => id === tab.id)?.session?.document ?? null) === document;
  if (!isOpen) return { disposition: 'unconfirmed', code: 'failure' };
  return { disposition: 'completed', code: 'none', owner: photoOwner(tab, state.documentReplacementEpoch) };
}
