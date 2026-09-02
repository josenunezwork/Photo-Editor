/**
 * Strict, local instantiation of a saved Procedure V3 skill.
 *
 * A skill is an authored source artifact, never a saved execution capability.
 * Instantiation creates fresh source and sends it through the normal workspace
 * admission policy; callers must still bind roles and accept the exact preview.
 */
import { AGENT_LAYER_BLEND_MODE_IDS } from '@/lib/automation/agent/agentDocumentGraph';
import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { admitAgentProcedureVersionedWorkspacePolicy } from '@/lib/automation/procedure/agentProcedureVersionedWorkspacePolicy';
import {
  type AgentProcedureV3,
  type AgentProcedureV3CallNode,
  type AgentProcedureV3Node,
} from '@/lib/automation/procedure/agentProcedureV3';
import {
  parseProcedureSkillParameterSlotsV1,
  canonicalizeProcedureSkillSourceV1,
  verifyProcedureSkillVersionV1,
  type ProcedureSkillParameterSlotV1,
  type ProcedureSkillVersionV1,
} from './types';

export type ProcedureSkillParameterValueV1 = boolean | number | string;

export interface ProcedureSkillParameterAssignmentV1 {
  readonly key: string;
  readonly value: ProcedureSkillParameterValueV1;
}

export type InstantiateProcedureSkillResultV1 =
  | Readonly<{
      readonly status: 'admitted';
      readonly source: string;
      readonly procedure: AgentProcedureV3;
    }>
  | Readonly<{
      readonly status: 'rejected';
      readonly code:
        | 'invalid-skill'
        | 'invalid-parameters'
        | 'substitution-failed'
        | 'admission-rejected';
    }>;

const FIELD_SUFFIX: Readonly<Record<ProcedureSkillParameterSlotV1['field'], string>> = Object.freeze({
  visible: 'visible',
  opacityBps: 'opacity',
  blendMode: 'blend-mode',
});

function visitCalls(
  nodes: readonly AgentProcedureV3Node[],
  visit: (call: AgentProcedureV3CallNode) => void,
): void {
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index]!;
    if (node.kind === 'call') visit(node);
    else if (node.kind === 'if') {
      visitCalls(node.then, visit);
      visitCalls(node.else, visit);
    } else if (node.kind === 'foreach') visitCalls(node.body, visit);
  }
}

/** Deterministic suggested slots; each identifies one exact call node and arg. */
export function suggestProcedureSkillParameterSlotsV1(
  procedure: AgentProcedureV3,
): readonly ProcedureSkillParameterSlotV1[] {
  const slots: ProcedureSkillParameterSlotV1[] = [];
  visitCalls(procedure.body, (call) => {
    for (const field of ['visible', 'opacityBps', 'blendMode'] as const) {
      if (!Object.prototype.hasOwnProperty.call(call.args, field)) continue;
      const suffix = FIELD_SUFFIX[field];
      const key = `${call.id}-${suffix}`.slice(0, 64);
      // The V3 parser permits only a conservative key alphabet, so the generated
      // key is safely within the durable artifact's own validator.
      slots.push(Object.freeze({
        key,
        label: `${call.title} ${suffix}`.slice(0, 64),
        nodeId: call.id,
        field,
        valueType: field === 'visible' ? 'boolean' : field === 'opacityBps' ? 'basis-points' : 'blend-mode',
      }));
    }
  });
  return Object.freeze(slots);
}

function validValue(slot: ProcedureSkillParameterSlotV1, value: unknown): value is ProcedureSkillParameterValueV1 {
  if (slot.valueType === 'boolean') return typeof value === 'boolean';
  if (slot.valueType === 'basis-points')
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 10_000;
  return typeof value === 'string' && (AGENT_LAYER_BLEND_MODE_IDS as readonly string[]).includes(value);
}

export function defaultProcedureSkillParameterAssignmentsV1(
  skill: ProcedureSkillVersionV1,
): readonly ProcedureSkillParameterAssignmentV1[] | null {
  // This display helper is called only with rows produced by the database's
  // verified list boundary. `instantiateProcedureSkillV1` independently
  // verifies again before it ever produces loadable source.
  const normalized = canonicalizeProcedureSkillSourceV1(skill.procedure);
  if (!normalized) return null;
  const calls = new Map<string, AgentProcedureV3CallNode>();
  visitCalls(normalized.body, (call) => calls.set(call.id, call));
  const values: ProcedureSkillParameterAssignmentV1[] = [];
  for (let index = 0; index < skill.parameters.length; index += 1) {
    const slot = skill.parameters[index]!;
    const call = calls.get(slot.nodeId);
    const value = call?.args[slot.field];
    if (value === undefined || !validValue(slot, value)) return null;
    values.push(Object.freeze({ key: slot.key, value }));
  }
  return Object.freeze(values);
}

function cloneProcedure(procedure: AgentProcedureV3): unknown | null {
  try {
    return JSON.parse(canonicalStableJson(procedure, AUTOMATION_CORE_BUDGETS.parser)) as unknown;
  } catch {
    return null;
  }
}

function replaceExactCallArg(
  nodes: unknown,
  replacements: ReadonlyMap<string, ReadonlyMap<string, ProcedureSkillParameterValueV1>>,
): boolean {
  if (!Array.isArray(nodes)) return false;
  for (const node of nodes) {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return false;
    const record = node as Record<string, unknown>;
    if (record.kind === 'call') {
      if (typeof record.id !== 'string' || !record.args || typeof record.args !== 'object' || Array.isArray(record.args)) return false;
      const fields = replacements.get(record.id);
      if (!fields) continue;
      const args = record.args as Record<string, unknown>;
      for (const [field, value] of fields) {
        if (!Object.prototype.hasOwnProperty.call(args, field)) return false;
        args[field] = value;
      }
    } else if (record.kind === 'if') {
      if (!replaceExactCallArg(record.then, replacements) || !replaceExactCallArg(record.else, replacements)) return false;
    } else if (record.kind === 'foreach' && !replaceExactCallArg(record.body, replacements)) return false;
  }
  return true;
}

/**
 * Substitutes only declared scalar slots then re-admits the complete source.
 * No path expressions, string interpolation, runtime identity, or saved
 * execution authority participate in this operation.
 */
export async function instantiateProcedureSkillV1(
  input: unknown,
  assignments: unknown,
): Promise<InstantiateProcedureSkillResultV1> {
  const skill = await verifyProcedureSkillVersionV1(input);
  if (!skill) return Object.freeze({ status: 'rejected', code: 'invalid-skill' });
  const normalized = canonicalizeProcedureSkillSourceV1(skill.procedure);
  if (!normalized) return Object.freeze({ status: 'rejected', code: 'invalid-skill' });
  if (!Array.isArray(assignments) || assignments.length !== skill.parameters.length)
    return Object.freeze({ status: 'rejected', code: 'invalid-parameters' });
  const slotByKey = new Map<string, ProcedureSkillParameterSlotV1>();
  for (let index = 0; index < skill.parameters.length; index += 1) {
    const slot = skill.parameters[index]!;
    slotByKey.set(slot.key, slot);
  }
  const seen = new Set<string>();
  const replacements = new Map<string, Map<string, ProcedureSkillParameterValueV1>>();
  for (const assignment of assignments) {
    if (!assignment || typeof assignment !== 'object' || Array.isArray(assignment))
      return Object.freeze({ status: 'rejected', code: 'invalid-parameters' });
    const record = assignment as Record<string, unknown>;
    const slot = typeof record.key === 'string' ? slotByKey.get(record.key) : undefined;
    if (!slot || seen.has(slot.key) || !validValue(slot, record.value))
      return Object.freeze({ status: 'rejected', code: 'invalid-parameters' });
    seen.add(slot.key);
    const fields = replacements.get(slot.nodeId) ?? new Map<string, ProcedureSkillParameterValueV1>();
    if (fields.has(slot.field)) return Object.freeze({ status: 'rejected', code: 'invalid-parameters' });
    fields.set(slot.field, record.value);
    replacements.set(slot.nodeId, fields);
  }
  const cloned = cloneProcedure(normalized);
  if (!cloned || typeof cloned !== 'object' || Array.isArray(cloned))
    return Object.freeze({ status: 'rejected', code: 'substitution-failed' });
  const body = (cloned as Record<string, unknown>).body;
  if (!replaceExactCallArg(body, replacements))
    return Object.freeze({ status: 'rejected', code: 'substitution-failed' });
  let source: string;
  try {
    source = canonicalStableJson(cloned, AUTOMATION_CORE_BUDGETS.parser);
  } catch {
    return Object.freeze({ status: 'rejected', code: 'substitution-failed' });
  }
  const admitted = await admitAgentProcedureVersionedWorkspacePolicy(source);
  if (admitted.status !== 'admitted' || admitted.version !== 'agent-procedure-v3')
    return Object.freeze({ status: 'rejected', code: 'admission-rejected' });
  // Ensure the saved slot declarations still match the freshly normalized AST.
  if (!parseProcedureSkillParameterSlotsV1(skill.parameters, admitted.procedure))
    return Object.freeze({ status: 'rejected', code: 'admission-rejected' });
  return Object.freeze({ status: 'admitted', source, procedure: admitted.procedure });
}
