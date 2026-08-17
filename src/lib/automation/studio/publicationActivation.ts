/** Process-local reviewed selection and one-use publication activation. */
import { AUTOMATION_CORE_BUDGETS, digestCanonicalJson, readExactDataRecord, type Sha256Hex } from '../core';
import { digestCreativeStudioArtifactV1, parseCreativeStudioSessionV1, parseDesignCandidateArtifactV1, parseDesignCandidateSpecV1, parseStudioDecisionV1, parseStudioReceiptV1, type CreativeStudioSessionV1, type DesignCandidateArtifactV1, type DesignCandidateSpecV1, type StudioDecisionV1, type StudioDigest, type StudioPublicationWitnessV1, type StudioPublishPortV1, type StudioRuntimeSourceBindingV1, type StudioRuntimeSourceV1, type StudioSourceBindingV1 } from './contracts';

export const STUDIO_PUBLICATION_ACTIVATION_V1 = 'studio-publication-activation-v1' as const;
export interface StudioPublicationActivationV1 {
  readonly version: typeof STUDIO_PUBLICATION_ACTIVATION_V1; readonly kind: 'studio-publication-activation';
  readonly source: StudioSourceBindingV1; readonly generation: number; readonly briefDigest: StudioDigest;
  readonly candidateDigest: StudioDigest; readonly previewDigest: StudioDigest; readonly decisionDigest: StudioDigest;
  readonly expiresAtMs: number; readonly digest: Sha256Hex;
}
/** Opaque capability created only from an accepted reviewed Studio decision. */
export interface StudioReviewedSelectionTokenV1 { readonly __studioReviewedSelectionToken: unique symbol; }
/** Opaque capability created only from a consumed reviewed selection. */
export interface StudioPublicationActivationTokenV1 { readonly __studioPublicationActivationToken: unique symbol; }
interface ReviewedSelectionCapability {
  readonly runtime: StudioRuntimeSourceBindingV1; readonly session: CreativeStudioSessionV1; readonly decision: StudioDecisionV1;
  readonly decisionDigest: StudioDigest; readonly candidate: DesignCandidateSpecV1; readonly artifact: DesignCandidateArtifactV1; used: boolean;
}
interface ActivationCapability extends ReviewedSelectionCapability { readonly activation: StudioPublicationActivationV1; }
const reviewedSelections = new WeakMap<object, ReviewedSelectionCapability>();
const activations = new WeakMap<object, ActivationCapability>();
const DIGEST = /^[a-f0-9]{64}$/u;
function digest(value: unknown): value is StudioDigest { return typeof value === 'string' && DIGEST.test(value); }
function finiteMs(value: unknown): value is number { return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0; }
function sameSource(left: StudioSourceBindingV1, right: StudioSourceBindingV1): boolean { return left.sourceDigest === right.sourceDigest && left.sourceRevision === right.sourceRevision; }
function sameRuntime(left: StudioRuntimeSourceV1 | null, right: StudioRuntimeSourceV1): boolean { return left !== null && left.sourceObject === right.sourceObject && sameSource(left.source, right.source) && left.generation === right.generation; }
function unsigned(value: Omit<StudioPublicationActivationV1, 'digest' | 'version' | 'kind'>) { return { ...value, version: STUDIO_PUBLICATION_ACTIVATION_V1, kind: 'studio-publication-activation' as const }; }

/** Parsed/serialized artifacts alone cannot mint this in-memory review capability. */
export async function mintStudioReviewedSelectionV1(input: Readonly<{ runtime: StudioRuntimeSourceBindingV1; session: CreativeStudioSessionV1; decision: StudioDecisionV1; candidate: DesignCandidateSpecV1; artifact: DesignCandidateArtifactV1 }>): Promise<StudioReviewedSelectionTokenV1 | null> {
  const session = parseCreativeStudioSessionV1(input.session); const decision = parseStudioDecisionV1(input.decision);
  const candidate = parseDesignCandidateSpecV1(input.candidate); const artifact = parseDesignCandidateArtifactV1(input.artifact);
  if (!session || !decision || !candidate || !artifact || session.phase !== 'review' || !decision.accepted || !sameRuntime(input.runtime.readCurrentSource(), input.runtime) || !sameSource(session.source, input.runtime.source) || session.generation !== input.runtime.generation) return null;
  const candidateDigest = await digestCreativeStudioArtifactV1(candidate); const decisionDigest = await digestCreativeStudioArtifactV1(decision);
  if (!session.candidateDigests.includes(candidateDigest) || decision.candidateDigest !== candidateDigest || candidate.briefDigest !== session.briefDigest || !sameSource(candidate.source, session.source) || artifact.candidateDigest !== candidateDigest || !sameSource(artifact.source, session.source)) return null;
  const token = Object.freeze({}) as StudioReviewedSelectionTokenV1;
  reviewedSelections.set(token, { runtime: input.runtime, session, decision, decisionDigest, candidate, artifact, used: false }); return token;
}

/** Consumes the reviewed selection synchronously before any digest await. */
export async function createStudioPublicationActivationV1(input: Readonly<{ reviewedSelection: StudioReviewedSelectionTokenV1; nowMs: number; lifetimeMs: number }>): Promise<Readonly<{ activation: StudioPublicationActivationV1; token: StudioPublicationActivationTokenV1 }> | null> {
  const selection = reviewedSelections.get(input.reviewedSelection);
  if (!selection || selection.used || !finiteMs(input.nowMs) || !Number.isSafeInteger(input.lifetimeMs) || input.lifetimeMs < 1 || input.lifetimeMs > 15 * 60_000 || !sameRuntime(selection.runtime.readCurrentSource(), selection.runtime)) return null;
  selection.used = true;
  const base = unsigned({ source: selection.session.source, generation: selection.session.generation, briefDigest: selection.session.briefDigest, candidateDigest: selection.artifact.candidateDigest, previewDigest: selection.artifact.previewDigest, decisionDigest: selection.decisionDigest, expiresAtMs: input.nowMs + input.lifetimeMs });
  const activation = Object.freeze({ ...base, digest: await digestCanonicalJson(base, AUTOMATION_CORE_BUDGETS.parser, { domain: STUDIO_PUBLICATION_ACTIVATION_V1 }) });
  const token = Object.freeze({}) as StudioPublicationActivationTokenV1;
  activations.set(token, { ...selection, activation, used: false }); return Object.freeze({ activation, token });
}

export function parseStudioPublicationActivationV1(value: unknown): StudioPublicationActivationV1 | null {
  const record = readExactDataRecord(value, { required: ['version', 'kind', 'source', 'generation', 'briefDigest', 'candidateDigest', 'previewDigest', 'decisionDigest', 'expiresAtMs', 'digest'] });
  if (!record || record.version !== STUDIO_PUBLICATION_ACTIVATION_V1 || record.kind !== 'studio-publication-activation' || !digest(record.briefDigest) || !digest(record.candidateDigest) || !digest(record.previewDigest) || !digest(record.decisionDigest) || !digest(record.digest) || !finiteMs(record.expiresAtMs) || typeof record.generation !== 'number' || !Number.isSafeInteger(record.generation) || record.generation < 0) return null;
  const source = readExactDataRecord(record.source, { required: ['sourceDigest', 'sourceRevision'] }); const revision = source?.sourceRevision; const generation = record.generation;
  return source && digest(source.sourceDigest) && typeof revision === 'number' && Number.isSafeInteger(revision) && revision >= 0 && typeof generation === 'number' && Number.isSafeInteger(generation) && generation >= 0 ? Object.freeze({ version: STUDIO_PUBLICATION_ACTIVATION_V1, kind: 'studio-publication-activation', source: Object.freeze({ sourceDigest: source.sourceDigest, sourceRevision: revision }), generation, briefDigest: record.briefDigest, candidateDigest: record.candidateDigest, previewDigest: record.previewDigest, decisionDigest: record.decisionDigest, expiresAtMs: record.expiresAtMs, digest: record.digest }) : null;
}
export async function verifyStudioPublicationActivationV1(value: unknown): Promise<StudioPublicationActivationV1 | null> {
  const parsed = parseStudioPublicationActivationV1(value); if (!parsed) return null;
  const { digest: _digest, version: _version, kind: _kind, ...payload } = parsed;
  const expected = await digestCanonicalJson(unsigned(payload), AUTOMATION_CORE_BUDGETS.parser, { domain: STUDIO_PUBLICATION_ACTIVATION_V1 }); return expected === parsed.digest ? parsed : null;
}
function checkedWitness(value: StudioPublicationWitnessV1 | null, capability: ActivationCapability): value is StudioPublicationWitnessV1 {
  if (!value || value.sourceObject !== capability.runtime.sourceObject || !sameSource(value.source, capability.runtime.source) || value.generation !== capability.runtime.generation || value.newDocumentObject === value.sourceObject || !Number.isSafeInteger(value.newDocumentRevision) || value.newDocumentRevision < 0 || value.newDocumentDirty !== true || value.newDocumentSaved !== false || value.newDocumentEditable !== true) return false;
  const receipt = parseStudioReceiptV1(value.receipt); return receipt !== null && receipt.outcome === 'published' && receipt.briefDigest === capability.session.briefDigest && sameSource(receipt.source, capability.session.source) && receipt.candidateDigest === capability.artifact.candidateDigest && receipt.previewDigest === capability.artifact.previewDigest && receipt.decisionDigest === capability.decisionDigest;
}
/** Consumes once before await, then requires source identity and checked publication evidence. */
export async function consumeStudioPublicationActivationV1(input: Readonly<{ token: StudioPublicationActivationTokenV1; activation: StudioPublicationActivationV1; nowMs: number; publish: StudioPublishPortV1 }>): Promise<Readonly<{ code: 'published'; receipt: NonNullable<ReturnType<typeof parseStudioReceiptV1>> }> | Readonly<{ code: 'activation-invalid' | 'activation-used' | 'activation-expired' | 'source-stale' | 'publish-failed' }>> {
  const capability = activations.get(input.token);
  if (!capability) return Object.freeze({ code: 'activation-invalid' });
  if (capability.used) return Object.freeze({ code: 'activation-used' }); if (!finiteMs(input.nowMs) || input.nowMs > capability.activation.expiresAtMs) return Object.freeze({ code: 'activation-expired' });
  if (!sameRuntime(capability.runtime.readCurrentSource(), capability.runtime)) return Object.freeze({ code: 'source-stale' });
  capability.used = true;
  const activation = await verifyStudioPublicationActivationV1(input.activation);
  if (!activation || capability.activation.digest !== activation.digest) return Object.freeze({ code: 'activation-invalid' });
  try {
    const witness = await input.publish.publishAsNewEditableDocument({ candidate: capability.candidate, artifact: capability.artifact, activationDigest: activation.digest, expectedSource: capability.runtime });
    const receipt = witness && parseStudioReceiptV1(witness.receipt);
    if (!sameRuntime(capability.runtime.readCurrentSource(), capability.runtime) || !checkedWitness(witness, capability) || !receipt) return Object.freeze({ code: 'publish-failed' });
    return Object.freeze({ code: 'published', receipt });
  } catch { return Object.freeze({ code: 'publish-failed' }); }
}
