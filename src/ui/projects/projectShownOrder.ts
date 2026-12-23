import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { sortDocuments } from './browserModel';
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

/** The photo after `refId`, or null on the last one. A reject the grid shows is a stop like any other. */
export function nextProjectPhoto(project: LibraryProject, refId: string): LibraryDocumentRef | null {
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
