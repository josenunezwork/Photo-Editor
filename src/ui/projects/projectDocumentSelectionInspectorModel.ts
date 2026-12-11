import type { LibraryDocumentRef } from '@/lib/library/types';
import { documentFlag, documentRating, sortDocuments, type DocumentSortOrder } from './browserModel';

export function projectDocumentSelectionPage(documents: readonly LibraryDocumentRef[], selected: ReadonlySet<string>,
  shown: readonly LibraryDocumentRef[], sort: DocumentSortOrder, requestedPage: number) {
  const visible = new Set(shown.map(ref => ref.id));
  const ordered = sortDocuments(documents.filter(ref => selected.has(ref.id)), sort);
  const pages = Math.max(1, Math.ceil(ordered.length / 50));
  const page = Math.max(0, Math.min(requestedPage, pages - 1));
  return { page, pages, total: ordered.length, rows: ordered.slice(page * 50, (page + 1) * 50).map((ref, index) => ({
    id: ref.id, title: ref.title, width: ref.width, height: ref.height, source: ref.source.kind === 'folder' ? 'handle' as const : ref.source.kind,
    rating: documentRating(ref), flag: documentFlag(ref), shown: visible.has(ref.id), position: page * 50 + index + 1,
  })) };
}
