import type { DocumentTabSession } from '@/lib/document/documentTabs';

/** Thumbnails and provenance may settle at idle without changing the tab's document or history. */
export function sameSnapshotOpenTabDocuments(next: readonly DocumentTabSession[], previous: readonly DocumentTabSession[]): boolean {
  return next.length === previous.length && next.every((tab, index) => {
    const before = previous[index];
    return tab.id === before.id && tab.kind === before.kind && tab.session?.document === before.session?.document
      && tab.session?.history === before.session?.history;
  });
}
