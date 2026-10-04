import type { ProcedureSkillVersionV1 } from '@/lib/automation/project/memory';
import { countNoun } from '@/lib/shell/copyFormat';

export const PROCEDURE_SKILL_LOCAL_BOUNDARY_COPY =
  'Local only. Saved skills never retain review or execution authority.';

export const PROCEDURE_SKILL_RETRY_LOADING_COPY = 'Retry Loading Skills';

export const PROCEDURE_SKILL_LIBRARY_COPY = {
  title: 'Procedure Skill Library',
  introduction: 'Versioned local V3 sources with bounded scalar parameters. No cloud, Jobs, provider, binding, preview, or execution authority is saved.',
  saveLabel: 'Save reviewed procedure as skill',
  slugLabel: 'Procedure skill slug',
  slugPlaceholder: 'portrait-polish',
  save: 'Save New Version',
  begin: 'Load a saved procedure to begin a fresh review, or import and admit a V3 procedure before saving a new skill.',
  loading: 'Loading local skills…',
  version: 'Saved local version',
  versionLabel: 'Saved procedure skill version',
  selectVersion: 'Select a version…',
  artifactDetails: 'Advanced artifact details',
  digest: 'Immutable digest',
  slot: 'Internal slot',
  export: 'Export Source',
  exportProvenance: 'Export with Provenance',
  delete: 'Delete Local Version',
  keep: 'Keep Local Version',
  deleteTitle: 'Delete Local Skill Version?',
  invalidName: 'Use a local skill name with lowercase letters, numbers, and hyphens. Identity-like prefixes such as run-, layer-, or user- are reserved.',
  saveConflict: 'A corrupt local version blocks saving. Existing data was not overwritten.',
  saveFailed: 'The skill could not be saved locally. No review authority was retained.',
  exported: 'Exported authored procedure source. It can contain your local role labels; no run authority was exported.',
  provenanceFailed: 'This saved version could not be re-admitted for a provenance export. No file was produced.',
  deleteFailed: 'The local skill version could not be deleted. It remains available.',
} as const;

export function procedureSkillSavedCopy(skill: ProcedureSkillVersionV1, existing: boolean): string {
  return existing
    ? `That exact procedure is already saved as “${skill.skillId}” version ${skill.version}.`
    : `Saved “${skill.skillId}” version ${skill.version} locally.`;
}

export function procedureSkillDeletedCopy(skill: ProcedureSkillVersionV1): string {
  return `Deleted “${skill.skillId}” version ${skill.version} and its derived local outcomes.`;
}

export function procedureSkillDeleteConfirmation(skill: ProcedureSkillVersionV1): string {
  return `Delete local skill “${skill.skillId}” version ${skill.version}? Its derived local outcome memory records will also be deleted. This cannot be undone.`;
}

export function procedureSkillProvenanceExportCopy(strings: number): string {
  return `Exported with a provenance manifest and source digest. This file can still contain your own procedure title, role labels, target-set labels, and step titles (${countNoun(strings, 'string')}); no signature, verified author, or run authority was exported.`;
}

export function procedureSkillPercentDraftError(label: string): string {
  return `Enter a value from 0 to 100% for “${label}” using up to two decimal places before loading this skill.`;
}

export const PROCEDURE_SKILL_DRAFT_COPY = {
  search: 'Find a Saved Procedure',
  searchPlaceholder: 'Search local names or procedure titles',
  clearSearch: 'Clear Search',
  noMatches: 'No saved versions match this search. Change or clear the search to see more.',
  empty: 'No saved procedures yet. Import and review a V3 procedure to save it here.',
  retainedSelection: 'Your current version remains below while you search. Searching does not change your draft.',
  title: 'Tailor for Fresh Review',
  roles: 'Declared roles',
  noRoles: 'This procedure declares no layer roles.',
  roleBoundary: 'Choose the actual layers in the fresh review after loading.',
  unchanged: 'All parameters match the saved version.',
  reset: 'Reset',
  resetAll: 'Reset All Parameters',
  saved: 'Saved',
  draft: 'Draft',
  visible: 'Visible',
  hidden: 'Hidden',
  blank: 'Empty',
  invalid: 'Finish this percentage before loading.',
  resetDone: 'Saved parameter values restored. Load for Review when your draft is ready.',
  switchTitle: 'Review Version Change',
  keep: 'Keep Editing',
  discard: 'Discard Changes and Switch',
  keepDone: 'Your current draft is still here.',
  unavailable: 'That exact saved version is no longer available. Your current draft has not been switched.',
  retired: 'The selected saved version changed or was removed. Select a current version to begin a fresh draft.',
  defaultsFailed: 'The saved parameters could not be read. This version was not selected.',
  preparing: 'Preparing Source…',
  waiting: 'Source preparation is still settling. You can edit your draft; load it again after preparation finishes.',
  rejected: 'This saved version could not be prepared. Your draft is still here. Review its parameters and try Load for Review again.',
  failed: 'Source preparation failed. Your draft is still here. Try Load for Review again.',
  handedOff: 'Source handed to the review workspace. Continue there with role binding, schedule review, and an exact preview.',
  handoffFailed: 'Source was prepared, but the review handoff could not be confirmed. Your draft is still here; check the review workspace before trying again.',
  exportBoundary: 'Exports use the saved source, including its original parameter values. Draft changes are used only by Load for Review.',
  load: 'Load for Review',
} as const;

export function procedureSkillVersionLabel(skill: ProcedureSkillVersionV1): string {
  return `${skill.skillId} · v${skill.version} · ${skill.procedure.title}`;
}

export function procedureSkillMatchesCopy(matches: number, total: number): string {
  return `${countNoun(matches, 'matching version')} of ${countNoun(total, 'saved version')}.`;
}

export function procedureSkillChangesCopy(changes: number, invalid: number): string {
  return `${countNoun(changes, 'changed parameter')}${invalid ? `; ${countNoun(invalid, 'unfinished percentage')}` : ''}.`;
}

export function procedureSkillSwitchCopy(skill: ProcedureSkillVersionV1 | null): string {
  return skill
    ? `Switch to “${skill.skillId}” version ${skill.version}? This discards the unsaved parameter draft below.`
    : PROCEDURE_SKILL_DRAFT_COPY.unavailable;
}

export function procedureSkillParameterLabel(slot: ProcedureSkillVersionV1['parameters'][number]): string {
  const unit = slot.field === 'opacityBps' ? 'Opacity %' : slot.field === 'blendMode' ? 'Blend Mode' : 'Visibility';
  return `${slot.label} — ${unit}`;
}

export function procedureSkillValueCopy(value: boolean | number | string): string {
  if (typeof value === 'boolean') return value ? PROCEDURE_SKILL_DRAFT_COPY.visible : PROCEDURE_SKILL_DRAFT_COPY.hidden;
  return typeof value === 'number' ? `${value / 100}%` : value;
}

export function procedureSkillResetLabel(label: string): string {
  return `Reset “${label}” to its saved value`;
}

export function procedureSkillParameterCount(count: number): string {
  return `${countNoun(count, 'bounded parameter')}.`;
}
