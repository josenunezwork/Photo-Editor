/**
 * Provenance manifest for an admitted Procedure V3 document, plus the advisory
 * diff of that manifest against the importer's own operation policy.
 *
 * Both exports are pure, synchronous projections. The manifest is computed
 * from the admitted procedure and its compiler-backed audit — never from any
 * claim a file makes about itself — and copies digests rather than recomputing
 * them. Nothing here touches storage, the clock, the DOM, `crypto`, or the
 * wire; nothing gates, defers, or grants anything (the V3 workspace's own
 * per-mutation review remains the only gate).
 *
 * House rule (see `src/ui/automation/reviewedProcedure/reviewedProcedureArrays.ts`): the audit
 * freezes its arrays with a **null prototype**, so no `Array.prototype`
 * instance method may be called on `procedure.*` or `audit.*` values — a
 * `.map()` here does not merely break a convention, it throws. Every loop in
 * this module is hand-rolled, and every output array is built through a
 * null-prototype window, restored, and frozen.
 */
import {
  AGENT_TOOL_NAMES,
  type AgentToolNameV1,
} from '@/lib/automation/agent/capability/agentToolNames';
import { agentToolSurfaceV1 } from '@/lib/automation/agent/agentToolSurface';
import {
  AGENT_OPERATION_CLASS_IDS_V1,
  type AgentOperationClassV1,
} from '@/lib/automation/agent/operation/agentOperationAllowlist';
import { AGENT_LAYER_BLEND_MODE_IDS } from '@/lib/automation/agent/agentDocumentGraph';
import type {
  AgentOperationPolicyResolutionV1,
  AgentOperationPolicyStateV1,
} from '@/lib/automation/agent/operation/agentOperationPolicy';
import type {
  AgentProcedureV3,
  AgentProcedureV3Node,
} from './agentProcedureV3';
import type { AgentProcedureWorkspaceAuditV3 } from './agentProcedureWorkspacePolicyV3';

export const AGENT_PROCEDURE_PROVENANCE_VERSION =
  'agent-procedure-provenance-v1' as const;

/**
 * The closed V3 role-acceptance kinds, in the declaration order of
 * `agentProcedureV3.ts`'s `LAYER_TYPES` (which is not exported). Iterated for
 * deterministic membership order; never sorted.
 */
const ROLE_ACCEPT_KINDS = Object.freeze([
  'raster',
  'text',
  'group',
  'adjustment',
] as const);

export interface AgentProcedureProvenanceManifestV1 {
  readonly version: typeof AGENT_PROCEDURE_PROVENANCE_VERSION;
  readonly sourceDigest: string;
  readonly executionDigest: string;
  /** `AGENT_TOOL_NAMES` declaration order, never sorted. */
  readonly tools: readonly AgentToolNameV1[];
  /** `AGENT_OPERATION_CLASS_IDS_V1` declaration order, never sorted. */
  readonly capabilityClasses: readonly AgentOperationClassV1[];
  /** From the tool table's `sideEffect`, never from a tool-name spelling. */
  readonly mutating: boolean;
  readonly worstCase: Readonly<{
    readonly executions: number;
    readonly mutations: number;
    readonly inspections: number;
    readonly assertions: number;
    readonly reviews: number;
    readonly instructions: number;
  }>;
  readonly reviewPolicy: AgentProcedureWorkspaceAuditV3['reviewPolicy'];
  readonly assertionFailurePolicy: AgentProcedureWorkspaceAuditV3['assertionFailurePolicy'];
  /** Union of symbolic role acceptance kinds; closed-constant order. */
  readonly roleAccepts: readonly string[];
  readonly parameterRanges: Readonly<{
    readonly opacityBps: Readonly<{
      readonly min: number;
      readonly max: number;
    }> | null;
    /** `AGENT_LAYER_BLEND_MODE_IDS` declaration order. */
    readonly blendModes: readonly string[];
    /** `[]` | `[false]` | `[true]` | `[false, true]`. */
    readonly visible: readonly boolean[];
  }>;
  /**
   * Every human-authored string that travels with an export, in document
   * order: procedure title, role labels, target-set labels, step titles. An
   * inventory to be shown, not a privacy guarantee.
   */
  readonly humanAuthoredText: readonly string[];
}

/**
 * Builds an output array without letting a poisoned numeric
 * `Array.prototype` setter observe the writes, then restores the ordinary
 * prototype and freezes. Mirrors `mapReviewedProcedureArray` (UI-side), which
 * this lib module cannot import without inverting the layering.
 */
function sealedArray<T>(
  build: (push: (item: T) => void) => void,
): readonly T[] {
  const output: T[] = [];
  Object.setPrototypeOf(output, null);
  let length = 0;
  build((item: T) => {
    output[length] = item;
    length += 1;
  });
  Object.setPrototypeOf(output, Array.prototype);
  return Object.freeze(output);
}

/**
 * Collects the four kinds of human-authored free text V3 defines, in document
 * order. Shared by the manifest and by the export-time disclosure in the
 * skill library panel.
 */
export function collectAgentProcedureHumanAuthoredTextV1(
  procedure: AgentProcedureV3,
): readonly string[] {
  return sealedArray<string>((push) => {
    push(procedure.title);
    for (let index = 0; index < procedure.roles.length; index += 1)
      push(procedure.roles[index]!.label);
    for (let index = 0; index < procedure.targetSets.length; index += 1)
      push(procedure.targetSets[index]!.label);
    const visit = (nodes: readonly AgentProcedureV3Node[]): void => {
      for (let index = 0; index < nodes.length; index += 1) {
        const node = nodes[index]!;
        push(node.title);
        if (node.kind === 'if') {
          visit(node.then);
          visit(node.else);
        } else if (node.kind === 'foreach') visit(node.body);
      }
    };
    visit(procedure.body);
  });
}

export function buildAgentProcedureProvenanceManifestV1(
  procedure: AgentProcedureV3,
  audit: AgentProcedureWorkspaceAuditV3,
): AgentProcedureProvenanceManifestV1 {
  // Tools actually compiled, including postcondition inspections. Membership
  // only; order comes from the closed constant below.
  const usedTools = new Set<string>();
  for (let index = 0; index < audit.compiledSteps.length; index += 1)
    usedTools.add(audit.compiledSteps[index]!.tool);

  const tools = sealedArray<AgentToolNameV1>((push) => {
    for (let index = 0; index < AGENT_TOOL_NAMES.length; index += 1) {
      const name = AGENT_TOOL_NAMES[index]!;
      if (usedTools.has(name)) push(name);
    }
  });

  // Classes come from the tool table, never from a tool-name spelling.
  const usedClasses = new Set<AgentOperationClassV1>();
  let mutating = false;
  for (let index = 0; index < tools.length; index += 1) {
    const entry = agentToolSurfaceV1(tools[index]!);
    if (entry.stepCapabilityClass !== null)
      usedClasses.add(entry.stepCapabilityClass);
    if (entry.sideEffect === 'mutation') mutating = true;
  }
  const capabilityClasses = sealedArray<AgentOperationClassV1>((push) => {
    for (let index = 0; index < AGENT_OPERATION_CLASS_IDS_V1.length; index += 1) {
      const classId = AGENT_OPERATION_CLASS_IDS_V1[index]!;
      if (usedClasses.has(classId)) push(classId);
    }
  });

  const acceptKinds = new Set<string>();
  for (let role = 0; role < procedure.roles.length; role += 1) {
    const accepts = procedure.roles[role]!.accepts;
    for (let index = 0; index < accepts.length; index += 1)
      acceptKinds.add(accepts[index]!);
  }
  const roleAccepts = sealedArray<string>((push) => {
    for (let index = 0; index < ROLE_ACCEPT_KINDS.length; index += 1)
      if (acceptKinds.has(ROLE_ACCEPT_KINDS[index]!))
        push(ROLE_ACCEPT_KINDS[index]!);
  });

  // Parameter ranges over the closed call grammar
  // `{ visible?, opacityBps?, blendMode? }`, walked from the source nodes.
  let opacityMin = Number.POSITIVE_INFINITY;
  let opacityMax = Number.NEGATIVE_INFINITY;
  let opacitySeen = false;
  const blendSeen = new Set<string>();
  let visibleFalse = false;
  let visibleTrue = false;
  const visitArgs = (nodes: readonly AgentProcedureV3Node[]): void => {
    for (let index = 0; index < nodes.length; index += 1) {
      const node = nodes[index]!;
      if (node.kind === 'call') {
        if (typeof node.args.opacityBps === 'number') {
          opacitySeen = true;
          if (node.args.opacityBps < opacityMin)
            opacityMin = node.args.opacityBps;
          if (node.args.opacityBps > opacityMax)
            opacityMax = node.args.opacityBps;
        }
        if (typeof node.args.blendMode === 'string')
          blendSeen.add(node.args.blendMode);
        if (node.args.visible === false) visibleFalse = true;
        if (node.args.visible === true) visibleTrue = true;
      } else if (node.kind === 'if') {
        visitArgs(node.then);
        visitArgs(node.else);
      } else if (node.kind === 'foreach') visitArgs(node.body);
    }
  };
  visitArgs(procedure.body);
  const blendModes = sealedArray<string>((push) => {
    for (let index = 0; index < AGENT_LAYER_BLEND_MODE_IDS.length; index += 1)
      if (blendSeen.has(AGENT_LAYER_BLEND_MODE_IDS[index]!))
        push(AGENT_LAYER_BLEND_MODE_IDS[index]!);
  });
  const visible = sealedArray<boolean>((push) => {
    if (visibleFalse) push(false);
    if (visibleTrue) push(true);
  });

  return Object.freeze({
    version: AGENT_PROCEDURE_PROVENANCE_VERSION,
    sourceDigest: audit.sourceDigest,
    executionDigest: audit.executionDigest,
    tools,
    capabilityClasses,
    mutating,
    worstCase: Object.freeze({
      executions: audit.worstCasePrimitiveExecutions,
      mutations: audit.worstCaseMutations,
      inspections: audit.worstCaseInspections,
      assertions: audit.worstCaseAssertions,
      reviews: audit.worstCaseReviews,
      instructions: audit.worstCaseInstructions,
    }),
    reviewPolicy: audit.reviewPolicy,
    assertionFailurePolicy: audit.assertionFailurePolicy,
    roleAccepts,
    parameterRanges: Object.freeze({
      opacityBps: opacitySeen
        ? Object.freeze({ min: opacityMin, max: opacityMax })
        : null,
      blendModes,
      visible,
    }),
    humanAuthoredText: collectAgentProcedureHumanAuthoredTextV1(procedure),
  });
}

export type AgentProcedureProvenanceGapKindV1 =
  | 'blocked-class'
  | 'ask-class'
  | 'policy-unreadable';

export interface AgentProcedureProvenanceDiffV1 {
  readonly rows: readonly Readonly<{
    readonly operationClass: AgentOperationClassV1;
    readonly state: AgentOperationPolicyStateV1 | null;
  }>[];
  readonly gaps: readonly Readonly<{
    readonly kind: AgentProcedureProvenanceGapKindV1;
    readonly operationClass: AgentOperationClassV1 | null;
  }>[];
  readonly clean: boolean;
}

/**
 * Diffs the manifest's capability classes against the importer's own
 * operation policy. Advisory only: a gap names a class and a state, never a
 * verdict, and nothing is gated by it (the policy governs the Agent Run
 * surface, not this one).
 *
 * Fails closed on an unreadable policy: every row's state is `null`, exactly
 * one `policy-unreadable` gap is reported, and `clean` is `false` — an
 * unreadable policy must never render as "no gaps".
 */
export function diffAgentProcedureProvenanceAgainstPolicyV1(
  manifest: AgentProcedureProvenanceManifestV1,
  resolution: AgentOperationPolicyResolutionV1,
): AgentProcedureProvenanceDiffV1 {
  if (resolution.status !== 'ready') {
    const rows = sealedArray<{
      readonly operationClass: AgentOperationClassV1;
      readonly state: null;
    }>((push) => {
      for (let index = 0; index < manifest.capabilityClasses.length; index += 1)
        push(
          Object.freeze({
            operationClass: manifest.capabilityClasses[index]!,
            state: null,
          }),
        );
    });
    const gaps = sealedArray<{
      readonly kind: AgentProcedureProvenanceGapKindV1;
      readonly operationClass: null;
    }>((push) => {
      push(Object.freeze({ kind: 'policy-unreadable' as const, operationClass: null }));
    });
    return Object.freeze({ rows, gaps, clean: false });
  }
  let clean = true;
  const rows = sealedArray<{
    readonly operationClass: AgentOperationClassV1;
    readonly state: AgentOperationPolicyStateV1;
  }>((push) => {
    for (let index = 0; index < manifest.capabilityClasses.length; index += 1) {
      const operationClass = manifest.capabilityClasses[index]!;
      const state = resolution.policy.classes[operationClass];
      push(Object.freeze({ operationClass, state }));
      if (state !== 'allow') clean = false;
    }
  });
  const gaps = sealedArray<{
    readonly kind: AgentProcedureProvenanceGapKindV1;
    readonly operationClass: AgentOperationClassV1 | null;
  }>((push) => {
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index]!;
      if (row.state === 'block')
        push(
          Object.freeze({
            kind: 'blocked-class' as const,
            operationClass: row.operationClass,
          }),
        );
      else if (row.state === 'ask')
        push(
          Object.freeze({
            kind: 'ask-class' as const,
            operationClass: row.operationClass,
          }),
        );
    }
  });
  return Object.freeze({ rows, gaps, clean });
}
