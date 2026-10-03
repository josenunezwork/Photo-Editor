import type { LibraryDocumentRef } from '@/lib/library/types';
import type { ProjectSourceRecoveryOutcome } from '@/state/libraryStore';

export interface SourceRecoveryTarget {
  id: string;
  title: string;
  addedAt: number;
  width: number;
  height: number;
  layerCount: number;
  reason: 'remote-pending' | 'remote-handle';
  reviewable: boolean;
}
export interface SourceRecoveryRow {
  target: SourceRecoveryTarget;
  selected: boolean;
  status: 'ready' | 'device' | 'blocked' | 'running' | 'unstarted' | ProjectSourceRecoveryOutcome['status'];
  outcome?: ProjectSourceRecoveryOutcome;
  message?: string;
}
export interface SourceRecoveryView {
  phase: 'review' | 'running' | 'settled';
  rows: readonly SourceRecoveryRow[];
  message: string;
  stopping: boolean;
}
export function captureRecoveryTarget(ref: LibraryDocumentRef): SourceRecoveryTarget | null {
  if (ref.source.kind !== 'placeholder') return null;
  return { id: ref.id, title: ref.title.slice(0, 240), addedAt: ref.addedAt,
    width: ref.width, height: ref.height, layerCount: ref.layerCount, reason: ref.source.reason,
    reviewable: ref.title.length <= 240 };
}
export function matchesRecoveryTarget(ref: LibraryDocumentRef, target: SourceRecoveryTarget): boolean {
  return ref.id === target.id && ref.title === target.title && ref.addedAt === target.addedAt
    && ref.width === target.width && ref.height === target.height && ref.layerCount === target.layerCount
    && ref.source.kind === 'placeholder' && ref.source.reason === target.reason;
}
