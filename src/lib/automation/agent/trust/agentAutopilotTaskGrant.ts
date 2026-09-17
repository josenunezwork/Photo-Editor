/**
 * ADR 0087's short-lived, process-local Autopilot authority.
 *
 * These values deliberately have no parser or serializer.  A caller can hold
 * a grant/proof reference, but copied JSON and structurally similar objects
 * cannot acquire the private WeakMap state that makes it usable.
 */
import { automationToolCallFromUnknown, type AutomationToolCall } from '@/lib/automation/recipe/toolCalls';
import { classifyAgentAutopilotCallDomainV1 } from './agentAutopilotCallDomain';
import { consumeAgentMutationCheckpointSuccessorV1, type AgentMutationCheckpoint } from '@/lib/automation/agent/run/agentMutationCheckpoint';
import type { Document } from '@/model/Document';
import {
  AGENT_AUTOPILOT_MAX_ACTIVE_MS_V1,
  AGENT_AUTOPILOT_MAX_MUTATION_ATTEMPTS_V1,
  AGENT_AUTOPILOT_MAX_PROVIDER_REQUESTS_PER_TURN_V1,
  AGENT_AUTOPILOT_MAX_TURNS_V1,
  AGENT_AUTOPILOT_MAX_VISUAL_OBSERVATIONS_V1,
} from '@/lib/automation/agent/run/agentAutopilotLimits';
export { AGENT_AUTOPILOT_MAX_ACTIVE_MS_V1, AGENT_AUTOPILOT_MAX_MUTATION_ATTEMPTS_V1, AGENT_AUTOPILOT_MAX_PROVIDER_REQUESTS_PER_TURN_V1, AGENT_AUTOPILOT_MAX_TURNS_V1, AGENT_AUTOPILOT_MAX_VISUAL_OBSERVATIONS_V1 } from '@/lib/automation/agent/run/agentAutopilotLimits';

/**
 * ADR 0088's declared consent rung, fixed at the mint and never widened after it.
 *
 * `task` alone admits the per-call exact-call proof. `each-mutation`,
 * `marked-region` and `checked-local` refuse it outright, because under those
 * three rungs a human gesture on an exact preview — not the model — is what
 * mints the authority to mutate. Per-rung ceilings live in
 * `run/agentAutopilotProofRuleCeilings.ts`.
 */
export type AgentAutopilotProofRuleV1 = 'task' | 'each-mutation' | 'marked-region' | 'checked-local';

/** The reason `deriveAgentAutopilotCallProofV1` refuses any grant but a `task` one. */
export const AGENT_AUTOPILOT_PROOF_RULE_REFUSAL_V1 = 'proof-rule-forbids-model-proof' as const;
export type AgentAutopilotProofRuleRefusalV1 = typeof AGENT_AUTOPILOT_PROOF_RULE_REFUSAL_V1;

/*
 * OAS M4 decision 10 (ADR 0088 § Closed grammar, amended 2026-09-16): the
 * model's exact-call proof is refused under `each-mutation` too, not only
 * under `marked-region` and `checked-local`.
 *
 * The reason is the same one that removed the other two: under `each-mutation`
 * a person witnesses and consents to an exact preview of every single
 * mutation, so the witness is already there and the per-call proof would be a
 * second, weaker one standing beside it. Rung 3's goal-language policy — the
 * reviewed run's own contract under ADR 0004 and 0024, unamended — is what
 * governs such a run, verbatim, and it is reached without this proof. Leaving
 * `each-mutation` in this set would have let a reviewed run's model
 * substitute a literal goal-language or value requirement it should never be
 * able to touch.
 *
 * `task` is alone here because it is the only rung with no human witness
 * inside the run: the whole consent was the one gesture at the intake, and the
 * exact-call proof is what stands in for the person afterwards.
 */
const AGENT_AUTOPILOT_MODEL_PROVABLE_RULES_V1: ReadonlySet<string> = new Set<AgentAutopilotProofRuleV1>(['task']);
const AGENT_AUTOPILOT_PROOF_RULES_V1: ReadonlySet<string> = new Set<AgentAutopilotProofRuleV1>(['task', 'each-mutation', 'marked-region', 'checked-local']);

export interface AgentAutopilotDocumentFenceV1 {
  readonly id: string;
  readonly generation: number;
  readonly revision: number;
}

export interface AgentAutopilotTaskGrantInputV1 {
  readonly runId: string;
  readonly executionEpoch: number;
  readonly initialGoal: string;
  readonly sourceDocument: AgentAutopilotDocumentFenceV1 | null;
  readonly sourceDocumentObject: object | null;
  readonly outputDocument: AgentAutopilotDocumentFenceV1;
  readonly outputDocumentObject: object;
  readonly runSource: string;
  readonly providerRecipient: string | null;
  /** Required: the caller declares the rung; there is no default to fall into. */
  readonly proofRule: AgentAutopilotProofRuleV1;
  readonly resolvedRoute?: AgentAutopilotResolvedRouteV1;
  /** An immutable local snapshot identity, never provider data. */
  readonly operationPolicySnapshot: object;
  readonly nowMs: number;
}
export interface AgentAutopilotResolvedRouteV1 {
  readonly source: string;
  readonly provider: string;
  readonly model: string;
  readonly profile: string;
  readonly recipient: string;
}
export interface AgentAutopilotProviderTurnReservationV1 { readonly __autopilotProviderTurnReservationV1: unique symbol; }

export interface AgentAutopilotCallProofInputV1 {
  readonly runId: string;
  readonly executionEpoch: number;
  readonly outputDocument: AgentAutopilotDocumentFenceV1;
  readonly outputDocumentObject: object;
  readonly initialGoal: string;
  readonly sourceDocument: AgentAutopilotDocumentFenceV1 | null;
  readonly sourceDocumentObject: object | null;
  readonly runSource: string;
  readonly providerRecipient: string | null;
  readonly operationPolicySnapshot: object;
  readonly nowMs: number;
  readonly toolCall: unknown;
  /** Exact provider response/action identity, checked again at consumption. */
  readonly actionId: string;
  readonly actionDigest: string;
  readonly basedOnObservationDigest: string;
}

/** Opaque: possession is insufficient without the matching private state. */
export interface AgentAutopilotTaskGrantV1 { readonly __autopilotTaskGrantV1: unique symbol; }
/** Opaque, exact-call and one-use only at the execution boundary. */
export interface AgentAutopilotCallProofV1 { readonly __autopilotCallProofV1: unique symbol; }
export interface AgentAutopilotCommittedSuccessorInputV1 {
  readonly runId: string;
  readonly executionEpoch: number;
  readonly nowMs: number;
  readonly proof: unknown;
  readonly predecessorObject: Document;
  readonly successorObject: Document;
  readonly checkpoint: AgentMutationCheckpoint | null;
  /** Runtime-observed generation for the checkpoint-proven successor object. */
  readonly successorGeneration: number;
}

type GrantState = Readonly<{
  input: AgentAutopilotTaskGrantInputV1;
  expiresAtMs: number;
  revoked: boolean;
  remainingMutations: number;
  remainingVisualObservations: number;
  providerRequests: ReadonlySet<string>;
  providerTurns: ReadonlySet<number>;
  pendingProviderTurn: object | null;
  reservedProofs: ReadonlySet<string>;
}>;
type ProviderTurnState = Readonly<{ grant: AgentAutopilotTaskGrantV1; turn: number; settled: boolean }>;
type ProofState = Readonly<{
  grant: AgentAutopilotTaskGrantV1;
  canonicalCall: string;
  name: string;
  mutating: boolean;
  actionId: string;
  actionDigest: string;
  basedOnObservationDigest: string;
  consumed: boolean;
  advanced: boolean;
}>;

const grants = new WeakMap<object, GrantState>();
const proofs = new WeakMap<object, ProofState>();
const providerTurns = new WeakMap<object, ProviderTurnState>();

function validText(value: unknown, max = 256): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max;
}
function validNow(value: unknown, startMs: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= startMs;
}
function validRoute(value: AgentAutopilotResolvedRouteV1 | undefined): value is AgentAutopilotResolvedRouteV1 {
  return value !== undefined && Object.isFrozen(value) && validText(value.source) && validText(value.provider) && validText(value.model) && validText(value.profile) && validText(value.recipient);
}
function sameFence(a: AgentAutopilotDocumentFenceV1, b: AgentAutopilotDocumentFenceV1): boolean {
  return a.id === b.id && a.generation === b.generation && a.revision === b.revision;
}
function cloneFence(value: AgentAutopilotDocumentFenceV1): AgentAutopilotDocumentFenceV1 {
  return Object.freeze({ generation: value.generation, id: value.id, revision: value.revision });
}
function validFence(value: AgentAutopilotDocumentFenceV1 | null): boolean {
  return value === null || (validText(value.id) && Number.isSafeInteger(value.generation) && value.generation >= 0
    && Number.isSafeInteger(value.revision) && value.revision >= 0);
}
function grantUsable(state: GrantState, input: AgentAutopilotCallProofInputV1): boolean {
  return !state.revoked && validNow(input.nowMs, state.input.nowMs) && input.nowMs <= state.expiresAtMs
    && input.runId === state.input.runId && input.executionEpoch === state.input.executionEpoch
    && input.initialGoal === state.input.initialGoal && input.runSource === state.input.runSource && input.providerRecipient === state.input.providerRecipient
    && input.operationPolicySnapshot === state.input.operationPolicySnapshot
    && input.sourceDocumentObject === state.input.sourceDocumentObject
    && (input.sourceDocument === null && state.input.sourceDocument === null || input.sourceDocument !== null && state.input.sourceDocument !== null && sameFence(input.sourceDocument, state.input.sourceDocument))
    && input.outputDocumentObject === state.input.outputDocumentObject && sameFence(input.outputDocument, state.input.outputDocument);
}
function validProofIdentity(input: AgentAutopilotCallProofInputV1): boolean {
  return validText(input.actionId) && validText(input.actionDigest, 256) && validText(input.basedOnObservationDigest, 256);
}

export function createAgentAutopilotTaskGrantV1(input: AgentAutopilotTaskGrantInputV1): AgentAutopilotTaskGrantV1 | null {
  if (!validText(input.runId) || !validText(input.initialGoal, 4_000) || !validText(input.runSource)
    || !validFence(input.sourceDocument) || !validFence(input.outputDocument)
    || !Number.isSafeInteger(input.executionEpoch) || input.executionEpoch < 0
    || !Number.isSafeInteger(input.nowMs) || input.nowMs < 0
    || !AGENT_AUTOPILOT_PROOF_RULES_V1.has(input.proofRule)
    || (input.providerRecipient !== null && !validText(input.providerRecipient)) || input.operationPolicySnapshot === null || !Object.isFrozen(input.operationPolicySnapshot)
    || input.outputDocumentObject === null || (input.sourceDocument === null) !== (input.sourceDocumentObject === null)) return null;
  if (input.sourceDocumentObject !== null && (input.sourceDocumentObject === input.outputDocumentObject || input.sourceDocument?.id === input.outputDocument.id)) return null;
  const grant = Object.freeze({}) as AgentAutopilotTaskGrantV1;
  if (input.resolvedRoute !== undefined && !validRoute(input.resolvedRoute)) return null;
  grants.set(grant, Object.freeze({ input: Object.freeze({ ...input, sourceDocument: input.sourceDocument === null ? null : cloneFence(input.sourceDocument), outputDocument: cloneFence(input.outputDocument) }), expiresAtMs: input.nowMs + AGENT_AUTOPILOT_MAX_ACTIVE_MS_V1, revoked: false, remainingMutations: AGENT_AUTOPILOT_MAX_MUTATION_ATTEMPTS_V1, remainingVisualObservations: AGENT_AUTOPILOT_MAX_VISUAL_OBSERVATIONS_V1, providerRequests: new Set<string>(), providerTurns: new Set<number>(), pendingProviderTurn: null, reservedProofs: new Set<string>() }));
  return grant;
}

export function revokeAgentAutopilotTaskGrantV1(grant: unknown): void {
  if (typeof grant !== 'object' || grant === null) return;
  const state = grants.get(grant);
  if (state) grants.set(grant, Object.freeze({ ...state, revoked: true }));
}

/**
 * ADR 0088 invariant 1: under `each-mutation`, `marked-region` and
 * `checked-local` the authority to mutate is minted by a human gesture on an
 * exact preview, so the model's exact-call proof is refused outright rather
 * than narrowed. Returns null only for a live grant whose rung admits a
 * model-derived proof — `task`, and only `task` — and anything else, including
 * an object that is not a grant, reads as the refusal.
 */
export function agentAutopilotCallProofRefusalV1(grant: unknown): AgentAutopilotProofRuleRefusalV1 | null {
  const state = typeof grant === 'object' && grant !== null ? grants.get(grant) : undefined;
  return state !== undefined && AGENT_AUTOPILOT_MODEL_PROVABLE_RULES_V1.has(state.input.proofRule) ? null : AGENT_AUTOPILOT_PROOF_RULE_REFUSAL_V1;
}

export function deriveAgentAutopilotCallProofV1(grant: unknown, input: AgentAutopilotCallProofInputV1): AgentAutopilotCallProofV1 | null {
  if (typeof grant !== 'object' || grant === null) return null;
  const state = grants.get(grant); const domain = classifyAgentAutopilotCallDomainV1(input.toolCall);
  if (!state || !domain || !validProofIdentity(input) || !grantUsable(state, input)) return null;
  if (agentAutopilotCallProofRefusalV1(grant) !== null) return null;
  const canonical = domain.canonicalCall;
  const reservation = `${input.actionId}:${input.actionDigest}:${input.basedOnObservationDigest}:${canonical}`;
  if (state.reservedProofs.has(reservation)) return null;
  if (domain.mutating && state.remainingMutations <= 0) return null;
  const proof = Object.freeze({}) as AgentAutopilotCallProofV1;
  proofs.set(proof, Object.freeze({ grant: grant as AgentAutopilotTaskGrantV1, canonicalCall: canonical, name: JSON.parse(canonical).name as string, mutating: domain.mutating, actionId: input.actionId, actionDigest: input.actionDigest, basedOnObservationDigest: input.basedOnObservationDigest, consumed: false, advanced: false }));
  grants.set(grant, Object.freeze({ ...state, reservedProofs: new Set([...state.reservedProofs, reservation]) }));
  return proof;
}

/** Pure classifier hook. It cannot spend a proof, so previews remain repeatable. */
export function autopilotCallProofAdmitsGoalTermV1(proof: unknown, input: AgentAutopilotCallProofInputV1): boolean {
  if (typeof proof !== 'object' || proof === null) return false;
  const proofState = proofs.get(proof); const domain = classifyAgentAutopilotCallDomainV1(input.toolCall); const canonical = domain?.canonicalCall ?? null;
  if (!proofState || proofState.consumed || proofState.canonicalCall !== canonical || !validProofIdentity(input)
    || proofState.actionId !== input.actionId || proofState.actionDigest !== input.actionDigest || proofState.basedOnObservationDigest !== input.basedOnObservationDigest) return false;
  const state = grants.get(proofState.grant);
  return state !== undefined && grantUsable(state, input);
}

/** Call only immediately before the exact native executor; it spends one attempt. */
export function consumeAgentAutopilotCallProofV1(proof: unknown, input: AgentAutopilotCallProofInputV1): boolean {
  if (!autopilotCallProofAdmitsGoalTermV1(proof, input) || typeof proof !== 'object' || proof === null) return false;
  const proofState = proofs.get(proof)!; const state = grants.get(proofState.grant)!;
  const domain = classifyAgentAutopilotCallDomainV1(input.toolCall);
  if (!domain || domain.mutating && state.remainingMutations <= 0) return false;
  const mutations = domain.mutating ? state.remainingMutations - 1 : state.remainingMutations;
  proofs.set(proof, Object.freeze({ ...proofState, consumed: true }));
  grants.set(proofState.grant, Object.freeze({ ...state, remainingMutations: mutations }));
  return true;
}

export function advanceAgentAutopilotCommittedSuccessorV1(grant: unknown, input: AgentAutopilotCommittedSuccessorInputV1): boolean {
  if (typeof grant !== 'object' || grant === null || typeof input.proof !== 'object' || input.proof === null) return false;
  const state = grants.get(grant); const proof = proofs.get(input.proof);
  const direction = proof?.name === 'gimpshop.revert_last_agent_change' ? 'revert' as const : 'forward' as const;
  const reject = (): boolean => { if (state && proof?.grant === grant && proof.consumed) grants.set(grant, Object.freeze({ ...state, revoked: true })); return false; };
  if (!state || !proof || state.revoked || !validNow(input.nowMs, state.input.nowMs) || input.nowMs > state.expiresAtMs || input.runId !== state.input.runId || input.executionEpoch !== state.input.executionEpoch
    || !proof.mutating || !Number.isSafeInteger(input.successorGeneration) || input.successorGeneration < 0 || state.input.outputDocumentObject !== input.predecessorObject || input.predecessorObject.id !== state.input.outputDocument.id || input.predecessorObject.revision !== state.input.outputDocument.revision
    || proof.grant !== grant || !proof.consumed || proof.advanced) return reject();
  try {
    if (!consumeAgentMutationCheckpointSuccessorV1(input.checkpoint, { afterDocument: input.successorObject, beforeDocument: input.predecessorObject, direction, expectedActionDigest: direction === 'forward' ? proof.actionDigest : undefined })) return reject();
  } catch { return reject(); }
  proofs.set(input.proof, Object.freeze({ ...proof, advanced: true }));
  grants.set(grant, Object.freeze({ ...state, input: Object.freeze({ ...state.input, outputDocument: Object.freeze({ id: input.successorObject.id, generation: input.successorGeneration, revision: input.successorObject.revision }), outputDocumentObject: input.successorObject }) }));
  return true;
}

/*
 * OAS M4 item 8a (ADR 0088 invariant 2) — the turn a run spends on a model is
 * reserved HERE, so this is where the rung is checked.
 *
 * M3 fenced the same property one caller up, at the site that arms the initial
 * dispatch (`agentRunStepsDispatchSuppressionV1`). Its audit found that fence
 * positional: it holds only because the other sites that arm a dispatch happen
 * to run downstream of it, which is a fact about today's ordering rather than
 * about the code. This predicate makes the property structural instead. A grant
 * whose declared rung is not `task` cannot reserve a provider request or a
 * provider turn at all, whatever path reached the reservation, and the refusal
 * is taken before either function writes anything back into the grant's state —
 * so nothing is spent and nothing is refunded (invariant 2: "a pause consumes
 * no turn, request, observation or mutation attempt").
 *
 * It is the same fact `AGENT_AUTOPILOT_MODEL_PROVABLE_RULES_V1` states one
 * screen up and deliberately a second, independent expression of it: that set
 * decides whether the MODEL's call may be proved, and this one decides whether
 * a turn may be bought at all. M1's proof refusal stays the backstop behind
 * both.
 */
function providerTurnAdmittedByRungV1(state: Readonly<{ input: Readonly<{ proofRule: AgentAutopilotProofRuleV1 }> }>): boolean {
  return state.input.proofRule === 'task';
}

/**
 * OAS M4 (root's decision-16 note i) — WHAT A REFUSED PROVIDER TURN MEANS.
 *
 * `reserveAgentAutopilotProviderTurnV1` answers `null` for two unrelated
 * reasons, and the run's terminal outcome must say which one happened:
 *
 *   • the grant is `task` and one of its ceilings is spent, or its identity no
 *     longer matches the run asking — the run reached its fixed task limit, and
 *     `'budget'` is the honest ADR 0087 terminal for it;
 *   • the grant's declared rung is not `task`, so `providerTurnAdmittedByRungV1`
 *     refused it before anything was spent. Nothing was exhausted: this run has
 *     NO model turn at all, by construction, and reporting a budget would tell
 *     the person they ran out of something they never had. `'unsupported'` is
 *     the terminal M3 already uses for "there is no model turn to fall back to"
 *     when a steps surface cannot mount, and this is the same fact one fence
 *     later.
 *
 * It takes the rule the host DECLARED at the minting site for the same reason
 * `agentRunStepsDispatchSuppressionV1` does: a grant is an opaque branded token
 * with no readable field. `null` — no rung declared, so no Autopilot task — is
 * read as `'budget'`, the outcome that site reported before this rule existed.
 */
export function agentAutopilotProviderTurnRefusalOutcomeV1(
  declaredProofRule: AgentAutopilotProofRuleV1 | null,
): 'budget' | 'unsupported' {
  return declaredProofRule === null || declaredProofRule === 'task'
    ? 'budget'
    : 'unsupported';
}

export function reserveAgentAutopilotProviderRequestV1(grant: unknown, input: Readonly<{ runId: string; executionEpoch: number; runSource: string; providerRecipient: string | null; operationPolicySnapshot: object; turn: number; request: number; nowMs: number }>): boolean {
  if (typeof grant !== 'object' || grant === null) return false;
  const state = grants.get(grant);
  if (state && !providerTurnAdmittedByRungV1(state)) return false;
  if (!state || state.revoked || !validNow(input.nowMs, state.input.nowMs) || input.nowMs > state.expiresAtMs || input.runId !== state.input.runId || input.executionEpoch !== state.input.executionEpoch
    || input.runSource !== state.input.runSource || input.providerRecipient !== state.input.providerRecipient || input.operationPolicySnapshot !== state.input.operationPolicySnapshot
    || !Number.isSafeInteger(input.turn) || input.turn < 1 || input.turn > AGENT_AUTOPILOT_MAX_TURNS_V1
    || !Number.isSafeInteger(input.request) || input.request < 1 || input.request > AGENT_AUTOPILOT_MAX_PROVIDER_REQUESTS_PER_TURN_V1) return false;
  const key = `${input.turn}:${input.request}`;
  if (state.providerRequests.has(key)) return false;
  grants.set(grant, Object.freeze({ ...state, providerRequests: new Set([...state.providerRequests, key]) }));
  return true;
}

/** Reserves a whole provider turn (at most two attempts) before transport. */
export function reserveAgentAutopilotProviderTurnV1(grant: unknown, input: Readonly<{ runId: string; executionEpoch: number; route: AgentAutopilotResolvedRouteV1; turn: number; nowMs: number }>): AgentAutopilotProviderTurnReservationV1 | null {
  if (typeof grant !== 'object' || grant === null) return null;
  const state = grants.get(grant);
  // See `providerTurnAdmittedByRungV1`: refused before a turn number is taken.
  if (state && !providerTurnAdmittedByRungV1(state)) return null;
  if (!state || state.revoked || !validNow(input.nowMs, state.input.nowMs) || input.nowMs > state.expiresAtMs || !validRoute(input.route)
    || state.input.resolvedRoute === undefined || JSON.stringify(input.route) !== JSON.stringify(state.input.resolvedRoute)
    || input.runId !== state.input.runId || input.executionEpoch !== state.input.executionEpoch
    || !Number.isSafeInteger(input.turn) || input.turn < 1 || input.turn > AGENT_AUTOPILOT_MAX_TURNS_V1
    || state.pendingProviderTurn !== null || state.providerTurns.has(input.turn) || input.turn !== state.providerTurns.size + 1) return null;
  const reservation = Object.freeze({}) as AgentAutopilotProviderTurnReservationV1;
  providerTurns.set(reservation, Object.freeze({ grant: grant as AgentAutopilotTaskGrantV1, turn: input.turn, settled: false }));
  grants.set(grant, Object.freeze({ ...state, providerTurns: new Set([...state.providerTurns, input.turn]), pendingProviderTurn: reservation }));
  return reservation;
}

/** Settles once. Unknown count spends the conservative upper bound and revokes the task. */
export function settleAgentAutopilotProviderTurnV1(reservation: unknown, actualRequests: 0 | 1 | 2 | 'unknown'): Readonly<{ observedRequests: number | null; chargedRequests: number; terminal: boolean }> | null {
  if (typeof reservation !== 'object' || reservation === null) return null;
  const turn = providerTurns.get(reservation); if (!turn || turn.settled) return null;
  const state = grants.get(turn.grant); if (!state || state.pendingProviderTurn !== reservation) return null;
  const terminal = actualRequests === 'unknown';
  providerTurns.set(reservation, Object.freeze({ ...turn, settled: true }));
  grants.set(turn.grant, Object.freeze({ ...state, pendingProviderTurn: null, revoked: terminal || state.revoked }));
  return Object.freeze({ observedRequests: terminal ? null : actualRequests, chargedRequests: terminal ? AGENT_AUTOPILOT_MAX_PROVIDER_REQUESTS_PER_TURN_V1 : actualRequests, terminal });
}

export function consumeAgentAutopilotVisualObservationV1(grant: unknown, input: Readonly<{ runId: string; executionEpoch: number; outputDocument: AgentAutopilotDocumentFenceV1; outputDocumentObject: object; nowMs: number }>): boolean {
  if (typeof grant !== 'object' || grant === null) return false;
  const state = grants.get(grant);
  if (!state || state.revoked || !validNow(input.nowMs, state.input.nowMs) || input.nowMs > state.expiresAtMs || input.runId !== state.input.runId || input.executionEpoch !== state.input.executionEpoch
    || input.outputDocumentObject !== state.input.outputDocumentObject || !sameFence(input.outputDocument, state.input.outputDocument) || state.remainingVisualObservations <= 0) return false;
  grants.set(grant, Object.freeze({ ...state, remainingVisualObservations: state.remainingVisualObservations - 1 }));
  return true;
}

export function agentAutopilotTaskGrantBudgetV1(grant: unknown, nowMs: number): Readonly<{ active: boolean; remainingMutations: number; remainingVisualObservations: number }> | null {
  if (typeof grant !== 'object' || grant === null) return null;
  const state = grants.get(grant); if (!state) return null;
  return Object.freeze({ active: !state.revoked && validNow(nowMs, state.input.nowMs) && nowMs <= state.expiresAtMs, remainingMutations: state.remainingMutations, remainingVisualObservations: state.remainingVisualObservations });
}

/** Exposed only to make the exact proof boundary testable without leaking grant state. */
export function agentAutopilotCanonicalToolCallV1(value: unknown): AutomationToolCall | null {
  const domain = classifyAgentAutopilotCallDomainV1(value);
  const parsed = automationToolCallFromUnknown(value).toolCall;
  if (!domain || !parsed) return null;
  return { arguments: parsed.arguments, name: JSON.parse(domain.canonicalCall).name as string };
}
