import { MAX_DOCUMENT_TABS } from '@/lib/document/documentTabLimit';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { SnapshotOpenTarget } from '@/ui/projects/snapshot-open-lazy/snapshotOpenModel';

/** More photos than these are a long wait and a strip of tabs nobody finds their way in. */
export const MOST_PHOTOS_AT_ONCE = 12;

export function projectPhotoCanOpen(target: SnapshotOpenTarget): boolean {
  return target.kind === 'handle' || target.kind === 'snapshot' && !!target.tileDocumentId;
}

/**
 * Those that open now, in the order given: as many as open at once, and as there are tabs for. One already in a tab stays
 * as it is, so asking again goes on with the photos left over; when all of them are, the last comes to the front.
 */
export function photosToOpenNow(targets: readonly SnapshotOpenTarget[], isOpen: (target: SnapshotOpenTarget) => boolean) {
  const closed = targets.filter(target => !isOpen(target));
  if (closed.length === 0) return { now: targets.slice(-1), left: 0 };
  const { activeTabId, tabs } = useDocumentTabsStore.getState();
  const emptyInFront = useEditorStore.getState().document === null && tabs.some(tab => tab.id === activeTabId && tab.kind === 'empty');
  const room = Math.max(0, MAX_DOCUMENT_TABS - tabs.length + (emptyInFront ? 1 : 0));
  const now = closed.slice(0, Math.min(MOST_PHOTOS_AT_ONCE, room));
  return { now, left: closed.length - now.length };
}
