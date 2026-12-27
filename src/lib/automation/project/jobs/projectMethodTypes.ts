import type { ProjectMethodNativePixels } from './projectMethodNativePixels';
import type { AutomationJobRecord } from './types';
import { readExactDataRecord, readDenseDataArray } from '@/lib/automation/core/exactData';
import type { MethodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import type {
  LocalMethodAppliedCapability,
  LocalMethodCandidate,
  LocalMethodCapabilityVerdictRecord,
  LocalMethodFailedCapability,
  LocalMethodReceipt,
} from '@/lib/automation/generalImage/methodLocalRunner';
export type {
  LocalMethodAppliedCapability,
  LocalMethodCapabilityVerdictRecord,
  LocalMethodFailedCapability,
};
import type { GeneralImageMethodApprovedMarginText } from '@/lib/automation/generalImage/methodRecipeTypes';
import { MAX_REPLACEMENT_EPOCHS, type ProjectPhotoConflictOrigin } from '@/lib/library/projectPhotoHead';
import type { Size } from '@/lib/marketplace/types';

export const PROJECT_METHOD_JOB_KIND = 'project-method-v1' as const;
export const projectMethodPublicationId = (operationId: string): string => `publication-attempt:${operationId}`;

export function projectMethodRunIsLive(job: Pick<AutomationJobRecord, 'status' | 'lease'>): boolean {
  return job.status === 'running' || job.status === 'queued' || !!job.lease;
}

/** What the run in this tab is doing right now; see `publishProjectMethodInFlight`. */
export interface ProjectMethodInFlight {
  /** The first photo not yet committed, as soon as the commit lands (the stored record can lag behind it). */
  readonly nextOrdinal: number;
  /** Photos being made right now, ascending. A photo stays here until it commits, in order. */
  readonly ordinals: readonly number[];
}

/**
 * Photos the run in this tab is making right now, by job id. The parallel path starts several photos at once and
 * commits them in order, and its ledger never records a photo as started, so this lives in memory beside the run:
 * nothing is persisted, and a tab that dies takes its entries with it. Absent means this tab is not running the job
 * (another tab is, or it has ended); readers then fall back to the stored progress.
 */
const inFlightByJob = new Map<string, ProjectMethodInFlight>();
const inFlightListeners = new Set<() => void>();

/** `null` removes the job's entry; the run publishes on every change and removes it however it ends. */
export function publishProjectMethodInFlight(jobId: string, progress: { nextOrdinal: number; ordinals: Iterable<number> } | null): void {
  if (progress === null) { if (!inFlightByJob.delete(jobId)) return; }
  else inFlightByJob.set(jobId, { nextOrdinal: progress.nextOrdinal, ordinals: [...progress.ordinals].sort((left, right) => left - right) });
  for (const listener of inFlightListeners) listener();
}

export function projectMethodInFlight(jobId: string): ProjectMethodInFlight | undefined {
  return inFlightByJob.get(jobId);
}

export function subscribeProjectMethodInFlight(listener: () => void): () => void {
  inFlightListeners.add(listener);
  return () => { inFlightListeners.delete(listener); };
}

export const PROJECT_METHOD_APPLY_CHUNK_SIZE = 256;
// Interactive Apply can cover the Library's full project capacity. Only witnesses and heads live in the plan.
export const MAX_PROJECT_METHOD_RUN_TARGETS = 5_000;

/** A resumed window ends at the same ordinal as an uninterrupted one. */
export function projectMethodChunkEnd(ordinal: number, total: number): number {
  return Math.min(total, (Math.floor(ordinal / PROJECT_METHOD_APPLY_CHUNK_SIZE) + 1) * PROJECT_METHOD_APPLY_CHUNK_SIZE);
}

const POINT_CUTOUT_FAILURES = new Set([
  'more-than-one-product', 'not-separated', 'low-contrast', 'matte-confidence-unavailable', 'matte-confidence-too-low',
  'edge-disagreement', 'model-unsure', 'split-subject', 'contradicts-classical-mask',
  'implausible-subject-size', 'admitted-matte-required', 'subject-evidence-unavailable', 'subject-prompt-not-found',
]);
const POINT_CUTOUT_DETAILS = new Set(['local-object-model-unavailable']);
/**
 * The person-or-pet flag can be wrong on a product. The person's click on the product overrides it, as Ask's
 * "Choose the Product" does; the click cut still refuses a face it finds itself. Offering the click stays limited to
 * plain backdrops (see `canRetryNeedCheckCutout`).
 */
const PERSON_FLAG = 'person-or-animal';

/** A point can disambiguate a product outline. Other holds require their own review action. */
export function isMethodPointCutoutFailure(failures: readonly string[]): boolean {
  if (failures.length !== 1) return false;
  const [reason, ...details] = failures[0]!.split('; ');
  return (POINT_CUTOUT_FAILURES.has(reason!) || reason === PERSON_FLAG)
    && details.every(token => POINT_CUTOUT_FAILURES.has(token) || POINT_CUTOUT_DETAILS.has(token) || token === PERSON_FLAG);
}

/** Whether a held failure carries the person-or-pet flag, which a point may override only on a plain backdrop. */
export function isMethodPersonFlagFailure(failures: readonly string[]): boolean {
  return failures.some(failure => failure.split('; ').includes(PERSON_FLAG));
}

export function methodProductPointDigest(receipt: string | undefined): string | null {
  if (!receipt) return null;
  try {
    const { failures, pixelDigest, failedCapability, capabilityVerdicts } = JSON.parse(receipt) as {
      failures: unknown; pixelDigest: unknown; failedCapability?: LocalMethodFailedCapability;
      capabilityVerdicts?: readonly LocalMethodCapabilityVerdictRecord[];
    };
    return !failedCapability && !capabilityVerdicts?.some(verdict => !verdict.pass)
      && Array.isArray(failures) && typeof failures[0] === 'string' && isMethodPointCutoutFailure(failures)
      && typeof pixelDigest === 'string' && /^[0-9a-f]{64}$/.test(pixelDigest) ? pixelDigest : null;
  } catch { return null; }
}

/** Holds about where the product ends, beyond those a click may answer; a person who draws the outline answers them. */
const SHOWN_OUTLINE_FAILURES = new Set([PERSON_FLAG, 'local-object-model-unavailable', 'no-subject', 'empty-subject', 'detached-ink-islands',
  'incomplete-pair', 'cropped-at-source-frame', 'background-residual', 'mask-sanity-failed', 'words-and-pictures']);

/** Whether every reason of a hold is about the outline. Marks, print, size and color are other questions. */
export function isMethodOutlineFailure(failures: readonly string[]): boolean {
  return failures.length > 0 && failures.every(failure => failure.split('; ').every(token => {
    const reason = token.replace(/^supplied-matte: /, '').split(':')[0]!;
    return POINT_CUTOUT_FAILURES.has(reason) || SHOWN_OUTLINE_FAILURES.has(reason) || reason.startsWith('mask covers');
  }));
}

/** The pixels a hold was about, when a person's own outline may answer it. */
export function methodShownOutlineDigest(receipt: string | undefined): string | null {
  if (!receipt) return null;
  try {
    const { failures, pixelDigest, failedCapability, capabilityVerdicts } = JSON.parse(receipt) as {
      failures: unknown; pixelDigest: unknown; failedCapability?: LocalMethodFailedCapability;
      capabilityVerdicts?: readonly LocalMethodCapabilityVerdictRecord[];
    };
    return !failedCapability && !capabilityVerdicts?.some(verdict => !verdict.pass)
      && Array.isArray(failures) && failures.every(failure => typeof failure === 'string') && isMethodOutlineFailure(failures)
      && typeof pixelDigest === 'string' && /^[0-9a-f]{64}$/.test(pixelDigest) ? pixelDigest : null;
  } catch { return null; }
}

/** Bounded scoped review-resolution modes allowed when promoting a held Need a check row into Ready to keep. */
export type ProjectMethodReviewOverride =
  | 'keep-size'
  | 'smaller-result'
  | Readonly<{ readonly kind: 'margin-text-leave-out'; readonly marginText: GeneralImageMethodApprovedMarginText }>;

export function isMarginTextReviewOverride(
  override: ProjectMethodReviewOverride | undefined,
): override is Readonly<{ readonly kind: 'margin-text-leave-out'; readonly marginText: GeneralImageMethodApprovedMarginText }> {
  return typeof override === 'object' && override !== null && override.kind === 'margin-text-leave-out';
}

export function projectMethodResultSize(derived: LocalMethodReceipt['derived'] | undefined): Size | undefined {
  const canvas = derived?.transform?.canvas;
  return canvas && Number.isSafeInteger(canvas.width) && canvas.width > 0
    && Number.isSafeInteger(canvas.height) && canvas.height > 0 ? { width: canvas.width, height: canvas.height } : undefined;
}

export function methodReviewFailureDigest(
  receipt: string | undefined,
  expectedToken: 'margin-text' | 'source-enlargement-required',
): string | null {
  if (!receipt) return null;
  try {
    const { failures, pixelDigest } = JSON.parse(receipt) as { failures: unknown; pixelDigest: unknown };
    return Array.isArray(failures) && failures.length === 1 && failures[0] === expectedToken
      && typeof pixelDigest === 'string' && /^[0-9a-f]{64}$/.test(pixelDigest) ? pixelDigest : null;
  } catch { return null; }
}
/** Thrown only when nothing was published and this Keep's own History command was compensated. */
export type ProjectMethodRekeepEditorRefusal = 'rekeep-fresh' | 'redone-undo-first';

export class ProjectMethodNotPublishedError extends Error {
  override readonly name = 'ProjectMethodNotPublishedError';
  /** True when a publication receipt was written and the Library transaction then committed no change. */
  constructor(message: string, readonly markerWritten = false, readonly editorBusy = false, readonly storageFull = false,
    readonly staleSource = false, readonly rekeepRefusal?: ProjectMethodRekeepEditorRefusal,
    readonly quotaRefusal?: import('@/lib/platform/storageFullCopy').StorageFullError) { super(message); }
}

export class ProjectMethodEditorConflictError extends ProjectMethodNotPublishedError {
  constructor(readonly origin: ProjectPhotoConflictOrigin) {
    super('The editor is open on a different project photo head.');
  }
}

export interface ProjectMethodTarget {
  readonly documentRefId: string;
  readonly headTileDocumentId: string | null;
  readonly revisionAtAdd: number | null;
  readonly versionCount: number;
  readonly sourceJson: string;
}
export interface ProjectMethodScope {
  readonly versionJson: string;
  readonly proofJson: string;
  readonly projectCreatedAt: number;
  readonly targets: readonly ProjectMethodTarget[];
  readonly browserOnly?: true;
  readonly offlineOnly?: true;
  /** Interactive Apply may defer full-frame raster checks until the person chooses Keep. */
  readonly reviewDrafts?: true;
  /** Exact document-ref IDs the proof learned corner logos from when proved on a scoped subset. */
  readonly markLearningDocumentIds?: readonly string[];
  /** Present when at least one shared corner logo was learned while proving this look. */
  readonly provedWithLearnedMarks?: true;
}
export interface ProjectMethodSourceHead {
  readonly headTileDocumentId: string | null;
  readonly revisionAtAdd: number | null;
  readonly versionCount: number;
}
export interface ProjectMethodResultReceipt {
  readonly candidateId: string;
  readonly payloadDigest: string;
  readonly storageBytes: number;
  readonly executionJson: string;
  /** Photo head this staged result was computed from; readiness is derived against the live photo head on every read. */
  readonly sourceHead?: ProjectMethodSourceHead;
}
export interface ProjectMethodPublicationReceipt {
  readonly operationId: string;
  readonly commandId: string;
  readonly versionId: string;
  readonly headTileDocumentId: string;
  readonly priorHeadTileDocumentId: string;
  readonly documentRevision: number;
  readonly replacementEpoch?: number;
  /** Digest of the full candidate that passed the Keep-time raster checks. */
  readonly rasterPayloadDigest?: string;
}
export interface ProjectMethodKeepJournal {
  readonly operationId: string;
  readonly state: 'intent' | 'kept' | 'undo-intent' | 'undone' | 'uncertain';
  readonly publication?: ProjectMethodPublicationReceipt;
  /** Null identifies a first Keep. Absence leaves older interrupted attempts fenced. */
  readonly retryFrom?: ProjectMethodPublicationReceipt | null;
  /** Persists the checked full payload across an interrupted Keep intent. */
  readonly rasterPayloadDigest?: string;
}

export interface ProjectMethodLibrarySettlement {
  readonly jobId: string;
  readonly ordinal: number;
  readonly projectCreatedAt: number;
  readonly documentRefId: string;
  readonly journal: ProjectMethodKeepJournal & { readonly state: 'kept' | 'undone' };
}
/** Durable run-level mark-learning outcome stored on a project-method job before any photo runs. */
export type ProjectMethodMarkLearningOutcome =
  | {
      readonly status: 'ok';
      readonly photoSetDigest: string;
      readonly markSetDigest: string;
    }
  | {
      readonly status: 'failed';
      readonly photoSetDigest: string;
      readonly error: string;
    };
/** Pixels reside only in this detached store, never the plan or item ledger. */
export interface ProjectMethodCandidateRecord {
  readonly id: string;
  readonly jobId: string;
  readonly ordinal: number;
  readonly candidate: LocalMethodCandidate;
  readonly nativePixels: ProjectMethodNativePixels | null;
  readonly receipt: LocalMethodReceipt;
  readonly payloadDigest: string;
  /** Exact photo head this candidate was computed from; readiness is derived from this head on every read. */
  readonly sourceHead?: ProjectMethodSourceHead;
  /** Present only when promoted from Need a check via a bounded review group action. */
  readonly reviewOverride?: ProjectMethodReviewOverride;
}
export type MaterializedProjectMethodCandidate = ProjectMethodCandidateRecord & {
  readonly nativePixels: ProjectMethodNativePixels;
};

/**
 * The picture a Look made for a photo it then held for a check, so a person can see what went wrong. It is never a
 * result: its photo's row stays `skipped` with `needsCheck` and no `methodResult`, so it is not Ready, no Keep or export
 * can take it, and no count or stored-bytes figure of a run includes it. Its own bytes are bounded beside them
 * (`MAX_HELD_DRAFT_BYTES`), and the oldest pictures go first when room is short.
 */
export interface ProjectMethodHeldDraft {
  /** `held:<jobId>:<ordinal>`, in the candidate store; a result's key starts with `method:`. */
  readonly id: string;
  readonly jobId: string;
  readonly ordinal: number;
  readonly state: 'held';
  /** SHA-256 of the photo's `methodFailureJson` when this was stored; a photo held for something else has no picture. */
  readonly failureDigest: string;
  /** The picture as drawn, or reduced to a review draft's size (`HELD_PICTURE_EDGE`). */
  readonly picture: { readonly width: number; readonly height: number; readonly rgba: Uint8Array };
}

const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(v);
const hash = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const integer = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const jsonText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;

/** Only structural, bounded metadata parsing belongs in the boot-reachable Jobs decoder. */
export const MAX_PROJECT_METHOD_TARGETS = 256;

export function decodeProjectMethodScope(value: unknown): ProjectMethodScope | null {
  const v = readExactDataRecord(value, {
    required: ['versionJson', 'proofJson', 'projectCreatedAt', 'targets'],
    optional: ['browserOnly', 'offlineOnly', 'reviewDrafts', 'markLearningDocumentIds', 'provedWithLearnedMarks'],
  });
  const targets = v && readDenseDataArray(v.targets, v.reviewDrafts === true ? MAX_PROJECT_METHOD_RUN_TARGETS : MAX_PROJECT_METHOD_TARGETS);
  if (!v || !jsonText(v.versionJson, 200_000) || !jsonText(v.proofJson, 65536) || !integer(v.projectCreatedAt) || !targets?.length
    || (v.browserOnly !== undefined && v.browserOnly !== true)
    || (v.offlineOnly !== undefined && (v.offlineOnly !== true || v.browserOnly !== true))
    || (v.reviewDrafts !== undefined && v.reviewDrafts !== true)
    || (v.provedWithLearnedMarks !== undefined && v.provedWithLearnedMarks !== true)) return null;
  let markLearningDocumentIds: string[] | undefined;
  if (v.markLearningDocumentIds !== undefined) {
    const rawIds = readDenseDataArray(v.markLearningDocumentIds, MAX_PROJECT_METHOD_TARGETS);
    if (!rawIds?.length || rawIds.some(entry => !id(entry))) return null;
    const uniqueIds = rawIds as string[];
    if (new Set(uniqueIds).size !== uniqueIds.length) return null;
    markLearningDocumentIds = uniqueIds;
  }
  // Canonical form ensures the parsed object checked by metadata safety guards matches the exact stored bytes
  // (refusing duplicate keys, odd whitespace, or non-canonical encodings).
  try {
    if (JSON.stringify(JSON.parse(v.versionJson)) !== v.versionJson) return null;
  } catch {
    return null;
  }
  const parsed: ProjectMethodTarget[] = [];
  for (const target of targets) {
    const t = readExactDataRecord(target, { required: ['documentRefId', 'headTileDocumentId', 'revisionAtAdd', 'versionCount', 'sourceJson'] });
    let source: unknown;
    try { source = t && typeof t.sourceJson === 'string' && t.sourceJson.length <= 4096 ? JSON.parse(t.sourceJson) : null; } catch { return null; }
    const s = t && readExactDataRecord(source, { required: ['id', 'sourceIdentity', 'revision', 'originalByteDigest', 'pixelDigest', 'width', 'height', 'decoder', 'orientation', 'profile', 'originalProfile'] });
    if (!t || !id(t.documentRefId) || !(t.headTileDocumentId === null || id(t.headTileDocumentId)) || !(t.revisionAtAdd === null || integer(t.revisionAtAdd)) || !integer(t.versionCount)
      || !s || !id(s.id) || !id(s.sourceIdentity) || !jsonText(s.revision, 256) || !hash(s.originalByteDigest) || !hash(s.pixelDigest)
      || !integer(s.width) || !integer(s.height) || s.width < 1 || s.height < 1 || s.width * s.height > 268435456
      || !jsonText(s.decoder, 256) || !integer(s.orientation) || s.orientation < 1 || s.orientation > 8 || s.profile !== 'srgb'
      || !(s.originalProfile === null || jsonText(s.originalProfile, 256))) return null;
    parsed.push(t as unknown as ProjectMethodTarget);
  }
  if (new Set(parsed.map(t => t.documentRefId)).size !== parsed.length) return null;
  return { versionJson: v.versionJson, proofJson: v.proofJson, projectCreatedAt: v.projectCreatedAt, targets: parsed,
    ...(v.browserOnly ? { browserOnly: true } : {}), ...(v.offlineOnly ? { offlineOnly: true } : {}),
    ...(v.reviewDrafts ? { reviewDrafts: true } : {}),
    ...(markLearningDocumentIds ? { markLearningDocumentIds } : {}),
    ...(v.provedWithLearnedMarks ? { provedWithLearnedMarks: true } : {}) };
}
export function decodeProjectMethodSourceHead(value: unknown): ProjectMethodSourceHead | null {
  const h = readExactDataRecord(value, { required: ['headTileDocumentId', 'revisionAtAdd', 'versionCount'] });
  return h
    && (h.headTileDocumentId === null || id(h.headTileDocumentId))
    && (h.revisionAtAdd === null || integer(h.revisionAtAdd))
    && integer(h.versionCount)
    ? { headTileDocumentId: h.headTileDocumentId, revisionAtAdd: h.revisionAtAdd, versionCount: h.versionCount }
    : null;
}
export function decodeProjectMethodResult(value: unknown): ProjectMethodResultReceipt | null {
  const v = readExactDataRecord(value, { required: ['candidateId', 'payloadDigest', 'storageBytes', 'executionJson'], optional: ['sourceHead'] });
  if (!v || !id(v.candidateId) || !hash(v.payloadDigest) || !integer(v.storageBytes) || v.storageBytes > 1024 * 1024 * 1024 || !jsonText(v.executionJson, 32768)) {
    return null;
  }
  const sourceHead = v.sourceHead === undefined ? undefined : decodeProjectMethodSourceHead(v.sourceHead);
  if (v.sourceHead !== undefined && !sourceHead) return null;
  return {
    candidateId: v.candidateId,
    payloadDigest: v.payloadDigest,
    storageBytes: v.storageBytes,
    executionJson: v.executionJson,
    ...(sourceHead ? { sourceHead } : {}),
  };
}
function decodeProjectMethodPublication(value: unknown): ProjectMethodPublicationReceipt | null {
  const p = readExactDataRecord(value, {
    required: ['operationId', 'commandId', 'versionId', 'headTileDocumentId', 'priorHeadTileDocumentId', 'documentRevision'],
    optional: ['replacementEpoch', 'rasterPayloadDigest'],
  });
  return p && id(p.operationId) && id(p.commandId) && id(p.versionId) && id(p.headTileDocumentId)
    && id(p.priorHeadTileDocumentId) && integer(p.documentRevision)
    && (p.rasterPayloadDigest === undefined || hash(p.rasterPayloadDigest))
    && (p.replacementEpoch === undefined || (integer(p.replacementEpoch) && p.replacementEpoch <= MAX_REPLACEMENT_EPOCHS))
    ? p as unknown as ProjectMethodPublicationReceipt : null;
}

export function decodeProjectMethodKeep(value: unknown): ProjectMethodKeepJournal | null {
  const v = readExactDataRecord(value, { required: ['operationId', 'state'], optional: ['publication', 'retryFrom', 'rasterPayloadDigest'] });
  if (!v || !id(v.operationId) || !['intent', 'kept', 'undo-intent', 'undone', 'uncertain'].includes(String(v.state))) return null;
  if (v.rasterPayloadDigest !== undefined && (!hash(v.rasterPayloadDigest) || v.publication
    || (v.state !== 'intent' && v.state !== 'uncertain'))) return null;
  if (v.publication !== undefined && decodeProjectMethodPublication(v.publication)?.operationId !== v.operationId) return null;
  if (['kept', 'undo-intent', 'undone'].includes(String(v.state)) && !v.publication) return null;
  if (v.state === 'intent' && v.publication !== undefined) return null;
  if (v.retryFrom !== undefined) {
    if (v.publication || v.state !== 'intent' && v.state !== 'uncertain') return null;
    if (v.retryFrom !== null) {
      const previous = decodeProjectMethodPublication(v.retryFrom);
      if (!previous || previous.operationId === v.operationId) return null;
    }
  }
  return v as unknown as ProjectMethodKeepJournal;
}

export function decodeProjectMethodMarkLearningOutcome(value: unknown): ProjectMethodMarkLearningOutcome | null {
  const ok = readExactDataRecord(value, { required: ['status', 'photoSetDigest', 'markSetDigest'] });
  if (ok && ok.status === 'ok' && hash(ok.photoSetDigest) && hash(ok.markSetDigest)) {
    return { status: 'ok', photoSetDigest: ok.photoSetDigest, markSetDigest: ok.markSetDigest };
  }
  const failed = readExactDataRecord(value, { required: ['status', 'photoSetDigest', 'error'] });
  if (failed && failed.status === 'failed' && hash(failed.photoSetDigest) && jsonText(failed.error, 320)) {
    return { status: 'failed', photoSetDigest: failed.photoSetDigest, error: failed.error };
  }
  return null;
}

export function projectMethodSource(target: ProjectMethodTarget): MethodSampleWitness { return JSON.parse(target.sourceJson) as MethodSampleWitness; }
