/**
 * What an open photo holds that its project does not. This is the one place that says so: a photo follows its project
 * only while every answer here is no.
 *
 * A tool on the canvas answers through `holdsCanvasWork` (`CanvasView`): whatever lives in `interactionRef`, in one of the
 * stroke refs or in a preview is counted there already. A panel that keeps work anywhere else is added there, as Mend
 * Cut-Out is; work that waits outside the canvas gets a row of its own below.
 */
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { hasActiveMaskPropertiesDraft, hasPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import type { Command } from '@/state/history';
import { useLibraryStore } from '@/state/libraryStore';
import { peekPublishedCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { cropIsPutAway } from '@/ui/canvas/hooks/useCropPutAway';
import { documentShowsUnsaved, readProjectCollectionSaveReceipt } from './projectCollectionSaveState';
import { getProjectDocumentLink } from './projectDocumentLinkState';

export interface OpenProjectPhoto {
  readonly tabId: string;
  readonly document: Document;
  readonly project: LibraryProject;
  readonly photo: LibraryDocumentRef;
}

/** The project version each Keep on an open photo stored, by the step it left in that tab's History. */
const keptVersions = new WeakMap<Command, string>();

export function rememberOpenPhotoKeep(command: Command | null, kept: LibraryDocumentRef): void {
  if (command && kept.source.kind === 'snapshot') keptVersions.set(command, kept.source.tileDocumentId);
}

export function readTab(tabId: string) {
  const { tabs, activeTabId } = useDocumentTabsStore.getState();
  const editor = useEditorStore.getState();
  if (activeTabId === tabId) return { document: editor.document, dirty: editor.dirty, history: editor.history, draft: editor.effectDraft ?? editor.opacityDraft };
  const tab = tabs.find(item => item.id === tabId);
  return { document: tab?.session?.document ?? null, dirty: tab?.dirty ?? false, history: tab?.session?.history,
    draft: tab?.session?.effectDraft ?? tab?.session?.opacityDraft ?? null };
}

/** The Keep whose version the project no longer shows, while it is still the newest step of the tab. */
export function keepOnTop({ tabId, document }: OpenProjectPhoto): Command | null {
  const command = readTab(tabId).history?.undoStack.at(-1);
  const kept = command && keptVersions.get(command);
  return kept && kept === getProjectDocumentLink(document.id)?.head?.tileDocumentId ? command : null;
}

const savedAs = ({ document, project, photo }: OpenProjectPhoto) => readProjectCollectionSaveReceipt(document, project.id, photo.id);
const isOnScreen = ({ tabId }: OpenProjectPhoto) => useDocumentTabsStore.getState().activeTabId === tabId;

const OWN_WORK = {
  /** Changes no version in the project holds. Under a Keep they are looked at once the Keep is taken back. */
  unsavedChange: copy => {
    if (keepOnTop(copy)) return false;
    const saved = savedAs(copy);
    if (saved && copy.photo.versions?.some(version => version.tileDocumentId === saved.tileDocumentId)) return false;
    return documentShowsUnsaved(readTab(copy.tabId).dirty, copy.document, useDocumentTabsStore.getState().savedDocumentByTabId.has(copy.tabId),
      useLibraryStore.getState().projects);
  },
  /** Saved, but flattened or without a mask: the tab alone still has them. */
  layerNotInProject: copy => {
    const saved = savedAs(copy);
    return !keepOnTop(copy) && !!saved && (saved.fidelity !== 'editable' || saved.leftMaskOut === true);
  },
  /** Any new step drops the steps taken back. A Keep among them is still a version in the project. */
  redoStep: ({ tabId }) => readTab(tabId).history?.redoStack.some(command => !keptVersions.has(command)) ?? false,
  /** A slider being moved, or a stroke on its way into History. */
  openSetting: copy => readTab(copy.tabId).draft !== null || (isOnScreen(copy) && (hasPendingRasterCommit() || hasActiveMaskPropertiesDraft())),
  /** A tool, a brush, words being typed, a cut-out being mended, or a draft of Ask. */
  canvasWork: copy => isOnScreen(copy) && peekPublishedCanvasActions()?.holdsCanvasWork?.() === true,
  /** A crop box waiting for the person to come back to Crop; any change of the photo drops it. */
  cropPutAway: ({ document }) => cropIsPutAway(document),
} satisfies Record<string, (copy: OpenProjectPhoto) => boolean>;

export type OwnWork = keyof typeof OWN_WORK;

/** The first thing the photo would lose by following its project, or null when it may follow. */
export function findOwnWork(copy: OpenProjectPhoto): OwnWork | null {
  return (Object.keys(OWN_WORK) as OwnWork[]).find(kind => OWN_WORK[kind](copy)) ?? null;
}
