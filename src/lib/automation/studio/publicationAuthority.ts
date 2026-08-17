/**
 * Process-local Creative Studio publication authority.
 *
 * This deliberately is not re-exported from `studio/index.ts`: the records in
 * that entry point are portable facts, whereas the three values below are
 * unforgeable, one-process capabilities.  The Canvas materializer is the only
 * allowed consumer of a reservation and the Canvas completion issuer is the
 * only allowed consumer of a completed reservation (enforced by the source
 * boundary test next to this module).
 */
import { readExactDataRecord } from '../core/exactData';
import { sha256Bytes, type Sha256Hex } from '../core/digest';
import {
  CREATIVE_STUDIO_CANVAS_MATERIALIZER_V1,
  CREATIVE_STUDIO_MATERIALIZATION_MAPPING_V1,
  decisionMatchesCandidateArtifactV1,
  digestCreativeStudioArtifactV1,
  parseCreativeStudioBriefV1,
  parseCreativeStudioSessionV1,
  parseDesignCandidateArtifactV1,
  parseDesignCandidateSpecV1,
  parseReferenceBoardV1,
  parseStudioDecisionV1,
  type CreativeStudioBriefV1,
  type CreativeStudioSessionV1,
  type DesignCandidateArtifactV1,
  type DesignCandidateSpecV1,
  type StudioDecisionV1,
  type StudioDigest,
  type StudioRuntimeSourceV1,
} from './contracts';
import { createVerifiedCandidateMaterializationRequestV1, type VerifiedCandidateMaterializationRequestV1 } from './candidates/compiler';
import { verifyStudioEvidencePackV1, type StudioEvidencePackV1 } from './evidence';

export interface StudioPublicationGrantV1 { readonly __opaqueStudioPublicationGrantV1?: never; }
export interface StudioHumanSelectionCapabilityV1 { readonly __opaqueStudioHumanSelectionCapabilityV1?: never; }
export interface StudioPublicationReservationV1 { readonly __opaqueStudioPublicationReservationV1?: never; }
export interface StudioCanvasPostconditionCapabilityV1 { readonly __opaqueStudioCanvasPostconditionCapabilityV1?: never; }
export interface StudioPublicationReceiptCapabilityV1 { readonly __opaqueStudioPublicationReceiptCapabilityV1?: never; }
export interface StudioPublicationPersistenceAttemptV1 { readonly __opaqueStudioPublicationPersistenceAttemptV1?: never; }

export interface StudioPublicationPreparationV1 {
  readonly brief: CreativeStudioBriefV1;
  readonly spec: DesignCandidateSpecV1;
  readonly compiled: VerifiedCandidateMaterializationRequestV1;
  readonly artifact: DesignCandidateArtifactV1;
  readonly decision: StudioDecisionV1;
  readonly evidence: StudioEvidencePackV1;
  readonly source: StudioRuntimeSourceV1;
  readonly session: CreativeStudioSessionV1;
}

type GrantState = 'claimed' | 'reserved' | 'spent';
type ReceiptState = 'ready' | 'in-flight' | 'spent';
interface GrantPrivate { state: GrantState; preparation: StudioPublicationPreparationV1; }
interface SelectionPrivate { consumed: boolean; readonly session: CreativeStudioSessionV1; readonly runtime: StudioRuntimeSourceV1; }
interface ReservationPrivate { readonly grant: StudioPublicationGrantV1; readonly preparation: StudioPublicationPreparationV1; completed: boolean; }
interface PostconditionPrivate { consumed: boolean; readonly reservation: StudioPublicationReservationV1; readonly fact: StudioPublicationReceiptFactV1; }
interface ReceiptPrivate { state: ReceiptState; attempts: number; readonly preparation: StudioPublicationPreparationV1; readonly receipt: StudioPublicationReceiptFactV1; }
interface AttemptPrivate { readonly receipt: StudioPublicationReceiptCapabilityV1; settled: boolean; }

const grants = new WeakMap<object, GrantPrivate>();
const selections = new WeakMap<object, SelectionPrivate>();
const selectionScopes = new WeakMap<object, Set<string>>();
const reservations = new WeakMap<object, ReservationPrivate>();
const postconditions = new WeakMap<object, PostconditionPrivate>();
const receipts = new WeakMap<object, ReceiptPrivate>();
const attempts = new WeakMap<object, AttemptPrivate>();

export interface StudioPublicationReceiptFactV1 {
  readonly kind: 'new-unsaved-editable-tab';
  readonly revision: 1;
  readonly materializerVersion: typeof CREATIVE_STUDIO_CANVAS_MATERIALIZER_V1;
  readonly mappingVersion: typeof CREATIVE_STUDIO_MATERIALIZATION_MAPPING_V1;
  readonly sourceDigest: StudioDigest;
  readonly sourceRevision: number;
  readonly generation: number;
  readonly documentReplacementEpoch: number;
  readonly briefDigest: StudioDigest;
  readonly candidateDigest: StudioDigest;
  readonly materializationDigest: StudioDigest;
  readonly previewDigest: StudioDigest;
  readonly evidenceDigest: StudioDigest;
  readonly decisionDigest: StudioDigest;
  readonly sessionGeneration: number;
}

function opaque<T>(): T { return Object.freeze(Object.create(null)) as T; }
function own(value: unknown, required: readonly string[]): Readonly<Record<string, unknown>> | null {
  return readExactDataRecord(value, { required });
}
function sameSource(left: StudioRuntimeSourceV1, right: StudioRuntimeSourceV1 | null): boolean {
  return right !== null
    && left.sourceObject === right.sourceObject
    && left.sourceHistoryObject === right.sourceHistoryObject
    && left.generation === right.generation
    && left.documentReplacementEpoch === right.documentReplacementEpoch
    && left.source.sourceDigest === right.source.sourceDigest
    && left.source.sourceRevision === right.source.sourceRevision;
}
function runtime(value: unknown): StudioRuntimeSourceV1 | null {
  const r = readExactDataRecord(value, { required: ['sourceObject', 'sourceHistoryObject', 'source', 'generation', 'documentReplacementEpoch'], optional: ['readCurrentSource'] });
  if (!r || !r.sourceObject || typeof r.sourceObject !== 'object' || !r.sourceHistoryObject || typeof r.sourceHistoryObject !== 'object' || !Number.isSafeInteger(r.generation) || (r.generation as number) < 0 || !Number.isSafeInteger(r.documentReplacementEpoch) || (r.documentReplacementEpoch as number) < 0) return null;
  const source = readExactDataRecord(r.source, { required: ['sourceDigest', 'sourceRevision'] });
  if (!source || typeof source.sourceDigest !== 'string' || !/^[a-f0-9]{64}$/u.test(source.sourceDigest) || !Number.isSafeInteger(source.sourceRevision) || (source.sourceRevision as number) < 0) return null;
  return Object.freeze({ sourceObject: r.sourceObject as object, sourceHistoryObject: r.sourceHistoryObject as object, source: Object.freeze({ sourceDigest: source.sourceDigest as StudioDigest, sourceRevision: source.sourceRevision as number }), generation: r.generation as number, documentReplacementEpoch: r.documentReplacementEpoch as number });
}
function freezePreparation(value: StudioPublicationPreparationV1): StudioPublicationPreparationV1 { return Object.freeze(value); }

/** A framed, top-left sRGB straight-alpha RGBA8 source digest. */
export async function digestStudioSourceRgba8V1(width: number, height: number, rgba: Uint8Array): Promise<StudioDigest | null> {
  try {
    const typedArray = Object.getPrototypeOf(Uint8Array.prototype);
    const buffer = Object.getOwnPropertyDescriptor(typedArray, 'buffer')?.get?.call(rgba);
    const offset = Object.getOwnPropertyDescriptor(typedArray, 'byteOffset')?.get?.call(rgba);
    const length = Object.getOwnPropertyDescriptor(typedArray, 'byteLength')?.get?.call(rgba);
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width > 16_384 || height > 16_384 || !(buffer instanceof ArrayBuffer) || (typeof SharedArrayBuffer !== 'undefined' && buffer instanceof SharedArrayBuffer) || !Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || length !== width * height * 4 || Object.getPrototypeOf(rgba) !== Uint8Array.prototype || Object.getOwnPropertySymbols(rgba).length !== 0) return null;
    const header = new Uint8Array(8); const view = new DataView(header.buffer); view.setUint32(0, width, false); view.setUint32(4, height, false);
    const framed = new Uint8Array(header.byteLength + length); framed.set(header); const copy = new DataView(buffer, offset, length); for (let i = 0; i < length; i += 1) framed[8 + i] = DataView.prototype.getUint8.call(copy, i);
    return await sha256Bytes(framed, { domain: 'creative-studio-source-rgba8-top-left-srgb-straight-alpha-v1' });
  } catch { return null; }
}

/** Internal Canvas/UI seam: selection is consumed before publication validation. Not exported by Studio. */
export function mintStudioHumanSelectionCapabilityV1(sessionValue: unknown, runtimeValue: unknown): StudioHumanSelectionCapabilityV1 | null {
  const session = parseCreativeStudioSessionV1(sessionValue); const source = runtime(runtimeValue);
  if (!session || !source || session.phase !== 'selected' || session.selectedCandidateDigest === null || session.generation !== source.generation || session.source.sourceDigest !== source.source.sourceDigest || session.source.sourceRevision !== source.source.sourceRevision) return null;
  const binding = `${session.briefDigest}:${session.source.sourceDigest}:${session.source.sourceRevision}:${session.generation}:${session.selectedCandidateDigest}:${source.documentReplacementEpoch}`;
  let claimed = selectionScopes.get(source.sourceObject); if (!claimed) { claimed = new Set<string>(); selectionScopes.set(source.sourceObject, claimed); }
  if (claimed.has(binding)) return null; claimed.add(binding);
  const token = opaque<StudioHumanSelectionCapabilityV1>(); selections.set(token as object, { consumed: false, session, runtime: source }); return token;
}

/**
 * Claims an input synchronously before the first await, then proves every
 * portable binding. A bad or stale claim is intentionally terminal: callers
 * must reconstruct fresh review state rather than replaying mutable objects.
 */
export async function issueReviewedStudioPublicationGrantV1(input: unknown): Promise<StudioPublicationGrantV1 | null> {
  const root = own(input, ['selection', 'session', 'brief', 'references', 'direction', 'spec', 'compiled', 'artifact', 'decision', 'evidence', 'runtime']);
  if (!root) return null;
  const selection = root.selection && typeof root.selection === 'object' ? selections.get(root.selection as object) : undefined;
  // Consume an authentic human-selection token before inspecting data or awaiting.
  if (!selection || selection.consumed) return null; selection.consumed = true;
  const source = runtime(root.runtime);
  const session = parseCreativeStudioSessionV1(root.session);
  const brief = parseCreativeStudioBriefV1(root.brief);
  const references = parseReferenceBoardV1(root.references);
  const spec = parseDesignCandidateSpecV1(root.spec);
  const artifact = parseDesignCandidateArtifactV1(root.artifact);
  const decision = parseStudioDecisionV1(root.decision);
  if (!source || !session || !brief || !references || !spec || !artifact || !decision || !sameSource(selection.runtime, source) || selection.session !== session && (selection.session.generation !== session.generation || selection.session.selectedCandidateDigest !== session.selectedCandidateDigest || selection.session.source.sourceDigest !== session.source.sourceDigest || selection.session.source.sourceRevision !== session.source.sourceRevision) || session.phase !== 'selected' || session.selectedCandidateDigest === null || !decision.accepted) return null;
  const grant = opaque<StudioPublicationGrantV1>();
  // The state is installed before any digest/evidence promise can yield.
  grants.set(grant as object, { state: 'claimed', preparation: null as unknown as StudioPublicationPreparationV1 });
  try {
    const [briefDigest, referenceDigest, directionDigest, candidateDigest, decisionDigest, compiled, evidence] = await Promise.all([
      digestCreativeStudioArtifactV1(brief), digestCreativeStudioArtifactV1(references), digestCreativeStudioArtifactV1(root.direction), digestCreativeStudioArtifactV1(spec), digestCreativeStudioArtifactV1(decision), createVerifiedCandidateMaterializationRequestV1(root.compiled), verifyStudioEvidencePackV1(root.evidence),
    ]);
    const runtimeRecord = readExactDataRecord(root.runtime, { required: ['sourceObject', 'sourceHistoryObject', 'source', 'generation', 'documentReplacementEpoch'], optional: ['readCurrentSource'] });
    const current = runtimeRecord?.readCurrentSource;
    const currentRuntime = typeof current === 'function' ? runtime(current.call(root.runtime)) : null;
    if (!compiled || !evidence || !sameSource(source, currentRuntime) || session.briefDigest !== briefDigest || session.generation !== source.generation || session.source.sourceDigest !== source.source.sourceDigest || session.source.sourceRevision !== source.source.sourceRevision || session.selectedCandidateDigest !== candidateDigest || !session.candidateDigests.includes(candidateDigest) || spec.briefDigest !== briefDigest || spec.referenceBoardDigest !== referenceDigest || spec.directionDigest !== directionDigest || spec.source.sourceDigest !== source.source.sourceDigest || spec.source.sourceRevision !== source.source.sourceRevision || compiled.candidateDigest !== candidateDigest || compiled.directionDigest !== directionDigest || compiled.source.sourceDigest !== source.source.sourceDigest || compiled.source.sourceRevision !== source.source.sourceRevision || artifact.candidateDigest !== candidateDigest || artifact.materializationDigest !== compiled.materializationDigest || artifact.source.sourceDigest !== source.source.sourceDigest || artifact.source.sourceRevision !== source.source.sourceRevision || !decisionMatchesCandidateArtifactV1(decision, artifact) || decision.evidenceDigest !== evidence.digest || evidence.briefDigest !== briefDigest || evidence.referenceDigest !== referenceDigest || evidence.directionDigest !== directionDigest || evidence.candidateDigest !== candidateDigest || evidence.materializationDigest !== compiled.materializationDigest || evidence.previewDigest !== artifact.previewDigest || evidence.sourceDigest !== source.source.sourceDigest || evidence.sourceRevision !== source.source.sourceRevision) return null;
    const state = grants.get(grant as object);
    if (!state || state.state !== 'claimed') return null;
    state.preparation = freezePreparation({ brief, spec, compiled, artifact, decision, evidence, source, session });
    // We compute it to prove the decision record is canonical too; its value is
    // carried only in later receipt construction by the Canvas issuer.
    void decisionDigest;
    return grant;
  } catch { return null; }
}

/** Atomically converts a reviewed grant into the sole materializer reservation. */
export function reserveReviewedStudioPublicationV1(grant: unknown): StudioPublicationReservationV1 | null {
  const state = grant && typeof grant === 'object' ? grants.get(grant as object) : undefined;
  if (!state || state.state !== 'claimed' || !state.preparation) return null;
  state.state = 'reserved';
  const reservation = opaque<StudioPublicationReservationV1>();
  reservations.set(reservation as object, { grant: grant as StudioPublicationGrantV1, preparation: state.preparation, completed: false });
  return reservation;
}

/** Read-only detached preparation for the narrow Canvas materializer host. */
export function readReservedStudioPublicationPreparationV1(reservation: unknown): StudioPublicationPreparationV1 | null {
  const state = reservation && typeof reservation === 'object' ? reservations.get(reservation as object) : undefined;
  return state && !state.completed ? state.preparation : null;
}

/** Terminally retires a real reservation when preflight, lock acquisition, or the synchronous Canvas tail fails. */
export function invalidateReservedStudioPublicationV1(reservation: unknown): boolean {
  const state = reservation && typeof reservation === 'object' ? reservations.get(reservation as object) : undefined;
  if (!state || state.completed) return false;
  state.completed = true;
  const grant = grants.get(state.grant as object); if (grant) grant.state = 'spent';
  return true;
}

/**
 * Reserved Canvas seam. The actual token factory is deliberately unavailable
 * until it is co-located with the zero-await Canvas transaction tail: a plain
 * reservation cannot honestly prove a fresh dirty tab, empty history, absent
 * handle/destination, one new tab, and an unchanged source.
 */
export function mintStudioCanvasPostconditionCapabilityV1(reservation: unknown): StudioCanvasPostconditionCapabilityV1 | null {
  void reservation;
  return null;
}

/** Canvas-only completion consumes an opaque postcondition token, never a caller-supplied fact. */
export async function completeReservedStudioPublicationV1(postcondition: unknown): Promise<StudioPublicationReceiptCapabilityV1 | null> {
  const post = postcondition && typeof postcondition === 'object' ? postconditions.get(postcondition as object) : undefined;
  if (!post || post.consumed) return null; post.consumed = true;
  const state = reservations.get(post.reservation as object);
  if (!state || state.completed) return null;
  const decisionDigest = await digestCreativeStudioArtifactV1(state.preparation.decision);
  const fact = Object.freeze({ ...post.fact, decisionDigest });
  // A genuine reservation is one-shot even when its completion proof is bad:
  // allowing a caller to try a corrected receipt would make a failed Canvas
  // transaction replayable across an ambiguous publication boundary.
  state.completed = true;
  const grant = grants.get(state.grant as object); if (grant) grant.state = 'spent';
  const capability = opaque<StudioPublicationReceiptCapabilityV1>();
  receipts.set(capability as object, { state: 'ready', attempts: 0, preparation: state.preparation, receipt: fact });
  return capability;
}

export function readStudioPublicationReceiptFactV1(capability: unknown): StudioPublicationReceiptFactV1 | null {
  const state = capability && typeof capability === 'object' ? receipts.get(capability as object) : undefined;
  return state ? state.receipt : null;
}
export function beginStudioPublicationPersistenceAttemptV1(capability: unknown): StudioPublicationPersistenceAttemptV1 | null {
  const state = capability && typeof capability === 'object' ? receipts.get(capability as object) : undefined;
  if (!state || state.state !== 'ready' || state.attempts >= 3) return null;
  state.state = 'in-flight'; state.attempts += 1;
  const attempt = opaque<StudioPublicationPersistenceAttemptV1>(); attempts.set(attempt as object, { receipt: capability as StudioPublicationReceiptCapabilityV1, settled: false }); return attempt;
}
export function settleStudioPublicationPersistenceAttemptV1(attempt: unknown, outcome: unknown): 'spent' | 'retryable' | null {
  const state = attempt && typeof attempt === 'object' ? attempts.get(attempt as object) : undefined;
  if (!state || state.settled) return null; state.settled = true;
  const receipt = receipts.get(state.receipt as object); if (!receipt || receipt.state !== 'in-flight') return null;
  if (outcome === 'retryable-failure' && receipt.attempts < 3) { receipt.state = 'ready'; return 'retryable'; }
  // Unknown authenticated settles, successful persistence, semantic conflicts,
  // and exhausted retry budgets are terminal. Never leave a call-shaped gap.
  receipt.state = 'spent'; return outcome === 'success' || outcome === 'semantic-conflict' || receipt.attempts >= 3 ? 'spent' : null;
}
