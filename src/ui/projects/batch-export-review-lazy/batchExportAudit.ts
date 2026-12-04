import type { ProjectPhotoLookState } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { quoteCsvCell } from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { ProjectPhotoLookStatus } from '@/ui/projects/useProjectPhotoLookStates';

export const BATCH_EXPORT_AUDIT_FILE_NAME = 'export-audit.csv';

export interface BatchExportAuditContext {
  readonly universe: readonly Pick<LibraryDocumentRef, 'id' | 'title' | 'product'>[];
  readonly selectedIds: ReadonlySet<string>;
  readonly lookStates: ReadonlyMap<string, ProjectPhotoLookState>;
  readonly lookStatus: ProjectPhotoLookStatus | undefined;
  readonly scope: string;
  readonly capturedAt: number;
}

export function buildExportAuditCsv(
  { universe, selectedIds, written, lookStates, lookStatus }: BatchExportAuditContext & {
    readonly written: ReadonlyMap<string, string>;
  },
): string {
  const rows = [['Photo', 'SKU', 'Selected', 'Look state', 'Output file', 'Disposition'].map(quoteCsvCell).join(',')];
  const seen = new Set<string>();
  for (const { id, title, product } of universe) {
    if (seen.has(id)) continue;
    seen.add(id);
    const selected = selectedIds.has(id);
    const lookState = lookStatus === 'ready' ? lookStates.get(id) ?? 'none' : 'unknown';
    const output = written.get(id) ?? '';
    const disposition = output ? 'written' : selected ? 'selected-not-written' : 'not-selected';
    rows.push([title, product?.sku ?? product?.handle ?? '', String(selected), lookState, output, disposition]
      .map(quoteCsvCell).join(','));
  }
  return rows.join('\r\n') + '\r\n';
}
