/**
 * ADR 0087's short-lived, process-local Autopilot authority.
 *
 * These values deliberately have no parser or serializer.  A caller can hold
 * a grant/proof reference, but copied JSON and structurally similar objects
 * cannot acquire the private WeakMap state that makes it usable.
 */
import { automationCanonicalToolName } from '@/lib/automation/recipe/llmToolManifest';
import { automationToolCallFromUnknown, type AutomationToolCall } from '@/lib/automation/recipe/toolCalls';

export const AGENT_AUTOPILOT_MAX_TURNS_V1 = 24;
export const AGENT_AUTOPILOT_MAX_PROVIDER_REQUESTS_PER_TURN_V1 = 2;
export const AGENT_AUTOPILOT_MAX_MUTATION_ATTEMPTS_V1 = 8;
export const AGENT_AUTOPILOT_MAX_VISUAL_OBSERVATIONS_V1 = 12;
export const AGENT_AUTOPILOT_MAX_ACTIVE_MS_V1 = 6 * 60 * 1000;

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
  readonly outputDocument: AgentAutopilotDocumentFenceV1;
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
  readonly runSource: string;
  readonly providerRecipient: string | null;
  readonly operationPolicySnapshot: object;
  readonly nowMs: number;
  readonly toolCall: unknown;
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
  /** A local native executor receipt, never provider JSON. */
  readonly nativeCommitWitness: object;
}

type GrantState = Readonly<{
  input: AgentAutopilotTaskGrantInputV1;
  expiresAtMs: number;
  revoked: boolean;
  remainingMutations: number;
  remainingVisualObservations: number;
}>;
type ProofState = Readonly<{
  grant: AgentAutopilotTaskGrantV1;
  canonicalCall: string;
  consumed: boolean;
  advanced: boolean;
}>;

const grants = new WeakMap<object, GrantState>();
const proofs = new WeakMap<object, ProofState>();

const AUTOPILOT_TOOL_NAMES = new Set([
  'gimpshop.get_status', 'gimpshop.inspect_image', 'gimpshop.inspect_rect',
  'gimpshop.set_layer_properties', 'gimpshop.add_adjustment', 'gimpshop.transform_layer',
  'gimpshop.revert_last_agent_change', 'gimpshop.resize_canvas', 'gimpshop.apply_portable_look',
  'gimpshop.add_text_layer', 'gimpshop.manage_effect', 'gimpshop.manage_selection',
  'gimpshop.manage_layer_stack', 'gimpshop.manage_layer_mask', 'gimpshop.transform_raster_layer',
  'gimpshop.apply_recipe',
]);
const MUTATING_TOOLS = new Set([...AUTOPILOT_TOOL_NAMES].filter((tool) => ![
  'gimpshop.get_status', 'gimpshop.inspect_image', 'gimpshop.inspect_rect',
].includes(tool)));
const VISUAL_TOOLS = new Set(['gimpshop.inspect_image', 'gimpshop.inspect_rect']);

function validText(value: unknown, max = 256): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max;
}
function sameFence(a: AgentAutopilotDocumentFenceV1, b: AgentAutopilotDocumentFenceV1): boolean {
  return a.id === b.id && a.generation === b.generation && a.revision === b.revision;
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
    && input.runSource === state.input.runSource && input.providerRecipient === state.input.providerRecipient
    && input.operationPolicySnapshot === state.input.operationPolicySnapshot
    && sameFence(input.outputDocument, state.input.outputDocument);
}

export function createAgentAutopilotTaskGrantV1(input: AgentAutopilotTaskGrantInputV1): AgentAutopilotTaskGrantV1 | null {
  if (!validText(input.runId) || !validText(input.initialGoal, 4_000) || !validText(input.runSource)
    || !validFence(input.sourceDocument) || !validFence(input.outputDocument)
    || !Number.isSafeInteger(input.executionEpoch) || input.executionEpoch < 0
    || !Number.isSafeInteger(input.nowMs) || input.nowMs < 0
    || (input.providerRecipient !== null && !validText(input.providerRecipient)) || input.operationPolicySnapshot === null) return null;
  const grant = Object.freeze({}) as AgentAutopilotTaskGrantV1;
  grants.set(grant, Object.freeze({ input: Object.freeze({ ...input }), expiresAtMs: input.nowMs + AGENT_AUTOPILOT_MAX_ACTIVE_MS_V1, revoked: false, remainingMutations: AGENT_AUTOPILOT_MAX_MUTATION_ATTEMPTS_V1, remainingVisualObservations: AGENT_AUTOPILOT_MAX_VISUAL_OBSERVATIONS_V1 }));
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
  if (!state || !canonical || !grantUsable(state, input)) return null;
  const parsed = JSON.parse(canonical) as { name: string };
  if (MUTATING_TOOLS.has(parsed.name) && state.remainingMutations <= 0) return null;
  if (VISUAL_TOOLS.has(parsed.name) && state.remainingVisualObservations <= 0) return null;
  const proof = Object.freeze({}) as AgentAutopilotCallProofV1;
  proofs.set(proof, Object.freeze({ grant: grant as AgentAutopilotTaskGrantV1, canonicalCall: canonical, consumed: false, advanced: false }));
  return proof;
}

/** Pure classifier hook. It cannot spend a proof, so previews remain repeatable. */
export function autopilotCallProofAdmitsGoalTermV1(proof: unknown, input: AgentAutopilotCallProofInputV1): boolean {
  if (typeof proof !== 'object' || proof === null) return false;
  const proofState = proofs.get(proof); const canonical = canonicalCall(input.toolCall);
  if (!proofState || proofState.consumed || proofState.canonicalCall !== canonical) return false;
  const state = grants.get(proofState.grant);
  return state !== undefined && grantUsable(state, input);
}

/** Call only immediately before the exact native executor; it spends one attempt. */
export function consumeAgentAutopilotCallProofV1(proof: unknown, input: AgentAutopilotCallProofInputV1): boolean {
  if (!autopilotCallProofAdmitsGoalTermV1(proof, input) || typeof proof !== 'object' || proof === null) return false;
  const proofState = proofs.get(proof)!; const state = grants.get(proofState.grant)!;
  const name = (JSON.parse(proofState.canonicalCall) as { name: string }).name;
  const mutations = MUTATING_TOOLS.has(name) ? state.remainingMutations - 1 : state.remainingMutations;
  const visuals = VISUAL_TOOLS.has(name) ? state.remainingVisualObservations - 1 : state.remainingVisualObservations;
  proofs.set(proof, Object.freeze({ ...proofState, consumed: true }));
  grants.set(proofState.grant, Object.freeze({ ...state, remainingMutations: mutations, remainingVisualObservations: visuals }));
  return true;
}

/** Advances only from the exact consumed mutation and its local native receipt. */
export function advanceAgentAutopilotCommittedSuccessorV1(grant: unknown, input: AgentAutopilotCommittedSuccessorInputV1): boolean {
  if (typeof grant !== 'object' || grant === null || typeof input.proof !== 'object' || input.proof === null) return false;
  const state = grants.get(grant); const proof = proofs.get(input.proof);
  if (!state || !proof || proof.grant !== grant || !proof.consumed || proof.advanced || !sameFence(state.input.outputDocument, input.predecessor)
    || !validFence(input.successor) || input.successor.revision <= input.predecessor.revision
    || !validText(input.runId) || input.runId !== state.input.runId || input.executionEpoch !== state.input.executionEpoch
    || input.nowMs > state.expiresAtMs || state.revoked || input.nativeCommitWitness === null) return false;
  const name = (JSON.parse(proof.canonicalCall) as { name: string }).name;
  if (!MUTATING_TOOLS.has(name)) return false;
  proofs.set(input.proof, Object.freeze({ ...proof, advanced: true }));
  grants.set(grant, Object.freeze({ ...state, input: Object.freeze({ ...state.input, outputDocument: Object.freeze({ ...input.successor }) }) }));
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
