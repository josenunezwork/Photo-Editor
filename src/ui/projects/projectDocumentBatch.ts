import type { BatchExportFailure, ProjectExportDeliveryKind, ProjectExportManifestIssue } from '@/lib/library/batchExport';
import { batchExportUnconfirmedReason, isAdmittedBatchExportReason, PROJECT_EXPORT_DELIVERY_COPY } from '@/lib/library/batchExportCopy';
import type { BatchExportNamingPlan, BatchExportResume } from '@/lib/library/batchExportNamePlanner';
import type { BatchExportPlanEntry } from '@/lib/library/batchExportNames';
import type { BatchExportDestination, BatchExportSettings } from '@/lib/library/batchExportSettings';
import { ProjectFromNewerVersionError, type ProjectBatchRemovalResult, type ProjectDocumentRemovalGuard, type ProjectMutationResult } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { PROJECT_BATCH_EXPORT_COPY } from './projectBatchExportCopy';
import { PROJECT_DOCUMENT_SELECTION_COPY as COPY } from './projectDetailCopy';

export interface ProjectDocumentTarget {
  id: string;
  title: string;
  sourceKind: LibraryDocumentRef['source']['kind'];
  removalGuard?: ProjectDocumentRemovalGuard;
}
export type ProjectDocumentBatchOperation =
  | { kind: 'rating'; value: number | null }
  | { kind: 'flag'; value: 'pick' | 'reject' | null }
  | { kind: 'clear-product' }
  | { kind: 'remove' }
  | { kind: 'export'; scope: string; keptOnly?: true; resume?: BatchExportResume;
    /** What the export left out and why, as it said before it started; shown on its receipt. */
    leftOut?: string;
    /** An export to the project's destinations; finishing it starts from what each destination still needs. */
    destinations?: true };
/**
 * The resume record of a confirmed export, for "Finish this export". An export with one setting records exactly the
 * three fields it always has; a several-preset export adds each preset as it ran, so the resume reopens them.
 */
export function batchExportResumeOf(review: BatchExportNamingPlan & {
  readonly destination: { readonly kind: BatchExportDestination['kind'] };
  readonly presetRuns?: readonly {
    readonly presetId: string;
    readonly presetName: string;
    readonly folderName: string;
    readonly settings: BatchExportSettings;
    readonly names: readonly BatchExportPlanEntry[];
  }[];
}): BatchExportResume {
  const runs = review.presetRuns;
  return {
    settings: review.settings,
    names: review.names,
    destination: review.destination.kind,
    ...(runs && runs.length > 1
      ? { presets: runs.map(run => ({
        id: run.presetId, name: run.presetName, folderName: run.folderName, settings: run.settings, names: run.names,
      })) }
      : {}),
  };
}
export type ProjectDocumentOutcomeStatus = 'changed' | 'no-op' | 'absent' | 'missing' | 'unconfirmed' | 'not-attempted' | 'download-requested' | 'written' | 'skipped';
export interface ProjectDocumentOutcome {
  target: ProjectDocumentTarget;
  status: ProjectDocumentOutcomeStatus;
  reason?: string;
  /** True when the photo was left alone by the person's own "Skip it" choice, not a fault. */
  skippedExisting?: true;
}
export interface ProjectDocumentBatchResult {
  projectId: string;
  operation: ProjectDocumentBatchOperation;
  outcomes: ProjectDocumentOutcome[];
  exportDelivery?: ProjectExportDeliveryKind;
  /** A folder export's folder name, for the result line only. */
  exportFolderName?: string;
  exportManifestIssue?: ProjectExportManifestIssue;
}

export function isRetryableProjectDocumentOutcome(operation: ProjectDocumentBatchOperation, outcome: ProjectDocumentOutcome): boolean {
  if (outcome.skippedExisting) return false;
  return outcome.status === 'unconfirmed' || (operation.kind === 'export'
    && (outcome.status === 'skipped' || outcome.status === 'not-attempted'));
}

/** Ratings, flags, product details or removals that all landed or had nothing to change: one line says it, with nothing to retry. */
export function isCleanMarkResult({ operation, outcomes }: Pick<ProjectDocumentBatchResult, 'operation' | 'outcomes'>): boolean {
  return (operation.kind === 'rating' || operation.kind === 'flag' || operation.kind === 'clear-product' || operation.kind === 'remove') && outcomes.length > 0
    && outcomes.every(({ status }) => status === 'changed' || status === 'no-op' || status === 'absent');
}

export function captureProjectDocumentTargets(documents: readonly LibraryDocumentRef[]): ProjectDocumentTarget[] {
  return documents.map(({ id, title, source }) => ({ id, title, sourceKind: source.kind }));
}

const MAX_EXPORT_FAILURE_REASON_CHARS = 512;

export function projectDocumentFailureMessage(error: unknown): string {
  if (typeof error === 'string' && Object.values(PROJECT_EXPORT_DELIVERY_COPY).some(message => message === error)) {
    return error;
  }
  // Authored: it says why nothing was changed and what to do.
  if (error instanceof ProjectFromNewerVersionError) return error.message;
  return COPY.mutationFailed;
}

/**
 * Per-photo failure copy for batch exports: keeps closed authored refusals,
 * storage-full messages, source-changed notices, and delivery copy intact
 * (single-line and bounded), and falls back to destination-honest export copy
 * instead of `mutationFailed` for unrecognized errors.
 */
export function projectExportFailureMessage(
  failure: string | Pick<BatchExportFailure, 'reason' | 'storageFull' | 'authored'>,
  delivery?: ProjectExportDeliveryKind,
): string {
  const reason = typeof failure === 'string' ? failure : failure.reason;
  const storageFull = typeof failure === 'string' ? false : failure.storageFull === true;
  const authored = typeof failure === 'string' ? false : failure.authored === true;
  if (reason === PROJECT_BATCH_EXPORT_COPY.sourceChanged || isAdmittedBatchExportReason(reason, { storageFull, authored })) {
    const clean = reason.replace(/[\r\n]+/gu, ' ').trim();
    return clean.length > MAX_EXPORT_FAILURE_REASON_CHARS ? `${clean.slice(0, MAX_EXPORT_FAILURE_REASON_CHARS - 1)}…` : clean;
  }
  return batchExportUnconfirmedReason(delivery);
}

const DEFAULT_REMOVE_BATCH_CHUNK_SIZE = 25;

/** Membership checks are best effort; the native transaction owns final commit evidence. */
export async function runProjectDocumentBatch(projectId: string, targets: readonly ProjectDocumentTarget[], operation: Exclude<ProjectDocumentBatchOperation, { kind: 'export' }>, ports: {
  current: () => boolean;
  project: () => LibraryProject | undefined;
  mutate: (id: string, guard?: ProjectDocumentRemovalGuard) => Promise<ProjectMutationResult>;
  mutateBatch?: (ids: readonly string[], guards?: ReadonlyMap<string, ProjectDocumentRemovalGuard>) => Promise<ProjectBatchRemovalResult>;
  chunkSize?: number;
  stopped?: () => boolean;
  progress: (done: number) => void;
}): Promise<ProjectDocumentBatchResult> {
  const outcomes: ProjectDocumentOutcome[] = [];
  if (operation.kind === 'remove' && ports.mutateBatch) {
    const chunkSize = Math.max(1, Math.floor(ports.chunkSize ?? DEFAULT_REMOVE_BATCH_CHUNK_SIZE));
    for (let offset = 0; offset < targets.length; offset += chunkSize) {
      if (!ports.current() || ports.stopped?.()) break;
      const chunk = targets.slice(offset, offset + chunkSize);
      const project = ports.project();
      if (!project) {
        outcomes.push({ target: chunk[0]!, status: 'missing' });
        break;
      }
      const byId = new Map(project.documents.map((document) => [document.id, document]));
      const chunkOutcomes = new Map<string, ProjectDocumentOutcome>();
      const eligible: ProjectDocumentTarget[] = [];
      const guards = new Map<string, ProjectDocumentRemovalGuard>();
      for (const target of chunk) {
        const ref = byId.get(target.id);
        if (!ref) {
          chunkOutcomes.set(target.id, { target, status: 'absent' });
        } else if (ref.source.kind !== target.sourceKind) {
          chunkOutcomes.set(target.id, { target, status: 'unconfirmed', reason: COPY.sourceChanged });
        } else {
          eligible.push(target);
          if (target.removalGuard) guards.set(target.id, target.removalGuard);
        }
      }
      let projectMissing = false;
      if (eligible.length > 0) {
        try {
          const result = await ports.mutateBatch(
            eligible.map((target) => target.id),
            guards.size > 0 ? guards : undefined,
          );
          if (result.status === 'missing') {
            projectMissing = true;
            chunkOutcomes.set(eligible[0]!.id, { target: eligible[0]!, status: 'missing' });
          } else {
            const removedSet = new Set(result.removedIds);
            const presentAfter = new Set(result.project.documents.map((document) => document.id));
            for (const target of eligible) {
              if (removedSet.has(target.id)) {
                chunkOutcomes.set(target.id, { target, status: 'changed' });
              } else {
                chunkOutcomes.set(target.id, { target, status: !presentAfter.has(target.id) ? 'absent' : 'no-op' });
              }
            }
          }
        } catch {
          // A guard or write failure on one photo falls back to per-photo removal for this chunk only.
          for (const target of eligible) {
            if (!ports.current() || ports.stopped?.()) break;
            try {
              const single = await (target.removalGuard ? ports.mutate(target.id, target.removalGuard) : ports.mutate(target.id));
              if (single.status === 'missing') {
                projectMissing = true;
                chunkOutcomes.set(target.id, { target, status: 'missing' });
                break;
              }
              const present = single.project.documents.some((document) => document.id === target.id);
              chunkOutcomes.set(target.id, { target, status: single.status === 'no-op' && !present ? 'absent' : single.status });
            } catch (error) {
              chunkOutcomes.set(target.id, { target, status: 'unconfirmed', reason: projectDocumentFailureMessage(error) });
            }
          }
        }
      }
      for (const target of chunk) {
        const outcome = chunkOutcomes.get(target.id);
        if (!outcome) break;
        outcomes.push(outcome);
        if (outcome.status === 'missing') break;
      }
      ports.progress(outcomes.length);
      if (projectMissing) break;
    }
    for (const target of targets.slice(outcomes.length)) outcomes.push({ target, status: 'not-attempted' });
    return { projectId, operation, outcomes };
  }

  for (const target of targets) {
    if (!ports.current() || ports.stopped?.()) break;
    const project = ports.project();
    if (!project) { outcomes.push({ target, status: 'missing' }); break; }
    const ref = project.documents.find(document => document.id === target.id);
    if (!ref) outcomes.push({ target, status: 'absent' });
    else if (operation.kind === 'remove' && ref.source.kind !== target.sourceKind) outcomes.push({ target, status: 'unconfirmed', reason: COPY.sourceChanged });
    else {
      try {
        const result = await (target.removalGuard ? ports.mutate(target.id, target.removalGuard) : ports.mutate(target.id));
        if (result.status === 'missing') { outcomes.push({ target, status: 'missing' }); break; }
        const present = result.project.documents.some(document => document.id === target.id);
        outcomes.push({ target, status: result.status === 'no-op' && !present ? 'absent' : result.status });
      } catch (error) {
        outcomes.push({ target, status: 'unconfirmed', reason: projectDocumentFailureMessage(error) });
      }
    }
    ports.progress(outcomes.length);
  }
  for (const target of targets.slice(outcomes.length)) outcomes.push({ target, status: 'not-attempted' });
  return { projectId, operation, outcomes };
}
