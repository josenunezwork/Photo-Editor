/**
 * Local, compiler-backed admission for Procedure V3.
 *
 * It parses and compiles a closed source document into an immutable audit, but
 * deliberately does not itself bind a symbolic role, render a preview,
 * execute a primitive, create a checkpoint/receipt/Job, or contact a provider.
 * The mounted workspace may use the admitted IR through the separate local V3
 * authority and interpreter.
 */
import { canonicalStableJson } from '@/lib/automation/agent/agentProtocolJson';
import {
  MAX_AGENT_PROCEDURE_V3_JSON_BYTES,
  compileAgentProcedureV3,
  parseAgentProcedureV3,
  type AgentProcedureV3,
  type AgentProcedureV3Instruction,
} from './agentProcedureV3';
import { admitsAgentProcedureIrExecutionPolicyV3 } from './agentProcedureExecutionPolicyV3';

const DIGEST = /^[a-f0-9]{64}$/;
const INVALID_JSON = Symbol('invalid-json');

export type AgentProcedureWorkspacePolicyFailureCodeV3 =
  | 'invalid-json'
  | 'invalid-procedure'
  | 'compilation-rejected'
  | 'mutation-budget-exceeded'
  | 'checkpoint-capacity-exceeded'
  | 'invalid-expected-digest'
  | 'digest-unavailable'
  | 'digest-mismatch';

export interface AgentProcedureWorkspaceAuditV3 {
  readonly title: string;
  /** Symbolic names are admission copy; bindings are minted separately. */
  readonly roles: readonly Readonly<{
    readonly key: string;
    readonly label: string;
    readonly accepts: readonly string[];
  }>[];
  /** Membership is symbolic role membership, never editor or project identifiers. */
  readonly targetSets: readonly Readonly<{
    readonly key: string;
    readonly label: string;
    readonly roles: readonly string[];
  }>[];
  readonly sourceDigest: string;
  readonly executionDigest: string;
  readonly sourceNodeCount: number;
  readonly expandedPrimitiveCount: number;
  readonly worstCasePrimitiveExecutions: number;
  readonly worstCaseMutations: number;
  readonly worstCaseInspections: number;
  readonly worstCaseAssertions: number;
  readonly worstCaseInstructions: number;
  /** The number of exact reviews needed; admission itself captures none. */
  readonly worstCaseReviews: number;
  readonly previewsCaptured: 0;
  readonly reviewPolicy:
    | 'after-every-mutation'
    | 'human-approved-checked-local-milestones';
  readonly assertionFailurePolicy: 'stop-for-review';
  /** Closed, canonical V2 primitives for audit rendering only. */
  readonly compiledSteps: readonly Readonly<{
    readonly id: string;
    readonly title: string;
    readonly tool: string;
    readonly canonicalArgsJson: string;
    readonly sourceNodeId: string;
    readonly kind: 'inspect' | 'call' | 'postcondition';
    readonly targetRole?: string;
    readonly foreachIterationRole?: string;
    readonly foreachIterationOrdinal?: number;
    readonly postconditionParentId?: string;
  }>[];
  readonly instructions: readonly AgentProcedureV3Instruction[];
  /** Provider-free, tab-local interpreter admission; never a Jobs authority. */
  readonly execution: 'local-only';
  readonly providerContacted: false;
  readonly durability: 'in-tab-only';
}

export type AgentProcedureWorkspacePolicyResultV3 =
  | Readonly<{
      readonly status: 'admitted';
      readonly procedure: AgentProcedureV3;
      readonly audit: AgentProcedureWorkspaceAuditV3;
    }>
  | Readonly<{
      readonly status: 'rejected';
      readonly code: AgentProcedureWorkspacePolicyFailureCodeV3;
    }>;

function freeze<T>(value: T): Readonly<T> {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    const names = Object.getOwnPropertyNames(value);
    for (let index = 0; index < names.length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, names[index]!);
      if (
        descriptor &&
        Object.prototype.hasOwnProperty.call(descriptor, 'value')
      )
        freeze(descriptor.value);
    }
    if (Array.isArray(value)) Object.setPrototypeOf(value, null);
    Object.freeze(value);
  }
  return value;
}
function rejected(
  code: AgentProcedureWorkspacePolicyFailureCodeV3,
): AgentProcedureWorkspacePolicyResultV3 {
  return freeze({ status: 'rejected' as const, code });
}
function imported(value: unknown): unknown | typeof INVALID_JSON {
  if (typeof value !== 'string') return value;
  if (value.length > MAX_AGENT_PROCEDURE_V3_JSON_BYTES) return INVALID_JSON;
  try {
    if (
      new TextEncoder().encode(value).byteLength >
      MAX_AGENT_PROCEDURE_V3_JSON_BYTES
    )
      return INVALID_JSON;
    return JSON.parse(value) as unknown;
  } catch {
    return INVALID_JSON;
  }
}

function hasClosedCheckedLocalCalls(
  compiled: NonNullable<Awaited<ReturnType<typeof compileAgentProcedureV3>>>,
): boolean {
  let calls = 0;
  const visit = (instructions: readonly AgentProcedureV3Instruction[]): boolean => {
    // Compiler-frozen arrays intentionally have a null prototype, so use
    // indexed access rather than the Array iterator.
    for (let index = 0; index < instructions.length; index += 1) {
      const step = instructions[index]!;
      if (step.kind === 'if' || step.kind === 'foreach') {
        if (!visit(step.thenInstructions ?? [])) return false;
        if (step.kind === 'if' && !visit(step.elseInstructions ?? [])) return false;
        continue;
      }
      // Compiled V3 call instructions are the fixed set_layer_properties
      // primitive; the IR deliberately does not carry a caller-selectable tool.
      if (step.kind !== 'call') continue;
    calls += 1;
    const args = step.args as Readonly<Record<string, unknown>>;
    const keys = Object.keys(args);
    if (keys.length !== 1 || (keys[0] !== 'visible' && keys[0] !== 'opacityBps'))
      return false;
    if (keys[0] === 'visible' && typeof args.visible !== 'boolean') return false;
    if (keys[0] === 'opacityBps' &&
      (!Number.isSafeInteger(args.opacityBps) || (args.opacityBps as number) < 0 || (args.opacityBps as number) > 10_000)) return false;
    }
    return true;
  };
  return visit(compiled.instructions) && calls > 0;
}

export async function admitAgentProcedureWorkspacePolicyV3(
  input: unknown,
  expectedDigest?: unknown,
): Promise<AgentProcedureWorkspacePolicyResultV3> {
  const source = imported(input);
  if (source === INVALID_JSON) return rejected('invalid-json');
  const procedure = parseAgentProcedureV3(source);
  if (!procedure) return rejected('invalid-procedure');
  if (
    expectedDigest !== undefined &&
    (typeof expectedDigest !== 'string' || !DIGEST.test(expectedDigest))
  )
    return rejected('invalid-expected-digest');

  let compiled: Awaited<ReturnType<typeof compileAgentProcedureV3>>;
  try {
    compiled = await compileAgentProcedureV3(procedure);
  } catch {
    return rejected('digest-unavailable');
  }
  // The compiler intentionally exposes a closed null outcome (for example,
  // unsafe expansion).  Do not pretend that is a hashing outage.
  if (!compiled) return rejected('compilation-rejected');
  // Procedure M is explicit and closed. Legacy after-every-mutation sources
  // retain the interactive-S cap; only the opt-in policy receives its 16-edit
  // admission envelope.
  const effectiveMilestonePolicy = procedure.policy.review === 'human-approved-checked-local-milestones' && hasClosedCheckedLocalCalls(compiled);
  const mutationCap = effectiveMilestonePolicy
    // Keep this paired with the closed procedure-m profile (16). The profile
    // registry is a discriminated union and intentionally does not expose a
    // common maxMutations field for every profile.
    ? 16
    : 4;
  if (compiled.budget.mutations > mutationCap)
    return rejected('mutation-budget-exceeded');
  if (!admitsAgentProcedureIrExecutionPolicyV3(compiled))
    return rejected('checkpoint-capacity-exceeded');
  if (expectedDigest !== undefined && compiled.sourceDigest !== expectedDigest)
    return rejected('digest-mismatch');

  const roles: AgentProcedureWorkspaceAuditV3['roles'][number][] = [];
  Object.setPrototypeOf(roles, null);
  for (let index = 0; index < compiled.roles.length; index += 1) {
    const role = compiled.roles[index]!;
    roles[index] = freeze({
      key: role.key,
      label: role.label,
      accepts: role.accepts,
    });
  }
  const targetSets: AgentProcedureWorkspaceAuditV3['targetSets'][number][] = [];
  Object.setPrototypeOf(targetSets, null);
  for (let index = 0; index < procedure.targetSets.length; index += 1) {
    const targetSet = procedure.targetSets[index]!;
    targetSets[index] = freeze({
      key: targetSet.key,
      label: targetSet.label,
      roles: targetSet.roles,
    });
  }
  const compiledSteps: AgentProcedureWorkspaceAuditV3['compiledSteps'][number][] =
    [];
  Object.setPrototypeOf(compiledSteps, null);
  for (let index = 0; index < compiled.primitiveTemplates.length; index += 1) {
    const step = compiled.primitiveTemplates[index]!;
    const link = compiled.primitiveLinks[index]!;
    compiledSteps[index] = freeze({
      id: step.id,
      title: step.title,
      tool: step.tool,
      canonicalArgsJson: canonicalStableJson(step.args),
      sourceNodeId: link.sourceNodeId,
      kind: link.kind,
      ...(link.targetRole ? { targetRole: link.targetRole } : {}),
      ...(link.foreachIterationRole
        ? { foreachIterationRole: link.foreachIterationRole }
        : {}),
      ...(link.foreachIterationOrdinal !== undefined
        ? { foreachIterationOrdinal: link.foreachIterationOrdinal }
        : {}),
      ...(link.postconditionParentId
        ? { postconditionParentId: link.postconditionParentId }
        : {}),
    });
  }
  // Legacy sources retain a review after every edit. Procedure M has an
  // explicit four-edit runtime span, so its final/terminal boundary is the
  // last span boundary rather than a fictional per-call review.
  const worstCaseReviews = 1 + (
    effectiveMilestonePolicy
      ? Math.ceil(compiled.budget.mutations / 4)
      : compiled.budget.mutations
  );
  return freeze({
    status: 'admitted' as const,
    procedure,
    audit: freeze({
      title: procedure.title,
      roles,
      targetSets,
      sourceDigest: compiled.sourceDigest,
      executionDigest: compiled.executionDigest,
      sourceNodeCount: compiled.budget.nodes,
      expandedPrimitiveCount: compiled.budget.primitiveTemplates,
      worstCasePrimitiveExecutions: compiled.budget.worstCaseExecutions,
      worstCaseMutations: compiled.budget.mutations,
      worstCaseInspections: compiled.budget.inspections,
      worstCaseAssertions: compiled.budget.assertions,
      worstCaseInstructions: compiled.budget.instructions,
      worstCaseReviews,
      previewsCaptured: 0 as const,
      reviewPolicy: effectiveMilestonePolicy
        ? 'human-approved-checked-local-milestones'
        : 'after-every-mutation',
      assertionFailurePolicy: procedure.policy.assertionFailure,
      compiledSteps,
      instructions: compiled.instructions,
      execution: 'local-only' as const,
      providerContacted: false as const,
      durability: 'in-tab-only' as const,
    }),
  });
}
