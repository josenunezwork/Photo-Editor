/**
 * Local-only retrieval and provider-safe projection for saved Procedure V3
 * skills.  Names and titles are useful for ranking on-device, but deliberately
 * never cross the companion boundary.
 */
import { type AgentProcedureV3, type AgentProcedureV3Node } from '../../procedure/agentProcedureV3';
import { verifyProcedureSkillVersionV1, type ProcedureSkillParameterValueType, type ProcedureSkillVersionV1 } from './types';

export const MAX_RETRIEVED_PROCEDURE_SKILLS = 3;
export const PROCEDURE_SKILL_COMPANION_MAX_PARAMETERS = 16;

export type ProcedureSkillOperationClassV1 = 'inspect-image' | 'set-layer-properties';
export interface ProcedureSkillProviderParameterV1 {
  readonly ref: string;
  readonly type: ProcedureSkillParameterValueType;
  readonly value: boolean | number | string;
}
export interface ProcedureSkillProviderSummaryV1 {
  readonly operationClasses: readonly ProcedureSkillOperationClassV1[];
  readonly roleCount: number;
  readonly targetSetCount: number;
  readonly worstCase: Readonly<{ readonly assertions: number; readonly executions: number; readonly inspections: number; readonly mutations: number }>;
  readonly parameters: readonly ProcedureSkillProviderParameterV1[];
}
export interface RankedProcedureSkillV1 {
  readonly skill: ProcedureSkillVersionV1;
  readonly score: number;
  readonly summary: ProcedureSkillProviderSummaryV1;
}

const WORD = /[a-z0-9]{2,}/giu;
const MAX_GOAL_CHARS = 12_000;

function words(value: string): Set<string> {
  return new Set((value.toLocaleLowerCase().match(WORD) ?? []).slice(0, 512));
}
function visit(nodes: readonly AgentProcedureV3Node[], calls: { title: string; tool: string }[]): void {
  for (let index = 0; index < nodes.length; index += 1) { const node = nodes[index]!;
    if (node.kind === 'call') calls.push({ title: node.title, tool: node.tool });
    else if (node.kind === 'inspect') calls.push({ title: node.title, tool: node.tool });
    else if (node.kind === 'if') { visit(node.then, calls); visit(node.else, calls); }
    else visit(node.body, calls);
  }
}
function worstCase(nodes: readonly AgentProcedureV3Node[], sets: ReadonlyMap<string, number>): { assertions: number; executions: number; inspections: number; mutations: number } {
  let assertions = 0; let executions = 0; let inspections = 0; let mutations = 0;
  for (let index = 0; index < nodes.length; index += 1) { const node = nodes[index]!;
    if (node.kind === 'call') { executions += 1; mutations += 1; if (node.postcondition) { executions += 1; inspections += 1; assertions += 1; } }
    else if (node.kind === 'inspect') { executions += 1; inspections += 1; }
    else if (node.kind === 'if') { const then = worstCase(node.then, sets); const otherwise = worstCase(node.else, sets); assertions += Math.max(then.assertions, otherwise.assertions); executions += 1 + Math.max(then.executions, otherwise.executions); inspections += Math.max(then.inspections, otherwise.inspections); mutations += Math.max(then.mutations, otherwise.mutations); }
    else { const nested = worstCase(node.body, sets); const factor = sets.get(node.targetSet) ?? 0; assertions += nested.assertions * factor; executions += nested.executions * factor; inspections += nested.inspections * factor; mutations += nested.mutations * factor; }
  }
  return { assertions, executions, inspections, mutations };
}
function parameterValue(skill: ProcedureSkillVersionV1, nodeId: string, field: string): boolean | number | string | null {
  const calls: { id: string; args: Record<string, unknown> }[] = [];
  const collect = (nodes: readonly AgentProcedureV3Node[]) => {
    for (let index = 0; index < nodes.length; index += 1) { const node = nodes[index]!;
      if (node.kind === 'call') calls.push({ id: node.id, args: node.args });
      else if (node.kind === 'if') { collect(node.then); collect(node.else); }
      else if (node.kind === 'foreach') collect(node.body);
    }
  };
  collect(skill.procedure.body);
  const value = calls.find((call) => call.id === nodeId)?.args[field];
  return typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string' ? value : null;
}

/** Returns null rather than projecting a malformed or over-wide saved artifact. */
export function procedureSkillProviderSummaryV1(skill: ProcedureSkillVersionV1): ProcedureSkillProviderSummaryV1 | null {
  if (skill.parameters.length > PROCEDURE_SKILL_COMPANION_MAX_PARAMETERS) return null;
  const targetCounts = new Map<string, number>();
  for (let index = 0; index < skill.procedure.targetSets.length; index += 1) {
    const set = skill.procedure.targetSets[index]!;
    targetCounts.set(set.key, set.roles.length);
  }
  const budget = worstCase(skill.procedure.body, targetCounts);
  const seen = new Set<ProcedureSkillOperationClassV1>();
  const calls: { title: string; tool: string }[] = [];
  visit(skill.procedure.body, calls);
  for (const call of calls) {
    if (call.tool === 'gimpshop.inspect_image') seen.add('inspect-image');
    else if (call.tool === 'gimpshop.set_layer_properties') seen.add('set-layer-properties');
    else return null;
  }
  const parameters: ProcedureSkillProviderParameterV1[] = [];
  for (let index = 0; index < skill.parameters.length; index += 1) {
    const slot = skill.parameters[index]!;
    const value = parameterValue(skill, slot.nodeId, slot.field);
    if (value === null
      || (slot.valueType === 'boolean' && typeof value !== 'boolean')
      || (slot.valueType === 'basis-points' && (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 10_000))
      || (slot.valueType === 'blend-mode' && typeof value !== 'string')) return null;
    parameters.push(Object.freeze({ ref: `p${index + 1}`, type: slot.valueType, value }));
  }
  return Object.freeze({
    operationClasses: Object.freeze([...seen].sort()),
    roleCount: skill.procedure.roles.length,
    targetSetCount: skill.procedure.targetSets.length,
    worstCase: Object.freeze(budget),
    parameters: Object.freeze(parameters),
  });
}

/**
 * Verify every row and retain only the newest valid version per local slug.
 * Ties are stable by slug/version, so equal-overlap results cannot leak storage
 * iteration order into the planner UI.
 */
export async function rankProcedureSkillsForGoalV1(goal: unknown, rows: readonly unknown[]): Promise<readonly RankedProcedureSkillV1[]> {
  if (typeof goal !== 'string' || goal.length === 0 || goal.length > MAX_GOAL_CHARS || rows.length > 128) return Object.freeze([]);
  const newest = new Map<string, ProcedureSkillVersionV1>();
  for (const row of rows) {
    const skill = await verifyProcedureSkillVersionV1(row);
    if (!skill) continue;
    const old = newest.get(skill.skillId);
    if (!old || skill.version > old.version || (skill.version === old.version && skill.createdAt > old.createdAt)) newest.set(skill.skillId, skill);
  }
  const goalWords = words(goal);
  const ranked: RankedProcedureSkillV1[] = [];
  for (const skill of newest.values()) {
    const summary = procedureSkillProviderSummaryV1(skill);
    if (!summary) continue;
    const calls: { title: string; tool: string }[] = [];
    visit(skill.procedure.body, calls);
    const localTerms = words([skill.skillId, skill.procedure.title, ...calls.map((call) => call.title)].join(' '));
    let score = 0;
    for (const word of goalWords) if (localTerms.has(word)) score += 1;
    ranked.push(Object.freeze({ skill, score, summary }));
  }
  ranked.sort((a, b) => b.score - a.score || a.skill.skillId.localeCompare(b.skill.skillId) || b.skill.version - a.skill.version);
  return Object.freeze(ranked.slice(0, MAX_RETRIEVED_PROCEDURE_SKILLS));
}
