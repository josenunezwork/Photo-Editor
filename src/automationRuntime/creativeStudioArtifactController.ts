/**
 * Canonical, local-only Creative Studio artifact review.
 *
 * This module coordinates inert data and a Canvas-owned read-only host. It has
 * no editor mutation, tab, history, storage, provider, network, or publication
 * authority. Opaque runtime objects are accepted only by identity through the
 * private WeakMaps below.
 */
import {
  CREATIVE_STUDIO_CANVAS_MATERIALIZER_V1,
  CREATIVE_STUDIO_MATERIALIZATION_MAPPING_V1,
  CREATIVE_STUDIO_V1,
  digestCreativeStudioArtifactV1,
  parseBrandPolicyV1,
  parseCreativeStudioBriefV1,
  parseDesignCandidateArtifactV1,
  parseCreativeStudioSessionV1,
  parseReferenceBoardV1,
  parseStudioDecisionV1,
  parseStudioReceiptV1,
  transitionCreativeStudioSessionV1,
  type BrandPolicyV1,
  type CreativeDirectionV1,
  type CreativeStudioBriefV1,
  type CreativeStudioSessionV1,
  type DesignCandidateArtifactV1,
  type DesignCandidateSpecV1,
  type ReferenceBoardV1,
  type StudioDecisionV1,
  type StudioDigest,
  type StudioReceiptV1,
  type StudioRuntimeSourceBindingV1,
  type StudioRuntimeSourceV1,
} from '@/lib/automation/studio/contracts';
import {
  compileCreativeStudioDirectionsV1,
  createSystemPresetCandidateSpecV1,
  type CompiledDesignCandidateV1,
  type VerifiedCandidateMaterializationRequestV1,
} from '@/lib/automation/studio/candidates/compiler';
import {
  renderCreativeStudioDirectionsReadOnlyV1,
  type CreativeStudioReadOnlyCandidatePortV1,
} from '@/lib/automation/studio/candidates/render';
import {
  createCreativeCouncilTaskPlanV1,
  planCreativeCouncilDirectionsV1,
  synthesizeCreativeCouncilV1,
  type CreativeCouncilDirectionV1,
  type CreativeCouncilSynthesisV1,
} from '@/lib/automation/studio/council/creativeCouncil';
import { verifyStudioEvidencePackV1, type StudioEvidencePackV1 } from '@/lib/automation/studio/evidence';

export const CREATIVE_STUDIO_REVIEW_MAX_EDGE_V1 = 2_048;

/** Bounds synchronous candidate raster preparation while preserving aspect ratio. */
export function creativeStudioReviewCanvasSizeV1(
  width: number,
  height: number,
): Readonly<{ width: number; height: number }> | null {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) return null;
  const scale = Math.min(1, CREATIVE_STUDIO_REVIEW_MAX_EDGE_V1 / Math.max(width, height));
  return Object.freeze({
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  });
}

export interface CreativeStudioHostSourceCapabilityV1 { readonly __creativeStudioHostSourceCapability?: never }
export interface CreativeStudioHostCandidateSetCapabilityV1 { readonly __creativeStudioHostCandidateSetCapability?: never }
export interface CreativeStudioReviewHandleV1 { readonly __creativeStudioReviewHandle?: never }
export interface CreativeStudioSelectedIntentV1 { readonly __creativeStudioSelectedIntent?: never }

export interface CreativeStudioCapturedSourceV1 {
  readonly capability: CreativeStudioHostSourceCapabilityV1;
  readonly runtime: StudioRuntimeSourceBindingV1;
  readonly width: number;
  readonly height: number;
}

export interface CreativeStudioHostCandidateReviewV1 {
  readonly artifact: DesignCandidateArtifactV1;
  readonly evidence: StudioEvidencePackV1;
  readonly preview: Readonly<{
    readonly objectUrl: string;
    readonly width: number;
    readonly height: number;
    readonly byteLength: number;
  }>;
}

export interface CreativeStudioArtifactHostV1 {
  readonly captureSource: () => Promise<CreativeStudioCapturedSourceV1 | null>;
  /** A Canvas-owned, compositor-generation cleanup failure. */
  readonly recoveryRequired?: (source?: StudioRuntimeSourceBindingV1) => boolean;
  readonly prepareCandidateSet: (input: Readonly<{
    readonly source: CreativeStudioCapturedSourceV1;
    readonly brief: CreativeStudioBriefV1;
    readonly brandPolicy: BrandPolicyV1 | null;
    readonly references: ReferenceBoardV1;
    readonly directions: readonly CreativeCouncilDirectionV1[];
    readonly specs: readonly [DesignCandidateSpecV1, DesignCandidateSpecV1, DesignCandidateSpecV1];
    readonly compiled: readonly [CompiledDesignCandidateV1, CompiledDesignCandidateV1, CompiledDesignCandidateV1];
  }>) => Promise<CreativeStudioHostCandidateSetCapabilityV1 | null>;
  readonly renderMaterialization: (
    candidateSet: CreativeStudioHostCandidateSetCapabilityV1,
    input: Readonly<{
      readonly compiled: VerifiedCandidateMaterializationRequestV1;
      readonly expectedSource: DesignCandidateSpecV1['source'];
      readonly maxPreviewEdge: number;
      readonly maxPreviewBytes: number;
    }>,
  ) => Promise<DesignCandidateArtifactV1 | null>;
  readonly takeCandidateReview: (
    candidateSet: CreativeStudioHostCandidateSetCapabilityV1,
    candidateDigest: StudioDigest,
  ) => CreativeStudioHostCandidateReviewV1 | null;
  readonly releaseCandidateSet: (candidateSet: CreativeStudioHostCandidateSetCapabilityV1) => void;
  readonly releaseSource: (source: CreativeStudioHostSourceCapabilityV1) => void;
}

export interface CreativeStudioCandidatePresentationV1 {
  readonly candidateDigest: StudioDigest;
  readonly label: string;
  readonly direction: string;
  readonly rationale: string;
  readonly artifact: DesignCandidateArtifactV1;
  readonly evidence: StudioEvidencePackV1;
  readonly preview: CreativeStudioHostCandidateReviewV1['preview'];
}

export interface CreativeStudioReviewPresentationV1 {
  readonly handle: CreativeStudioReviewHandleV1;
  readonly session: CreativeStudioSessionV1;
  readonly synthesis: CreativeCouncilSynthesisV1;
  readonly candidates: readonly [CreativeStudioCandidatePresentationV1, CreativeStudioCandidatePresentationV1, CreativeStudioCandidatePresentationV1];
}

export type CreateCreativeStudioReviewResultV1 =
  | Readonly<{ code: 'review-ready'; review: CreativeStudioReviewPresentationV1 }>
  /**
   * The directions were valid and compilable, and were nonetheless one
   * composition repeated. This is kept apart from `compile-failed` because the
   * honest thing to tell someone is why the board is short, not that something
   * broke. The reason is the metric's own plain-language statement; the
   * controller adds nothing to it and substitutes nothing for the collapsed
   * slots. Unreachable while the local fallback tier is the only author of
   * candidates — the trio it ships passes the gate — and it exists so the
   * provider fanout has somewhere honest to land.
   */
  | Readonly<{ code: 'directions-collapsed'; reason: string }>
  | Readonly<{ code: 'invalid-input' | 'source-unavailable' | 'source-stale' | 'planning-failed' | 'compile-failed' | 'render-failed' | 'evidence-invalid' | 'studio-render-recovery-required' }>;

export type ApproveCreativeStudioReviewResultV1 =
  | Readonly<{ code: 'selected'; session: CreativeStudioSessionV1; decision: StudioDecisionV1; intent: CreativeStudioSelectedIntentV1 }>
  | Readonly<{ code: 'invalid-review' | 'not-presented' | 'source-stale' | 'selection-failed' }>;

export interface CreateCreativeStudioArtifactReviewInputV1 {
  readonly brief: unknown;
  readonly brandPolicy: unknown | null;
  readonly references: unknown;
  readonly signal?: AbortSignal;
}

interface ReviewState {
  readonly host: CreativeStudioArtifactHostV1;
  readonly source: CreativeStudioCapturedSourceV1;
  readonly candidateSet: CreativeStudioHostCandidateSetCapabilityV1;
  readonly brief: CreativeStudioBriefV1;
  readonly brandPolicy: BrandPolicyV1 | null;
  readonly references: ReferenceBoardV1;
  readonly directions: readonly [CreativeDirectionV1, CreativeDirectionV1, CreativeDirectionV1];
  readonly specs: readonly [DesignCandidateSpecV1, DesignCandidateSpecV1, DesignCandidateSpecV1];
  readonly compiled: readonly [CompiledDesignCandidateV1, CompiledDesignCandidateV1, CompiledDesignCandidateV1];
  readonly candidates: CreativeStudioReviewPresentationV1['candidates'];
  readonly presentedPreviews: Set<StudioDigest>;
  readonly presentedEvidence: Set<StudioDigest>;
  session: CreativeStudioSessionV1;
  intent: CreativeStudioSelectedIntentV1 | null;
  status: 'open' | 'reserved' | 'selected' | 'transferred' | 'released';
}

interface CapturedSourceSnapshotV1 {
  readonly capability: CreativeStudioHostSourceCapabilityV1;
  readonly runtime: StudioRuntimeSourceBindingV1;
  readonly width: number;
  readonly height: number;
}

export interface CreativeStudioSelectedReviewMaterialV1 {
  readonly source: CreativeStudioCapturedSourceV1;
  readonly candidateSet: CreativeStudioHostCandidateSetCapabilityV1;
  readonly session: CreativeStudioSessionV1;
  readonly brief: CreativeStudioBriefV1;
  readonly brandPolicy: BrandPolicyV1 | null;
  readonly references: ReferenceBoardV1;
  readonly direction: CreativeDirectionV1;
  readonly spec: DesignCandidateSpecV1;
  readonly compiled: CompiledDesignCandidateV1;
  readonly artifact: DesignCandidateArtifactV1;
  readonly evidence: StudioEvidencePackV1;
  readonly decision: StudioDecisionV1;
}

/**
 * The inert half of an approved selection, plus the source-currency reader.
 *
 * Deliberately narrower than `CreativeStudioSelectedReviewMaterialV1`: it omits
 * the source and candidate-set capabilities, the compiled materialization plan,
 * and the pixels. Everything here is a parsed, frozen record or a predicate
 * closure, so holding one grants no document, tab, history, storage, or
 * publication authority — reading it does not spend the one-use intent.
 */
export interface CreativeStudioSelectedDecisionEvidenceV1 {
  readonly session: CreativeStudioSessionV1;
  readonly brief: CreativeStudioBriefV1;
  readonly direction: CreativeDirectionV1;
  readonly candidate: DesignCandidateSpecV1;
  readonly artifact: DesignCandidateArtifactV1;
  readonly decision: StudioDecisionV1;
  readonly receipt: StudioReceiptV1;
  readonly evidencePack: StudioEvidencePackV1;
  readonly readCurrentSource: () => StudioRuntimeSourceV1 | null;
}

interface IntentState {
  readonly review: CreativeStudioReviewHandleV1;
  readonly material: CreativeStudioSelectedReviewMaterialV1;
  status: 'open' | 'claimed' | 'released';
}

const reviewStates = new WeakMap<object, ReviewState>();
const intentStates = new WeakMap<object, IntentState>();
const materialStates = new WeakMap<object, ReviewState>();

function opaque<T extends object>(): T { return Object.freeze(Object.create(null)) as T; }
function frozen<T extends object>(value: T): Readonly<T> { return Object.freeze(value); }

function ownData(value: object, key: PropertyKey): unknown | typeof MISSING {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value') ? descriptor.value : MISSING;
}

const MISSING = Symbol('creative-studio-missing-data-slot');

function runtimeSnapshot(value: unknown, requireReader: true): StudioRuntimeSourceBindingV1 | null;
function runtimeSnapshot(value: unknown, requireReader: false): StudioRuntimeSourceV1 | null;
function runtimeSnapshot(value: unknown, requireReader: boolean): StudioRuntimeSourceBindingV1 | StudioRuntimeSourceV1 | null {
  if ((typeof value !== 'object' || value === null) || Array.isArray(value)) return null;
  const sourceObject = ownData(value, 'sourceObject');
  const sourceHistoryObject = ownData(value, 'sourceHistoryObject');
  const sourceValue = ownData(value, 'source');
  const generation = ownData(value, 'generation');
  const documentReplacementEpoch = ownData(value, 'documentReplacementEpoch');
  const reader = ownData(value, 'readCurrentSource');
  if ((typeof sourceObject !== 'object' || sourceObject === null)
    || (typeof sourceHistoryObject !== 'object' || sourceHistoryObject === null)
    || (typeof sourceValue !== 'object' || sourceValue === null)
    || !Number.isSafeInteger(generation) || (generation as number) < 0
    || !Number.isSafeInteger(documentReplacementEpoch) || (documentReplacementEpoch as number) < 0
    || (requireReader && typeof reader !== 'function')) return null;
  const sourceDigest = ownData(sourceValue, 'sourceDigest');
  const sourceRevision = ownData(sourceValue, 'sourceRevision');
  if (typeof sourceDigest !== 'string' || !/^[0-9a-f]{64}$/u.test(sourceDigest)
    || !Number.isSafeInteger(sourceRevision) || (sourceRevision as number) < 0) return null;
  const source = frozen({ sourceDigest: sourceDigest as StudioDigest, sourceRevision: sourceRevision as number });
  const base = { sourceObject, sourceHistoryObject, source, generation: generation as number, documentReplacementEpoch: documentReplacementEpoch as number };
  return requireReader
    ? frozen({ ...base, readCurrentSource: reader as () => StudioRuntimeSourceV1 | null })
    : frozen(base);
}

function capturedSourceSnapshot(value: unknown): CapturedSourceSnapshotV1 | null {
  if ((typeof value !== 'object' || value === null) || Array.isArray(value)) return null;
  const capability = ownData(value, 'capability');
  const runtimeValue = ownData(value, 'runtime');
  const width = ownData(value, 'width');
  const height = ownData(value, 'height');
  const runtime = runtimeSnapshot(runtimeValue, true);
  if ((typeof capability !== 'object' || capability === null) || !runtime
    || !Number.isSafeInteger(width) || (width as number) < 1
    || !Number.isSafeInteger(height) || (height as number) < 1) return null;
  return frozen({ capability: capability as CreativeStudioHostSourceCapabilityV1, runtime, width: width as number, height: height as number });
}

function sameSource(left: StudioRuntimeSourceV1 | null, right: StudioRuntimeSourceV1): boolean {
  return left !== null
    && left.sourceObject === right.sourceObject
    && left.sourceHistoryObject === right.sourceHistoryObject
    && left.source.sourceDigest === right.source.sourceDigest
    && left.source.sourceRevision === right.source.sourceRevision
    && left.generation === right.generation
    && left.documentReplacementEpoch === right.documentReplacementEpoch;
}

function sourceIsCurrent(source: CapturedSourceSnapshotV1): boolean {
  try {
    const current = runtimeSnapshot(source.runtime.readCurrentSource(), false);
    return sameSource(current, source.runtime);
  } catch { return false; }
}

function localBlobUrl(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 6 && value.length <= 2_048 && /^blob:\S+$/u.test(value);
}

function candidateReviewSnapshot(value: unknown): CreativeStudioHostCandidateReviewV1 | null {
  if ((typeof value !== 'object' || value === null) || Array.isArray(value)) return null;
  const artifactValue = ownData(value, 'artifact');
  const evidenceValue = ownData(value, 'evidence');
  const previewValue = ownData(value, 'preview');
  if ((typeof previewValue !== 'object' || previewValue === null) || Array.isArray(previewValue)) return null;
  const artifact = parseDesignCandidateArtifactV1(artifactValue);
  const objectUrl = ownData(previewValue, 'objectUrl');
  const width = ownData(previewValue, 'width');
  const height = ownData(previewValue, 'height');
  const byteLength = ownData(previewValue, 'byteLength');
  if (!artifact || (typeof evidenceValue !== 'object' || evidenceValue === null)
    || !localBlobUrl(objectUrl)
    || !Number.isSafeInteger(width) || (width as number) < 1
    || !Number.isSafeInteger(height) || (height as number) < 1
    || !Number.isSafeInteger(byteLength) || (byteLength as number) < 1) return null;
  return frozen({
    artifact,
    evidence: evidenceValue as StudioEvidencePackV1,
    preview: frozen({ objectUrl, width: width as number, height: height as number, byteLength: byteLength as number }),
  });
}

function releaseState(state: ReviewState): void {
  if (state.status === 'released') return;
  state.status = 'released';
  try { state.host.releaseCandidateSet(state.candidateSet); } catch { /* best-effort release */ }
  try { state.host.releaseSource(state.source.capability); } catch { /* best-effort release */ }
}

function initialSession(briefDigest: StudioDigest, source: CapturedSourceSnapshotV1): CreativeStudioSessionV1 | null {
  return parseCreativeStudioSessionV1({
    version: CREATIVE_STUDIO_V1,
    kind: 'creative-studio-session',
    phase: 'briefing',
    briefDigest,
    source: source.runtime.source,
    generation: source.runtime.generation,
    candidateDigests: [],
    selectedCandidateDigest: null,
    publishedReceiptDigest: null,
  });
}

function tuple<T>(values: readonly T[]): readonly [T, T, T] | null {
  return values.length === 3 ? Object.freeze([values[0]!, values[1]!, values[2]!]) : null;
}

function studioRecoveryRequired(host: CreativeStudioArtifactHostV1, source?: CapturedSourceSnapshotV1): boolean {
  try { return host.recoveryRequired?.(source?.runtime) === true; } catch { return false; }
}

function staleAfterCapture(host: CreativeStudioArtifactHostV1, source: CapturedSourceSnapshotV1): CreateCreativeStudioReviewResultV1 {
  return frozen({ code: studioRecoveryRequired(host, source) ? 'studio-render-recovery-required' : 'source-stale' });
}

/** Builds an all-or-nothing three-candidate review. */
export async function createCreativeStudioArtifactReviewV1(
  input: CreateCreativeStudioArtifactReviewInputV1,
  host: CreativeStudioArtifactHostV1,
): Promise<CreateCreativeStudioReviewResultV1> {
  const brief = parseCreativeStudioBriefV1(input.brief);
  const brandPolicy = input.brandPolicy === null ? null : parseBrandPolicyV1(input.brandPolicy);
  const references = parseReferenceBoardV1(input.references);
  if (!brief || !references || (input.brandPolicy !== null && !brandPolicy) || input.signal?.aborted) return frozen({ code: 'invalid-input' });

  let source: CapturedSourceSnapshotV1 | null = null;
  let candidateSet: CreativeStudioHostCandidateSetCapabilityV1 | null = null;
  try {
    const captured = await host.captureSource();
    source = capturedSourceSnapshot(captured);
    if (!source) {
      if (captured && typeof captured === 'object') {
        const capability = ownData(captured, 'capability');
        if (capability && capability !== MISSING && typeof capability === 'object') {
          try { host.releaseSource(capability as CreativeStudioHostSourceCapabilityV1); } catch { /* best-effort malformed capture cleanup */ }
        }
      }
      return frozen({ code: studioRecoveryRequired(host) ? 'studio-render-recovery-required' : 'source-unavailable' });
    }
    if (input.signal?.aborted) return frozen({ code: 'source-stale' });
    if (!sourceIsCurrent(source)) return staleAfterCapture(host, source);

    const [briefDigest, brandPolicyDigest, referenceBoardDigest] = await Promise.all([
      digestCreativeStudioArtifactV1(brief),
      brandPolicy ? digestCreativeStudioArtifactV1(brandPolicy) : Promise.resolve(null),
      digestCreativeStudioArtifactV1(references),
    ]);
    let session = initialSession(briefDigest, source);
    if (!session) return frozen({ code: 'planning-failed' });
    if (!sourceIsCurrent(source)) return staleAfterCapture(host, source);
    session = await transitionCreativeStudioSessionV1(session, 'directions', {});
    if (!session) return frozen({ code: 'planning-failed' });

    const planned = await planCreativeCouncilDirectionsV1({ brief, brandPolicy, references, signal: input.signal });
    const councilDirections = planned && tuple(planned);
    if (input.signal?.aborted) return frozen({ code: 'source-stale' });
    if (!sourceIsCurrent(source)) return staleAfterCapture(host, source);
    if (!councilDirections) return frozen({ code: 'planning-failed' });
    const directions = tuple(councilDirections.map((item) => item.direction));
    if (!directions) return frozen({ code: 'planning-failed' });
    const reviewCanvas = creativeStudioReviewCanvasSizeV1(source.width, source.height);
    if (!reviewCanvas) return frozen({ code: 'planning-failed' });
    const specs = tuple(councilDirections.map((item) => createSystemPresetCandidateSpecV1({
      briefDigest,
      brandPolicyDigest,
      referenceBoardDigest,
      source: source!.runtime.source,
      directionDigest: item.directionDigest,
      preset: item.presetId,
      canvasWidth: reviewCanvas.width,
      canvasHeight: reviewCanvas.height,
    })));
    if (!specs || !await createCreativeCouncilTaskPlanV1({ directions: councilDirections, candidates: specs, brief, brandPolicy, references })) return frozen({ code: 'planning-failed' });

    const compilation = await compileCreativeStudioDirectionsV1({ briefDigest, directions, candidates: specs });
    // A stale source outranks everything, so it is still checked first.
    if (compilation.code === 'collapsed-direction-set' && sourceIsCurrent(source) && !input.signal?.aborted) return frozen({ code: 'directions-collapsed', reason: compilation.reason });
    if (input.signal?.aborted) return frozen({ code: 'source-stale' });
    if (!sourceIsCurrent(source)) return staleAfterCapture(host, source);
    if (compilation.code !== 'compiled') return frozen({ code: 'compile-failed' });
    const compiled = compilation.candidates;
    candidateSet = await host.prepareCandidateSet({ source, brief, brandPolicy, references, directions: councilDirections, specs, compiled });
    if (input.signal?.aborted) return frozen({ code: 'source-stale' });
    if (!sourceIsCurrent(source)) return staleAfterCapture(host, source);
    if (!candidateSet) return frozen({ code: 'render-failed' });

    const candidateDigests = Object.freeze(compiled.map((candidate) => candidate.candidateDigest));
    session = await transitionCreativeStudioSessionV1(session, 'rendering', { candidateDigests });
    if (!session) return frozen({ code: 'render-failed' });
    const port: CreativeStudioReadOnlyCandidatePortV1 = frozen({
      readCurrentSource: () => {
        if (input.signal?.aborted) return null;
        const current = source!.runtime.readCurrentSource();
        const snapshot = runtimeSnapshot(current, false);
        return sameSource(snapshot, source!.runtime) ? snapshot!.source : null;
      },
      renderMaterialization: (request) => host.renderMaterialization(candidateSet!, request),
    });
    const rendered = await renderCreativeStudioDirectionsReadOnlyV1({
      source: source.runtime.source,
      candidates: Object.freeze([
        frozen({ compiled: compiled[0], spec: specs[0] }),
        frozen({ compiled: compiled[1], spec: specs[1] }),
        frozen({ compiled: compiled[2], spec: specs[2] }),
      ]),
      port,
    });
    if (input.signal?.aborted) return frozen({ code: 'source-stale' });
    if (!sourceIsCurrent(source)) return staleAfterCapture(host, source);
    if (rendered.code !== 'rendered') return frozen({ code: rendered.code === 'source-stale' || rendered.code === 'restore-mismatch' ? 'source-stale' : 'render-failed' });

    const views: CreativeStudioCandidatePresentationV1[] = [];
    for (let index = 0; index < rendered.candidates.length; index += 1) {
      if (input.signal?.aborted) return frozen({ code: 'source-stale' });
      if (!sourceIsCurrent(source)) return staleAfterCapture(host, source);
      const candidate = rendered.candidates[index]!;
      const review = candidateReviewSnapshot(host.takeCandidateReview(candidateSet, candidate.artifact.candidateDigest));
      const evidence = review && await verifyStudioEvidencePackV1(review.evidence);
      if (input.signal?.aborted) return frozen({ code: 'source-stale' });
      if (!sourceIsCurrent(source)) return staleAfterCapture(host, source);
      const direction = councilDirections[index]!;
      if (!review || !evidence
        || review.artifact.candidateDigest !== candidate.artifact.candidateDigest
        || review.artifact.materializationDigest !== candidate.artifact.materializationDigest
        || evidence.sourceDigest !== source.runtime.source.sourceDigest
        || evidence.sourceRevision !== source.runtime.source.sourceRevision
        || evidence.briefDigest !== briefDigest
        || evidence.brandDigest !== brandPolicyDigest
        || evidence.referenceDigest !== referenceBoardDigest
        || evidence.candidateDigest !== candidate.artifact.candidateDigest
        || evidence.materializationDigest !== candidate.artifact.materializationDigest
        || evidence.previewDigest !== candidate.artifact.previewDigest
        || evidence.directionDigest !== direction.directionDigest
        || review.preview.width !== candidate.artifact.previewWidth
        || review.preview.height !== candidate.artifact.previewHeight
        || review.preview.byteLength !== candidate.artifact.previewByteLength) return frozen({ code: 'evidence-invalid' });
      views.push(frozen({ candidateDigest: candidate.artifact.candidateDigest, label: direction.direction.direction, direction: direction.direction.direction, rationale: direction.direction.rationale, artifact: candidate.artifact, evidence, preview: frozen({ ...review.preview }) }));
    }
    if (input.signal?.aborted) return frozen({ code: 'source-stale' });
    if (!sourceIsCurrent(source)) return staleAfterCapture(host, source);
    const candidates = tuple(views);
    const synthesis = synthesizeCreativeCouncilV1({ candidateDigests, critiques: [] });
    session = await transitionCreativeStudioSessionV1(session, 'review', { candidateDigests });
    if (input.signal?.aborted) return frozen({ code: 'source-stale' });
    if (!sourceIsCurrent(source)) return staleAfterCapture(host, source);
    if (!candidates || !synthesis || synthesis.selection !== null || !synthesis.requiresHumanSelection || !session) return frozen({ code: 'evidence-invalid' });

    const handle = opaque<CreativeStudioReviewHandleV1>();
    const state: ReviewState = {
      host, source, candidateSet, brief, brandPolicy, references, directions, specs, compiled, candidates,
      presentedPreviews: new Set(), presentedEvidence: new Set(), session, intent: null, status: 'open',
    };
    reviewStates.set(handle, state);
    source = null;
    candidateSet = null;
    return frozen({ code: 'review-ready', review: frozen({ handle, session, synthesis, candidates }) });
  } catch {
    return frozen({ code: studioRecoveryRequired(host, source ?? undefined) ? 'studio-render-recovery-required' : 'render-failed' });
  } finally {
    if (candidateSet) { try { host.releaseCandidateSet(candidateSet); } catch { /* best-effort release */ } }
    if (source) { try { host.releaseSource(source.capability); } catch { /* best-effort release */ } }
  }
}

/**
 * Records that a candidate's preview was presented.
 *
 * Read the name literally: this is a **caller-attested** gate, not a
 * verification. The observation is compared only against values this module
 * already holds, so a holder of the review handle can satisfy it without ever
 * rendering an `<img>`. Taking the real element instead, or demanding laid-out
 * visibility, would raise forgery from three typed values to four lines of
 * setup while costing a live DOM node on a proxied action surface and risking
 * false refusals for honest reviewers — so no such check is claimed here.
 *
 * What makes the attestation trustworthy is containment, not this comparison:
 * `markCreativeStudioPreviewPresented` and its evidence twin exist only on
 * `CanvasActions`, are absent from `AutomationCanvasActions`, and are named
 * nowhere under `src/lib` or `src/ui/automation`. The only caller that can
 * reach them is the human Creative Studio workspace. That fence is pinned by
 * `creativeStudioReviewFence.test.ts`; if it ever falls, these two gates stop
 * meaning anything and must be redesigned rather than patched.
 */
export function markCreativeStudioPreviewPresentedV1(
  handle: CreativeStudioReviewHandleV1,
  candidateDigest: StudioDigest,
  observation: Readonly<{ readonly currentSrc: string; readonly naturalWidth: number; readonly naturalHeight: number }>,
): boolean {
  const state = reviewStates.get(handle);
  const candidate = state?.candidates.find((item) => item.candidateDigest === candidateDigest);
  if (!state || state.status !== 'open' || !candidate || !sourceIsCurrent(state.source) || state.status !== 'open'
    || observation.currentSrc !== candidate.preview.objectUrl
    || observation.naturalWidth !== candidate.preview.width
    || observation.naturalHeight !== candidate.preview.height) return false;
  state.presentedPreviews.add(candidateDigest);
  return true;
}

export function markCreativeStudioEvidencePresentedV1(handle: CreativeStudioReviewHandleV1, candidateDigest: StudioDigest, evidenceDigest: StudioDigest): boolean {
  const state = reviewStates.get(handle);
  const candidate = state?.candidates.find((item) => item.candidateDigest === candidateDigest);
  if (!state || state.status !== 'open' || !candidate || candidate.evidence.digest !== evidenceDigest || !sourceIsCurrent(state.source) || state.status !== 'open') return false;
  state.presentedEvidence.add(candidateDigest);
  return true;
}

/** Reserves the review synchronously before the first await. */
export async function approveCreativeStudioReviewV1(
  handle: CreativeStudioReviewHandleV1,
  candidateDigest: StudioDigest,
  rationale: string,
): Promise<ApproveCreativeStudioReviewResultV1> {
  const state = reviewStates.get(handle);
  if (!state || state.status !== 'open') return frozen({ code: 'invalid-review' });
  const index = state.candidates.findIndex((candidate) => candidate.candidateDigest === candidateDigest);
  if (index < 0 || !state.presentedPreviews.has(candidateDigest) || !state.presentedEvidence.has(candidateDigest)) return frozen({ code: 'not-presented' });
  state.status = 'reserved';
  const initiallyCurrent = sourceIsCurrent(state.source);
  if (state.status !== 'reserved') return frozen({ code: 'invalid-review' });
  if (!initiallyCurrent) { releaseState(state); return frozen({ code: 'source-stale' }); }
  const candidate = state.candidates[index]!;
  const evidence = await verifyStudioEvidencePackV1(candidate.evidence);
  const decision = evidence && parseStudioDecisionV1({
    version: CREATIVE_STUDIO_V1,
    kind: 'studio-decision',
    candidateDigest,
    materializationDigest: candidate.artifact.materializationDigest,
    previewDigest: candidate.artifact.previewDigest,
    evidenceDigest: evidence.digest,
    rationale,
    accepted: true,
  });
  if (state.status !== 'reserved') return frozen({ code: 'invalid-review' });
  const session = decision && await transitionCreativeStudioSessionV1(state.session, 'selected', { selectedCandidateDigest: candidateDigest });
  if (state.status !== 'reserved') return frozen({ code: 'invalid-review' });
  const finallyCurrent = sourceIsCurrent(state.source);
  if (state.status !== 'reserved') return frozen({ code: 'invalid-review' });
  if (!decision || !session || !finallyCurrent) { releaseState(state); return frozen({ code: finallyCurrent ? 'selection-failed' : 'source-stale' }); }
  state.session = session;
  state.status = 'selected';
  const intent = opaque<CreativeStudioSelectedIntentV1>();
  const material: CreativeStudioSelectedReviewMaterialV1 = frozen({
    source: state.source,
    candidateSet: state.candidateSet,
    session,
    brief: state.brief,
    brandPolicy: state.brandPolicy,
    references: state.references,
    direction: state.directions[index]!,
    spec: state.specs[index]!,
    compiled: state.compiled[index]!,
    artifact: candidate.artifact,
    evidence,
    decision,
  });
  intentStates.set(intent, { review: handle, material, status: 'open' });
  materialStates.set(material, state);
  state.intent = intent;
  return frozen({ code: 'selected', session, decision, intent });
}

/**
 * Non-consuming read of an approved selection's inert evidence.
 *
 * The intent stays `open` and the review stays `selected`, so the single
 * publication path (`consumeCreativeStudioSelectedIntentV1`) is untouched: this
 * read can never spend, transfer, or invalidate an approval. It refuses once
 * the intent has been claimed or the captured source is no longer current.
 *
 * The `selected` receipt minted here is the contract's own outcome for "this
 * exact candidate was chosen"; it is an inert fact, carries no capability, and
 * is never persisted. The publication path mints its own `published` receipt
 * independently and does not read this one.
 */
export async function readCreativeStudioSelectedDecisionEvidenceV1(
  intent: CreativeStudioSelectedIntentV1,
): Promise<CreativeStudioSelectedDecisionEvidenceV1 | null> {
  const state = intentStates.get(intent as object);
  if (!state || state.status !== 'open') return null;
  const review = reviewStates.get(state.review as object);
  if (!review || review.status !== 'selected' || review.intent !== intent) return null;
  const material = state.material;
  if (!sourceIsCurrent(review.source)) return null;
  const decisionDigest = await digestCreativeStudioArtifactV1(material.decision);
  const receipt = parseStudioReceiptV1({
    version: CREATIVE_STUDIO_V1,
    kind: 'studio-receipt',
    briefDigest: material.session.briefDigest,
    source: material.session.source,
    generation: material.session.generation,
    candidateDigest: material.artifact.candidateDigest,
    materializationDigest: material.artifact.materializationDigest,
    previewDigest: material.artifact.previewDigest,
    evidenceDigest: material.evidence.digest,
    decisionDigest,
    materializerVersion: CREATIVE_STUDIO_CANVAS_MATERIALIZER_V1,
    mappingVersion: CREATIVE_STUDIO_MATERIALIZATION_MAPPING_V1,
    publicationKind: 'new-unsaved-editable-tab',
    revision: 1,
    outcome: 'selected',
  });
  // Re-checked after the await: an intervening release or claim must refuse.
  if (!receipt || state.status !== 'open' || review.status !== 'selected' || !sourceIsCurrent(review.source)) return null;
  return frozen({
    session: material.session,
    brief: material.brief,
    direction: material.direction,
    candidate: material.spec,
    artifact: material.artifact,
    decision: material.decision,
    receipt,
    evidencePack: material.evidence,
    readCurrentSource: review.source.runtime.readCurrentSource,
  });
}

/** One-use handoff for the later Canvas-owned publication transaction. */
export function consumeCreativeStudioSelectedIntentV1(intent: CreativeStudioSelectedIntentV1): CreativeStudioSelectedReviewMaterialV1 | null {
  const state = intentStates.get(intent);
  if (!state || state.status !== 'open') return null;
  const review = reviewStates.get(state.review);
  if (!review || review.status !== 'selected') { state.status = 'released'; if (review) releaseState(review); return null; }
  const current = sourceIsCurrent(review.source);
  if (review.status !== 'selected' || !current) { state.status = 'released'; if (review.status === 'selected') releaseState(review); return null; }
  state.status = 'claimed';
  review.status = 'transferred';
  return state.material;
}

/** Terminal cleanup owned by the publication consumer after intent transfer. */
export function releaseCreativeStudioSelectedMaterialV1(material: CreativeStudioSelectedReviewMaterialV1): boolean {
  const state = materialStates.get(material as object);
  if (!state || state.status !== 'transferred') return false;
  if (state.intent) { const intent = intentStates.get(state.intent as object); if (intent) intent.status = 'released'; }
  releaseState(state);
  return true;
}

export function releaseCreativeStudioReviewV1(handle: CreativeStudioReviewHandleV1): boolean {
  const state = reviewStates.get(handle);
  if (!state || state.status === 'released' || state.status === 'transferred') return false;
  if (state.intent) { const intent = intentStates.get(state.intent as object); if (intent) intent.status = 'released'; }
  releaseState(state);
  return true;
}
