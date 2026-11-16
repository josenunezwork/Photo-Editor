import type { SnapshotOpenTarget } from '@/ui/projects/snapshot-open-lazy/snapshotOpenModel';
export function projectSelectionCanOpen(targets: readonly SnapshotOpenTarget[]): boolean {
  return targets.length > 0 && targets.every(target => target.kind === 'handle' || target.kind === 'snapshot' && !!target.tileDocumentId);
}
