import {
  APPROVED_MARGIN_MARK_RULES,
  buildApprovedMarginTextSetting,
  buildLocalMethodMarkEvidence,
  deserializeBrandMarkSet,
  encodeApprovedMarginMarkPng,
  groupProposedMarginMarks,
  matchApprovedMarginMark,
  proposeDetachedMarginMarks,
  withLookPresentation,
  type BrandMarkRaster,
  type BrandMarkSet,
  type DetachedMarginMarkProposal,
} from '@/lib/automation/generalImage/methodBrandMarks';
import {
  buildCapabilitySetRasters,
  openMethodCapabilitySessions,
  resolveBrowserCapabilitySandboxFactory,
} from '@/lib/automation/generalImage/methodCapabilitySessions';
import type { CapabilitySandboxFactory } from '@/lib/automation/generalImage/capability/capabilityProof';
import { runLocalMethod, type LocalMethodCapabilitySessionHandle } from '@/lib/automation/generalImage/methodLocalRunner';
import { decodeApprovedMarginMarkSpecs, validateLocalMethodMarkEvidence } from '@/lib/automation/generalImage/methodLocalSubject';
import type { GeneralImageMethodApprovedMarginMark, GeneralImageMethodMarginText } from '@/lib/automation/generalImage/methodRecipeTypes';
import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import type { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { createMethodCandidateRecord, deriveReviewedMethodDefinition } from '@/lib/automation/project/jobs/projectMethodCandidate';
import { PROJECT_METHOD_COPY } from '@/lib/automation/project/jobs/projectMethodCopy';
import { projectMethodPhotos } from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { ProjectMethodExecutionPorts } from '@/lib/automation/project/jobs/projectMethodExecutor';
import { methodJobJson, projectMethodTargetCurrent, projectMethodTargetHead, readProjectMethodPlan } from '@/lib/automation/project/jobs/projectMethodPlan';
import {
  isMarginTextReviewOverride,
  methodReviewFailureDigest,
  projectMethodSource,
  type ProjectMethodReviewOverride,
} from '@/lib/automation/project/jobs/projectMethodTypes';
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

export interface ReviewMarginMarkOption {
  readonly id: string;
  readonly photoCount: number;
  readonly mark: GeneralImageMethodApprovedMarginMark;
  /** True when the mark contains a connected or overlapping object that cannot be cleanly split; shown with no checkbox. */
  readonly ambiguous?: boolean;
}

export interface ScannedMarginTextMarks {
  readonly overflow: boolean;
  readonly marks: readonly ReviewMarginMarkOption[];
  /** Maps each scanned ordinal to the distinct mark IDs that must all be ticked before that photo is eligible, or null if held. */
  readonly markIdsByOrdinal: ReadonlyMap<number, readonly string[] | null>;
}

/** A photo becomes eligible only when every detached mark proposed on it is ticked by the person. */
export function eligibleMarginTextOrdinals(
  scanned: ScannedMarginTextMarks,
  tickedIds: ReadonlySet<string>,
): number[] {
  if (scanned.overflow) return [];
  const eligible: number[] = [];
  for (const [ordinal, requiredIds] of scanned.markIdsByOrdinal) {
    if (requiredIds && requiredIds.length > 0 && requiredIds.every(id => tickedIds.has(id))) {
      eligible.push(ordinal);
    }
  }
  return eligible;
}

/**
 * Scans held `margin-text` photos on this device, runs the strict detached-mark proposer (never deciding),
 * and groups distinct marks by appearance across the group using the shared template pixel matcher.
 */
export async function scanMarginTextGroupMarks(input: {
  readonly jobId: string;
  readonly ordinals: readonly number[];
  readonly project: LibraryProject;
  readonly database: Pick<AutomationJobsDatabase, 'load' | 'listItems' | 'readProjectMethodMarkSetJson'>;
  readonly readSource: ProjectMethodSourceReader;
  readonly signal?: AbortSignal;
}): Promise<ScannedMarginTextMarks> {
  const { jobId, ordinals, project, database, readSource, signal } = input;
  const loaded = await database.load(jobId);
  const job = loaded.job;
  if (!job) return { overflow: false, marks: [], markIdsByOrdinal: new Map() };
  const { scope, version } = await readProjectMethodPlan(job.plan);
  if (version.definition.schema !== 'general-image-method-v6') {
    return { overflow: false, marks: [], markIdsByOrdinal: new Map() };
  }
  const existingSetting = version.definition.artifact.marginText;
  const existingMarks = typeof existingSetting === 'object' ? existingSetting.marks : [];
  const decodedExisting = await decodeApprovedMarginMarkSpecs(existingSetting);
  const existingRasters: readonly BrandMarkRaster[] = decodedExisting.status === 'approved' ? decodedExisting.marks : [];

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

  const perPhoto: { readonly photoId: string; readonly image: BrandMarkRaster; readonly proposal: DetachedMarginMarkProposal }[] = [];
  const markIdsByOrdinal = new Map<number, readonly string[] | null>();

  for (const ordinal of ordinals) {
    signal?.throwIfAborted();
    markIdsByOrdinal.set(ordinal, null);
    const target = scope.targets[ordinal];
    if (!target || !projectMethodTargetCurrent(project, scope, target)) continue;
    try {
      const source = await readSource(project, target.documentRefId);
      signal?.throwIfAborted();
      const witness = await methodSampleWitness(projectMethodSource(target).id, source);
      if (!witness || methodJobJson(witness) !== methodJobJson(projectMethodSource(target))) continue;

      let workingRgba = source.rgba;
      if (learnedMarkSet) {
        const markEvidence = await buildLocalMethodMarkEvidence(source, learnedMarkSet, witness.pixelDigest);
        const validated = validateLocalMethodMarkEvidence(
          source,
          witness.pixelDigest,
          markEvidence,
        );
        if (validated.ok && validated.mark?.cleanedRgba) {
          workingRgba = validated.mark.cleanedRgba;
        }
      }
      const workingRaster: BrandMarkRaster = { width: source.width, height: source.height, rgba: workingRgba };
      const proposal = proposeDetachedMarginMarks(workingRaster);
      if (!proposal.found || proposal.marks.length === 0) continue;

      const unseen = existingRasters.length > 0
        ? proposal.marks.filter(proposed => !existingRasters.some(template => matchApprovedMarginMark(workingRaster, proposed, template)))
        : proposal.marks;
      if (unseen.length === 0) continue;
      perPhoto.push({
        photoId: String(ordinal),
        image: workingRaster,
        proposal: { ...proposal, marks: unseen },
      });
    } catch {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    }
  }

  const remainingSlots = Math.max(0, APPROVED_MARGIN_MARK_RULES.maxReviewableMarks - existingMarks.length);
  const grouped = groupProposedMarginMarks(perPhoto, remainingSlots);
  if (grouped.overflow) {
    return { overflow: true, marks: [], markIdsByOrdinal: new Map() };
  }

  const optionById = new Map<string, { readonly mark: GeneralImageMethodApprovedMarginMark; readonly photos: Set<string>; readonly ambiguous: boolean }>();
  const shaByGroupId = new Map<string, string | null>();
  for (const group of grouped.groups) {
    signal?.throwIfAborted();
    try {
      const encoded = await encodeApprovedMarginMarkPng(group.crop);
      const isAmbiguous = Boolean(group.ambiguous);
      const optionKey = isAmbiguous ? `ambiguous:${encoded.sha256}` : encoded.sha256;
      shaByGroupId.set(group.id, isAmbiguous ? null : optionKey);
      const existing = optionById.get(optionKey);
      if (existing) {
        for (const key of group.photoIds) existing.photos.add(key);
      } else {
        optionById.set(optionKey, { mark: encoded, photos: new Set(group.photoIds), ambiguous: isAmbiguous });
      }
    } catch {
      // A crop that cannot be encoded inside the plain-PNG cap stays unselectable and holds its photos.
      shaByGroupId.set(group.id, null);
    }
  }

  for (const [photoKey, groupIds] of grouped.photoMarkIds) {
    const ordinal = Number(photoKey);
    if (!groupIds || groupIds.length === 0) {
      markIdsByOrdinal.set(ordinal, null);
      continue;
    }
    const ids: string[] = [];
    let valid = true;
    for (const groupId of groupIds) {
      const id = shaByGroupId.get(groupId) ?? null;
      if (!id) {
        valid = false;
        break;
      }
      if (!ids.includes(id)) ids.push(id);
    }
    markIdsByOrdinal.set(ordinal, valid && ids.length > 0 ? ids : null);
  }

  const marks: ReviewMarginMarkOption[] = [...optionById.entries()]
    .map(([id, entry]) => ({
      id,
      photoCount: entry.photos.size,
      mark: entry.mark,
      ...(entry.ambiguous ? { ambiguous: true as const } : {}),
    }))
    .sort((a, b) => Number(Boolean(a.ambiguous)) - Number(Boolean(b.ambiguous)) || b.photoCount - a.photoCount || a.id.localeCompare(b.id));

  return { overflow: false, marks, markIdsByOrdinal };
}

export interface ReviewGroupResolveOutcome {
  readonly promoted: number;
  readonly stillNeedsCheck: number;
  readonly total: number;
}

/**
 * Re-runs a held Need a check group in place with a bounded review override (`margin-text-leave-out` with
 * human-approved marks or `keep-size`), staging passing candidates into Ready to keep without touching any
 * document or History.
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
  readonly openCapabilitySandbox?: CapabilitySandboxFactory;
  readonly signal?: AbortSignal;
  readonly onProgress?: (done: number, total: number) => void;
}): Promise<ReviewGroupResolveOutcome> {
  const { jobId, ordinals, override, project, database, readSource, subjectEvidence, openCapabilitySandbox, signal, onProgress } = input;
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

  const isMarginText = isMarginTextReviewOverride(override);
  const expectedFailureToken = isMarginText ? 'margin-text' : 'source-enlargement-required';
  const boundCapabilities = derivedDefinition.schema === 'general-image-method-v6'
    ? (derivedDefinition.artifact.capabilities ?? [])
    : [];
  let openedCapabilities: { readonly sessions: Map<string, LocalMethodCapabilitySessionHandle>; close(): Promise<void> } | null = null;
  try {
    if (boundCapabilities.length > 0 && total > 0) {
      const openSandbox = await resolveBrowserCapabilitySandboxFactory(openCapabilitySandbox);
      if (openSandbox) {
        let setRasters: Awaited<ReturnType<typeof buildCapabilitySetRasters>> = null;
        if (boundCapabilities.some(binding => binding.inputKind === 'photo-and-set-summary')) {
          setRasters = await buildCapabilitySetRasters(
            projectMethodPhotos(project),
            doc => readSource(project, doc.id),
            () => signal?.throwIfAborted(),
          );
        }
        openedCapabilities = await openMethodCapabilitySessions(boundCapabilities, {
          openSandbox,
          setRasters,
          assertActive: () => signal?.throwIfAborted(),
        });
      }
    }
    const capabilityRunOptions = openedCapabilities && openedCapabilities.sessions.size > 0
      ? { capabilitySessions: openedCapabilities.sessions }
      : undefined;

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
        const evidence = await (
          capabilityRunOptions
            ? effectiveSubjectEvidence?.(derivedDefinition, sourceWithMark, signal, capabilityRunOptions)
            : effectiveSubjectEvidence?.(derivedDefinition, sourceWithMark, signal)
        )?.catch(() => undefined);
        signal?.throwIfAborted();
        const result = await runLocalMethod(
          derivedDefinition,
          evidence ? { ...sourceWithMark, evidence } : sourceWithMark,
          proof.parameters,
          undefined,
          capabilityRunOptions,
        );
        if (result.status === 'checks-passed') {
          const record = await createMethodCandidateRecord(jobId, ordinal, result, override, projectMethodTargetHead(target));
          const stored = await database.stageReviewedMethodCandidate(jobId, item.methodFailureJson, record);
          if (stored.status === 'updated') promoted++;
          else stillNeedsCheck++;
        } else {
          if (isMarginText && !result.receipt.failures.includes('margin-text')) {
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
  } finally {
    await openedCapabilities?.close();
  }

  return { promoted, stillNeedsCheck, total };
}

export type SaveMarginTextLookOutcome =
  | { readonly status: 'saved'; readonly name: string; readonly version: number }
  | { readonly status: 'already-set' }
  | { readonly status: 'failed' };

async function saveUpdatedMarginTextSettingToLook(input: {
  readonly project: LibraryProject;
  readonly savedMethod: SavedProjectMethod;
  readonly nextMarginText: GeneralImageMethodMarginText;
  readonly readSource: ProjectMethodSourceReader;
  readonly subjectEvidence?: ProjectMethodExecutionPorts['subjectEvidence'];
  readonly markSet?: BrandMarkSet | null;
  readonly signal?: AbortSignal;
}): Promise<SaveMarginTextLookOutcome> {
  const { project, savedMethod, nextMarginText, readSource, subjectEvidence, markSet, signal } = input;
  const latest = savedMethod.versions.at(-1);
  if (!latest || latest.version.definition.schema !== 'general-image-method-v6') return { status: 'failed' };

  const updated = await withLookPresentation(latest.version, { marginText: nextMarginText });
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
    ...(latest.capabilityProofs ? { capabilityProofs: latest.capabilityProofs } : {}),
    ...(latest.capabilityVerificationBundles ? { capabilityVerificationBundles: latest.capabilityVerificationBundles } : {}),
  });
  if (saveOutcome !== 'saved') return { status: 'failed' };
  return { status: 'saved', name: next.definition.name, version: next.version };
}

/**
 * Merges human-approved margin-mark templates into the next proven version of an existing saved look when the
 * person explicitly chooses "Use this for the look from now on" after reviewing the detached marks.
 */
export async function saveApprovedMarginMarksToLook(input: {
  readonly project: LibraryProject;
  readonly savedMethod: SavedProjectMethod;
  readonly approvedMarks: readonly GeneralImageMethodApprovedMarginMark[];
  readonly readSource: ProjectMethodSourceReader;
  readonly subjectEvidence?: ProjectMethodExecutionPorts['subjectEvidence'];
  readonly markSet?: BrandMarkSet | null;
  readonly signal?: AbortSignal;
}): Promise<SaveMarginTextLookOutcome> {
  const { savedMethod, approvedMarks } = input;
  const latest = savedMethod.versions.at(-1);
  if (!latest || latest.version.definition.schema !== 'general-image-method-v6' || approvedMarks.length === 0) {
    return { status: 'failed' };
  }
  const existingSetting = latest.version.definition.artifact.marginText;
  const existingMarks = typeof existingSetting === 'object' ? existingSetting.marks : [];
  const mergedBySha = new Map<string, GeneralImageMethodApprovedMarginMark>();
  for (const mark of existingMarks) mergedBySha.set(mark.sha256, mark);
  let added = false;
  for (const mark of approvedMarks) {
    if (!mergedBySha.has(mark.sha256)) {
      mergedBySha.set(mark.sha256, mark);
      added = true;
    }
  }
  if (!added) return { status: 'already-set' };
  let nextMarginText: GeneralImageMethodMarginText;
  try {
    nextMarginText = await buildApprovedMarginTextSetting([...mergedBySha.values()]);
  } catch {
    return { status: 'failed' };
  }
  return saveUpdatedMarginTextSettingToLook({ ...input, nextMarginText });
}

/**
 * Removes one previously approved margin-mark template from a saved look, saving a new proven version
 * (reverting `marginText` to `'check'` when the last approved mark is removed).
 */
export async function removeApprovedMarginMarkFromLook(input: {
  readonly project: LibraryProject;
  readonly savedMethod: SavedProjectMethod;
  readonly markSha256: string;
  readonly readSource: ProjectMethodSourceReader;
  readonly subjectEvidence?: ProjectMethodExecutionPorts['subjectEvidence'];
  readonly markSet?: BrandMarkSet | null;
  readonly signal?: AbortSignal;
}): Promise<SaveMarginTextLookOutcome> {
  const { savedMethod, markSha256 } = input;
  const latest = savedMethod.versions.at(-1);
  if (!latest || latest.version.definition.schema !== 'general-image-method-v6') return { status: 'failed' };
  const existingSetting = latest.version.definition.artifact.marginText;
  if (typeof existingSetting !== 'object') return { status: 'already-set' };
  const remaining = existingSetting.marks.filter(mark => mark.sha256 !== markSha256);
  if (remaining.length === existingSetting.marks.length) return { status: 'already-set' };
  let nextMarginText: GeneralImageMethodMarginText;
  try {
    nextMarginText = remaining.length > 0 ? await buildApprovedMarginTextSetting(remaining) : 'check';
  } catch {
    return { status: 'failed' };
  }
  return saveUpdatedMarginTextSettingToLook({ ...input, nextMarginText });
}
