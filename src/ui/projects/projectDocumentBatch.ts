import type { ProjectExportDeliveryKind, ProjectExportManifestIssue } from '@/lib/library/batchExport';
import { PROJECT_EXPORT_DELIVERY_COPY } from '@/lib/library/batchExportCopy';
import type { BatchExportNamingPlan, BatchExportResume } from '@/lib/library/batchExportNamePlanner';
import type { BatchExportPlanEntry } from '@/lib/library/batchExportNames';
import type { BatchExportDestination, BatchExportSettings } from '@/lib/library/batchExportSettings';
import type { ProjectDocumentRemovalGuard, ProjectMutationResult } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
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
  | { kind: 'export'; scope: string; keptOnly?: true; resume?: BatchExportResume };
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
}
export interface ProjectDocumentBatchResult {
  projectId: string;
  operation: ProjectDocumentBatchOperation;
  outcomes: ProjectDocumentOutcome[];
  exportDelivery?: ProjectExportDeliveryKind;
  exportManifestIssue?: ProjectExportManifestIssue;
}

export function isRetryableProjectDocumentOutcome(operation: ProjectDocumentBatchOperation, outcome: ProjectDocumentOutcome): boolean {
  return outcome.status === 'unconfirmed' || (operation.kind === 'export'
    && (outcome.status === 'skipped' || outcome.status === 'not-attempted'));
}

export function captureProjectDocumentTargets(documents: readonly LibraryDocumentRef[]): ProjectDocumentTarget[] {
  return documents.map(({ id, title, source }) => ({ id, title, sourceKind: source.kind }));
}

export function projectDocumentFailureMessage(error: unknown): string {
  if (typeof error === 'string' && Object.values(PROJECT_EXPORT_DELIVERY_COPY).some(message => message === error)) {
    return error;
  }
  return COPY.mutationFailed;
}

/** Membership checks are best effort; the native transaction owns final commit evidence. */
export async function runProjectDocumentBatch(projectId: string, targets: readonly ProjectDocumentTarget[], operation: Exclude<ProjectDocumentBatchOperation, { kind: 'export' }>, ports: {
  current: () => boolean;
  project: () => LibraryProject | undefined;
  mutate: (id: string, guard?: ProjectDocumentRemovalGuard) => Promise<ProjectMutationResult>;
  progress: (done: number) => void;
}): Promise<ProjectDocumentBatchResult> {
  const outcomes: ProjectDocumentOutcome[] = [];
  for (const target of targets) {
    if (!ports.current()) break;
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
