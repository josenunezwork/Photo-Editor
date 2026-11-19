import {
  buildLocalMethodMarkEvidence,
  deserializeBrandMarkSet,
  withLookPresentation,
  type BrandMarkSet,
} from '@/lib/automation/generalImage/methodBrandMarks';
import { runLocalMethod } from '@/lib/automation/generalImage/methodLocalRunner';
import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import type { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { createMethodCandidateRecord, deriveReviewedMethodDefinition } from '@/lib/automation/project/jobs/projectMethodCandidate';
import { PROJECT_METHOD_COPY } from '@/lib/automation/project/jobs/projectMethodCopy';
import type { ProjectMethodExecutionPorts } from '@/lib/automation/project/jobs/projectMethodExecutor';
import { methodJobJson, projectMethodTargetCurrent, projectMethodTargetHead, readProjectMethodPlan } from '@/lib/automation/project/jobs/projectMethodPlan';
import { methodReviewFailureDigest, projectMethodSource, type ProjectMethodReviewOverride } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { LibraryProject } from '@/lib/library/types';
import { learnProjectBrandMarks } from './projectMethodBrandMarks';
import {
  acceptProjectSample,
  proveProjectMethod,
  saveProvenProjectMethod,
  successorProjectMethod,
  tryProjectMethodOnSamples,
  type ProjectMethodSourceReader,
  type SavedProjectMethod,
} from './projectMethodFlow';

const NONE_MARK_SET_DIGEST = '0'.repeat(64);

export interface ReviewGroupResolveOutcome {
  readonly promoted: number;
  readonly stillNeedsCheck: number;
  readonly total: number;
}

/**
 * Re-runs a held Need a check group in place with a bounded review override (`margin-text-leave-out` or `keep-size`),
 * staging passing candidates into Ready to keep without touching any document or History.
 */
export async function resolveNeedCheckGroupInReview(input: {
  readonly jobId: string;
  readonly ordinals: readonly number[];
  readonly override: ProjectMethodReviewOverride;
  readonly project: LibraryProject;
  readonly database: Pick<
    AutomationJobsDatabase,
    'load' | 'listItems' | 'readProjectMethodMarkSetJson' | 'stageReviewedMethodCandidate' | 'updateReviewedMethodFailure'
  >;
  readonly readSource: ProjectMethodSourceReader;
  readonly subjectEvidence?: ProjectMethodExecutionPorts['subjectEvidence'];
  readonly signal?: AbortSignal;
  readonly onProgress?: (done: number, total: number) => void;
}): Promise<ReviewGroupResolveOutcome> {
  const { jobId, ordinals, override, project, database, readSource, subjectEvidence, signal, onProgress } = input;
  const loaded = await database.load(jobId);
  const job = loaded.job;
  if (!job) throw new Error('The run is no longer available.');
  const { scope, version, proof } = await readProjectMethodPlan(job.plan);
  const derivedDefinition = deriveReviewedMethodDefinition(version.definition, override);
  if (!derivedDefinition) throw new Error('This look cannot run that group action.');

  const { items } = await database.listItems(jobId);
  const itemByOrdinal = new Map(items.map(item => [item.ordinal, item] as const));

  let learnedMarkSet: BrandMarkSet | null = null;
  const markLearning = job.methodMarkLearning;
  if (markLearning?.status === 'ok' && markLearning.markSetDigest !== NONE_MARK_SET_DIGEST) {
    const persisted = await database.readProjectMethodMarkSetJson?.(jobId).catch(() => null);
    if (persisted) learnedMarkSet = deserializeBrandMarkSet(persisted);
    if (!learnedMarkSet && project.documents.length > 0) {
      learnedMarkSet = await learnProjectBrandMarks(project, readSource, signal).catch(() => null);
    }
  } else if (markLearning?.status === 'ok') {
    learnedMarkSet = { photos: 0, distinctPhotos: 0, templates: [] };
  }

  let promoted = 0;
  let stillNeedsCheck = 0;
  const total = ordinals.length;

  const expectedFailureToken = override === 'margin-text-leave-out' ? 'margin-text' : 'source-enlargement-required';

  for (let i = 0; i < total; i++) {
    signal?.throwIfAborted();
    const ordinal = ordinals[i]!;
    const target = scope.targets[ordinal];
    const item = itemByOrdinal.get(ordinal);
    if (!target || !item || item.status !== 'skipped' || !item.needsCheck || !item.methodFailureJson
      || methodReviewFailureDigest(item.methodFailureJson, expectedFailureToken) === null) {
      stillNeedsCheck++;
      onProgress?.(i + 1, total);
      continue;
    }
    if (!projectMethodTargetCurrent(project, scope, target)) {
      stillNeedsCheck++;
      onProgress?.(i + 1, total);
      continue;
    }
    try {
      const source = await readSource(project, target.documentRefId);
      signal?.throwIfAborted();
      const witness = await methodSampleWitness(projectMethodSource(target).id, source);
      if (!witness || methodJobJson(witness) !== methodJobJson(projectMethodSource(target))) {
        stillNeedsCheck++;
        onProgress?.(i + 1, total);
        continue;
      }
      const markEvidence = learnedMarkSet
        ? await buildLocalMethodMarkEvidence(source, learnedMarkSet, witness.pixelDigest)
        : undefined;
      const sourceWithMark = markEvidence ? { ...source, markEvidence } : source;
      const effectiveSubjectEvidence = scope.offlineOnly ? undefined : subjectEvidence;
      const evidence = await effectiveSubjectEvidence?.(derivedDefinition, sourceWithMark, signal).catch(() => undefined);
      signal?.throwIfAborted();
      const result = await runLocalMethod(
        derivedDefinition,
        evidence ? { ...sourceWithMark, evidence } : sourceWithMark,
        proof.parameters,
      );
      if (result.status === 'checks-passed') {
        const record = await createMethodCandidateRecord(jobId, ordinal, result, override, projectMethodTargetHead(target));
        const stored = await database.stageReviewedMethodCandidate(jobId, item.methodFailureJson, record);
        if (stored.status === 'updated') promoted++;
        else stillNeedsCheck++;
      } else {
        if (override === 'margin-text-leave-out' && !result.receipt.failures.includes('margin-text')) {
          const nextFailureJson = methodJobJson(result.receipt);
          if (nextFailureJson !== item.methodFailureJson) {
            await database.updateReviewedMethodFailure(
              jobId,
              ordinal,
              override,
              item.methodFailureJson,
              nextFailureJson,
              PROJECT_METHOD_COPY.failedChecks,
            ).catch(() => undefined);
          }
        }
        stillNeedsCheck++;
      }
    } catch {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      stillNeedsCheck++;
    }
    onProgress?.(i + 1, total);
  }

  return { promoted, stillNeedsCheck, total };
}

export type SaveMarginTextLookOutcome =
  | { readonly status: 'saved'; readonly name: string; readonly version: number }
  | { readonly status: 'already-set' }
  | { readonly status: 'failed' };

/**
 * Saves `marginText: 'leave-out'` as the next proven version of an existing saved look when the person explicitly
 * chooses "Use this for the look from now on" after reviewing the margin-text group action.
 */
export async function saveMarginTextLeaveOutToLook(input: {
  readonly project: LibraryProject;
  readonly savedMethod: SavedProjectMethod;
  readonly readSource: ProjectMethodSourceReader;
  readonly subjectEvidence?: ProjectMethodExecutionPorts['subjectEvidence'];
  readonly markSet?: BrandMarkSet | null;
  readonly signal?: AbortSignal;
}): Promise<SaveMarginTextLookOutcome> {
  const { project, savedMethod, readSource, subjectEvidence, markSet, signal } = input;
  const latest = savedMethod.versions.at(-1);
  if (!latest || latest.version.definition.schema !== 'general-image-method-v6') return { status: 'failed' };
  if (latest.version.definition.artifact.marginText === 'leave-out') return { status: 'already-set' };

  const updated = await withLookPresentation(latest.version, { marginText: 'leave-out' });
  const next = await successorProjectMethod(
    latest.version,
    savedMethod.versions.map(v => v.version),
    updated,
  );
  if (!next) return { status: 'failed' };

  const sampleIds = latest.proof.trials.map(t => t.sample.id);
  const learningDocs = latest.markLearningDocumentIds?.length
    ? project.documents.filter(doc => latest.markLearningDocumentIds!.includes(doc.id))
    : undefined;
  const trials = await tryProjectMethodOnSamples(
    project,
    next,
    latest.proof.parameters,
    sampleIds,
    readSource,
    undefined,
    signal,
    subjectEvidence,
    markSet,
    learningDocs,
  );
  if (signal?.aborted || trials.length !== sampleIds.length || trials.some(t => t.trial?.result.status !== 'checks-passed')) {
    return { status: 'failed' };
  }
  for (const trial of trials) {
    const accepted = await acceptProjectSample(trial);
    if (!accepted) return { status: 'failed' };
  }
  const proved = await proveProjectMethod(next, latest.proof.parameters, trials);
  if (!proved) return { status: 'failed' };
  const saveOutcome = await saveProvenProjectMethod(project.id, proved.context, proved.proof, {
    ...(savedMethod.sourceProjectName ? { sourceProjectName: savedMethod.sourceProjectName } : {}),
    ...(latest.markLearningDocumentIds?.length ? { markLearningDocumentIds: latest.markLearningDocumentIds } : {}),
    ...(latest.provedWithLearnedMarks ? { provedWithLearnedMarks: true as const } : {}),
  });
  if (saveOutcome !== 'saved') return { status: 'failed' };
  return { status: 'saved', name: next.definition.name, version: next.version };
}
