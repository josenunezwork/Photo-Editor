import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { projectMethodSource } from './projectMethodTypes';
import type { LibraryProject } from '@/lib/library/types';
import { runLocalMethod, type LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import type { AutomationRunGuard } from '@/lib/automation/recipe/runtime';
import type { AutomationJobsDatabase, AutomationJobMutationResult } from './database';
import type { AutomationJobFence, AutomationJobRecord } from './types';
import { readProjectMethodPlan, projectMethodTargetCurrent, methodJobJson, requireCurrentProjectLook } from './projectMethodPlan';
import { createMethodCandidateRecord } from './projectMethodCandidate';
import { automationJobPhotoCountsLabel } from './jobOutcomeCopy';
import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';

/** Device-only intake; deliberately has no provider, export or publication port. */
export interface ProjectMethodExecutionPorts {
  readonly readSource: (project: LibraryProject, documentRefId: string) => Promise<LocalMethodSource>;
  readonly subjectEvidence?: (definition: GeneralImageMethodDefinition, source: LocalMethodSource, signal?: AbortSignal) => Promise<LocalMethodSource['evidence']>;
  readonly browserSubjectEvidence?: ProjectMethodExecutionPorts['subjectEvidence'];
  readonly markEvidence?: (project: LibraryProject, definition: GeneralImageMethodDefinition, source: LocalMethodSource, signal?: AbortSignal) => Promise<LocalMethodSource['markEvidence']>;
}
function requireWrite(result: AutomationJobMutationResult): void {
  if (result.status !== 'updated') throw new Error(COPY.checkpointRefused);
}
function formatMarkCheckError(error: unknown): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const cleaned = raw
    .replace(/[\r\n\t]+/gu, ' ')
    .replace(/\b(?:Bearer|Basic)\s+\S+/giu, '[redacted]')
    .replace(/data:[^,\s]+,\S+/giu, '[redacted]')
    .replace(/\s+/gu, ' ')
    .trim();
  if (!cleaned) return 'Unexpected error';
  return cleaned.length > 160 ? `${cleaned.slice(0, 157)}…` : cleaned;
}
export async function runProjectMethodJob(job: AutomationJobRecord, fence: AutomationJobFence, database: AutomationJobsDatabase,
  ports: ProjectMethodExecutionPorts, getProject: (id: string) => Promise<LibraryProject | null>, guard: AutomationRunGuard): Promise<void> {
  const { scope, version, proof, projectId } = await readProjectMethodPlan(job.plan);
  await requireCurrentProjectLook(version);
  // The browser port may download model weights. Offline jobs use the installed runner's own subject finder.
  const subjectEvidence = scope.offlineOnly ? undefined : scope.browserOnly ? ports.browserSubjectEvidence : ports.subjectEvidence;
  let fresh = (await database.load(job.id)).job;
  if (!fresh || fresh.status !== 'running') throw new Error(COPY.leaseUnavailable);
  const ledger = await database.listItems(job.id);
  if (ledger.corruptCount || ledger.items.length !== scope.targets.length || !fresh.batchSummary || fresh.batchSummary.resumeSafety !== 'safe'
    || ledger.items.some((item, i) => (item.status === 'succeeded' && !item.methodResult) || item.ordinal !== i || item.documentRefId !== scope.targets[i]?.documentRefId
      || (i < fresh!.batchSummary!.nextOrdinal ? !['succeeded', 'skipped'].includes(item.status) : item.status !== 'pending'))) throw new Error(COPY.ledgerCheck);
  if (fresh.steps[0]?.status === 'pending') requireWrite(await database.updateStep(job.id, fence, 'run-batch', { status: 'running' }));
  let markCheckError: string | null = null;
  for (let ordinal = fresh.batchSummary.nextOrdinal; ordinal < scope.targets.length; ordinal++) {
    await guard.checkpoint?.(); guard.assertActive();
    fresh = (await database.load(job.id)).job;
    if (!fresh || fresh.status !== 'running') throw new Error(COPY.leaseUnavailable);
    if (fresh.control.kind === 'pause') { requireWrite(await database.transition(job.id, fence, { status: 'paused' })); return; }
    if (fresh.control.kind === 'cancel') { requireWrite(await database.finalizeProjectBatchCancellation(job.id, fence, COPY.cancelled)); return; }
    requireWrite(await database.beginItem(job.id, fence, ordinal));
    if (markCheckError !== null) {
      requireWrite(await database.skipItem(job.id, fence, ordinal, COPY.markCheckFailed, true, methodJobJson({ failures: ['mark-check-failed'] })));
      continue;
    }
    const target = scope.targets[ordinal]!;
    let result: Awaited<ReturnType<typeof runLocalMethod>> | null = null;
    let reason: string = COPY.unavailableSource;
    let failureJson: string | undefined;
    try {
      const project = await getProject(projectId);
      if (!projectMethodTargetCurrent(project, scope, target)) reason = COPY.staleSource;
      else {
        const source = await ports.readSource(project!, target.documentRefId);
        guard.assertActive();
        if (methodJobJson(await methodSampleWitness(projectMethodSource(target).id, source)) !== methodJobJson(projectMethodSource(target))) reason = COPY.staleSource;
        else {
          // Never drop brand-mark protection silently: a learning or mark-check error fails closed for the run.
          let markEvidence: LocalMethodSource['markEvidence'];
          try {
            markEvidence = await ports.markEvidence?.(project!, version.definition, source, guard.signal);
          } catch (error) {
            guard.assertActive();
            markCheckError = formatMarkCheckError(error);
            reason = COPY.markCheckFailed;
            failureJson = methodJobJson({ failures: ['mark-check-failed'] });
          }
          if (markCheckError === null) {
            guard.assertActive();
            const sourceWithMark = markEvidence ? { ...source, markEvidence } : source;
            const evidence = await subjectEvidence?.(version.definition, sourceWithMark, guard.signal).catch(() => undefined);
            guard.assertActive();
            result = await runLocalMethod(version.definition, evidence ? { ...sourceWithMark, evidence } : sourceWithMark, proof.parameters);
            reason = COPY.failedChecks;
          }
        }
      }
    } catch { guard.assertActive(); }
    await guard.checkpoint?.(); guard.assertActive();
    if (!result || result.status === 'needs-check') {
      requireWrite(await database.skipItem(job.id, fence, ordinal, reason, true, result ? methodJobJson(result.receipt) : failureJson));
      continue;
    }
    let record: Awaited<ReturnType<typeof createMethodCandidateRecord>>;
    try { record = await createMethodCandidateRecord(job.id, ordinal, result); }
    catch { requireWrite(await database.skipItem(job.id, fence, ordinal, COPY.storageRefused, true)); continue; }
    try {
      const stored = await database.stageMethodCandidate(job.id, fence, record);
      if (stored.status === 'invalid-transition') requireWrite(await database.skipItem(job.id, fence, ordinal, COPY.storageRefused, true));
      else requireWrite(stored);
    } catch (error) {
      // A rejected storage promise can have committed. Preserve uncertainty; never recompute it on resume.
      await database.markItemUncertain(job.id, fence, ordinal, COPY.uncertainStorage);
      throw error;
    }
  }
  fresh = (await database.load(job.id)).job;
  if (!fresh?.batchSummary) throw new Error(COPY.summaryUnavailable);
  if (fresh.steps[0]?.status === 'running') requireWrite(await database.updateStep(job.id, fence, 'run-batch', { status: 'succeeded' }));
  if (fresh.steps[1]?.status === 'pending') requireWrite(await database.updateStep(job.id, fence, 'record-report', { status: 'running' }));
  const baseSummary = automationJobPhotoCountsLabel(fresh.batchSummary, 'prepared');
  const markNote = markCheckError ? `${COPY.markCheckFailed} (${markCheckError})` : null;
  requireWrite(await database.appendArtifact(job.id, fence, { kind: 'report', id: `report:${job.id}`, name: COPY.reportName,
    summary: markNote ? `${baseSummary} ${markNote}` : baseSummary, metrics: { processed: fresh.batchSummary.processed,
      skipped: fresh.batchSummary.skipped, exported: 0, ...(markNote ? { skippedReasons: [markNote.slice(0, 320)] } : {}) }, createdAt: Date.now() }));
  requireWrite(await database.updateStep(job.id, fence, 'record-report', { status: 'succeeded' }));
  requireWrite(await database.transition(job.id, fence, { status: 'succeeded' }));
}
