import { loadProjectStrict } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { createId } from '@/model/Layer';
import type { AgentAssignmentRecordV1 } from '@/lib/automation/agent/delegation/agentAssignmentRecord';
import type { ProjectSeriesPreparationInputV1 } from '@/lib/automation/agent/project/projectSeriesAdaptation';
import { digestCreativeSeriesManifestV1, parseCreativeSeriesIntentV1, parseCreativeSeriesManifestV1, parseCreativeSeriesAcceptanceV1 } from '@/lib/automation/agent/creative/creativeSeriesManifest';
import { CREATIVE_SERIES_JOB_KIND, decodeAutomationJobRecord, decodeAutomationJobItem, type AutomationJobItem, type AutomationJobRecord } from './types';

export interface CreativeSeriesContinuationSnapshotV1 {
  readonly job: AutomationJobRecord | null;
  readonly items: readonly AutomationJobItem[];
  readonly corruptCount: number;
  readonly project: LibraryProject | null;
  readonly assignment: Pick<AgentAssignmentRecordV1, 'id' | 'recordDigest' | 'scope' | 'lifecycle'> | null;
}
export interface CreativeSeriesContinuationInputV1 {
  readonly sourceJobId: string;
  readonly preparation: ProjectSeriesPreparationInputV1;
  readonly titles: ReadonlyMap<string, string>;
  readonly isCurrent: () => Promise<boolean>;
}
export type CreativeSeriesRemainingResultV1 =
  | Readonly<{ status: 'ready'; preparation: ProjectSeriesPreparationInputV1; remainingTargetIds: readonly string[] }>
  | Readonly<{ status: 'refused'; reason: 'job-unavailable' | 'evidence-invalid' | 'assignment-changed' | 'anchor-changed' | 'unresolved-publication' | 'nothing-remaining' }>;

/**
 * The truthful terminal state of one target after a Stop.
 *
 * `committed` — a head was installed (including one later put back), so this
 * target is finished and never re-enters remaining work.
 * `cancelled` — nothing was published and the attempt is over, so an explicitly
 * selected fresh review may retry it.
 * `uncertain` — a publication was attempted and its outcome is unknown. It
 * blocks remaining review until the existing restore/journal reconciliation
 * settles it; it never auto-resumes.
 *
 * The Library receipt is the authority, not the item status, because the
 * receipt is written immediately before and after each Library mutation and its
 * stored state machine only moves forward:
 *
 * - `intent` is written before the restore point is minted, and the recipe —
 *   the only caller of `commitHead` — runs only after a `prepared` receipt was
 *   durably recorded. A stored `intent` therefore PROVES no head was installed.
 * - `prepared` means the recipe ran, so a commit may have landed and only the
 *   finish write may have been lost. Just one fact settles it: a live head that
 *   is still the receipt's own pre-run tile proves the swap never happened.
 * - No receipt at all means no reservation was ever made, but only an attempt
 *   that ended in a truthful non-publishing status is retryable; an uncertain
 *   or still-running one without a receipt stays unresolved.
 */
export type CreativeSeriesStoppedSettlementV1 = 'committed' | 'cancelled' | 'uncertain';
export function settleCreativeSeriesStoppedTargetV1(item: AutomationJobItem, ref: LibraryDocumentRef | undefined): CreativeSeriesStoppedSettlementV1 {
  if (item.libraryReviewJournal && item.libraryReviewJournal.state !== 'settled') return 'uncertain';
  const receipt = item.libraryVersion;
  if (receipt?.state === 'committed' || receipt?.state === 'put-back') return 'committed';
  // An attempt that has not ended at all cannot be settled from outside it.
  if (item.status === 'running' || item.status === 'succeeded') return 'uncertain';
  if (!receipt) return item.status === 'pending' || item.status === 'skipped' ? 'cancelled' : 'uncertain';
  if (receipt.state === 'intent') return 'cancelled';
  return ref?.source.kind === 'snapshot' && ref.source.tileDocumentId === receipt.priorTileId ? 'cancelled' : 'uncertain';
}

/** Suggests a new inspection scope only. No old recipe, acceptance, or grant is reused. */
export async function classifyCreativeSeriesRemainingV1(
  snapshot: CreativeSeriesContinuationSnapshotV1,
  continuationId: string,
  accountBoundBackup: boolean,
): Promise<CreativeSeriesRemainingResultV1> {
  const refuse = (reason: Extract<CreativeSeriesRemainingResultV1, { status: 'refused' }>['reason']): CreativeSeriesRemainingResultV1 => ({ status: 'refused', reason });
  try {
    const job = decodeAutomationJobRecord(snapshot.job);
    if (!job || job.plan.kind !== CREATIVE_SERIES_JOB_KIND || job.status !== 'interrupted' || job.lease !== null || !job.plan.creativeSeries || !job.plan.projectLookRollout) return refuse('job-unavailable');
    const evidence = job.plan.creativeSeries;
    const originalIntent = parseCreativeSeriesIntentV1(JSON.parse(evidence.intentJson));
    const manifest = originalIntent && parseCreativeSeriesManifestV1(JSON.parse(evidence.manifestJson), originalIntent);
    const manifestDigest = originalIntent && manifest && await digestCreativeSeriesManifestV1(manifest, originalIntent);
    const acceptance = manifest && manifestDigest === evidence.manifestDigest && parseCreativeSeriesAcceptanceV1(JSON.parse(evidence.acceptanceJson), manifest, manifestDigest);
    if (!originalIntent || !manifest || !acceptance || snapshot.corruptCount !== 0) return refuse('evidence-invalid');
    const scope = job.plan.projectLookRollout;
    if (scope.assignmentId !== manifest.assignmentId || scope.assignmentRecordDigest !== manifest.assignmentDigest || scope.projectId !== manifest.projectId || scope.projectUpdatedAt !== manifest.projectUpdatedAt
      || scope.canaryDocumentRefId !== manifest.canaryRefId || scope.rehearsalDigest !== manifestDigest
      || scope.targetWitnesses.length !== acceptance.selectedCount || snapshot.items.length !== acceptance.selectedCount) return refuse('evidence-invalid');
    const project = snapshot.project; const assignment = snapshot.assignment;
    if (!project || project.id !== manifest.projectId || accountBoundBackup || !assignment || assignment.id !== manifest.assignmentId
      || assignment.recordDigest !== manifest.assignmentDigest || assignment.lifecycle === 'closed' || assignment.scope.kind !== 'project' || assignment.scope.projectId !== manifest.projectId) return refuse('assignment-changed');
    const remaining: string[] = [];
    for (let ordinal = 0; ordinal < acceptance.selectedTargetIds.length; ordinal++) {
      const refId = acceptance.selectedTargetIds[ordinal]!;
      const witness = scope.targetWitnesses[ordinal]; const item = decodeAutomationJobItem(snapshot.items[ordinal]);
      const original = manifest.targets.find(target => target.documentRefId === refId);
      if (!witness || witness.ordinal !== ordinal || witness.documentRefId !== refId || !original || witness.headTileDocumentId !== original.headTileId
        || !item || item.jobId !== job.id || item.ordinal !== ordinal || item.documentRefId !== refId
        || item.attachmentId !== job.plan.attachments[ordinal]?.id) return refuse('evidence-invalid');
      // Confirmed publication remains excluded even after Put Back. A newly
      // inspected continuation cannot silently reapply a completed target, and a
      // genuinely uncertain one must settle before any remaining review is offered.
      const settlement = settleCreativeSeriesStoppedTargetV1(item, project.documents.find(value => value.id === refId));
      if (settlement === 'committed') continue;
      if (settlement === 'uncertain') return refuse('unresolved-publication');
      if (item.status !== 'pending' && item.status !== 'skipped' && item.status !== 'uncertain') return refuse('evidence-invalid');
      remaining.push(refId);
    }
    if (!remaining.length) return refuse('nothing-remaining');
    const groupIds = new Set(manifest.targets.filter(target => remaining.includes(target.documentRefId)).map(target => target.groupId));
    // Retain the original saved canary and every relevant group anchor. Never
    // substitute a later saved head for the example the person originally chose.
    const retainedGroups = originalIntent.groups.filter(group => groupIds.has(group.id) || group.targetRefIds.includes(originalIntent.canaryRefId));
    const anchors = new Set([originalIntent.canaryRefId, ...retainedGroups.map(group => group.anchorRefId)]);
    for (const id of anchors) {
      const original = manifest.targets.find(target => target.documentRefId === id); const ref = project.documents.find(value => value.id === id);
      if (!original || !ref || ref.source.kind !== 'snapshot' || ref.source.tileDocumentId !== original.headTileId || (ref.revisionAtAdd ?? 0) !== original.snapshotRevision) return refuse('anchor-changed');
    }
    const members = new Set([...remaining, ...anchors]);
    const intent = parseCreativeSeriesIntentV1({ ...originalIntent, id: continuationId, revision: originalIntent.revision + 1,
      groups: retainedGroups.map(group => ({ ...group, targetRefIds: group.targetRefIds.filter(id => members.has(id)) })),
      excludedRefIds: [...anchors].filter(id => id !== originalIntent.canaryRefId && !remaining.includes(id)),
      preserveMoodRefIds: originalIntent.preserveMoodRefIds.filter(id => members.has(id)),
      neutralPatches: originalIntent.neutralPatches.filter(patch => members.has(patch.documentRefId)),
    });
    if (!intent) return refuse('evidence-invalid');
    const heads = manifest.targets.filter(target => members.has(target.documentRefId)).map(target => {
      const ref = project.documents.find(value => value.id === target.documentRefId);
      if (!ref || ref.source.kind !== 'snapshot') throw new Error('Missing remaining source.');
      return Object.freeze({ documentRefId: ref.id, headTileId: ref.source.tileDocumentId, snapshotRevision: ref.revisionAtAdd ?? 0, groupId: target.groupId, anchorRefId: target.anchorRefId });
    });
    return { status: 'ready', remainingTargetIds: Object.freeze(remaining), preparation: Object.freeze({ id: continuationId, assignmentId: manifest.assignmentId, assignmentDigest: manifest.assignmentDigest, projectUpdatedAt: project.updatedAt, intent, heads: Object.freeze(heads) }) };
  } catch { return refuse('evidence-invalid'); }
}

export interface CreativeSeriesContinuationLoaderDepsV1 {
  readonly read: (jobId: string) => Promise<CreativeSeriesContinuationSnapshotV1>;
  readonly createId: () => string;
  readonly isAccountBoundBackup: (projectId: string) => boolean;
}
/** A read-only, fresh-state loader for the explicit Jobs continuation panel. */
export function createCreativeSeriesContinuationLoaderV1(jobId: string, deps: CreativeSeriesContinuationLoaderDepsV1) {
  return async (): Promise<CreativeSeriesContinuationInputV1 | null> => {
    try {
      const id = deps.createId(); const snapshot = structuredClone(await deps.read(jobId)); const result = await classifyCreativeSeriesRemainingV1(snapshot, id, snapshot.project !== null && deps.isAccountBoundBackup(snapshot.project.id));
      if (result.status !== 'ready') return null;
      const fingerprint = JSON.stringify(snapshot);
      return { sourceJobId: jobId, preparation: result.preparation, titles: new Map(snapshot.project!.documents.map(ref => [ref.id, ref.title])),
        isCurrent: async () => {
          try { const next = structuredClone(await deps.read(jobId)); return JSON.stringify(next) === fingerprint && (await classifyCreativeSeriesRemainingV1(next, id, next.project !== null && deps.isAccountBoundBackup(next.project.id))).status === 'ready'; }
          catch { return false; }
        },
      };
    } catch { return null; }
  };
}

export async function loadCreativeSeriesRemainingV1(
  jobId: string,
  isAccountBoundBackup: (projectId: string) => boolean,
): Promise<CreativeSeriesContinuationInputV1 | null> {
  const [jobs, assignments] = await Promise.all([
    import('./database'), import('@/lib/automation/agent/delegation/agentAssignmentStore'),
  ]);
  return createCreativeSeriesContinuationLoaderV1(jobId, {
    createId: () => createId('series-remaining'),
    isAccountBoundBackup,
    read: async id => {
      const [loaded, listed] = await Promise.all([jobs.automationJobsDatabase.load(id), jobs.automationJobsDatabase.listItems(id)]);
      const scope = loaded.job?.plan.projectLookRollout;
      const [project, assignmentList] = await Promise.all([scope ? loadProjectStrict(scope.projectId) : Promise.resolve(null), assignments.listAgentAssignmentsV1()]);
      return { job: loaded.job ?? null, items: listed.items, corruptCount: listed.corruptCount, project,
        assignment: assignmentList.status === 'ready' ? assignmentList.assignments.find(value => value.id === scope?.assignmentId) ?? null : null };
    },
  })();
}
