import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { contextNotesKey, readContextNotes } from '@/lib/automation/project/context/contextNotesStore';
import { preselectCandidates, preselectStatus, type PreselectHeldRow, type PreselectOverride } from '@/lib/automation/project/context/contextPreselect';
import { readContextPreselect, writeContextPreselect } from '@/lib/automation/project/context/contextPreselectSetting';
import type { ScoredDecisionInput } from '@/lib/automation/project/context/shadowNoteScore';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectMethodResultRow } from './projectMethodFlow';
import type { ProjectMethodReviewMoreItem } from './ProjectMethodReviewMoreMenu';
import { PROJECT_METHOD_CONTEXT_SUGGESTIONS_COPY as COPY } from './projectMethodContextSuggestionsCopy';
import { GHOST, PRIMARY } from './projectMethodsStyles';

/**
 * One strip above Need a Check: when the person turned the project's switch on and their earlier jobs agree with a
 * held photo's shadow note often enough (`preselectChoices`), it offers the same group action Review already has as
 * one button. Nothing is applied until that button is pressed; Not Now hides the strip for this job. When the switch
 * is on but the earlier jobs do not pass the bar yet, the same slot says how close they are (no buttons but Not Now).
 */

type ReadEvents = (project: Pick<LibraryProject, 'id' | 'createdAt' | 'documents'>, lookId: string) => Promise<readonly ScoredDecisionInput[]>;

const defaultReadEvents: ReadEvents = (project, lookId) => import('./projectContextSources')
  .then(m => m.readProjectContextEvents(project, lookId, { database: automationJobsDatabase }));

const heldRowOf = (row: ProjectMethodResultRow): PreselectHeldRow => ({
  ordinal: row.ordinal, state: row.state, failures: row.failure?.failures ?? [],
  hasFailedCapability: Boolean(row.failure?.failedCapability),
  keepSizeEligible: row.failure?.keepSizeEligible,
});

/**
 * This job's stored notes value, read on every render (one `getItem`): the run records notes while Review stays
 * mounted, in this tab, which fires no storage event, so memos over notes key on this value to see them.
 */
function jobNotesStamp(projectId: string, jobId: string): string | null {
  try { return globalThis.localStorage.getItem(contextNotesKey(projectId, jobId)); } catch { return null; }
}

/**
 * The project's switch, read once per project and written on toggle, and whether this job has a held photo a note
 * could turn into a suggestion (`offered`); Review shows the switch only then.
 */
export function useContextPreselect(projectId: string, jobId: string, rows: readonly ProjectMethodResultRow[]) {
  const [on, setOn] = useState(() => readContextPreselect(projectId));
  useEffect(() => { setOn(readContextPreselect(projectId)); }, [projectId]);
  const toggle = useCallback(() => {
    const next = !readContextPreselect(projectId);
    if (writeContextPreselect(projectId, next, Date.now())) setOn(next);
  }, [projectId]);
  const stamp = jobNotesStamp(projectId, jobId);
  const notes = useMemo(() => { void stamp; return readContextNotes(projectId).jobs.filter(job => job.jobId === jobId); },
    [projectId, jobId, stamp]);
  const offered = notes.length > 0 && preselectCandidates({ notes, jobId, heldRows: rows.map(heldRowOf), switchOn: true }).length > 0;
  return { on, toggle, offered } as const;
}

/** The More-menu switch item. */
export const contextPreselectMoreItem = (preselect: { readonly on: boolean; readonly toggle: () => void }, busy: boolean): ProjectMethodReviewMoreItem => ({
  key: 'context-preselect', label: COPY.menuItem, help: COPY.menuHelp(), checked: preselect.on, disabled: busy,
  hook: { 'data-project-method-context-preselect-switch': preselect.on ? 'on' : 'off' }, onSelect: preselect.toggle,
});

export interface ProjectMethodContextSuggestionsProps {
  readonly project: Pick<LibraryProject, 'id' | 'createdAt' | 'documents'>;
  readonly jobId: string;
  /** The run's Look (`job.plan.recipeId`); decisions are read for this Look only. */
  readonly lookId: string | undefined;
  /** Review's still-unresolved held rows. */
  readonly rows: readonly ProjectMethodResultRow[];
  readonly switchOn: boolean;
  readonly busy: boolean;
  readonly terminal: boolean;
  readonly onResolve: (override: PreselectOverride, ordinals: readonly number[]) => void;
  readonly readEvents?: ReadEvents;
}

export function ProjectMethodContextSuggestions({ project, jobId, lookId, rows, switchOn, busy, terminal, onResolve,
  readEvents = defaultReadEvents }: ProjectMethodContextSuggestionsProps): ReactNode {
  const [dismissedJob, setDismissedJob] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(null as { readonly key: string; readonly events: readonly ScoredDecisionInput[] } | null);
  const stamp = jobNotesStamp(project.id, jobId);
  const notes = useMemo(() => { void stamp; return switchOn ? readContextNotes(project.id).jobs : []; }, [project.id, stamp, switchOn]);
  const heldRows = useMemo(() => rows.map(heldRowOf), [rows]);
  // Read decisions only when this job has a note that could become a suggestion (bar not yet applied).
  const wanted = useMemo(() => switchOn && terminal && !!lookId
    && preselectCandidates({ notes, jobId, heldRows, switchOn }).length > 0,
  [heldRows, jobId, lookId, notes, switchOn, terminal]);
  const key = JSON.stringify([project.id, jobId, lookId ?? null]);
  useEffect(() => {
    if (!wanted || !lookId || loaded?.key === key) return undefined;
    let live = true;
    readEvents(project, lookId).then(events => { if (live) setLoaded({ key, events }); }, () => { if (live) setLoaded({ key, events: [] }); });
    return () => { live = false; };
  }, [key, loaded?.key, lookId, project, readEvents, wanted]);
  const events = loaded?.key === key ? loaded.events : null;
  const statuses = useMemo(() => (wanted && events ? preselectStatus({ notes, events, jobId, heldRows, switchOn }) : []),
    [events, heldRows, jobId, notes, switchOn, wanted]);
  if (dismissedJob === jobId) return null;
  // One hold reason can pass today (held for size), so the strip shows the first passing choice.
  const choice = statuses.find(status => status.passes);
  const notNow = <button className={GHOST} onClick={() => setDismissedJob(jobId)} type="button">{COPY.notNow}</button>;
  if (!choice) {
    const first = statuses[0];
    if (!first) return null;
    return <div aria-label={COPY.label} className="flex flex-wrap items-center gap-2 rounded border border-border bg-panel-raised px-3 py-2"
      data-project-method-context-status={first.short.join(' ')} role="status">
      <p className="min-w-0 flex-1 text-[12px] tabular-nums text-muted">{COPY.status(first.override, first.agreed, first.decided, first.jobs)}</p>
      {notNow}
    </div>;
  }
  return <div aria-label={COPY.label} className="flex flex-wrap items-center gap-2 rounded border border-border bg-panel-raised px-3 py-2"
    data-project-method-context-suggestion={choice.override} role="group">
    <p className="min-w-0 flex-1 text-[12px] tabular-nums text-primary">{COPY.line(choice.override, choice.ordinals.length, choice.agreed, choice.decided)}</p>
    <button className={PRIMARY} disabled={busy} onClick={() => onResolve(choice.override, choice.ordinals)} type="button">{COPY.apply(choice.override, choice.ordinals.length)}</button>
    {notNow}
  </div>;
}
