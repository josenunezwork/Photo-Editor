/** Private-capability publication protocol; serialized DTOs never carry authority. */
import { AUTOMATION_CORE_BUDGETS, digestCanonicalJson, readExactDataRecord, type Sha256Hex } from '../core';
import { canonicalCreativeStudioArtifactV1, digestCreativeStudioArtifactV1, parseCreativeStudioSessionV1, parseDesignCandidateArtifactV1, parseDesignCandidateSpecV1, parseStudioDecisionV1, parseStudioReceiptV1, type CreativeStudioSessionV1, type DesignCandidateArtifactV1, type DesignCandidateSpecV1, type StudioDecisionV1, type StudioDigest, type StudioPublicationCommitTokenV1, type StudioPublicationWitnessTokenV1, type StudioRuntimeSourceBindingV1, type StudioRuntimeSourceV1, type StudioSourceBindingV1 } from './contracts';
import { executeStudioCanvasExecutorV1, type StudioCanvasExecutorTokenV1 } from './canvasExecutor';
import { consumeStudioEditorPublicationWitnessV1, reserveStudioEditorPublicationV1, revokeStudioEditorPublicationReservationV1, settleStudioEditorPublicationV1, type StudioEditorPublicationBindingV1 } from '@/state/studioEditorPublicationWitness';

export const STUDIO_PUBLICATION_ACTIVATION_V1 = 'studio-publication-activation-v1' as const;
/** Opaque clock registered by the Studio host; a plain `{ now() {} }` is rejected. */
export interface StudioMonotonicClockV1 { readonly __studioMonotonicClock: unique symbol; }
export interface StudioPublicationActivationV1 { readonly version: typeof STUDIO_PUBLICATION_ACTIVATION_V1; readonly kind: 'studio-publication-activation'; readonly source: StudioSourceBindingV1; readonly generation: number; readonly briefDigest: StudioDigest; readonly candidateDigest: StudioDigest; readonly previewDigest: StudioDigest; readonly decisionDigest: StudioDigest; readonly expiresAtMs: number; readonly digest: Sha256Hex; }
export interface StudioReviewedSelectionTokenV1 { readonly __studioReviewedSelectionToken: unique symbol; }
export interface StudioPublicationActivationTokenV1 { readonly __studioPublicationActivationToken: unique symbol; }
interface Reviewed { readonly runtime: StudioRuntimeSourceBindingV1; readonly session: CreativeStudioSessionV1; readonly decision: StudioDecisionV1; readonly decisionDigest: StudioDigest; readonly candidate: DesignCandidateSpecV1; readonly artifact: DesignCandidateArtifactV1; readonly executor: StudioCanvasExecutorTokenV1; used: boolean; }
interface Active extends Reviewed { readonly activation: StudioPublicationActivationV1; readonly clock: StudioMonotonicClockV1; used: boolean; }
interface Commit { readonly active: Active; state: 'offered' | 'claimed' | 'witnessed' | 'revoked'; }
interface Witness { readonly commit: Commit; readonly receipt: NonNullable<ReturnType<typeof parseStudioReceiptV1>>; readonly receiptDigest: StudioDigest; readonly selectedSessionCanonical: string; accepted: boolean; used: boolean; }
const selections = new WeakMap<object, Reviewed>(); const active = new WeakMap<object, Active>(); const commits = new WeakMap<object, Commit>(); const witnesses = new WeakMap<object, Witness>(); const clocks = new WeakMap<object, { readonly read: () => number; last: number }>();
const issuedChoices = new WeakMap<object, Set<string>>(); const DIGEST = /^[a-f0-9]{64}$/u;
const digest = (value: unknown): value is StudioDigest => typeof value === 'string' && DIGEST.test(value);
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const sameSource = (left: StudioSourceBindingV1, right: StudioSourceBindingV1) => left.sourceDigest === right.sourceDigest && left.sourceRevision === right.sourceRevision;
const sameRuntime = (left: StudioRuntimeSourceV1 | null, right: StudioRuntimeSourceV1) => left !== null && left.sourceObject === right.sourceObject && sameSource(left.source, right.source) && left.generation === right.generation && left.sourceHistoryObject === right.sourceHistoryObject && left.documentReplacementEpoch === right.documentReplacementEpoch;
const sameHistory = sameRuntime;
const unsigned = (value: Omit<StudioPublicationActivationV1, 'digest' | 'version' | 'kind'>) => ({ ...value, version: STUDIO_PUBLICATION_ACTIVATION_V1, kind: 'studio-publication-activation' as const });
const choiceKey = (session: CreativeStudioSessionV1, candidate: StudioDigest) => `${session.generation}:${candidate}`;
export function createStudioMonotonicClockV1(read: () => number = () => globalThis.performance.now()): StudioMonotonicClockV1 { const token = Object.freeze({}) as StudioMonotonicClockV1; clocks.set(token, { read, last: -1 }); return token; }
function clockNow(clock: StudioMonotonicClockV1): number | null { const state = clocks.get(clock); if (!state) return null; let now: unknown; try { now = state.read(); } catch { return null; } if (!finite(now) || now < state.last) return null; state.last = now; return now; }
function immutableRuntime(runtime: StudioRuntimeSourceBindingV1): StudioRuntimeSourceBindingV1 { return Object.freeze({ sourceObject: runtime.sourceObject, source: Object.freeze({ ...runtime.source }), generation: runtime.generation, sourceHistoryObject: runtime.sourceHistoryObject, documentReplacementEpoch: runtime.documentReplacementEpoch, readCurrentSource: runtime.readCurrentSource }); }

/** The caller's human-selection event may mint at most one preview choice per session candidate. */
export async function mintStudioReviewedSelectionV1(input: Readonly<{ runtime: StudioRuntimeSourceBindingV1; session: CreativeStudioSessionV1; decision: StudioDecisionV1; candidate: DesignCandidateSpecV1; artifact: DesignCandidateArtifactV1; executor: StudioCanvasExecutorTokenV1 }>): Promise<StudioReviewedSelectionTokenV1 | null> {
  const session = parseCreativeStudioSessionV1(input.session); const decision = parseStudioDecisionV1(input.decision); const candidate = parseDesignCandidateSpecV1(input.candidate); const artifact = parseDesignCandidateArtifactV1(input.artifact);
  if (!session || !decision || !candidate || !artifact || session.phase !== 'review' || !decision.accepted || !sameRuntime(input.runtime.readCurrentSource(), input.runtime) || !sameSource(session.source, input.runtime.source) || session.generation !== input.runtime.generation) return null;
  const candidateDigest = await digestCreativeStudioArtifactV1(candidate); const decisionDigest = await digestCreativeStudioArtifactV1(decision);
  const key = choiceKey(session, candidateDigest); const choices = issuedChoices.get(input.runtime.sourceObject);
  if (!sameRuntime(input.runtime.readCurrentSource(), input.runtime) || !session.candidateDigests.includes(candidateDigest) || decision.candidateDigest !== candidateDigest || candidate.briefDigest !== session.briefDigest || !sameSource(candidate.source, session.source) || artifact.candidateDigest !== candidateDigest || !sameSource(artifact.source, session.source) || choices?.has(key)) return null;
  const nextChoices = choices ?? new Set<string>(); nextChoices.add(key); issuedChoices.set(input.runtime.sourceObject, nextChoices);
  const token = Object.freeze({}) as StudioReviewedSelectionTokenV1; selections.set(token, { runtime: immutableRuntime(input.runtime), session, decision, decisionDigest, candidate, artifact, executor: input.executor, used: false }); return token;
}

/** Consumes human preview choice before any asynchronous activation work. */
export async function createStudioPublicationActivationV1(input: Readonly<{ reviewedSelection: StudioReviewedSelectionTokenV1; clock: StudioMonotonicClockV1; lifetimeMs: number }>): Promise<Readonly<{ activation: StudioPublicationActivationV1; token: StudioPublicationActivationTokenV1 }> | null> {
  const choice = selections.get(input.reviewedSelection); const now = clockNow(input.clock);
  if (!choice || choice.used) return null;
  // An authentic selection is a one-shot human approval, including malformed,
  // stale, or expired activation attempts. Never leave it available to retry.
  choice.used = true;
  if (!finite(now) || !Number.isSafeInteger(input.lifetimeMs) || input.lifetimeMs < 1 || input.lifetimeMs > 15 * 60_000 || !sameRuntime(choice.runtime.readCurrentSource(), choice.runtime)) return null;
  const base = unsigned({ source: choice.session.source, generation: choice.session.generation, briefDigest: choice.session.briefDigest, candidateDigest: choice.artifact.candidateDigest, previewDigest: choice.artifact.previewDigest, decisionDigest: choice.decisionDigest, expiresAtMs: now + input.lifetimeMs });
  const activation = Object.freeze({ ...base, digest: await digestCanonicalJson(base, AUTOMATION_CORE_BUDGETS.parser, { domain: STUDIO_PUBLICATION_ACTIVATION_V1 }) });
  if (clockNow(input.clock) === null || !sameRuntime(choice.runtime.readCurrentSource(), choice.runtime)) return null;
  const token = Object.freeze({}) as StudioPublicationActivationTokenV1; active.set(token, { ...choice, activation, clock: input.clock, used: false }); return Object.freeze({ activation, token });
}

export function parseStudioPublicationActivationV1(value: unknown): StudioPublicationActivationV1 | null {
  const record = readExactDataRecord(value, { required: ['version', 'kind', 'source', 'generation', 'briefDigest', 'candidateDigest', 'previewDigest', 'decisionDigest', 'expiresAtMs', 'digest'] });
  if (!record || record.version !== STUDIO_PUBLICATION_ACTIVATION_V1 || record.kind !== 'studio-publication-activation' || !digest(record.briefDigest) || !digest(record.candidateDigest) || !digest(record.previewDigest) || !digest(record.decisionDigest) || !digest(record.digest) || !finite(record.expiresAtMs) || typeof record.generation !== 'number' || !Number.isSafeInteger(record.generation) || record.generation < 0) return null;
  const source = readExactDataRecord(record.source, { required: ['sourceDigest', 'sourceRevision'] }); const revision = source?.sourceRevision; const generation = record.generation;
  return source && digest(source.sourceDigest) && typeof revision === 'number' && Number.isSafeInteger(revision) && revision >= 0 && typeof generation === 'number' ? Object.freeze({ version: STUDIO_PUBLICATION_ACTIVATION_V1, kind: 'studio-publication-activation', source: Object.freeze({ sourceDigest: source.sourceDigest, sourceRevision: revision }), generation, briefDigest: record.briefDigest, candidateDigest: record.candidateDigest, previewDigest: record.previewDigest, decisionDigest: record.decisionDigest, expiresAtMs: record.expiresAtMs, digest: record.digest }) : null;
}
export async function verifyStudioPublicationActivationV1(value: unknown): Promise<StudioPublicationActivationV1 | null> { const parsed = parseStudioPublicationActivationV1(value); if (!parsed) return null; const { digest: _digest, version: _version, kind: _kind, ...payload } = parsed; return (await digestCanonicalJson(unsigned(payload), AUTOMATION_CORE_BUDGETS.parser, { domain: STUDIO_PUBLICATION_ACTIVATION_V1 })) === parsed.digest ? parsed : null; }

/** Trusted adapters call this synchronously immediately before their mutation. */
/** Atomically claims a commit exactly once; adapters must call this immediately before mutation. */
export function claimStudioPublicationCommitV1(token: StudioPublicationCommitTokenV1): boolean { const commit = commits.get(token); if (!commit) return false; if (commit.state !== 'offered') { commit.state = 'revoked'; return false; } const now = clockNow(commit.active.clock); if (now === null || now >= commit.active.activation.expiresAtMs || !sameHistory(commit.active.runtime.readCurrentSource(), commit.active.runtime)) { commit.state = 'revoked'; return false; } commit.state = 'claimed'; return true; }
/** Compatibility predicate is deliberately a claim, never a retained capability check. */
export const isStudioPublicationCommitCurrentV1 = claimStudioPublicationCommitV1;
/** A host that cannot complete its normal transaction must burn the attempt. */
export function revokeStudioPublicationCommitV1(token: StudioPublicationCommitTokenV1): void { const commit = commits.get(token); if (commit) commit.state = 'revoked'; }
/** Core-only conversion from a state-owned opaque store witness; DTO booleans cannot mint success. */
export async function mintStudioPublicationWitnessV1(input: Readonly<{ commit: StudioPublicationCommitTokenV1; reservation: import('@/state/studioEditorPublicationWitness').StudioEditorPublicationReservationTokenV1; editorWitness: import('@/state/studioEditorPublicationWitness').StudioEditorPublicationWitnessTokenV1 }>): Promise<StudioPublicationWitnessTokenV1 | null> {
  const commit = commits.get(input.commit);
  if (!commit || commit.state !== 'claimed' || !sameHistory(commit.active.runtime.readCurrentSource(), commit.active.runtime)) return null;
  const binding: StudioEditorPublicationBindingV1 = { commit: input.commit, sourceObject: commit.active.runtime.sourceObject, source: commit.active.runtime.source, generation: commit.active.runtime.generation, sourceHistoryObject: commit.active.runtime.sourceHistoryObject, activationDigest: commit.active.activation.digest, briefDigest: commit.active.session.briefDigest, candidateDigest: commit.active.artifact.candidateDigest, previewDigest: commit.active.artifact.previewDigest, decisionDigest: commit.active.decisionDigest, canvasWidth: commit.active.candidate.canvasWidth, canvasHeight: commit.active.candidate.canvasHeight };
  if (!consumeStudioEditorPublicationWitnessV1(input.editorWitness, input.reservation, binding)) { commit.state = 'revoked'; return null; }
  const receipt = parseStudioReceiptV1({ version: 'creative-studio-v1', kind: 'studio-receipt', briefDigest: binding.briefDigest, source: binding.source, candidateDigest: binding.candidateDigest, previewDigest: binding.previewDigest, decisionDigest: binding.decisionDigest, outcome: 'published' });
  if (!receipt) { commit.state = 'revoked'; return null; }
  commit.state = 'witnessed'; const receiptDigest = await digestCreativeStudioArtifactV1(receipt); if (!sameHistory(commit.active.runtime.readCurrentSource(), commit.active.runtime)) { commit.state = 'revoked'; return null; }
  const selected = parseCreativeStudioSessionV1({ ...commit.active.session, phase: 'selected', selectedCandidateDigest: binding.candidateDigest });
  if (!selected) { commit.state = 'revoked'; return null; }
  const token = Object.freeze({}) as StudioPublicationWitnessTokenV1; witnesses.set(token, { commit, receipt, receiptDigest, selectedSessionCanonical: canonicalCreativeStudioArtifactV1(selected), accepted: false, used: false }); return token;
}

export async function consumeStudioPublicationActivationV1(input: Readonly<{ token: StudioPublicationActivationTokenV1; activation: StudioPublicationActivationV1 }>): Promise<Readonly<{ code: 'published'; receipt: NonNullable<ReturnType<typeof parseStudioReceiptV1>>; witness: StudioPublicationWitnessTokenV1 }> | Readonly<{ code: 'activation-invalid' | 'activation-used' | 'activation-expired' | 'source-stale' | 'publish-failed' }>> {
  const capability = active.get(input.token); if (!capability) return Object.freeze({ code: 'activation-invalid' }); if (capability.used) return Object.freeze({ code: 'activation-used' });
  capability.used = true; const now = clockNow(capability.clock);
  if (!finite(now) || now >= capability.activation.expiresAtMs) return Object.freeze({ code: 'activation-expired' }); if (!sameRuntime(capability.runtime.readCurrentSource(), capability.runtime)) return Object.freeze({ code: 'source-stale' });
  const verified = await verifyStudioPublicationActivationV1(input.activation);
  if (!verified || verified.digest !== capability.activation.digest) return Object.freeze({ code: 'activation-invalid' });
  const afterVerify = clockNow(capability.clock); if (afterVerify === null || afterVerify >= capability.activation.expiresAtMs) return Object.freeze({ code: 'activation-expired' });
  if (!sameRuntime(capability.runtime.readCurrentSource(), capability.runtime)) return Object.freeze({ code: 'source-stale' });
  const commit = Object.freeze({}) as StudioPublicationCommitTokenV1; const commitState: Commit = { active: capability, state: 'offered' }; commits.set(commit, commitState);
  const binding: StudioEditorPublicationBindingV1 = Object.freeze({ commit, sourceObject: capability.runtime.sourceObject, source: Object.freeze({ ...capability.runtime.source }), generation: capability.runtime.generation, sourceHistoryObject: capability.runtime.sourceHistoryObject, activationDigest: capability.activation.digest, briefDigest: capability.session.briefDigest, candidateDigest: capability.artifact.candidateDigest, previewDigest: capability.artifact.previewDigest, decisionDigest: capability.decisionDigest, canvasWidth: capability.candidate.canvasWidth, canvasHeight: capability.candidate.canvasHeight });
  const reservation = reserveStudioEditorPublicationV1(binding);
  if (!reservation) { commitState.state = 'revoked'; return Object.freeze({ code: 'publish-failed' }); }
  // This closure is the sole materialization capability exposed to the adapter.
  // It cannot be recreated from DTOs, a reservation, or a parsed candidate.
  try {
    if (!claimStudioPublicationCommitV1(commit) || !sameHistory(capability.runtime.readCurrentSource(), capability.runtime) || !executeStudioCanvasExecutorV1(capability.executor, { runtime: capability.runtime, candidateDigest: capability.artifact.candidateDigest, previewDigest: capability.artifact.previewDigest })) { revokeStudioEditorPublicationReservationV1(reservation); commitState.state = 'revoked'; return Object.freeze({ code: 'publish-failed' }); }
    const editorWitness = settleStudioEditorPublicationV1(reservation);
    const witness = editorWitness ? await mintStudioPublicationWitnessV1({ commit, reservation, editorWitness }) : null;
    const result = witness && witnesses.get(witness);
    const afterPublish = clockNow(capability.clock); if (!result || result.commit.active !== capability || afterPublish === null || afterPublish >= capability.activation.expiresAtMs || !sameRuntime(capability.runtime.readCurrentSource(), capability.runtime)) { revokeStudioEditorPublicationReservationV1(reservation); commitState.state = 'revoked'; if (result) result.accepted = false; return Object.freeze({ code: 'publish-failed' }); }
    result.accepted = true; commitState.state = 'revoked';
    return Object.freeze({ code: 'published', receipt: result.receipt, witness });
  } catch { revokeStudioEditorPublicationReservationV1(reservation); commitState.state = 'revoked'; return Object.freeze({ code: 'publish-failed' }); }
}

/** Only this module can promote a checked private witness into a published session. */
export function completeStudioPublicationSessionV1(session: CreativeStudioSessionV1, witness: StudioPublicationWitnessTokenV1): CreativeStudioSessionV1 | null {
  const evidence = witnesses.get(witness); if (!evidence || !evidence.accepted || evidence.used) return null; evidence.used = true; const parsed = parseCreativeStudioSessionV1(session); if (!parsed || parsed.phase !== 'selected') return null;
  const receipt = evidence.receipt; if (parsed.briefDigest !== receipt.briefDigest || !sameSource(parsed.source, receipt.source) || parsed.selectedCandidateDigest !== receipt.candidateDigest || evidence.commit.active.session.generation !== parsed.generation || canonicalCreativeStudioArtifactV1(parsed) !== evidence.selectedSessionCanonical) return null;
  return parseCreativeStudioSessionV1({ ...parsed, phase: 'published', publishedReceiptDigest: evidence.receiptDigest });
}
