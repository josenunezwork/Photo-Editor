import {
  APPROVED_MARGIN_MARK_RULES,
  buildApprovedMarginTextSetting,
  buildLocalMethodMarkEvidence,
  deserializeBrandMarkSet,
  encodeApprovedMarginMarkPng,
  groupProposedMarginMarks,
  matchApprovedMarginMark,
  proposeDetachedMarginMarks,
  type BrandMarkRaster,
  type BrandMarkSet,
  type DetachedMarginMarkProposal,
} from '@/lib/automation/generalImage/methodBrandMarks';
import { withLookPresentation } from '@/lib/automation/generalImage/methodLookPresentation';
import {
  buildCapabilitySetRasters,
  openMethodCapabilitySessions,
  resolveBrowserCapabilitySandboxFactory,
} from '@/lib/automation/generalImage/methodCapabilitySessions';
import type { CapabilitySandboxFactory, SavedCapability } from '@/lib/automation/generalImage/capability/capabilityProof';
import type { StoredCapabilityVerificationBundle } from '@/lib/automation/generalImage/methodLibrary';
import { runLocalMethod, type LocalMethodCapabilitySessionHandle, type LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import {
  admittedMatteConfidence, assessSubjectMatte, countSubjectMattePieces, decodeApprovedMarginMarkSpecs,
  localMethodWorkingSource, methodRequiresSubject, validateLocalMethodMarkEvidence,
} from '@/lib/automation/generalImage/methodLocalSubject';
import { digestGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import { setMethodCapabilityBindingEnabled } from '@/lib/automation/generalImage/methodRecipeProtocol';
import {
  isMethodCapabilityBindingEnabled,
  type GeneralImageMethodApprovedMarginMark,
  type GeneralImageMethodCapabilityBinding,
  type GeneralImageMethodMarginText,
} from '@/lib/automation/generalImage/methodRecipeTypes';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { methodSampleWitness, type MethodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import type { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { isMethodPersonFlagFailure, methodProductPointDigest } from '@/lib/automation/project/jobs/heldOutlineReceipt';
import { createMethodCandidateRecord, deriveReviewedMethodDefinition } from '@/lib/automation/project/jobs/projectMethodCandidate';
import { PROJECT_METHOD_COPY } from '@/lib/automation/project/jobs/projectMethodCopy';
import { projectMethodPhotos } from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { ProjectMethodExecutionPorts } from '@/lib/automation/project/jobs/projectMethodExecutor';
import { methodJobJson, projectMethodTargetCurrent, projectMethodTargetHead, readProjectMethodPlan } from '@/lib/automation/project/jobs/projectMethodPlan';
import { projectMethodFolderSource, sameProjectMethodFolderWitness } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import {
  isMarginTextReviewOverride,
  methodReviewFailureDigest,
  projectMethodSource,
  type ProjectMethodReviewOverride,
} from '@/lib/automation/project/jobs/projectMethodTypes';
import { shownOutlineEvidence } from '@/lib/automation/project/jobs/shownOutlineEvidence';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { readShownOutline } from '@/lib/library/shownOutlineStore';
import type { LibraryProject } from '@/lib/library/types';
import {
  faceGridIsProductMarkV1,
  upsampleFaceConfidenceGridAlpha8V1,
  type FaceConfidenceGridV1,
} from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
import { needCheckPlainBackground } from './projectMethodNeedCheckModel';
import { learnProjectBrandMarks } from './projectMethodBrandMarks';
import {
  acceptProjectSample,
  proveProjectMethod,
  saveProvenProjectMethod,
  successorProjectMethod,
  tryProjectMethodOnSamples,
  type ProjectMethodSourceReader,
  type ProjectSampleTrial,
  type SavedProjectMethod,
} from './projectMethodFlow';

const NONE_MARK_SET_DIGEST = '0'.repeat(64);

/** Desktop folder reads stamp a fresh read-time lastModified, so folder-linked photos compare via sameProjectMethodFolderWitness. */
function reviewSourceWitnessMatches(
  project: LibraryProject,
  documentRefId: string,
  expected: MethodSampleWitness,
  actual: MethodSampleWitness | null,
): boolean {
  const folder = projectMethodFolderSource(project, documentRefId);
  if (folder) return sameProjectMethodFolderWitness(expected, actual, folder, folder);
  return actual !== null && methodJobJson(actual) === methodJobJson(expected);
}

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
  /** Present when the scan used only verified snapshots and the run's stored mark set. */
  readonly snapshotMarkSetDigest?: string;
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
  let storedMarkSetDigest: string | undefined;
  const markLearning = job.methodMarkLearning;
  if (markLearning?.status === 'ok' && markLearning.markSetDigest !== NONE_MARK_SET_DIGEST) {
    const persisted = await database.readProjectMethodMarkSetJson?.(jobId).catch(() => null);
    if (persisted) {
      learnedMarkSet = deserializeBrandMarkSet(persisted);
      if (learnedMarkSet) storedMarkSetDigest = markLearning.markSetDigest;
    }
    if (!learnedMarkSet && project.documents.length > 0) {
      learnedMarkSet = await learnProjectBrandMarks(project, readSource, signal).catch(() => null);
    }
  } else if (markLearning?.status === 'ok') {
    learnedMarkSet = { photos: 0, distinctPhotos: 0, templates: [] };
    storedMarkSetDigest = markLearning.markSetDigest;
  }

  const perPhoto: { readonly photoId: string; readonly image: BrandMarkRaster; readonly proposal: DetachedMarginMarkProposal }[] = [];
  const markIdsByOrdinal = new Map<number, readonly string[] | null>();
  const snapshots = new Set(project.documents.filter(ref => ref.source.kind === 'snapshot').map(ref => ref.id));
  let verifiedSnapshots = 0;

  for (const ordinal of ordinals) {
    signal?.throwIfAborted();
    markIdsByOrdinal.set(ordinal, null);
    const target = scope.targets[ordinal];
    if (!target || !projectMethodTargetCurrent(project, scope, target)) continue;
    try {
      const source = await readSource(project, target.documentRefId);
      signal?.throwIfAborted();
      const expected = projectMethodSource(target);
      const witness = await methodSampleWitness(expected.id, source);
      if (!witness || !reviewSourceWitnessMatches(project, target.documentRefId, expected, witness)) continue;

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
      if (proposal.found && proposal.marks.length > 0) {
        const unseen = existingRasters.length > 0
          ? proposal.marks.filter(proposed => !existingRasters.some(template => matchApprovedMarginMark(workingRaster, proposed, template)))
          : proposal.marks;
        if (unseen.length > 0) perPhoto.push({ photoId: String(ordinal), image: workingRaster, proposal: { ...proposal, marks: unseen } });
      }
      if (snapshots.has(target.documentRefId)) verifiedSnapshots++;
    } catch {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    }
  }

  const remainingSlots = Math.max(0, APPROVED_MARGIN_MARK_RULES.maxReviewableMarks - existingMarks.length);
  const grouped = groupProposedMarginMarks(perPhoto, remainingSlots);
  let snapshotMarkSetDigest = verifiedSnapshots === ordinals.length && decodedExisting.status !== 'invalid' ? storedMarkSetDigest : undefined;
  if (grouped.overflow) {
    return { overflow: true, marks: [], markIdsByOrdinal: new Map(), ...(snapshotMarkSetDigest ? { snapshotMarkSetDigest } : {}) };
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
      snapshotMarkSetDigest = undefined;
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

  return { overflow: false, marks, markIdsByOrdinal, ...(snapshotMarkSetDigest ? { snapshotMarkSetDigest } : {}) };
}

export interface ReviewGroupResolveOutcome {
  readonly promoted: number;
  readonly stillNeedsCheck: number;
  readonly total: number;
}

export interface ProductCutoutPoint {
  readonly x: number;
  readonly y: number;
}

interface ReviewResolveContext {
  readonly jobId: string;
  readonly project: LibraryProject;
  readonly database: Pick<
    AutomationJobsDatabase,
    'load' | 'listItems' | 'readProjectMethodMarkSetJson' | 'stageReviewedMethodCandidate' | 'updateReviewedMethodFailure' | 'storeHeldMethodDraft'
  >;
  readonly readSource: ProjectMethodSourceReader;
  readonly openCapabilitySandbox?: CapabilitySandboxFactory;
}

export interface PreparedPointCutoutReview {
  readonly source: Pick<LocalMethodSource, 'width' | 'height' | 'rgba'>;
  retry(point: ProductCutoutPoint, signal: AbortSignal): Promise<boolean>;
}

type ParsedPlan = Awaited<ReturnType<typeof readProjectMethodPlan>>;
interface HeldRow extends Pick<ParsedPlan, 'scope' | 'version'> {
  readonly job: AutomationJobRecord;
  readonly expected: MethodSampleWitness;
  readonly failure: string;
}
interface HeldPhotoInput extends Pick<ReviewResolveContext, 'jobId' | 'project' | 'readSource'> {
  readonly database: Pick<AutomationJobsDatabase, 'load' | 'listItems'>;
  readonly ordinal: number;
  readonly documentRefId: string;
  readonly signal: AbortSignal;
}

/**
 * The held row a person is reviewing, or null when it has moved on. `digestOf` names the pixels a hold was about when
 * the person's kind of answer fits it.
 */
export async function heldReviewRow({ database, project, jobId, ordinal, documentRefId }: HeldPhotoInput,
  digestOf: (failure: string) => string | null): Promise<HeldRow | null> {
  const [{ job }, { items }] = await Promise.all([database.load(jobId), database.listItems(jobId)]);
  if (!job || job.lease || !['succeeded', 'interrupted', 'cancelled'].includes(job.status)) return null;
  const { scope, version } = await readProjectMethodPlan(job.plan);
  const item = items.find(entry => entry.ordinal === ordinal);
  const target = scope.targets[ordinal];
  const failure = item?.methodFailureJson;
  if (!target || target.documentRefId !== documentRefId || item?.status !== 'skipped' || !item.needsCheck || !failure
    || version.definition.schema !== 'general-image-method-v6' || !methodRequiresSubject(version.definition.artifact)
    || !projectMethodTargetCurrent(project, scope, target)) return null;
  const expected = projectMethodSource(target);
  return digestOf(failure) === expected.pixelDigest ? { job, scope, version, expected, failure } : null;
}

/** The held row with its exact original; null when either has moved on. */
export async function heldReviewPhoto(input: HeldPhotoInput, digestOf: (failure: string) => string | null): Promise<(HeldRow & { readonly source: LocalMethodSource }) | null> {
  const { project, documentRefId, readSource, signal } = input;
  const held = await heldReviewRow(input, digestOf);
  if (!held) return null;
  const { expected } = held;
  signal.throwIfAborted();
  const source = await readSource(project, documentRefId);
  const witness = await methodSampleWitness(expected.id, source);
  if (!witness || !reviewSourceWitnessMatches(project, documentRefId, expected, witness)) return null;
  signal.throwIfAborted();
  return { ...held, source };
}

/** Binds the point picker to the exact original and held receipt the person is reviewing. */
export async function preparePointCutoutInReview(input: ReviewResolveContext & HeldPhotoInput): Promise<PreparedPointCutoutReview | null> {
  const { ordinal } = input;
  const held = await heldReviewPhoto(input, methodProductPointDigest);
  if (!held) return null;
  const { source, failure } = held;
  return {
    source,
    async retry(point, retrySignal) {
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)
        || point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1) return false;
      const outcome = await resolveHeldReviewRows({
        ...input,
        ordinals: [ordinal],
        override: { kind: 'product-click', point, failure, signal: retrySignal },
        signal: retrySignal,
      });
      return outcome.promoted === 1;
    },
  };
}

/**
 * Whether a held receipt is the person-or-pet flag on a photo whose stored measurement found a plain backdrop (the
 * same gate that offers the click, `canRetryNeedCheckCutout`). Read from stored data only, never from the screen.
 */
function personFlagHoldOnPlainBackdrop(failureJson: string, photo: LibraryProject['documents'][number] | undefined): boolean {
  try {
    const receipt = JSON.parse(failureJson) as { failures?: unknown; subject?: { route?: unknown } } | null;
    const failures = Array.isArray(receipt?.failures) ? receipt.failures.filter((f): f is string => typeof f === 'string') : [];
    return isMethodPersonFlagFailure(failures) && receipt?.subject?.route !== 'busy-scene' && needCheckPlainBackground(photo);
  } catch {
    return false;
  }
}

/**
 * True only when a face the click cut still carries is print on the clicked product, not a person: the face lies on
 * the clicked cut-out and the selfie model calls most of that object background (`faceGridIsProductMarkV1`), and then
 * one of two readings of the selfie matte holds. Any missing or mis-sized input refuses.
 * - The model calls the face person: it must find no person anywhere in the frame beyond the face itself. Every
 *   person-matte pixel counts, wherever it lies and whether or not it touches the face: a real head brings hair, a
 *   neck, ears, shoulders, hands or legs, even when a carried product hides the torso and splits the body into
 *   separate pieces. Only a thin ring around the face (grid upsampling against the matte's own edge) is forgiven.
 * - The model calls the face background: the face is not the person it sees, so a person-called object elsewhere (a
 *   doll or mannequin touching the box) is a different object. Released only while no person pixel lies on the
 *   clicked cut-out and none lies within half a face side of the face (hair, a neck, ears or a hand).
 * Residual, held by design elsewhere: a real face the model sees as face skin alone, with nothing else of the person
 * in the frame, or a real face the model misses while finding only body parts away from both the face and the
 * clicked cut-out, cannot be told from print here; it is released.
 */
export function clickedFaceIsProductPrint(
  face: FaceConfidenceGridV1,
  width: number,
  height: number,
  clicked: Uint8Array,
  personMatte: Uint8Array | null,
): boolean {
  const n = width * height;
  if (!personMatte || clicked.length !== n || personMatte.length !== n) return false;
  if (!faceGridIsProductMarkV1(face, width, height, clicked, personMatte)) return false;
  const faceMask = upsampleFaceConfidenceGridAlpha8V1(face, width, height);
  if (!faceMask) return false;
  let near = new Uint8Array(n);
  let faceArea = 0;
  for (let i = 0; i < n; i += 1) {
    if (faceMask[i]! < 128) continue;
    faceArea += 1;
    near[i] = 1;
  }
  if (faceArea === 0) return false;
  // The forgiven ring: about a twentieth of the face's side, one to four pixels.
  const ring = Math.min(4, Math.max(1, Math.round(Math.sqrt(faceArea) * 0.05)));
  for (let step = 0; step < ring; step += 1) {
    const grown = near.slice();
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (!near[y * width + x]) continue;
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            const nx = x + dx, ny = y + dy;
            if (nx >= 0 && nx < width && ny >= 0 && ny < height) grown[ny * width + nx] = 1;
          }
        }
      }
    }
    near = grown;
  }
  // The face's own box grown by half a face side: where a real head's hair, neck, ears or a hand would show.
  const reach = Math.max(ring, Math.round(Math.sqrt(faceArea) * 0.5));
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let i = 0; i < n; i += 1) {
    if (faceMask[i]! < 128) continue;
    const x = i % width, y = (i - x) / width;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  let person = 0;
  let beyondFace = 0;
  let offClicked = 0;
  let onFace = 0;
  let onClicked = 0;
  let aroundFace = 0;
  for (let i = 0; i < n; i += 1) {
    if (personMatte[i]! < 128) continue;
    person += 1;
    if (faceMask[i]! >= 128) onFace += 1;
    if (!near[i]) beyondFace += 1;
    if (clicked[i]! < 128) offClicked += 1;
    else onClicked += 1;
    const x = i % width, y = (i - x) / width;
    if (x >= minX - reach && x <= maxX + reach && y >= minY - reach && y <= maxY + reach) aroundFace += 1;
  }
  const slack = faceArea * 0.02;
  if (onFace > slack) return beyondFace <= slack && offClicked <= person * 0.02;
  return onClicked <= slack && aroundFace <= slack;
}

async function pointCutoutEvidence(
  source: LocalMethodSource,
  pixelDigest: string,
  point: ProductCutoutPoint,
  signal: AbortSignal,
  personFlagOnPlainBackdrop: boolean,
): Promise<LocalMethodSource['evidence']> {
  const working = localMethodWorkingSource(source);
  const { computeSubjectCutout } = await import('@/ui/projects/marketplace-batch-lazy/subjectCutout');
  let reportedFace = null as FaceConfidenceGridV1 | null;
  let personMatte = null as Uint8Array | null;
  const cutout = await computeSubjectCutout(
    { width: working.width, height: working.height, rgba: working.data, documentId: source.identity, hint: { point } },
    signal, undefined, {
      retainRuntime: true,
      onFaceGrid: face => { reportedFace = face; },
      // Only a person-flag hold on a stored plain backdrop may weigh the selfie model's matte, so only it asks for one.
      ...(personFlagOnPlainBackdrop ? { onPersonMatte: (matte: Uint8Array | null) => { personMatte = matte; } } : {}),
    },
  );
  if (!cutout) return undefined;
  // A face refuses, the person-or-pet flag included, unless it is print on the clicked product: the worker has already
  // cleared weak faces the selfie model reads as a mark on the whole-photo plain-backdrop cut; one left here is
  // released only on a person-flag hold on a stored plain backdrop, judged on the object the person clicked against
  // that model's own matte (a full-length person's small weak face lies wholly on a cut-out the model calls person).
  const faces = [cutout.faceGrid ?? null, reportedFace].filter((face): face is FaceConfidenceGridV1 => face !== null);
  if (faces.length > 0 && !(personFlagOnPlainBackdrop
    && faces.every(face => clickedFaceIsProductPrint(face, working.width, working.height, cutout.alpha, personMatte)))) {
    return undefined;
  }
  const assessed = assessSubjectMatte(working, cutout.alpha, {
    pieces: countSubjectMattePieces(cutout.alpha, working.width, working.height),
  });
  if (assessed.reason) return undefined;
  const { refineSubjectCutout } = await import('@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement');
  signal.throwIfAborted();
  return {
    width: source.width,
    height: source.height,
    pixelDigest,
    alpha: refineSubjectCutout(source, cutout.alpha, working),
    confidence: admittedMatteConfidence(assessed.measures),
    route: 'product-click',
  };
}

type PointCutoutRetry = {
  readonly kind: 'product-click';
  readonly point: ProductCutoutPoint;
  readonly failure: string;
  readonly signal: AbortSignal;
};

function isPointCutoutRetry(override: ProjectMethodReviewOverride | PointCutoutRetry): override is PointCutoutRetry {
  return typeof override === 'object' && override.kind === 'product-click';
}

/** Why the entry left one photo needing the person: it was not run (the word), or its new run was refused (the checks). */
export type ReviewStillHeld = 'moved-on' | 'photo-changed' | 'photo-unreadable' | 'no-smaller-size' | 'not-saved' | readonly string[];

type ReviewGroupOptions = {
  readonly ordinals: readonly number[];
  readonly subjectEvidence?: ProjectMethodExecutionPorts['subjectEvidence'];
  readonly signal?: AbortSignal;
  readonly onProgress?: (done: number, total: number) => void;
  /** Hears why each photo still needs the person, for display. It only listens and must not throw. */
  readonly onStillHeld?: (ordinal: number, why: ReviewStillHeld) => void;
};

/**
 * Re-runs a held Need a check group with the review choice and stages passing drafts.
 * Smaller frames are derived per photo, so a read of the result can verify the same size against the job's source.
 */
export async function resolveNeedCheckGroupInReview(input: ReviewResolveContext & {
  readonly override: ProjectMethodReviewOverride;
} & ReviewGroupOptions): Promise<ReviewGroupResolveOutcome> {
  return resolveHeldReviewRows(input);
}

/** The corner marks the run learned, read back or learned again; null when it learned none or could not. */
export async function reviewMarkSet(job: AutomationJobRecord, project: LibraryProject, database: Pick<AutomationJobsDatabase, 'readProjectMethodMarkSetJson'>,
  readSource: ProjectMethodSourceReader, signal?: AbortSignal): Promise<BrandMarkSet | null> {
  const markLearning = job.methodMarkLearning;
  if (markLearning?.status !== 'ok') return null;
  if (markLearning.markSetDigest === NONE_MARK_SET_DIGEST) return { photos: 0, distinctPhotos: 0, templates: [] };
  const persisted = await database.readProjectMethodMarkSetJson?.(job.id).catch(() => null);
  const learned = persisted ? deserializeBrandMarkSet(persisted) : null;
  return learned ?? (project.documents.length > 0 ? learnProjectBrandMarks(project, readSource, signal).catch(() => null) : null);
}

/** Opens the steps a look was taught, or null when it has none or this device cannot run them. */
export async function openReviewCapabilities(definition: GeneralImageMethodVersion['definition'], project: LibraryProject, readSource: ProjectMethodSourceReader,
  openCapabilitySandbox?: CapabilitySandboxFactory, signal?: AbortSignal):
  Promise<{ readonly sessions: Map<string, LocalMethodCapabilitySessionHandle>; close(): Promise<void> } | null> {
  const bound = definition.schema === 'general-image-method-v6' ? (definition.artifact.capabilities ?? []) : [];
  const openSandbox = bound.length > 0 ? await resolveBrowserCapabilitySandboxFactory(openCapabilitySandbox) : null;
  if (!openSandbox) return null;
  const assertActive = () => signal?.throwIfAborted();
  const setRasters = bound.some(binding => binding.inputKind === 'photo-and-set-summary')
    ? await buildCapabilitySetRasters(projectMethodPhotos(project), doc => readSource(project, doc.id), assertActive) : null;
  return openMethodCapabilitySessions(bound, { openSandbox, setRasters, assertActive });
}

async function resolveHeldReviewRows(input: ReviewResolveContext & {
  readonly override: ProjectMethodReviewOverride | PointCutoutRetry;
} & ReviewGroupOptions): Promise<ReviewGroupResolveOutcome> {
  const { jobId, ordinals, override, project, database, readSource, subjectEvidence, openCapabilitySandbox, signal, onProgress, onStillHeld } = input;
  const loaded = await database.load(jobId);
  const job = loaded.job;
  if (!job) throw new Error('The run is no longer available.');
  const { scope, version, proof } = await readProjectMethodPlan(job.plan);
  const isPointRetry = isPointCutoutRetry(override);
  const pointRetry = isPointRetry ? override : null;
  const reviewOverride = isPointRetry ? undefined : override;
  const useSmallerResult = reviewOverride === 'smaller-result';
  const derivedDefinition = !reviewOverride || useSmallerResult
    ? version.definition : deriveReviewedMethodDefinition(version.definition, reviewOverride);
  if (!derivedDefinition) throw new Error('This look cannot run that group action.');

  const { items } = await database.listItems(jobId);
  const itemByOrdinal = new Map(items.map(item => [item.ordinal, item] as const));

  const learnedMarkSet = await reviewMarkSet(job, project, database, readSource, signal);

  let promoted = 0;
  let stillNeedsCheck = 0;
  const total = ordinals.length;

  const isMarginText = isMarginTextReviewOverride(reviewOverride);
  const expectedFailureToken = isMarginText ? 'margin-text' : 'source-enlargement-required';
  let openedCapabilities: Awaited<ReturnType<typeof openReviewCapabilities>> = null;
  try {
    if (total > 0) openedCapabilities = await openReviewCapabilities(derivedDefinition, project, readSource, openCapabilitySandbox, signal);
    const capabilityRunOptions = openedCapabilities && openedCapabilities.sessions.size > 0
      ? { capabilitySessions: openedCapabilities.sessions }
      : undefined;

    for (let i = 0; i < total; i++) {
      signal?.throwIfAborted();
      const ordinal = ordinals[i]!;
      const target = scope.targets[ordinal];
      const item = itemByOrdinal.get(ordinal);
      if (!target || !item || item.status !== 'skipped' || !item.needsCheck || !item.methodFailureJson
        || (pointRetry
          ? item.methodFailureJson !== pointRetry.failure || methodProductPointDigest(pointRetry.failure) !== projectMethodSource(target).pixelDigest
          : methodReviewFailureDigest(item.methodFailureJson, expectedFailureToken) === null)) {
        stillNeedsCheck++;
        onStillHeld?.(ordinal, 'moved-on');
        onProgress?.(i + 1, total);
        continue;
      }
      if (!projectMethodTargetCurrent(project, scope, target)) {
        stillNeedsCheck++;
        onStillHeld?.(ordinal, 'photo-changed');
        onProgress?.(i + 1, total);
        continue;
      }
      let read = false;
      try {
        const source = await readSource(project, target.documentRefId);
        read = true;
        signal?.throwIfAborted();
        const expected = projectMethodSource(target);
        const witness = await methodSampleWitness(expected.id, source);
        if (!witness || !reviewSourceWitnessMatches(project, target.documentRefId, expected, witness)) {
          stillNeedsCheck++;
          onStillHeld?.(ordinal, 'photo-changed');
          onProgress?.(i + 1, total);
          continue;
        }
        // A verified desktop folder read differs only in read-time lastModified; align revision to the frozen run
        // witness so candidate validation accepts the staged draft without relaxing non-folder witness checks.
        const verifiedSource = source.revision === expected.revision ? source : { ...source, revision: expected.revision };
        const definition = useSmallerResult ? deriveReviewedMethodDefinition(derivedDefinition, reviewOverride, witness) : derivedDefinition;
        if (!definition) {
          stillNeedsCheck++;
          onStillHeld?.(ordinal, 'no-smaller-size');
          onProgress?.(i + 1, total);
          continue;
        }
        const markEvidence = learnedMarkSet
          ? await buildLocalMethodMarkEvidence(verifiedSource, learnedMarkSet, witness.pixelDigest)
          : undefined;
        const sourceWithMark = markEvidence ? { ...verifiedSource, markEvidence } : verifiedSource;
        const effectiveSubjectEvidence = scope.offlineOnly ? undefined : subjectEvidence;
        // An outline the person showed stands before every route that would look for one, as in the run itself.
        const shown = pointRetry ? null
          : await readShownOutline({ projectId: project.id, projectCreatedAt: project.createdAt, photoId: target.documentRefId }, witness).catch(() => null);
        const evidence = shown ? shownOutlineEvidence(verifiedSource, witness.pixelDigest, shown) : pointRetry
          ? await pointCutoutEvidence(verifiedSource, witness.pixelDigest, pointRetry.point, pointRetry.signal,
            personFlagHoldOnPlainBackdrop(item.methodFailureJson, project.documents.find(doc => doc.id === target.documentRefId)))
          : await (
          capabilityRunOptions
            ? effectiveSubjectEvidence?.(definition, sourceWithMark, signal, capabilityRunOptions)
            : effectiveSubjectEvidence?.(definition, sourceWithMark, signal)
        )?.catch(() => undefined);
        signal?.throwIfAborted();
        if (pointRetry && !evidence) {
          stillNeedsCheck++;
          onProgress?.(i + 1, total);
          continue;
        }
        const result = await runLocalMethod(
          definition,
          evidence ? { ...sourceWithMark, evidence } : sourceWithMark,
          proof.parameters,
          undefined,
          capabilityRunOptions,
        );
        if (result.status === 'checks-passed') {
          const record = await createMethodCandidateRecord(jobId, ordinal, result, reviewOverride, projectMethodTargetHead(target));
          signal?.throwIfAborted();
          const stored = await database.stageReviewedMethodCandidate(jobId, item.methodFailureJson, record);
          if (stored.status === 'updated') promoted++;
          else {
            stillNeedsCheck++;
            onStillHeld?.(ordinal, 'not-saved');
          }
        } else {
          if (isMarginText && !result.receipt.failures.includes('margin-text')) {
            const nextFailureJson = methodJobJson(result.receipt);
            if (nextFailureJson !== item.methodFailureJson) {
              const updated = await database.updateReviewedMethodFailure(
                jobId,
                ordinal,
                reviewOverride,
                item.methodFailureJson,
                nextFailureJson,
                PROJECT_METHOD_COPY.failedChecks,
              ).catch(() => undefined);
              if (updated?.status === 'updated' && result.draft) {
                await database.storeHeldMethodDraft(jobId, ordinal, nextFailureJson, result.draft.preview).catch(() => false);
              }
            }
          }
          stillNeedsCheck++;
          onStillHeld?.(ordinal, result.receipt.failures);
        }
      } catch {
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        stillNeedsCheck++;
        onStillHeld?.(ordinal, read ? [] : 'photo-unreadable');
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

export type SaveCapabilityLookOutcome =
  | { readonly status: 'saved'; readonly name: string; readonly version: number; readonly stepName: string }
  | { readonly status: 'already-set' }
  | {
      readonly status: 'needs-sample-check';
      readonly nextVersion: GeneralImageMethodVersion;
      readonly trials: readonly ProjectSampleTrial[];
      readonly failedCount: number;
      readonly stepName: string;
    }
  | { readonly status: 'quota' }
  | { readonly status: 'failed' };

async function saveUpdatedCapabilitiesToLook(input: {
  readonly project: LibraryProject;
  readonly savedMethod: SavedProjectMethod;
  readonly nextCapabilities: readonly GeneralImageMethodCapabilityBinding[];
  readonly changedCapabilityId: string;
  readonly stepName: string;
  readonly removeChangedFromProofs: boolean;
  readonly readSource: ProjectMethodSourceReader;
  readonly subjectEvidence?: ProjectMethodExecutionPorts['subjectEvidence'];
  readonly markSet?: BrandMarkSet | null;
  readonly openCapabilitySandbox?: CapabilitySandboxFactory;
  readonly jobsDatabase?: Pick<AutomationJobsDatabase, 'list' | 'listItems'>;
  readonly now?: number;
  readonly signal?: AbortSignal;
}): Promise<SaveCapabilityLookOutcome> {
  const {
    project,
    savedMethod,
    nextCapabilities,
    changedCapabilityId,
    stepName,
    removeChangedFromProofs,
    readSource,
    subjectEvidence,
    markSet,
    openCapabilitySandbox,
    jobsDatabase,
    now,
    signal,
  } = input;
  const latest = savedMethod.versions.at(-1);
  if (!latest || latest.version.definition.schema !== 'general-image-method-v6') return { status: 'failed' };

  const { capabilities: _prevCapabilities, ...restArtifact } = latest.version.definition.artifact;
  const nextDefinition = {
    ...latest.version.definition,
    artifact: {
      ...restArtifact,
      ...(nextCapabilities.length > 0 ? { capabilities: [...nextCapabilities] } : {}),
    },
  };
  const updatedVersion: GeneralImageMethodVersion = {
    ...latest.version,
    definition: nextDefinition,
    contentDigest: await digestGeneralImageMethodDefinition(nextDefinition),
  };
  const next = await successorProjectMethod(
    latest.version,
    savedMethod.versions.map(v => v.version),
    updatedVersion,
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
    undefined,
    openCapabilitySandbox,
  );
  if (signal?.aborted) return { status: 'failed' };
  const failedCount = trials.filter(t => t.trial?.result.status !== 'checks-passed').length;
  if (trials.length !== sampleIds.length || failedCount > 0) {
    return {
      status: 'needs-sample-check',
      nextVersion: next,
      trials,
      failedCount: Math.max(1, failedCount + (sampleIds.length - trials.length)),
      stepName,
    };
  }
  for (const trial of trials) {
    const accepted = await acceptProjectSample(trial);
    if (!accepted) return { status: 'failed' };
  }
  const proved = await proveProjectMethod(next, latest.proof.parameters, trials);
  if (!proved) return { status: 'failed' };

  const retainedIds = new Set(nextCapabilities.map(cap => cap.capabilityId));
  const pickRetained = <T,>(source: Readonly<Record<string, T>> | undefined): Readonly<Record<string, T>> | undefined => {
    if (!source || retainedIds.size === 0) return undefined;
    const out: Record<string, T> = {};
    let count = 0;
    for (const [id, value] of Object.entries(source)) {
      if (retainedIds.has(id)) {
        out[id] = value;
        count += 1;
      }
    }
    return count > 0 ? out : undefined;
  };
  const capabilityProofs = pickRetained<SavedCapability>(latest.capabilityProofs);
  const capabilityVerificationBundles = pickRetained<StoredCapabilityVerificationBundle>(latest.capabilityVerificationBundles);
  const savedAt = now ?? Date.now();
  const nextUpdatedAt: Record<string, number> = {};
  for (const [id, ts] of Object.entries(latest.capabilityUpdatedAt ?? {})) {
    if (retainedIds.has(id)) nextUpdatedAt[id] = ts;
  }
  if (!removeChangedFromProofs && retainedIds.has(changedCapabilityId)) {
    nextUpdatedAt[changedCapabilityId] = savedAt;
  }

  const saveOutcome = await saveProvenProjectMethod(project.id, proved.context, proved.proof, {
    ...(savedMethod.sourceProjectName ? { sourceProjectName: savedMethod.sourceProjectName } : {}),
    ...(latest.markLearningDocumentIds?.length ? { markLearningDocumentIds: latest.markLearningDocumentIds } : {}),
    ...(latest.provedWithLearnedMarks ? { provedWithLearnedMarks: true as const } : {}),
    ...(capabilityProofs ? { capabilityProofs } : {}),
    ...(capabilityVerificationBundles ? { capabilityVerificationBundles } : {}),
    savedAt,
    ...(Object.keys(nextUpdatedAt).length > 0 ? { capabilityUpdatedAt: nextUpdatedAt } : {}),
    ...(jobsDatabase ? { jobsDatabase } : {}),
  });
  if (saveOutcome === 'quota') return { status: 'quota' };
  if (saveOutcome !== 'saved') return { status: 'failed' };
  return { status: 'saved', name: next.definition.name, version: next.version, stepName };
}

/**
 * Turns a bound capability step On or Off for this look on-device, proving `Version N+1` on the
 * look's saved samples. If any sample fails without the step (e.g. disabling a `subject-mask`),
 * returns `'needs-sample-check'` instead of saving an unproven look.
 */
export async function saveToggledCapabilityToLook(input: {
  readonly project: LibraryProject;
  readonly savedMethod: SavedProjectMethod;
  readonly capabilityId: string;
  readonly enabled: boolean;
  readonly readSource: ProjectMethodSourceReader;
  readonly subjectEvidence?: ProjectMethodExecutionPorts['subjectEvidence'];
  readonly markSet?: BrandMarkSet | null;
  readonly openCapabilitySandbox?: CapabilitySandboxFactory;
  readonly jobsDatabase?: Pick<AutomationJobsDatabase, 'list' | 'listItems'>;
  readonly now?: number;
  readonly signal?: AbortSignal;
}): Promise<SaveCapabilityLookOutcome> {
  const { savedMethod, capabilityId, enabled } = input;
  const latest = savedMethod.versions.at(-1);
  if (!latest || latest.version.definition.schema !== 'general-image-method-v6') return { status: 'failed' };
  const existing = latest.version.definition.artifact.capabilities ?? [];
  const target = existing.find(cap => cap.capabilityId === capabilityId);
  if (!target) return { status: 'failed' };
  if (isMethodCapabilityBindingEnabled(target) === enabled) return { status: 'already-set' };
  const toggled = await setMethodCapabilityBindingEnabled(target, enabled);
  const nextCapabilities = existing.map(cap => (cap.capabilityId === capabilityId ? toggled : cap));
  return saveUpdatedCapabilitiesToLook({
    ...input,
    nextCapabilities,
    changedCapabilityId: capabilityId,
    stepName: target.name,
    removeChangedFromProofs: false,
  });
}

/**
 * Permanently detaches a bound capability step from this look in `Version N+1`, freeing its slot.
 * Preserves proofs for any remaining step and refuses to save unproven samples.
 */
export async function removeCapabilityFromLook(input: {
  readonly project: LibraryProject;
  readonly savedMethod: SavedProjectMethod;
  readonly capabilityId: string;
  readonly readSource: ProjectMethodSourceReader;
  readonly subjectEvidence?: ProjectMethodExecutionPorts['subjectEvidence'];
  readonly markSet?: BrandMarkSet | null;
  readonly openCapabilitySandbox?: CapabilitySandboxFactory;
  readonly jobsDatabase?: Pick<AutomationJobsDatabase, 'list' | 'listItems'>;
  readonly now?: number;
  readonly signal?: AbortSignal;
}): Promise<SaveCapabilityLookOutcome> {
  const { savedMethod, capabilityId } = input;
  const latest = savedMethod.versions.at(-1);
  if (!latest || latest.version.definition.schema !== 'general-image-method-v6') return { status: 'failed' };
  const existing = latest.version.definition.artifact.capabilities ?? [];
  const target = existing.find(cap => cap.capabilityId === capabilityId);
  if (!target) return { status: 'already-set' };
  const nextCapabilities = existing.filter(cap => cap.capabilityId !== capabilityId);
  return saveUpdatedCapabilitiesToLook({
    ...input,
    nextCapabilities,
    changedCapabilityId: capabilityId,
    stepName: target.name,
    removeChangedFromProofs: true,
  });
}
