import type { ProjectPhotoLookState } from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { ProjectMethodFixKind } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import {
  batchExportFolderTemplateGap,
  batchExportTemplateValueGap,
  planConfiguredBatchExportNames,
  type BatchExportNameTokenValues,
} from '@/lib/library/batchExportNamePlanner';
import {
  INDIVIDUAL_BATCH_EXPORT_LIMIT,
  readRememberedBatchExportSettings,
  type BatchExportSettings,
} from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { CATALOGUE_BAND_COPY as COPY } from '@/ui/projects/catalogue-flow/catalogueBandCopy';
import { plannedBatchExportOutput } from './batchExportDimensions';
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

/**
 * Where the export goes: one or two photos download one by one, as the dialog's main button does; more go in a ZIP.
 * A remembered subfolder always goes in a ZIP: a download cannot make a folder (browsers rewrite the '/'), and the
 * dialog refuses Downloads with a subfolder for the same reason.
 */
export function catalogueExportDestination(count: number, settings?: BatchExportSettings): 'downloads' | 'zip' {
  if (settings?.folderTemplate !== undefined) return 'zip';
  return count <= INDIVIDUAL_BATCH_EXPORT_LIMIT ? 'downloads' : 'zip';
}

/** The words beside the band's Export button, so a person sees what one click will make before making it. */
export function catalogueExportSummary(settings: BatchExportSettings, count: number): string {
  const size = settings.longEdgePreset === 'full' ? COPY.exportFullSize
    : settings.longEdgePreset === 'square' ? COPY.exportSquare(settings.customLongEdgePx)
      : COPY.exportLongEdge(settings.longEdgePreset === 'custom' ? settings.customLongEdgePx : Number(settings.longEdgePreset));
  return COPY.exportSummary(COPY.exportFormats[settings.format], size, catalogueExportDestination(count, settings) === 'zip');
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

/**
 * {width} and {height} for a remembered template: the same arithmetic the dialog and the resize step use on the stored
 * dimensions. One click never has a Look, so {look} stays unknown and the template's value gap sends it to the dialog.
 */
function templateTokenValues(
  photos: readonly LibraryDocumentRef[],
  settings: BatchExportSettings,
): BatchExportNameTokenValues {
  const outputSizes = new Map<string, { width: number; height: number }>();
  for (const { id, width, height } of photos) {
    if (!Number.isSafeInteger(width) || width < 1 || !Number.isSafeInteger(height) || height < 1) continue;
    const output = plannedBatchExportOutput(width, height, settings);
    outputSizes.set(id, { width: output.width, height: output.height });
  }
  return { outputSizes };
}

/**
 * The same confirmed review the export dialog hands back, built without the dialog from the remembered settings.
 * Null when there is nothing to export, when the format cannot hold a photo at the remembered size, or when the remembered name or subfolder template needs a value one click cannot
 * fill (no Look, a photo without a stored size, an empty folder name); the caller then opens the dialog, which says why.
 */
export function catalogueQuickExport(request: CatalogueQuickExportRequest): ConfirmedBatchExportReview | null {
  const { documents, namingUniverse, projectName, scope, lookStates, fixKinds } = request;
  const exportable = documents.filter(ref => ref.source.kind !== 'placeholder');
  if (exportable.length === 0) return null;
  const settings = request.settings ?? catalogueExportSettings();
  // One click must not make a photo smaller than the band says; the dialog shows the size the format allows.
  if (exportable.some(({ width, height }) => plannedBatchExportOutput(width, height, settings).formatLimited)) return null;
  // Token values go to the planner only for a template, so the fixed patterns plan exactly as before.
  const tokenValues = settings.namingPattern === 'template'
    ? templateTokenValues([...namingUniverse, ...exportable], settings)
    : undefined;
  if (tokenValues && batchExportTemplateValueGap(exportable, settings, tokenValues) !== null) return null;
  // A subfolder part one click cannot fill ({look}) or an empty folder name goes to the dialog, which says why.
  if (batchExportFolderTemplateGap(exportable, projectName, settings, tokenValues) !== null) return null;
  const names = tokenValues
    ? planConfiguredBatchExportNames(exportable, projectName, settings, undefined, namingUniverse, tokenValues)
    : planConfiguredBatchExportNames(exportable, projectName, settings, undefined, namingUniverse);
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
    destination: { kind: catalogueExportDestination(exportable.length, settings) },
    documents: exportable,
    scope,
    names,
    ...(auditContext ? { auditContext } : {}),
  };
}
