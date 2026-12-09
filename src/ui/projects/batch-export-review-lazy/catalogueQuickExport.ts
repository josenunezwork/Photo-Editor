import type { ProjectPhotoLookState } from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { ProjectMethodFixKind } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import { planConfiguredBatchExportNames } from '@/lib/library/batchExportNamePlanner';
import {
  INDIVIDUAL_BATCH_EXPORT_LIMIT,
  readRememberedBatchExportSettings,
  type BatchExportSettings,
} from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { CATALOGUE_BAND_COPY as COPY } from '@/ui/projects/catalogue-flow/catalogueBandCopy';
import type { ConfirmedBatchExportReview } from './ProjectBatchExportReviewDialog';

/**
 * The project band's one-click export: the settings the export dialog remembered last, always from the saved
 * project appearance. It sits in this lazy folder so it loads with the export chunk, not with Projects (ADR 0148);
 * moved out, its static imports of export settings and naming break the install-precache fence.
 *
 * Remembered settings may say "linked originals"; the band exports the finished photos, so that choice stays a
 * dialog choice (Change…) and is never replayed here. Replace is never remembered (batchExportSettings), and the
 * band never writes to a folder, so conflict handling does not arise.
 */
export function catalogueExportSettings(remembered: BatchExportSettings = readRememberedBatchExportSettings()): BatchExportSettings {
  const { conflictPolicy: _conflict, ...rest } = remembered;
  return { ...rest, sourceChoice: 'edited' };
}

/** Where the export goes: one or two photos download one by one, as the dialog's main button does; more go in a ZIP. */
export function catalogueExportDestination(count: number): 'downloads' | 'zip' {
  return count <= INDIVIDUAL_BATCH_EXPORT_LIMIT ? 'downloads' : 'zip';
}

/** The words beside the band's Export button, so a person sees what one click will make before making it. */
export function catalogueExportSummary(settings: BatchExportSettings, count: number): string {
  const size = settings.longEdgePreset === 'full' ? COPY.exportFullSize
    : settings.longEdgePreset === 'square' ? COPY.exportSquare(settings.customLongEdgePx)
      : COPY.exportLongEdge(settings.longEdgePreset === 'custom' ? settings.customLongEdgePx : Number(settings.longEdgePreset));
  return COPY.exportSummary(COPY.exportFormats[settings.format], size, catalogueExportDestination(count) === 'zip');
}

export interface CatalogueQuickExportRequest {
  readonly documents: readonly LibraryDocumentRef[];
  /** Every exportable photo of the project, in page order, so names match what the dialog would plan. */
  readonly namingUniverse: readonly LibraryDocumentRef[];
  readonly projectName: string;
  readonly scope: string;
  readonly lookStates: ReadonlyMap<string, ProjectPhotoLookState>;
  readonly fixKinds?: ReadonlyMap<string, ProjectMethodFixKind>;
  readonly settings?: BatchExportSettings;
  readonly now?: number;
}

/** The same confirmed review the export dialog hands back, built without the dialog from the remembered settings. */
export function catalogueQuickExport(request: CatalogueQuickExportRequest): ConfirmedBatchExportReview | null {
  const { documents, namingUniverse, projectName, scope, lookStates, fixKinds } = request;
  const exportable = documents.filter(ref => ref.source.kind !== 'placeholder');
  if (exportable.length === 0) return null;
  const settings = request.settings ?? catalogueExportSettings();
  const names = planConfiguredBatchExportNames(exportable, projectName, settings, undefined, namingUniverse);
  const auditContext = settings.includeExportAuditCsv === true ? {
    universe: namingUniverse.map(({ id, title, product }) => ({ id, title, product: product && { ...product } })),
    selectedIds: new Set(exportable.map(photo => photo.id)),
    lookStates: new Map(lookStates),
    lookStatus: 'ready' as const,
    scope,
    capturedAt: request.now ?? Date.now(),
    ...(fixKinds?.size ? { fixKinds } : {}),
  } : undefined;
  return {
    settings,
    destination: { kind: catalogueExportDestination(exportable.length) },
    documents: exportable,
    scope,
    names,
    ...(auditContext ? { auditContext } : {}),
  };
}
