export const PROCEDURE_SKILL_LOCAL_BOUNDARY_COPY =
  'Local only. Saved skills never retain review or execution authority.';

export function procedureSkillPercentDraftError(label: string): string {
  return `Enter a value from 0 to 100% for “${label}” using up to two decimal places before loading this skill.`;
}
