import type { ProjectPhotoLookState } from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { ProjectMethodFixKind } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import { quoteCsvCell } from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { ProjectPhotoLookStatus } from '@/ui/projects/useProjectPhotoLookStates';

export const BATCH_EXPORT_AUDIT_FILE_NAME = 'export-audit.csv';

/**
 * Column order is a persisted format that agents parse by position. Version 2 appends `Resolution` after the six
 * version-1 columns and changes nothing before it; a version-1 reader that takes the first six columns keeps working.
 */
export const BATCH_EXPORT_AUDIT_COLUMNS = ['Photo', 'SKU', 'Selected', 'Look state', 'Output file', 'Disposition', 'Resolution'] as const;

/** How a photo ended up in this run: a Keep, a fix the person recorded, a Hold, or nothing. */
export type BatchExportAuditResolution = 'kept' | 'fixed-by-hand' | 'fixed-with-ask' | 'original' | 'left-out' | 'held' | 'none' | 'unknown';

const FIX_RESOLUTION: Readonly<Record<ProjectMethodFixKind, BatchExportAuditResolution>> = {
  'by-hand': 'fixed-by-hand',
  ask: 'fixed-with-ask',
  original: 'original',
  'left-out': 'left-out',
};

export interface BatchExportAuditContext {
  readonly universe: readonly Pick<LibraryDocumentRef, 'id' | 'title' | 'product'>[];
  readonly selectedIds: ReadonlySet<string>;
  readonly lookStates: ReadonlyMap<string, ProjectPhotoLookState>;
  readonly lookStatus: ProjectPhotoLookStatus | undefined;
  readonly scope: string;
  readonly capturedAt: number;
  /** The fix kind of each photo the person resolved on the device. Absent or empty means there are no fixes. */
  readonly fixKinds?: ReadonlyMap<string, ProjectMethodFixKind>;
  /** Photos held in Review and not otherwise resolved. */
  readonly heldIds?: ReadonlySet<string>;
}

function resolutionOf(id: string, lookState: ProjectPhotoLookState | undefined, context: Pick<BatchExportAuditContext, 'fixKinds' | 'heldIds'>): BatchExportAuditResolution {
  if (lookState === 'kept') return 'kept';
  const fix = context.fixKinds?.get(id);
  if (fix) return FIX_RESOLUTION[fix];
  return context.heldIds?.has(id) ? 'held' : 'none';
}

export function buildExportAuditCsv(
  { universe, selectedIds, written, lookStates, lookStatus, fixKinds, heldIds }: BatchExportAuditContext & {
    readonly written: ReadonlyMap<string, string>;
  },
): string {
  const rows = [BATCH_EXPORT_AUDIT_COLUMNS.map(quoteCsvCell).join(',')];
  const seen = new Set<string>();
  for (const { id, title, product } of universe) {
    if (seen.has(id)) continue;
    seen.add(id);
    const selected = selectedIds.has(id);
    const lookState = lookStatus === 'ready' ? lookStates.get(id) ?? 'none' : 'unknown';
    // A fix reads as `fixed` unless the photo is kept, which stays the stronger state.
    const shownState = lookStatus === 'ready' && fixKinds?.has(id) && lookState !== 'kept' ? 'fixed' : lookState;
    const resolution = lookStatus === 'ready' && lookState !== 'unknown' ? resolutionOf(id, lookState, { fixKinds, heldIds }) : 'unknown';
    const output = written.get(id) ?? '';
    const disposition = output ? 'written' : selected ? 'selected-not-written' : 'not-selected';
    rows.push([title, product?.sku ?? product?.handle ?? '', String(selected), shownState, output, disposition, resolution]
      .map(quoteCsvCell).join(','));
  }
  return rows.join('\r\n') + '\r\n';
}
