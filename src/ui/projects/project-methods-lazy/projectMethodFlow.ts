import type { ProjectMethodKeepReconciliation, ProjectMethodUndoReconciliation } from '@/lib/automation/project/jobs/projectMethodKeep';
import { sha256Text } from '@/lib/automation/core/digest';
import { INTERNAL_METHOD_ERROR, reportBrowserMethodError } from '@/lib/automation/generalImage/methodInvocation';
import { listProjectMethods, readProjectMethods, saveProjectRecipeMethod, deleteProjectMethod, type GeneralImageRecipeSaveOptions } from '@/lib/automation/generalImage/methodLibrary';
import { lookHasUnreadableVersion } from '@/lib/automation/generalImage/methodUnavailable';
import { acceptMethodSampleTrial, createMethodSampleProof, nameMethodSampleProof, methodSampleWitness,
  type MethodProofContext, type MethodSampleProof, type MethodSampleTrial, type MethodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import { suggestMethodSamples, type MethodSampleOption } from '@/lib/automation/generalImage/methodSampleSelection';
import { editMethodVersion, methodVersionView } from '@/lib/automation/generalImage/methodVersionModel';
import { isMethodCapabilityBindingEnabled } from '@/lib/automation/generalImage/methodRecipeTypes';
import { GENERAL_IMAGE_METHOD_LIMITS, type GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { buildLocalMethodMarkEvidence, describeMethodResultNotes, type BrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import {
  buildCapabilitySetRasters,
  openMethodCapabilitySessions,
  resolveBrowserCapabilitySandboxFactory,
} from '@/lib/automation/generalImage/methodCapabilitySessions';
import type { CapabilitySandboxFactory } from '@/lib/automation/generalImage/capability/capabilityProof';
import { deriveLocalSubjectEvidence, methodRequiresSubject, validateLocalMethodMarkEvidence } from '@/lib/automation/generalImage/methodLocalSubject';
import type {
  LocalMethodAppliedCapability,
  LocalMethodCapabilitySessionHandle,
  LocalMethodCapabilityVerdictRecord,
  LocalMethodDerivedSummary,
  LocalMethodFailedCapability,
  LocalMethodSource,
} from '@/lib/automation/generalImage/methodLocalRunner';
import type { LogoPlace } from '@/lib/automation/generalImage/methodLocalLogoSigns';
import { isLogoPlace } from '@/lib/automation/generalImage/logoPlaceWords';
import { yieldPixelSlice } from '@/lib/automation/generalImage/pixels';
import { automationJobsDatabase, type AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { projectMethodPhotos, readReferencedProjectMethodDigests } from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { ProjectMethodExecutionPorts } from '@/lib/automation/project/jobs/projectMethodExecutor';
import { createProjectMethodSubmission, indexProjectMethodHeads, projectMethodHeadCurrentIndexed, requireCurrentProjectLook, type ProjectMethodEnqueueRequest } from '@/lib/automation/project/jobs/projectMethodPlan';
import { MAX_PROJECT_METHOD_RUN_TARGETS, MAX_PROJECT_METHOD_TARGETS, projectMethodChunkEnd, projectMethodResultSize, type ProjectMethodScope, type ProjectMethodSourceHead, type ProjectMethodTarget } from '@/lib/automation/project/jobs/projectMethodTypes';
import { PROJECT_METHOD_COPY } from '@/lib/automation/project/jobs/projectMethodCopy';
import { shownOutlineEvidence } from '@/lib/automation/project/jobs/shownOutlineEvidence';
import { readShownOutline } from '@/lib/library/shownOutlineStore';
import { projectMethodItemHasStaleLook } from '@/lib/automation/project/jobs/projectMethodStaleResult';
import { ProjectMethodSourceError, type ProjectMethodReadPermission } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import type { AutomationJobItem, AutomationJobSubmission } from '@/lib/automation/project/jobs/types';
import { projectMethodReviewItemMissing, projectMethodReviewItemState } from '@/ui/projects/projectMethodReviewModel';
import { hasOwnEdit } from '@/ui/projects/overview/projectOverview';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { Size } from '@/lib/marketplace/types';
import { objectModelRefusals, wasAnsweredWithoutModel } from '@/lib/segmentation/objectModelChoice';
import { PROJECT_METHODS_COPY, projectMethodReasonText } from './projectMethodsCopy';
import { runProjectMethodSampleTrial } from './projectMethodSampleTrialClient';
export { prewarmProjectMethodSampleTrials } from './projectMethodSampleTrialClient';
import { rgbaPreviewDataUrl } from './projectMethodPreviewThumb';
import { assessProjectSampleSubject, projectMethodSubjectFraming, UNASSESSED_PROJECT_SAMPLE, type ProjectMethodSubjectFraming, type ProjectSampleSubject } from './projectMethodSampleSubject';
import { storedThumbnailDataUrl } from '@/lib/library/documentThumbnailStore';
import { isBoundedLocalLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import { libraryThumbnailDataUrl, readLibraryThumbnailRecords } from '@/lib/library/libraryDb';

export type ProjectMethodSourceReader = (project: LibraryProject, documentRefId: string) => Promise<LocalMethodSource>;

/** A stored thumbnail is decoded only as a bounded local data URL; any other string could fetch. */
export async function localThumbnailDataUrl(ref: Pick<LibraryDocumentRef, 'thumbnail'>): Promise<string | null> {
  const value = await libraryThumbnailDataUrl(ref.thumbnail).catch(() => null);
  return isBoundedLocalLibraryThumbnail(value) ? value : null;
}

/** Batch-resolves stored thumbnail references in one IndexedDB read per slice so large catalogues open immediately. */
export async function localThumbnailDataUrls(refs: readonly Pick<LibraryDocumentRef, 'thumbnail'>[]): Promise<(string | null)[]> {
  const stored = await readLibraryThumbnailRecords(refs.map(ref => ref.thumbnail)).catch(() => new Map());
  return Promise.all(refs.map(async ref => {
    const value = ref.thumbnail;
    if (!value) return null;
    if (isBoundedLocalLibraryThumbnail(value)) return value;
    const record = stored.get(value);
    const url = record ? storedThumbnailDataUrl(record) : await libraryThumbnailDataUrl(value).catch(() => null);
    return isBoundedLocalLibraryThumbnail(url) ? url : null;
  }));
}

// ── Samples ─────────────────────────────────────────────────────────────────
export interface ThumbnailPixels { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }
/** The thumbnail supplies grouping and a first estimate for sample suggestions. */
export function projectSampleFeatures(pixels: ThumbnailPixels | null, anchorClipped = false): Pick<MethodSampleOption, 'group' | 'alpha' | 'plainBackground' | 'tone' | 'materialRisk'> & ProjectSampleSubject {
  if (!pixels || pixels.width < 2 || pixels.height < 2 || pixels.data.length !== pixels.width * pixels.height * 4) {
    return { group: 'Unknown', alpha: null, plainBackground: null, tone: null, materialRisk: null, ...UNASSESSED_PROJECT_SAMPLE };
  }
  const { width, height, data } = pixels;
  let transparent = 0, luminance = 0;
  for (let i = 0; i < width * height; i++) {
    if (data[i * 4 + 3]! < 250) transparent++;
    luminance += (0.2126 * data[i * 4]! + 0.7152 * data[i * 4 + 1]! + 0.0722 * data[i * 4 + 2]!) / 255;
  }
  const border: number[][] = [[], [], []];
  for (let x = 0; x < width; x++) for (const y of [0, height - 1]) for (let c = 0; c < 3; c++) border[c]!.push(data[(y * width + x) * 4 + c]!);
  for (let y = 1; y < height - 1; y++) for (const x of [0, width - 1]) for (let c = 0; c < 3; c++) border[c]!.push(data[(y * width + x) * 4 + c]!);
  const spread = Math.max(...border.map(values => {
    const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
    return Math.sqrt(values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length);
  }));
  const alpha = transparent / (width * height);
  const plainBackground = Math.max(0, Math.min(1, 1 - spread / 48));
  // Opaque thumbnails already supply border and tone features; full cutout segmentation runs only on the chosen
  // originals in the worker so opening a large catalogue never blocks on unchosen photos.
  const subject = transparent > 0
    ? assessProjectSampleSubject({ width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) }, false, anchorClipped)
    : UNASSESSED_PROJECT_SAMPLE;
  return { group: alpha > 0.01 ? 'Transparent background' : plainBackground >= 0.7 ? 'Plain background' : 'Busy background',
    alpha, plainBackground, tone: luminance / (width * height), materialRisk: null,
    ...(projectSampleFound(subject) ? subject : UNASSESSED_PROJECT_SAMPLE) };
}

export const projectSampleFound = (subject: ProjectSampleSubject) => (subject.subjectConfidence ?? 0) > 0;

export interface ProjectSampleOption extends MethodSampleOption, ProjectSampleSubject {
  readonly hasPreview: boolean;
  /** Set only for a photo flagged as a reject in the cull, so Looks does not suggest it. */
  readonly rejected?: true;
  /** Set only for a photo that already has saved edits, so Looks prefers untouched ones. */
  readonly edited?: true;
}

/** Try still reads and binds its own witness. Neither the thumbnail nor this assessment is proof. */
export async function projectSampleOption(ref: LibraryDocumentRef, thumbnail: string | null, pixels: ThumbnailPixels | null, anchorClipped = false): Promise<ProjectSampleOption> {
  // The digest is over the thumbnail bytes, not the storage reference, so it does not change when a project is reread.
  const digest = await sha256Text(`${ref.id}\n${ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : ref.source.kind}\n${thumbnail ?? ''}`);
  return { sample: { id: ref.id, sourceIdentity: ref.id, revision: 'thumbnail', originalByteDigest: digest, pixelDigest: digest,
    width: Math.max(1, ref.width), height: Math.max(1, ref.height), decoder: 'thumbnail', orientation: 1, profile: 'srgb', originalProfile: null },
  ...projectSampleFeatures(pixels, anchorClipped), hasPreview: pixels !== null,
  ...((ref as LibraryDocumentRef & { readonly flag?: unknown }).flag === 'reject' ? { rejected: true as const } : {}),
  ...(hasOwnEdit(ref) ? { edited: true as const } : {}) };
}

/** The fewest photos a look is tried on; rejects and edited photos are left out only while at least this many others remain. */
const MIN_SUGGESTED_SAMPLES = 3;

export function suggestProjectSamples(options: readonly (MethodSampleOption & { readonly rejected?: true; readonly edited?: true })[], total: number): readonly string[] {
  // Culled rejects and already-edited photos are not what a new look should be built from. Leave out both while
  // enough others remain; with 1–2 untouched photos, keep them and fill the rest from non-rejected ones; with too few
  // non-rejected, suggest from all as before.
  const count = Math.min(5, 3 + Math.floor(total / 8));
  const distinctCount = (items: readonly MethodSampleOption[]) => new Set(items.map(o => o.sample.originalByteDigest)).size;
  const notRejected = options.filter(option => option.rejected !== true);
  const unedited = notRejected.filter(option => option.edited !== true);
  if (distinctCount(unedited) >= MIN_SUGGESTED_SAMPLES) return suggestMethodSamples(unedited, count).selected.map(o => o.sample.id);
  if (distinctCount(notRejected) >= MIN_SUGGESTED_SAMPLES) {
    const selected = suggestMethodSamples(notRejected, count).selected;
    if (!unedited.length || !selected.length) return selected.map(o => o.sample.id);
    const picked: MethodSampleOption[] = [], digests = new Set<string>();
    const add = (option: MethodSampleOption) => {
      if (picked.length >= selected.length || digests.has(option.sample.originalByteDigest)) return;
      digests.add(option.sample.originalByteDigest);
      picked.push(option);
    };
    const selectedIds = new Set(selected.map(o => o.sample.id));
    const rank = (o: MethodSampleOption) => (selectedIds.has(o.sample.id) ? 2 : 0) + ((o.subjectConfidence ?? 0) > 0 ? 1 : 0);
    for (const option of [...unedited].sort((a, b) => rank(b) - rank(a) || (a.sample.id < b.sample.id ? -1 : a.sample.id > b.sample.id ? 1 : 0))) add(option);
    for (const option of [...selected, ...notRejected]) add(option);
    return picked.map(o => o.sample.id);
  }
  return suggestMethodSamples(options, count).selected.map(o => o.sample.id);
}

// ── Proof ───────────────────────────────────────────────────────────────────
export class ProjectMethodStaleSampleError extends Error {}

export interface ProjectSampleTrial {
  readonly refId: string;
  readonly enlargementFraming?: ProjectMethodSubjectFraming;
  readonly witness: MethodSampleWitness | null;
  readonly trial: MethodSampleTrial | null;
  readonly reason: string | null;
}
/** Refusals a route on this device gives in the look model's place, when only the model could have found the product. */
const ANSWERED_FOR_MODEL: ReadonlySet<string> = new Set(['not-separated', 'no-subject', 'low-contrast']);
/** The evidence's own reason when it stands for a look model that did not answer, else null. */
function missingModelReason(evidence: { readonly refusalReason?: string } | null | undefined): string | null {
  const reason = evidence?.refusalReason;
  if (!evidence || !reason) return null;
  return reason.split('; ').includes('local-object-model-unavailable')
    || (wasAnsweredWithoutModel(evidence) && ANSWERED_FOR_MODEL.has(reason)) ? reason : null;
}
/** Runs the version on each sample on this device. Nothing is written, kept or sent. */
export async function tryProjectMethodOnSamples(project: LibraryProject, version: GeneralImageMethodVersion, parameters: MethodProofContext['parameters'],
  refIds: readonly string[], readSource: ProjectMethodSourceReader, onProgress?: (done: number, trial: ProjectSampleTrial) => void,
  signal?: AbortSignal, subjectEvidence?: ProjectMethodExecutionPorts['subjectEvidence'], markSet?: BrandMarkSet | null,
  markLearningDocuments?: readonly LibraryDocumentRef[], onMarkSetLearned?: (learned: BrandMarkSet | null) => void,
  openCapabilitySandbox?: CapabilitySandboxFactory): Promise<ProjectSampleTrial[]> {
  await requireCurrentProjectLook(version);
  const { definition } = version;
  const trials: ProjectSampleTrial[] = [];
  let learnedMarkSet: BrandMarkSet | null | undefined = markSet;
  let markLearningFailed = false;
  const usesBrandMarks = markSet !== null && version.definition.schema === 'general-image-method-v6';
  // Learn brand marks ONCE before any sample runs; a learning failure fails closed for every sample without retrying.
  if (usesBrandMarks && learnedMarkSet === undefined && !signal?.aborted) {
    try {
      const { learnProjectBrandMarks } = await import('./projectMethodBrandMarks');
      const learningProject: LibraryProject = markLearningDocuments?.length
        ? { ...project, documents: [...markLearningDocuments] }
        : project;
      learnedMarkSet = await learnProjectBrandMarks(learningProject, readSource, signal);
    } catch (error) {
      if (signal?.aborted) return trials;
      reportBrowserMethodError(error);
      markLearningFailed = true;
    }
  }
  if (!markLearningFailed && !signal?.aborted) {
    onMarkSetLearned?.(learnedMarkSet ?? null);
  }
  const boundCapabilities = version.definition.schema === 'general-image-method-v6'
    ? (version.definition.artifact.capabilities ?? []).filter(isMethodCapabilityBindingEnabled)
    : [];
  let openedCapabilities: { readonly sessions: Map<string, LocalMethodCapabilitySessionHandle>; close(): Promise<void> } | null = null;
  try {
    if (boundCapabilities.length > 0 && !markLearningFailed && !signal?.aborted) {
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
    for (const refId of refIds) {
      if (signal?.aborted) break;
      let result: ProjectSampleTrial;
      if (markLearningFailed) {
        result = { refId, witness: null, trial: null, reason: projectMethodReasonText(['mark-check-failed']) };
        trials.push(result);
        onProgress?.(trials.length, result);
        await new Promise<void>(resolve => setTimeout(resolve, 0));
        continue;
      }
      try {
        const source = await readSource(project, refId);
        if (signal?.aborted) break;
        const witness = await methodSampleWitness(refId, source);
        if (signal?.aborted) break;
        const markEvidence = witness && learnedMarkSet
          ? await buildLocalMethodMarkEvidence(source, learnedMarkSet, witness.pixelDigest)
          : undefined;
        const sourceWithMark = markEvidence ? { ...source, markEvidence } : source;
        // Samples see the same on-device subject evidence the batch run will, so the proof describes the run.
        const refusalsBefore = objectModelRefusals();
        const shown = witness && definition.schema === 'general-image-method-v6' && methodRequiresSubject(definition.artifact)
          ? await readShownOutline({ projectId: project.id, projectCreatedAt: project.createdAt, photoId: refId }, witness) : null;
        const evidence = witness
          ? shown ? shownOutlineEvidence(sourceWithMark, witness.pixelDigest, shown) : await (capabilityRunOptions
              ? subjectEvidence?.(version.definition, sourceWithMark, signal, capabilityRunOptions)
              : subjectEvidence?.(version.definition, sourceWithMark, signal))
          : undefined;
        // Read here, before anything else can ask for the model: the refusal counter belongs to the page.
        const missedForModel = objectModelRefusals() === refusalsBefore ? null : missingModelReason(evidence);
        if (signal?.aborted) break;
        const trial = witness
          ? await runProjectMethodSampleTrial(version, witness, evidence ? { ...sourceWithMark, evidence } : sourceWithMark, parameters, capabilityRunOptions,
            { ...(signal ? { signal } : {}) })
          : null;
        let enlargementFraming: ProjectMethodSubjectFraming | undefined;
        if (trial?.result.receipt.failures?.includes('source-enlargement-required') && version.definition.schema === 'general-image-method-v6') {
          const anchor = version.definition.artifact.helpers.some(helper => helper.op === 'frame-subject' && helper.edgeClipped === 'anchor-flush');
          const admitted = evidence && { alpha: evidence.alpha ?? null, confidence: evidence.confidence ?? 0, reason: evidence.refusalReason ?? null,
            route: evidence.route ?? 'admitted-matte', borderContact: 0 };
          const validated = witness && markEvidence ? validateLocalMethodMarkEvidence(source, witness.pixelDigest, markEvidence) : null;
          const framingSource = validated?.ok && validated.mark?.cleanedRgba ? { ...source, rgba: validated.mark.cleanedRgba } : source;
          enlargementFraming = projectMethodSubjectFraming(framingSource, deriveLocalSubjectEvidence(framingSource, admitted, anchor), anchor);
        }
        let sampleReason: string | null = null;
        if (!trial) {
          sampleReason = projectMethodReasonText([]);
        } else if (trial.result.status === 'needs-check') {
          const r = trial.result.receipt;
          const detail = projectMethodReasonText(r.failures, r.subject?.route, {
            failedCapability: r.failedCapability,
            capabilityVerdicts: r.capabilityVerdicts,
            capabilityMeasurements: r.capabilityMeasurements,
            logoPlace: r.logoPlace,
          });
          const holdingStepName = r.failedCapability?.name
            ?? r.capabilityVerdicts?.find(v => !v.pass)?.name;
          sampleReason = holdingStepName
            ? PROJECT_METHODS_COPY.cardCapabilityHeldByStep(holdingStepName, detail)
            : missedForModel && r.failures?.includes(missedForModel)
              ? PROJECT_METHODS_COPY.sampleNeedsModel
              : detail;
        }
        result = { refId, witness, trial, ...(enlargementFraming ? { enlargementFraming } : {}), reason: sampleReason };
      } catch (error) {
        if (signal?.aborted) break;
        const reason = error instanceof ProjectMethodStaleSampleError ? 'stale-sample'
          : error instanceof ProjectMethodSourceError ? error.reason : INTERNAL_METHOD_ERROR;
        if (reason === INTERNAL_METHOD_ERROR) reportBrowserMethodError(error);
        result = { refId, witness: null, trial: null, reason: projectMethodReasonText([reason]) };
      }
      if (signal?.aborted) break;
      trials.push(result);
      onProgress?.(trials.length, result);
      await new Promise<void>(resolve => setTimeout(resolve, 0));
    }
  } finally {
    await openedCapabilities?.close();
  }
  return trials;
}
export const acceptProjectSample = (trial: ProjectSampleTrial) => trial.trial ? acceptMethodSampleTrial(trial.trial) : Promise.resolve(false);

const issuedSamplePreviews = new WeakMap<MethodSampleProof, string>();

/** The proof binds the exact context in force when every sample was accepted. */
export async function proveProjectMethod(version: GeneralImageMethodVersion, parameters: MethodProofContext['parameters'], trials: readonly ProjectSampleTrial[], name?: string) {
  if (trials.some(t => !t.trial || !t.witness)) return null;
  const context: MethodProofContext = { version, parameters, samples: trials.map(t => t.witness!) };
  const checked = trials.map(t => t.trial!);
  const proved = name !== undefined ? await nameMethodSampleProof(context, checked, name) : await createMethodSampleProof(context, checked).then(proof => proof ? { context, proof } : null);
  if (proved) {
    const passed = checked.find(trial => trial.result.status === 'checks-passed');
    const preview = passed && passed.result.status === 'checks-passed' ? rgbaPreviewDataUrl(passed.result.candidate.preview) : null;
    if (preview) issuedSamplePreviews.set(proved.proof, preview);
  }
  return proved;
}

export type ProjectMethodSaveOutcome = 'saved' | 'stale' | 'quota' | 'failed';
export type ProjectMethodSaveOptions = GeneralImageRecipeSaveOptions & {
  readonly jobsDatabase?: Pick<AutomationJobsDatabase, 'list' | 'listItems'>;
};
/**
 * Save checks the proof against the context the person sees now. A change after the samples were accepted makes the proof
 * stale and nothing is written.
 */
export async function saveProvenProjectMethod(projectId: string, current: MethodProofContext, proof: MethodSampleProof | null, options?: ProjectMethodSaveOptions): Promise<ProjectMethodSaveOutcome> {
  const existing = await readProjectMethods(projectId);
  if (existing.status !== 'ready' && existing.status !== 'empty') return 'failed';
  if (existing.status === 'ready' && lookHasUnreadableVersion(existing, current.version.methodId)) return 'failed';
  const existingMethods = existing.status === 'ready' ? existing.methods : [];
  let protectedContentDigests = options?.protectedContentDigests;
  const sameMethodExisting = existingMethods.filter(v => v.methodId === current.version.methodId);
  if (protectedContentDigests === undefined
    && current.version.definition.schema === 'general-image-method-v6'
    && current.version.version > 1
    && sameMethodExisting.length >= GENERAL_IMAGE_METHOD_LIMITS.projectVersions) {
    const referenced = await readReferencedProjectMethodDigests(
      projectId,
      current.version.methodId,
      options?.jobsDatabase ?? automationJobsDatabase,
    );
    const stored = new Set(sameMethodExisting.map(v => v.contentDigest));
    // Fail closed: if the jobs ledger could not be read, protect every stored version so nothing referenced can be pruned.
    protectedContentDigests = referenced ? referenced.filter(digest => stored.has(digest)) : [...stored];
  }
  const view = await methodVersionView(
    current,
    proof,
    existingMethods,
    protectedContentDigests ? { protectedContentDigests } : undefined,
  );
  if (view.proofStatus !== 'proven' || !proof) return 'stale';
  if (!view.canSave) return view.saved ? 'saved' : 'quota';
  const list = existing.status === 'ready' ? existing : await listProjectMethods(projectId);
  if (list.status !== 'ready') return 'failed';
  const trimmedSource = options?.sourceProjectName?.trim().slice(0, 256);
  const previewUrl = options?.samplePreviewDataUrl ?? issuedSamplePreviews.get(proof);
  const markLearningDocumentIds = options?.markLearningDocumentIds?.length ? options.markLearningDocumentIds : undefined;
  const provedWithLearnedMarks = options?.provedWithLearnedMarks ? true as const : undefined;
  const capabilityProofs = options?.capabilityProofs;
  const capabilityVerificationBundles = options?.capabilityVerificationBundles;
  const savedAt = options?.savedAt ?? Date.now();
  const capabilityUpdatedAt = options?.capabilityUpdatedAt;
  const saveOptions: GeneralImageRecipeSaveOptions = {
    ...(trimmedSource ? { sourceProjectName: trimmedSource } : {}),
    ...(previewUrl ? { samplePreviewDataUrl: previewUrl } : {}),
    ...(markLearningDocumentIds ? { markLearningDocumentIds } : {}),
    ...(provedWithLearnedMarks ? { provedWithLearnedMarks } : {}),
    ...(capabilityProofs ? { capabilityProofs } : {}),
    ...(capabilityVerificationBundles ? { capabilityVerificationBundles } : {}),
    savedAt,
    ...(capabilityUpdatedAt ? { capabilityUpdatedAt } : {}),
    ...(protectedContentDigests ? { protectedContentDigests } : {}),
  };
  const saved = await saveProjectRecipeMethod(projectId, list.fence, current, proof, () => true, saveOptions);
  return saved.status === 'saved' || saved.status === 'existing' ? 'saved'
    : saved.status === 'quota' ? 'quota' : saved.status === 'invalid' || saved.status === 'stale' ? 'stale' : 'failed';
}

// ── Saved methods ───────────────────────────────────────────────────────────
export { readSavedProjectMethods, type SavedProjectMethod, type SavedProjectMethodVersion } from './projectMethodSavedLooks';
/** A rename or change makes a successor version; the old version and its proof stay untouched. */
export async function successorProjectMethod(base: GeneralImageMethodVersion, history: readonly GeneralImageMethodVersion[], next: GeneralImageMethodVersion) {
  const edited = await editMethodVersion(base, history, { definition: next.definition });
  return edited && { ...edited, provenance: next.provenance };
}
export async function deleteProjectMethodVersion(projectId: string, version: GeneralImageMethodVersion): Promise<boolean> {
  const list = await listProjectMethods(projectId);
  if (list.status !== 'ready') return false;
  return (await deleteProjectMethod(projectId, list.fence, version.methodId, version.contentDigest)).status === 'deleted';
}

// ── Run ─────────────────────────────────────────────────────────────────────
type ProjectMethodRunOutcome = { readonly state: 'submitted'; readonly jobId: string; readonly unreadable: readonly string[] }
  | { readonly state: 'failed' | 'stopped' };
type ProjectMethodRunStart = { readonly state: 'reading'; readonly done: number; readonly total: number; readonly controller: AbortController } | ProjectMethodRunOutcome;
const runStarts = new Map<string, ProjectMethodRunStart>();
const runStartListeners = new Set<() => void>();
export const projectMethodRunStart = (projectId: string) => runStarts.get(projectId) ?? null;
export function subscribeProjectMethodRunStarts(listener: () => void): () => void {
  runStartListeners.add(listener);
  return () => { runStartListeners.delete(listener); };
}
function setRunStart(projectId: string, run: ProjectMethodRunStart | null): void {
  if (run) runStarts.set(projectId, run); else runStarts.delete(projectId);
  for (const listener of runStartListeners) listener();
}
export function consumeProjectMethodRunStart(projectId: string, run: ProjectMethodRunStart): void {
  if (run.state !== 'reading' && runStarts.get(projectId) === run) setRunStart(projectId, null);
}

/** Reading source photos begins with Run Method and continues if the dialog is closed. */
export async function startProjectMethodRun(projectId: string, total: number,
  submit: (progress: (done: number) => void, signal: AbortSignal) => Promise<{ readonly jobId: string; readonly unreadable: readonly string[] }>): Promise<ProjectMethodRunOutcome | null> {
  if (runStarts.get(projectId)?.state === 'reading') return null;
  const controller = new AbortController();
  const progress = (done: number) => {
    if (!controller.signal.aborted) setRunStart(projectId, { state: 'reading', done, total, controller });
  };
  progress(0);
  let outcome: ProjectMethodRunOutcome;
  try { outcome = { state: 'submitted', ...await submit(progress, controller.signal) }; }
  catch { outcome = { state: controller.signal.aborted ? 'stopped' : 'failed' }; }
  setRunStart(projectId, outcome);
  return outcome;
}

export function stopProjectMethodRunIntake(projectId: string): void {
  const run = runStarts.get(projectId);
  if (run?.state !== 'reading' || run.done === run.total) return;
  run.controller.abort();
  setRunStart(projectId, { ...run });
}

/**
 * Freezes each target's exact source into a Job. The run stages results detached from the project; nothing reaches a
 * project head or History until the person keeps a result.
 */
export async function projectMethodRunSubmission(project: LibraryProject, version: GeneralImageMethodVersion, proof: MethodSampleProof,
  refIds: readonly string[], readSource: ProjectMethodSourceReader, onProgress?: (done: number) => void,
  runPolicy?: Pick<ProjectMethodEnqueueRequest, 'browserOnly' | 'offlineOnly' | 'reviewDrafts' | 'markLearningDocumentIds' | 'provedWithLearnedMarks'>,
  signal?: AbortSignal, readPrepared?: typeof import('@/lib/library/projectPhotoPrepStore').readValidPhotoPreps,
  workerReadPermission?: ProjectMethodReadPermission,
): Promise<{ submission: AutomationJobSubmission; unreadable: readonly string[] }> {
  await requireCurrentProjectLook(version);
  const maxTargets = runPolicy?.reviewDrafts ? MAX_PROJECT_METHOD_RUN_TARGETS : MAX_PROJECT_METHOD_TARGETS;
  if (refIds.length > maxTargets) throw new Error(PROJECT_METHOD_COPY.invalidSelection);
  const targets: { documentRefId: string; source: MethodSampleWitness }[] = [];
  const unreadable: string[] = [];
  let reported = 0;
  const report = (done: number) => {
    if (done <= reported) return;
    reported = done;
    onProgress?.(done);
  };
  for (let start = 0; start < refIds.length;) {
    const end = projectMethodChunkEnd(start, refIds.length);
    const chunk = refIds.slice(start, end);
    signal?.throwIfAborted();
    const prepared = await readPrepared?.(project, chunk, { signal }).catch(() => undefined);
    signal?.throwIfAborted();
    const missing = chunk.filter(refId => !prepared?.has(refId));
    let witnesses: readonly (MethodSampleWitness | null)[] | undefined;
    if (missing.length && workerReadPermission && typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined') {
      const { computeTargetWitnessesParallel } = await import('@/lib/automation/project/jobs/projectMethodBatchPool');
      witnesses = await computeTargetWitnessesParallel(project, missing, workerReadPermission,
        done => report(end - missing.length + done), signal).catch(() => undefined);
      signal?.throwIfAborted();
    }
    let missingOrdinal = 0;
    for (const refId of chunk) {
      signal?.throwIfAborted();
      const cached = prepared?.get(refId);
      let witness: MethodSampleWitness | null | undefined = cached?.witness;
      if (!cached) {
        if (witnesses) witness = witnesses[missingOrdinal++];
        else {
          try { witness = await methodSampleWitness(refId, await readSource(project, refId)); }
          catch { /* An unreadable photo is reported with the other intake failures. */ }
          await yieldPixelSlice();
        }
      }
      if (witness) targets.push({ documentRefId: refId, source: witness });
      else unreadable.push(refId);
      if (!witnesses) report(targets.length + unreadable.length);
    }
    start = end;
  }
  signal?.throwIfAborted();
  if (!targets.length) throw new Error(PROJECT_METHOD_COPY.noReadablePhotos);
  const submission = await createProjectMethodSubmission({ dedupeKey: `project-method:${project.id}:${version.methodId}:${version.version}:${crypto.randomUUID()}`,
    project, version, proof, targets, ...runPolicy });
  signal?.throwIfAborted();
  return { submission, unreadable };
}

// ── Review ──────────────────────────────────────────────────────────────────
export interface ProjectMethodFailedCheck {
  readonly metric: string;
  readonly required: boolean;
  readonly status: string;
  readonly value: number | null;
}

const CAPABILITY_OUTPUT_KINDS = new Set(['exclusion-mask', 'subject-mask', 'measurement', 'verdict'] as const);
type CapabilityOutputKindValue = LocalMethodAppliedCapability['outputKind'];
const isCapabilityOutputKind = (value: unknown): value is CapabilityOutputKindValue =>
  typeof value === 'string' && CAPABILITY_OUTPUT_KINDS.has(value as CapabilityOutputKindValue);
const parseFiniteNumberArray = (value: unknown): readonly number[] | undefined =>
  Array.isArray(value) && value.length > 0 && value.every(n => typeof n === 'number' && Number.isFinite(n))
    ? [...(value as number[])]
    : undefined;

function parseAppliedCapabilities(value: unknown): readonly LocalMethodAppliedCapability[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: LocalMethodAppliedCapability[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as { capabilityId?: unknown; name?: unknown; outputKind?: unknown; acted?: unknown };
    if (typeof item.capabilityId !== 'string' || typeof item.name !== 'string'
      || !isCapabilityOutputKind(item.outputKind) || typeof item.acted !== 'boolean') continue;
    out.push({ capabilityId: item.capabilityId, name: item.name, outputKind: item.outputKind, acted: item.acted });
  }
  return out.length ? out : undefined;
}

function parseFailedCapability(value: unknown): LocalMethodFailedCapability | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const item = value as {
    capabilityId?: unknown;
    name?: unknown;
    outputKind?: unknown;
    code?: unknown;
    reasonCode?: unknown;
    reasonText?: unknown;
    measuredValues?: unknown;
    expectedMin?: unknown;
    expectedMax?: unknown;
  };
  if (typeof item.capabilityId !== 'string' || typeof item.name !== 'string'
    || !isCapabilityOutputKind(item.outputKind) || typeof item.code !== 'string') return undefined;
  const measuredValues = parseFiniteNumberArray(item.measuredValues);
  const expectedMin = parseFiniteNumberArray(item.expectedMin);
  const expectedMax = parseFiniteNumberArray(item.expectedMax);
  return {
    capabilityId: item.capabilityId,
    name: item.name,
    outputKind: item.outputKind,
    code: item.code,
    ...(typeof item.reasonCode === 'number' && Number.isSafeInteger(item.reasonCode) ? { reasonCode: item.reasonCode } : {}),
    ...(typeof item.reasonText === 'string' ? { reasonText: item.reasonText } : {}),
    ...(measuredValues ? { measuredValues } : {}),
    ...(expectedMin ? { expectedMin } : {}),
    ...(expectedMax ? { expectedMax } : {}),
  };
}

function parseCapabilityVerdicts(value: unknown): readonly LocalMethodCapabilityVerdictRecord[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: LocalMethodCapabilityVerdictRecord[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as { capabilityId?: unknown; name?: unknown; pass?: unknown; reasonCode?: unknown; reasonText?: unknown };
    if (typeof item.capabilityId !== 'string' || typeof item.name !== 'string' || typeof item.pass !== 'boolean'
      || typeof item.reasonCode !== 'number' || !Number.isSafeInteger(item.reasonCode) || typeof item.reasonText !== 'string') continue;
    out.push({
      capabilityId: item.capabilityId,
      name: item.name,
      pass: item.pass,
      reasonCode: item.reasonCode,
      reasonText: item.reasonText,
    });
  }
  return out.length ? out : undefined;
}

function parseCapabilityMeasurements(value: unknown): Readonly<Record<string, readonly number[]>> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const out: Record<string, readonly number[]> = {};
  let count = 0;
  for (const [capId, rawVals] of Object.entries(value as Record<string, unknown>)) {
    const vals = parseFiniteNumberArray(rawVals);
    if (!vals) continue;
    out[capId] = vals;
    count++;
  }
  return count > 0 ? out : undefined;
}

export interface ProjectMethodFailureSummary {
  readonly failures: readonly string[];
  readonly subjectRoute?: string;
  readonly subjectConfidence?: number;
  readonly borderContact?: number;
  readonly sourceSize?: { readonly width: number; readonly height: number };
  readonly checks?: readonly ProjectMethodFailedCheck[];
  readonly hasDraft?: true;
  readonly keepSizeEligible?: boolean;
  readonly failedCapability?: LocalMethodFailedCapability;
  readonly capabilityVerdicts?: readonly LocalMethodCapabilityVerdictRecord[];
  readonly capabilityMeasurements?: Readonly<Record<string, readonly number[]>>;
  readonly logoPlace?: LogoPlace;
}

export interface ProjectMethodResultRow {
  readonly ordinal: number;
  readonly documentRefId: string;
  readonly state: 'pending' | 'running' | 'changed' | 'stale' | 'needs-check' | 'kept' | 'undone' | 'uncertain';
  readonly reason: string | null;
  readonly failure?: ProjectMethodFailureSummary;
  readonly hasCandidate?: true;
  readonly candidateDigest?: string;
  /** When the run made the result that a Ready row (`changed`) shows. */
  readonly madeAt?: number;
  readonly recordedHead?: ProjectMethodSourceHead;
  readonly missing?: true;
  readonly undoneOperationId?: string;
  readonly staleLook?: true;
  readonly peerBusy?: true;
  readonly enlargement?: number;
  readonly enlargementLabel?: string;
  readonly marginAdjusted?: true;
  readonly effectiveMargin?: number;
  readonly marginTextLeftOut?: true;
  readonly markAction?: 'kept' | 'removed' | 'replaced' | 'not-checked';
  readonly markNotCheckedReason?: 'too-few-photos';
  readonly appliedCapabilities?: readonly LocalMethodAppliedCapability[];
  /** A person showed the outline of this result, with this many things; the app did not find it alone. */
  readonly outlineShown?: number;
  readonly resultSize?: Size;
}
export async function projectMethodResultRows(database: AutomationJobsDatabase, jobId: string, options: {
  readonly finishedTargets?: readonly (Partial<ProjectMethodTarget> & { readonly documentRefId: string })[];
  readonly project?: Pick<LibraryProject, 'createdAt' | 'documents'>;
  readonly projectCreatedAt?: number;
  readonly reconcileUndo?: (item: AutomationJobItem) => Promise<ProjectMethodUndoReconciliation>;
  readonly reconcileKeep?: (ordinal: number) => Promise<ProjectMethodKeepReconciliation>;
} = {}): Promise<ProjectMethodResultRow[]> {
  const { items } = await database.listItems(jobId);
  return projectMethodRowsFromItems(items, options);
}

/** Derives live head freshness for staged unkept rows against the current project on every read. */
export function deriveProjectMethodRowFreshness(
  rows: readonly ProjectMethodResultRow[],
  project: Pick<LibraryProject, 'createdAt' | 'documents'> | undefined,
  scope?: Pick<ProjectMethodScope, 'projectCreatedAt' | 'targets'>,
): ProjectMethodResultRow[] {
  if (!project) return [...rows];
  const heads = indexProjectMethodHeads(project);
  return rows.map(row => {
    if (row.state !== 'changed') return row;
    const target = scope?.targets?.[row.ordinal];
    const head: ProjectMethodSourceHead | undefined = row.recordedHead ?? (target && target.headTileDocumentId !== undefined
      ? { headTileDocumentId: target.headTileDocumentId, revisionAtAdd: target.revisionAtAdd ?? null, versionCount: target.versionCount ?? 0 }
      : undefined);
    if (projectMethodHeadCurrentIndexed(heads, scope?.projectCreatedAt, row.documentRefId, head)) return row;
    return { ...row, state: 'stale', reason: PROJECT_METHODS_COPY.stalePhoto };
  });
}

export async function projectMethodRowsFromItems(items: readonly AutomationJobItem[], options: Parameters<typeof projectMethodResultRows>[2] = {}): Promise<ProjectMethodResultRow[]> {
  const { finishedTargets, project, projectCreatedAt, reconcileUndo, reconcileKeep } = options;
  const byOrdinal = new Map(items.map(item => [item.ordinal, item]));
  const heads = indexProjectMethodHeads(project);
  const review = finishedTargets?.length ? finishedTargets.map((target, ordinal) => ({
    ordinal, documentRefId: target.documentRefId, target, item: byOrdinal.get(ordinal),
  })) : items.map(item => ({ ordinal: item.ordinal, documentRefId: item.documentRefId, target: undefined, item }));
  const rows: ProjectMethodResultRow[] = [];
  for (const { ordinal, documentRefId, target, item } of review) {
    if (!item || projectMethodReviewItemMissing(item, documentRefId, !!finishedTargets?.length)) {
      rows.push({ ordinal, documentRefId, state: 'needs-check', reason: null, missing: true });
      continue;
    }
    let keep = item.methodKeep?.state;
    let undoneOperationId = item.methodKeep?.operationId;
    let peerBusy = false;
    if (keep === 'undo-intent' && reconcileUndo) {
      const recovered = await reconcileUndo(item);
      if (recovered === 'peer-busy') peerBusy = true;
      else keep = recovered;
    } else if ((keep === 'intent' || keep === 'uncertain') && reconcileKeep) {
      const recovered = await reconcileKeep(ordinal);
      if (recovered === 'peer-busy') peerBusy = true;
      else if (recovered === 'kept') keep = 'kept';
      else if (recovered === 'prepared') keep = undefined;
      else if (typeof recovered === 'object') {
        keep = 'undone';
        undoneOperationId = recovered.undoneOperationId;
      }
    }
    let failures: string[] = [];
    let subjectRoute: string | undefined;
    let failureMarkNotCheckedReason: 'too-few-photos' | undefined;
    let derivedSummary: LocalMethodDerivedSummary | undefined;
    let appliedCapabilities: readonly LocalMethodAppliedCapability[] | undefined;
    let failure: ProjectMethodFailureSummary | undefined;
    let outlineShown = 0;
    try {
      const receipt: unknown = item.methodFailureJson ? JSON.parse(item.methodFailureJson) : null;
      const summary = receipt as {
        failures?: unknown;
        markNotCheckedReason?: unknown;
        keepSizeEligible?: unknown;
        outputPixelDigest?: unknown;
        source?: { width?: unknown; height?: unknown };
        subject?: { route?: unknown; confidence?: unknown; borderContact?: unknown };
        checks?: unknown;
        failedCapability?: unknown;
        capabilityVerdicts?: unknown;
        capabilityMeasurements?: unknown;
        appliedCapabilities?: unknown;
        logoPlace?: unknown;
      } | null;
      const recorded = summary?.failures;
      if (typeof summary?.subject?.route === 'string') subjectRoute = summary.subject.route;
      if (summary?.markNotCheckedReason === 'too-few-photos') failureMarkNotCheckedReason = 'too-few-photos';
      if (Array.isArray(recorded)) failures = recorded.filter((reason): reason is string => typeof reason === 'string');
      if (summary && typeof summary === 'object') {
        const subjectConfidence = typeof summary.subject?.confidence === 'number' && Number.isFinite(summary.subject.confidence)
          ? summary.subject.confidence : undefined;
        const borderContact = typeof summary.subject?.borderContact === 'number' && Number.isFinite(summary.subject.borderContact)
          ? summary.subject.borderContact : undefined;
        const sw = summary.source?.width, sh = summary.source?.height;
        const sourceSize = typeof sw === 'number' && Number.isFinite(sw) && sw > 0 && typeof sh === 'number' && Number.isFinite(sh) && sh > 0
          ? { width: sw, height: sh } : undefined;
        const checks = Array.isArray(summary.checks)
          ? summary.checks.flatMap(entry => {
              if (!entry || typeof entry !== 'object') return [];
              const c = entry as { metric?: unknown; required?: unknown; status?: unknown; value?: unknown };
              if (typeof c.metric !== 'string' || typeof c.required !== 'boolean' || typeof c.status !== 'string') return [];
              return [{ metric: c.metric, required: c.required, status: c.status,
                value: typeof c.value === 'number' && Number.isFinite(c.value) ? c.value : null }];
            })
          : undefined;
        const hasDraft = typeof summary.outputPixelDigest === 'string' && summary.outputPixelDigest.length > 0 ? true : undefined;
        const keepSizeEligible = typeof summary.keepSizeEligible === 'boolean' ? summary.keepSizeEligible : undefined;
        const failedCapability = parseFailedCapability(summary.failedCapability);
        const capabilityVerdicts = parseCapabilityVerdicts(summary.capabilityVerdicts);
        const capabilityMeasurements = parseCapabilityMeasurements(summary.capabilityMeasurements);
        const failureApplied = parseAppliedCapabilities(summary.appliedCapabilities);
        if (failureApplied) appliedCapabilities = failureApplied;
        failure = {
          failures,
          ...(subjectRoute ? { subjectRoute } : {}),
          ...(subjectConfidence !== undefined ? { subjectConfidence } : {}),
          ...(borderContact !== undefined ? { borderContact } : {}),
          ...(sourceSize ? { sourceSize } : {}),
          ...(checks?.length ? { checks } : {}),
          ...(hasDraft ? { hasDraft: true } : {}),
          ...(keepSizeEligible !== undefined ? { keepSizeEligible } : {}),
          ...(failedCapability ? { failedCapability } : {}),
          ...(capabilityVerdicts ? { capabilityVerdicts } : {}),
          ...(capabilityMeasurements ? { capabilityMeasurements } : {}),
          ...(isLogoPlace(summary.logoPlace) ? { logoPlace: summary.logoPlace } : {}),
        };
      }
    } catch { /* Missing failure details leave the original skip reason available. */ }
    if (item.methodResult?.executionJson) {
      try {
        const parsed = JSON.parse(item.methodResult.executionJson) as {
          derived?: LocalMethodDerivedSummary;
          appliedCapabilities?: unknown;
          subject?: { readonly route?: unknown; readonly things?: unknown };
        } | null;
        outlineShown = parsed?.subject?.route !== 'person-outline' ? 0 : typeof parsed.subject.things === 'number' ? parsed.subject.things : 1;
        if (parsed?.derived && typeof parsed.derived === 'object') derivedSummary = parsed.derived;
        const resultApplied = parseAppliedCapabilities(parsed?.appliedCapabilities);
        if (resultApplied) appliedCapabilities = resultApplied;
      } catch { /* Optional display notes do not alter row state. */ }
    }
    const notes = describeMethodResultNotes(derivedSummary);
    const resultSize = projectMethodResultSize(derivedSummary);
    const rawState = projectMethodReviewItemState(item, keep ?? null);
    const recordedHead: ProjectMethodSourceHead | undefined = item.methodResult?.sourceHead
      ?? item.methodFailureSourceHead
      ?? (target && target.headTileDocumentId !== undefined
        ? { headTileDocumentId: target.headTileDocumentId, revisionAtAdd: target.revisionAtAdd ?? null, versionCount: target.versionCount ?? 0 }
        : undefined);
    const isStaleHead = (rawState === 'changed' || rawState === 'needs-check') && Boolean(project)
      && !projectMethodHeadCurrentIndexed(heads, projectCreatedAt, documentRefId, recordedHead);
    const state = isStaleHead ? 'stale' as const : rawState;
    const capabilityReasonContext = failure && (failure.failedCapability || failure.capabilityVerdicts || failure.capabilityMeasurements || failure.logoPlace)
      ? {
          failedCapability: failure.failedCapability,
          capabilityVerdicts: failure.capabilityVerdicts,
          capabilityMeasurements: failure.capabilityMeasurements,
          logoPlace: failure.logoPlace,
        }
      : undefined;
    rows.push({ ordinal, documentRefId, state,
      ...(item.methodResult ? { hasCandidate: true, candidateDigest: item.methodResult.payloadDigest } : {}),
      ...(state === 'changed' && item.endedAt ? { madeAt: item.endedAt } : {}),
      ...(resultSize ? { resultSize } : {}),
      ...(recordedHead ? { recordedHead } : {}),
      ...(peerBusy ? { peerBusy: true } : {}),
      ...(state === 'undone' && undoneOperationId ? { undoneOperationId } : {}),
      ...(projectMethodItemHasStaleLook(item) ? { staleLook: true } : {}),
      ...(notes.enlargement !== null && notes.enlargementLabel ? { enlargement: notes.enlargement, enlargementLabel: notes.enlargementLabel } : {}),
      ...(notes.marginAdjusted ? { marginAdjusted: true as const, ...(notes.effectiveMargin !== null ? { effectiveMargin: notes.effectiveMargin } : {}) } : {}),
      ...(notes.marginTextLeftOut ? { marginTextLeftOut: true as const } : {}),
      ...(notes.markAction ? { markAction: notes.markAction } : {}),
      ...(notes.markNotCheckedReason ?? failureMarkNotCheckedReason
        ? { markNotCheckedReason: notes.markNotCheckedReason ?? failureMarkNotCheckedReason }
        : {}),
      ...(appliedCapabilities ? { appliedCapabilities } : {}),
      ...(outlineShown ? { outlineShown } : {}),
      ...(state === 'needs-check' && failure ? { failure } : {}),
      reason: state === 'stale'
        ? PROJECT_METHODS_COPY.stalePhoto
        : state === 'needs-check'
          ? (failures.length || capabilityReasonContext
              ? projectMethodReasonText(failures, subjectRoute, capabilityReasonContext)
              : item.skipReason)
          : null });
  }
  return rows;
}
export function passingOrdinals(rows: readonly ProjectMethodResultRow[]): number[] {
  return rows.filter(row => row.state === 'changed').map(row => row.ordinal);
}
