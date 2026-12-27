import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';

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

export const lastShownOrder = (projectId: string): ShownOrder | undefined => shownByProject.get(projectId);
