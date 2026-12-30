import { classifyAgentAutopilotCallDomainV1 } from './agentAutopilotCallDomain';
import {
  AGENT_AUTOPILOT_MAX_ACTIVE_MS_V1,
  AGENT_AUTOPILOT_MAX_MUTATION_ATTEMPTS_V1,
  AGENT_AUTOPILOT_MAX_VISUAL_OBSERVATIONS_V1,
} from '@/lib/automation/agent/run/agentAutopilotLimits';

/**
 * The declared consent rung, fixed at the mint and never widened after it.
 *
 * `task` alone admits the per-call exact-call proof. `each-mutation`,
 * `marked-region` and `checked-local` refuse it outright, because under those
 * three rungs a human gesture on an exact preview — not the model — is what
 * mints the authority to mutate.
 */
export type AgentAutopilotProofRuleV1 = 'task' | 'each-mutation' | 'marked-region' | 'checked-local';

/** The reason `deriveAgentAutopilotCallProofV1` refuses any grant but a `task` one. */
export const AGENT_AUTOPILOT_PROOF_RULE_REFUSAL_V1 = 'proof-rule-forbids-model-proof' as const;
export type AgentAutopilotProofRuleRefusalV1 = typeof AGENT_AUTOPILOT_PROOF_RULE_REFUSAL_V1;

/*
 * The model's exact-call proof is refused under `each-mutation` too, not only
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

/**
 * Under `each-mutation`, `marked-region` and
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
