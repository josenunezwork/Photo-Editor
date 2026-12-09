import type { ProjectPhotoLookState } from '@/lib/automation/project/jobs/projectMethodCoverage';

export type DefaultRunScope = 'affected' | 'new' | 'waiting' | 'group' | 'selection' | 'project';

export interface DefaultRunScopeFacts {
  /** Photos a Look change was made for that are still in the project; empty when no change is attached. */
  readonly affectedCount: number;
  readonly hasNew: boolean;
  readonly hasWaiting: boolean;
  readonly hasMatchingGroup: boolean;
  readonly hasSelection: boolean;
}

/** The first scope offered when a run opens. With no affected photos this is the order the dialog always used. */
export function defaultRunScope(facts: DefaultRunScopeFacts): DefaultRunScope {
  if (facts.affectedCount > 0) return 'affected';
  if (facts.hasNew) return 'new';
  if (facts.hasWaiting) return 'waiting';
  if (facts.hasMatchingGroup) return 'group';
  if (facts.hasSelection) return 'selection';
  return 'project';
}

/** The affected photos that are still in the project, in project order and without repeats. */
export function affectedRunIds(
  affected: readonly string[] | null | undefined,
  projectPhotoIds: readonly string[],
): readonly string[] {
  if (!affected?.length) return [];
  const wanted = new Set(affected);
  return projectPhotoIds.filter(id => wanted.has(id));
}

export interface AffectedDelta {
  readonly total: number;
  readonly before: Readonly<Record<ProjectPhotoLookState, number>>;
  readonly after: Readonly<Record<ProjectPhotoLookState, number>>;
}

const tally = (ids: readonly string[], states: ReadonlyMap<string, ProjectPhotoLookState>) => {
  const counts: Record<ProjectPhotoLookState, number> = { kept: 0, ready: 0, 'needs-check': 0, none: 0 };
  for (const id of ids) counts[states.get(id) ?? 'none'] += 1;
  return counts;
};

/** Counts of the affected photos by Look state before and after the run they were re-run in. */
export function affectedDelta(
  ids: readonly string[],
  before: ReadonlyMap<string, ProjectPhotoLookState>,
  after: ReadonlyMap<string, ProjectPhotoLookState>,
): AffectedDelta {
  return { total: ids.length, before: tally(ids, before), after: tally(ids, after) };
}
