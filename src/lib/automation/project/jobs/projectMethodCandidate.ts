import { prepareProjectMethodNativePixels, type ProjectMethodNativePixels } from './projectMethodNativePixels';
import {
  largestKeepableProjectMethodSize,
  unkeepableSizeMessage,
  type ProjectMethodKeepSizeResult,
} from './projectMethodResultResources';
import {
  decodeProjectMethodSourceHead,
  isMarginTextReviewOverride,
  projectMethodSource,
  type ProjectMethodReviewOverride,
  type ProjectMethodSourceHead,
} from './projectMethodTypes';
import { sha256Bytes, sha256Text } from '@/lib/automation/core/digest';
import { approvedMarginMarkSetDigest } from '@/lib/automation/generalImage/methodBrandMarks';
import { digestGeneralImageMethodDefinition, parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import { KEEP_SIZE_MIN_FILL } from '@/lib/automation/generalImage/methodRecipeTypes';
import { smallerLocalMethodCanvas } from '@/lib/automation/generalImage/methodLocalFraming';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import {
  finishLocalMethodReview, isLocalMethodRasterCheck, LOCAL_METHOD_DEFERRED_CHECK, LOCAL_METHOD_REVIEW_EDGE,
  localMethodPlanPayload, localMethodReviewSize, type LocalMethodResult, type LocalMethodReviewDraft,
} from '@/lib/automation/generalImage/methodLocalRunner';
import { outlineWasSeen, STUDIO_GLASS_SUBJECT_ROUTE } from '@/lib/automation/generalImage/methodLocalSubject';
import { projectMethodTargetHead, readProjectMethodPlan, methodJobJson, sameProjectMethodSourceHead } from './projectMethodPlan';
import type { AutomationJobPlan } from './types';
import type { MaterializedProjectMethodCandidate, ProjectMethodCandidateRecord } from './projectMethodTypes';
import type { Size } from '@/lib/marketplace/types';

/** Derives the exact bounded recipe definition for an in-review group action without mutating the saved look. */
export function deriveReviewedMethodDefinition(
  definition: GeneralImageMethodDefinition,
  override: ProjectMethodReviewOverride,
  sourceSize?: Size,
): GeneralImageMethodDefinition | null {
  if (definition.schema !== 'general-image-method-v6') return null;
  const { artifact } = definition;
  if (isMarginTextReviewOverride(override)) {
    return parseStoredGeneralImageMethodDefinition({ ...definition, artifact: { ...artifact, marginText: override.marginText } });
  }
  if (override === 'keep-size') {
    return parseStoredGeneralImageMethodDefinition({ ...definition, artifact: {
      ...artifact,
      maxEnlargement: 1,
      whenTooSmall: 'keep-size',
      keepSizeMinFill: artifact.keepSizeMinFill ?? KEEP_SIZE_MIN_FILL,
    } });
  }
  if (override === 'smaller-result' && sourceSize) {
    const size = smallerLocalMethodCanvas(artifact.targetProfile, sourceSize);
    if (size) return parseStoredGeneralImageMethodDefinition({ ...definition, artifact: {
      ...artifact,
      targetProfile: { ...artifact.targetProfile, ...size },
    } });
  }
  return null;
}

export function methodCandidateByteLength(record: ProjectMethodCandidateRecord): number {
  const c = record.candidate;
  return c.source.rgba.byteLength + c.mask.byteLength + (c.shadowAlpha?.byteLength ?? 0) + (c.logo?.rgba.byteLength ?? 0)
    + c.preview.rgba.byteLength + (c.deferredRaster?.cleanedRgba?.byteLength ?? 0)
    + (record.nativePixels ? record.nativePixels.foreground.byteLength + record.nativePixels.alpha.byteLength : 0);
}
/** Plane digests already computed for these exact bytes, so the payload digest does not hash them again. A missing source digest is hashed. */
interface MethodCandidateVerifiedDigests {
  readonly source?: string;
  readonly preview: string;
  readonly mask: string;
  readonly logo: string | null;
}
export async function methodCandidatePayloadDigest(
  candidate: ProjectMethodCandidateRecord['candidate'],
  receipt: ProjectMethodCandidateRecord['receipt'],
  nativePixels: ProjectMethodNativePixels | null,
  reviewOverride?: ProjectMethodReviewOverride,
  sourceHead?: ProjectMethodSourceHead,
  verified?: MethodCandidateVerifiedDigests,
): Promise<string> {
  const { rgba: _rgba, evidence: _evidence, toneEvidence: _tone, markEvidence: _mark, ...source } = candidate.source;
  const deferred = candidate.deferredRaster;
  const { cleanedRgba, ...raster } = deferred ?? {};
  // The logo box can also be the framing clearance. Give the canonical payload its own copy.
  const logoBox = candidate.logo ? { ...candidate.logo.box } : undefined;
  return sha256Text(methodJobJson({ receiptJson: methodJobJson(receipt), source, width: candidate.width, height: candidate.height, transform: candidate.transform,
    background: candidate.background, effects: candidate.effects, shadow: candidate.shadow,
    ...(candidate.shadowOnOutput ? { shadowOnOutput: true } : {}),
    ...(sourceHead ? { sourceHead } : {}),
    ...(reviewOverride ? { reviewOverride } : {}),
    ...(candidate.logo ? { logo: { width: candidate.logo.width, height: candidate.logo.height, box: logoBox, rgbaDigest: verified?.logo ?? await sha256Bytes(candidate.logo.rgba) } } : {}),
    ...(deferred ? { deferredRaster: { ...raster, cleanedDigest: cleanedRgba ? await sha256Bytes(cleanedRgba) : null } } : {}),
    foregroundDigest: nativePixels ? await sha256Bytes(nativePixels.foreground) : null,
    nativeAlphaDigest: nativePixels ? await sha256Bytes(new Uint8Array(nativePixels.alpha.buffer, nativePixels.alpha.byteOffset, nativePixels.alpha.byteLength)) : null,
    sourceDigest: verified?.source ?? await sha256Bytes(candidate.source.rgba), maskDigest: verified?.mask ?? await sha256Bytes(candidate.mask),
    shadowDigest: candidate.shadowAlpha ? await sha256Bytes(candidate.shadowAlpha) : null,
    preview: { width: candidate.preview.width, height: candidate.preview.height, digest: verified?.preview ?? await sha256Bytes(candidate.preview.rgba) } }));
}
export type ParsedProjectMethodPlan = Awaited<ReturnType<typeof readProjectMethodPlan>>;

export interface ValidateMethodCandidateOptions {
  /** The caller's already-parsed `readProjectMethodPlan(plan)` for the same `plan` argument. */
  readonly parsedPlan?: ParsedProjectMethodPlan;
  /** Host device RAM in bytes (`readHostDeviceMemoryBytes()`), or null on web / 8 GB. */
  readonly deviceMemoryBytes?: number | null;
}

/** Small headroom so real document metadata at Keep never exceeds a draft validated here. */
const CANDIDATE_KEEP_HEADROOM_BYTES = 16 * 1024;

export interface ProjectMethodCandidateKeepAssessment extends ProjectMethodKeepSizeResult {
  readonly fits: boolean;
  /** Plain-words refusal naming the largest size that fits this device, or null when the draft can be kept. */
  readonly message: string | null;
}

/**
 * Asks the device (`estimateProjectSnapshotBytes`) whether this candidate's kept editable document fits on this
 * device. When it does not, `size` is the largest same-shape output size that works and `message` names it.
 */
export function assessProjectMethodCandidateKeepSize(
  candidate: Pick<ProjectMethodCandidateRecord['candidate'], 'width' | 'height' | 'shadow' | 'logo' | 'effects'> & {
    readonly source: Pick<ProjectMethodCandidateRecord['candidate']['source'], 'width' | 'height'>;
  },
  options: { readonly deviceMemoryBytes?: number | null; readonly headroomBytes?: number } = {},
): ProjectMethodCandidateKeepAssessment {
  const result = largestKeepableProjectMethodSize(
    { width: candidate.width, height: candidate.height },
    [{ width: candidate.source.width, height: candidate.source.height }],
    {
      shadow: candidate.shadow,
      logo: candidate.logo ? { width: candidate.logo.width, height: candidate.logo.height, box: candidate.logo.box } : null,
      effects: candidate.effects,
      ...(options.deviceMemoryBytes !== undefined ? { ramBytes: options.deviceMemoryBytes } : {}),
      ...(options.headroomBytes !== undefined ? { headroomBytes: options.headroomBytes } : {}),
    },
  );
  return {
    ...result,
    fits: !result.capped,
    message: result.capped ? unkeepableSizeMessage({ width: candidate.width, height: candidate.height }, result.size) : null,
  };
}

/** Stand-in pixels so `methodSampleWitness` defines every witness field but the pixel digest without a pass over the photo. */
const NO_PIXELS = new Uint8Array(0);

export async function validateMethodCandidate(
  plan: AutomationJobPlan,
  record: ProjectMethodCandidateRecord,
  options: ValidateMethodCandidateOptions = {},
): Promise<boolean> {
  try {
    const { scope, version, proof } = options.parsedPlan ?? await readProjectMethodPlan(plan);
    if (version.definition.schema !== 'general-image-method-v6') return false;
    const target = scope.targets[record.ordinal];
    if (!target) return false;
    const source = projectMethodSource(target);
    let artifact = version.definition.artifact;
    let expectedMethodDigest = version.contentDigest;
    if (record.reviewOverride !== undefined) {
      const derivedDef = deriveReviewedMethodDefinition(version.definition, record.reviewOverride, source);
      if (derivedDef?.schema !== 'general-image-method-v6') return false;
      if (isMarginTextReviewOverride(record.reviewOverride)) {
        const expectedLeaveOut = await approvedMarginMarkSetDigest(record.reviewOverride.marginText.marks);
        if (record.reviewOverride.marginText.leaveOut !== expectedLeaveOut) return false;
      }
      artifact = derivedDef.artifact;
      expectedMethodDigest = await digestGeneralImageMethodDefinition(derivedDef);
    }
    const c = record.candidate, r = record.receipt;
    if (record.sourceHead !== undefined) {
      const parsedHead = decodeProjectMethodSourceHead(record.sourceHead);
      if (!parsedHead || !sameProjectMethodSourceHead(parsedHead, projectMethodTargetHead(target))) return false;
    }
    const deferred = c.deferredRaster;
    const previewSize = deferred ? localMethodReviewSize(c) : c;
    const native = record.nativePixels;
    let previewDigest = null as string | null, maskDigest = null as string | null, logoDigest = null as string | null;
    let sourceDigest = null as string | null;
    // The source plane is hashed once: that digest is the witness's pixel digest and the payload's source digest.
    const witnessMatches = async () => {
      sourceDigest = await sha256Bytes(c.source.rgba);
      const witness = await methodSampleWitness(source.id, { ...c.source, rgba: NO_PIXELS });
      return methodJobJson(witness && { ...witness, pixelDigest: sourceDigest }) === methodJobJson(source);
    };
    if (deferred) {
      if (!scope.reviewDrafts || native !== null || record.reviewOverride !== undefined || Math.max(c.width, c.height) <= LOCAL_METHOD_REVIEW_EDGE
        || c.background === null || c.shadowAlpha !== null || typeof deferred.requiresSubject !== 'boolean'
        || !Number.isFinite(deferred.margin) || !Number.isSafeInteger(deferred.maxMainPieces) || deferred.maxMainPieces < 1
        || deferred.cleanedRgba !== undefined && (!(deferred.cleanedRgba instanceof Uint8Array)
          || deferred.cleanedRgba.length !== c.source.rgba.length)) return false;
    } else if (!(native?.foreground instanceof Uint8Array) || !(native.alpha instanceof Float32Array)
      || native.foreground.length !== c.source.rgba.length || native.alpha.length !== c.mask.length) return false;
    if (!(c.source.rgba instanceof Uint8Array) || !(c.mask instanceof Uint8Array) || !(c.preview.rgba instanceof Uint8Array)
      || c.source.evidence || c.source.toneEvidence || c.source.markEvidence || c.source.width * c.source.height * 4 !== c.source.rgba.length
      || c.mask.length !== c.source.width * c.source.height || c.preview.width !== previewSize.width || c.preview.height !== previewSize.height
      || c.preview.rgba.length !== c.preview.width * c.preview.height * 4 || c.shadowAlpha !== null && (!(c.shadowAlpha instanceof Uint8Array) || c.shadowAlpha.length !== (c.shadow === 'add' || c.shadowOnOutput ? c.width * c.height : c.mask.length))
      || Boolean(c.logo) !== Boolean(r.logoDigest)
      || (c.logo && (!Number.isSafeInteger(c.logo.width) || !Number.isSafeInteger(c.logo.height) || c.logo.width < 1 || c.logo.height < 1
        || !(c.logo.rgba instanceof Uint8Array) || c.logo.rgba.length !== c.logo.width * c.logo.height * 4
        || !c.logo.box || c.logo.box.width !== c.logo.width || c.logo.box.height !== c.logo.height
        || !Number.isSafeInteger(c.logo.box.x) || !Number.isSafeInteger(c.logo.box.y)
        || c.logo.box.x < 0 || c.logo.box.y < 0 || c.logo.box.x + c.logo.width > c.width || c.logo.box.y + c.logo.height > c.height
        || (logoDigest = await sha256Bytes(c.logo.rgba)) !== r.logoDigest))
      || (c.shadow === 'add') !== (artifact.targetProfile.shadow === 'add')
      || c.width !== artifact.targetProfile.width || c.height !== artifact.targetProfile.height
      || !assessProjectMethodCandidateKeepSize(c, {
        ...(options.deviceMemoryBytes !== undefined ? { deviceMemoryBytes: options.deviceMemoryBytes } : {}),
        headroomBytes: CANDIDATE_KEEP_HEADROOM_BYTES,
      }).fits
      || r.methodDigest !== expectedMethodDigest || r.invocationDigest !== proof.invocationDigest || r.catalogDigest !== proof.catalogDigest
      || r.failures.length || r.checks.length !== artifact.checks.length
      || r.checks.some((check, i) => check.metric !== artifact.checks[i]?.metric || check.required !== artifact.checks[i]?.required
        || (deferred && isLocalMethodRasterCheck(check.metric)
          ? check.status !== 'unavailable' || check.value !== null || check.reason !== LOCAL_METHOD_DEFERRED_CHECK
          : (check.required && check.status !== 'pass') || check.reason === LOCAL_METHOD_DEFERRED_CHECK))
      || !await witnessMatches()
      || r.pixelDigest !== source.pixelDigest || (previewDigest = await sha256Bytes(c.preview.rgba)) !== r.outputPixelDigest
      || (maskDigest = await sha256Bytes(c.mask)) !== r.maskDigest
      || !r.derived || typeof r.derived.enlargement !== 'number' || !Number.isFinite(r.derived.enlargement)
      || typeof r.derived.marginAdjusted !== 'boolean'
      || (r.derived.effectiveMargin !== undefined && (typeof r.derived.effectiveMargin !== 'number' || !Number.isFinite(r.derived.effectiveMargin)))
      || (r.derived.marginTextLeftOut !== undefined && r.derived.marginTextLeftOut !== true)
      || !['kept', 'removed', 'replaced', 'not-checked', 'none'].includes(r.derived.markAction)
      || (r.derived.markNotCheckedReason !== undefined && r.derived.markNotCheckedReason !== 'too-few-photos')
      || (record.reviewOverride === 'keep-size'
        && (c.transform.scale !== 1 || r.derived.transform.scale !== 1 || r.derived.enlargement !== 1))) return false;
    const planDigest = await sha256Text(methodJobJson(localMethodPlanPayload({ methodDigest: r.methodDigest, invocationDigest: r.invocationDigest, pixelDigest: r.pixelDigest,
      maskDigest: r.maskDigest, transform: c.transform, background: c.background, shadow: c.shadow, effects: c.effects, derived: r.derived,
      ...(c.logo && r.logoDigest ? { logo: { width: c.logo.width, height: c.logo.height, box: c.logo.box, rgbaDigest: r.logoDigest } } : {}) })));
    if (planDigest !== r.planDigest || sourceDigest === null || previewDigest === null || maskDigest === null
      || Boolean(c.logo) !== (logoDigest !== null)) return false;
    return record.payloadDigest === await methodCandidatePayloadDigest(c, r, record.nativePixels, record.reviewOverride, record.sourceHead,
      { source: sourceDigest, preview: previewDigest, mask: maskDigest, logo: logoDigest });
  } catch { return false; }
}
export async function createMethodCandidateRecord(
  jobId: string,
  ordinal: number,
  result: Extract<LocalMethodResult, { status: 'checks-passed' }> | LocalMethodReviewDraft,
  reviewOverride?: ProjectMethodReviewOverride,
  sourceHead?: ProjectMethodSourceHead,
  transferOwnership = false,
): Promise<ProjectMethodCandidateRecord> {
  const captured = transferOwnership ? result : structuredClone(result);
  const candidate = captured.candidate;
  const nativePixels = candidate.deferredRaster ? null
    : prepareProjectMethodNativePixels(candidate, captured.receipt.subject?.route === STUDIO_GLASS_SUBJECT_ROUTE, outlineWasSeen(captured.receipt.subject?.route));
  const head = sourceHead ? { ...sourceHead } : undefined;
  // Each plane is hashed once for the payload digest. A check never reuses these: the planes are mutable, so it re-reads them.
  const digests: MethodCandidateVerifiedDigests = {
    source: await sha256Bytes(candidate.source.rgba),
    preview: await sha256Bytes(candidate.preview.rgba),
    mask: await sha256Bytes(candidate.mask),
    logo: candidate.logo ? await sha256Bytes(candidate.logo.rgba) : null,
  };
  return {
    nativePixels, id: `method:${jobId}:${ordinal}`, jobId, ordinal, candidate, receipt: captured.receipt,
    ...(head ? { sourceHead: head } : {}),
    ...(reviewOverride ? { reviewOverride } : {}),
    payloadDigest: await methodCandidatePayloadDigest(candidate, captured.receipt, nativePixels, reviewOverride, head, digests),
  };
}

export type ProjectMethodMaterialization =
  | { readonly kind: 'full'; readonly record: MaterializedProjectMethodCandidate }
  | { readonly kind: 'needs-check'; readonly receipt: ProjectMethodCandidateRecord['receipt'] }
  | { readonly kind: 'unavailable' };

export async function materializeProjectMethodCandidate(
  plan: AutomationJobPlan,
  record: ProjectMethodCandidateRecord,
): Promise<ProjectMethodMaterialization> {
  const parsedPlan = await readProjectMethodPlan(plan);
  const { version, proof } = parsedPlan;
  if (version.definition.schema !== 'general-image-method-v6' || !record.candidate.deferredRaster
    || !await validateMethodCandidate(plan, record, { parsedPlan })) return { kind: 'unavailable' };
  const parameters = Object.fromEntries(version.definition.parameters.map(parameter => [
    parameter.name, proof.parameters[parameter.name] ?? parameter.default,
  ]));
  const started = performance.now();
  const finished = await finishLocalMethodReview(record.candidate, record.receipt, version.definition.artifact.checks, parameters);
  if (performance.now() - started > version.definition.artifact.limits.milliseconds) {
    const { outputPixelDigest: _discarded, ...receipt } = finished.receipt;
    return { kind: 'needs-check', receipt: { ...receipt, failures: ['execution-time-limit'] } };
  }
  if (finished.status === 'needs-check') return { kind: 'needs-check', receipt: finished.receipt };
  const full = await createMethodCandidateRecord(record.jobId, record.ordinal, finished, undefined, record.sourceHead, true);
  if (!full.nativePixels || !await validateMethodCandidate(plan, full, { parsedPlan })) return { kind: 'unavailable' };
  return { kind: 'full', record: { ...full, nativePixels: full.nativePixels } };
}
