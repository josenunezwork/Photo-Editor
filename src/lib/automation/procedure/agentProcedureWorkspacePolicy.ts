/**
 * Local admission and review data for imported reviewed procedures.
 *
 * This deliberately has no execution, persistence, provider, browser, or UI
 * authority. It turns the closed procedure kernel into a small, immutable audit
 * model that an Interactive Agent Run surface may show before it chooses whether
 * to provide any separate execution authority.
 */
// ADR 0022: reviewed procedures are unplanned admission — they keep the flat
// default mutation budget, never the plan-scoped wire ceiling.
import { AGENT_RUN_DEFAULT_BUDGET_V1 } from '@/lib/automation/agent/agentRunProtocol';
import { canonicalStableJson } from '@/lib/automation/agent/agentProtocolJson';
import {
  AGENT_PROCEDURE_REGISTRY,
  digestAgentProcedureV1,
  parseAgentProcedureV1,
  type AgentProcedureTool,
  type AgentProcedureV1,
} from './agentProcedure';

const DIGEST = /^[a-f0-9]{64}$/;
const INVALID_JSON = Symbol('invalid-json');

export type AgentProcedureWorkspacePolicyFailureCode =
  | 'invalid-json'
  | 'invalid-procedure'
  | 'mutation-budget-exceeded'
  | 'invalid-expected-digest'
  | 'digest-unavailable'
  | 'digest-mismatch';

export interface AgentProcedureWorkspaceAuditStepV1 {
  readonly number: number;
  readonly id: string;
  readonly title: string;
  /** Canonical closed-registry tool name; never an executor command. */
  readonly tool: AgentProcedureTool;
  /** Stable JSON representation of the parser-validated arguments. */
  readonly canonicalArgsJson: string;
  readonly target: Readonly<{
    readonly kind: 'none' | 'active-layer';
    /** An active layer is looked up afresh only if a future executor runs it. */
    readonly semantics: 'no-layer-target' | 'rebound-at-execution';
  }>;
  readonly sideEffect: 'read' | 'mutation';
}

export interface AgentProcedureWorkspaceAuditV1 {
  readonly title: string;
  readonly digest: string;
  readonly steps: readonly AgentProcedureWorkspaceAuditStepV1[];
  readonly mutationCount: number;
  readonly mutationBudget: number;
  readonly providerContacted: false;
  readonly durability: 'in-tab-only';
}

export type AgentProcedureWorkspacePolicyResultV1 =
  | Readonly<{
    readonly status: 'admitted';
    /** Parser-normalized data only; this carries no execution or persistence authority. */
    readonly procedure: AgentProcedureV1;
    readonly audit: AgentProcedureWorkspaceAuditV1;
  }>
  | Readonly<{ readonly status: 'rejected'; readonly code: AgentProcedureWorkspacePolicyFailureCode }>;

function freeze<T>(value: T): Readonly<T> {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

function rejected(code: AgentProcedureWorkspacePolicyFailureCode): AgentProcedureWorkspacePolicyResultV1 {
  return freeze({ status: 'rejected' as const, code });
}

function parseImportedProcedure(value: unknown): unknown | typeof INVALID_JSON {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return INVALID_JSON;
  }
}

/**
 * Parses an imported JSON string or data object, checks the Interactive Agent
 * Run's stricter four-mutation budget, and creates review-only audit data.
 *
 * `expectedDigest` is optional so a new local import can be fingerprinted; if
 * supplied, it must exactly match the digest computed from parser-normalized
 * procedure data.
 */
export async function admitAgentProcedureWorkspacePolicyV1(
  input: unknown,
  expectedDigest?: unknown,
): Promise<AgentProcedureWorkspacePolicyResultV1> {
  const imported = parseImportedProcedure(input);
  if (imported === INVALID_JSON) return rejected('invalid-json');

  const procedure = parseAgentProcedureV1(imported);
  if (!procedure) return rejected('invalid-procedure');

  const mutationCount = procedure.steps.filter((step) => AGENT_PROCEDURE_REGISTRY[step.tool].sideEffect === 'mutation').length;
  if (mutationCount > AGENT_RUN_DEFAULT_BUDGET_V1.maxMutations) return rejected('mutation-budget-exceeded');

  if (expectedDigest !== undefined && (typeof expectedDigest !== 'string' || !DIGEST.test(expectedDigest))) {
    return rejected('invalid-expected-digest');
  }

  let digest: string;
  try {
    digest = await digestAgentProcedureV1(procedure);
  } catch {
    return rejected('digest-unavailable');
  }
  if (expectedDigest !== undefined && expectedDigest !== digest) return rejected('digest-mismatch');

  const steps = procedure.steps.map((step, index) => freeze({
    number: index + 1,
    id: step.id,
    title: step.title,
    tool: step.tool,
    canonicalArgsJson: canonicalStableJson(step.args),
    target: freeze(step.target === 'active-layer'
      ? { kind: 'active-layer' as const, semantics: 'rebound-at-execution' as const }
      : { kind: 'none' as const, semantics: 'no-layer-target' as const }),
    sideEffect: AGENT_PROCEDURE_REGISTRY[step.tool].sideEffect === 'mutation' ? 'mutation' as const : 'read' as const,
  }));
  return freeze({
    status: 'admitted' as const,
    procedure,
    audit: freeze({
      title: procedure.title,
      digest,
      steps,
      mutationCount,
      mutationBudget: AGENT_RUN_DEFAULT_BUDGET_V1.maxMutations,
      providerContacted: false as const,
      durability: 'in-tab-only' as const,
    }),
  });
}
