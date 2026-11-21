import type { PreparedClassicalReader } from '@/lib/automation/generalImage/methodLocalSubject';
import { sha256Bytes, sha256Text } from '@/lib/automation/core/digest';
import {
  buildLocalMethodMarkEvidence,
  deserializeBrandMarkSet,
  serializeBrandMarkSet,
  type BrandMarkSet,
} from '@/lib/automation/generalImage/methodBrandMarks';
import { isMethodCapabilityBindingEnabled } from '@/lib/automation/generalImage/methodRecipeTypes';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { MAX_PROJECT_METHOD_TARGETS, projectMethodSource } from './projectMethodTypes';
import { isValidImportedSnapshotProvenance, projectPhotoHead } from '@/lib/library/projectPhotoHead';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import {
  runLocalMethod,
  type LocalMethodCapabilitySessionHandle,
  type LocalMethodSource,
} from '@/lib/automation/generalImage/methodLocalRunner';
import {
  buildCapabilitySetRasters,
  closeMethodCapabilitySessions,
  openMethodCapabilitySessions,
  resolveBrowserCapabilitySandboxFactory,
} from '@/lib/automation/generalImage/methodCapabilitySessions';
import type { CapabilityDefinition } from '@/lib/automation/generalImage/capability/capabilityProtocol';
import type { CapabilitySandboxFactory, CapabilitySandboxSession } from '@/lib/automation/generalImage/capability/capabilityProof';
import { methodSampleWitness, type MethodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import type { AutomationRunGuard } from '@/lib/automation/recipe/runtime';
import type { AutomationJobsDatabase, AutomationJobMutationResult } from './database';
import type { AutomationJobFence, AutomationJobRecord } from './types';
import { projectMethodPhotos } from './projectMethodCoverage';
import { readProjectMethodPlan, projectMethodTargetCurrent, projectMethodTargetHead, methodJobJson, requireCurrentProjectLook } from './projectMethodPlan';
import { createMethodCandidateRecord } from './projectMethodCandidate';
import { automationJobPhotoCountsLabel } from './jobOutcomeCopy';
import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';
import { markProjectMethodTiming, measureProjectMethodTiming } from './projectMethodTiming';

const MARK_SET_CACHE_LIMIT = 8;
const NONE_MARK_SET_DIGEST = '0'.repeat(64);
const MARK_CHECK_FAILED_JSON = methodJobJson({ failures: ['mark-check-failed'] });
const learnedMarkSetCache = new Map<string, BrandMarkSet | null>();

function rememberLearnedMarkSet(key: string, value: BrandMarkSet | null): void {
  if (learnedMarkSetCache.has(key)) learnedMarkSetCache.delete(key);
  while (learnedMarkSetCache.size >= MARK_SET_CACHE_LIMIT) {
    const oldest = learnedMarkSetCache.keys().next().value;
    if (oldest !== undefined) learnedMarkSetCache.delete(oldest);
  }
  learnedMarkSetCache.set(key, value);
}

export interface ProjectMethodSubjectEvidenceOptions {
  readonly readClassical?: PreparedClassicalReader;
  readonly capabilitySessions?: ReadonlyMap<string, LocalMethodCapabilitySessionHandle>;
  readonly openCapabilitySandbox?: CapabilitySandboxFactory;
}

/** Device-only intake; deliberately has no provider, export or publication port. */
export interface ProjectMethodExecutionPorts {
  readonly readSource: (project: LibraryProject, documentRefId: string) => Promise<LocalMethodSource>;
  readonly subjectEvidence?: (
    definition: GeneralImageMethodDefinition,
    source: LocalMethodSource,
    signal?: AbortSignal,
    options?: ProjectMethodSubjectEvidenceOptions,
  ) => Promise<LocalMethodSource['evidence']>;
  readonly browserSubjectEvidence?: ProjectMethodExecutionPorts['subjectEvidence'];
  readonly projectPhotoPrepReader?: (project: LibraryProject, refId: string, source: LocalMethodSource,
    witness: NonNullable<Awaited<ReturnType<typeof methodSampleWitness>>>, signal?: AbortSignal) => PreparedClassicalReader;
  readonly learnBrandMarks?: (
    project: LibraryProject,
    definition: GeneralImageMethodDefinition,
    photoSetDigest: string,
    signal?: AbortSignal,
  ) => Promise<BrandMarkSet | null | undefined>;
  /** Optional sandbox opener for saved look capabilities; defaults to the browser opaque-origin sandbox. */
  readonly openCapabilitySandbox?: (
    definition: CapabilityDefinition,
  ) => CapabilitySandboxSession | Promise<CapabilitySandboxSession>;
}

function requireWrite(result: AutomationJobMutationResult): AutomationJobRecord {
  if (result.status !== 'updated') throw new Error(COPY.checkpointRefused);
  return result.job;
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
/**
 * Resolves the exact photo set to learn corner logos from. When the look was proved on a scoped subset
 * (selection or size group), the run learns from that same scope (plus any extra run targets not already
 * in it) rather than diluting or diverging onto unrelated photos elsewhere in the project.
 */
function resolveMarkLearningDocuments(
  project: LibraryProject | null,
  scope: Awaited<ReturnType<typeof readProjectMethodPlan>>['scope'],
): readonly LibraryDocumentRef[] {
  if (!project) return [];
  if (!scope.markLearningDocumentIds?.length) {
    return project.documents.slice(0, MAX_PROJECT_METHOD_TARGETS);
  }
  const byId = new Map(project.documents.map(doc => [doc.id, doc] as const));
  const selected: LibraryDocumentRef[] = [];
  const seen = new Set<string>();
  for (const id of scope.markLearningDocumentIds) {
    if (selected.length >= MAX_PROJECT_METHOD_TARGETS) break;
    const doc = byId.get(id);
    if (doc && !seen.has(id)) {
      seen.add(id);
      selected.push(doc);
    }
  }
  for (const target of scope.targets) {
    if (selected.length >= MAX_PROJECT_METHOD_TARGETS) break;
    const doc = byId.get(target.documentRefId);
    if (doc && !seen.has(target.documentRefId)) {
      seen.add(target.documentRefId);
      selected.push(doc);
    }
  }
  return selected;
}

async function storedPhotoContentIdentity(
  doc: LibraryDocumentRef,
  targetWitness?: MethodSampleWitness,
) {
  const head = projectPhotoHead(doc);
  const provenance = isValidImportedSnapshotProvenance(doc.importedSnapshot) ? doc.importedSnapshot : null;
  const witness = targetWitness
    ? {
        sourceIdentity: targetWitness.sourceIdentity,
        revision: targetWitness.revision,
        originalByteDigest: targetWitness.originalByteDigest,
        pixelDigest: targetWitness.pixelDigest,
        width: targetWitness.width,
        height: targetWitness.height,
      }
    : null;
  if (doc.source.kind === 'handle') {
    let handleReadable = false;
    let handleByteDigest: string | null = null;
    let handleByteLength: number | null = null;
    const handle = doc.source.handle;
    if (handle && typeof handle.getFile === 'function') {
      try {
        const permission = typeof handle.queryPermission === 'function'
          ? await handle.queryPermission({ mode: 'read' })
          : 'granted';
        if (permission === 'granted') {
          const file = await handle.getFile();
          const bytes = new Uint8Array(await file.arrayBuffer());
          handleByteDigest = await sha256Bytes(bytes);
          handleByteLength = bytes.byteLength;
          handleReadable = true;
        }
      } catch {
        // Handle unreadable without prompt; fall back to stored provenance or target witness.
      }
    }
    return {
      id: doc.id,
      sourceKind: 'handle' as const,
      handleReadable,
      handleByteDigest,
      handleByteLength,
      revisionAtAdd: head?.revisionAtAdd ?? null,
      versionCount: doc.versions?.length ?? 0,
      replacedTileDocumentId: doc.replacedSource?.tileDocumentId ?? null,
      sourceByteHash: doc.sourceByteHash ?? null,
      width: doc.width,
      height: doc.height,
      witness,
    };
  }
  if (doc.source.kind === 'snapshot') {
    return {
      id: doc.id,
      sourceKind: 'snapshot' as const,
      tileDocumentId: head?.tileDocumentId ?? doc.source.tileDocumentId,
      revisionAtAdd: head?.revisionAtAdd ?? null,
      versionCount: doc.versions?.length ?? 0,
      replacedTileDocumentId: doc.replacedSource?.tileDocumentId ?? null,
      sourceByteHash: doc.sourceByteHash ?? null,
      importedSnapshot: provenance
        ? {
            tileDocumentId: provenance.tileDocumentId,
            revision: provenance.revision,
            sourceByteHash: provenance.sourceByteHash,
            byteLength: provenance.byteLength,
            compositeHash: provenance.compositeHash,
          }
        : null,
      width: doc.width,
      height: doc.height,
      witness,
    };
  }
  return {
    id: doc.id,
    sourceKind: 'placeholder' as const,
    sourceByteHash: doc.sourceByteHash ?? null,
    width: doc.width,
    height: doc.height,
    witness,
  };
}

/**
 * Order-independent digest over each photo's stored content identity (snapshot head/provenance, handle file bytes,
 * and target source witnesses) rather than filenames or display thumbnails. Hashes one file at a time so peak memory
 * stays flat and digests each sorted entry so 256-photo projects remain well within `methodJobJson`'s budget.
 */
async function computePhotoSetDigest(
  projectId: string,
  scope: Awaited<ReturnType<typeof readProjectMethodPlan>>['scope'],
  learningDocs: readonly LibraryDocumentRef[],
): Promise<string> {
  const targetById = new Map<string, MethodSampleWitness>();
  const targetDigests: string[] = [];
  for (const target of scope.targets) {
    const witness = projectMethodSource(target);
    targetById.set(target.documentRefId, witness);
    targetDigests.push(await sha256Text(methodJobJson({ id: target.documentRefId, source: witness })));
  }
  targetDigests.sort();

  const learningDigests: string[] = [];
  for (const doc of learningDocs) {
    const identity = await storedPhotoContentIdentity(doc, targetById.get(doc.id));
    learningDigests.push(await sha256Text(methodJobJson(identity)));
  }
  learningDigests.sort();

  return sha256Text(methodJobJson({
    projectId,
    targets: targetDigests,
    learningDocuments: learningDigests,
  }));
}
export async function runProjectMethodJob(job: AutomationJobRecord, fence: AutomationJobFence, database: AutomationJobsDatabase,
  ports: ProjectMethodExecutionPorts, getProject: (id: string) => Promise<LibraryProject | null>, guard: AutomationRunGuard): Promise<void> {
  markProjectMethodTiming('prepare.start');
  const { scope, version, proof, projectId } = await readProjectMethodPlan(job.plan);
  try {
    await requireCurrentProjectLook(version);
  } catch (error) {
    // A run with any prior attempt under an earlier editor version cannot resume with mismatched capabilities,
    // even if interrupted before the first photo settled, while already-kept photos stay untouched.
    const hadPriorAttempt = job.attempts.some(
      attempt => attempt.fencingEpoch !== fence.fencingEpoch || attempt.endedAt !== null,
    );
    if (hadPriorAttempt && error instanceof Error && error.message === COPY.staleLook) {
      throw new Error(COPY.staleRun);
    }
    throw error;
  }
  // The browser port may download model weights. Offline jobs use the installed runner's own subject finder.
  const subjectEvidence = scope.offlineOnly ? undefined : scope.browserOnly ? ports.browserSubjectEvidence : ports.subjectEvidence;
  let fresh = (await measureProjectMethodTiming('prepare.job-read', () => database.load(job.id))).job;
  if (!fresh || fresh.status !== 'running') throw new Error(COPY.leaseUnavailable);
  const ledger = await database.listItems(job.id);
  if (ledger.corruptCount || ledger.items.length !== scope.targets.length || !fresh.batchSummary || fresh.batchSummary.resumeSafety !== 'safe'
    || ledger.items.some((item, i) => (item.status === 'succeeded' && !item.methodResult) || item.ordinal !== i || item.documentRefId !== scope.targets[i]?.documentRefId
      || (i < fresh!.batchSummary!.nextOrdinal ? !['succeeded', 'skipped'].includes(item.status) : item.status !== 'pending'))) throw new Error(COPY.ledgerCheck);
  if (fresh.steps[0]?.status === 'pending') fresh = requireWrite(await database.updateStep(job.id, fence, 'run-batch', { status: 'running' }));
  // Restore any durable run-level mark-learning outcome before touching any photo.
  const recordedOutcome = fresh.methodMarkLearning;
  let markCheckError: string | null = recordedOutcome?.status === 'failed' ? recordedOutcome.error : null;
  if (markCheckError === null && !recordedOutcome) {
    for (const item of ledger.items) {
      if (item.status === 'skipped' && item.skipReason === COPY.markCheckFailed) {
        markCheckError = COPY.markCheckFailed;
        break;
      }
      if (item.methodFailureJson) {
        try {
          const parsed = JSON.parse(item.methodFailureJson) as { failures?: readonly string[] };
          if (Array.isArray(parsed.failures) && parsed.failures.includes('mark-check-failed')) {
            markCheckError = COPY.markCheckFailed;
            break;
          }
        } catch {
          // Ignore malformed failure JSON when inspecting prior items.
        }
      }
    }
  }
  // Persist the run's mark-learning outcome before any photo is processed so pause/resume never drops protection.
  let learnedMarkSet: BrandMarkSet | null | undefined;
  let photoSetDigest = recordedOutcome?.photoSetDigest ?? NONE_MARK_SET_DIGEST;
  if (ports.learnBrandMarks && version.definition.schema === 'general-image-method-v6'
    && fresh.batchSummary && fresh.batchSummary.nextOrdinal < scope.targets.length) {
    await guard.checkpoint?.(); guard.assertActive();
    const project = await getProject(projectId);
    guard.assertActive();
    const learningDocs = resolveMarkLearningDocuments(project, scope);
    photoSetDigest = await measureProjectMethodTiming('prepare.photo-set-digest', () => computePhotoSetDigest(projectId, scope, learningDocs));
    if (markCheckError !== null) {
      // Ensure any previously staged candidates are withdrawn and the failure is latched durably.
      const hasStaged = ledger.items.some(item => item.status === 'succeeded');
      if (hasStaged || recordedOutcome?.status !== 'failed') {
        fresh = requireWrite(await database.failProjectMethodMarkLearning(
          job.id, fence, photoSetDigest, markCheckError, COPY.markCheckFailed, MARK_CHECK_FAILED_JSON,
        ));
      }
    } else if (project) {
      const learningProject: LibraryProject = learningDocs.length === project.documents.length
        && learningDocs.every((doc, idx) => doc === project.documents[idx])
        ? project
        : { ...project, documents: [...learningDocs] };
      const recordedOk = recordedOutcome?.status === 'ok' ? recordedOutcome : null;
      const samePhotoSet = recordedOk !== null && recordedOk.photoSetDigest === photoSetDigest;
      const cacheKey = recordedOk ? `${job.id}:${photoSetDigest}:${recordedOk.markSetDigest}` : '';
      let restored = false;
      if (samePhotoSet && recordedOk.markSetDigest === NONE_MARK_SET_DIGEST) {
        learnedMarkSet = null;
        restored = true;
      } else if (samePhotoSet && learnedMarkSetCache.has(cacheKey)) {
        learnedMarkSet = learnedMarkSetCache.get(cacheKey);
        restored = true;
      } else if (samePhotoSet) {
        const persistedJson = await database.readProjectMethodMarkSetJson(job.id);
        guard.assertActive();
        if (persistedJson !== null) {
          const parsed = deserializeBrandMarkSet(persistedJson);
          if (parsed) {
            learnedMarkSet = parsed;
            rememberLearnedMarkSet(cacheKey, parsed);
            restored = true;
          }
        }
      }
      if (restored && scope.provedWithLearnedMarks && (!learnedMarkSet || learnedMarkSet.templates.length === 0)) {
        markCheckError = 'No shared logo was found for a look proved with a logo';
        learnedMarkSet = undefined;
        fresh = requireWrite(await database.failProjectMethodMarkLearning(
          job.id, fence, photoSetDigest, markCheckError, COPY.markCheckFailed, MARK_CHECK_FAILED_JSON,
        ));
      } else if (!restored) {
        let learnedOk = false;
        try {
          learnedMarkSet = await measureProjectMethodTiming('prepare.mark-learning',
            () => ports.learnBrandMarks!(learningProject, version.definition, photoSetDigest, guard.signal));
          guard.assertActive();
          learnedOk = true;
        } catch (error) {
          guard.assertActive();
          markCheckError = formatMarkCheckError(error);
          fresh = requireWrite(await database.failProjectMethodMarkLearning(
            job.id, fence, photoSetDigest, markCheckError, COPY.markCheckFailed, MARK_CHECK_FAILED_JSON,
          ));
        }
        if (learnedOk) {
          if (scope.provedWithLearnedMarks && (!learnedMarkSet || learnedMarkSet.templates.length === 0)) {
            // A look proved with a learned corner logo must never silently run against an empty mark set.
            markCheckError = 'No shared logo was found for a look proved with a logo';
            learnedMarkSet = undefined;
            fresh = requireWrite(await database.failProjectMethodMarkLearning(
              job.id, fence, photoSetDigest, markCheckError, COPY.markCheckFailed, MARK_CHECK_FAILED_JSON,
            ));
          } else {
            const markSetJson = learnedMarkSet ? serializeBrandMarkSet(learnedMarkSet) : null;
            const markSetDigest = markSetJson !== null ? await sha256Text(markSetJson) : NONE_MARK_SET_DIGEST;
            if (samePhotoSet && markSetDigest !== recordedOk.markSetDigest) {
              // An unchanged photo set must reproduce the exact recorded learned-set digest; mismatch fails the run.
              markCheckError = 'Learned marks did not match the recorded set digest on resume';
              learnedMarkSet = undefined;
              fresh = requireWrite(await database.failProjectMethodMarkLearning(
                job.id, fence, photoSetDigest, markCheckError, COPY.markCheckFailed, MARK_CHECK_FAILED_JSON,
              ));
            } else {
              const discardStaged = recordedOk !== null && recordedOk.markSetDigest !== markSetDigest;
              fresh = requireWrite(await database.recordProjectMethodMarkLearning(
                job.id, fence, { status: 'ok', photoSetDigest, markSetDigest }, discardStaged, markSetJson,
              ));
              rememberLearnedMarkSet(`${job.id}:${photoSetDigest}:${markSetDigest}`, learnedMarkSet ?? null);
            }
          }
        }
      }
    }
  }
  const startOrdinal = fresh.batchSummary?.nextOrdinal ?? 0;
  const boundCapabilities = version.definition.schema === 'general-image-method-v6'
    ? (version.definition.artifact.capabilities ?? []).filter(isMethodCapabilityBindingEnabled)
    : [];
  let capabilitySessions: ReadonlyMap<string, LocalMethodCapabilitySessionHandle> = new Map();
  let firstReady = false;
  try {
    if (boundCapabilities.length > 0 && startOrdinal < scope.targets.length && markCheckError === null) {
      const openSandbox = await resolveBrowserCapabilitySandboxFactory(ports.openCapabilitySandbox);
      if (openSandbox) {
        let setRasters: Awaited<ReturnType<typeof buildCapabilitySetRasters>> = null;
        if (boundCapabilities.some(binding => binding.inputKind === 'photo-and-set-summary')) {
          const projectForSet = await getProject(projectId);
          guard.assertActive();
          if (projectForSet) {
            // Set summaries are computed over the whole project photo set so scoped/retry runs keep full-set consensus.
            setRasters = await buildCapabilitySetRasters(
              projectMethodPhotos(projectForSet),
              doc => ports.readSource(projectForSet, doc.id),
              () => guard.assertActive(),
            );
          }
        }
        // Open exactly one sandbox session per capability for the entire batch job; closed in `finally`.
        const opened = await openMethodCapabilitySessions(boundCapabilities, {
          openSandbox,
          setRasters,
          assertActive: () => guard.assertActive(),
        });
        capabilitySessions = opened.sessions;
      }
    }
    const capabilityRunOptions = capabilitySessions.size > 0 ? { capabilitySessions } : undefined;
    for (let ordinal = startOrdinal; ordinal < scope.targets.length; ordinal++) {
      await guard.checkpoint?.(); guard.assertActive();
      fresh = (await measureProjectMethodTiming('prepare.job-read', () => database.load(job.id))).job;
      if (!fresh || fresh.status !== 'running') throw new Error(COPY.leaseUnavailable);
      if (fresh.control.kind === 'pause') { requireWrite(await database.transition(job.id, fence, { status: 'paused' })); return; }
      if (fresh.control.kind === 'cancel') { requireWrite(await database.finalizeProjectBatchCancellation(job.id, fence, COPY.cancelled)); return; }
      requireWrite(await measureProjectMethodTiming('prepare.claim', () => database.beginItem(job.id, fence, ordinal)));
      if (ordinal === startOrdinal) markProjectMethodTiming('prepare.first-progress');
      if (markCheckError !== null) {
        requireWrite(await database.skipItem(job.id, fence, ordinal, COPY.markCheckFailed, true, MARK_CHECK_FAILED_JSON));
        continue;
      }
      const target = scope.targets[ordinal]!;
      let result: Awaited<ReturnType<typeof runLocalMethod>> | null = null;
      let reason: string = COPY.unavailableSource;
      let evidenceError: string | null = null;
      try {
        const project = await measureProjectMethodTiming('prepare.head-read', () => getProject(projectId));
        if (!projectMethodTargetCurrent(project, scope, target)) reason = COPY.staleSource;
        else {
          const source = await measureProjectMethodTiming('prepare.source-read', () => ports.readSource(project!, target.documentRefId));
          guard.assertActive();
          const witness = await measureProjectMethodTiming('prepare.source-witness', () => methodSampleWitness(projectMethodSource(target).id, source));
          if (!witness || methodJobJson(witness) !== methodJobJson(projectMethodSource(target))) reason = COPY.staleSource;
          else {
            let markEvidence: LocalMethodSource['markEvidence'];
            const effectiveMarkSet = learnedMarkSet
              ?? (ports.learnBrandMarks && version.definition.schema === 'general-image-method-v6'
                ? { photos: 0, distinctPhotos: 0, templates: [] }
                : null);
            if (effectiveMarkSet) {
              try {
                markEvidence = await measureProjectMethodTiming('prepare.mark-evidence',
                  () => buildLocalMethodMarkEvidence(source, effectiveMarkSet, witness.pixelDigest));
              } catch (error) {
                guard.assertActive();
                evidenceError = formatMarkCheckError(error);
              }
              if (evidenceError === null && (!markEvidence
                || markEvidence.pixelDigest !== witness.pixelDigest
                || markEvidence.width !== source.width
                || markEvidence.height !== source.height)) {
                evidenceError = 'stale-mark-evidence';
              }
            }
            if (evidenceError === null) {
              guard.assertActive();
              const sourceWithMark = markEvidence ? { ...source, markEvidence } : source;
              const readClassical = ports.projectPhotoPrepReader?.(project!, target.documentRefId, source, witness, guard.signal);
              const photoOptions = readClassical ? { ...capabilityRunOptions, readClassical } : capabilityRunOptions;
              const evidence = await measureProjectMethodTiming('prepare.subject-evidence', async () => (
                photoOptions
                  ? subjectEvidence?.(version.definition, sourceWithMark, guard.signal, photoOptions)
                  : subjectEvidence?.(version.definition, sourceWithMark, guard.signal)
              )?.catch(() => undefined));
              guard.assertActive();
              result = await measureProjectMethodTiming('prepare.local-method', () => runLocalMethod(
                version.definition,
                evidence ? { ...sourceWithMark, evidence } : sourceWithMark,
                proof.parameters,
                undefined,
                photoOptions,
              ));
              const failedVerdict = result.status === 'needs-check'
                ? result.receipt.capabilityVerdicts?.find(v => !v.pass)
                : undefined;
              reason = failedVerdict
                ? failedVerdict.name
                : result.status === 'needs-check' && result.receipt.failedCapability
                  ? result.receipt.failedCapability.name
                  : COPY.failedChecks;
              if (result.status === 'needs-check') {
                const markFailure = result.receipt.failures.find(f => f === 'stale-mark-evidence' || f === 'invalid-mark-evidence');
                if (markFailure) evidenceError = markFailure;
              }
            }
          }
        }
      } catch { guard.assertActive(); }
      await guard.checkpoint?.(); guard.assertActive();
      if (evidenceError !== null) {
        markCheckError = evidenceError;
        fresh = requireWrite(await database.failProjectMethodMarkLearning(
          job.id, fence, photoSetDigest, markCheckError, COPY.markCheckFailed, MARK_CHECK_FAILED_JSON,
        ));
        continue;
      }
      if (!result || result.status === 'needs-check') {
        requireWrite(await database.skipItem(job.id, fence, ordinal, reason, true, result ? methodJobJson(result.receipt) : undefined));
        continue;
      }
      let record: Awaited<ReturnType<typeof createMethodCandidateRecord>>;
      try { record = await measureProjectMethodTiming('prepare.pack-candidate',
        () => createMethodCandidateRecord(job.id, ordinal, result!, undefined, projectMethodTargetHead(target))); }
      catch { requireWrite(await database.skipItem(job.id, fence, ordinal, COPY.storageRefused, true)); continue; }
      try {
        const stored = await measureProjectMethodTiming('prepare.stage', () => database.stageMethodCandidate(job.id, fence, record));
        if (stored.status === 'invalid-transition') requireWrite(await database.skipItem(job.id, fence, ordinal, COPY.storageRefused, true));
        else {
          requireWrite(stored);
          if (!firstReady) {
            firstReady = true;
            markProjectMethodTiming('prepare.first-ready');
          }
        }
      } catch (error) {
        // A rejected storage promise can have committed. Preserve uncertainty; never recompute it on resume.
        await database.markItemUncertain(job.id, fence, ordinal, COPY.uncertainStorage);
        throw error;
      }
    }
  } finally {
    await closeMethodCapabilitySessions(capabilitySessions);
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
  markProjectMethodTiming('prepare.complete');
}
