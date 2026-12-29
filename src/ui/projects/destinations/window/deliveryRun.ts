/**
 * One destinations export: the review the project's own export runs from, and the record of what it proved. The
 * versions and settings are taken when the run is planned, so an edit made while files are written reads as changed.
 */
import type { BatchExportConflictPolicy, BatchExportDestination } from '@/lib/library/batchExportSettings';
import { recipeFingerprint } from '@/lib/library/deliverables/destination';
import { destinationExportSettings, destinationNames } from '@/lib/library/deliverables/destinationSettings';
import { photoVersionKey, type DeliveryRow, type DestinationDelivery } from '@/lib/library/deliverables/deliveryState';
import type { DeliveryStore } from '@/lib/library/deliverables/deliveryStore';
import type { ReportRow, ReportSection } from '@/lib/library/deliverables/deliveryReport';
import type { Preflight } from '@/lib/library/deliverables/preflight';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { SettledExportPart } from '@/ui/projects/batch-export-review-lazy/batchExportDelivery';
import { plannedBatchExportOutput } from '@/ui/projects/batch-export-review-lazy/batchExportDimensions';
import { presetFolderNames, type PresetExportRun } from '@/ui/projects/batch-export-review-lazy/exportPresetBatch';
import type { ConfirmedBatchExportReview } from '@/ui/projects/batch-export-review-lazy/ProjectBatchExportReviewDialog';
import type { ProjectDocumentBatchOperation } from '@/ui/projects/projectDocumentBatch';
import { DELIVERABLES_COPY as COPY, recipeSummary } from '@/ui/projects/destinations/deliverablesCopy';
import type { ShownDeliveryReport } from '@/ui/projects/destinations/deliveryReports';

/** What one destination would send now, after the checks and the person's "skip these this time". */
export interface PlannedDelivery {
  readonly delivery: DestinationDelivery;
  readonly preflight: Preflight;
  readonly photos: readonly LibraryDocumentRef[];
  readonly skippedIds: ReadonlySet<string>;
}

export interface DeliveryRunInput {
  readonly project: LibraryProject;
  /** Every photo of the project on this device, in its own order: names and numbers are planned over all of them. */
  readonly universe: readonly LibraryDocumentRef[];
  readonly planned: readonly PlannedDelivery[];
  readonly to: BatchExportDestination;
  readonly conflictPolicy: BatchExportConflictPolicy;
  readonly now: Date;
  readonly store: Pick<DeliveryStore, 'record'>;
  readonly onReport: (report: ShownDeliveryReport) => void;
}

const titleOf = (ref: LibraryDocumentRef) => ref.title;

/** Null when no destination has a photo to send. */
export function deliveryRun(input: DeliveryRunInput): { review: ConfirmedBatchExportReview; operation: ProjectDocumentBatchOperation } | null {
  const { project, universe, to, now } = input;
  const going = input.planned.filter(entry => entry.photos.length > 0);
  if (going.length === 0) return null;
  // Named over every destination, not only those with photos to send: "A/B" and "A:B" share a cleaned name, and the
  // number that tells them apart must not move to the other one's folder in a later run.
  const allFolders = presetFolderNames(input.planned.map(entry => entry.delivery.destination.name));
  const folders = going.map(entry => allFolders[input.planned.indexOf(entry)]!);
  const several = going.length > 1;
  const runs = going.map((entry, index): PresetExportRun & { readonly refs: readonly LibraryDocumentRef[] } => {
    const { destination } = entry.delivery;
    const settings = destinationExportSettings(destination.recipe, now, input.conflictPolicy);
    return {
      presetId: destination.id, presetName: destination.name, folderName: folders[index]!, settings, refs: entry.photos,
      names: destinationNames(entry.photos, universe, project.name, settings, plannedBatchExportOutput),
      progress: COPY.run.progress(index + 1, going.length, destination.name),
    };
  });
  const versions = new Map(universe.map(ref => [ref.id, photoVersionKey(ref)]));
  const recipes = going.map(entry => recipeFingerprint(entry.delivery.destination.recipe));
  let unnoted = false;
  let report = null as ShownDeliveryReport | null;
  const show = () => { if (report) input.onReport(unnoted ? { ...report, unnoted: true } : report); };
  const wanted = new Set(going.flatMap(entry => entry.photos.map(ref => ref.id)));
  const first = runs[0]!;
  const scope = several ? COPY.run.scopeAll(going.length) : COPY.run.scopeOne(first.presetName);
  return {
    operation: { kind: 'export', scope, destinations: true },
    review: {
      settings: first.settings,
      destination: to,
      documents: universe.filter(ref => wanted.has(ref.id)),
      scope,
      names: first.names,
      ...(several ? { presetRuns: runs } : {}),
      parts: {
        onPartDelivered: part => {
          const overCap = new Set(part.overCapIds);
          const rows = part.photoIds.flatMap((photoId): DeliveryRow[] => {
            const version = versions.get(photoId);
            return version ? [{
              v: 1, projectId: project.id, projectCreatedAt: project.createdAt, destinationId: going[part.index]!.delivery.destination.id,
              photoId, version, recipe: recipes[part.index]!, at: now.getTime(), via: part.via, receiptId: part.receiptId,
              ...(overCap.has(photoId) ? { overCap: true as const } : {}),
            }] : [];
          });
          input.store.record(rows).catch(() => { unnoted = true; show(); });
        },
        onPartsSettled: parts => {
          const byIndex = new Map(parts.map(part => [part.index, part]));
          const zipLost = to.kind === 'zip' && parts.length === runs.length && parts.every(part => part.delivered.length === 0);
          report = {
            projectName: project.name, at: Date.now(), via: to.kind, ...(to.kind === 'folder' ? { folderName: to.directory.name } : {}),
            sections: [
              ...going.map((entry, index) => reportSection(entry, byIndex.get(index), several ? folders[index] : undefined, zipLost)),
              ...input.planned.filter(entry => !going.includes(entry)).map(entry => reportSection(entry, undefined, undefined, false)),
            ],
          };
          show();
        },
      },
    },
  };
}

function reportSection(
  { delivery, preflight, photos, skippedIds }: PlannedDelivery, part: SettledExportPart | undefined, folder: string | undefined, zipLost: boolean,
): ReportSection {
  const { destination } = delivery;
  const delivered = new Set(part?.delivered);
  const originals = new Set(delivery.photos.filter(photo => photo.original).map(photo => photo.ref.id));
  const rows = photos.map((ref): ReportRow => {
    const photo = titleOf(ref);
    if (delivered.has(ref.id)) {
      const name = part?.names.get(ref.id);
      const isOverCap = part?.overCap.has(ref.id) === true;
      const reason = [originals.has(ref.id) ? COPY.report.original : '', isOverCap ? COPY.report.overCap : ''].filter(Boolean).join('. ');
      return {
        photo, photoId: ref.id, outcome: 'exported', ...(name ? { file: folder ? `${folder}/${name}` : name } : {}),
        ...(reason ? { reason } : {}), ...(isOverCap ? { overCap: true as const } : {}),
      };
    }
    const problem = part?.problems.get(ref.id);
    return problem ? { photo, outcome: 'problem', reason: problem }
      : { photo, outcome: 'not-reached', reason: zipLost ? COPY.report.zipLost : COPY.report.stopped };
  });
  const titles = new Map(delivery.photos.map(({ ref }) => [ref.id, ref.title]));
  const leftOut = (photo: string, reason: string) => { rows.push({ photo, outcome: 'left-out', reason }); };
  for (const check of preflight.checks) {
    if (!check.blocks || check.id === 'elsewhere') continue;
    for (const id of check.photoIds) leftOut(titles.get(id) ?? id, COPY.report.held[check.id === 'draft' ? 'draft' : 'unreadable']);
  }
  for (const id of skippedIds) leftOut(titles.get(id) ?? id, COPY.report.skipped);
  for (const { ref, state, why } of delivery.photos) {
    if (state === 'left-out') leftOut(ref.title, why === 'reject' ? COPY.report.held.reject : why === 'project' ? COPY.report.leftOutOfProject : COPY.report.leftOutByChoice);
  }
  const elsewhere = preflight.checks.find(check => check.id === 'elsewhere')?.photoIds.length ?? 0;
  const again = photos.filter(ref => delivery.photos.some(photo => photo.ref === ref && photo.state === 'current')).length;
  const note = [
    delivery.counts.current - again > 0 ? COPY.report.upToDate(delivery.counts.current - again) : '',
    elsewhere > 0 ? COPY.report.elsewhere(elsewhere) : '',
  ].filter(Boolean).join('. ');
  const maxFileKb = destination.recipe.maxFileKb !== null && destination.recipe.format !== 'png' ? destination.recipe.maxFileKb : undefined;
  return {
    destinationId: destination.id, name: destination.name, recipe: recipeSummary(destination.recipe), rows,
    ...(maxFileKb !== undefined ? { maxFileKb } : {}), ...(note ? { note: `${note}.` } : {}),
  };
}
