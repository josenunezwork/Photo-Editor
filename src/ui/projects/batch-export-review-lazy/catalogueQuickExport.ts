import type { ProjectPhotoLookState } from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { ProjectMethodFixKind } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import {
  batchExportFolderTemplateGap,
  batchExportTemplateValueGap,
  planConfiguredBatchExportNames,
  type BatchExportNamePlanOptions,
  type BatchExportNameTokenValues,
} from '@/lib/library/batchExportNamePlanner';
import type { ExportWrittenNames } from '@/lib/library/exportRecord/exportChanged';
import { parseFolderTemplate, parseNameTemplate } from '@/lib/library/batchExportNameTemplate';
import type { BatchExportPreset } from '@/lib/library/batchExportPresets';
import {
  altTextTemplateNeedsLook,
  DEFAULT_BATCH_EXPORT_SETTINGS,
  INDIVIDUAL_BATCH_EXPORT_LIMIT,
  parseAltTextTemplate,
  readRememberedBatchExportSettings,
  type BatchExportSettings,
} from '@/lib/library/batchExportSettings';
import type { PhotoDecisions } from '@/lib/library/deliverables/photoStanding';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { PROJECT_STATUS_BAND_COPY as COPY } from '@/ui/projects/catalogue-flow/projectStatusBandCopy';
import { PROJECT_BATCH_EXPORT_COPY } from '@/ui/projects/projectBatchExportCopy';
import { leftOutPhotoIds } from '@/ui/projects/projectExportPlan';
import { plannedBatchExportOutput } from './batchExportDimensions';
import { BATCH_EXPORT_REVIEW_COPY } from './batchExportReviewCopy';
import { MIN_PRESET_BATCH, presetFolderNames, type PresetExportRun } from './exportPresetBatch';
import type { ConfirmedBatchExportReview } from './ProjectBatchExportReviewDialog';
import { exportGap } from './export-record/exportGap';
import { exportLeftOutText } from './export-record/exportRecordCopy';
import { projectExportStart } from './projectExportStart';
import { exportEdgeOf, secondEdgeOf, twoSizePresets, writtenEdge } from './twoSizeExport';

/**
 * The project band's one-click export: the settings this project's own last export ran with, always from the saved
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
 * The band's settings for this project. A `first` export without any of its own goes with the app's plain ones, which the
 * band names. One that went out before, nobody knows how, gets null: then the press opens the window.
 */
export function catalogueOwnExportSettings(projectId: string, first = false): BatchExportSettings | null {
  const own = projectExportStart(projectId).settings ?? (first ? DEFAULT_BATCH_EXPORT_SETTINGS : null);
  return own && catalogueExportSettings(own);
}

/**
 * What this project's last export ran with when it was more than one: its two sizes, or its several presets (in list
 * order). Two sizes that have become the same are one export. Null when a preset is no longer what the project went out
 * with: then the press opens the window, which says what is different.
 */
export function catalogueExportPresets(projectId: string): readonly BatchExportPreset[] | null {
  const { secondEdge, presets, changed } = projectExportStart(projectId);
  if (changed.length > 0) return null;
  if (secondEdge === null) return presets;
  const settings = catalogueOwnExportSettings(projectId);
  if (!settings) return [];
  const edge = writtenEdge(secondEdge, settings);
  return edge === exportEdgeOf(settings) ? [] : twoSizePresets(settings, edge);
}

const isTwoSizes = (presets: readonly BatchExportPreset[]) => secondEdgeOf(presets.map(preset => preset.id)) !== null;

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
export function catalogueExportSummary(
  settings: BatchExportSettings,
  count: number,
  presets?: readonly BatchExportPreset[],
): string {
  if (presets && isTwoSizes(presets)) {
    // The two sizes as their folders are named. The ZIP goes unsaid: the band has room for the sizes only.
    const sizes = presets.map(preset => preset.name.toLowerCase()).join(' and ');
    return COPY.exportSummary(COPY.exportFormats[settings.format], settings.longEdgePreset === 'square' ? `${sizes} square` : sizes, false);
  }
  if (presets && presets.length >= MIN_PRESET_BATCH) return COPY.exportPresetsSummary(presets.length);
  const size = settings.longEdgePreset === 'full' ? COPY.exportFullSize
    : settings.longEdgePreset === 'square' ? COPY.exportSquare(settings.customLongEdgePx)
      : COPY.exportLongEdge(settings.longEdgePreset === 'custom' ? settings.customLongEdgePx : Number(settings.longEdgePreset));
  return COPY.exportSummary(COPY.exportFormats[settings.format], size, catalogueExportDestination(count, settings) === 'zip');
}

/**
 * What one click leaves behind, in the export dialog's words, or null. Export Changed names only the photos still
 * waiting for the person: its own line already says it sends what changed.
 */
export function catalogueExportLeftOut({ documents, project, decisions: { lookStates, fixKinds }, changedOnly }: {
  readonly documents: readonly LibraryDocumentRef[];
  /** Every photo of the project, those on another device included. */
  readonly project: readonly LibraryDocumentRef[];
  readonly decisions: PhotoDecisions;
  readonly changedOnly: boolean;
}): string | null {
  const { notInExport } = exportGap({
    universe: project.filter(ref => ref.source.kind !== 'placeholder'),
    elsewhere: project.filter(ref => ref.source.kind === 'placeholder'),
    included: documents, lookStates, fixedPhotoIds: new Set(fixKinds.keys()), leftOutIds: leftOutPhotoIds(fixKinds), lookStatusReady: true,
  });
  return exportLeftOutText(changedOnly
    ? notInExport.filter(photo => photo.why === 'need-you' || photo.why === 'ready-not-kept') : notInExport);
}

/** The band's words for what one press would send, or null when it opens the window. */
export function catalogueProjectExportSummary(projectId: string, count: number, first = false): string | null {
  const presets = catalogueExportPresets(projectId);
  const settings = presets && (catalogueOwnExportSettings(projectId, first) ?? presets[0]?.settings);
  return settings ? catalogueExportSummary(settings, count, presets) : null;
}

export interface CatalogueQuickExportRequest {
  /** The project never went out before. */
  readonly first?: boolean;
  readonly documents: readonly LibraryDocumentRef[];
  /** Every exportable photo of the project, in page order, so names match what the dialog would plan. */
  readonly namingUniverse: readonly LibraryDocumentRef[];
  readonly projectName: string;
  readonly scope: string;
  readonly lookStates: ReadonlyMap<string, ProjectPhotoLookState>;
  readonly fixKinds?: ReadonlyMap<string, ProjectMethodFixKind>;
  readonly settings?: BatchExportSettings;
  /** The presets to run; absent, what this project's last export ran with (by `projectId`) is used. */
  readonly presets?: readonly BatchExportPreset[];
  readonly projectId?: string;
  readonly preserveCatalogueSequence?: boolean;
  /** Each photo's last written file names from the export record, reused per size on Export Changed. */
  readonly lastExportedNames?: ExportWrittenNames;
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

function planSingleQuickExportNames(
  exportable: readonly LibraryDocumentRef[],
  namingUniverse: readonly LibraryDocumentRef[],
  projectName: string,
  settings: BatchExportSettings,
  preserveCatalogueSequence: boolean,
  lastExportedNames?: ExportWrittenNames,
  recordFolder?: string,
) {
  // One click must not make a photo smaller than the band says; the dialog shows the size the format allows.
  if (exportable.some(({ width, height }) => plannedBatchExportOutput(width, height, settings).formatLimited)) return null;
  const usesTemplate = settings.namingPattern === 'template';
  const usesFolder = settings.folderTemplate !== undefined;
  if (usesTemplate && !parseNameTemplate(settings.nameTemplate ?? '').ok) return null;
  if (usesFolder && !parseFolderTemplate(settings.folderTemplate ?? '').ok) return null;
  // Token values go to the planner only for a template (name or subfolder), so the fixed patterns plan exactly as before.
  const tokenValues = usesTemplate || usesFolder
    ? templateTokenValues([...namingUniverse, ...exportable], settings)
    : undefined;
  if (usesTemplate && batchExportTemplateValueGap(exportable, settings, tokenValues) !== null) return null;
  // A subfolder part one click cannot fill ({look}) or an empty folder name goes to the dialog, which says why.
  if (batchExportFolderTemplateGap(exportable, projectName, settings, tokenValues) !== null) return null;
  if (settings.includeExportListCsv === true && (settings.altTextTemplate ?? '').trim().length > 0) {
    const parsedAlt = parseAltTextTemplate(settings.altTextTemplate ?? '');
    if (!parsedAlt.ok || altTextTemplateNeedsLook(parsedAlt.parts, undefined)) return null;
  }
  const planOptions: BatchExportNamePlanOptions | undefined = preserveCatalogueSequence
    ? {
      preserveCatalogueSequence: true,
      ...(lastExportedNames?.size ? { lastWrittenNames: lastExportedNames, ...(recordFolder ? { recordFolder } : {}) } : {}),
    }
    : undefined;
  return planOptions
    ? planConfiguredBatchExportNames(exportable, projectName, settings, undefined, namingUniverse, tokenValues, planOptions)
    : tokenValues
      ? planConfiguredBatchExportNames(exportable, projectName, settings, undefined, namingUniverse, tokenValues)
      : planConfiguredBatchExportNames(exportable, projectName, settings, undefined, namingUniverse);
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
  const preserveCatalogueSequence = request.preserveCatalogueSequence ?? scope === PROJECT_BATCH_EXPORT_COPY.photoScopes.changed;
  const makeAuditContext = () => ({
    universe: namingUniverse.map(({ id, title, product }) => ({ id, title, product: product && { ...product } })),
    selectedIds: new Set(exportable.map(photo => photo.id)),
    lookStates: new Map(lookStates),
    lookStatus: 'ready' as const,
    scope,
    capturedAt: request.now ?? Date.now(),
    ...(fixKinds?.size ? { fixKinds } : {}),
  });
  const activePresets = request.presets ?? (request.projectId ? catalogueExportPresets(request.projectId) : []);
  if (!activePresets) return null;
  if (activePresets.length >= MIN_PRESET_BATCH) {
    const folders = presetFolderNames(activePresets.map(preset => preset.name));
    const twoSizes = isTwoSizes(activePresets);
    const presetRuns: PresetExportRun[] = [];
    for (const [index, preset] of activePresets.entries()) {
      const presetSettings = catalogueExportSettings(preset.settings);
      const presetNames = planSingleQuickExportNames(
        exportable, namingUniverse, projectName, presetSettings, preserveCatalogueSequence, request.lastExportedNames, folders[index]!,
      );
      if (!presetNames) return null;
      presetRuns.push({
        presetId: preset.id,
        presetName: preset.name,
        folderName: folders[index]!,
        ...(twoSizes ? { progress: BATCH_EXPORT_REVIEW_COPY.secondSize.progress(index + 1, preset.name) } : {}),
        settings: presetSettings,
        names: presetNames,
      });
    }
    const auditContext = presetRuns.some(run => run.settings.includeExportAuditCsv === true)
      ? makeAuditContext()
      : undefined;
    return {
      settings: presetRuns[0]!.settings,
      destination: { kind: 'zip' },
      documents: exportable,
      scope,
      names: presetRuns[0]!.names,
      presetRuns,
      ...(auditContext ? { auditContext } : {}),
    };
  }
  const settings = request.settings ?? (request.projectId ? catalogueOwnExportSettings(request.projectId, request.first) : catalogueExportSettings());
  if (!settings) return null;
  const names = planSingleQuickExportNames(
    exportable, namingUniverse, projectName, settings, preserveCatalogueSequence, request.lastExportedNames,
  );
  if (!names) return null;
  const auditContext = settings.includeExportAuditCsv === true ? makeAuditContext() : undefined;
  return {
    settings,
    destination: { kind: catalogueExportDestination(exportable.length, settings) },
    documents: exportable,
    scope,
    names,
    ...(auditContext ? { auditContext } : {}),
  };
}

export { LastUsedExportOffer } from './ExportStartNotes';
export { lastUsedElsewhere } from './projectExportStart';
export { watchProjectExportSettings, writeProjectExportSettings } from '@/lib/library/projectExportSettings';
