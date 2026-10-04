import {
  defaultProcedureSkillParameterAssignmentsV1,
  type ProcedureSkillParameterAssignmentV1,
} from '@/lib/automation/project/memory/procedureSkillInstantiation';
import type { ProcedureSkillVersionV1 } from '@/lib/automation/project/memory';

export const PROCEDURE_SKILL_QUERY_LIMIT = 200;
export const PROCEDURE_SKILL_PERCENT_TEXT_LIMIT = 32;

/** One exact artifact owns all scalar input, including unfinished percentage text. */
export interface ProcedureSkillDraft {
  readonly identity: string;
  readonly defaults: readonly ProcedureSkillParameterAssignmentV1[];
  readonly values: readonly ProcedureSkillParameterAssignmentV1[];
  readonly percentages: Readonly<Record<string, string>>;
}

export interface ProcedureSkillDraftRow {
  readonly slot: ProcedureSkillVersionV1['parameters'][number];
  readonly saved: ProcedureSkillParameterAssignmentV1['value'];
  readonly value: ProcedureSkillParameterAssignmentV1['value'];
  readonly text: string | undefined;
  readonly invalid: boolean;
  readonly changed: boolean;
}

export function procedureSkillKey(skill: ProcedureSkillVersionV1): string {
  return `${skill.skillId}:${skill.version}`;
}

export function procedureSkillIdentity(skill: ProcedureSkillVersionV1): string {
  return `${procedureSkillKey(skill)}:${skill.artifactDigest}`;
}

export function percentDraftBasisPoints(draft: string): number | null {
  const text = draft.trim();
  if (!/^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/u.test(text)) return null;
  const percent = Number(text);
  return Number.isFinite(percent) && percent >= 0 && percent <= 100
    ? Math.round(percent * 100)
    : null;
}

export function createProcedureSkillDraft(skill: ProcedureSkillVersionV1): ProcedureSkillDraft | null {
  const defaults = defaultProcedureSkillParameterAssignmentsV1(skill);
  return defaults ? { identity: procedureSkillIdentity(skill), defaults, values: defaults, percentages: {} } : null;
}

export function procedureSkillDraftRows(
  skill: ProcedureSkillVersionV1,
  draft: ProcedureSkillDraft,
): readonly ProcedureSkillDraftRow[] {
  return skill.parameters.map((slot) => {
    const saved = draft.defaults.find((entry) => entry.key === slot.key)!.value;
    const assigned = draft.values.find((entry) => entry.key === slot.key)!.value;
    const text = Object.hasOwn(draft.percentages, slot.key) ? draft.percentages[slot.key] : undefined;
    const parsed = text === undefined ? assigned : percentDraftBasisPoints(text);
    return { slot, saved, value: parsed ?? assigned, text, invalid: parsed === null, changed: parsed === null || parsed !== saved };
  });
}

export function procedureSkillDraftIsDirty(draft: ProcedureSkillDraft): boolean {
  return draft.defaults.some((entry) => {
    const value = Object.hasOwn(draft.percentages, entry.key)
      ? percentDraftBasisPoints(draft.percentages[entry.key]!)
      : draft.values.find((assignment) => assignment.key === entry.key)?.value;
    return value !== entry.value;
  });
}

export function filterProcedureSkills(
  skills: readonly ProcedureSkillVersionV1[],
  query: string,
): readonly ProcedureSkillVersionV1[] {
  const needle = query.slice(0, PROCEDURE_SKILL_QUERY_LIMIT).trim().toLocaleLowerCase();
  return needle ? skills.filter((skill) => `${skill.skillId}\n${skill.procedure.title}`.toLocaleLowerCase().includes(needle)) : skills;
}
