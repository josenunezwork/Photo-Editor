export const PROJECT_MISSION_GOAL_MAX_CHARS = 512;
const UNSAFE_GOAL =
  /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;

export function projectMissionTextHasUnsafeControls(value: string): boolean {
  return UNSAFE_GOAL.test(value);
}

/** Eager, dependency-free validation shared by the launcher and lazy mission workspace. */
export function normalizeProjectMissionGoal(value: string): string | null {
  const normalized = value.normalize('NFC').trim();
  return normalized.length > 0 &&
    normalized.length <= PROJECT_MISSION_GOAL_MAX_CHARS &&
    !projectMissionTextHasUnsafeControls(normalized)
    ? normalized
    : null;
}
