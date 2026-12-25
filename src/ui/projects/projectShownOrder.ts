import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { sortDocuments } from './browserModel';
import { projectUnsavedPhotoIds } from './projectEditorSession';
import { readProjectGridView } from './projectGridViewState';

/**
 * The order the project page last showed its photos in, so a step to the "next" photo from the editor goes where the
 * grid says. Only the page can work the order out (sort, filters, products, results that need a look), so it reports
 * it here. In memory only: after a reload, until the page is seen again, the saved sort stands in.
 */
interface ShownOrder {
  readonly createdAt: number;
  readonly documents: readonly LibraryDocumentRef[];
  readonly shown: readonly LibraryDocumentRef[];
}
const shownByProject = new Map<string, ShownOrder>();

export function rememberProjectShownOrder(project: LibraryProject, shown: readonly LibraryDocumentRef[]): void {
  shownByProject.set(project.id, { createdAt: project.createdAt, documents: project.documents, shown });
}

/**
 * Where Save & Next Photo goes. While other photos of the project are open with unsaved changes, that is the next of
 * those, round to the first: the button is pressed to save what is open, and one it passed over would go out as it was.
 */
export function nextProjectPhoto(project: LibraryProject, refId: string): LibraryDocumentRef | null {
  const tabs = useDocumentTabsStore.getState();
  const editor = useEditorStore.getState();
  const unsaved = projectUnsavedPhotoIds(project, tabs.tabs, tabs.activeTabId, editor.document, editor.dirty);
  if (![...unsaved].some(id => id !== refId)) return photoAfter(project, refId);
  const last = shownByProject.get(project.id);
  const shown = last?.createdAt === project.createdAt ? last.shown.map(ref => ref.id) : [];
  const order = [...new Set([...shown, ...sortDocuments(project.documents, readProjectGridView(project.id).sort).map(ref => ref.id)])];
  const at = order.indexOf(refId);
  const next = [...order.slice(at + 1), ...order.slice(0, Math.max(at, 0))].find(id => unsaved.has(id));
  return project.documents.find(ref => ref.id === next && ref.source.kind !== 'placeholder') ?? photoAfter(project, refId);
}

/** The photo after `refId`, or null on the last one. A reject the grid shows is a stop like any other. */
function photoAfter(project: LibraryProject, refId: string): LibraryDocumentRef | null {
  const sorted = sortDocuments(project.documents, readProjectGridView(project.id).sort);
  const openable = (order: readonly LibraryDocumentRef[]) => order.filter(ref => ref.source.kind !== 'placeholder' || ref.id === refId);
  const after = (order: readonly LibraryDocumentRef[]) => {
    const at = order.findIndex(ref => ref.id === refId);
    return at < 0 ? undefined : order[at + 1] ?? null;
  };
  const last = shownByProject.get(project.id);
  if (last?.createdAt === project.createdAt) {
    const byId = new Map(project.documents.map(ref => [ref.id, ref]));
    const known = new Set(last.documents.map(ref => ref.id));
    // Photos added since the page was seen follow it; a filter the page had on says nothing about them.
    const next = after(openable([...last.shown.flatMap(ref => byId.get(ref.id) ?? []), ...sorted.filter(ref => !known.has(ref.id))]));
    if (next !== undefined) return next;
  }
  // The page was not seen, or it had filtered this photo out: the photo has no place in that order.
  return after(openable(sorted)) ?? null;
}
