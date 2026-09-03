/** Review-only V2 import admission.  It deliberately grants no execution authority. */
// ADR 0022: reviewed procedures are unplanned admission — they keep the flat
// default mutation budget, never the plan-scoped wire ceiling.
import { AGENT_RUN_DEFAULT_BUDGET_V1 } from '@/lib/automation/agent/agentRunProtocol';
import { canonicalStableJson } from '@/lib/automation/agent/agentProtocolJson';
import { AGENT_PROCEDURE_V2_REGISTRY, MAX_AGENT_PROCEDURE_V2_JSON_BYTES, digestAgentProcedureV2, parseAgentProcedureV2, type AgentProcedureV2, type AgentProcedureV2Tool } from './agentProcedureV2';

const DIGEST = /^[a-f0-9]{64}$/;
const INVALID_JSON = Symbol('invalid-json');
export type AgentProcedureWorkspacePolicyFailureCodeV2 = 'invalid-json' | 'invalid-procedure' | 'mutation-budget-exceeded' | 'invalid-expected-digest' | 'digest-unavailable' | 'digest-mismatch';
export interface AgentProcedureWorkspaceAuditStepV2 { readonly number: number; readonly id: string; readonly title: string; readonly tool: AgentProcedureV2Tool; readonly canonicalArgsJson: string; readonly target: Readonly<{ readonly kind: 'none' | 'layer-role'; readonly targetRole?: string; readonly semantics: 'no-layer-target' | 'symbolic-role-only' }>; readonly sideEffect: 'read' | 'mutation'; }
export interface AgentProcedureWorkspaceAuditV2 { readonly title: string; readonly roles: readonly Readonly<{ readonly key: string; readonly label: string; readonly accepts: readonly string[] }>[]; readonly digest: string; readonly steps: readonly AgentProcedureWorkspaceAuditStepV2[]; readonly mutationCount: number; readonly mutationBudget: number; readonly providerContacted: false; readonly durability: 'in-tab-only'; }
export type AgentProcedureWorkspacePolicyResultV2 = Readonly<{ readonly status: 'admitted'; readonly procedure: AgentProcedureV2; readonly audit: AgentProcedureWorkspaceAuditV2 }> | Readonly<{ readonly status: 'rejected'; readonly code: AgentProcedureWorkspacePolicyFailureCodeV2 }>;
function freeze<T>(value: T): Readonly<T> {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    // Do not materialize ordinary child arrays with Object.values().  A hostile
    // Array.prototype numeric setter can otherwise observe/replace a child
    // before this boundary detaches the array.  Descriptor reads avoid getters
    // as well, so freezing stays a pure structural operation.
    const keys = Object.getOwnPropertyNames(value);
    for (let index = 0; index < keys.length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, keys[index]!);
      if (descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value')) freeze(descriptor.value);
    }
    if (Array.isArray(value)) Object.setPrototypeOf(value, null);
    Object.freeze(value);
  }
  return value;
}
function rejected(code: AgentProcedureWorkspacePolicyFailureCodeV2): AgentProcedureWorkspacePolicyResultV2 { return freeze({ status: 'rejected' as const, code }); }
function imported(value: unknown): unknown | typeof INVALID_JSON {
  if (typeof value !== 'string') return value;
  // Bound raw UTF-8 bytes *before* parsing. JSON whitespace and multibyte text
  // count too; parseAgentProcedureV2 separately bounds the canonical IR.
  if (value.length > MAX_AGENT_PROCEDURE_V2_JSON_BYTES) return INVALID_JSON;
  try { if (new TextEncoder().encode(value).byteLength > MAX_AGENT_PROCEDURE_V2_JSON_BYTES) return INVALID_JSON; } catch { return INVALID_JSON; }
  try { return JSON.parse(value) as unknown; } catch { return INVALID_JSON; }
}
export async function admitAgentProcedureWorkspacePolicyV2(input: unknown, expectedDigest?: unknown): Promise<AgentProcedureWorkspacePolicyResultV2> {
  const source = imported(input);
  if (source === INVALID_JSON) return rejected('invalid-json');
  const procedure = parseAgentProcedureV2(source);
  if (!procedure) return rejected('invalid-procedure');
  let mutationCount = 0;
  for (let index = 0; index < procedure.steps.length; index += 1) if (AGENT_PROCEDURE_V2_REGISTRY[procedure.steps[index]!.tool].sideEffect === 'mutation') mutationCount += 1;
  if (mutationCount > AGENT_RUN_DEFAULT_BUDGET_V1.maxMutations) return rejected('mutation-budget-exceeded');
  if (expectedDigest !== undefined && (typeof expectedDigest !== 'string' || !DIGEST.test(expectedDigest))) return rejected('invalid-expected-digest');
  let digest: string;
  try { digest = await digestAgentProcedureV2(procedure); } catch { return rejected('digest-unavailable'); }
  if (expectedDigest !== undefined && digest !== expectedDigest) return rejected('digest-mismatch');
  const steps: AgentProcedureWorkspaceAuditStepV2[] = [];
  Object.setPrototypeOf(steps, null);
  for (let index = 0; index < procedure.steps.length; index += 1) { const step = procedure.steps[index]!; steps[index] = freeze({ number: index + 1, id: step.id, title: step.title, tool: step.tool, canonicalArgsJson: canonicalStableJson(step.args), target: freeze(step.target ? { kind: 'layer-role' as const, targetRole: step.target.role, semantics: 'symbolic-role-only' as const } : { kind: 'none' as const, semantics: 'no-layer-target' as const }), sideEffect: AGENT_PROCEDURE_V2_REGISTRY[step.tool].sideEffect === 'mutation' ? 'mutation' as const : 'read' as const }); }
  const roles: AgentProcedureWorkspaceAuditV2['roles'][number][] = [];
  Object.setPrototypeOf(roles, null);
  for (let index = 0; index < procedure.roles.length; index += 1) { const role = procedure.roles[index]!; roles[index] = freeze({ key: role.key, label: role.label, accepts: role.accepts }); }
  return freeze({ status: 'admitted' as const, procedure, audit: freeze({ title: procedure.title, roles, digest, steps, mutationCount, mutationBudget: AGENT_RUN_DEFAULT_BUDGET_V1.maxMutations, providerContacted: false as const, durability: 'in-tab-only' as const }) });
}
