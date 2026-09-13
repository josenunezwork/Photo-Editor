/**
 * ADR 0087's short-lived, process-local Autopilot authority.
 *
 * These values deliberately have no parser or serializer.  A caller can hold
 * a grant/proof reference, but copied JSON and structurally similar objects
 * cannot acquire the private WeakMap state that makes it usable.
 */
import { automationCanonicalToolName } from '@/lib/automation/recipe/llmToolManifest';
import { automationToolCallFromUnknown, type AutomationToolCall } from '@/lib/automation/recipe/toolCalls';
import {
  AGENT_AUTOPILOT_MAX_ACTIVE_MS_V1,
  AGENT_AUTOPILOT_MAX_MUTATION_ATTEMPTS_V1,
  AGENT_AUTOPILOT_MAX_PROVIDER_REQUESTS_PER_TURN_V1,
  AGENT_AUTOPILOT_MAX_TURNS_V1,
  AGENT_AUTOPILOT_MAX_VISUAL_OBSERVATIONS_V1,
} from '@/lib/automation/agent/run/agentAutopilotLimits';
export { AGENT_AUTOPILOT_MAX_ACTIVE_MS_V1, AGENT_AUTOPILOT_MAX_MUTATION_ATTEMPTS_V1, AGENT_AUTOPILOT_MAX_PROVIDER_REQUESTS_PER_TURN_V1, AGENT_AUTOPILOT_MAX_TURNS_V1, AGENT_AUTOPILOT_MAX_VISUAL_OBSERVATIONS_V1 } from '@/lib/automation/agent/run/agentAutopilotLimits';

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
  /** An immutable local snapshot identity, never provider data. */
  readonly operationPolicySnapshot: object;
  readonly nowMs: number;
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
export interface AgentAutopilotCommittedSuccessorInputV1 {
  readonly runId: string;
  readonly executionEpoch: number;
  readonly nowMs: number;
  readonly proof: unknown;
  readonly predecessor: AgentAutopilotDocumentFenceV1;
  readonly successor: AgentAutopilotDocumentFenceV1;
  readonly successorObject: object;
  /** Opaque local receipt marker minted by `mint…WitnessV1` below. */
  readonly nativeCommitWitness: unknown;
}

type GrantState = Readonly<{
  input: AgentAutopilotTaskGrantInputV1;
  expiresAtMs: number;
  revoked: boolean;
  remainingMutations: number;
  remainingVisualObservations: number;
  providerRequests: ReadonlySet<string>;
}>;
type ProofState = Readonly<{
  grant: AgentAutopilotTaskGrantV1;
  canonicalCall: string;
  actionId: string;
  actionDigest: string;
  basedOnObservationDigest: string;
  consumed: boolean;
  advanced: boolean;
}>;
type CommitWitnessState = Readonly<{ grant: AgentAutopilotTaskGrantV1; proof: AgentAutopilotCallProofV1; successor: AgentAutopilotDocumentFenceV1; successorObject: object }>;

const grants = new WeakMap<object, GrantState>();
const proofs = new WeakMap<object, ProofState>();
const commitWitnesses = new WeakMap<object, CommitWitnessState>();

const AUTOPILOT_TOOL_NAMES = new Set([
  'gimpshop.get_status', 'gimpshop.inspect_image', 'gimpshop.inspect_rect',
  'gimpshop.set_layer_properties', 'gimpshop.add_adjustment', 'gimpshop.transform_layer',
  'gimpshop.revert_last_agent_change', 'gimpshop.resize_canvas', 'gimpshop.apply_portable_look',
  'gimpshop.add_text_layer', 'gimpshop.manage_effect', 'gimpshop.manage_selection',
  'gimpshop.manage_layer_stack', 'gimpshop.manage_layer_mask', 'gimpshop.transform_raster_layer',
]);
const MUTATING_TOOLS = new Set([...AUTOPILOT_TOOL_NAMES].filter((tool) => ![
  'gimpshop.get_status', 'gimpshop.inspect_image', 'gimpshop.inspect_rect',
].includes(tool)));

function validText(value: unknown, max = 256): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max;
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
function canonicalCall(value: unknown): string | null {
  const parsed = automationToolCallFromUnknown(value).toolCall;
  if (!parsed) return null;
  const name = automationCanonicalToolName(parsed.name);
  if (!AUTOPILOT_TOOL_NAMES.has(name)) return null;
  try {
    return JSON.stringify({ arguments: sortJson(parsed.arguments), name });
  } catch {
    return null;
  }
}
function sortJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortJson);
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) sorted[key] = sortJson(record[key]);
    return sorted;
  }
  if (typeof value === 'number' && !Number.isFinite(value)) throw new TypeError('Non-finite call argument.');
  return value;
}
function grantUsable(state: GrantState, input: AgentAutopilotCallProofInputV1): boolean {
  return !state.revoked && input.nowMs <= state.expiresAtMs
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
    || (input.providerRecipient !== null && !validText(input.providerRecipient)) || input.operationPolicySnapshot === null
    || input.outputDocumentObject === null || (input.sourceDocument === null) !== (input.sourceDocumentObject === null)) return null;
  const grant = Object.freeze({}) as AgentAutopilotTaskGrantV1;
  grants.set(grant, Object.freeze({ input: Object.freeze({ ...input, sourceDocument: input.sourceDocument === null ? null : cloneFence(input.sourceDocument), outputDocument: cloneFence(input.outputDocument) }), expiresAtMs: input.nowMs + AGENT_AUTOPILOT_MAX_ACTIVE_MS_V1, revoked: false, remainingMutations: AGENT_AUTOPILOT_MAX_MUTATION_ATTEMPTS_V1, remainingVisualObservations: AGENT_AUTOPILOT_MAX_VISUAL_OBSERVATIONS_V1, providerRequests: new Set<string>() }));
  return grant;
}

export function revokeAgentAutopilotTaskGrantV1(grant: unknown): void {
  if (typeof grant !== 'object' || grant === null) return;
  const state = grants.get(grant);
  if (state) grants.set(grant, Object.freeze({ ...state, revoked: true }));
}

export function deriveAgentAutopilotCallProofV1(grant: unknown, input: AgentAutopilotCallProofInputV1): AgentAutopilotCallProofV1 | null {
  if (typeof grant !== 'object' || grant === null) return null;
  const state = grants.get(grant); const canonical = canonicalCall(input.toolCall);
  if (!state || !canonical || !validProofIdentity(input) || !grantUsable(state, input)) return null;
  const parsed = JSON.parse(canonical) as { name: string };
  if (MUTATING_TOOLS.has(parsed.name) && state.remainingMutations <= 0) return null;
  const proof = Object.freeze({}) as AgentAutopilotCallProofV1;
  proofs.set(proof, Object.freeze({ grant: grant as AgentAutopilotTaskGrantV1, canonicalCall: canonical, actionId: input.actionId, actionDigest: input.actionDigest, basedOnObservationDigest: input.basedOnObservationDigest, consumed: false, advanced: false }));
  return proof;
}

/** Pure classifier hook. It cannot spend a proof, so previews remain repeatable. */
export function autopilotCallProofAdmitsGoalTermV1(proof: unknown, input: AgentAutopilotCallProofInputV1): boolean {
  if (typeof proof !== 'object' || proof === null) return false;
  const proofState = proofs.get(proof); const canonical = canonicalCall(input.toolCall);
  if (!proofState || proofState.consumed || proofState.canonicalCall !== canonical || !validProofIdentity(input)
    || proofState.actionId !== input.actionId || proofState.actionDigest !== input.actionDigest || proofState.basedOnObservationDigest !== input.basedOnObservationDigest) return false;
  const state = grants.get(proofState.grant);
  return state !== undefined && grantUsable(state, input);
}

/** Call only immediately before the exact native executor; it spends one attempt. */
export function consumeAgentAutopilotCallProofV1(proof: unknown, input: AgentAutopilotCallProofInputV1): boolean {
  if (!autopilotCallProofAdmitsGoalTermV1(proof, input) || typeof proof !== 'object' || proof === null) return false;
  const proofState = proofs.get(proof)!; const state = grants.get(proofState.grant)!;
  const name = (JSON.parse(proofState.canonicalCall) as { name: string }).name;
  if (MUTATING_TOOLS.has(name) && state.remainingMutations <= 0) return false;
  const mutations = MUTATING_TOOLS.has(name) ? state.remainingMutations - 1 : state.remainingMutations;
  proofs.set(proof, Object.freeze({ ...proofState, consumed: true }));
  grants.set(proofState.grant, Object.freeze({ ...state, remainingMutations: mutations }));
  return true;
}

/** Advances only from the exact consumed mutation and its local native receipt. */
export function mintAgentAutopilotCommittedSuccessorWitnessV1(grant: unknown, input: Omit<AgentAutopilotCommittedSuccessorInputV1, 'nativeCommitWitness'>): object | null {
  if (typeof grant !== 'object' || grant === null || typeof input.proof !== 'object' || input.proof === null) return null;
  const state = grants.get(grant); const proof = proofs.get(input.proof);
  if (!state || !proof || proof.grant !== grant || !proof.consumed || proof.advanced || !sameFence(state.input.outputDocument, input.predecessor)
    || !validFence(input.successor) || input.successor.id !== input.predecessor.id || input.successor.generation !== input.predecessor.generation || input.successor.revision <= input.predecessor.revision
    || !validText(input.runId) || input.runId !== state.input.runId || input.executionEpoch !== state.input.executionEpoch
    || input.nowMs > state.expiresAtMs || state.revoked || input.successorObject === null) return null;
  const name = (JSON.parse(proof.canonicalCall) as { name: string }).name;
  if (!MUTATING_TOOLS.has(name)) return null;
  const witness = Object.freeze({});
  commitWitnesses.set(witness, Object.freeze({ grant: grant as AgentAutopilotTaskGrantV1, proof: input.proof as AgentAutopilotCallProofV1, successor: cloneFence(input.successor), successorObject: input.successorObject }));
  return witness;
}

export function advanceAgentAutopilotCommittedSuccessorV1(grant: unknown, input: AgentAutopilotCommittedSuccessorInputV1): boolean {
  if (typeof grant !== 'object' || grant === null || typeof input.nativeCommitWitness !== 'object' || input.nativeCommitWitness === null || typeof input.proof !== 'object' || input.proof === null) return false;
  const state = grants.get(grant); const proof = proofs.get(input.proof); const witness = commitWitnesses.get(input.nativeCommitWitness);
  if (!state || !proof || !witness || state.revoked || input.nowMs > state.expiresAtMs
    || input.runId !== state.input.runId || input.executionEpoch !== state.input.executionEpoch
    || !sameFence(state.input.outputDocument, input.predecessor)
    || input.successor.id !== input.predecessor.id || input.successor.generation !== input.predecessor.generation
    || input.successor.revision <= input.predecessor.revision || witness.grant !== grant || witness.proof !== input.proof || proof.advanced
    || !sameFence(witness.successor, input.successor) || witness.successorObject !== input.successorObject) return false;
  proofs.set(input.proof, Object.freeze({ ...proof, advanced: true }));
  grants.set(grant, Object.freeze({ ...state, input: Object.freeze({ ...state.input, outputDocument: cloneFence(input.successor), outputDocumentObject: input.successorObject }) }));
  return true;
}

export function reserveAgentAutopilotProviderRequestV1(grant: unknown, input: Readonly<{ runId: string; executionEpoch: number; runSource: string; providerRecipient: string | null; operationPolicySnapshot: object; turn: number; request: number; nowMs: number }>): boolean {
  if (typeof grant !== 'object' || grant === null) return false;
  const state = grants.get(grant);
  if (!state || state.revoked || input.nowMs > state.expiresAtMs || input.runId !== state.input.runId || input.executionEpoch !== state.input.executionEpoch
    || input.runSource !== state.input.runSource || input.providerRecipient !== state.input.providerRecipient || input.operationPolicySnapshot !== state.input.operationPolicySnapshot
    || !Number.isSafeInteger(input.turn) || input.turn < 1 || input.turn > AGENT_AUTOPILOT_MAX_TURNS_V1
    || !Number.isSafeInteger(input.request) || input.request < 1 || input.request > AGENT_AUTOPILOT_MAX_PROVIDER_REQUESTS_PER_TURN_V1) return false;
  const key = `${input.turn}:${input.request}`;
  if (state.providerRequests.has(key)) return false;
  grants.set(grant, Object.freeze({ ...state, providerRequests: new Set([...state.providerRequests, key]) }));
  return true;
}

export function consumeAgentAutopilotVisualObservationV1(grant: unknown, input: Readonly<{ runId: string; executionEpoch: number; outputDocument: AgentAutopilotDocumentFenceV1; outputDocumentObject: object; nowMs: number }>): boolean {
  if (typeof grant !== 'object' || grant === null) return false;
  const state = grants.get(grant);
  if (!state || state.revoked || input.nowMs > state.expiresAtMs || input.runId !== state.input.runId || input.executionEpoch !== state.input.executionEpoch
    || input.outputDocumentObject !== state.input.outputDocumentObject || !sameFence(input.outputDocument, state.input.outputDocument) || state.remainingVisualObservations <= 0) return false;
  grants.set(grant, Object.freeze({ ...state, remainingVisualObservations: state.remainingVisualObservations - 1 }));
  return true;
}

export function agentAutopilotTaskGrantBudgetV1(grant: unknown, nowMs: number): Readonly<{ active: boolean; remainingMutations: number; remainingVisualObservations: number }> | null {
  if (typeof grant !== 'object' || grant === null) return null;
  const state = grants.get(grant); if (!state) return null;
  return Object.freeze({ active: !state.revoked && nowMs <= state.expiresAtMs, remainingMutations: state.remainingMutations, remainingVisualObservations: state.remainingVisualObservations });
}

/** Exposed only to make the exact proof boundary testable without leaking grant state. */
export function agentAutopilotCanonicalToolCallV1(value: unknown): AutomationToolCall | null {
  const parsed = automationToolCallFromUnknown(value).toolCall;
  if (!parsed) return null;
  const name = automationCanonicalToolName(parsed.name);
  return AUTOPILOT_TOOL_NAMES.has(name) ? { arguments: parsed.arguments, name } : null;
}
